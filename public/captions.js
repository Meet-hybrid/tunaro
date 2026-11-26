// Auto captions: speech to text in the browser with Whisper (tiny, English)
// through Transformers.js. The voice is never uploaded. The library and model
// (about 60 MB together) download the first time captions are made, then
// the browser keeps them.

const LIB = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js';
// The "_timestamped" export can report when each word is spoken.
const MODEL = 'onnx-community/whisper-tiny.en_timestamped';
const SR = 16000; // Whisper listens at 16 kHz

let ready = null; // Promise<pipeline>

function load(onStatus, onProgress) {
  if (!ready) {
    ready = (async () => {
      onStatus?.('Downloading the speech model (one time, about 60 MB)…');
      const { pipeline, env } = await import(LIB);
      env.allowLocalModels = false;
      const files = new Map(); // file -> [loaded, total], for one overall progress figure
      return pipeline('automatic-speech-recognition', MODEL, {
        dtype: 'q8',
        device: 'wasm',
        progress_callback: (p) => {
          if (p.status !== 'progress' || !p.total) return;
          files.set(p.file, [p.loaded, p.total]);
          let l = 0, t = 0;
          for (const [a, b] of files.values()) { l += a; t += b; }
          onProgress?.(l / t);
        },
      });
    })();
    ready.catch(() => { ready = null; }); // allow a retry after a failed download
  }
  return ready;
}

/** The part [start, end] of `buffer` as 16 kHz mono samples. */
async function resample(buffer, start, end) {
  const len = Math.max(1, Math.ceil((end - start) * SR));
  const off = new OfflineAudioContext(1, len, SR);
  const src = off.createBufferSource();
  src.buffer = buffer;
  src.connect(off.destination);
  src.start(0, start, end - start);
  return (await off.startRendering()).getChannelData(0);
}

/**
 * Turn the voice in [start, end] of `buffer` into caption lines,
 * [{ start, end, text }] in seconds from `start`.
 */
export async function transcribe(buffer, start, end, { onStatus, onProgress } = {}) {
  const audio = await resample(buffer, start, end);
  const asr = await load(onStatus, onProgress);
  onStatus?.('Listening to the voice…');
  const out = await asr(audio, { return_timestamps: 'word', chunk_length_s: 30, stride_length_s: 5 });
  const words = (out.chunks ?? [])
    .map((c) => ({ text: c.text.trim(), start: c.timestamp[0], end: c.timestamp[1] ?? c.timestamp[0] + 0.3 }))
    .filter((w) => w.text);
  return groupWords(words, end - start);
}

/**
 * Group words into short lines that are easy to read: at most `maxWords`
 * words or `maxSeconds` long, breaking early after a full stop or comma, or
 * at a pause.
 */
export function groupWords(words, duration, maxWords = 5, maxSeconds = 2.8) {
  const lines = [];
  let cur = [];
  const flush = () => {
    if (!cur.length) return;
    lines.push({ start: cur[0].start, end: cur[cur.length - 1].end, text: cur.map((w) => w.text).join(' ') });
    cur = [];
  };
  for (const w of words) {
    if (cur.length) {
      const first = cur[0], last = cur[cur.length - 1];
      const pause = w.start - last.end > 0.6;
      const full = cur.length >= maxWords || w.end - first.start > maxSeconds;
      const sentence = /[.!?,;:]$/.test(last.text);
      if (pause || full || (sentence && cur.length >= 2)) flush();
    }
    cur.push(w);
  }
  flush();
  // Keep each line up until the next one starts (or a short moment after the
  // last word), so captions don't flicker off between words.
  for (let i = 0; i < lines.length; i++) {
    const next = lines[i + 1]?.start ?? duration;
    lines[i].end = Math.min(next, Math.max(lines[i].end + 0.4, lines[i].end));
  }
  return lines;
}

/** The caption to show at time `t` (seconds into the selection), or ''. */
export function captionAt(lines, t) {
  for (const l of lines) if (t >= l.start && t < l.end) return l.text;
  return '';
}
