import { SIZES, drawFrame, drawSlideshow, evenCuts, applyLook, drawText } from './draw.js';
import { detectBeats, beatCuts } from './beats.js';
import { applyEffect } from './effects.js';
import { applyFx } from './fx.js';
import { makeBeat, STYLES } from './music.js';
import { captionAt } from './captions.js';
import { Trimmer, fmt } from './waveform.js';
import { render, pickMime, bitrates, TARGET_BYTES, scheduleSound } from './render.js';
import { openClip, Sequence, seek, totalLength, clipLength, videoElement, thumbnail } from './clips.js';
import { ClipEditor } from './clipedit.js';
import { Camera, VOICE } from './camera.js';
import { cleanStream, denoiseOn, setDenoise } from './denoise.js';

const $ = (id) => document.getElementById(id);
const state = {
  visual: null,   // one video, a slideshow or clips: see section 1
  audio: null,    // AudioBuffer used for preview and export (with any voice effect)
  audioOriginal: null, // the sound as loaded, so effects can be changed or removed
  effect: 'none',
  format: '1:1',
  fit: 'fill',
  mix: 'replace',
  timing: 'even', // slideshow: 'even' or 'beat'
  look: 'none',    // filter: see LOOKS in draw.js
  fx: 'none',      // effect: see FX in fx.js
  text: '', textStyle: 'bold', textPos: 'bottom', // optional title or message
  quality: 'whatsapp', // 'whatsapp' (under 9.5 MB) or 'full'
  transition: 'fade', motion: 'still', // slideshow: between and on each picture
  secsPerPic: 3,   // slideshow: how long each picture shows; this sets the video's length
  template: null,  // the template whose cut rhythm is in use, until the length or sound is changed
  recorded: false, // the sound was recorded here: a voice, so it never repeats
  madeBeat: null,  // { style, seed } while the sound is a made beat, so it can be remade to a new length
  captions: null,  // { lines: [{start, end, text}], start, end } for the selection they were made from
  voiceover: false, // the sound was recorded over the clips, so it starts with them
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
// state.visual is one video { kind: 'video', url, el, w, h, name }, a slideshow
// { kind: 'images', items: [{ url, el, w, h, name }] }, or clips joined one after
// another { kind: 'clips', items: [clip] } (see clips.js; filmed takes are clips too).
const MAX_PICTURES = 30;
const MAX_CLIPS = 20;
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
  else if (v.kind === 'clips') { for (const it of v.items) it.el.pause(); for (const u of v.urls) URL.revokeObjectURL(u); }
  else for (const it of v.items) URL.revokeObjectURL(it.url);
}

