'use strict';
/* GRAVEWELL — procedural sound. WebAudio synthesis only: no audio files, no network.
 *
 * Every public function is safe to call at any time. Before the first user gesture there is no
 * AudioContext, so calls do nothing. After a gesture the context resumes and sounds play.
 * One master gain controls everything; the ambience beds are mixed low under it.
 */

const Sound = (() => {
  const KEY = 'gravewell-sound-v1';
  const MASTER = 0.5;            // master gain when sound is on
  const MAX_VOICES = 12;         // no new sfx starts while this many voices are alive
  const HARD_VOICES = 14;        // per-node ceiling, so one busy sfx cannot flood the mix
  const MIN_REPEAT = 0.025;      // seconds before the same sfx may play again

  let enabled = true;
  try { if (typeof localStorage !== 'undefined' && localStorage.getItem(KEY) === '0') enabled = false; } catch (e) { /* storage blocked */ }

  let ctx = null;
  let master = null;
  let noiseBuf = null;
  let voices = 0;
  let lastSfx = {};
  let bed = null;                // { name, gain, nodes[], stops[] }
  let currentMode = 'end';       // last requested ambience mode
  let inited = false;

  /* ---------------------------------------------------------------- */
  /* Context and unlock                                                 */
  /* ---------------------------------------------------------------- */
  function makeNoise() {
    const len = Math.floor(ctx.sampleRate * 1.0);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  function initCtx() {
    try {
      if (typeof window === 'undefined') return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = enabled ? MASTER : 0.0001;
      master.connect(ctx.destination);
      noiseBuf = makeNoise();
      ctx.onstatechange = () => {
        try {
          if (ctx && ctx.state === 'running' && enabled) { restoreMaster(); maybeStartBed(); }
        } catch (e) { /* ignore */ }
      };
    } catch (e) { ctx = null; master = null; noiseBuf = null; }
  }

  function ensureRunning() {
    try {
      if (!ctx) initCtx();
      if (!ctx) return false;
      if (ctx.state !== 'running' && ctx.resume) {
        const p = ctx.resume();
        if (p && p.catch) p.catch(() => {});
      }
      return ctx.state === 'running';
    } catch (e) { return false; }
  }

  function restoreMaster() {
    if (!ctx || !master) return;
    try {
      const t = ctx.currentTime;
      const p = master.gain;
      p.cancelScheduledValues(t);
      p.setValueAtTime(Math.max(0.0001, p.value), t);
      p.linearRampToValueAtTime(enabled ? MASTER : 0.0001, t + 0.08);
    } catch (e) { /* ignore */ }
  }

  /* First gesture creates and resumes the context. */
  function unlock() {
    if (!enabled) return;
    try {
      if (ensureRunning()) { restoreMaster(); maybeStartBed(); }
    } catch (e) { /* ignore */ }
  }

  /* Delegated UI tick: plain click feedback for the game's buttons. Never blocks the click. */
  function uiClick(ev) {
    try {
      if (!enabled || !ctx || ctx.state !== 'running') return;
      let el = ev && ev.target;
      if (el && el.nodeType === 3) el = el.parentElement;
      if (el && el.closest && el.closest('.btn, .act, .modal-choice, .class-card, .ord-btn, .pchip')) sfx('ui');
    } catch (e) { /* ignore */ }
  }

  function init() {
    if (inited) return;
    inited = true;
    try {
      if (typeof window !== 'undefined' && window.addEventListener) {
        window.addEventListener('keydown', unlock, true);
        window.addEventListener('pointerdown', unlock, true);
      }
      if (typeof document !== 'undefined' && document.addEventListener) {
        document.addEventListener('click', uiClick, true);
      }
    } catch (e) { /* ignore */ }
  }

  /* ---------------------------------------------------------------- */
  /* Small synthesis helpers                                            */
  /* ---------------------------------------------------------------- */
  /* One oscillator note: type, frequency glide f0 -> f1, start t0, length dur, peak gain, attack. */
  function tn(type, f0, f1, t0, dur, peak, atk) {
    if (!ctx || !master || voices >= HARD_VOICES) return;
    try {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(Math.max(1, f0), t0);
      if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t0 + dur);
      const a = Math.min(atk === undefined ? 0.008 : atk, dur * 0.5);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(Math.max(0.0002, peak), t0 + Math.max(0.001, a));
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(master);
      o.start(t0); o.stop(t0 + dur + 0.04);
      voices++;
      o.onended = () => { voices = Math.max(0, voices - 1); try { o.disconnect(); g.disconnect(); } catch (e) { /* ignore */ } };
    } catch (e) { /* ignore */ }
  }

  /* One filtered noise burst: filter type, frequency glide f0 -> f1, quality q. */
  function ns(t0, dur, peak, ftype, f0, f1, q) {
    if (!ctx || !master || !noiseBuf || voices >= HARD_VOICES) return;
    try {
      const s = ctx.createBufferSource();
      s.buffer = noiseBuf; s.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = ftype || 'bandpass';
      f.frequency.setValueAtTime(Math.max(20, f0 || 800), t0);
      if (f1) f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
      f.Q.value = q === undefined ? 0.8 : q;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(Math.max(0.0002, peak), t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      s.connect(f); f.connect(g); g.connect(master);
      s.start(t0); s.stop(t0 + dur + 0.04);
      voices++;
      s.onended = () => { voices = Math.max(0, voices - 1); try { s.disconnect(); f.disconnect(); g.disconnect(); } catch (e) { /* ignore */ } };
    } catch (e) { /* ignore */ }
  }

  /* ---------------------------------------------------------------- */
  /* One-shot sound effects                                             */
  /* ---------------------------------------------------------------- */
  const SFX = {
    ui(t) { tn('triangle', 520, 392, t, 0.07, 0.10, 0.004); ns(t, 0.03, 0.035, 'highpass', 2400, 0, 0.7); },
    attack(t) { ns(t, 0.15, 0.16, 'bandpass', 650, 2200, 1.1); },
    hit(t) { tn('sine', 120, 55, t, 0.17, 0.42, 0.004); ns(t, 0.06, 0.16, 'lowpass', 650, 250, 0.7); },
    crit(t) {
      tn('sine', 150, 44, t, 0.27, 0.5, 0.003);
      ns(t, 0.08, 0.22, 'lowpass', 1300, 300, 0.7);
      tn('square', 1320, 990, t + 0.004, 0.06, 0.05, 0.002);
      tn('triangle', 1760, 1320, t + 0.02, 0.09, 0.06, 0.002);
    },
    hurt(t) { tn('triangle', 98, 60, t, 0.2, 0.34, 0.006); ns(t, 0.07, 0.12, 'lowpass', 480, 200, 0.7); },
    heal(t) { tn('sine', 523.25, 523.25, t, 0.18, 0.14, 0.02); tn('sine', 783.99, 783.99, t + 0.1, 0.28, 0.15, 0.02); },
    coin(t) { tn('sine', 1760, 1760, t, 0.16, 0.16, 0.002); tn('sine', 2420, 2420, t, 0.11, 0.10, 0.002); tn('triangle', 3520, 3520, t, 0.06, 0.045, 0.001); },
    coin_win(t) {
      tn('sine', 880, 880, t, 0.14, 0.15, 0.008);
      tn('sine', 1318.5, 1318.5, t + 0.08, 0.3, 0.17, 0.008);
      tn('triangle', 1760, 1760, t + 0.08, 0.22, 0.06, 0.008);
    },
    coin_lose(t) {
      tn('triangle', 392, 392, t, 0.16, 0.16, 0.008);
      tn('triangle', 370, 370, t + 0.015, 0.16, 0.12, 0.008);
      tn('triangle', 311, 311, t + 0.13, 0.26, 0.15, 0.008);
      tn('triangle', 294, 294, t + 0.145, 0.26, 0.10, 0.008);
    },
    loot(t) { tn('triangle', 660, 660, t, 0.11, 0.15, 0.004); tn('triangle', 990, 990, t + 0.05, 0.2, 0.11, 0.004); ns(t, 0.03, 0.04, 'highpass', 3000, 0, 0.7); },
    rare(t) {
      [880, 1108.7, 1318.5, 1760].forEach((f, i) => tn('sine', f, f, t + i * 0.06, 0.26, 0.12, 0.006));
      tn('triangle', 2637, 2637, t + 0.22, 0.24, 0.05, 0.006);
    },
    ally_down(t) { tn('triangle', 220, 70, t, 0.6, 0.3, 0.012); tn('sine', 165, 55, t + 0.02, 0.66, 0.22, 0.012); },
    stun(t) { tn('sine', 880, 760, t, 0.3, 0.14, 0.004); tn('sine', 660, 560, t + 0.02, 0.36, 0.12, 0.004); tn('triangle', 1320, 1180, t + 0.03, 0.26, 0.05, 0.004); },
    guard(t) { tn('square', 1400, 1100, t, 0.05, 0.05, 0.002); tn('triangle', 900, 850, t, 0.13, 0.13, 0.002); ns(t, 0.045, 0.09, 'bandpass', 2800, 1800, 2); },
    charge(t) { tn('triangle', 55, 140, t, 0.34, 0.3, 0.05); ns(t, 0.32, 0.1, 'lowpass', 180, 480, 0.8); },
    enrage(t) { tn('sawtooth', 72, 50, t, 0.42, 0.16, 0.02); tn('square', 49, 38, t, 0.42, 0.07, 0.02); ns(t, 0.4, 0.14, 'lowpass', 260, 900, 2.5); },
    marriage(t) {
      [110, 164.8, 220, 261.6].forEach((f, i) => tn('sine', f, f * (i % 2 ? 0.985 : 1.015), t, 1.15, 0.11, 0.16));
      tn('sine', 440, 415, t + 0.1, 0.9, 0.035, 0.2);
    },
    sendit(t) { ns(t, 0.16, 0.16, 'bandpass', 500, 2400, 1.4); tn('sawtooth', 300, 880, t + 0.05, 0.22, 0.09, 0.012); },
    fever(t) { tn('sine', 72, 66, t, 0.13, 0.3, 0.006); tn('sine', 68, 60, t + 0.17, 0.15, 0.25, 0.006); ns(t, 0.2, 0.05, 'lowpass', 220, 120, 0.7); },
    cure(t) { tn('sine', 784, 784, t, 0.14, 0.11, 0.012); tn('sine', 1046.5, 1046.5, t + 0.1, 0.32, 0.12, 0.02); },
    win(t) {
      [220, 261.6, 329.6, 440].forEach((f, i) => {
        const last = i === 3, d = last ? 0.9 : 0.3, t0 = t + i * 0.12;
        tn('triangle', f, f, t0, d, 0.16, 0.01);
        tn('sine', f, f, t0, d, 0.1, 0.01);
      });
    },
    defeat(t) { tn('sawtooth', 110, 41, t, 1.1, 0.15, 0.03); tn('sine', 55, 30, t, 1.2, 0.24, 0.03); ns(t, 1.0, 0.08, 'lowpass', 300, 80, 0.7); },
  };

  function sfx(name) {
    try {
      if (!enabled) return;
      if (!ctx || ctx.state !== 'running' || !master) return;
      const fn = SFX[name];
      if (!fn) return;
      if (voices >= MAX_VOICES) return;
      const t = ctx.currentTime;
      if (lastSfx[name] !== undefined && t - lastSfx[name] < MIN_REPEAT) return;
      lastSfx[name] = t;
      fn(t + 0.005);
    } catch (e) { /* ignore */ }
  }

  /* ---------------------------------------------------------------- */
  /* Ambience beds                                                      */
  /* ---------------------------------------------------------------- */
  function addStop(b, n) { b.stops.push(n); }
  function startStops(b, t) { for (const n of b.stops) { try { n.start(t); } catch (e) { /* ignore */ } } }

  function mkLfo(freq, type, depth, target, t, b) {
    const lfo = ctx.createOscillator();
    lfo.type = type || 'sine';
    lfo.frequency.value = freq;
    const lg = ctx.createGain();
    lg.gain.value = depth;
    lfo.connect(lg); lg.connect(target);
    b.nodes.push(lg);
    addStop(b, lfo);
    return lfo;
  }

  function stopBed(fade) {
    const b = bed;
    if (!b) return;
    bed = null;
    const f = fade === undefined ? 0.6 : fade;
    try {
      if (ctx) {
        const t = ctx.currentTime;
        const p = b.gain.gain;
        p.cancelScheduledValues(t);
        p.setValueAtTime(Math.max(0.0001, p.value), t);
        p.linearRampToValueAtTime(0.0001, t + f);
        for (const n of b.stops) { try { n.stop(t + f + 0.06); } catch (e) { /* ignore */ } }
      }
    } catch (e) { /* ignore */ }
    setTimeout(() => {
      for (const n of b.nodes) { try { n.disconnect(); } catch (e) { /* ignore */ } }
      for (const n of b.stops) { try { n.disconnect(); } catch (e) { /* ignore */ } }
    }, (f + 0.3) * 1000);
  }

  const BED_BASE = { title: 0.022, map: 0.03, combat: 0.02, boss: 0.024 };
  const BEDS = {
    /* Low slow drone with a soft breathing swell. */
    title(b, t) {
      const o1 = ctx.createOscillator(); o1.type = 'sine'; o1.frequency.value = 55;
      const g1 = ctx.createGain(); g1.gain.value = 1.0; o1.connect(g1); g1.connect(b.gain); b.nodes.push(g1); addStop(b, o1);
      const o2 = ctx.createOscillator(); o2.type = 'triangle'; o2.frequency.value = 82.5;
      const g2 = ctx.createGain(); g2.gain.value = 0.28; o2.connect(g2); g2.connect(b.gain); b.nodes.push(g2); addStop(b, o2);
      mkLfo(0.3, 'sine', 0.012, b.gain.gain, t, b);
      startStops(b, t);
    },
    /* Very quiet wind through the shafts. */
    map(b, t) {
      const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 420; f.Q.value = 0.6;
      const g = ctx.createGain(); g.gain.value = 0.55;
      s.connect(f); f.connect(g); g.connect(b.gain); b.nodes.push(g); addStop(b, s);
      mkLfo(0.06, 'sine', 0.01, b.gain.gain, t, b);
      startStops(b, t);
    },
    /* Low pulse, about 90 beats a minute. */
    combat(b, t) {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 48;
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 140; f.Q.value = 0.8;
      o.connect(f); f.connect(b.gain); addStop(b, o);
      mkLfo(1.5, 'square', 0.022, b.gain.gain, t, b);
      startStops(b, t);
    },
    /* Deeper and heavier: the floor of the well. */
    boss(b, t) {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 36;
      const g = ctx.createGain(); g.gain.value = 0.6; o.connect(g);
      const o2 = ctx.createOscillator(); o2.type = 'sine'; o2.frequency.value = 54;
      const g2 = ctx.createGain(); g2.gain.value = 0.4; o2.connect(g2);
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 120; f.Q.value = 0.8;
      g.connect(f); g2.connect(f); f.connect(b.gain);
      b.nodes.push(g, g2); addStop(b, o); addStop(b, o2);
      mkLfo(1.0, 'square', 0.026, b.gain.gain, t, b);
      startStops(b, t);
    },
  };

  function startBed(name) {
    stopBed(0.5);
    if (!ctx || ctx.state !== 'running' || !enabled) return;
    const key = name || 'end';
    const make = BEDS[key];
    if (!make) return;                     // 'end' or any unknown name: silence
    try {
      const t = ctx.currentTime;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(BED_BASE[key] || 0.02, t + 0.6);
      g.connect(master);
      const b = { name: key, gain: g, nodes: [g], stops: [] };
      make(b, t);
      bed = b;
    } catch (e) { bed = null; }
  }

  function maybeStartBed() {
    if (!enabled || !ctx || ctx.state !== 'running') return;
    if (bed && bed.name === currentMode) return;
    startBed(currentMode);
  }

  function mode(name) {
    currentMode = name || 'end';
    try {
      if (!enabled || !ctx || ctx.state !== 'running') return;
      if (bed && bed.name === currentMode) return;
      startBed(currentMode);
    } catch (e) { /* ignore */ }
  }

  /* ---------------------------------------------------------------- */
  /* On/off                                                             */
  /* ---------------------------------------------------------------- */
  function setEnabled(v) {
    enabled = !!v;
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, enabled ? '1' : '0'); } catch (e) { /* ignore */ }
    try {
      if (!enabled) {
        stopBed(0.12);
        if (ctx && master) {
          const t = ctx.currentTime, p = master.gain;
          p.cancelScheduledValues(t);
          p.setValueAtTime(Math.max(0.0001, p.value), t);
          p.linearRampToValueAtTime(0.0001, t + 0.08);
        }
      } else if (ensureRunning()) {
        restoreMaster();
        maybeStartBed();
      }
    } catch (e) { /* ignore */ }
    return enabled;
  }

  function toggle() { return setEnabled(!enabled); }
  function isOn() { return enabled; }
  function label() { return enabled ? 'Sound: ON' : 'Sound: OFF'; }

  try { if (typeof window !== 'undefined') init(); } catch (e) { /* ignore */ }

  return { init, sfx, mode, toggle, setEnabled, isOn, label };
})();
