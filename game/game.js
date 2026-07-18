'use strict';

// The Arcana engine. Server-authoritative and seeded: every game is fully
// determined by (seed, player actions). The engine knows nothing about
// specific roles or cards — those live in roles.js / cards.js / effects.js /
// events.js and plug in through hooks.

const crypto = require('crypto');
const { Rng } = require('./rng');
const { buildDeck, canFollow, SUIT_META } = require('./cards');
const { applyEffect } = require('./effects');
const { applyEvent } = require('./events');
const { ROLES, ROLE_KEYS } = require('./roles');
const bots = require('./bots');

const DEFAULTS = {
  turnMs: 40000,       // human turn timer (auto-draw on expiry); shorter under Starfall
  voteMs: 25000,       // accusation vote window
  botMinMs: 2400,      // bot "thinking" delay — unhurried, so plays can be read
  botMaxMs: 5200,
  paceMs: 900,         // breath between turns (tripled after a Major Arcana)
  votePauseMs: 2200,   // dramatic pauses around "The Coven has spoken."
  graceMs: 45000,      // disconnected human becomes spirit-guided (autopilot)
  minPlayers: 4,
  maxPlayers: 6,
  starThreshold: 0,    // Star Meter needed for Starfall; 0 = auto (8 + player count)
};

// Fate: not a health bar — a fraying connection to the ritual. Every lost
// point adds +1 to your personal draw penalty (fate 0 = +5, the maximum).
const FATE_PENALTY = { 5: 0, 4: 1, 3: 2, 2: 3, 1: 4, 0: 5 };
const FATE_LABELS = { 5: 'Steady', 4: 'Wounded', 3: 'Afflicted', 2: 'Critical', 1: 'Near Collapse', 0: 'Severed' };

class Game {
  constructor({ code, emit, seed, options } = {}) {
    this.code = code || 'GAME';
    this.emit = emit || { toAll() {}, toPlayer() {} };
    this.opts = { ...DEFAULTS, ...(options || {}) };
    this.seed = seed != null ? seed : crypto.randomBytes(4).readUInt32LE(0);
    this.rng = new Rng(this.seed);

    this.players = [];
    this.phase = 'lobby'; // lobby | playing | vote | ended
    this.round = 1;
    this.direction = 1;
    this.turnIndex = 0;
    this.turnsThisRound = 0;
    this.deck = [];
    this.discard = [];
    this.burnedPile = [];
    this.activeSuit = null;
    this.links = [];
    this.lastMinorEffect = null;
    this.extraTurnFlag = false;
    this.pendingVote = false;
    this.deckoutPending = null;
    this.majorQueue = [];
    this.starMeter = 0;
    this.starfall = false;
    this.firstEmptiedSeat = null;
    this.eliminatedCount = 0;
    this.ended = false;
    this.winners = null;
    this.vote = { active: false, votes: new Map(), endsAt: 0 };
    this.logEntries = [];
    this.turnEndsAt = 0;
    this._res = null;
    this._afterVote = null;
    this.turnTimer = null;
    this.voteTimer = null;
    this.botTimer = null;
  }

  // ── Players ─────────────────────────────────────────────────────────────

  addHuman(name, id) {
    const p = this._newPlayer(name, false);
    if (id) p.id = id;
    p.token = crypto.randomBytes(16).toString('hex');
    return p;
  }

  addBot() {
    const used = new Set(this.players.map(p => p.name));
    const name = this.rng.pick(bots.BOT_NAMES.filter(n => !used.has(n))) || `Spirit-${this.players.length}`;
    const p = this._newPlayer(name, true);
    p.personality = this.rng.pick(bots.PERSONALITIES);
    return p;
  }

  _newPlayer(name, isBot) {
    const p = {
      id: crypto.randomBytes(8).toString('hex'),
      token: null,
      name: String(name).slice(0, 18) || 'Nameless',
      seat: this.players.length,
      isBot, personality: null,
      connected: !isBot ? true : undefined,
      autopilot: false,
      isHost: this.players.length === 0 && !isBot,
      hand: [], curses: 0, shields: 0, alive: true, skipNext: false,
      fate: 5, corruption: 0, statuses: {}, roleRevealed: false,
      objectiveMet: false, objectiveReason: null,
      role: null, roleState: {},
      abilityUsed: false, abilityReadyRound: 1,
      marks: 0, omensRevealed: [],
      interactedThisRound: false, rememberedThisRound: false,
      grudge: null,
    };
    this.players.push(p);
    return p;
  }

  removeFromLobby(p) {
    if (this.phase !== 'lobby') return;
    this.players = this.players.filter(q => q !== p);
    this.players.forEach((q, i) => { q.seat = i; });
    if (p.isHost && this.players.length) {
      const h = this.players.find(q => !q.isBot);
      if (h) h.isHost = true;
    }
  }

  playerAt(seat) { return this.players.find(p => p.seat === seat) || null; }
  alivePlayers() { return this.players.filter(p => p.alive); }
  humans() { return this.players.filter(p => !p.isBot); }

  _neighbor(p, dir) {
    const alive = this.alivePlayers();
    if (alive.length < 2) return p;
    const order = alive.slice().sort((a, b) => a.seat - b.seat);
    const i = order.indexOf(p);
    return order[(i + dir + order.length) % order.length];
  }
  leftOf(p) { return this._neighbor(p, 1); }
  rightOf(p) { return this._neighbor(p, -1); }

  linkPartner(p) {
    for (const [a, b] of this.links) {
      if (a === p.seat) return this.playerAt(b);
      if (b === p.seat) return this.playerAt(a);
    }
    return null;
  }
  linkPlayers(a, b) {
    this.links = this.links.filter(([x, y]) => ![x, y].some(s => s === a.seat || s === b.seat));
    this.links.push([a.seat, b.seat]);
  }
  clearLinks() { this.links = []; }

