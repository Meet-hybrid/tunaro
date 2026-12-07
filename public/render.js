// Real-time render: draw the visual onto a canvas, mix the audio with Web Audio,
// and record both with MediaRecorder.
import { SIZES, drawFrame, drawSlideshow, applyLook, drawText } from './draw.js';
import { captionAt } from './captions.js';
import { applyFx } from './fx.js';
import { Sequence, videoElement, totalLength } from './clips.js';

const FPS = 30;

/** WhatsApp Status refuses videos over about 10 MB, so aim a little under. */
export const TARGET_BYTES = 9.5 * 1024 * 1024;
export const AUDIO_BPS = 128_000;

/** Highest video bitrate that keeps a clip of `seconds` under TARGET_BYTES. */
export function videoBitrate(seconds) {
  const total = (TARGET_BYTES * 8 * 0.97) / Math.max(1, seconds); // 3% for the container
  return Math.round(Math.min(5_000_000, Math.max(800_000, total - AUDIO_BPS)));
}

/**
 * Bitrates for a video of `seconds` at W×H. 'whatsapp' keeps it under the
 * WhatsApp Status limit; 'full' is sharp at any length (about 11 Mbit/s for
 * 1080×1920), for YouTube or keeping, and the file grows with the length.
 */
export function bitrates(quality, seconds, W, H) {
  if (quality === 'full') return { video: Math.round(W * H * 30 * 0.18), audio: 192_000 };
  return { video: videoBitrate(seconds), audio: AUDIO_BPS };
}

export function pickMime() {
  if (typeof MediaRecorder === 'undefined') return null;
  const ok = (m) => MediaRecorder.isTypeSupported(m);
  // MP4 with H.264 plays everywhere, including WhatsApp and Instagram.
  if (ok('video/mp4;codecs=avc1.42E01E,mp4a.40.2')) return 'video/mp4;codecs=avc1.42E01E,mp4a.40.2';
  // Some Chromium builds call VP9 video "MP4", which WhatsApp may refuse. Only
  // trust a plain MP4 when the browser can't record WebM at all (Safari).
  const webm = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(ok);
  if (webm) return webm; // offered as an MP4 conversion after recording
  return ok('video/mp4') ? 'video/mp4' : null;
}

/**
 * Play `dur` seconds of `buffer` from `start`, beginning at context time `t0`.
 * With `loop`, a sound that runs out starts again from `start`, crossfaded so
 * the join is smooth; without it, it plays once and stops. Returns the
 * sources, to stop them early.
 */
export function scheduleSound(ac, buffer, dest, t0, start, dur, { loop = false, vol = 1 } = {}) {
  const avail = buffer.duration - start;
  const fade = Math.min(0.25, avail / 4);
  const parts = [];
  let at = 0;
  for (;;) {
    const len = Math.min(avail, dur - at);
    if (len <= 0.01) break;
    parts.push({ at, len });
    if (!loop || at + len >= dur - 0.01) break;
    at += len - fade;
  }
  return parts.map(({ at, len }, i) => {
    const src = ac.createBufferSource();
    src.buffer = buffer;
    const g = ac.createGain();
    const a = t0 + at, b = a + len;
    const last = i === parts.length - 1;
    g.gain.setValueAtTime(i === 0 ? vol : 0, a);
    if (i > 0) g.gain.linearRampToValueAtTime(vol, a + fade);
    // the end of the video fades a little longer, so it doesn't click
    const out = last ? Math.min(0.25, len / 2) : fade;
    g.gain.setValueAtTime(vol, b - out);
    g.gain.linearRampToValueAtTime(0, b);
    src.connect(g).connect(dest);
    src.start(a, start, len);
    return src;
  });
}

const once = (el, ev) => new Promise((res, rej) => {
  el.addEventListener(ev, res, { once: true });
  el.addEventListener('error', () => rej(new Error('Could not play the video')), { once: true });
});

/**
 * @param {object} o
 * @param {object} o.visual  one video, a slideshow ({kind:'images', items}) or clips ({kind:'clips', items}, see clips.js)
 * @param {AudioBuffer|null} o.audio  the added sound; optional for clips, which have their own
 * @param {number} o.start  where in the added sound to begin
 * @param {number} o.duration  length of the video, set by its pictures or clips
 * @param {boolean} [o.loop]  repeat the sound if it is shorter than the video (music, not voices)
 * @param {number} [o.clipVol]  volume of the clips' own sound, 0 to 1
 * @param {'whatsapp'|'full'} [o.quality]  see bitrates()
 * @param {'1:1'|'9:16'|'16:9'} o.format  @param {'fill'|'fit'} o.fit
 * @param {'replace'|'mix'} o.mix  @param {number} o.newVol  @param {number} o.origVol
 * @param {number[]|null} [o.cuts]  slideshow change times, seconds into the selection
 * @param {string} [o.look]  filter name, see LOOKS in draw.js
 * @param {{name:string, beats:number[]|null}} [o.fx]  effect, see fx.js; beats are seconds into the video
 * @param {{text:string, style:string, pos:string}} [o.text]  optional title, see drawText
 * @param {{transition:string, motion:boolean}} [o.slide]  slideshow transition and gentle zoom
 * @param {{lines:{start:number,end:number,text:string}[], style:string, pos:string}|null} [o.captions]  timed captions
 * @param {(p:number)=>void} o.onProgress  @param {AbortSignal} o.signal
 */
