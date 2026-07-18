'use strict';

/* Arcana client — v0.2 collage table.
   Opponents are photo hand cutouts around the table with green tarot fans;
   your cards fan over cupped hands; Fate is five heart-cards; corruption
   is a shelf of bottles; the event log is the journal page.
   Interaction modes decide what clicking means:
     idle · pick-target (card effect) · pick-ability · pick-burn · vote     */

// The backend address comes from config.js: empty string = same origin
// (local play); a URL = a remote server (GitHub Pages ➜ Railway).
const socket = io(window.ARCANA_SERVER || undefined, { transports: ['websocket', 'polling'] });

let warnedOffline = false;
socket.on('connect_error', () => {
  if (warnedOffline) return;
  warnedOffline = true;
  const hint = window.ARCANA_SERVER
    ? `Cannot reach the game server at ${window.ARCANA_SERVER}. Is the Railway backend running?`
    : 'Cannot reach the game server. If this is the GitHub Pages site, set your Railway URL in config.js.';
  setTimeout(() => toast(hint), 500);
});
socket.on('connect', () => { warnedOffline = false; });

const $ = (id) => document.getElementById(id);
const screens = { home: $('screen-home'), lobby: $('screen-lobby'), game: $('screen-game') };

const SUIT_GLYPH = { cups: '🍷', swords: '🗡️', pentacles: '🪙', wands: '🔥' };
const FATE_PENALTY = { 5: 0, 4: 1, 3: 2, 2: 3, 1: 4, 0: 5 };
const FATE_LABELS = { 5: 'Steady', 4: 'Wounded', 3: 'Afflicted', 2: 'Critical', 1: 'Near Collapse', 0: 'Severed' };
const HAND_IMGS = ['hand-palm-r.png', 'hand-male.png', 'hand-teen.png'];
const ROMAN5 = ['I', 'II', 'III', 'IV', 'V'];
const BOTTLE_SVG = '<svg width="19" height="30" viewBox="0 0 20 32" xmlns="http://www.w3.org/2000/svg">'
  + '<rect x="7" y="0.5" width="6" height="4.5" rx="1" fill="#7a5c3a"/>'
  + '<path d="M8 5 h4 v3.5 c3 1.2 5 4.2 5 8.2 v10.3 a4 4 0 0 1 -4 4 h-6 a4 4 0 0 1 -4 -4 v-10.3 c0 -4 2 -7 5 -8.2 z" fill="#2e2440" stroke="#161022" stroke-width="1"/>'
  + '<path d="M4.6 18 h10.8 v9 a3.4 3.4 0 0 1 -3.4 3.4 h-4 a3.4 3.4 0 0 1 -3.4 -3.4 z" fill="#5b3d8a" opacity=".85"/>'
  + '<ellipse cx="8" cy="12" rx="1.6" ry="3" fill="rgba(255,255,255,.14)"/></svg>';

let state = null;
let lobby = null;
let myName = '';
let mode = { kind: 'idle' };
let feedSeeded = false;
let timerInterval = null;
let editMode = false;

// ── Custom layout (⚒ align mode) ──────────────────────────────────────────
// Every region's position is a % of the viewport, saved per-device so the
// table can be lined up with the background exactly. Exportable as JSON.

const LAYOUT_KEY = 'arcanaLayout';
const DEFAULT_LAYOUT = {
  bgFit: 'fill',
  regions: {
    deckPile:    { x: 43,   y: 30, s: 1 },
    discardPile: { x: 56,   y: 30, s: 1 },
    recentRow:   { x: 50,   y: 47, s: 1 },
    tableScrap:  { x: 11,   y: 4,  s: 1 },
    rolePanel:   { x: 11.5, y: 74, s: 1 },
    corruptRow:  { x: 12,   y: 88, s: 1 },
    fateRow:     { x: 12,   y: 95, s: 1 },
    turnHint:    { x: 45,   y: 68, s: 1 },
    youArea:     { x: 45,   y: 84, s: 1 },
    youHands:    { x: 45,   y: 97, s: 1 },
    journal:     { x: 84,   y: 79, s: 1, w: 30, h: 35 },
  },
  opps: {}, // per-opponent-count seat positions, filled in when you drag one
};

function loadLayout() {
  try {
    const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY));
    if (!saved) return structuredClone(DEFAULT_LAYOUT);
    return {
      bgFit: saved.bgFit || DEFAULT_LAYOUT.bgFit,
      regions: { ...structuredClone(DEFAULT_LAYOUT.regions), ...(saved.regions || {}) },
      opps: saved.opps || {},
    };
  } catch { return structuredClone(DEFAULT_LAYOUT); }
}
function saveLayout() {
  localStorage.setItem(LAYOUT_KEY, JSON.stringify(LAYOUT));
  localStorage.setItem(LAYOUT_TOUCHED_KEY, '1'); // player has a layout of their own now
}
let LAYOUT = loadLayout();

const EXTRA_TF = {
  deckPile: ' perspective(700px) rotateX(14deg)',
  discardPile: ' perspective(700px) rotateX(14deg)',
  tableScrap: ' rotate(-1.2deg)',
  rolePanel: ' rotate(-2.4deg)',   // slanted, like the mockup
  journal: ' rotate(-1.8deg)',     // slanted, like the mockup
};

function applyLayout() {
  const bg = $('bgImage');
  if (bg) bg.style.objectFit = LAYOUT.bgFit;
  for (const [id, r] of Object.entries(LAYOUT.regions)) {
    const el = $(id);
    if (!el) continue;
    el.style.left = r.x + '%';
    el.style.top = r.y + '%';
    el.style.right = 'auto';
    el.style.bottom = 'auto';
    el.style.transform = `translate(-50%, -50%) scale(${r.s})${EXTRA_TF[id] || ''}`;
    if (id === 'journal') { el.style.width = (r.w || 30) + 'vw'; el.style.height = (r.h || 35) + 'vh'; }
  }
  const sel = $('bgFitSel');
  if (sel) sel.value = LAYOUT.bgFit;
}

// ── Table themes (from the WoodCHUCK designer: ⚒ → 🔮 designer) ──────────
// A theme carries custom art (background, hands, card back), per-seat hand
// images, text styling, and free decorations traced from the mockup.

const THEME_KEY = 'arcanaTheme';
const LAYOUT_TOUCHED_KEY = 'arcanaLayoutTouched';
let THEME = null;
try { THEME = JSON.parse(localStorage.getItem(THEME_KEY)); } catch { THEME = null; }

// Ship the designed table as the default. A changed shipped default (new
// fingerprint) always applies once; afterwards the player's tweaks stick.
function maybeLoadDefaultTable() {
  fetch('assets/table-default.json')
    .then(r => r.ok ? r.text() : null)
    .then(text => {
      if (!text) return;
      const fp = 'v' + text.length;
      const seen = localStorage.getItem('arcanaDefaultFp');
      if (seen === fp && (localStorage.getItem(LAYOUT_TOUCHED_KEY) || THEME)) return;
      const data = JSON.parse(text);
      if (data && data.kind === 'arcana-table') {
        importTheme(data, { isDefault: true });
        localStorage.setItem('arcanaDefaultFp', fp);
      }
    })
    .catch(() => {});
}

function saveTheme() {
  try {
    if (THEME) localStorage.setItem(THEME_KEY, JSON.stringify(THEME));
    else localStorage.removeItem(THEME_KEY);
    return true;
  } catch {
    toast('The table design is too heavy to keep after a refresh — shrink its images, or re-import next session.');
    return false;
  }
}