  // ── Setup ───────────────────────────────────────────────────────────────

  start() {
    if (this.phase !== 'lobby') return;
    while (this.players.length < this.opts.minPlayers) this.addBot();

    this.deck = buildDeck(this.rng);

    // Roles: exactly one Hollow always hides in the coven (v0.2);
    // everyone else draws a unique role from the fifteen.
    const hollowSeat = this.rng.int(this.players.length);
    const keys = this.rng.shuffle(ROLE_KEYS.slice());
    this.players.forEach((p, i) => {
      this.assignRole(p, i === hollowSeat ? 'hollow' : keys.pop(), { silent: false });
    });

    // Deal. Smaller hands at big tables so the deck can breathe.
    const handSize = this.players.length <= 6 ? 7 : 6;
    for (const p of this.players) {
      for (let i = 0; i < handSize; i++) p.hand.push(this.deck.pop());
    }
    // Majors dealt into hands go back into the deck (hands are minors only).
    for (const p of this.players) {
      const majors = p.hand.filter(c => c.arcana === 'major');
      p.hand = p.hand.filter(c => c.arcana === 'minor');
      for (const m of majors) {
        this.deck.splice(this.rng.int(this.deck.length + 1), 0, m);
        const replacement = this._popMinor();
        if (replacement) p.hand.push(replacement);
      }
    }

    // Flip the first minor card to start the pile.
    this.discard.push(this._popMinor());

    this.phase = 'playing';
    this.starTarget = this.opts.starThreshold || (8 + this.players.length);
    this.turnIndex = this.rng.int(this.players.length);
    this.turnsThisRound = 0;
    this.log(`🕯️ The circle is drawn. ${this.players.length} souls. ${this.deck.length} cards between them and fate.`);
    this.log(`The ${this.discard[0].name} lies open on the table.`);
    this.beginTurn();
  }

  _popMinor() {
    // Pop the nearest minor to the top; majors keep their places in the deck.
    for (let i = this.deck.length - 1; i >= 0; i--) {
      if (this.deck[i].arcana === 'minor') return this.deck.splice(i, 1)[0];
    }
    return null;
  }

  assignRole(p, key, { silent } = {}) {
    p.role = ROLES[key];
    p.roleState = {};
    p.abilityUsed = false;
    p.abilityReadyRound = this.round;
    p.objectiveMet = false;
    p.objectiveReason = null;
    if (p.role.setup) p.role.setup(this, p);
    if (!silent) this.privateMsg(p, `${p.role.icon} You are ${p.role.name}. ${p.role.goal}`);
  }

  // ── Logging / messaging ────────────────────────────────────────────────

  log(text, kind) {
    const entry = { t: Date.now(), text, kind: kind || this._logKindDefault || 'info' };
    this.logEntries.push(entry);
    if (this.logEntries.length > 300) this.logEntries.shift();
    this.emit.toAll('log', entry);
  }

  privateMsg(p, text) {
    if (!p.isBot) this.emit.toPlayer(p.id, 'private', { t: Date.now(), text });
  }

  broadcast() {
    for (const p of this.humans()) {
      if (p.connected) this.emit.toPlayer(p.id, 'state', this.serializeFor(p));
    }
  }

  botChat(bot, text, delayMs = 0) {
    const send = () => { if (!this.ended) this.emit.toAll('chat', { from: bot.name, seat: bot.seat, text }); };
    if (delayMs > 0) setTimeout(send, delayMs);
    else send();
  }

  // ── Resolution bookkeeping (grief tracking) ────────────────────────────

  // Resolution brackets: reserved for effects that care about a whole
  // resolution at once (nothing subscribes today, but the bus stays live).
  beginResolution() { this._res = { discards: 0, draws: {} }; }

  endResolution() {
    this._res = null;
  }

  fire(evt, data) {
    for (const p of this.players) {
      if (this.ended) return;
      if (!p.alive || !p.role) continue;
      const fn = p.role[evt];
      if (typeof fn === 'function') fn.call(p.role, this, p, data);
    }
  }

  // ── Card / state mutators ──────────────────────────────────────────────

  drawCards(p, n, cause) {
    for (let i = 0; i < n; i++) {
      if (this.ended) return;
      if (this.deck.length === 0) { this.deckoutPending = this.deckoutPending || { reason: 'deckout' }; return; }
      let card = this.deck.pop();
      // Majors never strike twice in a row — a second one slides back down.
      if (card.arcana === 'major' && this._lastDrawMajor) {
        for (let j = this.deck.length - 1; j >= 0; j--) {
          if (this.deck[j].arcana === 'minor') {
            const minor = this.deck[j];
            this.deck[j] = card;
            card = minor;
            break;
          }
        }
      }
      this._lastDrawMajor = card.arcana === 'major';
      if (this.deck.length === 0) this.deckoutPending = { reason: 'deckout', lastDrawer: p };
      if (card.arcana === 'major') {
        this.majorQueue.push({ card, drawer: p });
      } else {
        p.hand.push(card);
        if (this._res) this._res.draws[p.seat] = (this._res.draws[p.seat] || 0) + 1;
      }
    }
    if (n > 0 && p.statuses.bleedingMoon && cause !== 'bleed' && !this.ended && !this.deckoutPending) {
      this.log(`🩸 The Bleeding Moon drips — ${p.name} draws one more.`, 'attack');
      this.drawCards(p, 1, 'bleed');
    }
    if (n > 0) this.fire('onAnyDraw', { player: p, n });
  }

  discardFromHand(p, card, cause) {
    const i = p.hand.indexOf(card);
    if (i < 0) return;
    p.hand.splice(i, 1);
    this.discard.push(card);
    this.activeSuit = null;
    if (this._res) this._res.discards++;
    this.checkHandEmpty(p, 'discard');
  }