/** Load chosen files. `append` adds pictures to the current slideshow. */
async function loadVisuals(fileList, { append = false } = {}) {
  const files = [...fileList];
  const videos = files.filter((f) => f.type.startsWith('video/'));
  const images = files.filter((f) => f.type.startsWith('image/'));
  if (!videos.length && !images.length) return showError('Please choose pictures or a video file.');
  const kind = state.visual?.kind;
  if ((videos.length && images.length) || (append && videos.length && kind === 'images') || (append && images.length && kind !== 'images')) {
    return showError('Pictures and video clips can’t be mixed yet. Use pictures, or videos.');
  }
  // Several videos, or more videos added to one, are joined as clips.
  // Videos open as clips, even one, so they can be trimmed and set the video's length.
  if (videos.length) return addClips(videos);

  {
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

/** Adds videos (chosen or filmed) to the end of the clips; one plain video becomes the first clip. */
async function addClips(files, { filmed = false } = {}) {
  stopClips();
  let keep = [];
  if (state.visual?.kind === 'clips') keep = state.visual.items;
  else if (state.visual?.kind === 'video') keep = [videoAsClip(state.visual)];
  const room = MAX_CLIPS - keep.length;
  if (room <= 0) return showError(`You can join up to ${MAX_CLIPS} clips.`);
  const opened = [];
  for (const f of files.slice(0, room)) { const c = await openClip(f); if (c) opened.push(c); }
  const failed = Math.min(files.length, room) - opened.length;
  if (!opened.length) return showError("Couldn't open that video. Try an MP4 or WebM.");
  if (!keep.length) releaseVisual(state.visual);
  const first = !keep.length || state.visual?.kind !== 'clips';
  if (first) history.length = 0; else saveUndo();
  const urls = first ? new Set(keep.map((c) => c.url)) : state.visual.urls;
  for (const c of opened) urls.add(c.url);
  state.visual = { kind: 'clips', items: [...keep, ...opened], urls };
  previewIndex = keep.length;
  if (first) clipLevels(filmed);
  if (failed > 0) showError(`${failed} video${failed > 1 ? 's' : ''} couldn't be opened and ${failed > 1 ? 'were' : 'was'} skipped.`);
  else if (files.length > room) showError(`Only the first ${room} were added: you can join up to ${MAX_CLIPS} clips.`);
  showVisual();
}

/** The single video already loaded, as a clip, so more can be joined after it. */
function videoAsClip(v) {
  v.el.pause();
  v.el.loop = false;
  const duration = Number.isFinite(v.el.duration) ? v.el.duration : 0;
  const c = document.createElement('canvas');
  const k = 240 / Math.max(v.w, v.h);
  c.width = Math.round(v.w * k); c.height = Math.round(v.h * k);
  c.getContext('2d').drawImage(v.el, 0, 0, c.width, c.height);
  return { url: v.url, el: v.el, w: v.w, h: v.h, name: v.name, duration, in: 0, out: duration, thumb: c.toDataURL('image/jpeg', 0.7) };
}

/** Clips usually carry talking, so keep their sound full and any added sound underneath; and keep vlogs sharp. */
function clipLevels(filmed) {
  $('vol-orig').value = '1';
  $('vol-new').value = '0.35';
  if (filmed) setQuality('full');
}

function setQuality(q) {
  state.quality = q;
  for (const b of $('seg-quality').querySelectorAll('button[data-v]')) b.setAttribute('aria-pressed', String(b.dataset.v === q));
  updateReady();
}

function renderClips() {
  const { items } = state.visual;
  previewIndex = Math.min(previewIndex, items.length - 1);
  $('clip-list').replaceChildren(...items.map((c, i) => {
    const li = document.createElement('li');
    li.className = `thumb${i === previewIndex ? ' current' : ''}`;
    const img = document.createElement('img');
    img.src = c.thumb;
    img.alt = `Clip ${i + 1}: ${c.name}`;
    img.title = 'Show in the preview';
    img.onclick = () => showClip(i);
    const order = document.createElement('span');
    order.className = 'order';
    order.textContent = String(i + 1);
    const len = document.createElement('span');
    len.className = 'len';
    len.textContent = fmt(clipLength(c)).replace(/\.\d$/, '');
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
      btn(`Move clip ${i + 1} earlier`, '◀', i === 0, () => moveClip(i, -1)),
      btn(`Remove clip ${i + 1}`, '✕', false, () => removeClip(i), 'remove'),
      btn(`Move clip ${i + 1} later`, '▶', i === items.length - 1, () => moveClip(i, 1)),
    );
    li.append(img, order, len, tools);
    return li;
  }));
  const n = items.length, total = totalLength(items);
  $('clips-meta').textContent = `${n} clip${n > 1 ? 's' : ''} · ${fmt(total).replace(/\.\d$/, '')} in total`;
  $('clip-edit-title').textContent = `Clip ${previewIndex + 1} of ${n}`;
  $('btn-undo').disabled = !history.length;
  if (editor.clip !== items[previewIndex]) editor.load(items[previewIndex]);
}

// Undo: every change to the clips saves the list as it was.
const history = [];
function saveUndo() {
  history.push({ items: state.visual.items.map((c) => ({ ...c })), index: previewIndex });
  if (history.length > 50) history.shift();
  $('btn-undo').disabled = false;
}
function undo() {
  const last = history.pop();
  if (!last || state.visual?.kind !== 'clips') return;
  stopClips();
  state.visual.items = last.items;
  previewIndex = last.index;
  editor.clip = null; // reload, the clip's start and end may have changed
  renderClips();
  showClip(previewIndex);
  updateReady();
}
$('btn-undo').onclick = undo;

// Trimming and cutting the selected clip.
let scrubbing = false, scrubTo = null;
async function scrub(t) {
  // Seek the preview to `t`; while a seek is running, remember only the latest request.
  scrubTo = t;
  if (scrubbing) return;
  scrubbing = true;
  while (scrubTo != null) {
    const want = scrubTo;
    scrubTo = null;
    const c = state.visual?.items?.[previewIndex];
    if (!c) break;
    await seek(c.el, want);
    drawPreview();
  }
  scrubbing = false;
}
const editor = new ClipEditor({
  wrap: $('strip-wrap'), strip: $('strip'), sel: $('clip-sel'), hStart: $('c-start'), hEnd: $('c-end'),
  head: $('clip-head'), times: $('clip-times'),
  onBegin: () => { stopClips(); saveUndo(); },
  onChange: () => { renderClips(); updateReady(); },
  onScrub: (t) => { stopClips(); scrub(t); },
});

async function cutHere() {
  stopClips();
  const t = editor.cutPoint;
  if (t == null) return showError('Tap the strip to pick a moment inside the clip, then press Cut here.');
  const items = state.visual.items;
  const i = previewIndex, c = items[i];
  saveUndo();
  const second = { ...c, in: t, el: await videoElement(c.url) };
  await seek(second.el, t);
  second.thumb = thumbnail(second.el, c.w, c.h);
  items.splice(i, 1, { ...c, out: t }, second);
  previewIndex = i + 1; // carry on from the second part: cut again, or remove it with ✕
  renderClips();
  showClip(previewIndex);
  updateReady();
}
$('btn-cut').onclick = cutHere;

// Playing just the selected clip, with the playhead following.
let clipSolo = null;
async function playClip() {
  if (clipSolo) return stopClips();
  stopClips();
  stopListening();
  const c = state.visual.items[previewIndex];
  const from = editor.t < c.out - 0.1 ? editor.t : c.in;
  await seek(c.el, from);
  c.el.muted = false;
  c.el.volume = Number($('vol-orig').value);
  await c.el.play();
  clipSolo = { c };
  $('btn-clip-play').textContent = '■ Stop';
  const tick = () => {
    if (clipSolo?.c !== c) return;
    if (c.el.ended || c.el.currentTime >= c.out - 0.02) return stopClips();
    editor.setHead(c.el.currentTime);
    drawPreview();
    clipSolo.raf = requestAnimationFrame(tick);
  };
  tick();
}
$('btn-clip-play').onclick = playClip;

async function showClip(i) {
  stopClips();
  previewIndex = i;
  renderClips();
  const c = state.visual.items[i];
  editor.setHead(c.in);
  await seek(c.el, c.in);
  drawPreview();
}

function moveClip(i, step) {
  stopClips();
  const items = state.visual.items;
  const j = i + step;
  if (j < 0 || j >= items.length) return;
  saveUndo();
  [items[i], items[j]] = [items[j], items[i]];
  previewIndex = j;
  renderClips();
  drawPreview();
  updateReady();
}

function removeClip(i) {
  stopClips();
  const items = state.visual.items;
  if (items.length === 1) {
    // The last clip: start again from the beginning (nothing left to undo into).
    releaseVisual(state.visual);
    state.visual = null;
    history.length = 0;
    return showVisual();
  }
  saveUndo();
  items[i].el.pause();
  items.splice(i, 1);
  if (previewIndex >= i && previewIndex > 0) previewIndex -= 1;
  if (!items.length) state.visual = null;
  showVisual();
}

// Playing the clips in the preview, with their own sound and any added sound.
let clipPlay = null; // { seq, srcs, raf }
async function playClips() {
  if (clipPlay) return stopClips();
  stopListening();
  const items = state.visual.items;
  const seq = new Sequence(items);
  clipPlay = { seq, src: null };
  $('btn-play-clips').textContent = '■ Stop';
  $('btn-clip-play').textContent = '▶ Play clip';
  await seq.prepare();
  if (clipPlay?.seq !== seq) return;
  for (const c of items) { c.el.muted = false; c.el.volume = Number($('vol-orig').value); }
  await seq.start();
  if (state.audio) {
    const ac = getAC();
    await ac.resume();
    clipPlay.srcs = scheduleSound(ac, state.audio, ac.destination, ac.currentTime, trimmer.start, seq.length,
      { loop: loopSound(), vol: Number($('vol-new').value) });
  }
  const tick = () => {
    if (clipPlay?.seq !== seq) return;
    seq.tick();
    if (seq.done) return stopClips();
    drawPreview(seq.elapsed);
    clipPlay.raf = requestAnimationFrame(tick);
  };
  tick();
}

function stopClips() {
  if (clipSolo) {
    const { c, raf } = clipSolo;
    clipSolo = null;
    cancelAnimationFrame(raf);
    c.el.pause();
    c.el.muted = true;
    $('btn-clip-play').textContent = '▶ Play clip';
    drawPreview();
  }
  if (!clipPlay) return;
  const { seq, srcs = [], raf } = clipPlay;
  clipPlay = null;
  cancelAnimationFrame(raf);
  seq.stop();
  for (const src of srcs) { try { src.stop(); } catch { /* already ended */ } }
  for (const c of seq.parts) c.el.muted = true;
  $('btn-play-clips').textContent = '▶ Play all';
  if (state.visual?.kind === 'clips') showClip(previewIndex);
}

function showVisual() {
  const v = state.visual;
  const isVideo = v?.kind === 'video';
  const isImages = v?.kind === 'images' && v.items.length > 0;
  const isClips = v?.kind === 'clips' && v.items.length > 0;
  $('visual-choose').classList.toggle('hidden', isVideo || isImages || isClips);
  $('visual-info').classList.toggle('hidden', !isVideo);
  $('pictures').classList.toggle('hidden', !isImages);
  $('clips').classList.toggle('hidden', !isClips);
  $('step-mix').classList.toggle('hidden', !isVideo && !isClips);
  $('preview-empty').classList.toggle('hidden', isVideo || isImages || isClips);
  showMixStep(isClips);
  if (isVideo) {
    $('visual-kind').textContent = 'Video';
    $('visual-name').textContent = v.name;
  }
  if (isImages) renderThumbs();
  else if (isClips) renderClips();
  else if (!isVideo) state.visual = null;
  drawPreview();
  if (isVideo) previewLoop();
  startFx();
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

/** The pictures in slideshow order; a template with more slots than pictures repeats them. */
function slideItems() {
  const items = state.visual?.kind === 'images' ? state.visual.items : [];
  const slots = state.template ? TEMPLATES[state.template].slots : 0;
  if (!items.length || items.length >= slots) return items;
  return Array.from({ length: slots }, (_, i) => items[i % items.length]);
}

/** Length of the finished video, set by the pictures or clips; null without them. */
function videoLength() {
  const v = state.visual;
  if (v?.kind === 'clips') return totalLength(v.items) || null;
  if (v?.kind === 'images') return slideItems().length * state.secsPerPic || null;
  if (v?.kind === 'video') return Number.isFinite(v.el.duration) ? v.el.duration : null;
  return null;
}

/** When each picture hands over to the next, in seconds into the video. */
function slideCuts() {
  const n = slideItems().length;
  const len = videoLength() ?? 0;
  return onBeat() ? beatCuts(state.beats.beats, trimmer.start, trimmer.start + len, n) : evenCuts(n, len);
}

function updatePicturesMeta() {
  const v = state.visual;
  if (v?.kind !== 'images') return;
  const n = v.items.length;
  const pics = `${n} picture${n > 1 ? 's' : ''}`;
  $('seg-timing').classList.toggle('hidden', n < 2);
  $('transition-row').classList.toggle('hidden', n < 2);
  const slots = slideItems().length;
  const len = fmt(Math.round(videoLength() ?? 0)).replace(/\.\d$/, '');
  let text = slots > n ? `${pics} in ${slots} slots · ${len}` : `${pics} · ${len}`;
  if (n > 1 && state.timing === 'beat' && state.beats && !state.beats.found) text += ' · no clear beat in this sound, so they change evenly';
  else if (n > 1 && onBeat()) text += ` · on the beat · ${state.beats.bpm} BPM`;
  $('pictures-meta').textContent = text;
  $('spp').value = String(state.secsPerPic);
  $('spp-val').textContent = `${+state.secsPerPic.toFixed(1)}s`;
}

bindDrop('drop-visual', 'in-visual', (files) => loadVisuals(files));
$('visual-change').onclick = () => $('in-visual').click();
$('visual-join').onclick = () => $('in-more-clips').click();
$('in-more-clips').addEventListener('change', (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (files.length) loadVisuals(files, { append: true });
});
$('btn-play-clips').onclick = playClips;

/** Step 5: one video chooses replace or mix; clips always keep their sound, with a level for each. */
function showMixStep(isClips) {
  $('mix-title').textContent = isClips ? 'Sound levels' : 'Original video audio';
  $('seg-mix').classList.toggle('hidden', isClips);
  $('mix-levels').classList.toggle('hidden', !isClips && state.mix !== 'mix');
  $('vol-new-row').classList.toggle('hidden', isClips && !state.audio);
  $('vol-new-label').textContent = isClips ? (state.voiceover ? 'Voiceover' : 'Added sound') : 'New sound';
  $('vol-orig-label').textContent = isClips ? 'Clips’ own sound' : 'Original audio';
}

// ------------------------------------------------------------ 1b. film with the camera
let cam = null, camTimer = null, takes = 0;
async function openCamera() {
  if (!Camera.supported()) return showError("This browser can't use the camera. Try Chrome, Edge, Firefox or Safari.");
  if (state.visual?.kind === 'images') return showError('Pictures and video clips can’t be mixed yet. Remove the pictures first to film clips.');
  stopClips();
  stopListening();
  cam = new Camera($('cam-view'));
  takes = 0;
  $('cam-takes').textContent = '';
  $('camera').showModal();
  try {
    cam.denoise = denoiseOn();
    if (!(await cam.open())) denoiseFailed();
    $('cam-size').textContent = cam.size;
  } catch (e) {
    closeCamera();
    showError(e.name === 'NotAllowedError'
      ? 'Tunaro needs permission to use your camera and microphone. Allow them from the icon in the address bar, then try again.'
      : "Couldn't start the camera. Check it isn't being used by another app.");
  }
}

async function toggleTake() {
  if (!cam?.stream) return;
  const btn = $('cam-rec');
  if (!cam.recording) {
    cam.start();
    btn.classList.add('on');
    btn.setAttribute('aria-label', 'Stop recording');
    $('cam-flip').disabled = true;
    const t0 = performance.now();
    $('cam-clock').textContent = '0:00';
    $('cam-time').classList.remove('hidden');
    camTimer = setInterval(() => { $('cam-clock').textContent = fmt((performance.now() - t0) / 1000).replace(/\.\d$/, ''); }, 250);
    return;
  }
  await endTake();
}

/** Stops the current take and adds it to the clips. */
async function endTake() {
  clearInterval(camTimer);
  $('cam-time').classList.add('hidden');
  $('cam-rec').classList.remove('on');
  $('cam-rec').setAttribute('aria-label', 'Start recording');
  $('cam-flip').disabled = false;
  const file = await cam.stop(`Clip ${(state.visual?.kind === 'clips' ? state.visual.items.length : 0) + 1}`);
  if (!file) return;
  takes += 1;
  $('cam-takes').textContent = `${takes} clip${takes > 1 ? 's' : ''} added`;
  await addClips([file], { filmed: true });
}

async function closeCamera() {
  if (cam?.recording) await endTake();
  clearInterval(camTimer);
  cam?.close();
  cam = null;
  if ($('camera').open) $('camera').close();
}

$('btn-film').onclick = openCamera;
$('btn-film-more').onclick = openCamera;
$('cam-rec').onclick = toggleTake;
$('cam-flip').onclick = async () => {
  try { if (!(await cam?.flip())) denoiseFailed(); $('cam-size').textContent = cam.size; } catch { showError('This device has only one camera.'); }
};

// Strong noise removal: one choice for the camera and the microphone, remembered on this device.
function showDenoise() { for (const box of document.querySelectorAll('.denoise-toggle')) box.checked = denoiseOn(); }
function denoiseFailed() {
  setDenoise(false);
  showDenoise();
  showError('Strong noise removal couldn’t load (check your internet connection). Recording with the browser’s own noise suppression instead.');
}
for (const box of document.querySelectorAll('.denoise-toggle')) {
  box.addEventListener('change', async () => {
    setDenoise(box.checked);
    showDenoise();
    if (cam?.stream && !cam.recording && !(await cam.setDenoise(box.checked))) denoiseFailed();
  });
}
showDenoise();
$('cam-done').onclick = closeCamera;
$('camera').addEventListener('cancel', (e) => { e.preventDefault(); closeCamera(); });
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
      drawSlideshow(pctx, preview.width, preview.height, slideItems(), t, videoLength(), state.fit, slideCuts(), slideOpts());
    } else {
      const it = v.items[previewIndex] ?? v.items[0];
      drawFrame(pctx, preview.width, preview.height, it?.el, it?.w, it?.h, state.fit);
    }
  } else if (v?.kind === 'clips') {
    const seq = clipPlay?.seq ?? mic?.seq; // playing, or recording a voiceover
    const c = seq ? seq.current : v.items[previewIndex] ?? v.items[0];
    drawFrame(pctx, preview.width, preview.height, c?.el, c?.w, c?.h, state.fit);
  } else {
    drawFrame(pctx, preview.width, preview.height, v?.el, v?.w, v?.h, state.fit);
  }
  if (v) applyLook(pctx, preview.width, preview.height, state.look);
  if (v) applyFx(pctx, preview.width, preview.height, state.fx, t ?? performance.now() / 1000, t != null ? fxBeats() : null);
  drawText(pctx, preview.width, preview.height, textSpec());
  // Captions follow the voice while playing; otherwise show the first line so the style can be seen.
  if (state.captions) drawText(pctx, preview.width, preview.height, { ...captionSpec(), text: t != null ? captionAt(state.captions.lines, t) : state.captions.lines[0]?.text });
}

