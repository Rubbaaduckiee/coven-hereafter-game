'use strict';

// The 78-card tarot deck. Minor Arcana (56) are the playable cards; Major
// Arcana (22) live in the draw pile and detonate world events when drawn.
// Effects are data here — implementations live in effects.js / events.js —
// so new cards can be added without touching the engine.

const SUITS = ['cups', 'swords', 'pentacles', 'wands'];

const SUIT_META = {
  cups:      { icon: '🍷', label: 'Cups',      identity: 'healing · memory · sharing' },
  swords:    { icon: '🗡️', label: 'Swords',    identity: 'attack · forced draws · revelation' },
  pentacles: { icon: '🪙', label: 'Pentacles', identity: 'protection · trade · resources' },
  wands:     { icon: '🔥', label: 'Wands',     identity: 'chaos · movement · burning' },
};

const RANK_NAMES = {
  1: 'Ace', 2: 'Two', 3: 'Three', 4: 'Four', 5: 'Five', 6: 'Six', 7: 'Seven',
  8: 'Eight', 9: 'Nine', 10: 'Ten', 11: 'Page', 12: 'Knight', 13: 'Queen', 14: 'King',
};

// Minor Arcana effects. `target` tells the client what input the play needs:
//   'player'   — pick another seat
//   'ownCard'  — pick 1 card from your own hand
//   'ownCards2'— pick up to 2 cards from your own hand
//   'suit'     — pick a suit (wild)
//   'wandsOpt' — optionally pick another Wands card from hand
//   null       — fire-and-forget
const EFFECTS = {
  'cups-1':       { key: 'cleanseSelf',   target: null,       text: 'Wash away one of your curses.' },
  'cups-2':       { key: 'giveCard',      target: 'player',   text: 'A random card slips from your hand into theirs.' },
  'cups-3':       { key: 'moonWater',     target: null,       text: 'Moon Water: restore 2 of your Fate.' },
  'cups-4':       { key: 'moonWaterOther',target: 'player',   text: 'Shared Moon Water: restore 1 Fate to any player.' },
  'cups-5':       { key: 'cleanseTarget', target: 'player',   text: 'Lift one curse from any player.' },
  'cups-7':       { key: 'peekHand',      target: 'player',   text: 'Secretly glimpse two cards in their hand.' },
  'cups-9':       { key: 'herbalRemedy',  target: 'player',   text: 'Herbal Remedy: strip one curse and every lingering affliction from any player.' },
  'cups-10':      { key: 'communion',     target: null,       text: 'Every cursed soul is soothed by one curse.' },
  'cups-13':      { key: 'soothePair',    target: 'player',   text: 'You and another each shed one curse.' },
  'cups-14':      { key: 'cleanseAll',    target: null,       text: 'All of your curses dissolve.' },

  'swords-1':     { key: 'revealRandom',  target: 'player',   text: 'One of their cards is shown to the table.' },
  'swords-2':     { key: 'hex',           target: 'player',   text: 'Hex: deal 1 Fate damage.' },
  'swords-3':     { key: 'curseTarget',   target: 'player',   text: 'Drive a curse into a player’s heart.' },
  'swords-4':     { key: 'bleedingMoon',  target: 'player',   text: 'Bleeding Moon: for 3 rounds, every draw bleeds them one extra card.' },
  'swords-6':     { key: 'hex',           target: 'player',   text: 'Hex: deal 1 Fate damage.' },
  'swords-8':     { key: 'targetDraws2',  target: 'player',   text: 'They are bound: draw two cards.' },
  'swords-9':     { key: 'nightmare',     target: 'player',   text: 'Nightmare: their role’s gift is sealed for 2 rounds.' },
  'swords-10':    { key: 'curseDraw',     target: 'player',   text: 'A curse, and a card forced into their hand.' },
  'swords-12':    { key: 'forceDiscard',  target: 'player',   text: 'Cut a random card from their hand.' },
  'swords-13':    { key: 'othersDraw1',   target: null,       text: 'Every other player draws one.' },
  'swords-14':    { key: 'curseCost',     target: 'player',   text: 'Curse a player — but the blade cuts you: draw one.' },

  'pentacles-1':  { key: 'shieldSelf',    target: null,       text: 'A ward against the next curse, hex, or blade.' },
  'pentacles-3':  { key: 'blessing',      target: null,       text: 'Blessing: gain a ward and restore 1 Fate.' },
  'pentacles-4':  { key: 'shieldSelf',    target: null,       text: 'Hold what is yours: gain a ward.' },
  'pentacles-6':  { key: 'tradeRandom',   target: 'player',   text: 'Exchange one random card with another player.' },
  'pentacles-9':  { key: 'shieldTarget',  target: 'player',   text: 'Extend a ward over any player.' },
  'pentacles-12': { key: 'shieldSelf',    target: null,       text: 'The knight stands guard: gain a ward.' },
  'pentacles-13': { key: 'drawShield',    target: null,       text: 'Draw a card and gain a ward.' },
  'pentacles-14': { key: 'shieldCleanse', target: null,       text: 'Gain a ward and shed one curse.' },

  'wands-1':      { key: 'burnOwn',       target: 'ownCard',  text: 'Burn one card from your hand. It is gone forever.' },
  'wands-3':      { key: 'extraTurn',     target: null,       text: 'The flame leaps: take another turn.' },
  'wands-5':      { key: 'skipTarget',    target: 'player',   text: 'Smoke in their eyes: they skip their next turn.' },
  'wands-7':      { key: 'burnDeck',      target: null,       text: 'The top card of the deck turns to ash.' },
  'wands-8':      { key: 'passLeft',      target: null,       text: 'Everyone passes one random card leftward.' },
  'wands-9':      { key: 'forbiddenRite', target: null,       text: 'Forbidden Rite: take another turn — but the dark notices you (+1 Corruption).' },
  'wands-10':     { key: 'burnOwn2',      target: 'ownCards2',text: 'Burn up to two cards from your hand.' },
  'wands-12':     { key: 'reverse',       target: null,       text: 'The circle turns the other way.' },
  'wands-13':     { key: 'discardWands',  target: 'wandsOpt', text: 'You may hurl another Wands onto the pile with her.' },
  'wands-14':     { key: 'wild',          target: 'suit',     text: 'Wild. The King commands the suit that follows.' },
};