function applyTheme() {
  const bg = $('bgImage');
  const old = document.getElementById('themeCss');
  if (old) old.remove();
  const layer = $('decorLayer');
  if (layer) layer.innerHTML = '';
  if (!THEME) {
    if (bg) bg.src = 'assets/bg.jpg';
    const yh = $('youHands');
    if (yh) yh.src = 'assets/props/hands-cupped.png';
    return;
  }

  if (bg && THEME.canvas && THEME.canvas.bgImage) {
    // heal stale saves that still point at retired .png backgrounds
    bg.src = THEME.canvas.bgImage.replace(/assets\/bg\.png$/, 'assets/bg.jpg');
    bg.onerror = () => { bg.onerror = null; bg.src = 'assets/bg.jpg'; };
  }
  if (THEME.arts && THEME.arts.yourHands) $('youHands').src = THEME.arts.yourHands;

  if (THEME.arts && THEME.arts.cardBack) {
    const st = document.createElement('style');
    st.id = 'themeCss';
    st.textContent =
      `.tarot.back, .opp-fan .mini { background: center/cover url("${THEME.arts.cardBack}") !important; }` +
      `.tarot.back::before { content: '' !important; }`;
    document.head.appendChild(st);
  }

  if (THEME.fonts && THEME.fonts.turnHint) {
    const f = THEME.fonts.turnHint;
    const th = $('turnHint');
    if (f.color) th.style.color = f.color;
    if (f.family) th.style.fontFamily = `'${f.family}', 'Cormorant Garamond', serif`;
    if (f.size) th.style.fontSize = (f.size * (innerHeight / ((THEME.canvas && THEME.canvas.h) || 768))) + 'px';
  }

  for (const d of THEME.decorations || []) {
    let node;
    if (d.type === 'image') {
      node = document.createElement('img');
      node.src = d.src;
      node.style.borderRadius = (d.borderRadius || 0) + 'px';
      node.style.objectFit = 'cover';
    } else if (d.type === 'text') {
      node = document.createElement('div');
      node.className = 'decor-text';
      node.textContent = d.text || '';
      const f = d.font || {};
      node.style.color = f.color || '#f4ecd6';
      node.style.fontFamily = f.family ? `'${f.family}', serif` : 'inherit';
      node.style.fontWeight = f.weight || 400;
      node.style.textAlign = f.align || 'left';
      node.style.lineHeight = f.lineHeight || 1.3;
      node.style.fontSize = ((f.size || 16) * (innerHeight / ((THEME.canvas && THEME.canvas.h) || 768))) + 'px';
    } else {
      node = document.createElement('div');
      node.style.background = d.bg || 'transparent';
      node.style.borderRadius = (d.borderRadius || 0) + 'px';
      if (d.borderWidth) node.style.border = `${d.borderWidth}px solid ${d.borderColor || '#000'}`;
    }
    node.style.left = d.x + '%';
    node.style.top = d.y + '%';
    node.style.width = d.w + '%';
    node.style.height = d.h + '%';
    node.style.opacity = d.opacity == null ? 1 : d.opacity;
    node.style.transform = `translate(-50%, -50%) rotate(${d.rot || 0}deg)`;
    layer.appendChild(node);
  }
}

// Consume a designer export: bindings become live regions, art is swapped in.
function importTheme(data, { isDefault } = {}) {
  const vh = innerHeight;
  const scaleFor = (r, basePx) => Math.min(1.8, Math.max(0.45, +(((r.h / 100) * vh) / basePx).toFixed(2)));
  // [regionId, base height in px, max scale] — piles and panels are capped so
  // a generous mockup rectangle can never balloon them over the table.
  const map = {
    'deck': ['deckPile', 165, 1],
    'discard': ['discardPile', 165, 1],
    'recent-plays': ['recentRow', 80, 1],
    'fate': ['fateRow', 58, 1.4],
    'corruption': ['corruptRow', 30, 1.4],
    'role-panel': ['rolePanel', 170, 1],
    'journal': ['journal', null, null],
    'hand-fan': ['youArea', 200, 1.25],
    'turn-hint': ['turnHint', null, null],
    'round-info': ['tableScrap', null, null],
    'your-hands': ['youHands', 190, 1.3],
  };
  for (const [b, [rid, basePx, maxS]] of Object.entries(map)) {
    const r = (data.bindings || {})[b];
    if (!r) continue;
    const reg = LAYOUT.regions[rid];
    reg.x = r.x;
    reg.y = r.y;
    // keep the piles out of the top-center seat's lap
    if ((rid === 'deckPile' || rid === 'discardPile') && reg.y < 52) reg.y = 52;
    if (rid === 'journal') { reg.w = r.w; reg.h = r.h; }
    else if (basePx) reg.s = Math.min(maxS || 1.8, scaleFor(r, basePx));
  }
  LAYOUT.bgFit = ({ cover: 'cover', contain: 'contain', fill: 'fill' })[(data.canvas || {}).bgFit] || 'fill';

  THEME = {
    canvas: data.canvas || {},
    seats: (data.seats || []).map(s => s ? { x: s.x, y: s.y, src: s.src || null, s: Math.min(2.2, Math.max(0.4, +(((s.h / 100) * vh) / 90).toFixed(2))) } : null),
    corruptionSlots: data.corruptionSlots || [],
    decorations: data.decorations || [],
    arts: {
      cardBack: (data.bindings && data.bindings['card-back'] && data.bindings['card-back'].src) || null,
      yourHands: (data.bindings && data.bindings['your-hands'] && data.bindings['your-hands'].src) || null,
    },
    fonts: {
      turnHint: (data.bindings && data.bindings['turn-hint'] && data.bindings['turn-hint'].font) || null,
    },
  };
  LAYOUT.opps = {}; // theme seats take over until you drag seats again
  saveLayout();
  saveTheme();
  applyLayout();
  applyTheme();
  if (state) render();
  if (!isDefault) {
    localStorage.setItem(LAYOUT_TOUCHED_KEY, '1');
    toast('The table takes the shape of your design.');
  }
}

// ── Session persistence (per-tab, survives reloads) ──────────────────────

function saveSession(data) { sessionStorage.setItem('arcana', JSON.stringify(data)); }
function loadSession() {
  try { return JSON.parse(sessionStorage.getItem('arcana')) || {}; } catch { return {}; }
}
function clearSession() { sessionStorage.removeItem('arcana'); }

// ── Screen helpers ────────────────────────────────────────────────────────

function show(name) {
  for (const [k, el] of Object.entries(screens)) el.classList.toggle('hidden', k !== name);
  document.body.classList.toggle('in-menu', name !== 'game');
  Sfx.setScene(name === 'game' ? 'game' : 'menu'); // music fades softer in play
}

function normalizeCode(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(-4);
}

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add('hidden'), 2600);
}

function feedAdd(text, cls) {
  const feed = $('feed');
  const div = document.createElement('div');
  div.className = 'feed-entry' + (cls ? ' ' + cls : '');
  if (cls === 'chat') {
    const b = document.createElement('b');
    b.textContent = text.from + ': ';
    div.appendChild(b);
    div.appendChild(document.createTextNode(text.text));
  } else {
    div.textContent = text;
    if (typeof text === 'string' && text.startsWith('—')) div.classList.add('divider');
  }
  feed.appendChild(div);
  while (feed.children.length > 250) feed.removeChild(feed.firstChild);
  feed.scrollTop = feed.scrollHeight;
}

function tickerShow(text) {
  const t = $('eventTicker');
  t.textContent = text;
  t.classList.remove('show');
  void t.offsetWidth;
  t.classList.add('show');
}

// ── Big center notifications: everything important, one at a time ────────

const noticeQueue = [];
let noticeBusy = false;

function notify(text, cls) {
  if (noticeQueue.length > 5) return; // never let a backlog build
  noticeQueue.push({ text, cls: cls || '' });
  pumpNotices();
}

function pumpNotices() {
  if (noticeBusy || !noticeQueue.length) return;
  noticeBusy = true;
  const n = noticeQueue.shift();
  const el = $('noticeBanner');
  el.textContent = n.text;
  el.className = 'show ' + n.cls;
  setTimeout(() => {
    el.className = '';
    setTimeout(() => { noticeBusy = false; pumpNotices(); }, 220);
  }, 2800);
}

// briefly spotlight the player a card effect just touched
function flashSeat(name, cls) {
  if (!state) return;
  const p = state.players.find(q => q.name === name);
  if (!p) return;
  if (p.isYou) { document.body.classList.add(cls + '-you'); setTimeout(() => document.body.classList.remove(cls + '-you'), 1100); return; }
  const others = state.players.filter(q => !q.isYou);
  const idx = others.indexOf(p);
  const el = document.querySelectorAll('.opp')[idx];
  if (!el) return;
  el.classList.remove('hit-flash', 'heal-flash', 'corrupt-flash');
  void el.offsetWidth;
  el.classList.add(cls);
  setTimeout(() => el.classList.remove(cls), 1400);
}