/** Beat times on the video's clock (seconds into the selection), or null for a steady pulse. */
const fxBeats = () => (state.beats?.found ? state.beats.beats.map((b) => b - trimmer.start).filter((b) => b > -0.05) : null);

// Effects move even while nothing plays, so the preview shows what they do.
let fxRunning = false;
function fxLoop() {
  const v = state.visual;
  if (state.fx === 'none' || !v) { fxRunning = false; return; }
  const busy = listening || clipPlay || mic || state.rendering || v.kind === 'video';
  if (!busy) drawPreview();
  requestAnimationFrame(fxLoop);
}
function startFx() {
  if (fxRunning) return;
  fxRunning = true;
  requestAnimationFrame(fxLoop);
}
function updateFxHint() {
  const b = state.beats;
  $('fx-hint').textContent = state.fx === 'none' ? ''
    : b?.found ? `Hits on the beat of your sound · ${b.bpm} BPM`
    : state.audio ? 'No clear beat in this sound, so it keeps a steady rhythm'
    : 'Hits on the beat once you add a sound';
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

async function loadAudio(file, { recorded = false } = {}) {
  if (!file.type.startsWith('audio/') && !file.type.startsWith('video/')) return showError('Please choose a sound file (or a video to take the sound from).');
  let buffer;
  try {
    buffer = await getAC().decodeAudioData(await file.arrayBuffer());
  } catch {
    return showError("Couldn't read the sound in that file. Try MP3, WAV, M4A or OGG.");
  }
  if (buffer.duration < 0.5) return showError('That sound is too short (needs at least half a second).');
  leaveTemplate();
  state.madeBeat = null;
  state.recorded = recorded;
  useSound(buffer, `${file.name} · ${fmt(buffer.duration)}`, detectBeats(buffer));
}

/** Make `buffer` the sound. `beats`: from detectBeats, or exact for a made beat. */
function useSound(buffer, name, beats) {
  stopListening();
  state.voiceover = false;
  state.audio = state.audioOriginal = buffer;
  state.beats = beats;
  updateFxHint();
  state.effect = 'none';
  for (const b of $('seg-effect').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === 'none'));
  $('audio-choose').classList.add('hidden');
  $('audio-info').classList.remove('hidden');
  $('audio-name').textContent = name;
  $('trim').classList.remove('hidden');
  clearCaptions();
  trimmer.load(buffer);
  showMixStep(state.visual?.kind === 'clips');
}
bindDrop('drop-audio', 'in-audio', (files) => loadAudio(files[0]));

