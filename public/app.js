import { SIZES, drawFrame, drawSlideshow, evenCuts, applyLook, drawText } from './draw.js';
import { detectBeats, beatCuts } from './beats.js';
import { applyEffect } from './effects.js';
import { captionAt } from './captions.js';
import { Trimmer, fmt } from './waveform.js';
import { render, pickMime } from './render.js';

const $ = (id) => document.getElementById(id);
const state = {
  visual: null,   // { kind, url, el, w, h, name }
  audio: null,    // AudioBuffer used for preview and export (with any voice effect)
  audioOriginal: null, // the sound as loaded, so effects can be changed or removed
  effect: 'none',
  format: '1:1',
  fit: 'fill',
  mix: 'replace',
  timing: 'even', // slideshow: 'even' or 'beat'
  look: 'none',    // filter: see LOOKS in draw.js
  text: '', textStyle: 'bold', textPos: 'bottom', // optional title or message
  transition: 'fade', motion: 'still', // slideshow: between and on each picture
  captions: null,  // { lines: [{start, end, text}], start, end } for the selection they were made from
  beats: null,     // detectBeats() result for the current sound
  rendering: null, // AbortController while recording
  result: null,    // { url, file }
};

// ------------------------------------------------------------ helpers
let alertTimer;
function showError(msg) {
  const a = $('alert');
  a.textContent = msg;
  a.classList.remove('hidden');
  clearTimeout(alertTimer);
  alertTimer = setTimeout(() => a.classList.add('hidden'), 6000);
}

let audioCtx;
const getAC = () => (audioCtx ||= new AudioContext());

function seg(id, key, after) {
  const group = $(id);
  group.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    for (const x of group.querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
    state[key] = b.dataset.v;
    after?.();
  });
}

function bindDrop(zoneId, inputId, handler) {
  const zone = $(zoneId), input = $(inputId);
  // The handler receives every chosen file; single-file steps use the first.
  input.addEventListener('change', () => { const fs = [...input.files]; input.value = ''; if (fs.length) handler(fs); });
  for (const ev of ['dragenter', 'dragover']) zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add('over'); });
  for (const ev of ['dragleave', 'drop']) zone.addEventListener(ev, () => zone.classList.remove('over'));
  zone.addEventListener('drop', (e) => { e.preventDefault(); const fs = [...e.dataTransfer.files]; if (fs.length) handler(fs); });
}

const waitFor = (el, ok) => new Promise((res, rej) => {
  el.addEventListener(ok, res, { once: true });
  el.addEventListener('error', rej, { once: true });
});

// ------------------------------------------------------------ 1. visual
// state.visual is either one video { kind: 'video', url, el, w, h, name }
// or a slideshow { kind: 'images', items: [{ url, el, w, h, name }] }.
const MAX_PICTURES = 30;
let previewIndex = 0; // which picture the preview shows while not playing

async function openImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { url, el: img, w: img.naturalWidth, h: img.naturalHeight, name: file.name };
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

function releaseVisual(v) {
  if (!v) return;
  if (v.kind === 'video') { v.el.pause(); URL.revokeObjectURL(v.url); }
  else for (const it of v.items) URL.revokeObjectURL(it.url);
}

/** Load chosen files. `append` adds pictures to the current slideshow. */
async function loadVisuals(fileList, { append = false } = {}) {
  const files = [...fileList];
  const videos = files.filter((f) => f.type.startsWith('video/'));
  const images = files.filter((f) => f.type.startsWith('image/'));
  if (!videos.length && !images.length) return showError('Please choose pictures or a video file.');
  if (videos.length && (images.length || videos.length > 1 || append)) {
    return showError('Choose one video, or one or more pictures. Videos and pictures can’t be mixed yet.');
  }

  if (videos.length) {
    const file = videos[0];
    const url = URL.createObjectURL(file);
    try {
      const v = document.createElement('video');
      v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'auto';
      v.src = url;
      await waitFor(v, 'loadeddata');
      v.play().catch(() => {});
      releaseVisual(state.visual);
      state.visual = { kind: 'video', url, el: v, w: v.videoWidth, h: v.videoHeight, name: file.name };
    } catch {
      URL.revokeObjectURL(url);
      return showError("Couldn't open that video. Try an MP4 or WebM.");
    }
  } else {
    const keep = append && state.visual?.kind === 'images' ? state.visual.items : [];
    const room = MAX_PICTURES - keep.length;
    if (room <= 0) return showError(`A slideshow can have up to ${MAX_PICTURES} pictures.`);
    const opened = (await Promise.all(images.slice(0, room).map(openImage))).filter(Boolean);
    const failed = Math.min(images.length, room) - opened.length;
    if (!opened.length) return showError("Couldn't open those pictures. Try JPG, PNG or WebP.");
    if (!append) releaseVisual(state.visual);
    state.visual = { kind: 'images', items: [...keep, ...opened] };
    if (!append) previewIndex = 0;
    else previewIndex = keep.length; // show the first newly added picture
    if (failed > 0) showError(`${failed} picture${failed > 1 ? 's' : ''} couldn't be opened and ${failed > 1 ? 'were' : 'was'} skipped.`);
    else if (images.length > room) showError(`Only the first ${room} were added: a slideshow can have up to ${MAX_PICTURES} pictures.`);
  }
  showVisual();
}