// turn every important log line into a banner + a seat spotlight
function noticeFromLog(e) {
  const t = e.text;
  const who = () => { const m = state && state.players.find(p => t.includes(p.name)); return m ? m.name : null; };
  let m;
  if ((m = t.match(/▸ (.+?) plays the (.+?)\./))) { notify(`${m[1]} played the ${m[2]}.`, 'n-play'); return; }
  if (/Fate damage|The curse saps/.test(t)) { const n = who(); if (n) { notify(`${n} lost Fate.`, 'n-bad'); flashSeat(n, 'hit-flash'); } return; }
  if (/is cursed/.test(t)) { const n = who(); if (n) { notify(`${n} was cursed.`, 'n-bad'); flashSeat(n, 'hit-flash'); } return; }
  if (/Corruption seeps into/.test(t)) { const n = who(); if (n) { notify(`${n} gained Corruption.`, 'n-corrupt'); flashSeat(n, 'corrupt-flash'); } return; }
  if (/Fate is restored/.test(t)) { const n = who(); if (n) { notify(`${n} recovered Fate.`, 'n-good'); flashSeat(n, 'heal-flash'); } return; }
  if (/A curse lifts from/.test(t)) { const n = who(); if (n) { notify(`${n} was cleansed.`, 'n-good'); flashSeat(n, 'heal-flash'); } return; }
  if (/is warded/.test(t)) { const n = who(); if (n) { flashSeat(n, 'heal-flash'); } return; }
  if (/Star Meter rises/.test(t)) { notify('The Star Meter rises…', 'n-star'); return; }
  if (/S T A R F A L L/.test(t)) { notify('⭐ STARFALL — magic runs wild ⭐', 'n-star'); return; }
  if (/REVELATION RITUAL — who is the Hollow/.test(t)) { notify('The Revelation Ritual begins — vote!', 'n-vote'); return; }
  if (/THE MASK FALLS/.test(t)) { notify(t.replace('📜 THE MASK FALLS — ', 'Unmasked: ').slice(0, 60), 'n-vote'); return; }
  if (/is consumed by their curses/.test(t)) { const n = who(); if (n) { notify(`${n} was consumed.`, 'n-bad'); flashSeat(n, 'hit-flash'); } return; }
  if (/The Coven has spoken/.test(t)) { notify('The Coven has spoken.', 'n-vote'); return; }
  if (/⚖️ The verdict:/.test(t)) { notify(t.replace('⚖️ ', ''), 'n-vote'); return; }
  if (/exacts its price/.test(t)) { notify('Every voter pays 1 Fate.', 'n-bad'); return; }
  if (/THE REDEEMABLE/.test(t) && /awaken/.test(t)) { notify('🕊️ The Redeemable awakens.', 'n-good'); return; }
  if (/stars begin to fall/.test(t)) { notify('⭐ The stars begin to fall... ⭐', 'n-star'); return; }
  if (/purpose quietly completes/.test(t)) { notify('Somewhere, a purpose completes...', 'n-star'); return; }
  if (/clot.*scoured|scoured from/.test(t)) { const n = who(); if (n) { notify(`${n} cleansed Corruption.`, 'n-good'); flashSeat(n, 'heal-flash'); } return; }
  if (/hand empties — but their purpose/.test(t)) { const n = who(); if (n) notify(`${n}'s hand is empty — but fate refuses them.`, 'n-vote'); return; }
}

function chipEl(cls, text, title) {
  const sp = document.createElement('span');
  sp.className = 'chip ' + cls;
  sp.textContent = text;
  if (title) sp.title = title;
  return sp;
}

// ── Home screen ───────────────────────────────────────────────────────────

$('createBtn').addEventListener('click', () => {
  const name = $('nameInput').value.trim();
  if (!name) return ($('homeError').textContent = 'Every soul needs a name.');
  socket.emit('createRoom', { name }, (res) => {
    if (res.error) return ($('homeError').textContent = res.error);
    myName = name;
    saveSession({ token: res.token, code: res.code, name });
    renderLobby();
  });
});

$('joinBtn').addEventListener('click', () => {
  const name = $('nameInput').value.trim();
  const code = normalizeCode($('codeInput').value);
  if (!name) return ($('homeError').textContent = 'Every soul needs a name.');
  if (code.length !== 4) return ($('homeError').textContent = 'Circle codes look like ARCANA-4821.');
  socket.emit('joinRoom', { code, name }, (res) => {
    if (res.error) return ($('homeError').textContent = res.error);
    myName = name;
    saveSession({ token: res.token, code: res.code, name });
    renderLobby();
  });
});

// splash → form (per the main-menu mockup)
$('playBtn').addEventListener('click', () => {
  $('menuSplash').classList.add('hidden');
  $('homePanel').classList.remove('hidden');
  $('nameInput').focus();
});

window.addEventListener('load', () => {
  const s = loadSession();
  if (s.name) $('nameInput').value = s.name;

  // shared join link: /?join=CODE lands straight on the join form
  const joinParam = normalizeCode(new URLSearchParams(location.search).get('join'));
  if (joinParam.length === 4) {
    $('menuSplash').classList.add('hidden');
    $('homePanel').classList.remove('hidden');
    $('codeInput').value = 'ARCANA-' + joinParam;
    setTimeout(() => $('nameInput').focus(), 50);
  }

  if (s.token) {
    socket.emit('joinRoom', { token: s.token, code: s.code, name: s.name }, (res) => {
      if (res && !res.error) { myName = s.name; }
      else clearSession();
    });
  }
});

// ── Lobby ─────────────────────────────────────────────────────────────────

socket.on('roomUpdate', (data) => { lobby = data; renderLobby(); });

function renderLobby() {
  if (!lobby || lobby.phase !== 'lobby' || (state && !state.ended)) return;
  show('lobby');
  $('lobbyCode').textContent = 'ARCANA-' + lobby.code;
  $('joinLink').value = `${location.origin}/?join=${lobby.code}`;
  $('lobbyCount').textContent = `Players: ${lobby.players.length} / ${lobby.maxPlayers || 6}`;
  if (Math.random() < 0.3) Sfx.play('pen');
  const list = $('lobbyPlayers');
  list.innerHTML = '';
  let meHost = false;
  for (const p of lobby.players) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = (p.isHost ? '★ ' : '') + p.name;
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = p.isBot ? 'spirit' : (p.connected ? 'soul' : 'faded…');
    li.append(name, tag);
    list.appendChild(li);
    if (!p.isBot && p.isHost && p.name === myName) meHost = true;
  }
  $('hostControls').classList.toggle('hidden', !meHost);
  $('lobbyHint').textContent = meHost ? '' : 'Waiting for the circle\'s keeper to begin the rite…';
}

$('copyLinkBtn').addEventListener('click', () => {
  navigator.clipboard.writeText($('joinLink').value)
    .then(() => toast('Link copied — hand it to your coven.'))
    .catch(() => { $('joinLink').select(); document.execCommand('copy'); toast('Link copied.'); });
});

// every button knocks on wood; the quill scratches in chat
document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b && !b.closest('#chatForm')) Sfx.play('knock');
});

$('addBotBtn').addEventListener('click', () => socket.emit('addBot'));
$('removeBotBtn').addEventListener('click', () => socket.emit('removeBot'));
$('startBtn').addEventListener('click', () => socket.emit('startGame'));

// ── Feed events ───────────────────────────────────────────────────────────

let lastRustle = 0;
socket.on('log', (e) => {
  feedAdd(e.text, 'k-' + (e.kind || 'info'));
  if ((e.kind === 'event' || e.kind === 'win') && e.text.length < 120) tickerShow(e.text);
  if (e.kind === 'event') majorFlashFromLog(e.text);
  try { noticeFromLog(e); } catch {}
  if (/ plays the | draws from the deck| loses the | passes one random card| discards/.test(e.text)
      && Date.now() - lastRustle > 350) {
    lastRustle = Date.now();
    Sfx.play('rustle');
  }
  if (/S T A R F A L L/.test(e.text)) Sfx.play('corruption');
  if (e.kind === 'win') Sfx.play('sparkle');
});
socket.on('private', (e) => feedAdd(e.text, 'private'));
socket.on('chat', (m) => feedAdd(m, 'chat'));
socket.on('errorMsg', (msg) => toast(msg));

// ── Game state ────────────────────────────────────────────────────────────

let prevVitals = null;
let introPlayed = false;
let prevTurnSeat = null;
let prevVoteActive = false;

