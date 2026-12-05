// Video clips joined one after another: loading them, and playing them in order.
//
// A clip is { url, el, w, h, name, duration, in, out, thumb }: `in` and `out`
// are the part of the file that is used, in seconds.

const waitFor = (el, ok) => new Promise((res, rej) => {
  el.addEventListener(ok, res, { once: true });
  el.addEventListener('error', () => rej(new Error('Could not open the video')), { once: true });
});

/** A video element for `url`, ready to show its first frame. Its sound is on unless `muted`. */
export async function videoElement(url, { muted = true } = {}) {
  const v = document.createElement('video');
  v.muted = muted; v.playsInline = true; v.preload = 'auto';
  v.src = url;
  await waitFor(v, 'loadeddata');
  await knowDuration(v);
  return v;
}

/**
 * Videos recorded in the browser (including the camera) often say their length
 * is Infinity until the end has been read. Seeking far past the end makes the
 * browser work it out.
 */
async function knowDuration(v) {
  if (Number.isFinite(v.duration) && v.duration > 0) return;
  await new Promise((res) => {
    const done = () => { v.removeEventListener('durationchange', check); res(); };
    const check = () => { if (Number.isFinite(v.duration) && v.duration > 0) done(); };
    v.addEventListener('durationchange', check);
    setTimeout(done, 3000);
    v.currentTime = 1e7;
  });
  await seek(v, 0);
}

/** Move a video to `t` seconds and wait until that frame can be drawn. */
export function seek(v, t) {
  if (Math.abs(v.currentTime - t) < 0.01 && v.readyState >= 2) return Promise.resolve();
  return new Promise((res) => {
    v.addEventListener('seeked', res, { once: true });
    v.currentTime = t;
  });
}

/** Open a video file as a clip, or null if the browser can't play it. */
export async function openClip(file) {
  const url = URL.createObjectURL(file);
  try {
    const el = await videoElement(url);
    const duration = Number.isFinite(el.duration) ? el.duration : 0;
    if (!(duration > 0.2) || !el.videoWidth) throw new Error('empty');
    const clip = { url, el, w: el.videoWidth, h: el.videoHeight, name: file.name, duration, in: 0, out: duration, thumb: '' };
    clip.thumb = thumbnail(el, clip.w, clip.h);
    return clip;
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

/** A small picture of the frame the element is showing. */
export function thumbnail(el, w, h) {
  const c = document.createElement('canvas');
  const k = 240 / Math.max(w, h);
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(el, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.7);
}

export const clipLength = (c) => Math.max(0, c.out - c.in);
export const totalLength = (clips) => clips.reduce((s, c) => s + clipLength(c), 0);

/**
 * Plays clips one after another. Call tick() on every frame: it moves on to the
 * next clip when one reaches its end, and `current` is the element to draw.
 * Time is read from the videos themselves, so pictures and sound never drift.
 */
export class Sequence {
  /** @param {{el:HTMLVideoElement, in:number, out:number, w:number, h:number}[]} parts */
  constructor(parts) {
    this.parts = parts;
    this.index = 0;
    this.done = parts.length === 0;
    this.offsets = [];
    let t = 0;
    for (const p of parts) { this.offsets.push(t); t += clipLength(p); }
    this.length = t;
  }

  get current() { return this.parts[Math.min(this.index, this.parts.length - 1)]; }

  /** Seconds from the start of the whole sequence. */
  get elapsed() {
    if (this.done) return this.length;
    const p = this.current;
    return this.offsets[this.index] + Math.min(clipLength(p), Math.max(0, p.el.currentTime - p.in));
  }

  /** Seeks every clip to its start, so each one can begin without a pause. */
  async prepare() {
    for (const p of this.parts) { p.el.pause(); await seek(p.el, p.in); }
  }

  async start() {
    this.index = 0;
    this.done = this.parts.length === 0;
    if (!this.done) await this.current.el.play();
  }

  tick() {
    if (this.done) return;
    const p = this.current;
    if (p.el.ended || p.el.currentTime >= p.out - 0.02) {
      p.el.pause();
      this.index += 1;
      if (this.index >= this.parts.length) { this.done = true; return; }
      this.current.el.play().catch(() => {});
    }
  }

  stop() {
    for (const p of this.parts) p.el.pause();
    this.done = true;
  }
}