// Made beats: every tap makes a new version in that style, as long as the video.
const DEFAULT_BEAT_LEN = 30; // before there are pictures or clips to set the length
let making = 0;

/** Make a beat and use it as the sound. `opts.bpm` fixes the tempo (templates). */
function beatBusy(text) {
  for (const x of $('beat-styles').querySelectorAll('button')) x.disabled = !!text;
  $('beat-status').textContent = text;
}

async function useBeat(style, seed, opts = {}, label = `${STYLES[style].label} beat`) {
  const me = ++making;
  // the beat being replaced must not be remade to the new length meanwhile
  clearTimeout(remakeTimer);
  state.madeBeat = null;
  beatBusy(`Making a ${STYLES[style].label} beat…`);
  try {
    const len = videoLength() ?? DEFAULT_BEAT_LEN;
    const { buffer, bpm, beats } = await makeBeat(style, len, seed, opts);
    if (me !== making) return; // a newer beat was asked for meanwhile
    useSound(buffer, `${label} · ${bpm} BPM`, { found: true, bpm, beats });
    state.madeBeat = { style, seed, opts, label };
    state.recorded = false;
    updateReady();
  } catch (err) {
    showError(`Couldn't make the beat: ${err.message}`);
  } finally {
    if (me === making) beatBusy('');
  }
}