socket.on('state', (s) => {
  state = s;
  show('game');

  // your-turn fanfare
  if (s.phase === 'playing' && s.turnSeat !== prevTurnSeat) {
    prevTurnSeat = s.turnSeat;
    if (s.turnSeat === s.youSeat && s.alive && !s.ended) {
      notify('Your turn.', 'n-turn');
      Sfx.play('knock');
      if (Math.random() < .22) Sfx.voice('turn');
    }
  }
  if (!feedSeeded) {
    feedSeeded = true;
    for (const e of s.log) feedAdd(e.text, 'k-' + (e.kind || 'info'));
  }

  // audio reactions to what just happened to YOU
  const me = s.players.find(p => p.isYou);
  if (me) {
    if (prevVitals) {
      if (me.fate < prevVitals.fate) { Sfx.play('heartdown'); if (Math.random() < .3) Sfx.voice('combat'); }
      if (me.fate > prevVitals.fate) Sfx.play('sparkle');
      if (me.corruption > prevVitals.corruption) { Sfx.play('corruption'); if (Math.random() < .4) Sfx.voice('corruption'); }
      if (me.shields > prevVitals.shields || me.curses < prevVitals.curses) Sfx.play('sparkle');
    }
    Sfx.heartbeat(me.alive && !s.ended && me.fate <= 1);
    prevVitals = { fate: me.fate, corruption: me.corruption, shields: me.shields, curses: me.curses };
  }
  if (!introPlayed && s.round <= 1 && s.phase === 'playing' && !s.ended) {
    introPlayed = true;
    setTimeout(() => Sfx.voice('intro'), 900);
  }
  if (s.vote && s.vote.active && !prevVoteActive) { if (Math.random() < .6) Sfx.voice('vote'); }
  prevVoteActive = !!(s.vote && s.vote.active);
  if (s.ended) Sfx.heartbeat(false);

  if (editMode) return; // hold re-renders while aligning; Done catches up
  render();
});

socket.on('gameOver', (data) => {
  mode = { kind: 'idle' };
  Sfx.voice('victory');
  $('goHeadline').textContent = data.headline;
  const winners = $('goWinners');
  winners.innerHTML = '';
  for (const w of data.winners) {
    const d = document.createElement('div');
    d.className = 'go-winner';
    d.textContent = `🏆 ${w.name} — ${w.icon} ${w.role} — ${w.reason}`;
    winners.appendChild(d);
  }
  const roles = $('goRoles');
  roles.innerHTML = '';
  for (const r of data.roles) {
    const d = document.createElement('div');
    d.className = 'go-role';
    const inner = document.createElement('span');
    if (!r.alive) inner.className = 'dead';
    inner.textContent = `${r.icon} ${r.name} was ${r.role}` + (r.isBot ? ` (a ${r.personality} spirit)` : '');
    d.appendChild(inner);
    roles.appendChild(d);
  }
  $('gameOverOverlay').classList.remove('hidden');
});

$('goHome').addEventListener('click', () => { clearSession(); location.reload(); });

// ── Card element (unified deck art) ───────────────────────────────────────

function cardEl(card) {
  const div = document.createElement('div');
  div.className = 'tarot';
  div.appendChild(DeckArt.face(card));
  div.title = card.arcana === 'minor'
    ? card.name + (card.effect ? ` — ${card.effect.text}` : ' — no enchantment')
    : `${card.name} — ${card.text || ''}`;
  return div;
}

// dress every card back (deck pile) in the same deck art
document.querySelectorAll('.tarot.back').forEach(el => el.prepend(DeckArt.backEl()));

// ── Rendering ─────────────────────────────────────────────────────────────

function render() {
  if (!state) return;
  const s = state;

  // center piles
  $('deckCount').textContent = s.deckCount;
  const dc = $('discardCard');
  dc.innerHTML = '';
  if (s.discardTop) dc.appendChild(cardEl(s.discardTop));
  $('followLabel').textContent = s.activeSuit
    ? `the King commands: ${SUIT_GLYPH[s.activeSuit]} ${s.activeSuit}`
    : 'follow suit or number';

  // the last few cards to fall, splayed beneath the piles
  const rr = $('recentRow');
  rr.innerHTML = '';
  for (const c of (s.discardRecent || []).slice(0, -1)) rr.appendChild(cardEl(c));

  $('roundInfo').textContent = `round ${s.round}`;
  $('dirInfo').textContent = s.direction === 1 ? '↻' : '↺';
  $('starInfo').textContent = s.starfall ? '⭐ STARFALL' : `⭐ ${s.starMeter}/${s.starThreshold}`;
  $('starInfo').classList.toggle('starfall-live', !!s.starfall);

  // banners
  $('starfallBanner').classList.toggle('hidden', !s.starfall || s.ended);

  const voting = s.vote && s.vote.active;
  $('voteBanner').classList.toggle('hidden', !voting);
  if (voting) {
    $('voteText').textContent = s.vote.youVoted
      ? '⚖️ Your suspicion is cast. The table murmurs…'
      : '⚖️ Who is the Hollow? Click a player to accuse.';
  }

  const me = s.players.find(p => p.isYou);
  if (me) renderVitals(me);
  renderOpponents();
  renderHand();
  renderRole();
  renderHint();
  startTimerLoop();
}

// your corner: fate heart-cards, corruption bottles, leftover chips
function renderVitals(me) {
  const fr = $('fateRow');
  fr.innerHTML = '';
  for (let i = 1; i <= 5; i++) {
    const c = document.createElement('div');
    c.className = 'fate-card' + (i <= me.fate ? '' : ' spent');
    c.appendChild(DeckArt.fateEl(i <= me.fate));
    c.title = i <= me.fate
      ? `Fate ${me.fate}/5 — ${FATE_LABELS[me.fate]}${FATE_PENALTY[me.fate] ? ` (draws bleed +${FATE_PENALTY[me.fate]})` : ''}`
      : 'burned away';
    fr.appendChild(c);
  }

  renderCorruption(me.corruption);

  const chips = $('youChips');
  chips.innerHTML = '';
  if (me.corruption) {
    chips.appendChild(chipEl('corrupt', `🌑 Corruption: ${me.corruption}`,
      'Corruption clots occupy your hand and bar your escape until cleansed'
      + (me.corruption >= 3 ? ' — you are CORRUPTED and feed the Hollow' : '')));
  }
  if (me.curses) chips.appendChild(chipEl('bad', `☠ ${me.curses}/3`, 'Curses — three consume you'));
  if (me.shields) chips.appendChild(chipEl('good', `🛡 ${me.shields}`, 'Wards — each blocks one attack or curse'));
  if (me.statuses && me.statuses.nightmare) chips.appendChild(chipEl('bad', `🌙 ${me.statuses.nightmare}r`, 'Nightmare — ability sealed'));
  if (me.statuses && me.statuses.bleedingMoon) chips.appendChild(chipEl('bad', `🩸 ${me.statuses.bleedingMoon}r`, 'Bleeding Moon — draws bleed extra'));
  if (me.marks) chips.appendChild(chipEl('warn', `⚖ ${me.marks}/3`, 'Revelation marks — at 3 your mask falls'));
  if (!me.alive) chips.appendChild(chipEl('dim', '☠ eliminated', ''));
}

// Corruption is shown as a minimal counter chip (bottles are gone, v0.4);
// the chip pulses when the number climbs.
let corrPrev = 0;
function renderCorruption(n) {
  const row = $('corruptRow');
  if (row) row.style.display = 'none';
  const old = document.getElementById('corrSlots');
  if (old) old.remove();
  if (n > corrPrev) {
    document.body.classList.remove('corr-pulse');
    void document.body.offsetWidth;
    document.body.classList.add('corr-pulse');
  }
  corrPrev = n;
}

function oppPositions(n) {
  const pos = [];
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : i / (n - 1);
    const x = 9 + t * 82;
    const y = 24 - Math.sin(Math.PI * t) * 10;
    pos.push([x, y]);
  }
  return pos;
}

