'use strict';

// Bot minds. A bot is a personality (how it plays and talks) layered over its
// hidden role (what it secretly wants). Decisions come out as the same action
// payloads a human client would send, so the engine treats bots identically.

const { canFollow } = require('./cards');

const PERSONALITIES = ['innocent', 'paranoid', 'greedy', 'chaotic', 'oracle', 'coward'];

const BOT_NAMES = ['Elowen', 'Bram', 'Sable', 'Wren', 'Ophira', 'Caspian', 'Maren', 'Thistle', 'Ivo', 'Rooke'];

const CHAT = {
  innocent: [
    'I promise I mean no harm.', 'Why would anyone lie here?', 'I only want the game to be kind.',
    'I have nothing to hide. Truly.', 'That seemed... honest enough to me.',
  ],
  paranoid: [
    'Someone here is stalling. I can feel it.', 'Why did you draw? WHY did you draw?',
    'The quiet ones. Watch the quiet ones.', 'I do not trust a single one of you.',
    'That was NOT a coincidence.',
  ],
  greedy: [
    'Fewer cards, fewer problems.', 'I intend to be gone before the candles gutter.',
    'Keep your curses. I am busy winning.', 'Speed is the only honest strategy.',
  ],
  chaotic: [
    'What happens if I do... this?', 'The cards want chaos. Who am I to refuse?',
    'I forgot what I was doing. Anyway—', 'Let it all burn, honestly.',
  ],
  oracle: [
    'The probabilities are narrowing.', 'Interesting. That changes my numbers.',
    'I have been counting the Swords.', 'Statistically, one of you is lying. At least.',
  ],
  coward: [
    'Please leave me out of this.', 'I saw nothing. I know nothing.',
    'Can we all just... not target each other?', 'I would simply rather not be cursed.',
  ],
};

const CLAIMS = [
  'I am the Healer. Trust me.', 'I only want everyone to survive.',
  'I am definitely not the Doorway.', 'My role is harmless. Boring, even.',
  'If I were the Serpent, would I say this?', 'I am helping you, whether you see it or not.',
];

// ── Turn decision ─────────────────────────────────────────────────────────

function decideTurn(g, bot) {
  const top = g.discard[g.discard.length - 1];
  const playable = bot.hand.filter(c => canFollow(c, top, g.activeSuit));
  const role = bot.role ? bot.role.key : null;
  const rng = g.rng;

  // Role-driven urge to draw instead of play (stallers and hoarders).
  let drawUrge = 0;
  if (role === 'eclipse') drawUrge = 0.55;
  if (role === 'star') drawUrge = 0.5;
  if (role === 'archivist') drawUrge = 0.35;
  if (role === 'weaver') drawUrge = 0.2;
  if (bot.personality === 'greedy') drawUrge *= 0.3;
  if (bot.personality === 'chaotic') drawUrge = Math.max(drawUrge, 0.12);
  if (g.deck.length <= g.alivePlayers().length && role !== 'eclipse') drawUrge *= 0.3;
  // Purpose fulfilled → nothing matters but emptying the hand.
  if (bot.objectiveMet) drawUrge = 0;

  if (!playable.length || (g.deck.length > 0 && rng.chance(drawUrge))) {
    return { type: 'draw' };
  }

  // Score playable cards.
  let best = null, bestScore = -Infinity;
  for (const card of playable) {
    let s = rng.float() * 0.5;
    const fx = card.effect ? card.effect.key : null;

    // Personality flavor
    if (bot.objectiveMet) s += 2.5; // shed everything, win now
    if (bot.personality === 'greedy') s += 1; // any shed is good
    if (bot.personality === 'coward' && ['curseTarget', 'curseDraw', 'curseCost', 'forceDiscard', 'hex', 'nightmare', 'bleedingMoon'].includes(fx)) s -= 2;
    if (bot.personality === 'paranoid' && ['revealRandom', 'curseTarget', 'targetDraws2', 'peekHand', 'hex'].includes(fx)) s += 1.5;
    if (bot.personality === 'chaotic') s += rng.float() * 2;
    if (bot.personality === 'oracle') {
      // Prefer shedding ranks it holds duplicates of (keeps future options open).
      const dup = bot.hand.filter(c => c !== card && c.rank === card.rank).length;
      s += dup * 0.7;
      if (['peekHand', 'revealRandom'].includes(fx)) s += 0.8;
    }

    // Survival instinct: patch your own Fate before it snowballs.
    if (bot.fate <= 3 && ['moonWater', 'blessing'].includes(fx)) s += 3;
    if (bot.curses >= 2 && ['cleanseSelf', 'cleanseAll', 'herbalRemedy', 'shieldCleanse'].includes(fx)) s += 2.5;
    // Corruption clogs the hand — cleanse it or never escape.
    if (bot.corruption > 0 && ['herbalRemedy', 'communion', 'cleanseAll'].includes(fx)) s += 2.5;

    // Role flavor
    if (role === 'candle' && ['burnOwn', 'burnOwn2'].includes(fx)) s += 3;
    if (role === 'candle' && bot.hand.length <= 2 && !['burnOwn', 'burnOwn2'].includes(fx)) s -= 2.5;
    if (role === 'redeemable' && ['herbalRemedy', 'communion', 'cleanseAll'].includes(fx)) s += 3;
    if (role === 'healer' && ['cleanseTarget', 'communion', 'soothePair', 'moonWater', 'moonWaterOther', 'herbalRemedy', 'blessing'].includes(fx)) s += 1.5;
    if (role === 'healer' && ['curseTarget', 'curseDraw', 'curseCost', 'hex', 'bleedingMoon', 'nightmare'].includes(fx)) s -= 1.5;
    if (role === 'death' && fx === 'hex') s += 2;
    if (role === 'hollow' && ['hex', 'curseTarget', 'forbiddenRite'].includes(fx)) s += 1.5;
    if (role === 'eclipse' && fx === 'burnDeck') s += 2.5;
    if (role === 'eclipse' && ['targetDraws2', 'othersDraw1'].includes(fx)) s += 1.5;
    if (role === 'death' && ['curseTarget', 'curseDraw', 'curseCost'].includes(fx)) s += 2;
    if (role === 'star' && bot.hand.length <= 6) s -= 1; // reluctant to shed at all
    if (role === 'archivist') {
      const suitCount = bot.hand.filter(c => c.suit === card.suit).length;
      if (suitCount <= 2) s -= 2; // don't break the collection
    }
    if (role === 'doorway' && card.effect && card.effect.target === 'player') s -= 1.5; // stay invisible
    if (role === 'weaver' && ['forceDiscard'].includes(fx)) s -= 1;

    if (s > bestScore) { bestScore = s; best = card; }
  }

  return { type: 'play', cardId: best.id, ...buildPayload(g, bot, best) };
}

