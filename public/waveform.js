// Waveform with draggable start/end handles for choosing part of a sound.

const MIN_LEN = 0.5; // seconds
const DEFAULT_LEN = 30;

export class Trimmer {
  constructor({ wrap, canvas, sel, hStart, hEnd, playhead, onChange }) {
    Object.assign(this, { wrap, canvas, sel, hStart, hEnd, playhead, onChange });
    this.ctx = canvas.getContext('2d');
    this.buffer = null;
    this.mono = null;
    this.start = 0;
    this.end = 0;
    new ResizeObserver(() => this.draw()).observe(wrap);
    this.bindPointer();
    this.bindKeys(hStart, 'start');
    this.bindKeys(hEnd, 'end');
  }

  get duration() { return this.buffer ? this.buffer.duration : 0; }

  /** Swap in a processed version of the same sound (same length), keeping the selection. */
  replace(buffer) {
    const { start, end } = this;
    this.load(buffer);
    this.set(start, end);
  }

  load(buffer) {
    this.buffer = buffer;
    // mix channels down once; peaks are computed per redraw from this
    const n = buffer.length;
    const mono = new Float32Array(n);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const d = buffer.getChannelData(c);
      for (let i = 0; i < n; i++) mono[i] += d[i] / buffer.numberOfChannels;
    }
    this.mono = mono;
    this.start = 0;
    this.set(0, Math.min(buffer.duration, DEFAULT_LEN));
  }

  /**
   * `len` seconds: the selection keeps that length and only moves, because the
   * video's length is set by its pictures or clips. null: free handles again.
   */
  setWindow(len) {
    this.fixed = len > 0 ? len : null;
    this.wrap.classList.toggle('fixed', !!this.fixed);
    if (this.buffer) this.set(this.start, this.end);
  }

  set(start, end) {
    const dur = this.duration;
    if (this.fixed) {
      const len = Math.min(this.fixed, dur);
      start = Math.max(0, Math.min(start, dur - len));
      this.start = start;
      this.end = start + len;
      this.update();
      return;
    }
    start = Math.max(0, Math.min(start, dur - MIN_LEN));
    end = Math.min(dur, Math.max(end, start + MIN_LEN));
    this.start = start;
    this.end = end;
    this.update();
  }

  update() {
    const dur = this.duration || 1;
    this.sel.style.left = `${(this.start / dur) * 100}%`;
    this.sel.style.width = `${((this.end - this.start) / dur) * 100}%`;
    this.hStart.setAttribute('aria-valuenow', this.start.toFixed(1));
    this.hEnd.setAttribute('aria-valuenow', this.end.toFixed(1));
    this.hStart.setAttribute('aria-valuetext', fmt(this.start));
    this.hEnd.setAttribute('aria-valuetext', fmt(this.end));
    this.draw();
    this.onChange?.(this.start, this.end);
  }

  draw() {
    const { canvas, ctx } = this;
    const r = canvas.getBoundingClientRect();
    if (!r.width) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!this.mono) return;

    const css = getComputedStyle(document.documentElement);
    const dim = css.getPropertyValue('--wave').trim();
    const lit = css.getPropertyValue('--accent').trim();
    const bar = 3 * dpr, gap = 1 * dpr, step = bar + gap;
    const bars = Math.floor(canvas.width / step);
    const per = Math.floor(this.mono.length / bars) || 1;
    const mid = canvas.height / 2;
    const peaks = new Float32Array(bars);
    let maxPeak = 0.0001;
    for (let b = 0; b < bars; b++) {
      let m = 0;
      const from = b * per, to = Math.min(this.mono.length, from + per);
      for (let i = from; i < to; i += 4) { const v = Math.abs(this.mono[i]); if (v > m) m = v; }
      peaks[b] = m;
      if (m > maxPeak) maxPeak = m;
    }
    const s0 = (this.start / this.duration) * bars, s1 = (this.end / this.duration) * bars;
    for (let b = 0; b < bars; b++) {
      const h = Math.max(2 * dpr, (peaks[b] / maxPeak) * (canvas.height * 0.82));
      ctx.fillStyle = b >= s0 && b <= s1 ? lit : dim;
      ctx.fillRect(b * step, mid - h / 2, bar, h);
    }
  }

  timeAt(clientX) {
    const r = this.wrap.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * this.duration;
  }

  bindPointer() {
    let mode = null, grabT = 0, grabStart = 0, grabEnd = 0;
    this.wrap.addEventListener('pointerdown', (e) => {
      if (!this.buffer) return;
      const t = this.timeAt(e.clientX);
      if (this.fixed) {
        mode = 'move';
        // a tap outside the window centres it there
        if (e.target === this.wrap || e.target === this.canvas) this.set(t - this.fixed / 2, 0);
      } else if (e.target === this.hStart) mode = 'start';
      else if (e.target === this.hEnd) mode = 'end';
      else if (e.target === this.sel) mode = 'move';
      else {
        // click outside the selection: move the nearest edge there
        mode = Math.abs(t - this.start) < Math.abs(t - this.end) ? 'start' : 'end';
        if (mode === 'start') this.set(t, this.end); else this.set(this.start, t);
      }
      grabT = t; grabStart = this.start; grabEnd = this.end;
      this.wrap.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    this.wrap.addEventListener('pointermove', (e) => {
      if (!mode) return;
      const t = this.timeAt(e.clientX);
      if (mode === 'start') this.set(t, this.end);
      else if (mode === 'end') this.set(this.start, t);
      else {
        const len = grabEnd - grabStart;
        const s = Math.max(0, Math.min(this.duration - len, grabStart + (t - grabT)));
        this.start = s; this.end = s + len;
        this.update();
      }
    });
    const stop = () => { mode = null; };
    this.wrap.addEventListener('pointerup', stop);
    this.wrap.addEventListener('pointercancel', stop);
  }

  bindKeys(el, which) {
    el.addEventListener('keydown', (e) => {
      const d = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : 0;
      if (!d) return;
      e.preventDefault();
      const amt = d * (e.shiftKey ? 1 : 0.1);
      if (which === 'start') this.set(this.start + amt, this.end);
      else this.set(this.start, this.end + amt);
    });
  }

  setPlayhead(t) {
    if (t == null) { this.playhead.classList.add('hidden'); return; }
    this.playhead.classList.remove('hidden');
    this.playhead.style.left = `${(t / this.duration) * 100}%`;
  }
}

export function fmt(t) {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}