function renderOpponents() {
  const s = state;
  const box = $('opponents');
  box.innerHTML = '';
  hidePopover();

  const others = s.players.filter(p => !p.isYou);
  const stored = LAYOUT.opps[others.length];
  const themeSeats = THEME && THEME.seats && THEME.seats.length ? THEME.seats : null;
  const arc = oppPositions(others.length);
  const pos = (stored && stored.length === others.length)
    ? stored
    : arc.map((p, i) => (themeSeats && themeSeats[i]) ? [themeSeats[i].x, themeSeats[i].y] : p);
  const voting = s.vote && s.vote.active && !s.vote.youVoted && s.alive;
  const linkedSeats = new Set(s.links.flat());

  others.forEach((p, i) => {
    const el = document.createElement('div');
    el.className = 'opp'
      + (p.alive ? '' : ' dead')
      + (p.seat === s.turnSeat && !s.ended ? ' turn' : '');
    if (voting && p.alive) el.classList.add('votable');
    if ((mode.kind === 'pick-target' || mode.kind === 'pick-ability') && p.alive) el.classList.add('targetable');
    el.style.left = pos[i][0] + '%';
    el.style.top = pos[i][1] + '%';
    const seatTheme = themeSeats && themeSeats[i];
    if (seatTheme && seatTheme.s) el.style.transform = `translate(-50%, -50%) scale(${seatTheme.s})`;
    el.dataset.slot = i;

    const candle = document.createElement('div');
    candle.className = 'turn-candle';
    candle.textContent = (p.seat === s.turnSeat && !s.ended) ? '🕯️' : '';

    // live vote tracker during the Revelation Ritual
    if (s.vote && s.vote.active) {
      const got = (s.vote.tallyLive || {})[p.seat] || 0;
      if (got > 0) {
        const tracker = document.createElement('div');
        tracker.className = 'vote-tracker';
        tracker.textContent = '🗳️'.repeat(Math.min(got, 6));
        tracker.title = `${got} vote${got === 1 ? '' : 's'} against ${p.name}`;
        el.appendChild(tracker);
      }
    }

    const fan = document.createElement('div');
    fan.className = 'opp-fan';
    if (p.alive) {
      const shown = Math.min(p.handCount, 8);
      for (let k = 0; k < shown; k++) {
        const m = document.createElement('div');
        m.className = 'mini';
        const off = k - (shown - 1) / 2;
        m.style.transform = `rotate(${off * 9}deg) translateY(${Math.abs(off) * 2.4}px)`;
        fan.appendChild(m);
      }
      if (p.handCount > 8) {
        const more = document.createElement('span');
        more.className = 'more';
        more.textContent = '+' + (p.handCount - 8);
        fan.appendChild(more);
      }
    }

    const handImg = document.createElement('img');
    handImg.className = 'opp-hand' + (pos[i][0] > 55 && !(seatTheme && seatTheme.src) ? ' mirror' : '');
    handImg.src = (seatTheme && seatTheme.src) || ('assets/props/' + HAND_IMGS[p.seat % HAND_IMGS.length]);
    handImg.alt = '';
    handImg.draggable = false;

    const scrap = document.createElement('div');
    scrap.className = 'opp-scrap';

    const name = document.createElement('div');
    name.className = 'pname';
    if (p.isHost) {
      const star = document.createElement('span');
      star.className = 'host-star';
      star.textContent = '★ ';
      name.appendChild(star);
    }
    name.appendChild(document.createTextNode(p.name));
    if (p.isBot) name.appendChild(document.createTextNode(' ⋄'));

    const hc = document.createElement('div');
    hc.className = 'handcount';
    hc.textContent = p.alive
      ? `${p.handCount} card${p.handCount === 1 ? '' : 's'}${!p.connected ? ' · faded' : ''}`
      : 'consumed';

    const badges = document.createElement('div');
    badges.className = 'badges';
    if (p.alive) badges.appendChild(chipEl(`fate-${p.fate}`, `❤${p.fate}`, `Fate ${p.fate}/5 — ${FATE_LABELS[p.fate]}`));
    if (p.curses) badges.appendChild(chipEl('bad', `☠${p.curses}`, `${p.curses}/3 curses`));
    if (p.shields) badges.appendChild(chipEl('good', `🛡${p.shields}`, `${p.shields} ward(s)`));
    if (p.corruption) badges.appendChild(chipEl('corrupt', `🌑${p.corruption}`, `Corruption ${p.corruption}${p.corruption >= 3 ? ' — CORRUPTED' : ''}`));
    if (p.statuses && p.statuses.nightmare) badges.appendChild(chipEl('bad', `🌙${p.statuses.nightmare}`, 'Nightmare — gift sealed'));
    if (p.statuses && p.statuses.bleedingMoon) badges.appendChild(chipEl('bad', `🩸${p.statuses.bleedingMoon}`, 'Bleeding Moon'));
    if (p.marks) badges.appendChild(chipEl('warn', `⚖${p.marks}`, `${p.marks}/3 Revelation marks`));
    if (linkedSeats.has(p.seat)) badges.appendChild(chipEl('warn', '💞', 'Bound by the Lovers'));

    scrap.append(name, hc, badges);

    if (p.revealedRole) {
      const rr = document.createElement('div');
      rr.className = 'revealed-role';
      rr.textContent = `${p.revealedRole.icon} ${p.revealedRole.name}`;
      rr.title = 'Their mask has fallen.';
      scrap.appendChild(rr);
    }
    if (p.omens.length) {
      const om = document.createElement('div');
      om.className = 'omens';
      om.textContent = p.omens[p.omens.length - 1];
      om.title = p.omens.join('\n');
      scrap.appendChild(om);
    }

    el.append(candle, fan, handImg, scrap);
    el.addEventListener('click', (ev) => { ev.stopPropagation(); onSeatClick(p, el); });
    box.appendChild(el);
  });
}

let selHand = null;       // card id lifted by the fan selector
let prevHandIds = null;   // for the draw fly-in animation

function renderHand() {
  const s = state;
  const handEl = $('hand');
  handEl.innerHTML = '';
  const myTurn = s.turnSeat === s.youSeat && s.phase === 'playing' && s.alive;
  const sorted = s.hand.slice().sort((a, b) => {
    const sa = a.suit || '~corr', sb = b.suit || '~corr'; // corruption clots sink to the right
    return sa === sb ? (a.rank || 0) - (b.rank || 0) : sa.localeCompare(sb);
  });

  for (const card of sorted) {
    const el = cardEl(card);
    el._card = card;
    const playable = s.playableIds.includes(card.id);
    if (mode.kind === 'pick-burn') {
      if (card.id === mode.card.id) el.classList.add('unplayable');
      else {
        if (mode.payload.burnIds.includes(card.id)) el.classList.add('burn-pick');
        el.classList.add('playable');
        el.addEventListener('click', () => toggleBurnPick(card));
      }
    } else if (mode.kind === 'pick-wands') {
      el.classList.add(card.suit === 'wands' && card.id !== mode.card.id ? 'playable' : 'unplayable');
    } else {
      el.classList.add(playable && myTurn ? 'playable' : 'unplayable');
      if (playable && myTurn) el.addEventListener('click', () => onCardClick(card));
    }
    handEl.appendChild(el);
  }

  // fan geometry — the fan always fits its box, no scrollbar ever.
  // Cards keep a comfortable size; if the hand grows past what overlap can
  // absorb, the card width itself shrinks so everything still fits.
  const cards = [...handEl.children];
  const n = cards.length;
  const box = handEl.parentElement; // #handWrap gives the true available width
  const avail = (box && box.clientWidth) || handEl.clientWidth || (innerWidth * 0.44);
  const room = Math.max(120, avail - 16);
  let cw = 88;                               // preferred card width
  const maxOverlapFrac = 0.66;               // cards may hide up to 66% of a neighbour
  // widest fan at this cw:  cw + (n-1)*cw*(1-maxOverlapFrac)
  const minSpread = (c) => c + (n - 1) * c * (1 - maxOverlapFrac);
  if (minSpread(cw) > room) cw = Math.max(46, room / (1 + (n - 1) * (1 - maxOverlapFrac)));
  // now pick the gentlest overlap that still fits
  let step = n > 1 ? (room - cw) / (n - 1) : cw; // centre-to-centre spacing
  step = Math.min(step, cw + 4);                 // never spread beyond touching + a hair
  const overlap = (step - cw) / 2;               // half goes to each side as margin
  const fanDeg = Math.min(4.5, 40 / Math.max(n, 1));
  const denom = Math.max(1, (n / 2) * (n / 2));
  cards.forEach((el, i) => {
    el.style.setProperty('--cw', cw.toFixed(1) + 'px');
    el.style.setProperty('--i', i);
    el.style.setProperty('--n', n);
    el.style.setProperty('--overlap', overlap.toFixed(1) + 'px');
    el.style.setProperty('--fanDeg', fanDeg + 'deg');
    const off = i - (n - 1) / 2;
    el.style.setProperty('--arcY', ((off * off) * 12 / denom) + 'px');
  });

  // draw animation: new cards fly in from the deck
  const ids = sorted.map(c => c.id);
  if (prevHandIds && ids.length > prevHandIds.length) {
    const fresh = cards.filter(el => !prevHandIds.includes(el._card.id)).slice(0, 5);
    fresh.forEach((el, k) => setTimeout(() => flyCard($('deckPile'), el, DeckArt.backEl(), { flip: true }), k * 130));
  }
  prevHandIds = ids;

  refreshSelection();

  const meP = s.players.find(p => p.isYou);
  const pen = meP ? FATE_PENALTY[meP.fate] || 0 : 0;
  $('drawBtn').textContent = pen ? `Draw (+${pen} 🩸)` : 'Draw';
  $('drawBtn').disabled = !(myTurn && mode.kind === 'idle');
  $('cancelBtn').classList.toggle('hidden', mode.kind === 'idle' || mode.kind === 'vote');
  $('confirmBurnBtn').classList.toggle('hidden', mode.kind !== 'pick-burn');
}