  discardRandom(p, cause) {
    // corruption cannot be shaken loose by force — only cleansed
    const card = this.rng.pick(p.hand.filter(c => c.arcana !== 'corruption'));
    if (!card) return null;
    this.log(`${p.name} loses the ${card.name} (${cause}).`);
    this.discardFromHand(p, card, cause);
    return card;
  }

  burnFromHand(p, ids, cause) {
    const cards = (ids || []).map(id => p.hand.find(c => c.id === id)).filter(Boolean);
    if (!cards.length) return;
    for (const c of cards) {
      p.hand.splice(p.hand.indexOf(c), 1);
      this.burnedPile.push(c);
    }
    if (p.role && p.role.key === 'candle') p.roleState.burned = (p.roleState.burned || 0) + cards.length;
    this.log(`🔥 ${p.name} burns ${cards.map(c => c.name).join(' and ')} — gone forever.`);
    this.checkHandEmpty(p, 'burn');
  }

  burnTopOfDeck(p) {
    if (!this.deck.length) return;
    const c = this.deck.pop();
    this.burnedPile.push(c);
    this.log(`🔥 The top of the deck turns to ash: the ${c.name} will never be drawn.`);
    if (this.deck.length === 0) this.deckoutPending = { reason: 'deckout', lastDrawer: p };
  }

  transferCard(from, to, card, { quiet } = {}) {
    const i = from.hand.indexOf(card);
    if (i < 0) return;
    from.hand.splice(i, 1);
    to.hand.push(card);
    if (card.arcana === 'corruption') {
      this.recountCorruption();
      this.log(`🌑 Something dark passes from ${from.name} to ${to.name}...`, 'attack');
    } else if (!quiet) this.log(`A card passes from ${from.name} to ${to.name}.`);
    this.checkHandEmpty(from, 'gift');
  }

  giveRandomCard(from, to, cause) {
    const card = this.rng.pick(from.hand);
    if (!card) return;
    this.log(`💧 ${from.name} shares a card with ${to.name}.`);
    this.transferCard(from, to, card, { quiet: true });
  }

  curse(p, source) {
    if (!p.alive || this.ended) return;
    if (p.shields > 0) {
      p.shields--;
      this.log(`🛡 A ward shatters around ${p.name} — the curse is turned away.`, 'heal');
      return;
    }
    p.curses++;
    if (source && source.seat != null) p.grudge = source.seat;
    this.log(`☠ ${p.name} is cursed${source ? ` by ${source.name}` : ''} (${p.curses}/3).`, 'attack');
    // A curse wounds as it takes hold: 1 Fate damage, ward already spent above.
    if (p.fate > 0) {
      p.fate--;
      this.log(`🩸 The curse saps ${p.name} — ${p.fate}/5 Fate, ${FATE_LABELS[p.fate]}.`, 'attack');
      this.fire('onDamage', { victim: p, n: 1, source });
      if (this.ended) return;
      if (p.fate <= 2) this.corrupt(p, 1, 'suffering');
      if (this.ended) return;
    }
    this.fire('onCurse', p);
    if (this.ended) return;
    // Only deepening curses fray the soul — the first is merely a wound.
    if (p.curses >= 2) this.corrupt(p, 1, 'the deepening curse');
    if (p.curses >= 3 && p.alive) this.eliminate(p);
  }

  cleanse(p, n, { quiet } = {}) {
    if (n <= 0 || p.curses <= 0) return;
    p.curses = Math.max(0, p.curses - n);
    if (!quiet) this.log(`🌿 A curse lifts from ${p.name} (${p.curses}/3 remain).`, 'heal');
  }

  shield(p) {
    p.shields = Math.min(2, p.shields + 1);
    this.log(`🛡 ${p.name} is warded.`, 'heal');
  }

  // ── Fate & Corruption (v0.2) ───────────────────────────────────────────

  fatePenalty(p) { return FATE_PENALTY[p.fate] || 0; }

  damage(p, n, source) {
    if (!p.alive || this.ended || n <= 0) return;
    if (p.shields > 0) {
      p.shields--;
      this.log(`🛡 A ward shatters around ${p.name} — the blow is turned away.`, 'heal');
      return;
    }
    let overflow = 0;
    for (let i = 0; i < n; i++) {
      if (p.fate > 0) p.fate--; else overflow++;
    }
    if (source && source.seat != null) p.grudge = source.seat;
    this.log(`🩸 ${p.name} takes ${n} Fate damage${source ? ` from ${source.name}` : ''} — ${p.fate}/5 Fate, ${FATE_LABELS[p.fate]}.`, 'attack');
    this.fire('onDamage', { victim: p, n, source });
    if (this.ended) return;
    // Deep wounds fray the soul: damage at low Fate breeds corruption.
    const corr = (p.fate <= 2 ? 1 : 0) + overflow;
    if (corr > 0) this.corrupt(p, corr, 'suffering');
  }

  healFate(p, n) {
    if (!p.alive || this.ended || n <= 0) return;
    const before = p.fate;
    p.fate = Math.min(5, p.fate + n);
    if (p.fate !== before) this.log(`💧 ${p.name}'s Fate is restored — ${p.fate}/5, ${FATE_LABELS[p.fate]}.`, 'heal');
  }

  // Corruption is a burden you HOLD: each point is an unplayable card clogging
  // your hand. You cannot shed to zero — cannot win — until it is cleansed.
  makeCorruptionCard() {
    this._corrSeq = (this._corrSeq || 0) + 1;
    return {
      id: 'corr-' + this._corrSeq,
      arcana: 'corruption',
      name: 'Corruption',
      text: 'A clot of the Hollow’s dark. It cannot be played and bars your escape — only cleansing magic removes it.',
    };
  }

  recountCorruption() {
    for (const q of this.players) {
      q.corruption = q.hand.filter(c => c.arcana === 'corruption').length;
    }
  }

