// Voice effects, applied to a whole decoded sound in the browser. Each effect
// keeps the sound's length, so a voice stays in time with the slideshow.

export const EFFECTS = ['none', 'deeper', 'chipmunk', 'robot', 'echo', 'radio'];

/**
 * Return a new AudioBuffer with `effect` applied. The original is untouched,
 * so switching back to 'none' restores it exactly.
 * @param {AudioBuffer} buffer
 * @param {string} effect
 * @param {BaseAudioContext} ac  used only to create the result buffer
 */
export function applyEffect(buffer, effect, ac) {
  if (!effect || effect === 'none') return buffer;
  const sr = buffer.sampleRate;
  const out = ac.createBuffer(buffer.numberOfChannels, buffer.length, sr);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const x = buffer.getChannelData(c);
    const y = out.getChannelData(c);
    switch (effect) {
      case 'deeper': pitchShift(x, y, sr, 0.72); break;
      case 'chipmunk': pitchShift(x, y, sr, 1.6); break;
      case 'robot': robot(x, y, sr); break;
      case 'echo': echo(x, y, sr); break;
      case 'radio': radio(x, y, sr); break;
      default: y.set(x);
    }
    limit(y);
  }
  return out;
}

/**
 * Change pitch by `ratio` without changing speed: two read heads sweep through
 * a short delay line at the new rate and crossfade, so there is always one
 * head away from the jump (a "Doppler" pitch shifter).
 */
function pitchShift(x, y, sr, ratio) {
  const win = Math.round(sr * 0.06); // 60 ms grains: smooth for speech
  const n = x.length;
  let phase = 0;
  const step = (1 - ratio) / win; // how fast each head's delay changes, per sample
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let h = 0; h < 2; h++) {
      const ph = (phase + h * 0.5) % 1; // the two heads are half a grain apart
      const delay = ph * win;
      const pos = i - delay;
      const p0 = Math.floor(pos), f = pos - p0;
      const a = p0 >= 0 && p0 < n ? x[p0] : 0;
      const b = p0 + 1 >= 0 && p0 + 1 < n ? x[p0 + 1] : 0;
      const gain = Math.sin(Math.PI * ph); // fades each head out at its jump
      v += (a + (b - a) * f) * gain * gain;
    }
    y[i] = v;
    phase += step;
    phase -= Math.floor(phase);
  }
}

/** A metallic robot voice: ring modulation with a low tone, plus a short comb. */
function robot(x, y, sr) {
  const d = Math.round(sr * 0.012);
  for (let i = 0; i < x.length; i++) {
    const comb = x[i] + 0.6 * (i >= d ? x[i - d] : 0);
    y[i] = comb * Math.sin((2 * Math.PI * 55 * i) / sr) * 1.4;
  }
}

/** Two echoes that fade away, in a big room. */
function echo(x, y, sr) {
  const d1 = Math.round(sr * 0.22), d2 = Math.round(sr * 0.47);
  for (let i = 0; i < x.length; i++) {
    y[i] = x[i] + 0.45 * (i >= d1 ? y[i - d1] : 0) * 0.8 + 0.25 * (i >= d2 ? x[i - d2] : 0);
  }
}

/** An old radio or phone: only the middle frequencies, a little crunch, a little hiss. */
function radio(x, y, sr) {
  const hp = Math.exp((-2 * Math.PI * 400) / sr), lp = Math.exp((-2 * Math.PI * 3000) / sr);
  let hpPrevIn = 0, hpOut = 0, lpOut = 0, seed = 1;
  for (let i = 0; i < x.length; i++) {
    hpOut = hp * (hpOut + x[i] - hpPrevIn); // high-pass at 400 Hz
    hpPrevIn = x[i];
    lpOut = lp * lpOut + (1 - lp) * hpOut; // low-pass at 3 kHz
    seed = (seed * 16807) % 2147483647;
    const hiss = (seed / 2147483647 - 0.5) * 0.01;
    y[i] = Math.tanh(lpOut * 3.5) * 0.6 + hiss;
  }
}

/** Keep peaks under full scale so effects never distort the export. */
function limit(y) {
  let peak = 0;
  for (let i = 0; i < y.length; i++) peak = Math.max(peak, Math.abs(y[i]));
  if (peak > 0.98) {
    const g = 0.98 / peak;
    for (let i = 0; i < y.length; i++) y[i] *= g;
  }
}
