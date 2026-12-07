// Beats made in the browser. Every sound is synthesised (no samples), so each
// track is original and free to post anywhere. A style sets the tempo, the
// drum and bass patterns and the kind of chords; a random seed picks the key,
// the chord progression and the melody, so every tap gives a new version.
// Patterns are 16 steps per bar (sixteenth notes).
//
// Speed: each distinct drum hit and note is synthesised once, side by side in
// one short render, and the track is then put together by adding those
// samples at their times in plain JavaScript. Scheduling every hit as Web
// Audio nodes instead took longer than the music itself.

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];

export const STYLES = {
  afrobeats: {
    label: 'Afrobeats', bpm: [100, 108], mode: 'minor', progs: [[0, 5, 2, 6], [0, 3, 5, 4], [0, 6, 5, 6]],
    kick: [0, 6, 12], clap: [4, 12], rim: [3, 7, 10, 14], shaker: 0.5, hat: [2, 6, 10, 14],
    bass: { kind: 'saw', notes: [[0, 'r'], [6, 'r'], [10, 'f'], [12, 'o']] },
    chords: { kind: 'stab', steps: [2, 6, 10, 14] }, lead: { kind: 'pluck', density: 0.55 },
  },
  amapiano: {
    label: 'Amapiano', bpm: [110, 114], mode: 'minor', progs: [[0, 3, 5, 4], [0, 5, 3, 4], [0, 6, 5, 4]], sevenths: true,
    kick: [0, 4, 8, 12], kickVol: 0.6, clap: [4, 12], shaker: 0.7, hat: [2, 6, 10, 14],
    log: [[3, 'r'], [6, 'o'], [10, 'f'], [11, 'r'], [14, 'r']],
    chords: { kind: 'rhodes', steps: [0, 7] }, lead: { kind: 'bell', density: 0.25 },
  },
  lofi: {
    label: 'Lo-fi', bpm: [76, 86], mode: 'major', progs: [[1, 4, 0, 5], [3, 2, 1, 0], [5, 1, 4, 0]], sevenths: true, swing: 0.62,
    kick: [0, 7, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14], hatVol: 0.5,
    bass: { kind: 'sub', notes: [[0, 'r'], [7, 'r'], [10, 'f']] },
    chords: { kind: 'rhodes', steps: [0] }, lead: { kind: 'bell', density: 0.2 }, lowpass: 3200, crackle: true,
  },
  trap: {
    label: 'Trap', bpm: [136, 144], mode: 'minor', progs: [[0, 5, 0, 6], [0, 3, 5, 4], [0, 0, 5, 4]], beatEvery: 8,
    kick: [0, 7, 10], clap: [8], hat: [0, 2, 4, 6, 8, 10, 12, 14], rolls: true,
    bass: { kind: '808', notes: [[0, 'r'], [7, 'r'], [10, 'f']] },
    chords: { kind: 'pad', steps: [0] }, lead: { kind: 'bell', density: 0.35 },
  },
  praise: {
    label: 'Praise', bpm: [118, 126], mode: 'major', progs: [[0, 3, 4, 0], [0, 5, 3, 4], [0, 3, 0, 4]],
    kick: [0, 8, 10], clap: [4, 12], tamb: [2, 6, 10, 14], shaker: 0.4,
    bass: { kind: 'saw', notes: [[0, 'r'], [4, 'f'], [8, 'o'], [12, 'f']] },
    chords: { kind: 'organ', steps: [2, 6, 10, 14] }, lead: { kind: 'pluck', density: 0.5 },
  },
  celebration: {
    label: 'Celebration', bpm: [118, 124], mode: 'major', progs: [[0, 4, 5, 3], [0, 3, 4, 3], [5, 3, 0, 4]],
    kick: [0, 4, 8, 12], clap: [4, 12], open: [2, 6, 10, 14], shaker: 0.4,
    bass: { kind: 'saw', notes: [[0, 'r'], [2, 'o'], [4, 'r'], [6, 'o'], [8, 'r'], [10, 'o'], [12, 'r'], [14, 'o']] },
    chords: { kind: 'stab', steps: [0, 3, 6, 10] }, lead: { kind: 'pluck', density: 0.7, fast: true },
  },
  chill: {
    label: 'Chill', bpm: [90, 98], mode: 'major', progs: [[0, 5, 3, 4], [3, 0, 4, 5], [0, 2, 3, 4]], sevenths: true,
    kick: [0, 10], kickVol: 0.7, rim: [4, 12], shaker: 0.3,
    bass: { kind: 'sub', notes: [[0, 'r'], [10, 'f']] },
    chords: { kind: 'pad', steps: [0] }, lead: { kind: 'bell', density: 0.3 },
  },
};

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

