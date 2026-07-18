'use strict';

// Major Arcana world events. Each fires when its card is drawn from the deck.
// Handlers receive (game, drawer, card) and mutate only through Game helpers.

const { SUIT_META } = require('./cards');

const EVENTS = {
  fool(g, drawer) {
    const alive = g.alivePlayers();
    if (alive.length < 2) return;
    const hands = new Map();
    for (const p of alive) hands.set(p, p.hand);
    for (const p of alive) {
      const from = g.rightOf(p); // hand drifts left = you receive from the right
      p.hand = hands.get(from);
    }
    g.log('🃏 THE FOOL — every hand drifts to the left!');
    for (const p of alive) g.checkHandChanged(p);
  },

  magician(g, drawer) {
    const last = g.lastMinorEffect;
    if (!last) { g.log('✨ THE MAGICIAN finds no spell to copy. Nothing happens.'); return; }
    const times = g.starfall ? 2 : 1;
    g.log(`✨ THE MAGICIAN — ${drawer.name} recasts the ${last.card.name}${times > 1 ? ' TWICE — Starfall feeds the echo' : ''}!`);
    for (let i = 0; i < times && !g.ended; i++) {
      const others = g.alivePlayers().filter(q => q !== drawer);
      const payload = { ...last.payload };
      if (last.card.effect && last.card.effect.target === 'player') {
        const t = g.rng.pick(others.length ? others : g.alivePlayers());
        payload.target = t ? t.seat : undefined;
      }
      if (last.card.effect && (last.card.effect.target === 'ownCard' || last.card.effect.target === 'ownCards2')) {
        const n = last.card.effect.target === 'ownCard' ? 1 : 2;
        payload.burnIds = g.rng.shuffle(drawer.hand.slice()).slice(0, n).map(c => c.id);
      }
      require('./effects').applyEffect(g, drawer, last.card, payload);
    }
  },

  priestess(g, drawer) {
    g.log('🌙 THE HIGH PRIESTESS — secrets pass between the shadows.');
    for (const p of g.alivePlayers()) {
      const others = g.alivePlayers().filter(q => q !== p && q.hand.length > 0);
      const t = g.rng.pick(others);
      if (!t) continue;
      const c = g.rng.pick(t.hand);
      g.privateMsg(p, `The Priestess shows you: ${t.name} holds the ${c.name}.`);
    }
  },

  empress(g) {
    g.log('🌾 THE EMPRESS — abundance. Every player draws one.');
    for (const p of g.alivePlayers()) { if (!g.ended) g.drawCards(p, 1, 'event'); }
  },

  emperor(g) {
    g.log('👑 THE EMPEROR — order. Hands above seven are cut down.');
    for (const p of g.alivePlayers()) {
      while (p.hand.length > 7 && !g.ended) {
        if (!g.discardRandom(p, 'decreed')) break; // corruption clots cannot be decreed away
      }
    }
  },

  hierophant(g) {
    const candidates = g.alivePlayers().filter(p => p.role && p.role.omens.some((_, i) => !p.omensRevealed.includes(i)));
    const t = g.rng.pick(candidates);
    if (!t) { g.log('📿 THE HIEROPHANT finds every omen already spoken.'); return; }
    g.revealOmen(t, 'The Hierophant reads aloud');
  },

  lovers(g) {
    const alive = g.alivePlayers();
    if (alive.length < 2) return;
    const a = g.rng.pick(alive);
    let b = g.rng.pick(alive.filter(p => p !== a));
    g.linkPlayers(a, b);
    g.log(`💞 THE LOVERS — ${a.name} and ${b.name} are bound. When one draws, both draw.`);
  },

  chariot(g, drawer) {
    g.extraTurnFlag = true;
    g.log(`🏛 THE CHARIOT — ${drawer.name} surges onward with another turn.`);
  },

  strength(g, drawer) {
    const cursed = g.alivePlayers().filter(p => p.curses > 0);
    if (cursed.length) {
      const worst = cursed.sort((x, y) => y.curses - x.curses)[0];
      g.cleanse(worst, worst.curses);
      g.log(`🦁 STRENGTH — ${worst.name} is made whole.`);
    }
    const tainted = g.alivePlayers().filter(p => p.corruption > 0).sort((x, y) => y.corruption - x.corruption)[0];
    if (tainted) g.cleanseCorruption(tainted, 2, drawer);
    if (!cursed.length && !tainted) g.log('🦁 STRENGTH finds nothing to break.');
  },

  hermit(g, drawer) {
    const c = g.rng.pick(drawer.hand);
    if (!c) { g.log(`🏮 THE HERMIT finds ${drawer.name}'s hands empty.`); return; }
    g.log(`🏮 THE HERMIT — by lantern light, ${drawer.name} burns a card.`);
    g.burnFromHand(drawer, [c.id], 'lantern');
  },

  wheel(g) {
    const alive = g.alivePlayers();
    if (alive.length < 2) return;
    const a = g.rng.pick(alive);
    const b = g.rng.pick(alive.filter(p => p !== a));
    [a.hand, b.hand] = [b.hand, a.hand];
    g.log(`🎡 WHEEL OF FORTUNE — ${a.name} and ${b.name} swap hands entirely!`);
    g.checkHandChanged(a); g.checkHandChanged(b);
  },

  justice(g) {
    const alive = g.alivePlayers().slice().sort((x, y) => x.hand.length - y.hand.length);
    if (alive.length < 2) return;
    const poorest = alive[0], richest = alive[alive.length - 1];
    if (richest.hand.length - poorest.hand.length < 2) {
      g.log('⚖ JUSTICE finds the scales already near balance.');
      return;
    }
    let moved = 0;
    while (richest.hand.length - poorest.hand.length > 1 && moved < 3) {
      const c = g.rng.pick(richest.hand);
      if (!c) break;
      g.transferCard(richest, poorest, c, { quiet: true });
      moved++;
    }
    g.log(`⚖ JUSTICE — ${moved} card${moved === 1 ? '' : 's'} pass from ${richest.name} to ${poorest.name}.`);
  },

  hanged(g, drawer) {
    g.direction *= -1;
    g.log(`🙃 THE HANGED MAN — the circle reverses while ${drawer.name} hangs in stillness.`);
  },

  death(g) {
    const n = g.starfall ? 2 : 1;
    g.log(g.starfall
      ? '💀 DEATH RIDES THE STARFALL — the battlefield transforms: every player discards TWO cards.'
      : '💀 DEATH — every player discards one card.');
    for (const p of g.alivePlayers()) {
      for (let i = 0; i < n && !g.ended; i++) g.discardRandom(p, 'reaped');
    }
  },

  temperance(g) {
    const alive = g.alivePlayers();
    if (alive.length < 2) return;
    const lightest = alive.slice().sort((x, y) => x.hand.length - y.hand.length)[0];
    let poured = 0;
    for (const p of alive) {
      if (p !== lightest && p.hand.length > 5) {
        const c = g.rng.pick(p.hand);
        if (c) { g.transferCard(p, lightest, c, { quiet: true }); poured++; }
      }
    }
    g.log(`🏺 TEMPERANCE — ${poured} card${poured === 1 ? '' : 's'} pour into ${lightest.name}'s hand.`);
  },

  devil(g) {
    g.log(g.starfall ? '😈 THE DEVIL walks openly under the falling stars...' : '😈 THE DEVIL walks the circle...');
    for (const p of g.alivePlayers().slice()) {
      if (!g.ended) g.curse(p, null);
      if (!g.ended && g.starfall && p.alive) g.corrupt(p, 1, 'the Devil’s bargain');
    }
  },

  tower(g) {
    let broken = 0;
    for (const p of g.players) { broken += p.shields; p.shields = 0; }
    g.clearLinks();
    g.log(`🗼 THE TOWER — ${broken} ward${broken === 1 ? '' : 's'} shatter and every bond breaks.`);
    if (g.starfall) {
      g.log('🗼 Under Starfall the Tower cracks the world — corruption spreads through every tainted soul.');
      for (const p of g.alivePlayers().slice()) {
        if (!g.ended && p.corruption >= 1) g.corrupt(p, 1, 'the Tower’s fall');
      }
    }
  },

  star(g) {
    const alive = g.alivePlayers();
    const lightest = alive.slice().sort((x, y) => x.hand.length - y.hand.length)[0];
    if (!lightest || g.ended) return;
    g.log(`⭐ THE STAR — hope finds ${lightest.name}: they draw one.`);
    g.drawCards(lightest, 1, 'event');
  },

  moon(g) {
    for (const p of g.players) p.marks = 0;
    g.log('🌑 THE MOON — every accusation is forgotten. Suspicion resets.');
  },

  sun(g) {
    g.log('☀ THE SUN — every hand is counted aloud:');
    for (const p of g.alivePlayers()) {
      const bySuit = {};
      for (const c of p.hand) if (c.suit) bySuit[c.suit] = (bySuit[c.suit] || 0) + 1;
      const clots = p.hand.filter(c => c.arcana === 'corruption').length;
      const parts = Object.entries(bySuit).map(([s, n]) => `${n} ${SUIT_META[s].label}`);
      if (clots) parts.push(`${clots} 🌑`);
      g.log(`   ${p.name}: ${p.hand.length} cards${parts.length ? ` (${parts.join(', ')})` : ''}.`);
    }
  },

  judgement(g) {
    g.log('📯 JUDGEMENT — the dead are counted, the living are questioned. VOTE.');
    g.pendingVote = true;
  },
};

function applyEvent(game, drawer, card) {
  const fn = EVENTS[card.key];
  if (fn) fn(game, drawer, card);
}

module.exports = { applyEvent, EVENTS };