function showVisual() {
  const v = state.visual;
  const isVideo = v?.kind === 'video';
  const isImages = v?.kind === 'images' && v.items.length > 0;
  $('drop-visual').classList.toggle('hidden', isVideo || isImages);
  $('visual-info').classList.toggle('hidden', !isVideo);
  $('pictures').classList.toggle('hidden', !isImages);
  $('step-mix').classList.toggle('hidden', !isVideo);
  $('preview-empty').classList.toggle('hidden', isVideo || isImages);
  if (isVideo) {
    $('visual-kind').textContent = 'Video';
    $('visual-name').textContent = v.name;
  }
  if (isImages) renderThumbs();
  else if (!isVideo) state.visual = null;
  drawPreview();
  if (isVideo) previewLoop();
  updateReady();
}

function renderThumbs() {
  const { items } = state.visual;
  previewIndex = Math.min(previewIndex, items.length - 1);
  const list = $('thumbs');
  list.replaceChildren(...items.map((it, i) => {
    const li = document.createElement('li');
    li.className = `thumb${i === previewIndex ? ' current' : ''}`;
    const img = document.createElement('img');
    img.src = it.url;
    img.alt = `Picture ${i + 1}: ${it.name}`;
    img.title = 'Show in the preview';
    img.onclick = () => { previewIndex = i; renderThumbs(); drawPreview(); };
    const order = document.createElement('span');
    order.className = 'order';
    order.textContent = String(i + 1);
    const tools = document.createElement('div');
    tools.className = 'tools';
    const btn = (label, text, disabled, onclick, cls = '') => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = text; b.disabled = disabled; b.className = cls;
      b.setAttribute('aria-label', label); b.title = label;
      b.onclick = onclick;
      return b;
    };
    tools.append(
      btn(`Move picture ${i + 1} earlier`, '◀', i === 0, () => movePicture(i, -1)),
      btn(`Remove picture ${i + 1}`, '✕', false, () => removePicture(i), 'remove'),
      btn(`Move picture ${i + 1} later`, '▶', i === items.length - 1, () => movePicture(i, 1)),
    );
    li.append(img, order, tools);
    return li;
  }));
  updatePicturesMeta();
}

function movePicture(i, step) {
  const items = state.visual.items;
  const j = i + step;
  if (j < 0 || j >= items.length) return;
  [items[i], items[j]] = [items[j], items[i]];
  previewIndex = j;
  renderThumbs();
  drawPreview();
}

function removePicture(i) {
  const items = state.visual.items;
  URL.revokeObjectURL(items[i].url);
  items.splice(i, 1);
  if (previewIndex >= i && previewIndex > 0) previewIndex -= 1;
  showVisual();
}

/** Whether pictures change on the beat right now (chosen, and the sound has one). */
const onBeat = () => state.timing === 'beat' && !!state.beats?.found;

/** When each picture hands over to the next, in seconds into the selection. */
function slideCuts() {
  const n = state.visual?.kind === 'images' ? state.visual.items.length : 0;
  const len = trimmer.end - trimmer.start;
  return onBeat() ? beatCuts(state.beats.beats, trimmer.start, trimmer.end, n) : evenCuts(n, len);
}

