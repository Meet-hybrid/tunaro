// Filming with the phone or laptop camera. Each recording becomes a video file.
import { cleanStream } from './denoise.js';

/** Clear sound by default: the browser's own noise suppression, echo cancellation and level control. */
export const VOICE = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 };

/** High enough for sharp 1080p; recordings are edited afterwards, so they are not squeezed for WhatsApp. */
const VIDEO_BPS = 8_000_000;
const AUDIO_BPS = 160_000;

function pickCameraMime() {
  if (typeof MediaRecorder === 'undefined') return null;
  return [
    'video/mp4;codecs=avc1.640028,mp4a.40.2',
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
    'video/mp4',
  ].find((m) => MediaRecorder.isTypeSupported(m)) ?? null;
}

export class Camera {
  constructor(view) {
    this.view = view;       // <video> showing what the camera sees
    this.stream = null;
    this.facing = 'user';   // 'user' = front camera, 'environment' = back camera
    this.rec = null;
    this.chunks = [];
    this.clean = null;      // strong noise removal, when on: { stream, close }
    this.denoise = false;
    this.mime = pickCameraMime();
  }

  static supported() {
    return !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
  }

  /**
   * Turns the camera on. Throws the browser's error (NotAllowedError, NotFoundError…).
   * Returns false if strong noise removal was wanted but couldn't load.
   */
  async open(facing = this.facing) {
    this.close();
    this.facing = facing;
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
      audio: VOICE,
    });
    this.view.srcObject = this.stream;
    this.view.classList.toggle('mirror', facing === 'user');
    await this.view.play().catch(() => {});
    return this.setDenoise(this.denoise);
  }

  /** Strong noise removal on or off for the next take. Returns false if it couldn't load. */
  async setDenoise(on) {
    this.denoise = on;
    this.clean?.close();
    this.clean = null;
    if (!on || !this.stream) return true;
    try {
      this.clean = await cleanStream(this.stream);
      return true;
    } catch {
      return false;
    }
  }

  /** What the camera actually gives, e.g. "1920×1080". */
  get size() {
    const s = this.stream?.getVideoTracks()[0]?.getSettings();
    return s?.width ? `${s.width}×${s.height}` : '';
  }

  flip() {
    return this.open(this.facing === 'user' ? 'environment' : 'user');
  }

  get recording() { return this.rec?.state === 'recording'; }

  start() {
    this.chunks = [];
    this.rec = new MediaRecorder(this.clean?.stream ?? this.stream, {
      ...(this.mime ? { mimeType: this.mime } : {}),
      videoBitsPerSecond: VIDEO_BPS, audioBitsPerSecond: AUDIO_BPS,
    });
    this.rec.ondataavailable = (e) => { if (e.data.size) this.chunks.push(e.data); };
    this.rec.start(500);
  }

  /** Stops recording and returns the take as a File, or null if nothing was recorded. */
  stop(name) {
    const rec = this.rec;
    if (!rec || rec.state === 'inactive') return Promise.resolve(null);
    return new Promise((res) => {
      rec.onstop = () => {
        this.rec = null;
        if (!this.chunks.length) return res(null);
        const type = (rec.mimeType || this.chunks[0].type || 'video/webm').split(';')[0];
        res(new File(this.chunks, `${name}.${type.includes('mp4') ? 'mp4' : 'webm'}`, { type }));
      };
      rec.stop();
    });
  }

  close() {
    if (this.rec && this.rec.state !== 'inactive') this.rec.stop();
    this.clean?.close();
    this.clean = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.view.srcObject = null;
  }
}