const MAJORS = [
  { num: 0,  key: 'fool',       name: 'The Fool',           text: 'Every hand drifts to the left.' },
  { num: 1,  key: 'magician',   name: 'The Magician',       text: 'The last spell is cast again.' },
  { num: 2,  key: 'priestess',  name: 'The High Priestess', text: 'Hidden cards are glimpsed in the dark.' },
  { num: 3,  key: 'empress',    name: 'The Empress',        text: 'Abundance: every player draws one.' },
  { num: 4,  key: 'emperor',    name: 'The Emperor',        text: 'Order: heavy hands are cut down to seven.' },
  { num: 5,  key: 'hierophant', name: 'The Hierophant',     text: 'A secret omen is read aloud.' },
  { num: 6,  key: 'lovers',     name: 'The Lovers',         text: 'Two players are bound — when one draws, both draw.' },
  { num: 7,  key: 'chariot',    name: 'The Chariot',        text: 'The drawer takes another turn at once.' },
  { num: 8,  key: 'strength',   name: 'Strength',           text: 'The most cursed player is made whole.' },
  { num: 9,  key: 'hermit',     name: 'The Hermit',         text: 'The drawer burns one card by lantern light.' },
  { num: 10, key: 'wheel',      name: 'Wheel of Fortune',   text: 'Two hands are swapped by fate.' },
  { num: 11, key: 'justice',    name: 'Justice',            text: 'The richest hand pays the poorest.' },
  { num: 12, key: 'hanged',     name: 'The Hanged Man',     text: 'The circle reverses, and the drawer waits.' },
  { num: 13, key: 'death',      name: 'Death',              text: 'Everyone discards one card.' },
  { num: 14, key: 'temperance', name: 'Temperance',         text: 'Heavy hands pour one card into the lightest.' },
  { num: 15, key: 'devil',      name: 'The Devil',          text: 'Every unwarded player gains a curse.' },
  { num: 16, key: 'tower',      name: 'The Tower',          text: 'All wards shatter. All bonds break.' },
  { num: 17, key: 'star',       name: 'The Star',           text: 'The lightest hand draws hope: one card.' },
  { num: 18, key: 'moon',       name: 'The Moon',           text: 'All accusations are forgotten.' },
  { num: 19, key: 'sun',        name: 'The Sun',            text: 'Every hand is counted aloud, suit by suit.' },
  { num: 20, key: 'judgement',  name: 'Judgement',          text: 'An accusation vote begins at once.' },
];

const ROMAN = ['0', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X',
  'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX', 'XXI'];

function buildDeck(rng) {
  // Expanded deck (v0.4): numbered minors appear twice so Major Arcana are a
  // rare event (22 of 118 ≈ 19%) instead of a constant occurrence. Courts
  // stay unique. Duplicate ids get a 'b' suffix.
  const deck = [];
  for (const suit of SUITS) {
    for (let rank = 1; rank <= 14; rank++) {
      const fx = EFFECTS[`${suit}-${rank}`] || null;
      const proto = {
        arcana: 'minor',
        suit, rank,
        name: `${RANK_NAMES[rank]} of ${SUIT_META[suit].label}`,
        effect: fx,
      };
      deck.push({ id: `${suit}-${rank}`, ...proto });
      if (rank <= 10) deck.push({ id: `${suit}-${rank}b`, ...proto });
    }
  }
  for (const m of MAJORS) {
    deck.push({
      id: `major-${m.num}`,
      arcana: 'major',
      num: m.num, key: m.key,
      name: `${m.name} · ${ROMAN[m.num]}`,
      text: m.text,
    });
  }
  rng.shuffle(deck);
  return deck;
}

// Crazy-Eights style matching: follow suit or follow rank.
// King of Wands is wild. `activeSuit` overrides the top card's suit after a wild.
function canFollow(card, top, activeSuit) {
  if (card.arcana !== 'minor') return false;
  if (card.suit === 'wands' && card.rank === 14) return true; // wild
  if (!top) return true;
  const suit = activeSuit || top.suit;
  return card.suit === suit || card.rank === top.rank;
}

module.exports = { SUITS, SUIT_META, RANK_NAMES, EFFECTS, MAJORS, buildDeck, canFollow };