function updatePicturesMeta() {
  const v = state.visual;
  if (v?.kind !== 'images') return;
  const n = v.items.length;
  const pics = `${n} picture${n > 1 ? 's' : ''}`;
  $('seg-timing').classList.toggle('hidden', n < 2);
  $('transition-row').classList.toggle('hidden', n < 2);
  const len = state.audio ? trimmer.end - trimmer.start : 0;
  let text;
  if (!(len > 0)) text = `${pics} · they share the sound you pick`;
  else if (n > 1 && state.timing === 'beat' && state.beats && !state.beats.found) text = `${pics} · no clear beat in this sound, so they change evenly (${(len / n).toFixed(1)}s each)`;
  else if (n > 1 && onBeat()) text = `${pics} · on the beat · ${state.beats.bpm} BPM`;
  else text = `${pics} · ${(len / n).toFixed(1)}s each`;
  $('pictures-meta').textContent = text;
}

bindDrop('drop-visual', 'in-visual', (files) => loadVisuals(files));
$('visual-change').onclick = () => $('in-visual').click();
$('in-more').addEventListener('change', (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (files.length) loadVisuals(files, { append: true });
});

// ------------------------------------------------------------ preview
const preview = $('preview');
const pctx = preview.getContext('2d');
function sizePreview() {
  const [W, H] = SIZES[state.format];
  const k = 720 / Math.max(W, H);
  preview.width = Math.round(W * k);
  preview.height = Math.round(H * k);
}
/** `t`: seconds into the selected sound while playing it; otherwise null. */
function drawPreview(t = null) {
  const v = state.visual;
  if (v?.kind === 'images') {
    if (t != null) {
      drawSlideshow(pctx, preview.width, preview.height, v.items, t, trimmer.end - trimmer.start, state.fit, slideCuts(), slideOpts());
    } else {
      const it = v.items[previewIndex] ?? v.items[0];
      drawFrame(pctx, preview.width, preview.height, it?.el, it?.w, it?.h, state.fit);
    }
  } else {
    drawFrame(pctx, preview.width, preview.height, v?.el, v?.w, v?.h, state.fit);
  }
  if (v) applyLook(pctx, preview.width, preview.height, state.look);
  drawText(pctx, preview.width, preview.height, textSpec());
  // Captions follow the voice while playing; otherwise show the first line so the style can be seen.
  if (state.captions) drawText(pctx, preview.width, preview.height, { ...captionSpec(), text: t != null ? captionAt(state.captions.lines, t) : state.captions.lines[0]?.text });
}

const slideOpts = () => ({ transition: state.transition, motion: state.motion === 'zoom' });
/** Captions use the text style; they move to the middle if the title is at the bottom. */
const captionSpec = () => ({ style: state.textStyle, pos: state.textPos === 'bottom' && state.text.trim() ? 'middle' : 'bottom' });
const textSpec = () => ({ text: state.text, style: state.textStyle, pos: state.textPos });
function previewLoop() {
  const v = state.visual;
  if (!v || v.kind !== 'video') return;
  drawPreview();
  requestAnimationFrame(previewLoop);
}
sizePreview();
drawPreview();

// ------------------------------------------------------------ 2. sound + trimming
const trimmer = new Trimmer({
  wrap: $('wave-wrap'), canvas: $('wave'), sel: $('sel'),
  hStart: $('h-start'), hEnd: $('h-end'), playhead: $('playhead'),
  onChange: (s, e) => {
    $('t-start').textContent = fmt(s);
    $('t-end').textContent = fmt(e);
    $('t-len').textContent = `${(e - s).toFixed(1)}s`;
    if (listening) stopListening();
    // Captions belong to the part they were made from: if the selection moves, drop them.
    const c = state.captions;
    if (c && (Math.abs(c.start - s) > 0.01 || Math.abs(c.end - e) > 0.01)) {
      clearCaptions();
      showError('You changed the selected part of the sound, so the captions were removed. Make them again for the new part.');
    }
    updateReady();
  },
});