  cleanseCorruption(p, n, by) {
    let removed = 0;
    for (let i = p.hand.length - 1; i >= 0 && removed < n; i--) {
      if (p.hand[i].arcana === 'corruption') { p.hand.splice(i, 1); removed++; }
    }
    if (removed) {
      this.recountCorruption();
      this.log(`🌑 ${removed} clot${removed === 1 ? '' : 's'} of corruption ${removed === 1 ? 'is' : 'are'} scoured from ${p.name} (🌑${p.corruption}).`, 'heal');
      this.fire('onCleanse', { target: p, by: by || null, n: removed });
    }
    return removed;
  }

  corrupt(p, n, why, { silent } = {}) {
    if (!p.alive || this.ended || n <= 0) return;
    const before = p.corruption;
    for (let i = 0; i < n; i++) p.hand.push(this.makeCorruptionCard());
    p.corruption += n;
    if (silent) this.log('🌑 A chill passes through the circle — something feeds unseen.', 'attack');
    else this.log(`🌑 Corruption seeps into ${p.name}${why ? ` (${why})` : ''} — 🌑${p.corruption}.`, 'attack');
    if (before < 3 && p.corruption >= 3) {
      p.statuses.bleedingMoon = Math.max(p.statuses.bleedingMoon || 0, 2);
      this.log(`🌑 The dark takes hold — ${p.name} is CORRUPTED. Their draws begin to bleed.`, 'attack');
    }
    if (before < 5 && p.corruption >= 5) {
      this.log(`🌑 ${p.name} is heavily influenced by something unseen...`, 'attack');
      const hollow = this.players.find(q => q.alive && q.role && q.role.key === 'hollow');
      if (hollow && hollow !== p) {
        this.privateMsg(hollow, `🕳️ ${p.name} is yours now — their soul opens: they are ${p.role.icon} ${p.role.name}.`);
      }
    }
    this.fire('onCorrupt', { victim: p, n });
    this.checkInstantAll();
  }

  clearStatuses(p) {
    const had = Object.keys(p.statuses).length;
    p.statuses = {};
    return had;
  }

  setActiveSuit(suit) { this.activeSuit = suit; }

  markInteraction(target, by) {
    if (target) target.interactedThisRound = true;
  }

  eliminate(p) {
    if (!p.alive || this.ended) return;
    p.alive = false;
    this.eliminatedCount++;
    // Their cards burn with them (no Candle credit — this is ruin, not ritual).
    this.burnedPile.push(...p.hand);
    p.hand = [];
    this.log(`💀 ${p.name} is consumed by their curses. ${this.eliminatedCount} soul${this.eliminatedCount === 1 ? '' : 's'} lost.`, 'attack');
    this.fire('onEliminate', p);
    if (this.ended) return;
    this.checkInstantAll();
    if (this.ended) return;
    const alive = this.alivePlayers();
    if (alive.length <= 1) {
      const winners = alive.map(q => ({ p: q, reason: 'the last flame in the dark' }));
      this.finish(winners.length ? winners : [{ p, reason: 'the dark takes everyone — a hollow victory' }],
        'The circle collapses.');
    }
  }

  checkHandChanged(p) { this.checkHandEmpty(p, 'fate'); }

  checkHandEmpty(p, how) {
    if (this.ended || !p.alive || p.hand.length > 0) return;
    if (this.firstEmptiedSeat == null) this.firstEmptiedSeat = p.seat; // the Scryer watches
    this.checkInstantAll(); // a fresh latch (e.g. prophecy) may complete this instant
    if (this.ended) return;
    if (p.objectiveMet) {
      this.finish([{ p, reason: `${p.objectiveReason} — and slipped free of every card` }],
        `${p.name} escapes fate!`);
    } else {
      this.log(`🃏 ${p.name}'s hand empties — but their purpose is unfulfilled. Fate refuses them.`, 'event');
    }
  }

  // ── Win evaluation (v0.5): objective + empty hand, BOTH required ───────

  checkInstantAll() {
    this.recountCorruption(); // hands may have rotated, swapped, or burned
    // pass 1: latch every completed objective; pass 2 lets the Familiar react
    for (let pass = 0; pass < 2; pass++) {
      for (const p of this.players) {
        if (p.objectiveMet || !p.role || typeof p.role.objective !== 'function') continue;
        if (!p.alive && p.role.key !== 'death') continue;
        const reason = p.role.objective(this, p);
        if (reason) {
          p.objectiveMet = true;
          p.objectiveReason = reason;
          this.privateMsg(p, `✨ YOUR PURPOSE IS FULFILLED (${reason}). Now empty your hand to win.`);
          this.log('✨ Somewhere at the table, a purpose quietly completes...', 'event');
        }
      }
    }
  }

  endByDeckout() {
    if (this.ended) return;
    this.checkInstantAll();
    if (this.ended) return;
    const fulfilled = this.alivePlayers().filter(q => q.objectiveMet);
    let winners = [];
    if (fulfilled.length) {
      const min = Math.min(...fulfilled.map(q => q.hand.length));
      winners = fulfilled.filter(q => q.hand.length === min)
        .map(q => ({ p: q, reason: `${q.objectiveReason} — closest to slipping free when the deck died` }));
    }
    this.finish(winners, winners.length
      ? 'The deck runs dry. The fulfilled inherit the dark.'
      : 'The deck runs dry — and no purpose was fulfilled. The dark takes everyone.');
  }

  finish(winners, headline) {
    if (this.ended) return;
    this.ended = true;
    this.phase = 'ended';
    this.winners = winners;
    clearTimeout(this.turnTimer);
    clearTimeout(this.voteTimer);
    clearTimeout(this.botTimer);
    this.log(`— ${headline} —`, 'win');
    for (const w of winners) this.log(`🏆 ${w.p.name}, ${w.p.role.name}: ${w.reason}.`, 'win');
    const payload = {
      headline,
      winners: winners.map(w => ({ name: w.p.name, seat: w.p.seat, role: w.p.role.name, icon: w.p.role.icon, reason: w.reason })),
      roles: this.players.map(p => ({
        name: p.name, seat: p.seat, role: p.role.name, icon: p.role.icon,
        alive: p.alive, isBot: p.isBot, personality: p.personality,
      })),
    };
    this.emit.toAll('gameOver', payload);
    this.broadcast();
    if (this.opts.onFinish) this.opts.onFinish(payload);
  }

