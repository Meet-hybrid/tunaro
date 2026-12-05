// Trimming one clip: a filmstrip with handles for the start and end, and a
// playhead that marks where "Cut here" splits the clip.
import { videoElement, seek } from './clips.js';
import { fmt } from './waveform.js';

const MIN_LEN = 0.3; // seconds
const FRAMES = 10;

/** A strip of frames across a whole clip, as an image URL. Made once per file and kept on the clip. */
async function filmstrip(clip) {
  const el = await videoElement(clip.url);
  const fh = 72, fw = Math.round(fh * clip.w / clip.h);
  const c = document.createElement('canvas');
  c.width = fw * FRAMES; c.height = fh;
  const ctx = c.getContext('2d');
  for (let i = 0; i < FRAMES; i++) {
    await seek(el, Math.min(clip.duration - 0.05, (i + 0.5) * clip.duration / FRAMES));
    ctx.drawImage(el, i * fw, 0, fw, fh);
  }
  el.removeAttribute('src'); el.load();
  return c.toDataURL('image/jpeg', 0.7);
}

export class ClipEditor {
  /**
   * @param {object} o  elements, plus callbacks:
   *   onBegin() before a change (to save an undo step), onChange() after one,
   *   onScrub(t) when the playhead moves to `t` seconds into the file.
   */
  constructor({ wrap, strip, sel, hStart, hEnd, head, times, onBegin, onChange, onScrub }) {
    Object.assign(this, { wrap, strip, sel, hStart, hEnd, head, times, onBegin, onChange, onScrub });
    this.clip = null;
    this.t = 0;
    this.bindPointer();
    this.bindKeys(hStart, 'in');
    this.bindKeys(hEnd, 'out');
  }

  async load(clip) {
    this.clip = clip;
    this.t = clip.in;
    this.update();
    this.strip.style.backgroundImage = clip.strip ? `url(${clip.strip})` : '';
    if (!clip.strip) {
      clip.strip = filmstrip(clip); // shared by every part cut from the same file
    }
    if (clip.strip instanceof Promise) clip.strip = await clip.strip.catch(() => '');
    if (this.clip?.url === clip.url) this.strip.style.backgroundImage = clip.strip ? `url(${clip.strip})` : '';
  }

  /** Where the playhead is, if a cut there would leave both parts long enough. */
  get cutPoint() {
    const c = this.clip;
    return c && this.t > c.in + MIN_LEN && this.t < c.out - MIN_LEN ? this.t : null;
  }

  setHead(t) {
    if (!this.clip) return;
    this.t = Math.max(this.clip.in, Math.min(this.clip.out, t));
    this.update();
  }

  update() {
    const c = this.clip;
    if (!c) return;
    const d = c.duration;
    this.sel.style.left = `${(c.in / d) * 100}%`;
    this.sel.style.width = `${((c.out - c.in) / d) * 100}%`;
    this.head.style.left = `${(this.t / d) * 100}%`;
    this.hStart.setAttribute('aria-valuetext', fmt(c.in));
    this.hEnd.setAttribute('aria-valuetext', fmt(c.out));
    this.times.textContent = `${fmt(c.in)} – ${fmt(c.out)} · ${(c.out - c.in).toFixed(1)}s kept`;
  }

  setEdge(which, t) {
    const c = this.clip;
    if (which === 'in') c.in = Math.max(0, Math.min(t, c.out - MIN_LEN));
    else c.out = Math.min(c.duration, Math.max(t, c.in + MIN_LEN));
    this.t = which === 'in' ? c.in : c.out;
    this.update();
    this.onScrub?.(this.t);
    this.onChange?.();
  }

  timeAt(clientX) {
    const r = this.wrap.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * this.clip.duration;
  }

  bindPointer() {
    let mode = null;
    this.wrap.addEventListener('pointerdown', (e) => {
      if (!this.clip) return;
      if (e.target === this.hStart || e.target === this.hEnd) {
        mode = e.target === this.hStart ? 'in' : 'out';
        this.onBegin?.();
      } else {
        mode = 'head'; // tap or drag anywhere else: move the playhead
        this.setHead(this.timeAt(e.clientX));
        this.onScrub?.(this.t);
      }
      this.wrap.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    this.wrap.addEventListener('pointermove', (e) => {
      if (!mode) return;
      const t = this.timeAt(e.clientX);
      if (mode === 'head') { this.setHead(t); this.onScrub?.(this.t); } else this.setEdge(mode, t);
    });
    const stop = () => { mode = null; };
    this.wrap.addEventListener('pointerup', stop);
    this.wrap.addEventListener('pointercancel', stop);
  }

  bindKeys(el, which) {
    el.addEventListener('keydown', (e) => {
      const d = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : 0;
      if (!d || !this.clip) return;
      e.preventDefault();
      this.onBegin?.();
      this.setEdge(which, this.clip[which] + d * (e.shiftKey ? 1 : 0.1));
    });
  }
}
