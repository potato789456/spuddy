/* Tell Spuddy: say (or type) what you ate, for example "zemiakový bochník 150 g into breakfast, then maslo 20 g".
   Gemini splits it into foods, grams and meals and matches each food to the saved foods;
   foods that are not saved get an AI estimate. Nothing is logged until "Add all" is pressed. */
'use strict';

const VC_NUMS = AI_NUMS.slice(1);   // the per-100 g values
const VOICE_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['items', 'note'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['said', 'food_number', 'grams', 'meal', 'day', 'name'].concat(VC_NUMS),
        properties: Object.assign({ said: { type: 'string' }, food_number: { type: 'integer' }, grams: { type: 'number' }, meal: { type: 'string' }, day: { type: 'string' }, name: { type: 'string' } },
          Object.fromEntries(VC_NUMS.map(k => [k, { type: 'number' }]))),
      },
    },
    note: { type: 'string' },
  },
};
const VOICE_SYSTEM = `You turn what the user says into food-diary entries for a calorie-tracking app. The text often comes from speech recognition, so words can be misheard or written without accents, and it may mix English and Slovak.

The user's food list is given below, one food per line as "number: name". Some lines also give a portion, for example "[1 slice = 30 g]".

For every food the user mentions, return one item:
- said: the words the user used for that food.
- food_number: the number of the food in the list that is the same food. Ignore accents, upper or lower case, singular or plural, word order and small misheard differences ("zemiakovy bochnik" is "Zemiakový bochník", "maslo" is "Maslo"). Use -1 only if no food in the list is that food. Never pick a different food just because it is similar (another meat, another cut, raw when they said cooked, another product): then use -1.
- grams: the amount in grams. Convert pieces or portions with the portion given in the list, otherwise with a typical weight. If no amount is given, use one typical portion.
- meal: "breakfast", "lunch", "dinner" or "snack" if the user said which meal ("into breakfast", "for dinner", "as a snack"). A meal named once applies to every food in the same request unless another meal is named for some of them. Empty if no meal was said.
- day: "today", "yesterday" or "tomorrow" if the user said so for that food, otherwise empty.
- name: a short English name that includes how it was prepared, for example "Chicken thigh, cooked, skinless". Keep brand names and names of local foods in their original language.
- the nutrition values per 100 g of the food as eaten, from standard food composition tables. Give them for every item, also for foods from the list. Calories should agree with the macros (4 kcal per gram of protein and carbs, 9 per gram of fat).

In "note", write one short sentence in English naming any assumption you made, such as a portion size or a word you were unsure you heard right. Leave it empty if you assumed nothing.
If the text is not about food or drink, return an empty items list and say so in "note".

Answer with JSON only, no other text, in exactly this shape:
{"items":[{"said":"","food_number":-1,"grams":0,"meal":"","day":"","name":"","kcal_per_100g":0,"protein_per_100g":0,"carbs_per_100g":0,"fat_per_100g":0,"fiber_per_100g":0,"sugars_per_100g":0,"saturated_fat_per_100g":0,"salt_per_100g":0}],"note":""}`;

let vc = null;        // the check screen: { rows, note, pick }
let vcRec = null;     // speech recognition while listening
const VC_MEALS = ['breakfast', 'lunch', 'dinner', 'snack'];   // the ids in MEALS (app.js loads later)

// The foods the AI may match: her own foods first, then the basic foods.
function vcFoods() {
  const mine = myFoods().filter(f => !f.shared), ids = new Set(mine.map(f => f.id));
  return mine.concat(BASE.filter(f => !ids.has(f.id)));
}
const vcMine = f => !!(f && (S.foods[f.id] || S.uses[f.id]));
const vcName = f => f.name + (f.brand ? ' (' + f.brand + ')' : '');