async function loadAudio(file) {
  if (!file.type.startsWith('audio/') && !file.type.startsWith('video/')) return showError('Please choose a sound file (or a video to take the sound from).');
  let buffer;
  try {
    buffer = await getAC().decodeAudioData(await file.arrayBuffer());
  } catch {
    return showError("Couldn't read the sound in that file. Try MP3, WAV, M4A or OGG.");
  }
  if (buffer.duration < 0.5) return showError('That sound is too short (needs at least half a second).');
  stopListening();
  state.audio = state.audioOriginal = buffer;
  state.beats = detectBeats(buffer);
  state.effect = 'none';
  for (const b of $('seg-effect').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === 'none'));
  $('audio-choose').classList.add('hidden');
  $('audio-info').classList.remove('hidden');
  $('audio-name').textContent = `${file.name} · ${fmt(buffer.duration)}`;
  $('trim').classList.remove('hidden');
  clearCaptions();
  trimmer.load(buffer);
}
bindDrop('drop-audio', 'in-audio', (files) => loadAudio(files[0]));
// Change: offer both ways again (a file or a new recording); the current sound stays until replaced.
$('audio-change').onclick = () => $('audio-choose').classList.toggle('hidden');

// ------------------------------------------------------------ 2b. record a voice
const MAX_RECORD_SECONDS = 300;
let mic = null; // { stream, rec, chunks, timer, meter, cancelled }

async function startRecording() {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    return showError("This browser can't record sound. Try Chrome, Edge, Firefox or Safari.");
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (e) {
    return showError(e.name === 'NotAllowedError'
      ? 'Tunaro needs permission to use your microphone. Allow it from the icon in the address bar, then try again.'
      : "Couldn't find a microphone. Check one is connected and not used by another app.");
  }
  stopListening();
  const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };

  // Live level meter, so you can see the microphone is hearing you.
  const ac = getAC();
  await ac.resume();
  const analyser = ac.createAnalyser();
  analyser.fftSize = 1024;
  const src = ac.createMediaStreamSource(stream);
  src.connect(analyser);
  const data = new Float32Array(analyser.fftSize);
  const meter = () => {
    if (!mic) return;
    analyser.getFloatTimeDomainData(data);
    let peak = 0;
    for (const v of data) peak = Math.max(peak, Math.abs(v));
    $('rec-level').style.width = `${Math.min(100, Math.round(Math.sqrt(peak) * 100))}%`;
    mic.meter = requestAnimationFrame(meter);
  };

  const t0 = performance.now();
  mic = { stream, rec, chunks, src, cancelled: false };
  mic.timer = setInterval(() => {
    const s = (performance.now() - t0) / 1000;
    $('rec-time').textContent = fmt(s).replace(/\.\d$/, '');
    if (s >= MAX_RECORD_SECONDS) stopRecording();
  }, 200);
  rec.onstop = () => finishRecording();
  rec.start(250);
  meter();

  $('rec-time').textContent = '0:00';
  $('audio-choose').classList.add('hidden');
  $('recording').classList.remove('hidden');
  $('btn-render').disabled = true;
  $('btn-rec-stop').focus();
}

function stopRecording(cancel = false) {
  if (!mic) return;
  mic.cancelled = cancel;
  clearInterval(mic.timer);
  cancelAnimationFrame(mic.meter);
  if (mic.rec.state !== 'inactive') mic.rec.stop();
}

async function finishRecording() {
  const { stream, rec, chunks, src, cancelled } = mic;
  mic = null;
  src.disconnect();
  stream.getTracks().forEach((t) => t.stop()); // turn the microphone off
  $('recording').classList.add('hidden');
  $('rec-level').style.width = '0';
  if (cancelled || !chunks.length) {
    if (!state.audio) $('audio-choose').classList.remove('hidden');
    updateReady();
    return;
  }
  const type = (rec.mimeType || chunks[0].type || 'audio/webm').split(';')[0];
  const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
  await loadAudio(new File(chunks, `Voice recording.${ext}`, { type }));
  if (!state.audio) $('audio-choose').classList.remove('hidden');
  updateReady();
}

$('btn-record').onclick = startRecording;
$('btn-rec-stop').onclick = () => stopRecording(false);
$('btn-rec-cancel').onclick = () => stopRecording(true);

