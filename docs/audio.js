'use strict';

/* Arcana audio engine v2.
   Four channels with independent volumes — music, voice, sfx, ambient —
   plus a master mute that remembers itself for the session.
   - Sfx.play(pool)          sfx channel; per-pool throttle, no repeats
   - Sfx.voice(category)     intro | turn | combat | corruption | vote | victory
                             (each master file is auto-split on silence)
   - Sfx.heartbeat(on)       critical-Fate loop
   - Sfx.scene('menu'|'game') music runs everywhere, softer in game, faded
   - Sfx.duck(ms)            big moments push the music down briefly
   - Sfx.setVol(ch, v) / Sfx.muteAll(on) / Sfx.state()
   Everything waits for the first user gesture (autoplay policy). */

(function () {
  const BASE = 'assets/audio/';
  const POOLS = {
    knock:      ['knock_01.mp3', 'knock_02.mp3'],
    rustle:     ['rustle_01.mp3', 'rustle_02.mp3', 'rustle_03.mp3'],
    heartdown:  ['heartdown_01.mp3', 'heartdown_02.mp3'],
    corruption: ['corruption_01.mp3', 'corruption_02.mp3'],
    sparkle:    ['sparkle_01.mp3', 'sparkle_02.mp3'],
    windchime:  ['windchime_01.mp3', 'windchime_02.mp3'],
    pen:        ['pen_01.mp3', 'pen_02.mp3'],
  };
  const BASE_VOL = { knock: .5, rustle: .55, heartdown: .7, corruption: .65, sparkle: .5, windchime: .3, pen: .2 };
  const THROTTLE = { knock: 160, rustle: 320, heartdown: 320, corruption: 420, sparkle: 260, windchime: 1200, pen: 220 };
  const VOICE_FILES = {
    intro: 'intro_master.mp3', turn: 'turn_master.mp3', combat: 'combat_master.mp3',
    corruption: 'corruption_master.mp3', vote: 'vote_master.mp3', victory: 'victory_master.mp3',
  };

  let unlocked = false;
  let muted = sessionStorage.getItem('arcanaMuted') === '1';
  let vols = { music: .5, voice: .8, sfx: .8, ambient: .5 };
  try { Object.assign(vols, JSON.parse(sessionStorage.getItem('arcanaVols')) || {}); } catch {}

  let scene = 'menu';           // menu music louder, game music softer
  let duckUntil = 0;
  const lastIdx = {};
  const lastPlay = {};
  const cache = {};

  function el(name) {
    if (!cache[name]) {
      cache[name] = new Audio(BASE + name);
      cache[name].preload = 'auto';
    }
    return cache[name];
  }

  // ── sfx channel ────────────────────────────────────────────────────────
  function play(pool) {
    if (!unlocked || muted) return;
    const files = POOLS[pool];
    if (!files) return;
    const now = Date.now();
    if (now - (lastPlay[pool] || 0) < (THROTTLE[pool] || 200)) return; // no stacking
    lastPlay[pool] = now;
    let i = Math.floor(Math.random() * files.length);
    if (files.length > 1 && i === lastIdx[pool]) i = (i + 1) % files.length;
    lastIdx[pool] = i;
    const a = el(files[i]).cloneNode();
    const ch = pool === 'windchime' ? 'ambient' : 'sfx';
    a.volume = Math.min(1, (BASE_VOL[pool] ?? .5) * vols[ch] * (Date.now() < duckUntil ? .45 : 1));
    a.play().catch(() => {});
  }

  // ── heartbeat loop ─────────────────────────────────────────────────────
  let beat = null;
  function heartbeat(on) {
    if (on && !beat && unlocked && !muted) {
      beat = el('heartbeat.mp3').cloneNode();
      beat.loop = true;
      beat.volume = .4 * vols.sfx;
      beat.play().catch(() => {});
    } else if (!on && beat) {
      beat.pause();
      beat = null;
    }
  }

  // ── music: always on, softer during play, smooth fades ────────────────
  let musicEl = null;
  let fadeTimer = null;
  function musicTarget() {
    if (muted) return 0;
    const base = scene === 'menu' ? .3 : .16;
    return base * vols.music * (Date.now() < duckUntil ? .35 : 1);
  }
  function ensureMusic() {
    if (!musicEl) {
      // the 9MB track streams progressively instead of blocking page load
      musicEl = new Audio(BASE + 'music.mp3');
      musicEl.preload = 'none';
      musicEl.loop = true;
      musicEl.volume = 0;
    }
    if (unlocked && musicEl.paused) musicEl.play().catch(() => {});
  }
  function fadeTick() {
    if (!musicEl) return;
    const target = musicTarget();
    const dv = target - musicEl.volume;
    musicEl.volume = Math.abs(dv) < .012 ? target : musicEl.volume + dv * .14;
  }
  function setScene(s) { scene = s; ensureMusic(); }
  setInterval(fadeTick, 90);

  // ── ambient chimes ─────────────────────────────────────────────────────
  (function chimes() {
    setTimeout(() => {
      if (unlocked && !muted && vols.ambient > 0.02) play('windchime');
      chimes();
    }, 11000 + Math.random() * 17000);
  })();

  // ── voice lines: each master file split on silence into clips ─────────
  let ac = null;
  const voice = { clips: {}, last: {}, loading: {} };

  async function loadVoice(cat) {
    if (voice.clips[cat] || voice.loading[cat]) return;
    voice.loading[cat] = true;
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      const resp = await fetch(BASE + VOICE_FILES[cat]);
      const buf = await ac.decodeAudioData(await resp.arrayBuffer());
      const data = buf.getChannelData(0);
      const sr = buf.sampleRate;
      const win = Math.floor(sr * 0.03);
      const gap = Math.floor(0.4 * sr / win);
      const THRESH = 0.012;

      const loud = [];
      for (let i = 0; i < data.length; i += win) {
        let sum = 0;
        for (let j = i; j < Math.min(i + win, data.length); j++) sum += data[j] * data[j];
        loud.push(Math.sqrt(sum / win) > THRESH);
      }
      const spans = [];
      let start = null, quiet = 0;
      for (let w = 0; w < loud.length; w++) {
        if (loud[w]) { if (start === null) start = w; quiet = 0; }
        else if (start !== null && ++quiet >= gap) { spans.push([start, w - quiet + 1]); start = null; quiet = 0; }
      }
      if (start !== null) spans.push([start, loud.length]);

      voice.clips[cat] = spans
        .filter(([a, b]) => (b - a) * win / sr > 0.35)
        .map(([a, b]) => {
          const s = Math.max(0, a * win - win);
          const e = Math.min(data.length, b * win + win);
          // normalize each clip to a common peak
          let peak = 0;
          for (let k = s; k < e; k++) peak = Math.max(peak, Math.abs(data[k]));
          const gain = peak > 0.01 ? Math.min(2.2, .85 / peak) : 1;
          const out = ac.createBuffer(buf.numberOfChannels, e - s, sr);
          for (let chn = 0; chn < buf.numberOfChannels; chn++) {
            const src = buf.getChannelData(chn).subarray(s, e);
            const dst = out.getChannelData(chn);
            for (let k = 0; k < src.length; k++) dst[k] = src[k] * gain;
          }
          return out;
        });
      console.log(`[sfx] ${cat} voice lines: ${voice.clips[cat].length}`);
    } catch (e) { console.warn('[sfx] voice load failed:', cat, e); }
    voice.loading[cat] = false;
  }

  function speak(cat) {
    if (!unlocked || muted || vols.voice < 0.02) return;
    const clips = voice.clips[cat];
    if (!clips || !clips.length || !ac) { loadVoice(cat); return; }
    let i = Math.floor(Math.random() * clips.length);
    if (clips.length > 1 && i === voice.last[cat]) i = (i + 1) % clips.length;
    voice.last[cat] = i;
    if (ac.state === 'suspended') ac.resume();
    const src = ac.createBufferSource();
    const g = ac.createGain();
    g.gain.value = .9 * vols.voice;
    src.buffer = clips[i];
    src.connect(g);
    g.connect(ac.destination);
    src.start();
    duck(Math.min(6000, clips[i].duration * 1000 + 400)); // voice pushes music down
  }

  function duck(ms) { duckUntil = Math.max(duckUntil, Date.now() + (ms || 2000)); }

  // ── unlock & persistence ───────────────────────────────────────────────
  function unlock() {
    if (unlocked) return;
    unlocked = true;
    if (ac && ac.state === 'suspended') ac.resume();
    ensureMusic();
    for (const cat of Object.keys(VOICE_FILES)) loadVoice(cat);
  }
  document.addEventListener('pointerdown', unlock, { once: true });
  document.addEventListener('keydown', unlock, { once: true });

  function muteAll(on) {
    muted = on;
    sessionStorage.setItem('arcanaMuted', on ? '1' : '0');
    if (on) heartbeat(false);
  }

  function setVol(ch, v) {
    vols[ch] = Math.min(1, Math.max(0, v));
    sessionStorage.setItem('arcanaVols', JSON.stringify(vols));
    if (beat) beat.volume = .4 * vols.sfx;
  }

  window.Sfx = {
    play, heartbeat, voice: speak, duck, setScene, muteAll, setVol,
    // kept for older call sites
    music(on) { muteAll(!on); },
    playIntroLine() { speak('intro'); },
    get ambientOn() { return !muted; },
    state() { return { muted, vols: { ...vols } }; },
  };
})();