function pickVictim(g, bot, { preferLeader = true } = {}) {
  const others = g.alivePlayers().filter(q => q !== bot);
  if (!others.length) return null;
  if (bot.personality === 'chaotic') return g.rng.pick(others);
  if (bot.grudge != null) {
    const gr = others.find(q => q.seat === bot.grudge);
    if (gr && g.rng.chance(0.6)) return gr;
  }
  if (preferLeader) {
    const sorted = others.slice().sort((a, b) => a.hand.length - b.hand.length);
    return g.rng.chance(0.7) ? sorted[0] : g.rng.pick(others);
  }
  return g.rng.pick(others);
}

function buildPayload(g, bot, card) {
  const payload = {};
  const fx = card.effect;
  if (!fx) return payload;
  const rng = g.rng;

  if (fx.target === 'player') {
    let t;
    if (['cleanseTarget', 'soothePair', 'shieldTarget', 'moonWaterOther', 'herbalRemedy'].includes(fx.key)) {
      // Helpful effects: the most wounded or most cursed soul (possibly self).
      const all = g.alivePlayers();
      t = fx.key === 'moonWaterOther'
        ? all.slice().sort((a, b) => a.fate - b.fate)[0]
        : all.slice().sort((a, b) => (b.curses + Object.keys(b.statuses).length) - (a.curses + Object.keys(a.statuses).length))[0];
      if (bot.role && bot.role.key === 'familiar' && bot.roleState.bond != null) {
        const bonded = g.playerAt(bot.roleState.bond);
        if (bonded && bonded.alive) t = bonded;
      }
    } else if (fx.key === 'giveCard') {
      t = pickVictim(g, bot, { preferLeader: false });
      if (bot.role && bot.role.key === 'star') {
        // The Star gives to whoever has fewest — keep others below them.
        t = g.alivePlayers().filter(q => q !== bot).sort((a, b) => a.hand.length - b.hand.length)[0] || t;
      }
    } else {
      t = pickVictim(g, bot);
    }
    if (t) payload.target = t.seat;
  }

  if (fx.target === 'suit') {
    const counts = {};
    for (const c of bot.hand) if (c !== card) counts[c.suit] = (counts[c.suit] || 0) + 1;
    let bestSuit = 'wands', best = -1;
    for (const s of ['cups', 'swords', 'pentacles', 'wands']) {
      if ((counts[s] || 0) > best) { best = counts[s] || 0; bestSuit = s; }
    }
    payload.suit = bestSuit;
  }

  if (fx.target === 'ownCard' || fx.target === 'ownCards2') {
    const n = fx.target === 'ownCard' ? 1 : 2;
    const pool = bot.hand.filter(c => c !== card);
    // Candle burns eagerly; others burn cards they can't easily play.
    const sorted = pool.slice().sort((a, b) => {
      const av = a.effect ? 1 : 0, bv = b.effect ? 1 : 0;
      return av - bv; // burn plain cards first
    });
    payload.burnIds = sorted.slice(0, n).map(c => c.id);
    if (bot.role && bot.role.key !== 'candle' && rng.chance(0.3)) payload.burnIds = payload.burnIds.slice(0, 1);
  }

  if (fx.target === 'wandsOpt') {
    const extra = bot.hand.find(c => c !== card && c.suit === 'wands');
    if (extra) payload.extraId = extra.id;
  }

  return payload;
}