let listening = null;
function stopListening() {
  if (!listening) return;
  const { src } = listening;
  listening = null;
  try { src.stop(); } catch { /* already ended */ }
  trimmer.setPlayhead(null);
  $('btn-listen').textContent = '▶ Play selection';
  if (state.visual?.kind === 'images') drawPreview();
}
$('btn-listen').onclick = async () => {
  if (listening) return stopListening();
  const ac = getAC();
  await ac.resume();
  const src = ac.createBufferSource();
  src.buffer = state.audio;
  src.connect(ac.destination);
  const { start, end } = trimmer;
  const t0 = ac.currentTime;
  src.start(t0, start, end - start);
  listening = { src };
  $('btn-listen').textContent = '■ Stop';
  src.onended = () => { if (listening?.src === src) stopListening(); };
  const tick = () => {
    if (listening?.src !== src) return;
    const t = ac.currentTime - t0;
    trimmer.setPlayhead(start + t);
    if (state.visual?.kind === 'images') drawPreview(Math.max(0, t));
    requestAnimationFrame(tick);
  };
  tick();
};

// ------------------------------------------------------------ 3 & 4. format + mix
seg('seg-format', 'format', () => { $('frame').dataset.format = state.format; sizePreview(); drawPreview(); updateReady(); });

// ------------------------------------------------------------ templates
// Each sets several choices at once; every one stays editable afterwards.
const TEMPLATES = {
  birthday:  { format: '9:16', fit: 'fill', look: 'vivid',   text: 'Happy birthday!', textStyle: 'box',     textPos: 'bottom', timing: 'beat', transition: 'zoom',  motion: 'zoom' },
  church:    { format: '9:16', fit: 'fill', look: 'warm',    text: 'Family Week',     textStyle: 'classic', textPos: 'top',    timing: 'even', transition: 'fade',  motion: 'zoom' },
  throwback: { format: '1:1',  fit: 'fill', look: 'vintage', text: 'Throwback',       textStyle: 'classic', textPos: 'bottom', timing: 'even', transition: 'fade',  motion: 'zoom' },
  party:     { format: '9:16', fit: 'fill', look: 'vivid',   text: 'Party time!',     textStyle: 'neon',    textPos: 'middle', timing: 'beat', transition: 'slide', motion: 'still' },
  memories:  { format: '9:16', fit: 'fill', look: 'warm',    text: 'Memories',        textStyle: 'bold',    textPos: 'bottom', timing: 'even', transition: 'fade',  motion: 'zoom' },
};
const TEMPLATE_GROUPS = { format: 'seg-format', fit: 'seg-fit', look: 'seg-look', textStyle: 'seg-text-style', textPos: 'seg-text-pos',
  timing: 'seg-timing', transition: 'seg-transition', motion: 'seg-motion' };
const templateTexts = new Set(Object.values(TEMPLATES).map((t) => t.text));

/** Choose `value` in a toggle group, as if it had been tapped. */
function choose(key, value) {
  state[key] = value;
  for (const b of $(TEMPLATE_GROUPS[key]).querySelectorAll('button[data-v]')) b.setAttribute('aria-pressed', String(b.dataset.v === value));
}

$('templates').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-t]');
  if (!b) return;
  const t = TEMPLATES[b.dataset.t];
  for (const key of Object.keys(TEMPLATE_GROUPS)) choose(key, t[key]);
  // Only fill in the sample text if the box is empty or still holds another template's text.
  const box = $('text-input');
  if (!box.value.trim() || templateTexts.has(box.value.trim())) { box.value = t.text; state.text = t.text; }
  for (const x of $('templates').querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
  $('frame').dataset.format = state.format;
  sizePreview();
  updatePicturesMeta();
  drawPreview();
  updateReady();
});
seg('seg-fit', 'fit', drawPreview);
seg('seg-look', 'look', drawPreview);
// Voice effect: re-process the original sound; the trim selection stays where it is.
seg('seg-effect', 'effect', () => {
  if (!state.audioOriginal) return;
  stopListening();
  state.audio = applyEffect(state.audioOriginal, state.effect, getAC());
  trimmer.replace(state.audio);
});
seg('seg-transition', 'transition', drawPreview);
seg('seg-motion', 'motion', drawPreview);
seg('seg-text-style', 'textStyle', drawPreview);
seg('seg-text-pos', 'textPos', drawPreview);
$('text-input').addEventListener('input', (e) => { state.text = e.target.value; if (state.visual?.kind !== 'video') drawPreview(); });

// ------------------------------------------------------------ auto captions
function clearCaptions() {
  state.captions = null;
  $('captions-edit').classList.add('hidden');
  $('caption-lines').replaceChildren();
  drawPreview();
}

