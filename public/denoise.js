// Strong noise removal: RNNoise, a small neural network that keeps voices and
// removes steady noise (wind, traffic, fans, generators, hum). It runs on the
// device, inside the browser's audio engine: nothing is uploaded. The filter
// (about 220 KB) is downloaded from jsDelivr the first time, then cached.

const CDN = 'https://cdn.jsdelivr.net/npm/@sapphi-red/web-noise-suppressor@0.3.5/dist';
const RATE = 48000; // RNNoise works on 48 kHz sound

let lib = null; // Promise<{ RnnoiseWorkletNode, wasmBinary }>

function load() {
  if (!lib) {
    lib = (async () => {
      const m = await import(`${CDN}/index.js`);
      const wasmBinary = await m.loadRnnoise({ url: `${CDN}/rnnoise.wasm`, simdUrl: `${CDN}/rnnoise_simd.wasm` });
      return { RnnoiseWorkletNode: m.RnnoiseWorkletNode, wasmBinary };
    })();
    lib.catch(() => { lib = null; }); // allow a retry after a failed download
  }
  return lib;
}

/**
 * A copy of `stream` whose sound has gone through RNNoise; any video tracks are
 * kept as they are. Call close() when done. Throws if the filter can't load.
 */
export async function cleanStream(stream) {
  const { RnnoiseWorkletNode, wasmBinary } = await load();
  const ac = new AudioContext({ sampleRate: RATE });
  try {
    await ac.audioWorklet.addModule(`${CDN}/rnnoise/workletProcessor.js`);
    await ac.resume();
    // Each node needs its own copy: the binary is handed over to the audio thread.
    const node = new RnnoiseWorkletNode(ac, { maxChannels: 1, wasmBinary: wasmBinary.slice(0) });
    // The filter cleans one channel; mix the input down to mono so no channel slips past it.
    node.channelCount = 1;
    node.channelCountMode = 'explicit';
    node.channelInterpretation = 'speakers';
    const dest = ac.createMediaStreamDestination();
    ac.createMediaStreamSource(stream).connect(node).connect(dest);
    const out = new MediaStream([...stream.getVideoTracks(), ...dest.stream.getAudioTracks()]);
    return {
      stream: out,
      close() {
        node.destroy();
        dest.stream.getTracks().forEach((t) => t.stop());
        ac.close();
      },
    };
  } catch (e) {
    ac.close();
    throw e;
  }
}

// The choice is remembered on this device. On by default: clear sound matters
// most for vlogs, and the browser's own suppression is still used underneath.
const KEY = 'tunaro.denoise';
export function denoiseOn() {
  try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; }
}
export function setDenoise(on) {
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* private mode: just for now */ }
}