// ── Votes ─────────────────────────────────────────────────────────────────

function decideVote(g, bot) {
  const others = g.alivePlayers().filter(q => q !== bot);
  if (!others.length) return null;
  const rng = g.rng;

  // voting costs a Fate — the wounded hold their tongues
  if (bot.fate <= 2 && rng.chance(0.65)) return null;
  if (bot.personality === 'coward' && rng.chance(0.5)) return null; // abstain
  if (bot.personality === 'innocent' && rng.chance(0.35)) return null;

  // Serpent bots pile onto their own whisper.
  if (bot.role && bot.role.key === 'serpent' && bot.roleState.lie != null) {
    const t = g.playerAt(bot.roleState.lie);
    if (t && t.alive) return t;
  }

  if (bot.personality === 'paranoid') return rng.pick(others);
  if (bot.personality === 'oracle') {
    // Suspect whoever is quietest (few interactions) or hoarding.
    const sorted = others.slice().sort((a, b) => (b.hand.length - a.hand.length));
    return rng.chance(0.5) ? sorted[0] : rng.pick(others);
  }
  if (bot.grudge != null) {
    const gr = others.find(q => q.seat === bot.grudge);
    if (gr && rng.chance(0.5)) return gr;
  }
  return rng.chance(0.6) ? rng.pick(others) : null;
}

// ── Round-tick behaviors: abilities, remembering, chatter ────────────────

function roundTick(g, bot) {
  const rng = g.rng;
  const role = bot.role ? bot.role.key : null;

  // Abilities
  if (role === 'scryer' && bot.roleState.prophecy == null && g.round >= 1) {
    const others = g.alivePlayers().filter(q => q !== bot);
    const t = others.slice().sort((a, b) => a.hand.length - b.hand.length)[0];
    if (t) g.useAbility(bot, t.seat);
  }
  if (role === 'familiar' && bot.roleState.bond == null && g.round >= 1) {
    const t = rng.pick(g.alivePlayers().filter(q => q !== bot));
    if (t) g.useAbility(bot, t.seat);
  }
  if (role === 'healer' && bot.abilityReadyRound <= g.round) {
    const cursed = g.alivePlayers().filter(q => q.curses > 0 || (g.starfall && q.fate < 5))
      .sort((a, b) => (b.curses - a.curses) || (a.fate - b.fate))[0];
    if (cursed) g.useAbility(bot, cursed.seat);
  }
  if (role === 'hollow' && bot.abilityReadyRound <= g.round && !bot.statuses.nightmare) {
    // Push souls sitting at 1–2 corruption over the edge; otherwise seed anew.
    const others = g.alivePlayers().filter(q => q !== bot);
    const ripe = others.filter(q => q.corruption >= 1 && q.corruption < 3);
    const t = rng.pick(ripe.length ? ripe : others);
    if (t) g.useAbility(bot, t.seat);
  }

  // Remember someone (anti-Doorway instinct; also flavor).
  if (!bot.rememberedThisRound && rng.chance(bot.personality === 'oracle' ? 0.65 : 0.35)) {
    const others = g.alivePlayers().filter(q => q !== bot);
    let t = rng.pick(others);
    if (bot.personality === 'oracle') {
      // Remember the player who has been quietest.
      const quiet = others.filter(q => !q.interactedThisRound);
      if (quiet.length) t = rng.pick(quiet);
    }
    if (t) g.actRemember(bot, t.seat);
  }
}

function maybeChat(g, bot, chance = 0.12) {
  const rng = g.rng;
  if (!rng.chance(chance)) return null;
  if (rng.chance(0.15)) return rng.pick(CLAIMS);
  return rng.pick(CHAT[bot.personality] || CHAT.innocent);
}

function whisperTick(g, bot) {
  // Serpent bots whisper at vote start.
  if (bot.role && bot.role.key === 'serpent' && g.vote.active && bot.roleState.lie == null) {
    const t = g.rng.pick(g.alivePlayers().filter(q => q !== bot));
    if (t) g.useAbility(bot, t.seat);
  }
}

module.exports = { PERSONALITIES, BOT_NAMES, decideTurn, decideVote, roundTick, maybeChat, whisperTick, pickVictim };