/** The video's length changed: make the same beat again at the new length, so it ends with the video. */
async function remakeBeat() {
  const mb = state.madeBeat, len = videoLength();
  if (!mb || !len) return;
  const me = ++making;
  beatBusy('Fitting the beat to the new length…');
  try {
    const { buffer, bpm, beats } = await makeBeat(mb.style, len, mb.seed, mb.opts);
    if (me !== making || state.madeBeat !== mb) return;
    stopListening();
    stopClips();
    state.audioOriginal = buffer;
    state.audio = state.effect === 'none' ? buffer : applyEffect(buffer, state.effect, getAC());
    state.beats = { found: true, bpm, beats };
    clearCaptions();
    trimmer.replace(state.audio);
    trimmer.set(0, len);
    updateFxHint();
    updateReady();
    drawPreview();
  } catch (err) {
    showError(`Couldn't fit the beat: ${err.message}`);
  } finally {
    if (me === making) beatBusy('');
  }
}

$('beat-styles').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-style]');
  if (!b || b.disabled) return;
  let style = b.dataset.style;
  if (style === 'random') style = Object.keys(STYLES)[Math.floor(Math.random() * Object.keys(STYLES).length)];
  leaveTemplate();
  useBeat(style, Date.now());
});
// Change: offer both ways again (a file or a new recording); the current sound stays until replaced.
$('audio-change').onclick = () => $('audio-choose').classList.toggle('hidden');