  revealOmen(p, prefix) {
    if (!p.role) return;
    const unrevealed = p.role.omens.map((_, i) => i).filter(i => !p.omensRevealed.includes(i));
    if (!unrevealed.length) { this.log(`${p.name} has no omens left to give.`); return; }
    const i = this.rng.pick(unrevealed);
    p.omensRevealed.push(i);
    this.log(`🃏 ${prefix || 'An omen is revealed'} — ${p.name}: ${p.role.omens[i]}`);
  }

  // ── Turn machinery ─────────────────────────────────────────────────────

  currentPlayer() { return this.players[this.turnIndex] || null; }

  beginTurn() {
    if (this.ended) return;
    let p = this.currentPlayer();
    if (!p || !p.alive) { this._advanceSeat(); p = this.currentPlayer(); }
    if (!p) return;

    if (p.skipNext) {
      p.skipNext = false;
      this.log(`💨 ${p.name}'s turn drifts past like smoke.`);
      this._completeTurn();
      return;
    }

    const turnMs = this.starfall ? Math.round(this.opts.turnMs * 0.65) : this.opts.turnMs;
    this.turnEndsAt = Date.now() + turnMs;
    clearTimeout(this.turnTimer);
    clearTimeout(this.botTimer);
    this.turnTimer = setTimeout(() => this._autoAct(p), turnMs);

    if (p.isBot || p.autopilot) {
      const delay = this.opts.botMinMs + this.rng.int(Math.max(1, this.opts.botMaxMs - this.opts.botMinMs));
      this.botTimer = setTimeout(() => this._botAct(p), delay);
      if (p.isBot) {
        const line = bots.maybeChat(this, p, 0.1);
        if (line) this.botChat(p, line, delay * 0.6);
      }
    }
    this.broadcast();
  }

  _autoAct(p) {
    if (this.ended || this.phase !== 'playing' || this.currentPlayer() !== p) return;
    this.log(`⌛ ${p.name} hesitates too long and draws from the deck.`);
    this.actDraw(p, { auto: true });
  }

  _botAct(p) {
    if (this.ended || this.phase !== 'playing' || this.currentPlayer() !== p) return;
    try {
      const move = bots.decideTurn(this, p);
      if (move.type === 'play') this.actPlay(p, move);
      else this.actDraw(p);
    } catch (err) {
      console.error(`[arcana] bot error (${p.name}):`, err);
      this.actDraw(p);
    }
  }

  _advanceSeat() {
    const n = this.players.length;
    for (let i = 0; i < n; i++) {
      this.turnIndex = ((this.turnIndex + this.direction) % n + n) % n;
      if (this.players[this.turnIndex].alive) return;
    }
  }

  // A short breath between turns so plays, effects, and flashes can land;
  // longer when a Major Arcana just detonated.
  _pace(fn) {
    const ms = this._recentMajor ? this.opts.paceMs * 3 : this.opts.paceMs;
    this._recentMajor = false;
    setTimeout(() => { if (!this.ended) fn(); }, ms);
  }

  _completeTurn() {
    if (this.ended) return;
    if (this.extraTurnFlag) {
      this.extraTurnFlag = false;
      this._pace(() => this.beginTurn());
      return;
    }
    this.turnsThisRound++;
    if (this.turnsThisRound >= this.alivePlayers().length) {
      this.turnsThisRound = 0;
      this._roundEnd(() => { this._advanceSeat(); this._pace(() => this.beginTurn()); });
    } else {
      this._advanceSeat();
      this._pace(() => this.beginTurn());
    }
  }

  _roundEnd(continuation) {
    const completed = this.round;
    this.fire('onRoundEnd');
    this.checkInstantAll();
    if (this.ended) return;

    for (const p of this.players) {
      p.interactedThisRound = false;
      p.rememberedThisRound = false;
      for (const k of Object.keys(p.statuses)) {
        p.statuses[k]--;
        if (p.statuses[k] <= 0) {
          delete p.statuses[k];
          if (!p.isBot) this.privateMsg(p, k === 'nightmare' ? 'The nightmare releases your gift.' : 'The Bleeding Moon wanes; your draws no longer bleed.');
        }
      }
    }
    // Under the falling stars, the deck itself burns away — the end approaches.
    if (this.starfall && this.deck.length > 0 && !this.ended) {
      const burned = this.deck.splice(-Math.min(2, this.deck.length));
      this.burnedPile.push(...burned);
      this.log(`⭐ Falling stars scorch the deck — ${burned.length} card${burned.length === 1 ? '' : 's'} burn away (${this.deck.length} remain).`, 'event');
      if (this.deck.length === 0) { this.deckoutPending = { reason: 'deckout' }; this.endByDeckout(); return; }
    }

    this.round++;
    for (const p of this.alivePlayers()) {
      if (p.role && typeof p.role.onRoundStart === 'function') p.role.onRoundStart(this, p, this.round);
    }
    for (const p of this.alivePlayers()) {
      if (p.isBot) {
        try { bots.roundTick(this, p); } catch (err) { console.error('[arcana] bot roundTick:', err); }
        const line = bots.maybeChat(this, p, 0.15);
        if (line) this.botChat(p, line, 300 + this.rng.int(2000));
      }
    }
    this.checkInstantAll();
    if (this.ended) return;

    if (completed % 3 === 0) {
      this.log(`— Round ${completed} closes. The table grows suspicious... —`, 'divider');
      this.startVote(continuation);
    } else {
      this.log(`— Round ${completed} closes. —`, 'divider');
      continuation();
    }
  }