function showCaptions() {
  const list = $('caption-lines');
  list.replaceChildren(...state.captions.lines.map((line, i) => {
    const li = document.createElement('li');
    const time = document.createElement('time');
    time.textContent = fmt(line.start).replace(/\.\d$/, '');
    const input = document.createElement('input');
    input.value = line.text;
    input.setAttribute('aria-label', `Caption ${i + 1}, at ${time.textContent}`);
    input.addEventListener('input', () => { line.text = input.value; drawPreview(); });
    li.append(time, input);
    return li;
  }));
  $('captions-edit').classList.remove('hidden');
}

let captioning = false;
$('btn-captions').onclick = async () => {
  if (!state.audioOriginal || captioning) return;
  captioning = true;
  stopListening();
  $('btn-captions').disabled = true;
  $('captions-progress').classList.remove('hidden');
  const setP = (p) => { $('captions-bar').style.width = `${Math.round(p * 100)}%`; };
  setP(0);
  const start = trimmer.start, end = trimmer.end;
  try {
    const { transcribe } = await import('./captions.js');
    // Recognise the original voice: effects like Chipmunk confuse recognition.
    const lines = await transcribe(state.audioOriginal, start, end, {
      onStatus: (s) => { $('captions-text').textContent = s; if (s.startsWith('Listening')) setP(1); },
      onProgress: setP,
    });
    if (!lines.length) {
      showError('No speech was found in the selected part. Captions work best with a clear voice.');
    } else {
      state.captions = { lines, start, end };
      showCaptions();
      drawPreview();
    }
  } catch (e) {
    showError(`Couldn't make captions: ${e.message}. Check your internet connection (the speech model downloads once).`);
  } finally {
    captioning = false;
    $('captions-progress').classList.add('hidden');
    updateReady();
  }
};
$('btn-captions-clear').onclick = clearCaptions;
seg('seg-timing', 'timing', () => { updatePicturesMeta(); drawPreview(); });
seg('seg-mix', 'mix', () => $('mix-levels').classList.toggle('hidden', state.mix !== 'mix'));

// ------------------------------------------------------------ render
const MIME = pickMime();

function updateReady() {
  updatePicturesMeta();
  $('btn-captions').disabled = !state.audioOriginal || captioning || !!mic;
  $('captions-hint').classList.toggle('hidden', !!state.audioOriginal);
  const btn = $('btn-render'), hint = $('render-hint');
  if (!MIME) {
    btn.disabled = true;
    hint.textContent = "This browser can't record video. Try Chrome, Edge, Firefox or Safari 16+.";
    return;
  }
  const missing = [!state.visual && 'pictures or a video', !state.audio && 'a sound'].filter(Boolean);
  btn.disabled = missing.length > 0 || !!state.rendering || !!mic;
  if (missing.length) { hint.textContent = `Add ${missing.join(' and ')} to start.`; return; }
  const [W, H] = SIZES[state.format];
  const len = trimmer.end - trimmer.start;
  hint.textContent = MIME.startsWith('video/mp4')
    ? `${W}×${H} · MP4 · ${fmt(len)} · takes about ${Math.ceil(len)}s to create`
    : `${W}×${H} · ${fmt(len)} · takes about ${Math.ceil(len)}s to create, then you can convert it to MP4 for WhatsApp`;
  const pics = state.visual.kind === 'images' ? state.visual.items.length : 0;
  if (pics > 1 && len / pics < 1) {
    hint.textContent += '. Each picture shows for under a second: pick a longer part of the sound, or fewer pictures.';
  }
}

function setProgress(p) {
  const pct = Math.round(p * 100);
  $('toast-text').textContent = pct >= 100 ? 'Finishing up…' : `Processing video… ${pct}%`;
  $('toast-bar').style.width = `${pct}%`;
}

const warnLeave = (e) => { e.preventDefault(); e.returnValue = ''; };