// Second check on the AI: if it calls a food new but exactly one of her saved foods has all the words she said, use that one.
const VC_SKIP = new Set(['the', 'and', 'with', 'into', 'for', 'some', 'gram', 'grams', 'cup', 'piece', 'pieces', 'gramov', 'gramy', 'kus', 'kusy', 'kusov']);
function vcGuess(said) {
  const toks = norm(said).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(t => t.length >= 3 && !/\d/.test(t) && !VC_SKIP.has(t));
  if (!toks.length) return null;
  const hits = myFoods().filter(f => !f.shared && S.foods[f.id]).filter(f => {
    const n = norm(vcName(f));
    return toks.every(t => n.includes(t.length > 4 ? t.slice(0, -1) : t));
  });
  return hits.length === 1 ? hits[0] : null;
}
function vcDefaultMeal() {
  if (backToMeal) return backToMeal;
  const h = new Date().getHours();
  return h < 11 ? 'breakfast' : h < 15 ? 'lunch' : h >= 17 && h < 22 ? 'dinner' : 'snack';
}
function vcDays() { return [...new Set([addDays(today(), -1), today(), lastDay(), day])].sort(); }

async function vcAsk(text) {
  const foods = vcFoods();
  const list = foods.map((f, i) => `${i + 1}: ${vcName(f)}${f.serving && f.serving.g ? ` [${f.serving.label} = ${f.serving.g} g]` : ''}`).join('\n');
  const out = await aiCall(VOICE_SYSTEM + '\n\nThe food list:\n' + list, text, VOICE_SCHEMA);
  const n = v => { v = +v; return isFinite(v) && v >= 0 ? v : 0; };
  const named = (out.items || []).map(i => VC_MEALS.includes(i && i.meal) ? i.meal : '').find(Boolean);
  const when = { today: today(), yesterday: addDays(today(), -1), tomorrow: lastDay() };
  const rows = (out.items || []).filter(i => i && (i.name || i.said)).map(i => {
    const k = Math.round(+i.food_number);
    let food = k >= 1 && k <= foods.length ? foods[k - 1] : null;
    if (!food) food = vcGuess(i.said || i.name);
    return {
      said: String(i.said || '').slice(0, 80), grams: Math.round(n(i.grams)) || 100,
      meal: VC_MEALS.includes(i.meal) ? i.meal : named || vcDefaultMeal(),
      day: when[i.day] || day, food, keep: true,
      est: { name: String(i.name || i.said).slice(0, 80), kcal: n(i.kcal_per_100g), p: n(i.protein_per_100g), c: n(i.carbs_per_100g), f: n(i.fat_per_100g), fi: n(i.fiber_per_100g), su: n(i.sugars_per_100g), sf: n(i.saturated_fat_per_100g), sa: n(i.salt_per_100g) },
    };
  });
  return { rows, note: String(out.note || ''), pick: null };
}

/* ---------- the sheet ---------- */
function sheetVoice() {
  vc = null; vcStop();
  if (!S.aiKey) {
    return openSheet(`${shHead('🎤 Tell Spuddy')}<div class="sh-body">
    <div class="note">Say what you ate, for example “zemiakový bochník 150 g into breakfast, then maslo 20 g and 150 g of whole eggs”, and Spuddy logs it for you.<br><br>It uses the free AI helper, which needs a free key from Google first. That takes a few minutes, once.</div>
    <button class="btn" data-a="aiSetup">Set it up in the Me tab</button></div>`, true);
  }
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition, lang = S.voiceLang || 'en-US';
  openSheet(`${shHead('🎤 Tell Spuddy')}<div class="sh-body">
  <label class="f"><span>What did you eat?</span><textarea class="inp" id="vc-q" rows="3" placeholder="e.g. zemiakový bochník 150 g into breakfast, then maslo 20 g and 150 g of whole eggs"></textarea></label>
  ${SR ? `<div class="vcmic"><button class="btn ghost sm" id="vc-mic" data-a="vcMic">🎤 Speak</button><div class="seg vclang">${[['en-US', 'English'], ['sk-SK', 'Slovensky']].map(([k, l]) => `<button class="${lang === k ? 'on' : ''}" data-a="vcLang" data-l="${k}">${l}</button>`).join('')}</div></div>` : ''}
  <p class="muted small" style="margin:${SR ? '8px' : '0'} 0 12px">${SR ? 'Or tap the microphone on your keyboard.' : 'Tap the microphone on your keyboard to speak.'} Say the amounts and the meal. Foods you already have are taken from your foods.</p>
  <button class="btn" data-a="vcGo">Work it out</button>
  <div id="vc-out" style="margin-top:14px"></div></div>`);
}