export async function render(o) {
  const mime = pickMime();
  if (!mime) throw new Error('This browser cannot record video. Try Chrome, Edge, Firefox or Safari 16+.');
  const [W, H] = SIZES[o.format];
  const isClips = o.visual.kind === 'clips';
  const dur = isClips ? totalLength(o.visual.items) : o.duration;

  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');

  const ac = new AudioContext();
  await ac.resume();
  const dest = ac.createMediaStreamDestination();

  let sounds = [];
  // clips: each gets its own element, with its sound routed into the recording only
  let seq = null;
  if (isClips) {
    const parts = [];
    for (const c of o.visual.items) {
      const el = await videoElement(c.url, { muted: false });
      const g = ac.createGain();
      g.gain.value = o.clipVol ?? 1;
      ac.createMediaElementSource(el).connect(g).connect(dest);
      parts.push({ el, in: c.in, out: c.out, w: c.w, h: c.h });
    }
    seq = new Sequence(parts);
    await seq.prepare();
  }

  // visual source; videos get their own element so the preview isn't affected
  let src = o.visual.el, vid = null;
  if (o.visual.kind === 'video') {
    vid = document.createElement('video');
    vid.src = o.visual.url;
    vid.loop = false;
    vid.playsInline = true;
    vid.muted = o.mix !== 'mix';
    const ready = once(vid, 'loadeddata');
    vid.load();
    await ready;
    if (o.mix === 'mix') {
      const orig = ac.createMediaElementSource(vid); // routes the video's sound into the mix only
      const g = ac.createGain();
      g.gain.value = o.origVol;
      orig.connect(g).connect(dest);
    }
    src = vid;
  }

  const stream = new MediaStream([
    ...canvas.captureStream(FPS).getVideoTracks(),
    ...dest.stream.getAudioTracks(),
  ]);
  const quality = o.quality === 'full' ? 'full' : 'whatsapp';
  const bps = bitrates(quality, dur, W, H);
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bps.video, audioBitsPerSecond: bps.audio });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };

  // Seconds into the selection; stays 0 until recording starts.
  let elapsed = () => 0;
  const draw = () => {
    if (o.visual.kind === 'images') drawSlideshow(ctx, W, H, o.visual.items, elapsed(), dur, o.fit, o.cuts, o.slide);
    else if (seq) drawFrame(ctx, W, H, seq.current.el, seq.current.w, seq.current.h, o.fit);
    else drawFrame(ctx, W, H, src, o.visual.w, o.visual.h, o.fit);
    applyLook(ctx, W, H, o.look);
    applyFx(ctx, W, H, o.fx?.name, elapsed(), o.fx?.beats);
    drawText(ctx, W, H, o.text);
    if (o.captions) drawText(ctx, W, H, { ...o.captions, text: captionAt(o.captions.lines, elapsed()) });
  };
  draw();

  let ticker, finished = false;
  const cleanup = () => {
    clearInterval(ticker);
    for (const src of sounds) { try { src.stop(); } catch { /* not started or already stopped */ } }
    vid?.pause();
    if (seq) { seq.stop(); for (const p of seq.parts) { p.el.removeAttribute('src'); p.el.load(); } }
    if (vid) { vid.removeAttribute('src'); vid.load(); }
    stream.getTracks().forEach((t) => t.stop());
    ac.close();
  };

  return new Promise((resolve, reject) => {
    const abort = () => {
      if (finished) return;
      finished = true;
      if (rec.state !== 'inactive') rec.stop();
      cleanup();
      reject(new DOMException('Cancelled', 'AbortError'));
    };
    if (o.signal?.aborted) return abort();
    o.signal?.addEventListener('abort', abort, { once: true });

    rec.onstop = () => {
      if (o.signal?.aborted) return;
      finished = true;
      cleanup();
      const type = mime.split(';')[0];
      resolve({ blob: new Blob(chunks, { type }), type, ext: type === 'video/mp4' ? 'mp4' : 'webm', width: W, height: H, duration: dur, quality });
    };

    const finish = () => {
      if (finished) return;
      o.onProgress?.(1);
      setTimeout(() => { if (rec.state !== 'inactive') rec.stop(); }, 200);
    };

    const begin = async () => {
      if (vid) { vid.currentTime = 0; await vid.play(); }
      if (seq) await seq.start();
      rec.start(250);
      const t0 = ac.currentTime + 0.05;
      if (o.audio) {
        const vol = isClips || o.mix === 'mix' ? o.newVol : 1;
        sounds = scheduleSound(ac, o.audio, dest, t0, o.start, dur, { loop: o.loop, vol });
      }
      elapsed = seq ? () => seq.elapsed : () => Math.min(dur, Math.max(0, ac.currentTime - t0));
      // setInterval keeps ticking (slowly) in background tabs, unlike requestAnimationFrame
      ticker = setInterval(() => {
        seq?.tick();
        draw();
        o.onProgress?.(Math.min(1, Math.max(0, elapsed() / dur)));
        if (seq ? seq.done : elapsed() >= dur) { clearInterval(ticker); finish(); }
      }, 1000 / FPS);
    };
    begin().catch((e) => { if (!finished) { finished = true; cleanup(); reject(e); } });
  });
}
