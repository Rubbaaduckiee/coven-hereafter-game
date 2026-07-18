'use strict';

/* Arcana deck art (v0.3): one unified, minimal, bubbly retro-tarot design
   system drawn as inline SVG. Minor Arcana, Major Arcana, card backs, and
   Fate cards all share the same frame, corners, and typography — one deck.
   window.DeckArt: face(card) · backSVG() · fate(active) */

(function () {
  // palette-matched suits: slate, pine, amber, dusty rose (one cohesive deck)
  const SUIT = {
    cups:      { main: '#627C85', deep: '#3d545c', wash: '#e9eeee', label: 'Cups' },
    swords:    { main: '#4d6b62', deep: '#35524A', wash: '#e7edea', label: 'Swords' },
    pentacles: { main: '#d09a35', deep: '#8a6420', wash: '#f4ecd6', label: 'Pentacles' },
    wands:     { main: '#A14A54', deep: '#6d2f38', wash: '#f2e4e0', label: 'Wands' },
  };
  const INK = '#3a3128';
  const GOLD = '#c9932f';

  // effect category → badge (attack ✕ / help ✚ / trick ✦)
  const FX_CAT = {
    hex: 'atk', curseTarget: 'atk', curseDraw: 'atk', curseCost: 'atk',
    targetDraws2: 'atk', forceDiscard: 'atk', othersDraw1: 'atk',
    bleedingMoon: 'atk', nightmare: 'atk', revealRandom: 'atk', skipTarget: 'atk',
    cleanseSelf: 'help', cleanseTarget: 'help', cleanseAll: 'help', communion: 'help',
    soothePair: 'help', moonWater: 'help', moonWaterOther: 'help', herbalRemedy: 'help',
    shieldSelf: 'help', shieldTarget: 'help', drawShield: 'help', shieldCleanse: 'help', blessing: 'help',
  };
  const CAT_ART = {
    atk:   { fill: '#A14A54', sym: '✕' },
    help:  { fill: '#246445', sym: '✚' },
    trick: { fill: '#627C85', sym: '✦' },
  };

  function fxBadge(card) {
    if (!card.effect) return '';
    const cat = CAT_ART[FX_CAT[card.effect.key] || 'trick'];
    return `
      <circle cx="116" cy="28" r="11" fill="${cat.fill}" stroke="#f7f2e4" stroke-width="1.6"/>
      <text x="116" y="32.6" text-anchor="middle" font-family="Arimo, sans-serif" font-size="12"
            font-weight="800" fill="#f7f2e4">${cat.sym}</text>`;
  }
  const RANKS = { 1: 'ACE', 11: 'PAGE', 12: 'KNIGHT', 13: 'QUEEN', 14: 'KING' };
  const ROMAN = ['0','I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII',
    'XIII','XIV','XV','XVI','XVII','XVIII','XIX','XX','XXI'];

  // ── suit glyphs: soft, clean, bubbly shapes ─────────────────────────────
  function glyph(suit, c) {
    switch (suit) {
      case 'cups': return `
        <path d="M40 60 q30 34 60 0 l-6 30 a24 12 0 0 1 -48 0 z" fill="${c.main}"/>
        <path d="M40 60 q30 34 60 0" fill="none" stroke="${c.deep}" stroke-width="5" stroke-linecap="round"/>
        <rect x="66" y="96" width="8" height="18" rx="4" fill="${c.deep}"/>
        <ellipse cx="70" cy="120" rx="22" ry="7" fill="${c.deep}"/>
        <circle cx="70" cy="52" r="4" fill="${c.deep}" opacity=".55"/>`;
      case 'swords': return `
        <path d="M70 30 q9 34 0 68 q-9 -34 0 -68 z" fill="${c.main}" stroke="${c.deep}" stroke-width="3" stroke-linejoin="round"/>
        <rect x="46" y="96" width="48" height="9" rx="4.5" fill="${c.deep}"/>
        <rect x="66" y="103" width="8" height="16" rx="4" fill="${c.main}" stroke="${c.deep}" stroke-width="2.5"/>
        <circle cx="70" cy="124" r="6" fill="${c.deep}"/>`;
      case 'pentacles': return `
        <circle cx="70" cy="78" r="42" fill="${c.main}" stroke="${c.deep}" stroke-width="4"/>
        <path d="M70 48 L79 71 L103 71 L84 85 L91 108 L70 94 L49 108 L56 85 L37 71 L61 71 Z"
              fill="${c.wash}" stroke="${c.deep}" stroke-width="2.5" stroke-linejoin="round"/>`;
      case 'wands': return `
        <rect x="63" y="36" width="14" height="86" rx="7" fill="${c.main}" stroke="${c.deep}" stroke-width="3"/>
        <path d="M70 20 l5 10 10 2 -7 8 2 11 -10 -5 -10 5 2 -11 -7 -8 10 -2 z" fill="${GOLD}" stroke="${c.deep}" stroke-width="2" stroke-linejoin="round"/>
        <path d="M63 66 q-12 4 -14 14 M77 84 q12 4 14 14" fill="none" stroke="${c.deep}" stroke-width="3.5" stroke-linecap="round"/>`;
    }
    return '';
  }

  // shared frame: rounded card, double border, corner dots
  function frame(inner, wash) {
    return `
      <rect x="3" y="3" width="134" height="234" rx="12" fill="${wash}" stroke="${INK}" stroke-width="2.5"/>
      <rect x="9" y="9" width="122" height="222" rx="8" fill="none" stroke="${GOLD}" stroke-width="1.6"/>
      <circle cx="16" cy="16" r="2.4" fill="${GOLD}"/><circle cx="124" cy="16" r="2.4" fill="${GOLD}"/>
      <circle cx="16" cy="224" r="2.4" fill="${GOLD}"/><circle cx="124" cy="224" r="2.4" fill="${GOLD}"/>
      ${inner}`;
  }

  function svgEl(inner, cls) {
    const div = document.createElement('div');
    div.className = 'card-art' + (cls ? ' ' + cls : '');
    div.innerHTML = `<svg viewBox="0 0 140 240" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid meet">${inner}</svg>`;
    return div;
  }

  function banner(text, y, fill, size) {
    const t = String(text).length > 19 ? String(text).slice(0, 18) + '…' : text;
    return `
      <rect x="18" y="${y - 13}" width="104" height="20" rx="10" fill="${fill}" opacity=".92"/>
      <text x="70" y="${y + 1}" text-anchor="middle" font-family="Arimo, sans-serif"
            font-size="${size || 10.5}" font-weight="700" letter-spacing=".4" fill="#f7f2e4">${t}</text>`;
  }

  function minorFace(card) {
    const c = SUIT[card.suit];
    const rank = RANKS[card.rank] || card.rank;
    const court = card.rank >= 11;
    return frame(`
      <circle cx="24" cy="28" r="12" fill="${c.main}"/>
      <text x="24" y="32.5" text-anchor="middle" font-family="Arimo, sans-serif" font-size="${String(rank).length > 2 ? 7 : 11}"
            font-weight="800" fill="#f7f2e4">${String(rank).length > 3 ? String(rank)[0] : rank}</text>
      <circle cx="116" cy="212" r="12" fill="${c.main}" opacity=".85"/>
      <text x="116" y="216.5" text-anchor="middle" font-family="Arimo, sans-serif" font-size="${String(rank).length > 2 ? 7 : 11}"
            font-weight="800" fill="#f7f2e4">${String(rank).length > 3 ? String(rank)[0] : rank}</text>
      ${court ? `<path d="M56 24 l7 8 7 -11 7 11 7 -8 -3 14 -22 0 z" fill="${GOLD}" stroke="${c.deep}" stroke-width="1.6" stroke-linejoin="round" transform="translate(14,-5)"/>` : ''}
      <g transform="translate(0,14)">${glyph(card.suit, c)}</g>
      ${fxBadge(card)}
      <circle cx="42" cy="168" r="2.4" fill="${c.main}"/><circle cx="70" cy="172" r="3.2" fill="${c.main}"/><circle cx="98" cy="168" r="2.4" fill="${c.main}"/>
      ${banner((RANKS[card.rank] || card.rank) + ' · ' + c.label.toUpperCase(), 196, c.deep)}
    `, c.wash);
  }

  function majorFace(card) {
    const num = card.num ?? 0;
    return `
      <rect x="3" y="3" width="134" height="234" rx="12" fill="#2c4038" stroke="${INK}" stroke-width="2.5"/>
      <rect x="9" y="9" width="122" height="222" rx="8" fill="none" stroke="${GOLD}" stroke-width="1.6"/>
      <circle cx="16" cy="16" r="2.4" fill="${GOLD}"/><circle cx="124" cy="16" r="2.4" fill="${GOLD}"/>
      <circle cx="16" cy="224" r="2.4" fill="${GOLD}"/><circle cx="124" cy="224" r="2.4" fill="${GOLD}"/>
      <g opacity=".9">
        ${[...Array(12)].map((_, i) => {
          const a = i * Math.PI / 6;
          return `<line x1="${70 + Math.cos(a) * 26}" y1="${86 + Math.sin(a) * 26}" x2="${70 + Math.cos(a) * 40}" y2="${86 + Math.sin(a) * 40}" stroke="${GOLD}" stroke-width="3" stroke-linecap="round"/>`;
        }).join('')}
      </g>
      <circle cx="70" cy="86" r="24" fill="#efe3bd" stroke="${GOLD}" stroke-width="2.5"/>
      <text x="70" y="94" text-anchor="middle" font-family="'Uncial Antiqua', serif" font-size="19" fill="#4a3d1a">${ROMAN[num]}</text>
      <circle cx="34" cy="40" r="2" fill="#efe3bd" opacity=".8"/><circle cx="106" cy="46" r="2.6" fill="#efe3bd" opacity=".7"/>
      <circle cx="46" cy="140" r="2.2" fill="#efe3bd" opacity=".6"/><circle cx="98" cy="136" r="1.8" fill="#efe3bd" opacity=".8"/>
      <path d="M104 26 a9 9 0 1 0 5 16 a11 11 0 1 1 -5 -16 z" fill="#efe3bd" opacity=".85"/>
      ${banner((card.name || '').split(' · ')[0].toUpperCase(), 196, '#1c2b24', 10)}
      <text x="70" y="216" text-anchor="middle" font-family="Arimo, sans-serif" font-size="7.5" letter-spacing="1.6" fill="${GOLD}">MAJOR ARCANA</text>`;
  }

  function backSVG() {
    return `
      <rect x="3" y="3" width="134" height="234" rx="12" fill="#246445" stroke="${INK}" stroke-width="2.5"/>
      <rect x="9" y="9" width="122" height="222" rx="8" fill="none" stroke="${GOLD}" stroke-width="1.6"/>
      <rect x="15" y="15" width="110" height="210" rx="6" fill="none" stroke="${GOLD}" stroke-width=".8" opacity=".6"/>
      <path d="M86 96 a19 19 0 1 0 10 33 a23 23 0 1 1 -10 -33 z" fill="#e6cf8a"/>
      <circle cx="52" cy="86" r="2.6" fill="#e6cf8a" opacity=".9"/>
      <circle cx="96" cy="150" r="2.2" fill="#e6cf8a" opacity=".8"/>
      <circle cx="46" cy="152" r="1.8" fill="#e6cf8a" opacity=".7"/>
      <circle cx="70" cy="56" r="2" fill="#e6cf8a" opacity=".65"/>
      <circle cx="70" cy="188" r="2" fill="#e6cf8a" opacity=".65"/>
      <circle cx="16" cy="16" r="2.4" fill="${GOLD}"/><circle cx="124" cy="16" r="2.4" fill="${GOLD}"/>
      <circle cx="16" cy="224" r="2.4" fill="${GOLD}"/><circle cx="124" cy="224" r="2.4" fill="${GOLD}"/>`;
  }

  function fate(active) {
    const wash = active ? '#f2e0dd' : '#2c332f';
    const heart = active ? '#A14A54' : '#46524c';
    return `
      <rect x="3" y="3" width="134" height="234" rx="12" fill="${wash}" stroke="${INK}" stroke-width="2.5"/>
      <rect x="9" y="9" width="122" height="222" rx="8" fill="none" stroke="${active ? GOLD : '#57506b'}" stroke-width="1.6"/>
      <path d="M70 150 C 40 122 30 100 40 82 C 48 68 68 70 70 88 C 72 70 92 68 100 82 C 110 100 100 122 70 150 z"
            fill="${heart}" stroke="${active ? '#7d2433' : '#3a3547'}" stroke-width="3" stroke-linejoin="round"/>
      ${active ? `<circle cx="58" cy="92" r="5" fill="#f2ddda" opacity=".55"/>` : ''}
      ${banner('FATE', 196, active ? '#7d2433' : '#3a3547', 11)}`;
  }

  // Corruption clot: same frame, drowned in the Hollow's dark
  function corruptionFace() {
    return `
      <rect x="3" y="3" width="134" height="234" rx="12" fill="#241d30" stroke="${INK}" stroke-width="2.5"/>
      <rect x="9" y="9" width="122" height="222" rx="8" fill="none" stroke="#5b3d8a" stroke-width="1.6"/>
      <circle cx="16" cy="16" r="2.4" fill="#5b3d8a"/><circle cx="124" cy="16" r="2.4" fill="#5b3d8a"/>
      <circle cx="16" cy="224" r="2.4" fill="#5b3d8a"/><circle cx="124" cy="224" r="2.4" fill="#5b3d8a"/>
      <path d="M70 52 C 96 60 104 84 96 104 C 110 112 112 136 98 146 C 106 162 94 180 76 176
               C 62 188 40 180 38 162 C 24 154 24 132 36 124 C 26 106 36 82 54 78 C 56 62 62 54 70 52 z"
            fill="#3a2f52" stroke="#5b3d8a" stroke-width="2.5" stroke-linejoin="round" opacity=".95"/>
      <circle cx="60" cy="104" r="5" fill="#8a6fc0" opacity=".65"/>
      <circle cx="84" cy="128" r="3.6" fill="#8a6fc0" opacity=".5"/>
      <circle cx="66" cy="146" r="2.6" fill="#8a6fc0" opacity=".55"/>
      ${banner('CORRUPTION', 196, '#3a2f52', 10.5)}
      <text x="70" y="216" text-anchor="middle" font-family="Arimo, sans-serif" font-size="7.5" letter-spacing="1.2" fill="#8a6fc0">CLEANSE TO REMOVE</text>`;
  }

  window.DeckArt = {
    face(card) {
      if (card.arcana === 'corruption') return svgEl(corruptionFace(), 'corr-art');
      return svgEl(card.arcana === 'major' ? majorFace(card) : minorFace(card));
    },
    backSVG, fate,
    fateEl(active) { return svgEl(fate(active), 'fate-art'); },
    backEl() { return svgEl(backSVG(), 'back-art'); },
  };
})();