// ------------------------------------------------------------ 2b. record a voice
const MAX_RECORD_SECONDS = 300;
let mic = null; // { stream, rec, chunks, timer, meter, cancelled }

/** `over`: record while the clips play, for a voiceover that lines up with them. */
async function startRecording(over = false) {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    return showError("This browser can't record sound. Try Chrome, Edge, Firefox or Safari.");
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: VOICE });
  } catch (e) {
    return showError(e.name === 'NotAllowedError'
      ? 'Tunaro needs permission to use your microphone. Allow it from the icon in the address bar, then try again.'
      : "Couldn't find a microphone. Check one is connected and not used by another app.");
  }
  stopListening();
  stopClips();
  // Strong noise removal: record the cleaned sound; the raw microphone is stopped afterwards.
  let clean = null;
  if (denoiseOn()) {
    try { clean = await cleanStream(stream); } catch { denoiseFailed(); }
  }
  const raw = stream;
  if (clean) stream = clean.stream;
  let seq = null;
  if (over) {
    // The clips play muted, so the microphone doesn't record their sound a second time.
    seq = new Sequence(state.visual.items);
    await seq.prepare();
    for (const c of state.visual.items) c.el.muted = true;
  }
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
    if (mic.seq) {
      mic.seq.tick();
      if (mic.seq.done) return stopRecording();
      drawPreview(mic.seq.elapsed);
    }
    mic.meter = requestAnimationFrame(meter);
  };

  const t0 = performance.now();
  mic = { stream, raw, clean, rec, chunks, src, seq, cancelled: false };
  mic.timer = setInterval(() => {
    const s = (performance.now() - t0) / 1000;
    $('rec-time').textContent = fmt(s).replace(/\.\d$/, '');
    if (s >= (seq ? seq.length + 1 : MAX_RECORD_SECONDS)) stopRecording();
  }, 200);
  rec.onstop = () => finishRecording();
  rec.start(250);
  if (seq) await seq.start();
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
  mic.seq?.stop();
  clearInterval(mic.timer);
  cancelAnimationFrame(mic.meter);
  if (mic.rec.state !== 'inactive') mic.rec.stop();
}

async function finishRecording() {
  const { stream, raw, clean, rec, chunks, src, seq, cancelled } = mic;
  mic = null;
  clean?.close();
  raw.getTracks().forEach((t) => t.stop());
  if (seq && state.visual?.kind === 'clips') showClip(previewIndex);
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
  await loadAudio(new File(chunks, `${seq ? 'Voiceover' : 'Voice recording'}.${ext}`, { type }), { recorded: true });
  if (seq && state.audio) {
    // Use all of it from the start, so it stays in step with the clips; the voice leads.
    state.voiceover = true;
    trimmer.set(0, state.audio.duration);
    $('vol-new').value = '1';
    $('vol-orig').value = '0.2';
    showMixStep(true);
  }
  if (!state.audio) $('audio-choose').classList.remove('hidden');
  updateReady();
}

$('btn-record').onclick = () => startRecording(false);
$('btn-voiceover').onclick = () => startRecording(true);
$('btn-rec-stop').onclick = () => stopRecording(false);
$('btn-rec-cancel').onclick = () => stopRecording(true);

