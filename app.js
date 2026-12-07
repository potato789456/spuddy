'use strict';
/* Spuddy — everything is stored on this device in localStorage. */
const KEY = 'spuddy.v1';
const MEALS = [['breakfast', 'Breakfast', '🍳'], ['lunch', 'Lunch', '🥗'], ['dinner', 'Dinner', '🍲'], ['snack', 'Snacks', '🍎']];
const MILESTONES = [3, 7, 14, 21, 30, 45, 60, 90, 120, 180, 270, 365];
const COIN = '<svg class="coin" viewBox="0 0 20 20" aria-label="coins"><circle cx="10" cy="10" r="9" fill="#FFC83D" stroke="#D9920A" stroke-width="1.6"/><circle cx="10" cy="10" r="5.4" fill="none" stroke="#EBA417" stroke-width="1.5"/><path d="M6.2 5.6 Q8 4.2 10 4.2" fill="none" stroke="#FFF1B8" stroke-width="1.4" stroke-linecap="round"/></svg>';

const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => { const n = parseFloat(String(v == null ? '' : v).replace(',', '.')); return isFinite(n) ? n : NaN; };
const r1 = n => Math.round(n * 10) / 10;
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const dstr = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => dstr(new Date());
const lastDay = () => addDays(today(), 1);   // food can be logged ahead, for tomorrow
const parseD = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseD(s); d.setDate(d.getDate() + n); return dstr(d); };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

function load() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { }
  return Object.assign({
    profile: { sex: 'f', age: '', height: '', weight: '', activity: 1.375, pace: 0.5 },
    goal: { kcal: 1800, p: 110, c: 205, f: 60, fi: 25 },
    foods: {}, uses: {}, log: {}, coins: 0,
    owned: ['sprout', 'meadow', 'picket', 'lawn'], equipped: { hat: 'sprout', bg: 'meadow', fence: 'picket', ground: 'lawn' },
    rew: {}, ms: [], garden: [], orn: [], theme: 'light', onboarded: false,
  }, s);
}
let S = load();
normalize();
// Fill in anything an older save or backup doesn't have yet (garden list, fiber).
function normalize() {
  if (!Array.isArray(S.garden)) S.garden = [];
  S.garden = oneEach(S.garden);
  ['picket', 'lawn'].forEach(id => { if (!S.owned.includes(id)) S.owned.push(id); });
  if (!S.equipped.fence) S.equipped.fence = 'picket';
  if (!S.equipped.ground) S.equipped.ground = 'lawn';
  if (!S.share || typeof S.share !== 'object') S.share = {};
  S.share = Object.assign({ on: false, name: '', friends: [], cache: {}, ffoods: {}, frecipes: {} }, S.share);
  if (!Array.isArray(S.orn)) S.orn = [];
  if (!S.equipped.tint || typeof S.equipped.tint !== 'object') S.equipped.tint = {};
  if (typeof S.aiKey !== 'string') S.aiKey = '';
  if (!S.recipes || typeof S.recipes !== 'object') S.recipes = {};
  S.cloud = Object.assign({ on: false, key: '', last: 0, err: '' }, S.cloud || {});
  S.advent = Object.assign({ year: null, order: [], got: 0, placed: {} }, S.advent || {});
  if (!(S.goal.fi >= 0)) S.goal.fi = 25;
  Object.values(S.foods).forEach(f => { if (!(f.fi >= 0)) f.fi = 0; });
  Object.values(S.log).forEach(es => es.forEach(e => {
    if (e.fi >= 0) return;
    const f = S.foods[e.foodId] || BASE_MAP[e.foodId];
    if (f && !('fi' in f)) return;   // food list not refreshed yet: try again on the next start
    e.fi = f ? f.fi * e.grams / 100 : 0;
  }));
}
// Light / dark / follow the phone.
const darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
function applyTheme() {
  const dark = S.theme === 'dark' || (S.theme === 'auto' && darkQuery && darkQuery.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.content = dark ? '#1C1612' : '#FFF6E9';
}
if (darkQuery && darkQuery.addEventListener) darkQuery.addEventListener('change', applyTheme);
applyTheme();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('Could not save — storage is full'); } queueSync(); queueCloud(); };

let tab = S.onboarded ? 'today' : 'me';
let day = today();
let cur = null;        // amount sheet state
let addMeal = 'breakfast';
let shopTab = 'clothes';
let calMonth = null;
let backToMeal = null;   // set while the meal page is open, so other sheets return to it
const MEAL_SHARE = { breakfast: 0.3, lunch: 0.3, dinner: 0.3, snack: 0.1 };
let scanner = null, scanBusy = false;

/* ---------- data helpers ---------- */
const getFood = id => S.foods[id] || BASE_MAP[id] || partnerFoods().find(f => f.id === id);
const dayLog = d => S.log[d] || [];
const hasLog = d => dayLog(d).length > 0;
function totals(d) {
  const t = { kcal: 0, p: 0, c: 0, f: 0, fi: 0 };
  dayLog(d).forEach(e => { t.kcal += e.kcal; t.p += e.p; t.c += e.c; t.f += e.f; t.fi += e.fi || 0; });
  return t;
}
function streakInfo() {
  let d = today();
  if (!hasLog(d)) d = addDays(d, -1);
  let n = 0, start = null;
  while (hasLog(d)) { n++; start = d; d = addDays(d, -1); }
  return { n, start };
}
// Pick carbs (and nudge fat by a gram or two) so that 4P + 4C + 9F is exactly kcal.
function fitMacros(kcal, p, f) {
  for (const d of [0, 1, -1, 2, -2]) {
    const f2 = f + d, rest = kcal - 4 * p - 9 * f2;
    if (f2 >= 0 && rest >= 0 && rest % 4 === 0) return { kcal, p, c: rest / 4, f: f2 };
  }
  return { kcal, p, c: Math.max(0, (kcal - 4 * p - 9 * f) / 4), f };
}
const macroKcal = (p, c, f) => 4 * p + 4 * c + 9 * f;
function suggestGoal(p) {
  const w = num(p.weight), h = num(p.height), a = num(p.age);
  if (!(w > 0 && h > 0 && a > 0)) return null;
  const bmr = 10 * w + 6.25 * h - 5 * a + (p.sex === 'm' ? 5 : -161);
  const kcal = Math.max(1200, Math.round((bmr * num(p.activity) - num(p.pace) * 1100) / 10) * 10);
  return fitMacros(kcal, Math.round(w * 1.8), Math.round(kcal * 0.27 / 9));
}
const backupDue = () => S.cloud.on && !S.cloud.err ? false : S.lastBackup ? S.lastBackup <= addDays(today(), -7) : Object.keys(S.log).length >= 3;

/* ---------- health grade ---------- */
const isNum = v => typeof v === 'number' && v >= 0;
function gradeOf(f) {
  if (!f) return null;
  if (!f.custom && f.gr !== undefined) return f.gr;                       // built-in food
  if (/^[a-e]$/i.test(f.grade || '')) return f.grade.toUpperCase();       // official grade from the barcode database
  if (isNum(f.su) && isNum(f.sf) && isNum(f.sa)) return nutriGrade({ kcal: f.kcal, p: f.p, f: f.f, fi: f.fi || 0, su: f.su, sf: f.sf, sa: f.sa, fv: f.fv, type: f.type });
  return null;
}
function entryGrade(e) { const f = getFood(e.foodId); return f ? gradeOf(f) : (e.gr || null); }
// Grade for a meal or a day: average of the food grades, weighted by calories.
function mixGrade(es) {
  let w = 0, sum = 0, tot = 0;
  es.forEach(e => { tot += e.kcal; const g = entryGrade(e); if (g) { w += e.kcal; sum += e.kcal * 'EDCBA'.indexOf(g); } });
  return w > 0 && w >= tot * 0.5 ? 'EDCBA'[Math.round(sum / w)] : null;
}
const badge = g => g ? `<i class="qd q-${g}" title="Food quality ${g}"></i>` : '';