// ── Fan selection: ◀ ▶ / arrow keys lift a card, Enter plays it ──────────

function selectableCards() {
  if (!state || state.turnSeat !== state.youSeat || state.phase !== 'playing'
      || !state.alive || mode.kind !== 'idle') return [];
  return [...$('hand').children].filter(el => el.classList.contains('playable'));
}

function refreshSelection() {
  const opts = selectableCards();
  if (!opts.length) selHand = null;
  else if (!opts.some(el => el._card.id === selHand)) selHand = null;
  for (const el of $('hand').children) el.classList.toggle('sel', !!selHand && el._card && el._card.id === selHand);
  $('playSelBtn').classList.toggle('hidden', !selHand);
  $('fanLeftBtn').disabled = $('fanRightBtn').disabled = !opts.length;
}

function moveSelection(dir) {
  const opts = selectableCards();
  if (!opts.length) return;
  let i = opts.findIndex(el => el._card.id === selHand);
  i = i < 0 ? (dir > 0 ? 0 : opts.length - 1) : (i + dir + opts.length) % opts.length;
  selHand = opts[i]._card.id;
  refreshSelection();
  Sfx.play('pen');
}

function playSelected() {
  if (!selHand) return;
  const card = state.hand.find(c => c.id === selHand);
  selHand = null;
  if (card) onCardClick(card);
}

$('fanLeftBtn').addEventListener('click', () => moveSelection(-1));
$('fanRightBtn').addEventListener('click', () => moveSelection(1));
$('playSelBtn').addEventListener('click', playSelected);
document.addEventListener('keydown', (e) => {
  if (editMode || !state || state.ended) return;
  const t = document.activeElement;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
  if (e.key === 'ArrowLeft') { moveSelection(-1); e.preventDefault(); }
  else if (e.key === 'ArrowRight') { moveSelection(1); e.preventDefault(); }
  else if (e.key === 'Enter' && selHand) { playSelected(); e.preventDefault(); }
});

// ── Card flight: draw and play animations ────────────────────────────────

function flyCard(fromEl, toEl, artEl, { flip } = {}) {
  const from = fromEl.getBoundingClientRect();
  const to = toEl.getBoundingClientRect();
  if (!from.width || !to.width) return;
  const fly = document.createElement('div');
  fly.className = 'fly-card' + (flip ? ' flip' : '');
  fly.style.left = from.left + 'px';
  fly.style.top = from.top + 'px';
  fly.style.width = from.width + 'px';
  fly.style.height = from.height + 'px';
  fly.appendChild(artEl);
  document.body.appendChild(fly);
  requestAnimationFrame(() => {
    fly.style.transform = `translate(${to.left - from.left}px, ${to.top - from.top}px) ` +
      `scale(${to.width / from.width}, ${to.height / from.height})`;
  });
  setTimeout(() => { fly.style.opacity = '0'; }, 460);
  setTimeout(() => fly.remove(), 720);
}

// ── Major Arcana flash ───────────────────────────────────────────────────

// name → [number, flavor line, plain-language gameplay explanation]
const MAJOR_INFO = {
  'The Fool':           [0,  '“Every journey forgets its start.”',      'Every hand passes one player to the left.'],
  'The Magician':       [1,  '“What was cast is cast again.”',          'The last card effect is repeated on a random target.'],
  'The High Priestess': [2,  '“She shows you what is hidden.”',         'Everyone secretly glimpses one card in someone\'s hand.'],
  'The Empress':        [3,  '“Abundance for all her children.”',       'Every player draws one card.'],
  'The Emperor':        [4,  '“Order, whatever the cost.”',             'Players with more than 7 cards discard down to 7.'],
  'The Hierophant':     [5,  '“Some secrets must be spoken.”',          'A random player\'s omen is read aloud.'],
  'The Lovers':         [6,  '“Two fates, one thread.”',                'Two players are bound: when one draws, both draw.'],
  'The Chariot':        [7,  '“No one may slow it.”',                   'The drawer immediately takes another turn.'],
  'Strength':           [8,  '“Gentleness breaks every chain.”',        'The most cursed player is fully cleansed; corruption is scoured.'],
  'The Hermit':         [9,  '“His lantern burns what it shows.”',      'The drawer burns one card — gone forever.'],
  'Wheel of Fortune':   [10, '“Rise and fall, rise and fall.”',         'Two random players swap entire hands.'],
  'Justice':            [11, '“The scales must balance.”',              'Cards pass from the largest hand to the smallest.'],
  'The Hanged Man':     [12, '“See it all upside down.”',               'Turn order reverses.'],
  'Death':              [13, '“All things are pruned.”',                'Every player discards a card (two under Starfall).'],
  'Temperance':         [14, '“Pour from the full cup.”',               'Heavy hands pour a card into the lightest hand.'],
  'The Devil':          [15, '“Every bargain has teeth.”',              'Everyone unwarded gains a curse — and curses wound Fate.'],
  'The Tower':          [16, '“Everything built may fall.”',            'All wards shatter and every bond breaks.'],
  'The Star':           [17, '“Hope finds the empty-handed.”',          'The lightest hand draws a card. The Star Meter surges.'],
  'The Moon':           [18, '“What was known is unknown.”',            'All accusation marks are forgotten.'],
  'The Sun':            [19, '“Nothing hides at noon.”',                'Every hand is counted aloud, suit by suit.'],
  'Judgement':          [20, '“Speak, and be judged.”',                 'An immediate Revelation Ritual vote begins.'],
};

function majorFlashFromLog(text) {
  const m = text.match(/draws (.+?) · /);
  if (!m || !(m[1] in MAJOR_INFO)) return;
  const [num, flavor, explain] = MAJOR_INFO[m[1]];
  const flash = $('majorFlash');
  flash.innerHTML = '';
  flash.appendChild(DeckArt.face({ arcana: 'major', num, name: m[1] }));
  const info = document.createElement('div');
  info.className = 'major-info';
  const h = document.createElement('div'); h.className = 'mi-name'; h.textContent = m[1].toUpperCase();
  const f = document.createElement('div'); f.className = 'mi-flavor'; f.textContent = flavor;
  const x = document.createElement('div'); x.className = 'mi-effect'; x.textContent = explain;
  info.append(h, f, x);
  flash.appendChild(info);
  flash.classList.remove('show');
  void flash.offsetWidth;
  flash.classList.add('show');
  Sfx.duck(2600); // a Major Arcana lowers everything else
}

function renderRole() {
  const s = state;
  if (!s.role) return;
  $('roleHeader').textContent = `${s.role.icon} ${s.role.name}`;
  const goal = $('roleGoal');
  goal.innerHTML = '';
  const sect = (label, text, cls) => {
    if (!text) return;
    const d = document.createElement('div');
    d.className = 'role-sect ' + (cls || '');
    const b = document.createElement('b');
    b.textContent = label + ' ';
    d.appendChild(b);
    d.appendChild(document.createTextNode(text));
    goal.appendChild(d);
  };
  if (s.objectiveMet) {
    const done = document.createElement('div');
    done.className = 'role-sect objective-done';
    done.textContent = '✨ PURPOSE FULFILLED — empty your hand to win! ✨';
    goal.appendChild(done);
  }
  sect('Lore.', s.role.lore);
  sect('Objective.', s.role.goal);
  sect('Passive.', s.role.passive);
  sect('Remember.', s.role.tip);
  $('roleInfo').textContent = s.roleInfo || '';
  const ab = $('abilityBtn');
  if (s.role.abilityName) {
    ab.classList.remove('hidden');
    ab.textContent = `${s.role.abilityName}${s.abilityReady ? '' : ' (not ready)'}`;
    ab.title = s.role.abilityDesc;
    ab.disabled = !s.abilityReady;
  } else ab.classList.add('hidden');
}