  _finishAction(p) {
    if (this.ended) return;
    this.endResolution();
    this._processMajorQueue();
    if (this.ended) return;
    this.checkInstantAll();
    this.maybeStarfall();
    if (this.ended) return;
    if (this.deckoutPending) { this.endByDeckout(); return; }
    if (this.pendingVote) {
      this.pendingVote = false;
      this.startVote(() => this._completeTurn());
      return;
    }
    this._completeTurn();
  }

  _processMajorQueue() {
    while (this.majorQueue.length && !this.ended) {
      const { card, drawer } = this.majorQueue.shift();
      this.log(`🌌 ${drawer.name} draws ${card.name}!`, 'event');
      this.beginResolution();
      this._logKindDefault = 'event';
      try { applyEvent(this, drawer, card); } catch (err) { console.error('[arcana] event error:', err); }
      this._logKindDefault = null;
      this.endResolution();
      if (this.ended) return;
      this._recentMajor = true; // the table takes a longer breath after an event
      // The Star Meter: every world event feeds the coming Starfall.
      const gain = card.key === 'star' ? 3 : card.key === 'moon' ? 2 : 1;
      this.starMeter += gain;
      if (!this.starfall) {
        this.log(`⭐ The Star Meter rises: ${Math.min(this.starMeter, this.starTarget)}/${this.starTarget}.`, 'event');
      }
      this.maybeStarfall();
      this.checkInstantAll();
    }
    this.maybeStarfall(); // the deck may simply have run low
  }

  // Starfall is the ritual's endgame: it begins when the Star Meter fills OR
  // the deck runs low. From then on the stars scorch the deck every round,
  // turns quicken, and magic burns brighter — pressure, not an instant end.
  maybeStarfall() {
    if (this.starfall || this.ended || this.phase === 'lobby') return;
    const deckLow = this.deck.length <= Math.max(22, this.players.length * 4);
    if (this.starMeter >= this.starTarget || deckLow) this.beginStarfall();
  }

  beginStarfall() {
    if (this.starfall || this.ended) return;
    this.starfall = true;
    this.log('⭐ ⭐ ⭐  The stars begin to fall...  ⭐ ⭐ ⭐', 'event');
    this.log('STARFALL — the ritual\'s endgame. The deck burns away each round, turns quicken, and every spell strikes harder. Fulfill your purpose and empty your hand.', 'event');
    for (const p of this.alivePlayers()) {
      if (p.role && p.role.key === 'hollow') {
        this.privateMsg(p, '🕳️ STARFALL. Infestation quickens to every round. Corrupt them before the deck is ash.');
      }
    }
    this.fire('onStarfall');
    this.checkInstantAll();
  }

  // ── Player actions ─────────────────────────────────────────────────────

  actPlay(p, payload) {
    if (this.ended || this.phase !== 'playing' || this.currentPlayer() !== p || !p.alive) return this._reject(p, 'It is not your moment.');
    const card = p.hand.find(c => c.id === payload.cardId);
    if (!card) return this._reject(p, 'That card is not in your hand.');
    const top = this.discard[this.discard.length - 1];
    if (!canFollow(card, top, this.activeSuit)) return this._reject(p, 'That card does not follow the pile.');

    clearTimeout(this.turnTimer);
    clearTimeout(this.botTimer);

    this.beginResolution();
    p.hand.splice(p.hand.indexOf(card), 1);
    this.discard.push(card);
    this.activeSuit = null;
    if (this._res) this._res.discards++;
    this.log(`▸ ${p.name} plays the ${card.name}.${card.effect ? ' ' + card.effect.text : ''}`, 'play');
    if (card.effect) this.lastMinorEffect = { card, payload: { ...payload } };
    this._logKindDefault = 'play';
    try { applyEffect(this, p, card, payload); } catch (err) { console.error('[arcana] effect error:', err); }
    this._logKindDefault = null;
    this.checkHandEmpty(p, 'played');
    if (this.ended) return;
    this._finishAction(p);
  }

  actDraw(p, { auto } = {}) {
    if (this.ended || this.phase !== 'playing' || this.currentPlayer() !== p || !p.alive) return this._reject(p, 'It is not your moment.');
    clearTimeout(this.turnTimer);
    clearTimeout(this.botTimer);

    this.beginResolution();
    const penalty = this.fatePenalty(p);
    if (!auto) this.log(`▸ ${p.name} draws from the deck${penalty ? ` — and their wounds bleed ${penalty} extra card${penalty === 1 ? '' : 's'} (${FATE_LABELS[p.fate]})` : ''}.`, 'play');
    else if (penalty) this.log(`🩸 ${p.name}'s wounds bleed ${penalty} extra card${penalty === 1 ? '' : 's'}.`, 'attack');
    this.drawCards(p, 1 + penalty, 'action');
    const partner = this.linkPartner(p);
    if (partner && partner.alive && !this.ended && !this.deckoutPending) {
      this.log(`💞 The Lovers' bond tugs — ${partner.name} draws too.`);
      this.drawCards(partner, 1, 'link');
    }
    this._finishAction(p);
  }

  actRemember(p, targetSeat) {
    if (this.ended || !p.alive || p.rememberedThisRound) return;
    const t = this.playerAt(targetSeat);
    if (!t || !t.alive || t === p) return;
    p.rememberedThisRound = true;
    this.markInteraction(t, p);
    this.log(`🕯️ ${p.name} holds ${t.name} in mind.`);
    this.broadcast();
  }