/* ---------- rewards ---------- */
function settleRewards() {
  const t = today(), msgs = [];
  let gained = 0;
  Object.keys(S.log).forEach(d => {
    if (!hasLog(d) || d > t) return;   // food logged ahead earns its coins when the day comes
    const r = S.rew[d] || (S.rew[d] = {});
    if (!r.log) { r.log = 1; gained += 10; msgs.push(`Day logged  +10 ${COIN}`); }
    if (d < t && r.goal !== 1) {
      // Target met = the day ended at or under the calorie goal.
      if (totals(d).kcal <= S.goal.kcal) { r.goal = 1; gained += 10; msgs.push(`Goal kept ${d === addDays(t, -1) ? 'yesterday' : 'on ' + niceDate(d)}  +10 ${COIN}`); }
      else r.goal = -1;
    }
  });
  const st = streakInfo();
  MILESTONES.forEach(m => {
    const k = st.start + ':' + m;
    if (st.n >= m && !S.ms.includes(k)) { S.ms.push(k); gained += m * 5; msgs.push(`${m}-day streak!  +${m * 5} ${COIN}`); }
  });
  if (gained) { S.coins += gained; save(); toast(msgs.slice(0, 4).join('\n')); }
}

/* ---------- toast ---------- */
let toastT;
function toast(msg, ms) {
  const el = $('#toast'); el.innerHTML = msg; el.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => el.hidden = true, ms || 2800);
}

