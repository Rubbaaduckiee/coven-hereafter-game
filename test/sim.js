'use strict';

// Engine stress test: run many all-bot games at high speed and report how
// they end. Any crash or stalled game fails the run.
//   node test/sim.js [games] [players]

const { Game } = require('../game/game');

const GAMES = Number(process.argv[2]) || 25;
const PLAYERS = Number(process.argv[3]) || 6;

function runOne(seed, players) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`seed ${seed}: game did not finish in 60s`)), 60000);
    const game = new Game({
      code: 'SIM',
      seed,
      emit: { toAll() {}, toPlayer() {} },
      options: {
        turnMs: 2000, voteMs: 60, botMinMs: 1, botMaxMs: 4, paceMs: 1, votePauseMs: 1,
        onFinish: (result) => { clearTimeout(timeout); resolve({ game, result }); },
      },
    });
    for (let i = 0; i < players; i++) game.addBot();
    game.start();
  });
}

(async () => {
  const endings = new Map();
  const roleWins = new Map();
  let totalRounds = 0;
  let starfalls = 0;
  let hollowWins = 0;
  let totalCorruption = 0;

  for (let i = 0; i < GAMES; i++) {
    const seed = 1000 + i * 7919;
    try {
      const { game, result } = await runOne(seed, PLAYERS);
      totalRounds += game.round;
      if (game.starfall) starfalls++;
      totalCorruption += game.players.reduce((s, q) => s + q.corruption, 0);
      if (result.winners.some(w => w.role === 'The Hollow')) hollowWins++;
      endings.set(result.headline, (endings.get(result.headline) || 0) + 1);
      for (const w of result.winners) roleWins.set(w.role, (roleWins.get(w.role) || 0) + 1);
      console.log(`✓ seed ${seed}: round ${game.round}, deck ${game.deck.length} left, ` +
        `star ${game.starMeter}${game.starfall ? '⭐FALL' : ''} — ${result.headline} ` +
        `[${result.winners.map(w => `${w.name}(${w.role})`).join(', ')}]`);
    } catch (err) {
      console.error(`✗ seed ${seed}:`, err);
      process.exitCode = 1;
      return;
    }
  }

  console.log(`\n${GAMES} games completed, avg ${(totalRounds / GAMES).toFixed(1)} rounds.`);
  console.log(`Starfall reached in ${starfalls}/${GAMES}; Hollow won ${hollowWins}/${GAMES}; ` +
    `avg table corruption ${(totalCorruption / GAMES).toFixed(1)}.`);
  console.log('\nEndings:');
  for (const [h, n] of [...endings].sort((a, b) => b[1] - a[1])) console.log(`  ${n}× ${h}`);
  console.log('\nWinning roles:');
  for (const [r, n] of [...roleWins].sort((a, b) => b[1] - a[1])) console.log(`  ${n}× ${r}`);
})();