function renderHint() {
  const s = state;
  const hint = $('turnHint');
  hint.classList.remove('yourturn');
  if (s.ended) { hint.textContent = 'The rite is over.'; return; }
  if (!s.alive) { hint.textContent = 'You watch from beyond the veil…'; return; }
  if (s.vote && s.vote.active) {
    hint.textContent = s.vote.youVoted ? 'The vote gathers…' : 'Who is the Hollow? Accuse — click a hand — or abstain.';
    return;
  }
  if (mode.kind === 'pick-target') { hint.textContent = `Choose a target for the ${mode.card.name} — click a hand.`; return; }
  if (mode.kind === 'pick-ability') { hint.textContent = 'Choose a target for your gift — click a hand.'; return; }
  if (mode.kind === 'pick-burn') {
    hint.textContent = `Choose up to ${mode.need} card${mode.need > 1 ? 's' : ''} to burn, then confirm.`;
    return;
  }
  const me = s.players.find(p => p.isYou);
  const penalty = me ? FATE_PENALTY[me.fate] || 0 : 0;
  if (s.turnSeat === s.youSeat && s.phase === 'playing') {
    hint.innerHTML = '<b>YOUR TURN</b> — play a card that follows the pile, or draw' +
      (penalty ? ` <span class="pain">(wounded: drawing costs ${1 + penalty} cards)</span>` : '') + '.';
    hint.classList.add('yourturn');
  } else {
    const cur = s.players.find(p => p.seat === s.turnSeat);
    hint.textContent = cur ? `${cur.name} considers their fate…` : '';
  }
}

function startTimerLoop() {
  if (timerInterval) return;
  timerInterval = setInterval(() => {
    if (!state || state.ended) return;
    const now = Date.now();
    if (state.vote && state.vote.active) {
      const left = Math.max(0, Math.ceil((state.vote.endsAt - now) / 1000));
      $('voteTimer').textContent = `${left}s`;
      $('timerInfo').textContent = '';
    } else if (state.turnSeat === state.youSeat && state.phase === 'playing') {
      const left = Math.max(0, Math.ceil((state.turnEndsAt - now) / 1000));
      $('timerInfo').textContent = left <= 15 ? `⌛ ${left}s` : '';
    } else {
      $('timerInfo').textContent = '';
    }
  }, 500);
}

// ── Interactions ──────────────────────────────────────────────────────────

function resetMode() { mode = { kind: 'idle' }; render(); }

$('cancelBtn').addEventListener('click', resetMode);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') resetMode(); });

function tryDraw() {
  if (editMode) return;
  if (state && state.turnSeat === state.youSeat && state.phase === 'playing'
      && state.alive && mode.kind === 'idle' && !state.ended) {
    socket.emit('action', { type: 'draw' });
  }
}
$('drawBtn').addEventListener('click', tryDraw);
$('deckPile').addEventListener('click', tryDraw);

function onCardClick(card) {
  if (editMode) return;
  const fx = card.effect;
  if (!fx || !fx.target) return sendPlay(card, {});
  switch (fx.target) {
    case 'player':
      mode = { kind: 'pick-target', card, payload: {} };
      break;
    case 'suit':
      mode = { kind: 'pick-suit', card };
      $('suitModal').classList.remove('hidden');
      break;
    case 'ownCard':
      mode = { kind: 'pick-burn', card, need: 1, payload: { burnIds: [] } };
      break;
    case 'ownCards2':
      mode = { kind: 'pick-burn', card, need: 2, payload: { burnIds: [] } };
      break;
    case 'wandsOpt': {
      const options = state.hand.filter(c => c.suit === 'wands' && c.id !== card.id);
      if (!options.length) return sendPlay(card, {});
      mode = { kind: 'pick-wands', card };
      const box = $('wandsChoices');
      box.innerHTML = '';
      for (const c of options) {
        const b = document.createElement('button');
        b.className = 'btn small';
        b.textContent = c.name;
        b.addEventListener('click', () => { $('wandsModal').classList.add('hidden'); sendPlay(card, { extraId: c.id }); });
        box.appendChild(b);
      }
      $('wandsModal').classList.remove('hidden');
      break;
    }
    default:
      return sendPlay(card, {});
  }
  render();
}

function toggleBurnPick(card) {
  const ids = mode.payload.burnIds;
  const i = ids.indexOf(card.id);
  if (i >= 0) ids.splice(i, 1);
  else if (ids.length < mode.need) ids.push(card.id);
  render();
}

$('confirmBurnBtn').addEventListener('click', () => {
  if (mode.kind !== 'pick-burn') return;
  sendPlay(mode.card, { burnIds: mode.payload.burnIds });
});

document.querySelectorAll('.suit-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    if (mode.kind !== 'pick-suit') return;
    $('suitModal').classList.add('hidden');
    sendPlay(mode.card, { suit: btn.dataset.suit });
  });
});

$('wandsSkip').addEventListener('click', () => {
  if (mode.kind !== 'pick-wands') return;
  $('wandsModal').classList.add('hidden');
  sendPlay(mode.card, {});
});

function sendPlay(card, extra) {
  const el = [...$('hand').children].find(n => n._card && n._card.id === card.id);
  if (el) flyCard(el, $('discardPile'), DeckArt.face(card), { flip: true });
  socket.emit('action', { type: 'play', cardId: card.id, ...extra });
  mode = { kind: 'idle' };
  selHand = null;
}

function onSeatClick(p, seatEl) {
  if (editMode) return;
  const s = state;
  if (s.ended || !s.alive) return;

  if (mode.kind === 'pick-target') {
    if (!p.alive) return;
    sendPlay(mode.card, { ...mode.payload, target: p.seat });
    render();
    return;
  }
  if (mode.kind === 'pick-ability') {
    if (!p.alive) return;
    socket.emit('action', { type: 'ability', target: p.seat });
    mode = { kind: 'idle' };
    render();
    return;
  }
  if (s.vote && s.vote.active && !s.vote.youVoted && !p.isYou && p.alive) {
    socket.emit('action', { type: 'vote', target: p.seat });
    return;
  }
  if (!p.isYou && p.alive) showRememberPopover(p, seatEl);
}

function showRememberPopover(p, seatEl) {
  const pop = $('seatPopover');
  pop.innerHTML = '';
  const btn = document.createElement('button');
  btn.className = 'btn small';
  btn.textContent = `🕯️ Remember ${p.name}`;
  btn.title = 'Publicly hold this player in mind. The Doorway hates being remembered.';
  btn.disabled = !state.canRemember;
  btn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    socket.emit('action', { type: 'remember', target: p.seat });
    hidePopover();
  });
  pop.appendChild(btn);
  pop.classList.remove('hidden');
  const table = $('table2').getBoundingClientRect();
  const seat = seatEl.getBoundingClientRect();
  pop.style.left = Math.min(table.width - 190, Math.max(4, seat.left - table.left)) + 'px';
  pop.style.top = Math.min(table.height - 46, seat.bottom - table.top + 6) + 'px';
}

function hidePopover() { $('seatPopover').classList.add('hidden'); }
document.addEventListener('click', hidePopover);

$('abstainBtn').addEventListener('click', () => {
  socket.emit('action', { type: 'vote', target: null });
});

$('abilityBtn').addEventListener('click', () => {
  if (!state || !state.abilityReady) return;
  if (state.role.abilityNeedsTarget) {
    mode = { kind: 'pick-ability' };
    render();
  } else {
    socket.emit('action', { type: 'ability' });
  }
});

$('legendBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  $('legendOverlay').classList.remove('hidden');
});
$('legendClose').addEventListener('click', () => $('legendOverlay').classList.add('hidden'));

// ── The role manual: every role, plainly explained ───────────────────────

let roleGuideLoaded = false;
function openRoleGuide() {
  $('rolesOverlay').classList.remove('hidden');
  if (roleGuideLoaded) return;
  fetch((window.ARCANA_SERVER || '') + '/roles.json')
    .then(r => r.json())
    .then(list => {
      roleGuideLoaded = true;
      const box = $('rolesList');
      box.innerHTML = '';
      for (const r of list) {
        const d = document.createElement('div');
        d.className = 'role-entry';
        d.innerHTML = `
          <div class="re-name">${r.icon} ${r.name}</div>
          <div class="re-lore">${r.lore}</div>
          <div class="re-line"><b>Objective.</b> ${r.goal}</div>
          <div class="re-line"><b>Passive.</b> ${r.passive}</div>
          <div class="re-line re-tip"><b>Strategy.</b> ${r.tip}</div>`;
        box.appendChild(d);
      }
    })
    .catch(() => { $('rolesList').textContent = 'The manual is unreachable — is the server running?'; });
}
$('rolesBtn').addEventListener('click', openRoleGuide);
$('rolesBtn2').addEventListener('click', (e) => { e.stopPropagation(); openRoleGuide(); });
$('rolesClose').addEventListener('click', () => $('rolesOverlay').classList.add('hidden'));