/* ---------- views ---------- */
function niceDate(d) {
  const t = today();
  if (d === t) return 'Today';
  if (d === addDays(t, -1)) return 'Yesterday';
  if (d === addDays(t, 1)) return 'Tomorrow';
  return parseD(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}
function render() {
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  $('#tabs').hidden = !S.onboarded;
  $('#view').innerHTML = tab === 'today' ? viewToday() : tab === 'potato' ? viewPotato() : tab === 'friends' ? viewFriends() : viewMe();
  updMacroSum();
}
function macroBar(label, val, goal) {
  const pct = goal ? Math.min(100, val / goal * 100) : 0;
  return `<div class="macro"><div class="lab"><b>${label}</b><span>${Math.round(val)}/${r1(goal)} g</span></div><div class="bar"><i style="width:${pct}%"></i></div></div>`;
}
function viewToday() {
  const t = totals(day), g = S.goal, left = Math.round(g.kcal - t.kcal), over = left < 0;
  const C = 2 * Math.PI * 56, pct = Math.min(1, t.kcal / (g.kcal || 1));
  const st = streakInfo();
  const mood = hasLog(today()) ? 'happy' : 'sleepy';
  const meals = MEALS.map(([id, name]) => {
    const es = dayLog(day).filter(e => e.meal === id);
    const sum = Math.round(es.reduce((a, e) => a + e.kcal, 0));
    return `<div class="card meal"><div class="row" data-a="openMeal" data-meal="${id}"><div class="grow"><h3>${name} <span class="chev">›</span></h3><div class="muted small">${sum} / ${Math.round(S.goal.kcal * MEAL_SHARE[id])} kcal</div></div><button class="add" data-a="openAdd" data-meal="${id}" aria-label="Add food to ${name}">+</button></div>
    ${es.length ? `<div class="entries">${es.map(e => `<button class="entry" data-a="editEntry" data-id="${e.id}">${esc(e.name)} (${Math.round(e.kcal)} kcal)</button>`).join('')}</div>` : ''}</div>`;
  }).join('');
  return `<div class="head"><button data-a="tab" data-tab="potato" aria-label="Open potato">${potatoSVG({ hat: S.equipped.hat, hair: S.equipped.hair, glasses: S.equipped.glasses, costume: S.equipped.costume }, mood, 46)}</button>
    <h1 class="grow">Spuddy</h1><span class="pill">🔥 ${st.n}</span><span class="pill">${COIN} ${S.coins}</span></div>
  <div class="card hero ${over ? 'over' : ''}"><div class="summary">
    <div class="ring"><svg width="132" height="132" viewBox="0 0 132 132"><circle class="track" cx="66" cy="66" r="56" fill="none" stroke-width="13"/><circle class="prog" cx="66" cy="66" r="56" fill="none" stroke-width="13" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pct)}"/></svg>
      <div class="mid"><b>${Math.abs(left)}</b><span>kcal ${over ? 'over' : 'left'}</span></div></div>
    <div class="sumside"><div class="line"><span>Eaten</span><b>${Math.round(t.kcal)}</b></div><div class="line"><span>Goal</span><b>${g.kcal}</b></div><div class="line"><span>Food quality</span><b>${badge(mixGrade(dayLog(day))) || '–'}</b></div></div>
  </div><div class="macros">${macroBar('Protein', t.p, g.p)}${macroBar('Carbs', t.c, g.c)}${macroBar('Fat', t.f, g.f)}${macroBar('Fiber', t.fi, g.fi)}</div></div>
  <div class="daynav"><button data-a="day" data-d="-1" aria-label="Previous day">‹</button><button class="daybtn" data-a="openCal">${niceDate(day)} <span class="caret">▾</span></button><button data-a="day" data-d="1" aria-label="Next day" ${day >= lastDay() ? 'disabled' : ''}>›</button></div>
  <button class="btn ghost voicebtn" data-a="openVoice">🎤 Tell Spuddy what you ate</button>
  ${backupDue() ? `<div class="card"><b>🥔 Time for a backup</b><p class="muted small" style="margin:6px 0 12px">${S.lastBackup ? 'Your last backup was on ' + niceDate(S.lastBackup) + '.' : "You haven't saved a backup yet."} It keeps your foods, your days and your potato safe.</p><button class="btn sm" data-a="exportData">Save backup  +5 ${COIN}</button></div>` : ''}
  ${meals}${day === today() ? weekCard() : ''}`;
}
function potatoSays() {
  const st = streakInfo().n;
  if (!hasLog(today())) return st ? `Zzz… feed me to keep our ${st}-day streak! 🔥` : 'Zzz… log something to wake me up!';
  if (st >= 30) return `${st} days! You are unstoppable 💪`;
  if (st >= 7) return `${st} days in a row. So proud of you! 🥹`;
  if (st >= 2) return `${st} days in a row — keep going! 🌱`;
  return 'Yay, we started! See you tomorrow? 🌱';
}
const FIXED_SLOTS = ['bg', 'fence', 'ground'];   // always exactly one of each
function shopItem(i) {
  const owned = S.owned.includes(i.id);
  const on = i.cat === 'garden' ? S.garden.includes(i.id) : S.equipped[i.cat] === i.id;
  if (i.gift && !owned) return `<button class="item locked" data-a="item" data-id="${i.id}">${itemThumb(i, 78)}<div class="nm">${i.name}</div><div class="pr">🎁 Gift on 1 Dec</div></button>`;
  const label = on ? (i.cat === 'garden' ? 'In garden ✓' : FIXED_SLOTS.includes(i.cat) ? 'Using ✓' : i.cat === 'pet' ? 'With you ✓' : 'Wearing ✓') : owned ? 'Owned' : COIN + ' ' + i.price;
  return `<button class="item ${on ? 'on' : ''} ${owned ? 'owned' : 'locked'}" data-a="item" data-id="${i.id}">${itemThumb(i, 78)}<div class="nm">${i.name}</div><div class="pr">${label}</div></button>`;
}
/* Item page: a big preview, then buy / wear / colour */
let curItem = null;
const SCENIC = ['garden', 'pet', 'bg', 'fence', 'ground', 'lights'], UNDER_COSTUME = ['hair', 'hat', 'neck', 'outfit'];
function sheetItem(id, still) {
  const i = ITEM_MAP[id]; if (!i) return;
  curItem = id;
  const owned = S.owned.includes(id), on = i.cat === 'garden' ? S.garden.includes(id) : S.equipped[i.cat] === id;
  const eq = Object.assign({}, S.equipped);
  let pic;
  if (SCENIC.includes(i.cat)) {
    if (i.cat !== 'garden') eq[i.cat] = id;
    pic = gardenSVG(eq, i.cat === 'garden' && !on ? S.garden.concat(id) : S.garden, 'happy', S.advent.placed);
  } else {
    eq[i.cat] = id;
    if (UNDER_COSTUME.includes(i.cat)) delete eq.costume;
    pic = potatoSVG(eq, 'happy', 200);
  }
  const verb = i.cat === 'garden' ? ['Put in the garden', 'Take out of the garden'] : i.cat === 'pet' ? ['Bring along', 'Send home'] : i.cat === 'lights' ? ['Hang them up', 'Take them down'] : FIXED_SLOTS.includes(i.cat) ? ['Use this', ''] : ['Wear', 'Take off'];
  let act;
  if (i.gift && !owned) act = '<div class="note center">🎁 Arrives as a gift on 1 December.</div>';
  else if (!owned) act = S.coins >= i.price ? `<button class="btn" data-a="buyItem">Buy for ${COIN} ${i.price}</button>` : `<button class="btn" disabled>${COIN} ${i.price}</button><p class="center muted small" style="margin-top:8px">You need ${i.price - S.coins} more coins.</p>`;
  else if (on && !verb[1]) act = '<div class="note center">In use ✓</div>';
  else act = `<button class="btn ${on ? 'ghost' : ''}" data-a="toggleItem">${on ? verb[1] : verb[0]}</button>`;
  const t = TINTS[id], chosen = S.equipped.tint[id] || '';
  const colours = !t ? '' : !owned ? '<p class="center muted small" style="margin-top:12px">🎨 You can pick its colour once it is yours.</p>'
    : `<div class="listhead">Colour</div><div class="swatches">${[''].concat(PALETTE.filter(c => c !== t[0])).map(c => `<button class="sw ${c === chosen ? 'on' : ''}" data-a="tint" data-c="${c}" style="background:${c || t[0]}" aria-label="${c ? 'Colour' : 'Original colour'}"></button>`).join('')}</div>`;
  const swap = !on && SINGLE_SUBS.includes(i.sub) && S.garden.some(x => x !== id && ITEM_MAP[x] && ITEM_MAP[x].sub === i.sub) ? `<p class="center muted small" style="margin-top:10px">One at a time: this takes the place of the ${esc(ITEM_MAP[S.garden.find(x => x !== id && ITEM_MAP[x] && ITEM_MAP[x].sub === i.sub)].name.toLowerCase())}.</p>` : '';
  const beachNote = i.cat === 'lights' && S.equipped.bg === 'beach' && S.equipped.fence === 'picket' ? '<p class="center muted small" style="margin-top:10px">The beach has no fence, so pick another fence to see the lights.</p>' : '';
  const hidden = owned && on && UNDER_COSTUME.includes(i.cat) && S.equipped.costume ? '<p class="center muted small" style="margin-top:10px">Hidden while a costume is on.</p>' : '';
  openSheet(`${shHead(esc(i.name))}<div class="sh-body"><div class="preview ${SCENIC.includes(i.cat) ? 'scenic' : ''}">${pic}</div>${act}${swap}${beachNote}${hidden}${colours}</div>`, true);
  if (still) $('#sheet').style.animation = 'none';
}
function itemChanged() { save(); const y = window.scrollY; render(); window.scrollTo(0, y); sheetItem(curItem, true); }

function viewPotato() {
  const st = streakInfo();
  const sect = (title, items) => `<div class="listhead">${title}</div><div class="shop">${items.map(shopItem).join('')}</div>`;
  const shop = shopTab === 'clothes'
    ? CATS.map(([cat, title]) => sect(title, ITEMS.filter(i => i.cat === cat))).join('')
    : GARDEN_SUBS.map(sub => sect(sub, ITEMS.filter(i => i.sub === sub))).join('') + sect('Pets', ITEMS.filter(i => i.cat === 'pet')) + sect('Fences', ITEMS.filter(i => i.cat === 'fence')) + sect('Fence lights', ITEMS.filter(i => i.cat === 'lights')) + sect('Ground', ITEMS.filter(i => i.cat === 'ground')) + sect('Scenery', ITEMS.filter(i => i.cat === 'bg'));
  return `<div class="head"><h1 class="grow">My garden</h1><span class="pill">🔥 ${st.n}</span><span class="pill">${COIN} ${S.coins}</span></div>
  <div class="gardenwrap">${gardenSVG(S.equipped, S.garden, hasLog(today()) ? 'happy' : 'sleepy', S.advent.placed)}<div class="bubble">${potatoSays()}</div>${S.owned.includes('xmastree') ? '<button class="btn ghost sm" style="margin-top:10px" data-a="openTree">🎄 Decorate the Christmas tree</button>' : ''}</div>
  <div class="seg shoptabs"><button class="${shopTab === 'clothes' ? 'on' : ''}" data-a="shopTab" data-t="clothes">👕 Clothes</button><button class="${shopTab === 'garden' ? 'on' : ''}" data-a="shopTab" data-t="garden">🌻 Garden</button></div>
  ${shop}
  <div class="card" style="margin-top:18px"><div class="earn"><b>How to earn coins</b>
    <div><span>Log food on a day</span><b>+10 ${COIN}</b></div><div><span>Stay at or under your calorie goal</span><b>+10 ${COIN}</b></div>
    <div><span>Streaks (3, 7, 14, 21, 30… days)</span><b>+5 ${COIN} per day</b></div><div><span>Weekly backup</span><b>+5 ${COIN}</b></div></div></div>`;
}
function viewMe() {
  const p = S.profile, g = S.goal;
  const opt = (v, cur, label) => `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${label}</option>`;
  return `<div class="head"><h1 class="grow">${S.onboarded ? 'Me & my goal' : 'Welcome! 🥔'}</h1></div>
  ${S.onboarded ? '' : `<div class="card stage">${potatoSVG(S.equipped, 'happy', 150)}<div class="bubble">Hi! I'm your potato. Set your daily calories and macros below — or let me suggest them.</div></div>`}
  <div class="card"><b>My daily goal</b>
    <label class="f" style="margin-top:10px"><span>Calories (kcal)</span><input class="inp" id="g-kcal" inputmode="numeric" value="${g.kcal}"></label>
    <div class="grid2" style="grid-template-columns:1fr 1fr 1fr">
    <label class="f"><span>Protein (g)</span><input class="inp" id="g-p" inputmode="decimal" value="${g.p}"></label>
    <label class="f"><span>Carbs (g)</span><input class="inp" id="g-c" inputmode="decimal" value="${g.c}"></label>
    <label class="f"><span>Fat (g)</span><input class="inp" id="g-f" inputmode="decimal" value="${g.f}"></label></div>
    <div id="macrosum"></div>
    <label class="f"><span>Fiber (g) — tracked, but not part of the calorie sum</span><input class="inp" id="g-fi" inputmode="decimal" value="${g.fi}"></label>
    <button class="btn ghost sm" data-a="fitCarbs" style="margin-bottom:10px">Fill the rest with carbs</button>
    <button class="btn" data-a="saveMe">${S.onboarded ? 'Save' : "Let's go!"}</button></div>
  <div class="card"><b>Not sure? Let the potato suggest</b><p class="muted small" style="margin:6px 0 12px">Optional. It fills in the goal above and you can still change every number.</p><div class="grid2">
    <label class="f"><span>Sex</span><select class="inp" id="p-sex">${opt('f', p.sex, 'Female')}${opt('m', p.sex, 'Male')}</select></label>
    <label class="f"><span>Age</span><input class="inp" id="p-age" inputmode="numeric" value="${esc(p.age)}"></label>
    <label class="f"><span>Height (cm)</span><input class="inp" id="p-height" inputmode="decimal" value="${esc(p.height)}"></label>
    <label class="f"><span>Weight (kg)</span><input class="inp" id="p-weight" inputmode="decimal" value="${esc(p.weight)}"></label></div>
    <label class="f"><span>Activity</span><select class="inp" id="p-activity">${opt(1.2, p.activity, 'Mostly sitting')}${opt(1.375, p.activity, 'Light (1–3 workouts a week)')}${opt(1.55, p.activity, 'Moderate (3–5 workouts a week)')}${opt(1.725, p.activity, 'Very active (6–7 workouts a week)')}</select></label>
    <label class="f"><span>Pace</span><select class="inp" id="p-pace">${opt(0, p.pace, 'Maintain weight')}${opt(0.25, p.pace, 'Gentle: about −0.25 kg a week')}${opt(0.5, p.pace, 'Steady: about −0.5 kg a week')}</select></label>
    <button class="btn ghost sm" data-a="suggest">✨ Suggest my goal</button></div>
  ${S.onboarded ? `<div class="card"><b>Appearance</b><div class="seg" style="margin-top:10px">${[['light', 'Light'], ['dark', 'Dark'], ['auto', 'Same as phone']].map(([k, l]) => `<button class="${S.theme === k ? 'on' : ''}" data-a="theme" data-t="${k}">${l}</button>`).join('')}</div></div>` : ''}
  ${S.onboarded ? `<div class="card" id="ai-card"><b>✨ AI helper</b><p class="muted small" style="margin:6px 0 12px">Describe a food in your own words and the AI works out its calories and macros. It needs a free Gemini key from aistudio.google.com (no card), which is kept on this phone only. What you type there is sent to Google to get the answer.</p>
    <label class="f"><span>${S.aiKey ? 'Key saved ✓ — paste a new one to replace it' : 'Gemini API key (free)'}</span><input class="inp" id="ai-key" type="password" autocomplete="off" value="${esc(S.aiKey)}" placeholder="Paste the key here"></label>
    <button class="btn ghost sm" data-a="saveKey">Save key</button></div>` : ''}
  ${cloudCard()}
  ${S.onboarded ? `<div class="card"><b>Backup file</b><p class="muted small" style="margin:6px 0 12px">A backup file holds all your foods, every logged day and your potato with its clothes and garden. Save it to Files / iCloud Drive about once a week.</p>
    <p class="small" style="margin-bottom:12px"><b>Last backup:</b> ${S.lastBackup ? niceDate(S.lastBackup) : 'never'}</p>
    <div class="btns"><button class="btn ghost sm" data-a="exportData">Save backup</button><button class="btn ghost sm" data-a="importData">Restore</button></div>
    <input type="file" id="importFile" accept="application/json,.json" hidden></div>` : ''}`;
}
// Live check that protein, carbs and fat add up to the calorie goal.
function goalFields() {
  const v = id => { const n = num($(id).value); return n >= 0 ? n : 0; };
  return { kcal: Math.round(v('#g-kcal')), p: v('#g-p'), c: v('#g-c'), f: v('#g-f'), fi: v('#g-fi') };
}
function macrosOk(g) { return Math.abs(macroKcal(g.p, g.c, g.f) - g.kcal) < 0.5; }
function updMacroSum() {
  const el = $('#macrosum'); if (!el) return;
  const g = goalFields(), sum = macroKcal(g.p, g.c, g.f), d = Math.round((sum - g.kcal) * 10) / 10;
  const ok = macrosOk(g);
  el.className = 'macrosum ' + (ok ? 'ok' : 'bad');
  el.innerHTML = `<div class="small">Protein ${r1(g.p * 4)} + Carbs ${r1(g.c * 4)} + Fat ${r1(g.f * 9)} kcal</div><b>= ${r1(sum)} kcal ${ok ? '✓ matches your goal' : d > 0 ? `· ${d} kcal over your ${g.kcal}` : `· ${-d} kcal under your ${g.kcal}`}</b>`;
}
function setGoalFields(g) { $('#g-kcal').value = g.kcal; $('#g-p').value = g.p; $('#g-c').value = g.c; $('#g-f').value = g.f; updMacroSum(); }
// When the calories change, scale the macros to the new number so they still add up.
function rescaleMacros() {
  const g = goalFields(), old = macroKcal(g.p, g.c, g.f);
  if (!(g.kcal >= 800) || !(old > 0) || macrosOk(g)) return updMacroSum();
  const k = g.kcal / old;
  setGoalFields(fitMacros(g.kcal, Math.round(g.p * k), Math.round(g.f * k)));
  toast('Macros adjusted to ' + g.kcal + ' kcal');
}
function readProfile() {
  return { sex: $('#p-sex').value, age: $('#p-age').value.trim(), height: $('#p-height').value.trim(), weight: $('#p-weight').value.trim(), activity: num($('#p-activity').value), pace: num($('#p-pace').value) };
}

/* ---------- sheets ---------- */
function openSheet(html, auto, cls) {
  const s = $('#sheet'); s.innerHTML = html; s.classList.toggle('auto', !!auto); s.classList.toggle('mealsheet', cls === 'meal'); s.hidden = false; $('#backdrop').hidden = false;
  // restart animation
  s.style.animation = 'none'; void s.offsetWidth; s.style.animation = '';
}
function closeSheet() {
  stopScanner(); if (typeof camEnd === 'function') camEnd(null); if (typeof vcStop === 'function') { vcStop(); vc = null; }
  $('#sheet').hidden = true; $('#backdrop').hidden = true; $('#sheet').innerHTML = ''; cur = null;
}
const shHead = title => `<div class="sh-head"><h2>${title}</h2><button class="x" data-a="closeSheet" aria-label="Close">✕</button></div>`;

/* Meal page: everything in one meal */
function sheetMeal(id) {
  backToMeal = id; addMeal = id;
  const name = MEALS.find(m => m[0] === id)[1], es = dayLog(day).filter(e => e.meal === id), sh = MEAL_SHARE[id], g = S.goal;
  const m = { kcal: 0, p: 0, c: 0, f: 0, fi: 0 };
  es.forEach(e => { m.kcal += e.kcal; m.p += e.p; m.c += e.c; m.f += e.f; m.fi += e.fi || 0; });
  const budget = Math.round(g.kcal * sh), over = m.kcal > budget * 1.05;
  const C = 2 * Math.PI * 30;
  const ring = (label, val, goal, color) => `<div class="mring"><div class="rw"><svg width="72" height="72" viewBox="0 0 76 76"><circle cx="38" cy="38" r="30" fill="none" stroke="${color}" stroke-opacity=".22" stroke-width="7"/><circle cx="38" cy="38" r="30" fill="none" stroke="${color}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - (goal ? Math.min(1, val / goal) : 0))}" transform="rotate(-90 38 38)"/></svg><div class="rm"><b>${Math.round(val)}</b><span>/${Math.round(goal)} g</span></div></div><div class="rl">${label}</div></div>`;
  openSheet(`<div class="sh-head"><button class="chip" data-a="openAdd" data-meal="${id}">＋ Add food</button>${prevMeal(id, day) ? `<button class="chip" style="margin-left:8px" data-a="repeatMeal" data-meal="${id}">↺ Last time</button>` : ''}<span class="grow"></span><button class="btn sm donebtn" data-a="closeSheet">Done</button></div>
  <div class="sh-body"><h2 class="mtitle">${name} ${badge(mixGrade(es))}</h2><p class="center muted" style="margin-bottom:8px">${niceDate(day)} · <b style="color:var(--ink)">${Math.round(m.kcal)}</b> / ${budget} kcal</p>
  <div class="bar mbar"><i style="width:${budget ? Math.min(100, m.kcal / budget * 100) : 0}%;background:${over ? 'var(--red)' : 'var(--green)'}"></i></div>
  <div class="mrings">${ring('Protein', m.p, g.p * sh, '#F06A5E')}${ring('Carbs', m.c, g.c * sh, '#FF9F45')}${ring('Fat', m.f, g.f * sh, '#6FA8F5')}${ring('Fiber', m.fi, g.fi * sh, '#6DBE5A')}</div>
  ${es.length ? es.map(e => `<button class="mfood" data-a="editEntry" data-id="${e.id}"><div class="n">${esc(e.name)}</div><div class="d">${badge(entryGrade(e))}${Math.round(e.kcal)} kcal, ${r1(e.grams)} g <span>· P ${r1(e.p)} · C ${r1(e.c)} · F ${r1(e.f)} · Fiber ${r1(e.fi || 0)}</span></div></button>`).join('') + `<button class="btn ghost sm" style="margin-top:18px" data-a="saveRecipe" data-meal="${id}">⭐ Save as a meal</button>`
      : `<p class="center muted" style="margin-top:26px">Nothing logged for ${name.toLowerCase()} yet.</p>`}</div>`, false, 'meal');
}

/* Calendar */
// Dot: calories against the goal. Face: how many of three daily checks were met.
function dayMark(d) {
  if (!hasLog(d)) return null;
  const t = totals(d), g = S.goal, over = t.kcal - g.kcal;
  const gr = mixGrade(dayLog(d));
  return { color: over <= 0 ? 'g' : over <= 100 ? 'o' : 'r', gr };
}
function sheetCal() {
  const [y, m] = calMonth.split('-').map(Number), first = new Date(y, m - 1, 1), n = new Date(y, m, 0).getDate(), t = today();
  let cells = '<i></i>'.repeat((first.getDay() + 6) % 7);
  for (let d = 1; d <= n; d++) {
    const ds = `${calMonth}-${String(d).padStart(2, '0')}`, mk = dayMark(ds);
    cells += `<button class="cd ${ds === day ? 'sel' : ''} ${ds === t ? 'now' : ''}" data-a="pickDay" data-d="${ds}" ${ds > lastDay() ? 'disabled' : ''}><span>${d}</span><em>${mk ? `<i class="cbar ${mk.color}"></i>${badge(mk.gr)}` : ''}</em></button>`;
  }
  openSheet(`<div class="sh-head"><button class="x" data-a="calNav" data-d="-1" aria-label="Previous month">‹</button><h2 class="center">${first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</h2><button class="x" data-a="calNav" data-d="1" aria-label="Next month" ${calMonth >= lastDay().slice(0, 7) ? 'disabled' : ''}>›</button><button class="x" data-a="closeSheet" aria-label="Close">✕</button></div>
  <div class="sh-body"><div class="cal wk">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(w => `<b>${w}</b>`).join('')}</div><div class="cal">${cells}</div>
  <div class="legend"><b>Calories (line)</b><div><i class="cbar g"></i> At or under the calorie goal</div><div><i class="cbar o"></i> Up to 100 kcal over</div><div><i class="cbar r"></i> More than 100 kcal over</div>
  <b style="margin-top:8px">Food quality (dot)</b><div>${['A', 'B', 'C', 'D', 'E'].map(badge).join(' ')} &nbsp;from best to worst — the average of everything eaten that day</div></div></div></div>`, true);
}

/* Add food: search list */
function sheetAdd() {
  const meal = MEALS.find(m => m[0] === addMeal);
  openSheet(`${shHead('Add to ' + meal[1])}
  <div style="padding:0 16px"><input class="inp" id="q" type="search" placeholder="Search food…" autocomplete="off" autocorrect="off">
  <div class="btns" style="margin-top:10px"><button class="btn ghost sm" data-a="scan">📷 Scan</button><button class="btn ghost sm" data-a="newFood">＋ New food</button><button class="btn ghost sm" data-a="openAI">✨ Ask AI</button></div></div>
  <div class="sh-body" id="foodlist"></div>`);
  renderFoodList('');
}
function foodRow(f) {
  return `<div class="row" style="gap:6px"><button class="food grow" data-a="pick" data-id="${esc(f.id)}"><div class="grow"><div class="n">${esc(f.name)}</div><div class="muted small">${f.brand ? esc(f.brand) + ' · ' : ''}${f.shared ? 'from ' + esc(f.owner) + ' · ' : ''}per 100 g</div></div>${badge(gradeOf(f))}<div class="k">${Math.round(f.kcal)} kcal</div></button>${f.shared ? '' : `<button class="edit" style="margin-bottom:8px" data-a="editFood" data-id="${esc(f.id)}" aria-label="Edit food">✏️</button>`}</div>`;
}
function myFoods() {
  const ids = new Set([...Object.keys(S.foods), ...Object.keys(S.uses)]);
  return [...ids].map(getFood).filter(Boolean).sort((a, b) => ((S.uses[b.id] || {}).n || 0) - ((S.uses[a.id] || {}).n || 0) || a.name.localeCompare(b.name));
}
function renderFoodList(q) {
  const toks = norm(q).split(/\s+/).filter(Boolean);
  const match = f => { const hay = norm(f.name + ' ' + (f.brand || '') + ' ' + (f.barcode || '')); return toks.every(t => hay.includes(t)); };
  const mine = myFoods().filter(match), mineIds = new Set(mine.map(f => f.id));
  const base = BASE.filter(f => !mineIds.has(f.id) && match(f));
  let html = '';
  const rmatch = r => { const hay = norm(r.name + ' ' + r.items.map(e => e.n).join(' ')); return toks.every(t => hay.includes(t)); };
  const recs = myRecipes().filter(rmatch), precs = partnerRecipes().filter(rmatch);
  if (recs.length) html += `<div class="listhead">My meals</div>` + recs.map(recipeRow).join('');
  if (precs.length) html += `<div class="listhead">Meals from your partner</div>` + precs.map(recipeRow).join('');
  if (mine.length) html += `<div class="listhead">My foods</div>` + mine.map(foodRow).join('');
  const theirs = partnerFoods().filter(match);
  if (theirs.length) html += `<div class="listhead">Shared by your partner</div>` + theirs.map(foodRow).join('');
  if (base.length) html += `<div class="listhead">${toks.length ? 'Basic foods' : 'All basic foods'}</div>` + base.map(foodRow).join('');
  if (!mine.length && !base.length && !theirs.length && !recs.length && !precs.length) html = `<div class="card center" style="margin-top:16px"><p style="margin-bottom:12px">Nothing found for “${esc(q)}”.</p><button class="btn sm" data-a="newFood">＋ Add it as a new food</button></div>`;
  $('#foodlist').innerHTML = html;
}

/* Amount */
function sheetAmount(food, entry) {
  cur = { food, entry: entry || null, meal: entry ? entry.meal : addMeal, unit: 'g', amount: entry ? r1(entry.grams) : (food.serving ? 1 : 100) };
  if (!entry && food.serving) cur.unit = 's';
  const f = food;
  openSheet(`${shHead(esc(f.name))}
  <div class="sh-body">
  <div class="bigkcal"><span id="a-kcal">0</span> <span style="font-size:18px" class="muted">kcal</span> ${badge(gradeOf(f))}</div>
  <div class="tri four"><div><b id="a-p">0</b><span class="muted small">protein</span></div><div><b id="a-c">0</b><span class="muted small">carbs</span></div><div><b id="a-f">0</b><span class="muted small">fat</span></div><div><b id="a-fi">0</b><span class="muted small">fiber</span></div></div>
  <label class="f"><span>How much?</span><input class="inp" id="amount" inputmode="decimal" value="${cur.amount}"></label>
  ${f.serving ? `<div class="seg" style="margin-bottom:14px"><button data-a="unit" data-u="s">${esc(f.serving.label)} (${f.serving.g} g)</button><button data-a="unit" data-u="g">grams</button></div>` : ''}
  <div class="chips" id="quick" style="margin-bottom:16px"></div>
  <button class="btn" data-a="saveEntry">${entry ? 'Save' : 'Add'}</button>
  ${entry ? '<button class="btn danger" style="margin-top:10px" data-a="delEntry">Remove</button>' : ''}</div>`, true);
  updAmount();
}
function curGrams() { const a = num($('#amount').value); if (!(a > 0)) return 0; return cur.unit === 's' ? a * cur.food.serving.g : a; }
function updAmount() {
  if (!cur) return;
  const g = curGrams(), f = cur.food, k = g / 100;
  $('#a-kcal').textContent = Math.round(f.kcal * k); $('#a-p').textContent = r1(f.p * k) + ' g'; $('#a-c').textContent = r1(f.c * k) + ' g'; $('#a-f').textContent = r1(f.f * k) + ' g'; $('#a-fi').textContent = r1((f.fi || 0) * k) + ' g';
  document.querySelectorAll('#sheet .seg button').forEach(b => b.classList.toggle('on', b.dataset.u === cur.unit));
  const quick = cur.unit === 's' ? [0.5, 1, 2, 3] : [50, 100, 150, 200, 250];
  $('#quick').innerHTML = quick.map(v => `<button class="chip" data-a="quick" data-v="${v}">${v}${cur.unit === 's' ? '×' : ' g'}</button>`).join('');
}

/* Food form (new / edit / from barcode) */
function sheetFood(f, note) {
  f = f || {};
  const v = x => (x === undefined || x === null || (typeof x === 'number' && isNaN(x))) ? '' : esc(x);
  openSheet(`${shHead(f.id ? 'Edit food' : 'New food')}
  <div class="sh-body">${note ? `<div class="note">${note}</div>` : ''}
  <button class="btn ghost sm" data-a="labelPhoto">📷 Fill in from a photo of the label</button><div id="lb-msg" style="margin-bottom:12px"></div>
  <input type="hidden" id="f-id" value="${v(f.id)}">
  <label class="f"><span>Name</span><input class="inp" id="f-name" value="${v(f.name)}" placeholder="e.g. Tvaroh jemný hrudkovitý"></label>
  <label class="f"><span>Brand (optional)</span><input class="inp" id="f-brand" value="${v(f.brand)}" placeholder="e.g. Rajo"></label>
  <p class="listhead" style="margin-top:4px">Per 100 g (from the label)</p>
  <div class="grid2"><label class="f"><span>Calories (kcal)</span><input class="inp" id="f-kcal" inputmode="decimal" value="${v(f.kcal)}"></label>
  <label class="f"><span>Protein (g)</span><input class="inp" id="f-p" inputmode="decimal" value="${v(f.p)}"></label>
  <label class="f"><span>Carbs (g)</span><input class="inp" id="f-c" inputmode="decimal" value="${v(f.c)}"></label>
  <label class="f"><span>Fat (g)</span><input class="inp" id="f-f" inputmode="decimal" value="${v(f.f)}"></label></div>
  <div class="grid2"><label class="f"><span>Fiber (g, optional)</span><input class="inp" id="f-fi" inputmode="decimal" value="${v(f.fi)}"></label>
  <label class="f"><span>One portion (g, optional)</span><input class="inp" id="f-serv" inputmode="decimal" value="${v(f.serving && f.serving.g)}" placeholder="e.g. 250"></label></div>
  <p class="listhead" style="margin-top:4px">For the health grade (optional, per 100 g)</p>
  <div class="grid2" style="grid-template-columns:1fr 1fr 1fr"><label class="f"><span>Sugars (g)</span><input class="inp" id="f-su" inputmode="decimal" value="${v(f.su)}"></label>
  <label class="f"><span>Saturated fat (g)</span><input class="inp" id="f-sf" inputmode="decimal" value="${v(f.sf)}"></label>
  <label class="f"><span>Salt (g)</span><input class="inp" id="f-sa" inputmode="decimal" value="${v(f.sa)}"></label></div>
  <p class="muted small" style="margin:-4px 0 12px">${/^[a-e]$/i.test(f.grade || '') ? 'This product has an official grade from the barcode database: ' + f.grade.toUpperCase() + ' ' + badge(f.grade.toUpperCase()) : 'Fill in all three to get an A–E grade for this food.'}</p>
  <input type="hidden" id="f-grade" value="${v(f.grade)}">
  <label class="f"><span>Barcode (optional)</span><input class="inp" id="f-barcode" inputmode="numeric" value="${v(f.barcode)}"></label>
  <button class="btn" data-a="saveFood">Save food</button>
  ${!f.id || (BASE_MAP[f.id] && !S.foods[f.id]) ? '' : `<button class="btn danger" style="margin-top:10px" data-a="delFood">${BASE_MAP[f.id] ? 'Put the original values back' : 'Delete food'}</button>`}</div>`);
}

/* Scanner */
function sheetScan() {
  scanBusy = false;
  openSheet(`${shHead('Scan barcode')}
  <div class="sh-body"><div id="reader"></div><p class="muted small center" id="scanhint" style="margin-bottom:14px">Point the camera at the barcode.</p>
  <div class="row"><input class="inp grow" id="code" inputmode="numeric" placeholder="…or type the number"><button class="btn sm" style="width:auto;padding:13px 18px" data-a="lookup">Find</button></div></div>`);
  startScanner();
}
async function startScanner() {
  const hint = t => { const h = $('#scanhint'); if (h) h.textContent = t; };
  if (!window.Html5Qrcode) { $('#reader').hidden = true; return hint('Camera scanner is not available right now — type the barcode number below.'); }
  try {
    const F = Html5QrcodeSupportedFormats;
    scanner = new Html5Qrcode('reader', { formatsToSupport: [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E], experimentalFeatures: { useBarCodeDetectorIfSupported: true }, verbose: false });
    await scanner.start({ facingMode: 'environment' }, { fps: 10, qrbox: (w, h) => ({ width: Math.max(60, Math.floor(w * 0.85)), height: Math.max(60, Math.floor(Math.min(h * 0.5, 170))) }) }, code => onCode(code), () => { });
  } catch (e) {
    scanner = null; const r = $('#reader'); if (r) r.hidden = true;
    hint('Could not open the camera. Allow camera access, or type the barcode number below.');
  }
}
async function stopScanner() {
  const s = scanner; scanner = null;
  if (s) { try { await s.stop(); } catch (e) { } try { s.clear(); } catch (e) { } }
}
async function onCode(code) {
  code = String(code).replace(/\D/g, '');
  if (!code || scanBusy) return;
  scanBusy = true;
  await stopScanner();
  const mine = Object.values(S.foods).find(f => f.barcode === code);
  if (mine) return sheetAmount(mine);
  const theirs = partnerFoods().find(f => f.barcode && f.barcode === code);
  if (theirs) return sheetAmount(theirs);
  const h = $('#scanhint'); if (h) h.textContent = 'Looking up ' + code + '…';
  let found = null;
  try {
    const res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name,product_name_sk,brands,nutriments,serving_quantity,nutriscore_grade`);
    const j = await res.json();
    if (j && j.status === 1 && j.product) {
      const p = j.product, n = p.nutriments || {};
      const kcal = n['energy-kcal_100g'] != null ? num(n['energy-kcal_100g']) : (n['energy_100g'] != null ? num(n['energy_100g']) / 4.184 : NaN);
      const sq = num(p.serving_quantity);
      found = { name: p.product_name_sk || p.product_name || '', brand: (p.brands || '').split(',')[0].trim(), kcal: isNaN(kcal) ? '' : Math.round(kcal), p: r1(num(n.proteins_100g)), c: r1(num(n.carbohydrates_100g)), f: r1(num(n.fat_100g)), fi: r1(num(n.fiber_100g)), su: r1(num(n.sugars_100g)), sf: r1(num(n['saturated-fat_100g'])), sa: Math.round(num(n.salt_100g) * 100) / 100, grade: /^[a-e]$/i.test(p.nutriscore_grade || '') ? p.nutriscore_grade : '', serving: sq > 0 ? { g: sq } : null, barcode: code };
    }
  } catch (e) { }
  if (found) sheetFood(found, '✅ Found it! Please check the numbers against the label, then save — next time it will be in your foods.');
  else sheetFood({ barcode: code }, "🥔 I don't know this one yet. Fill it in once from the label and I'll remember it forever.");
}