let listening = null;
function stopListening() {
  if (!listening) return;
  const { srcs } = listening;
  listening = null;
  for (const src of srcs) { try { src.stop(); } catch { /* already ended */ } }
  trimmer.setPlayhead(null);
  $('btn-listen').textContent = '▶ Play selection';
  if (state.visual?.kind === 'images') drawPreview();
}
$('btn-listen').onclick = async () => {
  if (listening) return stopListening();
  const ac = getAC();
  await ac.resume();
  const { start } = trimmer;
  const len = videoLength() ?? trimmer.end - trimmer.start;
  const t0 = ac.currentTime;
  const me = { srcs: scheduleSound(ac, state.audio, ac.destination, t0, start, len, { loop: loopSound() }) };
  listening = me;
  $('btn-listen').textContent = '■ Stop';
  const tick = () => {
    if (listening !== me) return;
    const t = ac.currentTime - t0;
    if (t >= len) return stopListening();
    trimmer.setPlayhead(start + (t % (state.audio.duration - start)));
    if (state.visual?.kind === 'images') drawPreview(Math.max(0, t));
    requestAnimationFrame(tick);
  };
  tick();
};

// ------------------------------------------------------------ 3 & 4. format + mix
seg('seg-format', 'format', () => { $('frame').dataset.format = state.format; sizePreview(); drawPreview(); updateReady(); });

// ------------------------------------------------------------ templates
// Each sets several choices at once; every one stays editable afterwards.
// Like a sample edit, each also brings its own beat (same every time: fixed
// seed and tempo) and cut rhythm: a picture every `every` beats, in `slots`
// slots. Fewer pictures repeat to fill the slots; more get extra slots.
const TEMPLATES = {
  birthday:  { format: '9:16', fit: 'fill', look: 'vivid',   text: 'Happy birthday!', textStyle: 'box',     textPos: 'bottom', timing: 'beat', transition: 'zoom',  motion: 'zoom',  fx: 'leaks',
               beat: { style: 'celebration', bpm: 120, seed: 7 },  every: 2, slots: 10 },
  church:    { format: '9:16', fit: 'fill', look: 'warm',    text: 'Family Week',     textStyle: 'classic', textPos: 'top',    timing: 'beat', transition: 'fade',  motion: 'zoom',  fx: 'none',
               beat: { style: 'praise', bpm: 120, seed: 3 },       every: 4, slots: 8 },
  throwback: { format: '1:1',  fit: 'fill', look: 'vintage', text: 'Throwback',       textStyle: 'classic', textPos: 'bottom', timing: 'beat', transition: 'fade',  motion: 'zoom',  fx: 'vhs',
               beat: { style: 'lofi', bpm: 80, seed: 11 },         every: 4, slots: 6 },
  party:     { format: '9:16', fit: 'fill', look: 'vivid',   text: 'Party time!',     textStyle: 'neon',    textPos: 'middle', timing: 'beat', transition: 'slide', motion: 'still', fx: 'punch',
               beat: { style: 'afrobeats', bpm: 104, seed: 5 },    every: 2, slots: 12 },
  memories:  { format: '9:16', fit: 'fill', look: 'warm',    text: 'Memories',        textStyle: 'bold',    textPos: 'bottom', timing: 'beat', transition: 'fade',  motion: 'zoom',  fx: 'leaks',
               beat: { style: 'chill', bpm: 92, seed: 2 },         every: 4, slots: 6 },
};
const TEMPLATE_GROUPS = { format: 'seg-format', fit: 'seg-fit', look: 'seg-look', textStyle: 'seg-text-style', textPos: 'seg-text-pos',
  timing: 'seg-timing', transition: 'seg-transition', motion: 'seg-motion', fx: 'seg-fx' };
const templateTexts = new Set(Object.values(TEMPLATES).map((t) => t.text));

/** Back to free editing: the length and sound are yours again, the other choices stay. */
function leaveTemplate() {
  if (!state.template) return;
  state.template = null;
  for (const x of $('templates').querySelectorAll('button')) x.setAttribute('aria-pressed', 'false');
}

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
  state.template = b.dataset.t;
  state.secsPerPic = (t.every * 60) / t.beat.bpm;
  // The template's beat, unless you've chosen a song or recorded a voice yourself.
  if (!state.audio || state.madeBeat) {
    useBeat(t.beat.style, t.beat.seed, { bpm: t.beat.bpm }, `${b.lastChild.textContent.trim()} template beat`);
  }
  $('frame').dataset.format = state.format;
  sizePreview();
  updatePicturesMeta();
  updateFxHint();
  startFx();
  drawPreview();
  updateReady();
});
seg('seg-fit', 'fit', drawPreview);
seg('seg-quality', 'quality', () => updateReady());
seg('seg-look', 'look', drawPreview);
seg('seg-fx', 'fx', () => { updateFxHint(); startFx(); drawPreview(); });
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
seg('seg-mix', 'mix', () => showMixStep(false));

// ------------------------------------------------------------ length
// The pictures or clips set the video's length; the sound fits around it.

/**
 * Music repeats to fill a longer video; a voice plays once. Speech often has a
 * faint pulse (beat clarity about 2 to 3), so only a strong one (made beats
 * and songs measure 3.7 and up) counts as music, and recordings never do.
 */
const MUSIC_CLARITY = 3.5;
const loopSound = () => !!state.madeBeat || (!state.recorded && (state.beats?.clarity ?? 0) > MUSIC_CLARITY);