$('chatForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('chatInput').value.trim();
  if (text) { socket.emit('chat', text); Sfx.play('pen'); }
  $('chatInput').value = '';
});

// ── Align mode (⚒): drag regions, scroll to resize, saved per device ─────

const REGION_NAMES = {
  deckPile: 'deck', discardPile: 'discard', recentRow: 'recent plays',
  tableScrap: 'round info', rolePanel: 'role panel', corruptRow: 'corruption',
  fateRow: 'fate', turnHint: 'turn hint', youArea: 'your hand',
  youHands: 'your hands art', journal: 'the record',
};

function setEditMode(on) {
  editMode = on;
  document.body.classList.toggle('editing', on);
  $('editorBar').classList.toggle('hidden', !on);
  $('layoutBtn').textContent = on ? '✓' : '⚒';
  for (const id of Object.keys(REGION_NAMES)) {
    const el = $(id);
    if (!el) continue;
    el.classList.toggle('editable', on);
    if (on) el.dataset.rname = REGION_NAMES[id];
  }
  hidePopover();
  if (!on && state) render();
}

// no player-facing entry; devs open align mode from the console
window.__align = () => setEditMode(!editMode);
$('edDone').addEventListener('click', () => setEditMode(false));

$('edReset').addEventListener('click', () => {
  LAYOUT = structuredClone(DEFAULT_LAYOUT);
  THEME = null;
  localStorage.removeItem(THEME_KEY);
  localStorage.removeItem(LAYOUT_KEY);
  localStorage.removeItem(LAYOUT_TOUCHED_KEY);
  applyLayout();
  applyTheme();
  maybeLoadDefaultTable(); // reload the shipped designed table
  if (state) render();
  toast('The table is set back to its designed shape.');
});

$('bgFitSel').addEventListener('change', (e) => {
  LAYOUT.bgFit = e.target.value;
  saveLayout();
  applyLayout();
});

$('edExport').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(LAYOUT, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'arcana-layout.json';
  a.click();
  URL.revokeObjectURL(a.href);
});

$('edImport').addEventListener('click', () => $('edImportFile').click());
$('edImportFile').addEventListener('change', (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const rd = new FileReader();
  rd.onload = () => {
    try {
      const data = JSON.parse(rd.result);
      if (data.kind === 'arcana-table') {
        importTheme(data);   // a WoodCHUCK designer export
        return;
      }
      LAYOUT = {
        bgFit: data.bgFit || 'fill',
        regions: { ...structuredClone(DEFAULT_LAYOUT.regions), ...(data.regions || {}) },
        opps: data.opps || {},
      };
      saveLayout();
      applyLayout();
      if (state) renderOpponents();
      toast('Layout restored from the scroll.');
    } catch { toast('That file is not a layout scroll.'); }
  };
  rd.readAsText(f);
  e.target.value = '';
});

let drag = null;

document.addEventListener('pointerdown', (e) => {
  if (!editMode) return;
  const opp = e.target.closest('.opp');
  const region = e.target.closest('.editable');
  if (!opp && !region) return;
  e.preventDefault();
  if (opp) {
    const count = document.querySelectorAll('.opp').length;
    if (!LAYOUT.opps[count] || LAYOUT.opps[count].length !== count) {
      LAYOUT.opps[count] = [...document.querySelectorAll('.opp')]
        .map(el => [parseFloat(el.style.left), parseFloat(el.style.top)]);
    }
    const slot = Number(opp.dataset.slot);
    drag = { kind: 'opp', el: opp, count, slot, sx: e.clientX, sy: e.clientY,
             ox: LAYOUT.opps[count][slot][0], oy: LAYOUT.opps[count][slot][1] };
  } else {
    const r = LAYOUT.regions[region.id];
    if (!r) return;
    drag = { kind: 'region', id: region.id, sx: e.clientX, sy: e.clientY, ox: r.x, oy: r.y };
  }
});

document.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = (e.clientX - drag.sx) / innerWidth * 100;
  const dy = (e.clientY - drag.sy) / innerHeight * 100;
  if (drag.kind === 'region') {
    const r = LAYOUT.regions[drag.id];
    r.x = Math.min(100, Math.max(0, drag.ox + dx));
    r.y = Math.min(100, Math.max(0, drag.oy + dy));
    applyLayout();
  } else {
    const p = LAYOUT.opps[drag.count][drag.slot];
    p[0] = Math.min(100, Math.max(0, drag.ox + dx));
    p[1] = Math.min(100, Math.max(0, drag.oy + dy));
    drag.el.style.left = p[0] + '%';
    drag.el.style.top = p[1] + '%';
  }
});

document.addEventListener('pointerup', () => {
  if (drag) { saveLayout(); drag = null; }
});

document.addEventListener('wheel', (e) => {
  if (!editMode) return;
  const region = e.target.closest('.editable');
  if (!region) return;
  e.preventDefault();
  const r = LAYOUT.regions[region.id];
  if (!r) return;
  const dir = e.deltaY > 0 ? -1 : 1;
  if (region.id === 'journal' && e.shiftKey) r.h = Math.min(70, Math.max(15, (r.h || 35) + dir * 1.5));
  else if (region.id === 'journal' && e.altKey) r.w = Math.min(60, Math.max(14, (r.w || 30) + dir * 1.5));
  else r.s = Math.min(1.8, Math.max(0.45, +((r.s || 1) + dir * 0.05).toFixed(2)));
  applyLayout();
  saveLayout();
}, { passive: false });

document.addEventListener('dblclick', (e) => {
  if (!editMode) return;
  const opp = e.target.closest('.opp');
  const region = e.target.closest('.editable');
  if (opp) {
    delete LAYOUT.opps[document.querySelectorAll('.opp').length];
    saveLayout();
    if (state) renderOpponents();
  } else if (region && DEFAULT_LAYOUT.regions[region.id]) {
    LAYOUT.regions[region.id] = structuredClone(DEFAULT_LAYOUT.regions[region.id]);
    saveLayout();
    applyLayout();
  }
});

applyLayout();
applyTheme();
maybeLoadDefaultTable();
show('home');

// ── Dust motes ────────────────────────────────────────────────────────────

(function dust() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const canvas = $('dust');
  const ctx = canvas.getContext('2d');
  let motes = [];

  function resize() {
    canvas.width = innerWidth;
    canvas.height = innerHeight;
    motes = Array.from({ length: Math.min(70, innerWidth / 18) }, () => ({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      r: 0.5 + Math.random() * 1.6,
      vx: (Math.random() - 0.5) * 0.15,
      vy: -0.05 - Math.random() * 0.12,
      a: 0.05 + Math.random() * 0.22,
      tw: Math.random() * Math.PI * 2,
    }));
  }
  window.addEventListener('resize', resize);
  resize();

  (function frame() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const m of motes) {
      m.x += m.vx; m.y += m.vy;
      m.tw += 0.01;
      if (m.y < -4) { m.y = canvas.height + 4; m.x = Math.random() * canvas.width; }
      if (m.x < -4) m.x = canvas.width + 4;
      if (m.x > canvas.width + 4) m.x = -4;
      const alpha = m.a * (0.6 + 0.4 * Math.sin(m.tw));
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(216, 190, 120, ${alpha.toFixed(3)})`;
      ctx.fill();
    }
    requestAnimationFrame(frame);
  })();
})();

// ── Audio controls: master mute + a four-channel mixer ───────────────────

function refreshSoundBtn() {
  $('soundBtn').textContent = Sfx.state().muted ? '🔕' : '🔔';
}
$('soundBtn').addEventListener('click', () => {
  Sfx.muteAll(!Sfx.state().muted);
  refreshSoundBtn();
});
refreshSoundBtn();

$('mixerBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  $('audioPanel').classList.toggle('hidden');
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('#audioPanel') && !e.target.closest('#mixerBtn')) {
    $('audioPanel').classList.add('hidden');
  }
});
for (const ch of ['music', 'voice', 'sfx', 'ambient']) {
  const slider = $('vol-' + ch);
  slider.value = Sfx.state().vols[ch] * 100;
  slider.addEventListener('input', () => Sfx.setVol(ch, slider.value / 100));
}