$('btn-render').onclick = async () => {
  stopListening();
  const ctrl = new AbortController();
  state.rendering = ctrl;
  updateReady();
  setProgress(0);
  $('toast').classList.remove('hidden');
  window.addEventListener('beforeunload', warnLeave);
  try {
    const r = await render({
      visual: state.visual, audio: state.audio, start: trimmer.start, end: trimmer.end,
      format: state.format, fit: state.fit, mix: state.mix,
      cuts: state.visual.kind === 'images' ? slideCuts() : null,
      look: state.look,
      text: textSpec(),
      captions: state.captions ? { ...captionSpec(), lines: state.captions.lines } : null,
      slide: slideOpts(),
      newVol: Number($('vol-new').value), origVol: Number($('vol-orig').value),
      onProgress: setProgress, signal: ctrl.signal,
    });
    showResult(r);
  } catch (e) {
    if (e.name !== 'AbortError') showError(`Something went wrong while creating the video: ${e.message}`);
  } finally {
    window.removeEventListener('beforeunload', warnLeave);
    $('toast').classList.add('hidden');
    state.rendering = null;
    updateReady();
  }
};
$('btn-cancel').onclick = () => state.rendering?.abort();

function showResult(r, { converted = false } = {}) {
  if (state.result) URL.revokeObjectURL(state.result.url);
  const url = URL.createObjectURL(r.blob);
  // The converted copy keeps the recording's name; a new recording gets a new one.
  const base = converted && state.result?.base
    ? state.result.base
    : `tunaro-${state.format.replace(':', 'x')}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`;
  const name = `${base}.${r.ext}`;
  const file = new File([r.blob], name, { type: r.type });
  state.result = { url, file, base, render: r };
  $('result-video').src = url;
  $('btn-download').href = url;
  $('btn-download').download = name;
  $('btn-download').textContent = r.ext === 'mp4' ? 'Download MP4' : 'Download';
  const canShare = !!navigator.canShare && navigator.canShare({ files: [file] });
  $('btn-share').classList.toggle('hidden', !canShare);
  $('result-meta').textContent = `${r.width}×${r.height} · ${r.ext.toUpperCase()} · ${fmt(r.duration)} · ${(r.blob.size / 1048576).toFixed(1)} MB`;
  // WebM: offer the MP4 conversion WhatsApp needs.
  const box = $('convert');
  box.classList.toggle('hidden', r.ext !== 'webm' && !converted);
  box.classList.toggle('done', converted);
  $('btn-convert').classList.toggle('hidden', converted);
  $('convert-progress').classList.add('hidden');
  box.querySelector('p').innerHTML = converted
    ? '<b>Converted to MP4.</b> Ready for WhatsApp, Instagram and phones.'
    : '<b>WhatsApp needs MP4.</b> This browser saved the video as WebM, which WhatsApp and many phones won’t open. Convert it here: nothing is uploaded.';
  $('result').classList.remove('hidden');
  $('result').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

let converting = null;
$('btn-convert').onclick = async () => {
  const r = state.result?.render;
  if (!r || converting) return;
  const ctrl = new AbortController();
  converting = ctrl;
  $('btn-convert').disabled = true;
  $('btn-again').disabled = true;
  $('convert-progress').classList.remove('hidden');
  const setP = (p) => { $('convert-bar').style.width = `${Math.round(p * 100)}%`; $('convert-text').textContent = `Converting to MP4… ${Math.round(p * 100)}%`; };
  setP(0);
  window.addEventListener('beforeunload', warnLeave);
  try {
    const { toMp4 } = await import('./convert.js');
    const blob = await toMp4(r.blob, {
      duration: r.duration,
      signal: ctrl.signal,
      onProgress: setP,
      onStatus: (s) => { $('convert-text').textContent = s; },
    });
    showResult({ ...r, blob, type: 'video/mp4', ext: 'mp4' }, { converted: true });
  } catch (e) {
    $('convert-progress').classList.add('hidden');
    if (e.name !== 'AbortError') {
      showError(`Couldn't convert the video: ${e.message}. Check your internet connection (the converter downloads once), or open Tunaro in Chrome, which saves MP4 directly.`);
    }
  } finally {
    window.removeEventListener('beforeunload', warnLeave);
    converting = null;
    $('btn-convert').disabled = false;
    $('btn-again').disabled = false;
  }
};
$('btn-convert-cancel').onclick = () => converting?.abort();

$('btn-share').onclick = async () => {
  try {
    await navigator.share({ files: [state.result.file], title: 'Made with Tunaro' });
  } catch (e) {
    if (e.name !== 'AbortError') showError("Sharing didn't work here. Use Download instead.");
  }
};
$('btn-again').onclick = () => {
  $('result').classList.add('hidden');
  $('result-video').pause();
  window.scrollTo({ top: 0, behavior: 'smooth' });
};

updateReady();