/**
 * Make `seconds` of music in `style`, ending with a short fade. Returns the
 * sound and its beat times, which are exact, so effects and slideshows land
 * on the beat. `opts.bpm` fixes the tempo (templates use it).
 * @returns {Promise<{buffer: AudioBuffer, bpm: number, beats: number[]}>}
 */
export async function makeBeat(style, seconds, seed = Date.now(), opts = {}) {
  const S = STYLES[style];
  const rand = rng(seed);
  const pick = (a) => a[Math.floor(rand() * a.length)];
  const every = S.beatEvery ?? 4;
  const drawn = Math.round(S.bpm[0] + rand() * (S.bpm[1] - S.bpm[0]));
  const bpm = opts.bpm ? (opts.bpm * every) / 4 : drawn; // opts.bpm counts the beats the effects follow
  const step = 60 / bpm / 4;
  const bar = step * 16;
  const bars = Math.ceil(seconds / bar);
  const sr = 44100;

  const scale = S.mode === 'major' ? MAJOR : MINOR;
  const root = 45 + Math.floor(rand() * 8); // A2 to E3
  const prog = pick(S.progs);
  const deg = (d) => scale[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7);
  const chordOf = (d) => [0, 2, 4, ...(S.sevenths ? [6] : [])].map((k) => root + 12 + deg(d + k));

  // ---- 1. the arrangement, as a list of hits of distinct sounds
  const sounds = new Map(); // key -> { len, play(instruments, t) }
  const hits = [];
  const hit = (key, len, play, t, gain, pan = 0) => {
    if (!sounds.has(key)) sounds.set(key, { len, play });
    hits.push({ key, t, gain, pan });
  };
  // levels and stereo places, like the channels of a mixing desk
  const DR = 0.9, BA = 0.75, KE = 0.42, LE = 0.3, HA = 0.35, PE = 0.4;

  const penta = S.mode === 'major' ? [0, 2, 4, 7, 9] : [0, 3, 5, 7, 10];
  const grid = S.lead.fast ? 1 : 2; // sixteenths or eighths
  const slots = 32 / grid;
  const phrase = () => {
    let i = 2 + Math.floor(rand() * 3);
    return Array.from({ length: slots }, (_, k) => {
      if (rand() > S.lead.density && k % (8 / grid) !== 0) return null;
      i = Math.max(0, Math.min(6, i + pick([-2, -1, -1, 0, 1, 1, 2])));
      return root + 24 + penta[i % 5] + 12 * Math.floor(i / 5);
    });
  };
  const phraseA = phrase(), phraseB = phrase();

  // A short video gets the drums straight away; a long one gets an intro and a breakdown.
  const intro = bars >= 8 ? 1 : 0;
  const breakAt = bars >= 16 ? Math.floor(bars / 2) : -1;
  const swing = ((S.swing ?? 0.5) - 0.5) * 2 * step;
  const at = (b, s) => b * bar + s * step + (s % 2 === 1 ? swing : 0);
  const has = (arr, s) => arr?.includes(s);
  const NOTE = { r: 0, f: 7, o: 12 };

  for (let b = 0; b < bars; b++) {
    const full = b >= intro && b !== breakAt && b !== breakAt + 1;
    const d = prog[b % prog.length];
    const bassRoot = root - 12 + deg(d);
    const cSteps = S.chords.steps;
    cSteps.forEach((s, i) => {
      const n = (i + 1 < cSteps.length ? cSteps[i + 1] : 16) - s;
      const dur = n * step;
      hit(`chord:${d}:${n}`, dur + 0.6, (I, t) => I.chord(t, chordOf(d), dur, S.chords.kind), at(b, s), KE);
    });
    for (let s = 0; s < 16; s++) {
      const t = at(b, s);
      if (t >= seconds - 0.05) break;
      if (full) {
        if (has(S.kick, s)) hit('kick', 0.5, (I, t) => I.kick(t), t, DR * (S.kickVol ?? 1));
        if (has(S.snare, s)) hit('snare', 0.3, (I, t) => I.snare(t), t, DR * 0.7);
        if (has(S.clap, s)) hit('clap', 0.35, (I, t) => I.clap(t), t, DR * 0.7);
        if (has(S.rim, s)) hit('rim', 0.25, (I, t) => I.rim(t), t, PE * (s % 4 === 3 ? 0.5 : 0.35), -0.25);
        if (has(S.tamb, s)) hit('tamb', 0.2, (I, t) => I.tamb(t), t, PE * 0.4, -0.25);
        if (has(S.open, s)) hit('open', 0.4, (I, t) => I.hat(t, true, 0), t, HA * 0.35, 0.25);
        const bi = S.bass?.notes.findIndex(([st]) => st === s) ?? -1;
        if (bi >= 0) {
          const n = (bi + 1 < S.bass.notes.length ? S.bass.notes[bi + 1][0] : 16) - s;
          const m = bassRoot + NOTE[S.bass.notes[bi][1]];
          const dur = n * step * 0.9;
          hit(`bass:${m}:${n}`, dur + 0.7, (I, t) => I.bass(t, m, dur, S.bass.kind), t, BA);
        }
        const ln = S.log?.find(([st]) => st === s);
        if (ln) {
          const m = bassRoot + NOTE[ln[1]];
          hit(`log:${m}`, 0.7, (I, t) => I.logDrum(t, m), t, BA * 0.8);
        }
        if (s % grid === 0) {
          const ph = Math.floor(b / 2) % 4 === 3 ? phraseB : phraseA;
          const m = ph[((b % 2) * 16 + s) / grid];
          if (m) hit(`lead:${m}`, 1.3, (I, t) => I.lead(t, m, S.lead.kind), t, LE, 0.15);
        }
      }
      if (has(S.hat, s)) {
        const v = Math.floor(rand() * 3);
        hit(`hat${v}`, 0.15, (I, t) => I.hat(t, false, v), t, HA * (S.hatVol ?? 0.6) * (s % 4 === 0 ? 1 : 0.7), 0.25);
      }
      if (S.rolls && full && b % 2 === 1 && s >= 12 && s % 2 === 0) {
        for (const k of [1, 2]) hit('hat0', 0.15, (I, t) => I.hat(t, false, 0), t + (k * step) / 3, HA * 0.35, 0.25);
      }
      if (S.shaker) {
        const v = Math.floor(rand() * 3);
        hit(`shk${v}`, 0.15, (I, t) => I.shake(t, v), t, PE * S.shaker * (s % 2 === 1 ? 0.4 : 0.22) * (0.8 + 0.4 * rand()), -0.25);
      }
    }
  }

  // ---- 2. synthesise each distinct sound once, side by side
  const GAP = 0.05;
  let total = 0;
  const placed = [...sounds].map(([key, { len, play }]) => { const p = { key, len, play, at: total }; total += len + GAP; return p; });
  const sheetCtx = new OfflineAudioContext(1, Math.ceil(total * sr) + sr, sr);
  const I = instruments(sheetCtx, rand);
  for (const p of placed) p.play(I, p.at);
  const sheet = (await sheetCtx.startRendering()).getChannelData(0);
  const sample = new Map(placed.map((p) => [p.key, sheet.subarray(Math.round(p.at * sr), Math.round((p.at + p.len) * sr))]));

  // ---- 3. put the track together
  const N = Math.ceil(seconds * sr);
  const L = new Float32Array(N), R = new Float32Array(N);
  for (const h of hits) {
    const a = sample.get(h.key);
    const i0 = Math.round(h.t * sr);
    const gl = h.gain * Math.SQRT2 * Math.cos(((h.pan + 1) * Math.PI) / 4);
    const gr = h.gain * Math.SQRT2 * Math.sin(((h.pan + 1) * Math.PI) / 4);
    const n = Math.min(a.length, N - i0);
    for (let k = 0; k < n; k++) { L[i0 + k] += a[k] * gl; R[i0 + k] += a[k] * gr; }
  }
  if (S.crackle) {
    for (let i = 0; i < N; i++) {
      const c = (rand() < 0.0006 ? (rand() * 2 - 1) * 0.4 : 0) + (rand() * 2 - 1) * 0.003;
      L[i] += c; R[i] += c;
    }
  }

  // ---- 4. master: tone and a gentle compressor, then a fade at the end
  const mixCtx = new OfflineAudioContext(2, N, sr);
  const mix = mixCtx.createBuffer(2, N, sr);
  mix.copyToChannel(L, 0);
  mix.copyToChannel(R, 1);
  const src = mixCtx.createBufferSource();
  src.buffer = mix;
  const comp = mixCtx.createDynamicsCompressor();
  comp.threshold.value = -16; comp.ratio.value = 3.5; comp.attack.value = 0.005; comp.release.value = 0.2;
  if (S.lowpass) {
    const lp = mixCtx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = S.lowpass; lp.Q.value = 0.3;
    src.connect(lp).connect(comp);
  } else src.connect(comp);
  comp.connect(mixCtx.destination);
  src.start(0);
  const buffer = await mixCtx.startRendering();

  const fade = Math.min(1.5, seconds * 0.08) * sr;
  let peak = 0;
  for (let ch = 0; ch < 2; ch++) for (const x of buffer.getChannelData(ch)) peak = Math.max(peak, Math.abs(x));
  const k = peak > 0 ? 0.89 / peak : 1;
  for (let ch = 0; ch < 2; ch++) {
    const d = buffer.getChannelData(ch);
    for (let i = 0; i < N; i++) d[i] *= k * Math.min(1, (N - i) / fade);
  }

  const beats = [];
  for (let t = 0; t < seconds - 0.01; t += every * step) beats.push(t);
  return { buffer, bpm: Math.round((bpm * 4) / every), beats };
}

