// Turn a WebM recording into an MP4 (H.264 video, AAC sound) that WhatsApp,
// Instagram and phones accept. Runs ffmpeg compiled to WebAssembly inside the
// browser: the video is never uploaded. The converter (about 31 MB) is
// downloaded the first time it is needed, then cached by the browser.
import { FFmpeg } from './vendor/ffmpeg/index.js';
import { toBlobURL } from './vendor/ffmpeg-util/index.js';
import { bitrates } from './render.js';

// The converter runs on one CPU core, so a fast preset matters more than the
// last few percent of compression; the bitrate cap keeps quality and size even.
const PRESET = 'superfast';

const CORE = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm';
let ready = null; // Promise<FFmpeg> while loading or loaded

function load(onStatus) {
  if (!ready) {
    ready = (async () => {
      onStatus?.('Downloading the converter (one time, about 31 MB)…');
      const ff = new FFmpeg();
      await ff.load({
        coreURL: await toBlobURL(`${CORE}/ffmpeg-core.js`, 'text/javascript'),
        wasmURL: await toBlobURL(`${CORE}/ffmpeg-core.wasm`, 'application/wasm'),
      });
      return ff;
    })();
    ready.catch(() => { ready = null; }); // allow a retry after a failed download
  }
  return ready;
}

/**
 * @param {Blob} blob  the WebM recording
 * @param {{ duration: number, width: number, height: number, quality?: 'whatsapp'|'full',
 *   onProgress?: (p:number)=>void, onStatus?: (s:string)=>void, signal?: AbortSignal }} o
 * @returns {Promise<Blob>} an MP4 video
 */
export async function toMp4(blob, { duration, width, height, quality = 'whatsapp', onProgress, onStatus, signal } = {}) {
  const ff = await load(onStatus);
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');

  // Browser WebM recordings often have no length in their header, so measure
  // progress from the position ffmpeg has reached, in microseconds.
  const onProg = ({ time }) => {
    if (duration > 0 && time > 0) onProgress?.(Math.min(1, time / 1e6 / duration));
  };
  const abort = () => { ff.terminate(); ready = null; };
  ff.on('progress', onProg);
  signal?.addEventListener('abort', abort, { once: true });
  onStatus?.('Converting to MP4…');
  try {
    await ff.writeFile('in.webm', new Uint8Array(await blob.arrayBuffer()));
    // Same bitrates as the recording: under WhatsApp Status's size limit, or full quality.
    const { video: vb, audio: ab } = bitrates(quality, duration, width, height);
    const code = await ff.exec([
      '-i', 'in.webm',
      '-c:v', 'libx264', '-preset', PRESET, '-b:v', String(vb), '-maxrate', String(Math.round(vb * 1.25)),
      '-bufsize', String(vb * 2), '-pix_fmt', 'yuv420p', '-r', '30',
      '-c:a', 'aac', '-b:a', String(ab), '-ar', '48000',
      '-movflags', '+faststart',
      'out.mp4',
    ]);
    if (code !== 0) throw new Error('the converter could not read this video');
    const data = await ff.readFile('out.mp4');
    await ff.deleteFile('in.webm');
    await ff.deleteFile('out.mp4');
    return new Blob([data], { type: 'video/mp4' });
  } catch (e) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    throw e;
  } finally {
    signal?.removeEventListener('abort', abort);
    if (ready) ff.off('progress', onProg);
  }
}
