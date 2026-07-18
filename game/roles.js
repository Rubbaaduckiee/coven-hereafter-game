'use strict';

// Hidden roles (v0.5 — double victory).
// A role now defines an OBJECTIVE. Completing it does not end the game:
// you must ALSO empty your hand to win. The engine latches `objectiveMet`
// the moment `objective(g, p)` returns a reason string.
//
// Each role carries player-facing text: lore, objectiveText, passive, tip.
// Hook signatures (all optional):
//   setup(g, p)                       — game start
//   onRoundEnd(g, p) / onRoundStart(g, p, round)
//   onEliminate(g, p, victim)
//   onVoteResult(g, p, {top, tally})
//   onStarfall(g, p)                  — the stars begin to fall
//   onCurse / onDamage / onAnyDraw / onCorrupt / onCleanse
//   objective(g, p) -> string | null  — latch check, run constantly
// Ability: { name, desc, kind: 'oneshot'|'cooldown', cooldown, needsTarget,
//            window: 'early'|'always'|'vote', use(g, p, target) }

const ROLES = {
  scryer: {
    key: 'scryer', name: 'The Scryer', icon: '🔮',
    lore: 'You read endings the way others read faces. You saw this night in the leaves years ago.',
    goal: 'Prophesy which player will FIRST empty their hand. If it comes true, your purpose is fulfilled — then empty your own hand to win.',
    passive: 'Prophecy (rounds 1–2): secretly mark one player. The prophecy is fulfilled if they are the first at the table to run out of cards.',
    tip: 'Predict the aggressive shedders — then quietly help them along with trades and gifts.',
    omens: ['“I saw the ending long ago.”', '“Your futures are plainer than you think.”', '“I never needed to win the race.”'],
    ability: {
      name: 'Prophecy', desc: 'Choose who will be first to empty their hand (rounds 1–2 only).',
      kind: 'oneshot', needsTarget: true, window: 'early',
      use(g, p, target) {
        if (!target || target === p) return false;
        p.roleState.prophecy = target.seat;
        g.privateMsg(p, `Your prophecy is sealed: ${target.name} will be first to slip free.`);
        return true;
      },
    },
    objective(g, p) {
      return (p.roleState.prophecy != null && g.firstEmptiedSeat === p.roleState.prophecy)
        ? 'their prophecy came true' : null;
    },
    info(g, p) {
      const t = g.playerAt(p.roleState.prophecy);
      return t ? `Prophecy: ${t.name}` : 'No prophecy sealed yet.';
    },
  },

  healer: {
    key: 'healer', name: 'The Healer', icon: '🌿',
    lore: 'Every coven keeps one gentle pair of hands. Yours have closed more wounds than the others will ever know.',
    goal: 'Keep at least 4 players alive until the stars begin to fall — then empty your hand to win.',
    passive: 'Mend (every 3 rounds): secretly lift a curse from any player. Under Starfall it also restores Fate and quickens.',
    tip: 'Spend your cleansing Cups on whoever is closest to a third curse. A dead witch is a failed objective.',
    omens: ['“No wound deepens while I watch.”', '“I have never profited from suffering.”', '“I count the living like coins.”'],
    ability: {
      name: 'Mend', desc: 'Secretly lift one curse from any player (every 3 rounds; stronger under Starfall).',
      kind: 'cooldown', cooldown: (g) => (g.starfall ? 2 : 3), needsTarget: true, window: 'always',
      use(g, p, target) {
        if (!target) return false;
        if (target.curses < 1 && !(g.starfall && target.fate < 5)) {
          g.privateMsg(p, `${target.name} carries no wound you can mend.`);
          return false;
        }
        g.cleanse(target, 1, { quiet: true });
        if (g.starfall) g.healFate(target, 1);
        g.privateMsg(p, `You secretly mend ${target.name}.`);
        g.log('🌿 Somewhere, unseen, a wound quietly closes...', 'heal');
        return true;
      },
    },
    onStarfall(g, p) {
      if (g.alivePlayers().length >= 4) p.roleState.kept = true;
    },
    objective(g, p) { return p.roleState.kept ? 'kept four souls alive to the falling stars' : null; },
    info(g, p) { return `${g.alivePlayers().length} alive — you need 4 when the stars fall.`; },
  },

  doorway: {
    key: 'doorway', name: 'The Doorway', icon: '🚪',
    lore: 'You are not a witch. You are the draft under the door, the chair nobody remembers pulling out.',
    goal: 'Be forgotten: pass 3 full rounds in which nobody targets, remembers, or votes for you — then empty your hand to win.',
    passive: 'Fading: every quiet round advances your purpose. ANY attention — card effects, votes, being remembered — resets the count.',
    tip: 'Play plain cards. Never attack. Sit exactly in the middle of every argument.',
    omens: ['“You have already forgotten me once.”', '“I am most present in absence.”', '“Do not look at me. Please.”'],
    setup(g, p) { p.roleState.calm = 0; },
    onRoundEnd(g, p) {
      if (g.round <= 1 || p.roleState.opened) return;
      if (p.interactedThisRound) p.roleState.calm = 0;
      else {
        p.roleState.calm++;
        g.privateMsg(p, `You fade... ${p.roleState.calm}/3 rounds unremembered.`);
      }
      if (p.roleState.calm >= 3) p.roleState.opened = true;
    },
    objective(g, p) { return p.roleState.opened ? 'was forgotten for three rounds — the Doorway stands open' : null; },
    info(g, p) { return `Unremembered rounds: ${p.roleState.calm}/3`; },
  },

  candle: {
    key: 'candle', name: 'The Candle', icon: '🕯️',
    lore: 'Wax remembers every flame. You have promised yourself, this time, to burn beautifully.',
    goal: 'Burn 5 cards with fire effects (Wands, the Hermit) — then empty your hand to win.',
    passive: 'Tallow heart: every card you burn feeds your purpose. Burned cards are gone from the game forever.',
    tip: 'Hoard the Ace and Ten of Wands. Burning also thins your hand — your two conditions feed each other.',
    omens: ['“I burn what I love.”', '“Ash is my only inheritance.”', '“Fire settles all my debts.”'],
    setup(g, p) { p.roleState.burned = 0; },
    objective(g, p) { return (p.roleState.burned || 0) >= 5 ? 'fed five cards to the flame' : null; },
    info(g, p) { return `Cards burned: ${p.roleState.burned || 0}/5`; },
  },

  weaver: {
    key: 'weaver', name: 'The Weaver', icon: '🕸️',
    lore: 'The coven is your loom. Every hand of cards is a thread, and threads must never go slack.',
    goal: 'When the stars begin to fall, every living player must hold at least one card — then empty your hand to win.',
    passive: 'Taut threads: gifts, forced draws, and trades are your tools for keeping every hand occupied.',
    tip: 'Watch the fast shedders. A well-timed Swords card refills a dangerously light hand.',
    omens: ['“Empty hands unravel my work.”', '“I keep every thread taut.”', '“No one leaves my loom.”'],
    onStarfall(g, p) {
      if (g.alivePlayers().every(q => q.hand.length >= 1)) p.roleState.woven = true;
    },
    objective(g, p) { return p.roleState.woven ? 'kept every thread taut when the stars fell' : null; },
    info(g, p) {
      const bare = g.alivePlayers().filter(q => q.hand.length === 0).length;
      return bare ? `${bare} hand(s) empty — the loom frays!` : 'Every thread is taut.';
    },
  },

  moonchild: {
    key: 'moonchild', name: 'The Moonchild', icon: '🌙',
    lore: 'Accusations pass through you like light through water. Let them point. They are always wrong.',
    goal: 'Be the top-voted suspect of 3 Revelation Rituals (they are always wrong about you) — then empty your hand to win.',
    passive: 'Waxing: every wrongful accusation feeds your purpose instead of harming it.',
    tip: 'Act just suspicious enough. Deflect badly on purpose. Never actually be dangerous.',
    omens: ['“Name me and you name nothing.”', '“Your guesses are my lullaby.”', '“I wax while you wonder.”'],
    setup(g, p) { p.roleState.accused = 0; },
    onVoteResult(g, p, { top }) {
      if (top === p) {
        p.roleState.accused++;
        g.privateMsg(p, `They accuse, and accuse wrongly: ${p.roleState.accused}/3.`);
      }
    },
    objective(g, p) { return p.roleState.accused >= 3 ? 'was wrongly accused three times' : null; },
    info(g, p) { return `Wrong accusations against you: ${p.roleState.accused}/3`; },
  },

  death: {
    key: 'death', name: 'Death', icon: '☠️',
    lore: 'You are not cruel. You are a ledger. Some columns simply must be closed.',
    goal: 'See 3 players consumed by their curses — then empty your hand to win.',
    passive: 'Patient arithmetic: eliminations advance your purpose no matter who causes them.',
    tip: 'Pile curses on whoever is already wounded. The table will help you without knowing it.',
    omens: ['“Three doors must close.”', '“I am patient arithmetic.”', '“It is nothing personal.”'],
    objective(g, p) { return g.eliminatedCount >= 3 ? 'closed three doors' : null; },
    info(g, p) { return `Consumed so far: ${g.eliminatedCount}/3`; },
  },

  mirror: {
    key: 'mirror', name: 'The Mirror', icon: '🪞',
    lore: 'You were nobody until you sat down. By the fourth round you will be somebody — somebody else\'s somebody.',
    goal: 'At round 4 you secretly copy another player\'s role, objective and all — then complete it and empty your hand.',
    passive: 'Rippling glass: your true face is unknowable, even to you, until the copy takes hold.',
    tip: 'Survive quietly until round 4, then play your borrowed purpose harder than its original owner.',
    omens: ['“I was someone else at dinner.”', '“My face is borrowed.”', '“Ask me twice; get two answers.”'],
    onRoundStart(g, p, round) {
      if (round !== 4 || p.roleState.copied) return;
      const others = g.alivePlayers().filter(q => q !== p && !['mirror', 'hollow', 'redeemable'].includes(q.role.key));
      const model = g.rng.pick(others);
      if (!model) return;
      p.roleState.copied = true;
      g.assignRole(p, model.role.key, { silent: true });
      g.privateMsg(p, `🪞 The glass ripples. You are now ${p.role.name} (copied from ${model.name}). New goal: ${p.role.goal}`);
    },
    objective() { return null; },
    info() { return 'The glass has not yet rippled (round 4).'; },
  },

  archivist: {
    key: 'archivist', name: 'The Archivist', icon: '📜',
    lore: 'Let the others escape fate. You are here to catalogue it, two specimens of every kind.',
    goal: 'Hold at least TWO cards of every suit at the same moment — then empty your hand to win.',
    passive: 'Completion hunger: the archive only needs to be whole once; after that, shed freely.',
    tip: 'Draw early and often while your Fate is healthy — complete the set, then race to zero.',
    omens: ['“I keep one of everything.”', '“Completion is my only hunger.”', '“The set must be whole.”'],
    objective(g, p) {
      const bySuit = { cups: 0, swords: 0, pentacles: 0, wands: 0 };
      for (const c of p.hand) if (bySuit[c.suit] != null) bySuit[c.suit]++;
      return Object.values(bySuit).every(n => n >= 2) ? 'completed the archive — two of every suit' : null;
    },
    info(g, p) {
      const bySuit = { cups: 0, swords: 0, pentacles: 0, wands: 0 };
      for (const c of p.hand) if (bySuit[c.suit] != null) bySuit[c.suit]++;
      return `Collection: 🍷${bySuit.cups} 🗡${bySuit.swords} 🪙${bySuit.pentacles} 🔥${bySuit.wands} (need 2 each)`;
    },
  },

  familiar: {
    key: 'familiar', name: 'The Familiar', icon: '🦉',
    lore: 'Every witch needs a shadow. You chose yours before the candles were even lit.',
    goal: 'Secretly bond to another player. When THEIR purpose is fulfilled, so is yours — then empty your hand to win.',
    passive: 'Sympathetic thread: you feel it the moment your bonded player\'s objective completes.',
    tip: 'Bond someone with a fast objective — then protect them like your win depends on it. It does.',
    omens: ['“My fate rides another’s shoulder.”', '“I chose my star already.”', '“Their victory tastes like mine.”'],
    ability: {
      name: 'Bond', desc: 'Choose your secret master (rounds 1–2; random if you wait).',
      kind: 'oneshot', needsTarget: true, window: 'early',
      use(g, p, target) {
        if (!target || target === p) return false;
        p.roleState.bond = target.seat;
        g.privateMsg(p, `You are bound to ${target.name}. Their fulfilled purpose becomes yours.`);
        return true;
      },
    },
    onRoundEnd(g, p) {
      if (p.roleState.bond == null && g.round >= 2) {
        const t = g.rng.pick(g.alivePlayers().filter(q => q !== p));
        if (t) { p.roleState.bond = t.seat; g.privateMsg(p, `Unclaimed, you drift... fate binds you to ${t.name}.`); }
      }
    },
    objective(g, p) {
      const bonded = g.playerAt(p.roleState.bond);
      return bonded && bonded.objectiveMet ? `shared their bonded soul ${bonded.name}'s fulfilled purpose` : null;
    },
    info(g, p) {
      const t = g.playerAt(p.roleState.bond);
      return t ? `Bonded to: ${t.name}${t.objectiveMet ? ' — their purpose is FULFILLED' : ''}` : 'No bond yet.';
    },
  },

  serpent: {
    key: 'serpent', name: 'The Serpent', icon: '🐍',
    lore: 'The truth is a door. A good lie is a window, and windows are how serpents come and go.',
    goal: 'During a vote, whisper a lie against someone. If 3+ players vote your target, your purpose is fulfilled — then empty your hand to win.',
    passive: 'Whisper (each vote): secretly mark a target before the tally. Under Starfall only 2 believers are needed.',
    tip: 'Whisper against whoever the table already distrusts, then loudly agree with them.',
    omens: ['“Believe me — someone will.”', '“Three ears is all a lie needs.”', '“My tongue is forked and patient.”'],
    ability: {
      name: 'Whisper', desc: 'During a vote, secretly mark your lie\'s target. Enough believers fulfill your purpose.',
      kind: 'cooldown', cooldown: 0, needsTarget: true, window: 'vote',
      use(g, p, target) {
        if (!target || target === p || !g.vote.active) return false;
        p.roleState.lie = target.seat;
        g.privateMsg(p, `Your whisper coils around ${target.name}.`);
        return true;
      },
    },
    onVoteResult(g, p, { tally }) {
      const lie = p.roleState.lie;
      if (lie == null) return;
      const needed = g.starfall ? 2 : 3;
      if ((tally.get(lie) || 0) >= needed) p.roleState.believed = `made ${needed} players believe a lie`;
      p.roleState.lie = null;
    },
    objective(g, p) { return p.roleState.believed || null; },
    info(g, p) {
      const t = g.playerAt(p.roleState.lie);
      return t ? `Current whisper: against ${t.name}` : 'No whisper coiled.';
    },
  },

  star: {
    key: 'star', name: 'The Star', icon: '⭐',
    lore: 'The others dim themselves to slip away. You intend to leave the way you arrived: blinding.',
    goal: 'Hold strictly MORE cards than everyone else (at least 6) for 3 consecutive round-ends — then empty your hand to win.',
    passive: 'Hoarded light: your heavy hand IS the plan. Afterward, shedding it is the hard part.',
    tip: 'Draw greedily early — but keep cleansing cards, or your bright hand becomes your coffin.',
    omens: ['“Give me your burdens; I hoard light.”', '“The heaviest hand shines brightest.”', '“More is never enough.”'],
    setup(g, p) { p.roleState.streak = 0; },
    onRoundEnd(g, p) {
      if (p.roleState.shone) return;
      const others = g.alivePlayers().filter(q => q !== p);
      const most = others.length && others.every(q => q.hand.length < p.hand.length);
      if (most && p.hand.length >= 6) {
        p.roleState.streak++;
        g.privateMsg(p, `You shine brightest: ${p.roleState.streak}/3 rounds.`);
        if (p.roleState.streak >= 3) p.roleState.shone = true;
      } else p.roleState.streak = 0;
    },
    objective(g, p) { return p.roleState.shone ? 'outshone every hand for three rounds' : null; },
    info(g, p) { return `Bright streak: ${p.roleState.streak}/3 (hold the most cards, min 6)`; },
  },

  justice: {
    key: 'justice', name: 'Justice', icon: '⚖️',
    lore: 'You do not care who escapes. You care that the scales kiss, exactly, when it matters.',
    goal: 'When the stars begin to fall, the two lightest living hands must be exactly equal — then empty your hand to win.',
    passive: 'The scales: use trades, gifts, and forced draws to sculpt everyone\'s hand sizes.',
    tip: 'Count cards constantly. One well-placed Swords card at the right moment balances everything.',
    omens: ['“The scales must kiss at the end.”', '“I dream in even numbers.”', '“Balance, or nothing.”'],
    onStarfall(g, p) {
      const counts = g.alivePlayers().map(q => q.hand.length).sort((a, b) => a - b);
      if (counts.length >= 2 && counts[0] === counts[1]) p.roleState.balanced = true;
    },
    objective(g, p) { return p.roleState.balanced ? 'balanced the scales as the stars fell' : null; },
    info(g, p) {
      const counts = g.alivePlayers().map(q => q.hand.length).sort((a, b) => a - b);
      return counts.length >= 2 ? `Two lightest hands: ${counts[0]} and ${counts[1]}` : '—';
    },
  },

  eclipse: {
    key: 'eclipse', name: 'The Eclipse', icon: '🌑',
    lore: 'Everyone else fears the long dark. You have been stalling toward it all night.',
    goal: 'Survive until the stars begin to fall — then empty your hand to win. Stall. Delay. Endure.',
    passive: 'The slow dark: every wasted turn, forced draw, and burned deck card serves you.',
    tip: 'Make others draw, burn the deck, drag out votes. Starfall is YOUR beginning.',
    omens: ['“Let the last card fall.”', '“I am the slow dark.”', '“Every delay is a small victory.”'],
    onStarfall(g, p) { if (p.alive) p.roleState.endured = true; },
    objective(g, p) { return p.roleState.endured ? 'endured to the falling of the stars' : null; },
    info(g, p) { return `${g.deck.length} cards left in the deck.`; },
  },

  hollow: {
    key: 'hollow', name: 'The Hollow', icon: '🕳️',
    lore: 'You are not a witch. You are the thing that answered when this coven called into the dark.',
    goal: 'Corrupt the coven: under the falling stars, have 3 other corrupted souls (or drown the table in corruption) — then empty your hand to win.',
    passive: 'Infestation (every 2 rounds; every round once exposed or under Starfall): secretly seed a Corruption clot into a hand. If unmasked by the Revelation Ritual, you become The Redeemable instead.',
    tip: 'Seed corruption early into players who never touch Cups — they cannot cleanse what they cannot reach.',
    omens: ['“I was invited. I simply never left.”', '“Feed a fire long enough and it learns your name.”', '“This coven will taste better afraid.”'],
    setup(g, p) { p.roleState.exposed = false; },
    ability: {
      name: 'Infestation',
      desc: 'Secretly seed 1 Corruption clot into another player\'s hand. Quickens once exposed or after Starfall.',
      kind: 'cooldown',
      cooldown: (g, p) => (g.starfall || p.roleState.exposed) ? 1 : 2,
      needsTarget: true, window: 'always',
      use(g, p, target) {
        if (!target || target === p) return false;
        g.corrupt(target, 1, null, { silent: true });
        g.privateMsg(p, `🕳️ Your infestation takes root in ${target.name} — 🌑${target.corruption}.`);
        return true;
      },
    },
    objective(g, p) {
      if (!g.starfall || !p.alive) return null;
      const corrupted = g.alivePlayers().filter(q => q !== p && q.corruption >= 3).length;
      const total = g.players.reduce((s, q) => s + q.corruption, 0);
      if (corrupted >= 3) return 'corrupted three souls beneath the falling stars';
      if (total >= g.players.length * 2 + 2) return 'drowned the coven in corruption';
      return null;
    },
    info(g, p) {
      const corrupted = g.alivePlayers().filter(q => q !== p && q.corruption >= 3).length;
      const total = g.players.reduce((s, q) => s + q.corruption, 0);
      return `Corrupted souls ${corrupted}/3 · table 🌑 ${total}/${g.players.length * 2 + 2}`
        + (p.roleState.exposed ? ' · EXPOSED' : '') + (g.starfall ? ' · the stars fall' : ' · awaiting Starfall');
    },
  },

  redeemable: {
    key: 'redeemable', name: 'The Redeemable', icon: '🕊️',
    lore: 'The mask came off and, to everyone\'s horror, something underneath wanted to be forgiven.',
    goal: 'Cleanse 3 Corruption clots from the table (yours or anyone\'s) — then empty your hand to win.',
    passive: 'Penance: every clot you scour — with Cups, remedies, or communion — advances your purpose.',
    tip: 'Hunt Cups cards ruthlessly. The corruption you spread as the Hollow is now your ladder out.',
    omens: ['“Even hollow things can be filled.”', '“Forgiveness is earned in small dark pieces.”', '“I remember being hungry. I choose not to be.”'],
    setup(g, p) { p.roleState.redeemed = p.roleState.redeemed || 0; },
    onCleanse(g, p, { by, n }) {
      if (by === p) {
        p.roleState.redeemed = (p.roleState.redeemed || 0) + n;
        g.privateMsg(p, `🕊️ Penance: ${Math.min(3, p.roleState.redeemed)}/3 clots scoured.`);
      }
    },
    objective(g, p) { return (p.roleState.redeemed || 0) >= 3 ? 'scoured three clots of corruption in penance' : null; },
    info(g, p) { return `Penance: ${Math.min(3, p.roleState.redeemed || 0)}/3 corruption cleansed`; },
  },
};

// Dealt roles: everything except the Hollow (dealt separately, exactly one)
// and the Redeemable (only ever born from an unmasked Hollow).
const ROLE_KEYS = Object.keys(ROLES).filter(k => k !== 'hollow' && k !== 'redeemable');

// Public role guide served to the client (no secrets — this is the manual).
function roleGuide() {
  return Object.values(ROLES).map(r => ({
    key: r.key, name: r.name, icon: r.icon,
    lore: r.lore, goal: r.goal, passive: r.passive, tip: r.tip,
  }));
}

module.exports = { ROLES, ROLE_KEYS, roleGuide };
