// Beat detection for "On the beat" slideshows. Runs in the browser on the
// decoded sound: nothing is uploaded.
//
// 1. Onset strength: how sharply the loudness rises, frame by frame, from the
//    whole signal and from a low band (kick drums and bass).
// 2. Tempo: the lag at which that onset curve best repeats (autocorrelation),
//    between 60 and 180 BPM, gently preferring tempos near 120.
// 3. Phase: where on that grid the strong onsets fall.
// Sounds without a steady pulse (speech, ambient music) come back with
// `found: false`, so the slideshow falls back to even timing.

const HOP = 512; // samples between frames (about 11.6 ms at 44.1 kHz)
const MIN_BPM = 60, MAX_BPM = 180;

/** @param {AudioBuffer} buffer */
export function detectBeats(buffer) {
  const sr = buffer.sampleRate;
  const n = buffer.length;
  const mono = new Float32Array(n);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < n; i++) mono[i] += d[i] / buffer.numberOfChannels;
  }

  // Frame energies: full band, and a one-pole low-pass for the bass.
  const frames = Math.floor(n / HOP);
  if (frames < 64) return { found: false, bpm: 0, beats: [] };
  const full = new Float32Array(frames), low = new Float32Array(frames);
  const a = Math.exp((-2 * Math.PI * 150) / sr); // 150 Hz low-pass
  let lp = 0;
  for (let f = 0; f < frames; f++) {
    let ef = 0, el = 0;
    for (let i = f * HOP, end = i + HOP; i < end; i++) {
      const x = mono[i];
      lp = a * lp + (1 - a) * x;
      ef += x * x; el += lp * lp;
    }
    full[f] = Math.log1p(ef * 1000);
    low[f] = Math.log1p(el * 4000);
  }

  // Onset strength: positive rises, minus a local average so steady loudness doesn't count.
  const onset = new Float32Array(frames);
  for (let f = 1; f < frames; f++) {
    onset[f] = Math.max(0, full[f] - full[f - 1]) + Math.max(0, low[f] - low[f - 1]);
  }
  const W = 16;
  const env = new Float32Array(frames);
  let sum = 0;
  for (let f = 0; f < frames; f++) {
    sum += onset[f] - (f >= W ? onset[f - W] : 0);
    env[f] = Math.max(0, onset[f] - sum / Math.min(f + 1, W));
  }

  // Tempo by autocorrelation, weighted towards 120 BPM.
  const fps = sr / HOP;
  const minLag = Math.floor((60 / MAX_BPM) * fps), maxLag = Math.ceil((60 / MIN_BPM) * fps);
  let best = 0, bestLag = 0, total = 0, count = 0;
  const scores = new Float32Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag && lag < frames / 2; lag++) {
    let s = 0;
    for (let f = lag; f < frames; f++) s += env[f] * env[f - lag];
    s /= frames - lag;
    const bpm = (60 * fps) / lag;
    const w = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.9) ** 2);
    scores[lag] = s * w;
    total += scores[lag]; count += 1;
    if (scores[lag] > best) { best = scores[lag]; bestLag = lag; }
  }
  if (!bestLag || !count) return { found: false, bpm: 0, beats: [] };
  // A real pulse stands well above the average lag.
  const clarity = best / (total / count);
  // Refine the period between frames with a parabola through the peak.
  const y0 = scores[bestLag - 1] || 0, y1 = scores[bestLag], y2 = scores[bestLag + 1] || 0;
  const shift = (y0 - y2) / (2 * (y0 - 2 * y1 + y2) || 1);
  const period = bestLag + (Math.abs(shift) < 1 ? shift : 0); // frames per beat

  // Phase: the offset whose grid collects the most onset strength.
  let bestPhase = 0, bestSum = -1;
  for (let p = 0; p < Math.ceil(period); p++) {
    let s = 0;
    for (let x = p; x < frames; x += period) s += env[Math.round(x)] || 0;
    if (s > bestSum) { bestSum = s; bestPhase = p; }
  }

  const beats = [];
  for (let x = bestPhase; x < frames; x += period) beats.push((x * HOP) / sr);
  const bpm = Math.round((60 * fps) / period);
  return { found: clarity > 1.8, bpm, beats, clarity };
}

/**
 * Change times for `count` pictures over the selection [start, end]: close to
 * an even share each, but moved to the nearest beat. Returns times relative to
 * `start`. Pictures always get at least `minGap` seconds.
 */
export function beatCuts(beats, start, end, count, minGap = 0.6) {
  const dur = end - start;
  const inside = beats.map((b) => b - start).filter((t) => t > minGap && t < dur - minGap);
  const cuts = [];
  for (let k = 1; k < count; k++) {
    const target = (k * dur) / count;
    const prev = cuts.length ? cuts[cuts.length - 1] : 0;
    let pick = null, gap = Infinity;
    for (const t of inside) {
      if (t < prev + minGap) continue;
      const g = Math.abs(t - target);
      if (g < gap) { gap = g; pick = t; }
    }
    // No beat close enough (more than half a share away): keep the even time.
    cuts.push(pick != null && gap <= dur / count / 2 ? pick : Math.max(target, prev + minGap));
  }
  return cuts;
}