/** The instruments, each scheduling a few nodes at time t on `ac`. */
function instruments(ac, rand) {
  const sr = ac.sampleRate;
  const out = ac.destination;
  const noise = ac.createBuffer(1, sr, sr);
  const nd = noise.getChannelData(0);
  for (let i = 0; i < sr; i++) nd[i] = rand() * 2 - 1;
  const drive = ac.createWaveShaper();
  const curve = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) curve[i] = Math.tanh((i / 511.5 - 1) * 2.5);
  drive.curve = curve;
  drive.connect(out);

  const envGain = (t, peak, attack, decay, dest) => {
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    g.connect(dest);
    return g;
  };
  const osc = (type, f, t, end, dest) => {
    const o = ac.createOscillator();
    o.type = type; o.frequency.setValueAtTime(f, t);
    o.connect(dest); o.start(t); o.stop(end);
    return o;
  };
  const noiseHit = (t, dur, dest, filter, freq, q = 0.8, offset = 0) => {
    const s = ac.createBufferSource();
    s.buffer = noise;
    const f = ac.createBiquadFilter();
    f.type = filter; f.frequency.value = freq; f.Q.value = q;
    s.connect(f).connect(dest);
    s.start(t, offset, dur + 0.05);
  };

  return {
    kick(t) {
      const g = envGain(t, 1, 0.002, 0.38, out);
      const o = osc('sine', 150, t, t + 0.45, g);
      o.frequency.exponentialRampToValueAtTime(46, t + 0.11);
      osc('triangle', 1200, t, t + 0.03, envGain(t, 0.3, 0.001, 0.02, out));
    },
    snare(t) {
      noiseHit(t, 0.2, envGain(t, 1, 0.001, 0.18, out), 'bandpass', 1900);
      osc('triangle', 190, t, t + 0.12, envGain(t, 0.5, 0.001, 0.09, out));
    },
    clap(t) {
      const g = ac.createGain();
      g.gain.setValueAtTime(0.0001, t);
      for (const k of [0, 0.011, 0.022]) { g.gain.setValueAtTime(1, t + k); g.gain.exponentialRampToValueAtTime(0.15, t + k + 0.009); }
      g.gain.setValueAtTime(0.8, t + 0.031);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      g.connect(out);
      noiseHit(t, 0.25, g, 'bandpass', 1250, 1.2, 0.5);
    },
    hat(t, open, v) { noiseHit(t, open ? 0.3 : 0.06, envGain(t, 1, 0.001, open ? 0.26 : 0.045, out), 'highpass', 7500, 0.8, 0.1 + v * 0.27); },
    shake(t, v) { noiseHit(t, 0.08, envGain(t, 1, 0.012, 0.05, out), 'bandpass', 6200, 1.1, 0.2 + v * 0.23); },
    tamb(t) { noiseHit(t, 0.12, envGain(t, 1, 0.002, 0.1, out), 'bandpass', 9000, 2, 0.7); },
    rim(t) {
      const o = osc('sine', 330, t, t + 0.2, envGain(t, 1, 0.001, 0.16, out));
      o.frequency.exponentialRampToValueAtTime(255, t + 0.12);
    },
    logDrum(t, m) {
      const g = envGain(t, 1, 0.004, 0.55, drive);
      const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; lp.connect(g);
      for (const type of ['sine', 'triangle']) {
        const o = osc(type, hz(m) * 2, t, t + 0.6, lp);
        o.frequency.exponentialRampToValueAtTime(hz(m), t + 0.07);
      }
    },
    bass(t, m, dur, kind) {
      if (kind === '808') {
        const o = osc('sine', hz(m) * 1.06, t, t + dur + 0.6, envGain(t, 0.8, 0.004, dur + 0.5, drive));
        o.frequency.exponentialRampToValueAtTime(hz(m), t + 0.06);
        return;
      }
      if (kind === 'sub') {
        osc('sine', hz(m), t, t + dur + 0.1, envGain(t, 0.8, 0.01, dur, out));
        osc('triangle', hz(m), t, t + dur + 0.1, envGain(t, 0.2, 0.01, dur, out));
        return;
      }
      const g = envGain(t, 0.56, 0.005, dur, out);
      const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 4;
      lp.frequency.setValueAtTime(900, t); lp.frequency.exponentialRampToValueAtTime(220, t + dur);
      lp.connect(g);
      osc('sawtooth', hz(m), t, t + dur + 0.05, lp);
      osc('sine', hz(m), t, t + dur + 0.05, envGain(t, 0.48, 0.005, dur, out));
    },
    chord(t, notes, dur, kind) {
      const v = 1 / notes.length;
      for (const m of notes) {
        const f = hz(m);
        if (kind === 'pad') {
          const g = ac.createGain();
          g.gain.setValueAtTime(0.0001, t);
          g.gain.linearRampToValueAtTime(v * 0.8, t + Math.min(0.35, dur / 3));
          g.gain.setValueAtTime(v * 0.8, t + Math.max(dur - 0.1, dur / 2));
          g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.4);
          const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1300;
          lp.connect(g).connect(out);
          for (const cents of [-8, 8]) { const o = osc('sawtooth', f, t, t + dur + 0.5, lp); o.detune.value = cents; }
        } else if (kind === 'rhodes') {
          osc('sine', f, t, t + dur * 1.2, envGain(t, v * 1.3, 0.006, dur * 1.1, out));
          osc('sine', f * 2, t, t + 0.4, envGain(t, v * 0.35, 0.002, 0.3, out));
        } else if (kind === 'organ') {
          const g = envGain(t, v * 0.9, 0.004, dur, out);
          [1, 2, 3, 4].forEach((h, i) => osc('sine', f * h, t, t + dur + 0.05, envGain(t, [1, 0.5, 0.3, 0.15][i], 0.001, dur, g)));
        } else {
          const g = envGain(t, v * 0.9, 0.003, Math.min(0.28, dur), out);
          const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2400; lp.connect(g);
          for (const cents of [-10, 10]) { const o = osc('sawtooth', f, t, t + 0.35, lp); o.detune.value = cents; }
        }
      }
    },
    lead(t, m, kind) {
      if (kind === 'bell') {
        osc('sine', hz(m), t, t + 1.2, envGain(t, 0.7, 0.002, 1.1, out));
        osc('sine', hz(m) * 2.76, t, t + 0.3, envGain(t, 0.15, 0.001, 0.25, out));
        return;
      }
      const g = envGain(t, 0.6, 0.002, 0.3, out);
      const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 2;
      lp.frequency.setValueAtTime(3200, t); lp.frequency.exponentialRampToValueAtTime(500, t + 0.25);
      lp.connect(g);
      osc('square', hz(m), t, t + 0.35, lp);
    },
  };
}