function vcRowHtml(r, i) {
  const f = r.food, mine = vcMine(f);
  const tag = f ? (mine ? '✓ My foods' : '✓ Basic food') : '✨ New, AI estimate';
  const opt = (v, cur, l) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${l}</option>`;
  return `<div class="vcrow">
    <div class="row" style="gap:8px;align-items:flex-start"><div class="grow"><div class="n">${esc(f ? vcName(f) : r.est.name)}</div>${r.said ? `<div class="muted small">“${esc(r.said)}”</div>` : ''}</div><button class="x" data-a="vcDel" data-i="${i}" aria-label="Remove">✕</button></div>
    <button class="vctag ${f ? 'ok' : 'new'}" data-a="vcPick" data-i="${i}">${tag} <span class="caret">▾</span></button>
    <div class="vcctl"><input class="inp vcg" data-i="${i}" inputmode="decimal" value="${r1(r.grams)}"><span>g</span>
      <select class="inp vcm" data-i="${i}">${MEALS.map(m => opt(m[0], r.meal, m[1])).join('')}</select>
      <select class="inp vcd" data-i="${i}">${vcDays().map(d => opt(d, r.day, niceDate(d))).join('')}</select></div>
    <div class="small vck" id="vck-${i}"></div>
    ${f ? '' : `<label class="small vckeep"><input type="checkbox" data-a="vcKeep" data-i="${i}" ${r.keep ? 'checked' : ''}> Save to my foods for next time</label>`}
  </div>`;
}
const vcVals = r => r.food || r.est;
function vcKcal() {
  if (!vc) return;
  let tot = 0;
  vc.rows.forEach((r, i) => {
    const v = vcVals(r), k = r.grams / 100; tot += v.kcal * k;
    const el = $('#vck-' + i); if (el) el.innerHTML = `<b>${Math.round(v.kcal * k)} kcal</b> <span class="muted">· P ${r1(v.p * k)} · C ${r1(v.c * k)} · F ${r1(v.f * k)} · Fiber ${r1((v.fi || 0) * k)}</span>`;
  });
  const b = $('#vc-add'); if (b) b.textContent = `Add all · ${Math.round(tot)} kcal`;
}
function renderVoice() {
  const out = $('#vc-out'); if (!out || !vc) return;
  if (vc.pick !== null) return renderVoicePick();
  if (!vc.rows.length) { out.innerHTML = `<div class="note">${esc(vc.note || 'I could not find a food in that. Try again with a food and an amount.')}</div>`; return; }
  const anyNew = vc.rows.some(r => !r.food);
  out.innerHTML = `<div class="listhead" style="margin-top:0">Check before adding</div>${vc.rows.map(vcRowHtml).join('')}
  ${vc.note ? `<p class="muted small" style="margin:10px 0">${esc(vc.note)}</p>` : ''}
  <p class="muted small" style="margin:10px 0">Tap a label to choose a different food.${anyNew ? ' “New” foods are AI estimates, not a label.' : ''}</p>
  <button class="btn" id="vc-add" data-a="vcAdd">Add all</button>`;
  vcKcal();
}
// Choosing a different food for one line.
function renderVoicePick() {
  const r = vc.rows[vc.pick];
  $('#vc-out').innerHTML = `<div class="row" style="gap:8px;margin-bottom:10px"><button class="chip" data-a="vcBack">‹ Back</button><b class="grow">Which food is “${esc(r.said || r.est.name)}”?</b></div>
  <button class="food vcnew" data-a="vcNew"><div class="grow"><div class="n">✨ New: ${esc(r.est.name)}</div><div class="muted small">AI estimate · per 100 g</div></div><div class="k">${Math.round(r.est.kcal)} kcal</div></button>
  <input class="inp" id="vc-fq" type="search" placeholder="Search your foods…" autocomplete="off" autocorrect="off" style="margin:4px 0 10px">
  <div id="vc-flist"></div>`;
  vcPickList('');
}
function vcPickList(q) {
  const toks = norm(q).split(/\s+/).filter(Boolean);
  const match = f => { const hay = norm(f.name + ' ' + (f.brand || '')); return toks.every(t => hay.includes(t)); };
  const all = vcFoods().filter(match), mine = all.filter(vcMine), base = all.filter(f => !vcMine(f));
  const row = f => `<button class="food" data-a="vcChoose" data-id="${esc(f.id)}"><div class="grow"><div class="n">${esc(f.name)}</div><div class="muted small">${f.brand ? esc(f.brand) + ' · ' : ''}per 100 g</div></div>${badge(gradeOf(f))}<div class="k">${Math.round(f.kcal)} kcal</div></button>`;
  const el = $('#vc-flist'); if (!el) return;
  el.innerHTML = (mine.length ? '<div class="listhead">My foods</div>' + mine.slice(0, 60).map(row).join('') : '')
    + (base.length ? '<div class="listhead">Basic foods</div>' + base.slice(0, toks.length ? 60 : 30).map(row).join('') : '')
    || `<p class="center muted" style="margin-top:16px">Nothing found for “${esc(q)}”.</p>`;
}

const VC_PAUSE = 10000;   // stop listening after 10 seconds without new words
function vcStop() {
  if (vcRec) { const s = vcRec; vcRec = null; clearInterval(s.timer); try { s.rec && s.rec.stop(); } catch (e) { } }
  const b = $('#vc-mic'); if (b) { b.textContent = '🎤 Speak'; b.classList.remove('rec'); }
}
// One round of listening. When the phone ends it after a short silence, the next round adds to the text already there.
function vcListen(ses, SR) {
  if (vcRec !== ses || !$('#vc-q')) return vcStop();
  const start = $('#vc-q').value.trim(), rec = new SR();
  ses.rec = rec;
  rec.lang = S.voiceLang || 'en-US'; rec.continuous = true; rec.interimResults = true;
  rec.onresult = ev => {
    // Chrome on Android sends every new result as the whole sentence so far ("for", "for dinner", "for dinner I had"…),
    // where other browsers send only the new words. A result that repeats what is already there replaces it instead of being added.
    const parts = [];
    for (let i = 0; i < ev.results.length; i++) {
      const t = ev.results[i][0].transcript.trim(), b = t.toLowerCase(), last = (parts[parts.length - 1] || '').toLowerCase();
      if (!t || last.endsWith(b)) continue;
      if (last && b.startsWith(last)) parts[parts.length - 1] = t; else parts.push(t);
    }
    if (parts.length) ses.heard = Date.now();
    if ($('#vc-q') && vcRec === ses) $('#vc-q').value = (start ? start + ' ' : '') + parts.join(' ');
  };
  rec.onerror = ev => {
    if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') { ses.fatal = true; toast('Allow the microphone for Spuddy, or use the one on your keyboard'); }
    else if (ev.error === 'audio-capture') { ses.fatal = true; toast('The microphone is not available. Use the one on your keyboard.'); }
  };
  rec.onend = () => {
    if (vcRec !== ses || ses.rec !== rec) return;
    if (ses.fatal || Date.now() - ses.heard > VC_PAUSE) return vcStop();
    setTimeout(() => vcListen(ses, SR), 150);   // still within the pause: listen again
  };
  try { rec.start(); }
  catch (e) { toast('The microphone is not available here. Use the one on your keyboard.'); vcStop(); }
}

document.addEventListener('input', ev => {
  if (!vc) { return; }
  const t = ev.target;
  if (t.id === 'vc-fq') return vcPickList(t.value);
  if (t.classList.contains('vcg')) { const g = num(t.value); vc.rows[+t.dataset.i].grams = g > 0 ? g : 0; vcKcal(); }
});
document.addEventListener('change', ev => {
  const t = ev.target; if (!vc) return;
  if (t.classList.contains('vcm')) vc.rows[+t.dataset.i].meal = t.value;
  else if (t.classList.contains('vcd')) vc.rows[+t.dataset.i].day = t.value;
});

const VOICE_ACTIONS = {
  openVoice() { backToMeal = null; sheetVoice(); },
  vcLang(el) { S.voiceLang = el.dataset.l; save(); document.querySelectorAll('.vclang button').forEach(b => b.classList.toggle('on', b === el)); if (vcRec) { vcStop(); VOICE_ACTIONS.vcMic(); } },
  vcMic() {
    if (vcRec) return vcStop();
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition; if (!SR) return;
    // The phone ends listening after a second or two of silence. Spuddy starts it again straight away,
    // and only stops after VC_PAUSE of silence, or when Stop is pressed.
    const ses = { heard: Date.now(), rec: null, timer: setInterval(() => { if (vcRec === ses && Date.now() - ses.heard > VC_PAUSE) vcStop(); }, 500) };
    vcRec = ses;
    const b = $('#vc-mic'); if (b) { b.textContent = '⏹ Stop'; b.classList.add('rec'); }
    vcListen(ses, SR);
  },
  async vcGo() {
    vcStop();
    const q = $('#vc-q').value.trim();
    if (!q) return toast('Say or write what you ate first');
    if (aiBusy) return;
    aiBusy = true; vc = null;
    $('#vc-out').innerHTML = '<p class="center muted">Working it out… 🥔</p>';
    try { const res = await vcAsk(q); if (!$('#vc-out')) return; vc = res; renderVoice(); }
    catch (e) { const out = $('#vc-out'); if (out) out.innerHTML = `<div class="note">${esc(e.message)}</div>`; }
    finally { aiBusy = false; }
  },
  vcDel(el) { vc.rows.splice(+el.dataset.i, 1); renderVoice(); },
  vcKeep(el) { vc.rows[+el.dataset.i].keep = el.checked; },
  vcPick(el) { vc.pick = +el.dataset.i; renderVoice(); },
  vcBack() { vc.pick = null; renderVoice(); },
  vcNew() { vc.rows[vc.pick].food = null; vc.pick = null; renderVoice(); },
  vcChoose(el) { const f = getFood(el.dataset.id); if (f) vc.rows[vc.pick].food = f; vc.pick = null; renderVoice(); },
  vcAdd() {
    if (!vc) return;
    const rows = vc.rows.filter(r => r.grams > 0);
    if (!rows.length) return toast('Nothing to add');
    const away = new Set();
    rows.forEach(r => {
      let f = r.food;
      if (!f && r.keep) {
        // Saved like the other AI foods, so next time it is in her list.
        f = Object.values(S.foods).find(x => x.ai && norm(x.name) === norm(r.est.name));
        if (!f) { f = Object.assign({ id: 'c:' + uid(), custom: true, ai: true, brand: '', grade: '', serving: null, barcode: '' }, r.est); S.foods[f.id] = f; }
      }
      if (!f) f = Object.assign({ id: null, custom: true }, r.est);   // logged once, not kept in her foods
      const k = r.grams / 100;
      (S.log[r.day] || (S.log[r.day] = [])).push({ id: uid(), foodId: f.id, name: vcName(f), meal: r.meal, grams: r.grams, kcal: f.kcal * k, p: f.p * k, c: f.c * k, f: f.f * k, fi: (f.fi || 0) * k, gr: gradeOf(f) });
      if (f.id) { const u = S.uses[f.id] || (S.uses[f.id] = { n: 0 }); u.n++; }
      if (r.day !== day) away.add(r.day);
    });
    vc = null;
    save(); closeSheet(); render(); settleRewards(); render();
    toast((rows.length === 1 ? 'Added ✓' : `Added ${rows.length} foods ✓`) + (away.size ? ' (some for ' + [...away].map(d => niceDate(d)).join(', ') + ')' : ''));
  },
};