  useAbility(p, targetSeat) {
    if (this.ended || !p.alive || !p.role || !p.role.ability) return false;
    if (p.statuses.nightmare) {
      this.privateMsg(p, '🌙 A nightmare seals your gift — your ability is bound.');
      return false;
    }
    const ab = p.role.ability;
    if (ab.kind === 'oneshot' && p.abilityUsed) return false;
    if (ab.window === 'early' && this.round > 2) return false;
    if (ab.window === 'vote' && !this.vote.active) return false;
    if (ab.kind === 'cooldown' && this.round < p.abilityReadyRound) return false;
    const target = ab.needsTarget ? this.playerAt(targetSeat) : null;
    if (ab.needsTarget && (!target || !target.alive)) return false;
    const ok = ab.use(this, p, target);
    if (ok) {
      const cd = typeof ab.cooldown === 'function' ? ab.cooldown(this, p) : ab.cooldown;
      if (ab.kind === 'oneshot') p.abilityUsed = true;
      if (ab.kind === 'cooldown' && cd > 0) p.abilityReadyRound = this.round + cd;
      this.checkInstantAll();
      this.broadcast();
    }
    return ok;
  }

  _reject(p, msg) {
    if (!p.isBot) this.emit.toPlayer(p.id, 'errorMsg', msg);
  }

  // ── Voting ─────────────────────────────────────────────────────────────

  startVote(onDone) {
    if (this.ended) return;
    this.phase = 'vote';
    this.vote = { active: true, votes: new Map(), endsAt: Date.now() + this.opts.voteMs };
    this._afterVote = onDone;
    clearTimeout(this.turnTimer);
    clearTimeout(this.botTimer);
    this.log('⚖️ REVELATION RITUAL — who is the Hollow? Cast your suspicion now.', 'vote');
    this.voteTimer = setTimeout(() => this.resolveVote(), this.opts.voteMs);

    for (const b of this.alivePlayers().filter(q => q.isBot)) {
      const delay = 200 + this.rng.int(Math.max(200, this.opts.voteMs * 0.6));
      setTimeout(() => {
        if (this.ended || !this.vote.active) return;
        try {
          bots.whisperTick(this, b);
          const t = bots.decideVote(this, b);
          this.castVote(b, t ? t.seat : null);
          const line = bots.maybeChat(this, b, 0.3);
          if (line) this.botChat(b, line);
        } catch (err) { console.error('[arcana] bot vote:', err); }
      }, delay);
    }
    this.broadcast();
  }

  castVote(p, targetSeat) {
    if (this.ended || !this.vote.active || !p.alive) return;
    if (targetSeat != null) {
      const t = this.playerAt(targetSeat);
      if (!t || !t.alive || t === p) return;
    }
    this.vote.votes.set(p.seat, targetSeat);
    if (this.vote.votes.size >= this.alivePlayers().length) {
      clearTimeout(this.voteTimer);
      this.resolveVote();
    } else {
      this.broadcast();
    }
  }

  resolveVote() {
    if (this.ended || !this.vote.active) return;
    this.vote.active = false;
    clearTimeout(this.voteTimer);

    const tally = new Map();
    for (const [, target] of this.vote.votes) {
      if (target != null) tally.set(target, (tally.get(target) || 0) + 1);
    }
    let top = null, topVotes = 0, tied = false;
    for (const [seat, n] of tally) {
      if (n > topVotes) { top = this.playerAt(seat); topVotes = n; tied = false; }
      else if (n === topVotes) tied = true;
    }
    // Anyone who received a vote has been "remembered".
    for (const [seat] of tally) this.markInteraction(this.playerAt(seat), null);

    // Voting has a price: every soul who cast a vote pays 1 Fate.
    const voters = [...this.vote.votes.entries()]
      .filter(([, t]) => t != null)
      .map(([s]) => this.playerAt(s))
      .filter(q => q && q.alive);
    for (const v of voters) {
      if (v.fate > 0) v.fate--;
    }
    if (voters.length) {
      this.log(`⚖️ The rite exacts its price: ${voters.map(v => v.name).join(', ')} each pay 1 Fate for their voice.`, 'vote');
    }

    this.log('🕯️ The Coven has spoken.', 'vote');
    this.broadcast();

    // let the words hang in the air before the verdict lands
    setTimeout(() => {
      if (this.ended) return;
      if (!top || tied || topVotes < 2) {
        this.log('⚖️ The table cannot agree — the failed rite curdles.', 'vote');
        const unlucky = this.rng.pick(voters);
        if (unlucky) this.corrupt(unlucky, 1, 'a failed ritual');
        top = null;
      } else {
        top.marks++;
        this.log(`⚖️ The verdict: ${top.name}, with ${topVotes} vote${topVotes === 1 ? '' : 's'} (mark ${top.marks}/3).`, 'vote');
      }

      this.fire('onVoteResult', { top, tally });
      this.checkInstantAll();
      if (this.ended) return;
      if (top) this._applyRevelation(top);
      if (this.ended) return;
      this._processMajorQueue();
      if (this.ended) return;
      if (this.deckoutPending) { this.endByDeckout(); return; }

      // hold the verdict on screen a moment before play resumes
      setTimeout(() => {
        if (this.ended) return;
        this.phase = 'playing';
        this.broadcast();
        const done = this._afterVote;
        this._afterVote = null;
        if (done) done();
      }, this.opts.votePauseMs + 200);
    }, this.opts.votePauseMs);
  }