/* ---------- swipe a logged food left to remove it from the meal ---------- */
let undo = null, sw = null, swBlockClick = false;
function refreshMealSheet() {
  if (backToMeal && !$('#sheet').hidden && $('#sheet').classList.contains('mealsheet')) { sheetMeal(backToMeal); $('#sheet').style.animation = 'none'; }
}
function removeEntry(id) {
  const list = dayLog(day), i = list.findIndex(e => e.id === id);
  if (i < 0) return;
  undo = { day, i, e: list[i] };
  list.splice(i, 1);
  if (!list.length) delete S.log[day];
  save(); render(); refreshMealSheet();
  toast(`Removed ${esc(undo.e.name)} <button class="undo" data-a="undoDel">Undo</button>`, 5000);
}
document.addEventListener('touchstart', ev => {
  const el = ev.target.closest('[data-a="editEntry"]');
  sw = el && ev.touches.length === 1 ? { el, x: ev.touches[0].clientX, y: ev.touches[0].clientY, dx: 0, on: false } : null;
}, { passive: true });
document.addEventListener('touchmove', ev => {
  if (!sw) return;
  const dx = ev.touches[0].clientX - sw.x, dy = ev.touches[0].clientY - sw.y;
  if (!sw.on) {
    if (Math.abs(dy) > 12 && Math.abs(dy) >= Math.abs(dx)) { sw = null; return; }
    if (dx < -12 && Math.abs(dx) > Math.abs(dy) * 1.5) sw.on = true; else return;
  }
  sw.dx = Math.min(0, dx);
  sw.el.style.transition = 'none'; sw.el.style.transform = `translateX(${sw.dx}px)`;
  sw.el.classList.toggle('swdel', sw.dx < -90);
}, { passive: true });
function swipeEnd(cancel) {
  const w = sw; sw = null;
  if (!w || !w.on) return;
  swBlockClick = true; setTimeout(() => swBlockClick = false, 400);
  if (!cancel && w.dx < -90) {
    w.el.style.transition = 'transform .15s, opacity .15s'; w.el.style.transform = 'translateX(-110%)'; w.el.style.opacity = '0';
    setTimeout(() => removeEntry(w.el.dataset.id), 150);
  } else { w.el.style.transition = 'transform .15s'; w.el.style.transform = ''; w.el.classList.remove('swdel'); }
}
document.addEventListener('touchend', () => swipeEnd(false));
document.addEventListener('touchcancel', () => swipeEnd(true));