let windowLen = null, remakeTimer = null;
function syncSound() {
  const len = videoLength();
  if (!state.audio) return;
  const win = len ? Math.min(len, state.audio.duration) : null;
  if (win !== windowLen) {
    windowLen = win;
    trimmer.setWindow(win);
  }
  $('trim-hint').textContent = len
    ? `The video is ${fmt(len)} long. Drag to choose which part of the sound plays.`
    : 'Drag the handles to pick the part you want. Drag the middle to move it.';
  // A made beat is remade to the new length, so it ends with the video.
  if (state.madeBeat && len && Math.abs(state.audio.duration - len) > 0.05) {
    clearTimeout(remakeTimer);
    remakeTimer = setTimeout(() => remakeBeat(), 400);
  }
  // A voice longer than the video would be cut off: say so, and offer to fit the pictures to it.
  const rest = state.audio.duration - trimmer.start;
  const cut = len && !loopSound() && !state.madeBeat && rest > len + 0.5;
  $('fit-note').classList.toggle('hidden', !cut);
  if (cut) {
    const pics = state.visual.kind === 'images';
    $('fit-text').textContent = `Your sound is ${fmt(rest)} but the video is ${fmt(len)}, so it will be cut off.${pics ? '' : ' Add clips, or use a shorter sound.'}`;
    $('btn-fit').classList.toggle('hidden', !pics);
  }
}

$('spp').addEventListener('input', (e) => {
  state.secsPerPic = Number(e.target.value);
  updateReady();
  drawPreview();
});
$('btn-fit').onclick = () => {
  const n = slideItems().length;
  if (!n || !state.audio) return;
  state.secsPerPic = Math.max(1, (state.audio.duration - trimmer.start) / n);
  leaveTemplate();
  updateReady();
  drawPreview();
};

// ------------------------------------------------------------ render
const MIME = pickMime();

function updateReady() {
  syncSound();
  updatePicturesMeta();
  $('btn-captions').disabled = !state.audioOriginal || captioning || !!mic;
  $('captions-hint').classList.toggle('hidden', !!state.audioOriginal);
  const btn = $('btn-render'), hint = $('render-hint');
  if (!MIME) {
    btn.disabled = true;
    hint.textContent = "This browser can't record video. Try Chrome, Edge, Firefox or Safari 16+.";
    return;
  }
  const isClips = state.visual?.kind === 'clips';
  $('sound-opt').classList.toggle('hidden', !isClips);
  // With clips, the voiceover is the main way to add a voice.
  $('btn-voiceover').classList.toggle('hidden', !isClips);
  $('voiceover-hint').classList.toggle('hidden', !isClips);
  $('btn-record').classList.toggle('hidden', isClips);
  $('btn-voiceover').disabled = !!mic || !!state.rendering;
  const missing = [!state.visual && 'pictures or a video', !state.audio && !isClips && 'a sound'].filter(Boolean);
  btn.disabled = missing.length > 0 || !!state.rendering || !!mic;
  if (missing.length) { hint.textContent = `Add ${missing.join(' and ')} to start.`; return; }
  const [W, H] = SIZES[state.format];
  const len = videoLength() ?? trimmer.end - trimmer.start;
  const bps = bitrates(state.quality, len, W, H);
  const mb = ((bps.video + bps.audio) * len) / 8 / 1048576;
  const size = state.quality === 'full' ? `about ${Math.max(1, Math.round(mb))} MB` : 'under 9.5 MB';
  hint.textContent = MIME.startsWith('video/mp4')
    ? `${W}×${H} · MP4 · ${fmt(len)} · ${size} · takes about ${Math.ceil(len)}s to create`
    : `${W}×${H} · ${fmt(len)} · ${size} · takes about ${Math.ceil(len)}s to create, then you can convert it to MP4 for WhatsApp`;
  if (state.quality === 'full' && mb * 1048576 > TARGET_BYTES) hint.textContent += '. Too big for WhatsApp Status: choose WhatsApp size for that.';
  else if (state.quality === 'whatsapp' && len > 60) hint.textContent += '. For a sharper long video, choose Full quality.';
  const pics = state.visual.kind === 'images' ? state.visual.items.length : 0;
  if (pics > 1 && len / slideItems().length < 1) {
    hint.textContent += '. Each picture shows for under a second: give each picture more time.';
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
  stopClips();
  const ctrl = new AbortController();
  state.rendering = ctrl;
  updateReady();
  setProgress(0);
  $('toast').classList.remove('hidden');
  window.addEventListener('beforeunload', warnLeave);
  try {
    const r = await render({
      visual: state.visual.kind === 'images' ? { ...state.visual, items: slideItems() } : state.visual,
      audio: state.audio, start: trimmer.start, duration: videoLength(), loop: loopSound(),
      format: state.format, fit: state.fit, mix: state.mix,
      cuts: state.visual.kind === 'images' ? slideCuts() : null,
      look: state.look,
      fx: { name: state.fx, beats: fxBeats() },
      quality: state.quality,
      text: textSpec(),
      captions: state.captions ? { ...captionSpec(), lines: state.captions.lines } : null,
      slide: slideOpts(),
      newVol: Number($('vol-new').value), origVol: Number($('vol-orig').value), clipVol: Number($('vol-orig').value),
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
      duration: r.duration, width: r.width, height: r.height, quality: r.quality,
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