  // The Revelation Ritual (v0.2): votes expose witches instead of killing.
  // Marks 1–2 pry out an omen plus a punishment; mark 3 tears the mask off.
  _applyRevelation(top) {
    this.corrupt(top, 1, 'the ritual’s glare');
    if (this.ended) return;

    if (top.marks >= 3 && !top.roleRevealed) {
      top.roleRevealed = true;
      this.log(`📜 THE MASK FALLS — ${top.name} stands revealed: ${top.role.icon} ${top.role.name}!`, 'vote');
      if (top.role.key === 'hollow') {
        this.log('🕳️ The thing wearing a witch’s face blinks in the candlelight... and something underneath asks to be forgiven.', 'attack');
        this.assignRole(top, 'redeemable', { silent: true });
        top.roleRevealed = true;
        this.log(`🕊️ ${top.name} is no longer the Hollow — they awaken as THE REDEEMABLE. New purpose: cleanse 3 Corruption from the table, then empty their hand.`, 'event');
        this.privateMsg(top, '🕊️ You are THE REDEEMABLE now. Scour 3 Corruption clots (yours or anyone\'s) with cleansing magic, then empty your hand to win.');
      } else {
        top.statuses.nightmare = Math.max(top.statuses.nightmare || 0, 2);
        this.log(`⚖️ ${top.name} suffers Binding (gift sealed 2 rounds) and Burden (draw 2).`, 'vote');
        this.beginResolution();
        this.drawCards(top, 2, 'effect');
        this.endResolution();
        // False witnesses: the ritual's glare swings back on the accusers.
        for (const [seat, target] of this.vote.votes) {
          if (this.ended) return;
          if (target === top.seat) {
            const voter = this.playerAt(seat);
            if (voter && voter.alive && voter !== top) this.corrupt(voter, 1, 'bearing false witness');
          }
        }
      }
    } else if (!top.roleRevealed) {
      this.revealOmen(top, 'The ritual pries an omen loose');
      const punishment = this.rng.pick(['burden', 'curse', 'exposure']);
      if (punishment === 'burden') {
        this.log(`⚖️ ${top.name} suffers Burden: draw 2.`, 'vote');
        this.beginResolution();
        this.drawCards(top, 2, 'effect');
        this.endResolution();
      } else if (punishment === 'curse') {
        this.log(`⚖️ The ritual marks ${top.name} with its Curse.`, 'vote');
        this.curse(top, null);
      } else {
        const cards = this.rng.shuffle(top.hand.slice()).slice(0, 2);
        if (cards.length) this.log(`⚖️ Exposure — ${top.name}'s hand is pried open: ${cards.map(c => c.name).join(', ')}.`, 'vote');
        else this.log(`⚖️ Exposure finds ${top.name}'s hand empty.`, 'vote');
      }
    } else {
      this.log(`⚖️ ${top.name} is already unmasked — the ritual merely glares.`, 'vote');
    }
    this.checkInstantAll();
  }

  // ── Serialization ──────────────────────────────────────────────────────

  serializeFor(p) {
    const top = this.discard[this.discard.length - 1] || null;
    const cur = this.currentPlayer();
    const ab = p.role && p.role.ability;
    let abilityReady = false;
    if (ab && p.alive && !this.ended) {
      if (ab.kind === 'oneshot') abilityReady = !p.abilityUsed && (ab.window !== 'early' || this.round <= 2);
      else abilityReady = this.round >= p.abilityReadyRound;
      if (ab.window === 'vote') abilityReady = abilityReady && this.vote.active;
      if (p.statuses.nightmare) abilityReady = false;
    }
    return {
      code: this.code,
      phase: this.phase,
      round: this.round,
      direction: this.direction,
      turnSeat: cur ? cur.seat : null,
      turnEndsAt: this.turnEndsAt,
      deckCount: this.deck.length,
      discardTop: top,
      discardRecent: this.discard.slice(-3),
      activeSuit: this.activeSuit,
      starMeter: Math.min(this.starMeter, this.starTarget || 99),
      starThreshold: this.starTarget || 0,
      starfall: this.starfall,
      links: this.links,
      vote: {
        active: this.vote.active,
        endsAt: this.vote.endsAt,
        voted: [...this.vote.votes.keys()],
        youVoted: this.vote.votes.has(p.seat),
        // live tracker: votes each player has RECEIVED so far
        tallyLive: this.vote.active
          ? [...this.vote.votes.values()].reduce((m, t) => {
              if (t != null) m[t] = (m[t] || 0) + 1;
              return m;
            }, {})
          : {},
      },
      players: this.players.map(q => ({
        seat: q.seat, name: q.name, isBot: q.isBot, isHost: q.isHost,
        connected: q.isBot ? true : q.connected,
        alive: q.alive, handCount: q.hand.length,
        curses: q.curses, shields: q.shields, marks: q.marks,
        fate: q.fate, corruption: q.corruption, statuses: q.statuses,
        revealedRole: q.roleRevealed && q.role ? { icon: q.role.icon, name: q.role.name } : null,
        omens: q.role ? q.omensRevealed.map(i => q.role.omens[i]) : [],
        isYou: q === p,
      })),
      youSeat: p.seat,
      alive: p.alive,
      hand: p.hand,
      playableIds: (cur === p && this.phase === 'playing')
        ? p.hand.filter(c => canFollow(c, top, this.activeSuit)).map(c => c.id)
        : [],
      role: p.role ? {
        key: p.role.key, name: p.role.name, icon: p.role.icon, goal: p.role.goal,
        lore: p.role.lore || '', passive: p.role.passive || '', tip: p.role.tip || '',
        abilityName: ab ? ab.name : null, abilityDesc: ab ? ab.desc : null,
        abilityNeedsTarget: ab ? !!ab.needsTarget : false,
      } : null,
      roleInfo: p.role && p.role.info ? p.role.info(this, p) : '',
      objectiveMet: !!p.objectiveMet,
      abilityReady,
      canRemember: p.alive && !p.rememberedThisRound && this.phase !== 'ended',
      log: this.logEntries.slice(-80),
      ended: this.ended,
    };
  }

  serializeLobby() {
    return {
      code: this.code,
      phase: this.phase,
      players: this.players.map(q => ({
        seat: q.seat, name: q.name, isBot: q.isBot, isHost: q.isHost,
        connected: q.isBot ? true : q.connected,
      })),
      minPlayers: this.opts.minPlayers,
      maxPlayers: this.opts.maxPlayers,
    };
  }
}

module.exports = { Game, SUIT_META };
