'use strict';

// Minor Arcana effect handlers. Each receives (game, player, payload, card)
// where payload came from the client: { target, suit, burnIds, extraId }.
// Handlers only mutate state through Game helpers so role hooks fire uniformly.

function resolveTarget(g, p, payload, { allowSelf = true } = {}) {
  const t = g.playerAt(payload && payload.target);
  if (!t || !t.alive) return null;
  if (!allowSelf && t === p) return null;
  return t;
}

const HANDLERS = {
  // ── Cups ──────────────────────────────────────────────────────────────
  cleanseSelf(g, p) { g.cleanse(p, 1); },

  giveCard(g, p, payload) {
    const t = resolveTarget(g, p, payload, { allowSelf: false });
    if (!t) return;
    g.giveRandomCard(p, t, 'shared');
    g.markInteraction(t, p);
  },

  cleanseTarget(g, p, payload) {
    const t = resolveTarget(g, p, payload);
    if (!t) return;
    g.cleanse(t, 1);
    if (t !== p) g.markInteraction(t, p);
  },

  peekHand(g, p, payload) {
    const t = resolveTarget(g, p, payload, { allowSelf: false });
    if (!t) return;
    const peek = g.rng.shuffle(t.hand.slice()).slice(0, 2);
    if (peek.length) {
      g.privateMsg(p, `You glimpse ${t.name}'s hand: ${peek.map(c => c.name).join(', ')}.`);
    } else {
      g.privateMsg(p, `${t.name}'s hand is empty — there is nothing to see.`);
    }
    g.log(`${p.name} peers into ${t.name}'s memories.`);
    g.markInteraction(t, p);
  },

  communion(g, p) {
    for (const q of g.alivePlayers()) {
      if (q.curses > 0) g.cleanse(q, 1, { quiet: true });
      if (q.corruption > 0) g.cleanseCorruption(q, 1, p);
    }
    g.log('A quiet communion: every cursed and corrupted soul is soothed.');
  },

  soothePair(g, p, payload) {
    const t = resolveTarget(g, p, payload);
    g.cleanse(p, 1);
    if (t && t !== p) { g.cleanse(t, 1); g.markInteraction(t, p); }
  },

  cleanseAll(g, p) { g.cleanse(p, p.curses); g.cleanseCorruption(p, 1, p); },

  moonWater(g, p) { g.healFate(p, g.starfall ? 3 : 2); },

  moonWaterOther(g, p, payload) {
    const t = resolveTarget(g, p, payload);
    if (!t) return;
    g.healFate(t, g.starfall ? 2 : 1);
    if (t !== p) g.markInteraction(t, p);
  },

  herbalRemedy(g, p, payload) {
    const t = resolveTarget(g, p, payload) || p;
    g.cleanse(t, 1);
    g.cleanseCorruption(t, g.starfall ? 2 : 1, p);
    const stripped = g.clearStatuses(t);
    if (stripped) g.log(`🌿 The remedy scours ${t.name} clean of every lingering affliction.`, 'heal');
    if (t !== p) g.markInteraction(t, p);
  },

  // ── Swords ────────────────────────────────────────────────────────────
  hex(g, p, payload) {
    const t = resolveTarget(g, p, payload, { allowSelf: false });
    if (!t) return;
    g.damage(t, g.starfall ? 2 : 1, p);
    g.markInteraction(t, p);
  },

  bleedingMoon(g, p, payload) {
    const t = resolveTarget(g, p, payload, { allowSelf: false });
    if (!t) return;
    t.statuses.bleedingMoon = Math.max(t.statuses.bleedingMoon || 0, g.starfall ? 4 : 3);
    g.log(`🩸 The Bleeding Moon hangs over ${t.name} — their draws will bleed for ${t.statuses.bleedingMoon} rounds.`, 'attack');
    g.markInteraction(t, p);
  },

  nightmare(g, p, payload) {
    const t = resolveTarget(g, p, payload, { allowSelf: false });
    if (!t) return;
    t.statuses.nightmare = Math.max(t.statuses.nightmare || 0, g.starfall ? 3 : 2);
    g.log(`🌙 A nightmare coils around ${t.name} — their gift is sealed for ${t.statuses.nightmare} rounds.`, 'attack');
    g.markInteraction(t, p);
  },

  revealRandom(g, p, payload) {
    const t = resolveTarget(g, p, payload, { allowSelf: false });
    if (!t) return;
    const c = g.rng.pick(t.hand);
    if (c) g.log(`⚔ ${t.name}'s hand is cut open: they hold the ${c.name}.`);
    else g.log(`⚔ ${t.name}'s hand is empty — nothing to reveal.`);
    g.markInteraction(t, p);
  },

  curseTarget(g, p, payload) {
    const t = resolveTarget(g, p, payload);
    if (!t) return;
    g.curse(t, p);
    if (t !== p) g.markInteraction(t, p);
  },

  targetDraws2(g, p, payload) {
    const t = resolveTarget(g, p, payload);
    if (!t) return;
    g.drawCards(t, g.starfall ? 3 : 2, 'effect');
    if (t !== p) g.markInteraction(t, p);
  },

  curseDraw(g, p, payload) {
    const t = resolveTarget(g, p, payload);
    if (!t) return;
    g.curse(t, p);
    if (!g.ended) g.drawCards(t, 1, 'effect');
    if (t !== p) g.markInteraction(t, p);
  },

  forceDiscard(g, p, payload) {
    const t = resolveTarget(g, p, payload, { allowSelf: false });
    if (!t) return;
    g.discardRandom(t, 'severed');
    g.markInteraction(t, p);
  },

  othersDraw1(g, p) {
    for (const q of g.alivePlayers()) {
      if (q !== p && !g.ended) g.drawCards(q, 1, 'effect');
    }
  },

  curseCost(g, p, payload) {
    const t = resolveTarget(g, p, payload, { allowSelf: false });
    if (!t) return;
    g.curse(t, p);
    g.markInteraction(t, p);
    if (!g.ended) g.drawCards(p, 1, 'effect');
  },

  // ── Pentacles ─────────────────────────────────────────────────────────
  shieldSelf(g, p) { g.shield(p); },

  shieldTarget(g, p, payload) {
    const t = resolveTarget(g, p, payload);
    if (!t) return;
    g.shield(t);
    if (t !== p) g.markInteraction(t, p);
  },

  tradeRandom(g, p, payload) {
    const t = resolveTarget(g, p, payload, { allowSelf: false });
    if (!t) return;
    const mine = g.rng.pick(p.hand);
    const theirs = g.rng.pick(t.hand);
    if (mine) g.transferCard(p, t, mine);
    if (theirs) g.transferCard(t, p, theirs);
    g.log(`🪙 ${p.name} and ${t.name} trade a card, sight unseen.`);
    g.markInteraction(t, p);
  },

  drawShield(g, p) {
    g.drawCards(p, 1, 'effect');
    if (!g.ended) g.shield(p);
  },

  shieldCleanse(g, p) { g.shield(p); g.cleanse(p, 1); },

  blessing(g, p) { g.shield(p); g.healFate(p, g.starfall ? 2 : 1); },

  // ── Wands ─────────────────────────────────────────────────────────────
  burnOwn(g, p, payload) {
    const ids = (payload && payload.burnIds || []).slice(0, 1);
    g.burnFromHand(p, ids, 'flame');
  },

  burnOwn2(g, p, payload) {
    const ids = (payload && payload.burnIds || []).slice(0, 2);
    g.burnFromHand(p, ids, 'flame');
  },

  extraTurn(g, p) {
    g.extraTurnFlag = true;
    g.log(`🔥 The flame leaps — ${p.name} will act again.`);
  },

  skipTarget(g, p, payload) {
    const t = resolveTarget(g, p, payload, { allowSelf: false });
    if (!t) return;
    t.skipNext = true;
    g.log(`🔥 Smoke fills ${t.name}'s eyes — their next turn is lost.`);
    g.markInteraction(t, p);
  },

  burnDeck(g, p) { g.burnTopOfDeck(p); },

  forbiddenRite(g, p) {
    g.extraTurnFlag = true;
    g.log(`🔥 ${p.name} speaks words that should stay unspoken — another turn is theirs.`, 'play');
    g.corrupt(p, 1, 'forbidden magic');
  },

  passLeft(g, p) {
    const alive = g.alivePlayers();
    if (alive.length < 2) return;
    const picks = new Map();
    for (const q of alive) picks.set(q, g.rng.pick(q.hand) || null);
    for (const q of alive) {
      const c = picks.get(q);
      if (c) g.transferCard(q, g.leftOf(q), c, { quiet: true });
    }
    g.log('🔥 The circle stirs: every hand passes one card to the left.');
  },

  reverse(g, p) {
    g.direction *= -1;
    g.log('🔥 The circle turns the other way.');
  },

  discardWands(g, p, payload) {
    const extra = payload && payload.extraId
      ? p.hand.find(c => c.id === payload.extraId && c.suit === 'wands')
      : null;
    if (extra) {
      g.discardFromHand(p, extra, 'hurled');
      g.log(`🔥 ${p.name} hurls the ${extra.name} into the pile after the Queen.`);
    }
  },

  wild(g, p, payload) {
    const suit = payload && payload.suit;
    if (['cups', 'swords', 'pentacles', 'wands'].includes(suit)) {
      g.setActiveSuit(suit);
      g.log(`👑 The King commands: ${suit} shall follow.`);
    }
  },
};

function applyEffect(game, player, card, payload) {
  if (!card.effect) return;
  const fn = HANDLERS[card.effect.key];
  if (fn) fn(game, player, payload || {}, card);
}

module.exports = { applyEffect, HANDLERS };