/* ---------- actions ---------- */
const A = {
  tab(el) { tab = el.dataset.tab; render(); window.scrollTo(0, 0); if (tab === 'friends') fetchFriends(); },
  day(el) { const d = addDays(day, +el.dataset.d); if (d <= lastDay()) { day = d; render(); } },
  closeSheet() {
    if (backToMeal && !$('#sheet').classList.contains('mealsheet')) { stopScanner(); return sheetMeal(backToMeal); }
    backToMeal = null; closeSheet();
  },
  openMeal(el) { sheetMeal(el.dataset.meal); },
  theme(el) { S.theme = el.dataset.t; save(); applyTheme(); const y = window.scrollY; render(); window.scrollTo(0, y); },
  undoDel() {
    if (!undo) return;
    const list = S.log[undo.day] || (S.log[undo.day] = []);
    list.splice(Math.min(undo.i, list.length), 0, undo.e); undo = null;
    save(); render(); refreshMealSheet(); $('#toast').hidden = true;
  },
  openCal() { calMonth = day.slice(0, 7); sheetCal(); },
  calNav(el) { const [y, m] = calMonth.split('-').map(Number); calMonth = dstr(new Date(y, m - 1 + (+el.dataset.d), 1)).slice(0, 7); sheetCal(); $('#sheet').style.animation = 'none'; },
  pickDay(el) { day = el.dataset.d; closeSheet(); render(); window.scrollTo(0, 0); },
  openAdd(el) { addMeal = el.dataset.meal; sheetAdd(); },
  pick(el) { const f = getFood(el.dataset.id); if (f) sheetAmount(f); },
  newFood() { const q = $('#q'); sheetFood(q && q.value.trim() ? { name: q.value.trim() } : null); },
  editFood(el) { const f = getFood(el.dataset.id); if (f) sheetFood(f, BASE_MAP[f.id] && !S.foods[f.id] ? 'This is a basic food. Your changes are saved on this phone and used from now on. Days you already logged stay as they are.' : ''); },
  async scan() { sheetScan(); },
  lookup() { onCode($('#code').value); },
  unit(el) { cur.unit = el.dataset.u; $('#amount').value = cur.unit === 's' ? 1 : 100; updAmount(); },
  quick(el) { $('#amount').value = el.dataset.v; updAmount(); },
  editEntry(el) {
    const e = dayLog(day).find(x => x.id === el.dataset.id); if (!e) return;
    const k = 100 / (e.grams || 100);
    const f = getFood(e.foodId) || { id: e.foodId, name: e.name, kcal: e.kcal * k, p: e.p * k, c: e.c * k, f: e.f * k, fi: (e.fi || 0) * k };
    sheetAmount(Object.assign({}, f, { name: e.name }), e);
  },
  saveEntry() {
    const g = curGrams(); if (!(g > 0)) return toast('Enter an amount first');
    const f = cur.food.shared ? adoptFood(cur.food) : cur.food, k = g / 100;
    const data = { foodId: f.id, name: f.name + (f.brand ? ' (' + f.brand + ')' : ''), meal: cur.meal, grams: g, kcal: f.kcal * k, p: f.p * k, c: f.c * k, f: f.f * k, fi: (f.fi || 0) * k, gr: gradeOf(f) };
    if (cur.entry) Object.assign(cur.entry, data, { name: cur.entry.name });
    else {
      (S.log[day] || (S.log[day] = [])).push(Object.assign({ id: uid() }, data));
      const u = S.uses[f.id] || (S.uses[f.id] = { n: 0 }); u.n++;
    }
    save(); closeSheet(); render(); settleRewards(); render();
    if (backToMeal) sheetMeal(backToMeal);
  },
  delEntry() {
    S.log[day] = dayLog(day).filter(e => e !== cur.entry);
    if (!S.log[day].length) delete S.log[day];
    save(); closeSheet(); render();
    if (backToMeal) sheetMeal(backToMeal);
  },
  saveFood() {
    const name = $('#f-name').value.trim(), kcal = num($('#f-kcal').value);
    if (!name) return toast('Give it a name');
    if (!(kcal >= 0)) return toast('Enter the calories per 100 g');
    const z = id => { const n = num($(id).value); return n >= 0 ? n : 0; };
    const opt = id => { const n = num($(id).value); return n >= 0 ? n : null; };
    const sg = num($('#f-serv').value), isNew = !$('#f-id').value, id = $('#f-id').value || 'c:' + uid(), old = S.foods[id] || BASE_MAP[id] || {};
    const f = { id, custom: true, name, brand: $('#f-brand').value.trim(), kcal, p: z('#f-p'), c: z('#f-c'), f: z('#f-f'), fi: z('#f-fi'), su: opt('#f-su'), sf: opt('#f-sf'), sa: opt('#f-sa'), grade: $('#f-grade').value, serving: sg > 0 ? { label: old.serving && old.serving.g === sg ? old.serving.label : '1 portion', g: sg } : null, barcode: $('#f-barcode').value.replace(/\D/g, '') };
    if (old.fv !== undefined) f.fv = old.fv;
    if (old.type !== undefined) f.type = old.type;
    if (old.ai) f.ai = true;
    S.foods[id] = f; save();
    if (isNew) { toast('Saved to My foods 🥔'); sheetAmount(f); } else sheetAdd();
  },
  delFood() {
    const id = $('#f-id').value;
    if (BASE_MAP[id]) { if (!confirm('Put the original values back for this food?')) return; delete S.foods[id]; save(); return sheetAdd(); }
    if (!confirm('Delete this food from My foods? Days you already logged stay as they are.')) return;
    delete S.foods[id]; delete S.uses[id]; save(); sheetAdd();
  },
  shopTab(el) { shopTab = el.dataset.t; const y = window.scrollY; render(); window.scrollTo(0, y); },
  item(el) { sheetItem(el.dataset.id); },
  buyItem() {
    const i = ITEM_MAP[curItem];
    if (!i || i.gift || S.owned.includes(i.id) || S.coins < i.price) return;
    S.coins -= i.price; S.owned.push(i.id); toast(`${i.name} is yours! ✨`);
    if (i.cat === 'garden') S.garden = oneEach(S.garden.concat(i.id)); else S.equipped[i.cat] = i.id;
    itemChanged();
  },
  toggleItem() {
    const i = ITEM_MAP[curItem];
    if (!i || !S.owned.includes(i.id)) return;
    if (i.cat === 'garden') S.garden = S.garden.includes(i.id) ? S.garden.filter(x => x !== i.id) : oneEach(S.garden.concat(i.id));
    else if (S.equipped[i.cat] === i.id) { if (!FIXED_SLOTS.includes(i.cat)) delete S.equipped[i.cat]; }
    else S.equipped[i.cat] = i.id;
    itemChanged();
  },
  tint(el) {
    if (!S.owned.includes(curItem) || !TINTS[curItem]) return;
    if (el.dataset.c) S.equipped.tint[curItem] = el.dataset.c; else delete S.equipped.tint[curItem];
    itemChanged();
  },
  suggest() {
    const g = suggestGoal(readProfile());
    if (!g) return toast('Fill in age, height and weight first');
    setGoalFields(g); window.scrollTo(0, 0);
    toast(`Suggested: ${g.kcal} kcal a day`);
  },
  fitCarbs() {
    const g = goalFields(), rest = g.kcal - 4 * g.p - 9 * g.f;
    if (rest < 0) return toast(`Protein and fat alone are already ${r1(-rest)} kcal over ${g.kcal} — lower one of them`);
    g.c = Math.round(rest / 4 * 100) / 100; setGoalFields(g);
  },
  saveMe() {
    const g = goalFields();
    if (!(g.kcal >= 800)) return toast('Enter your daily calories first');
    if (!macrosOk(g)) return toast(`Macros must add up to exactly ${g.kcal} kcal — change them or tap “Fill the rest with carbs”`);
    S.profile = readProfile(); S.goal = g;
    const first = !S.onboarded; S.onboarded = true; save();
    if (first) tab = 'today'; else toast('Saved ✓');
    render();
  },
  async exportData() {
    const due = backupDue() || !S.lastBackup, prev = S.lastBackup;
    S.lastBackup = today();
    const name = `spuddy-backup-${today()}.json`, text = JSON.stringify(Object.assign({}, S, { aiKey: '' }));
    const done = () => { if (due) S.coins += 5; save(); render(); toast(due ? `Backup saved  +5 ${COIN}` : 'Backup saved ✓'); };
    try {
      const file = new File([text], name, { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return done(); }
    } catch (e) { if (e && e.name === 'AbortError') { S.lastBackup = prev; return; } }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name; a.click();
    done();
  },
  importData() { $('#importFile').click(); },
};

Object.assign(A, SHARE_ACTIONS, XMAS_ACTIONS, AI_ACTIONS, MORE_ACTIONS, VOICE_ACTIONS);

document.addEventListener('click', ev => {
  if (swBlockClick) return;
  const el = ev.target.closest('[data-a]'); if (!el) return;
  const fn = A[el.dataset.a]; if (fn) fn(el, ev);
});
document.addEventListener('input', ev => {
  if (ev.target.id === 'q') renderFoodList(ev.target.value);
  else if (ev.target.id === 'amount') updAmount();
  else if (/^g-/.test(ev.target.id)) updMacroSum();
});
document.addEventListener('change', ev => {
  if (ev.target.id === 'g-kcal') return rescaleMacros();
  if (ev.target.id !== 'importFile' || !ev.target.files[0]) return;
  const fr = new FileReader();
  fr.onload = () => {
    try {
      const d = JSON.parse(fr.result);
      if (!d || typeof d.log !== 'object' || typeof d.goal !== 'object') throw 0;
      if (!confirm('Replace everything on this phone with the backup?')) return;
      if (!d.aiKey) d.aiKey = S.aiKey;
      localStorage.setItem(KEY, JSON.stringify(d)); S = load(); normalize(); applyTheme(); render(); toast('Backup restored ✓');
    } catch (e) { toast("That file doesn't look like a Spuddy backup"); }
  };
  fr.readAsText(ev.target.files[0]);
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.onboarded && $('#sheet').hidden) { settleRewards(); render(); queueSync(); fetchFriends(); adventCheck(); }
});

render();
if (S.onboarded) { settleRewards(); render(); queueSync(); fetchFriends(); adventCheck(); queueCloud(); draftRestore(); }
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { });
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => { });
