// Drawing the visual into a frame of a given format.

export const SIZES = {
  '1:1': [1080, 1080],
  '9:16': [1080, 1920],
  '16:9': [1920, 1080],
};

const FILTERS = typeof CanvasRenderingContext2D !== 'undefined' && 'filter' in CanvasRenderingContext2D.prototype;

function place(sw, sh, W, H, cover) {
  const s = cover ? Math.max(W / sw, H / sh) : Math.min(W / sw, H / sh);
  const dw = sw * s, dh = sh * s;
  return [(W - dw) / 2, (H - dh) / 2, dw, dh];
}

/**
 * fit = 'fill' crops the visual to cover the frame;
 * fit = 'fit' shows the whole visual over a blurred, darkened copy of itself.
 */
export function drawFrame(ctx, W, H, source, sw, sh, fit) {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  if (!source || !sw || !sh) return;
  if (fit === 'fill') {
    ctx.drawImage(source, ...place(sw, sh, W, H, true));
    return;
  }
  ctx.save();
  ctx.filter = `blur(${Math.round(Math.max(W, H) / 40)}px) brightness(0.45)`;
  const [x, y, w, h] = place(sw, sh, W, H, true);
  // overscan so the blur doesn't reveal dark edges
  ctx.drawImage(source, x - 40, y - 40, w + 80, h + 80);
  ctx.restore();
  if (!FILTERS) {
    // browsers without canvas filters: darken instead
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(0, 0, W, H);
  }
  ctx.drawImage(source, ...place(sw, sh, W, H, false));
}

/**
 * Looks (filters), applied to a finished frame. Built from canvas blend modes
 * rather than ctx.filter so they look the same in every browser, including
 * older Safari.
 */
export const LOOKS = ['none', 'warm', 'cool', 'bw', 'vintage', 'vivid'];

export function applyLook(ctx, W, H, look) {
  if (!look || look === 'none') return;
  ctx.save();
  const fill = (op, style, alpha = 1) => {
    ctx.globalCompositeOperation = op;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = style;
    ctx.fillRect(0, 0, W, H);
  };
  const vignette = (strength) => {
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.hypot(W, H) * 0.6);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, `rgba(0,0,0,${strength})`);
    fill('source-over', g);
  };
  switch (look) {
    case 'warm':
      fill('soft-light', 'rgb(255, 150, 60)', 0.45);
      break;
    case 'cool':
      fill('soft-light', 'rgb(70, 140, 255)', 0.45);
      break;
    case 'bw':
      fill('saturation', '#808080'); // keep brightness, drop colour
      fill('soft-light', '#000', 0.15); // a little extra contrast
      break;
    case 'vintage':
      fill('saturation', '#808080', 0.45); // faded colour
      fill('soft-light', 'rgb(240, 180, 110)', 0.6);
      fill('screen', 'rgb(40, 30, 20)', 0.5); // lifted, matte blacks
      vignette(0.35);
      break;
    case 'vivid':
      ctx.globalCompositeOperation = 'overlay';
      ctx.globalAlpha = 0.35;
      ctx.drawImage(ctx.canvas, 0, 0, W, H); // more contrast and colour
      break;
  }
  ctx.restore();
}

const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, Ubuntu, Arial, sans-serif';
const SERIF = 'Georgia, "Times New Roman", serif';

/** Split text into lines no wider than maxW (keeps the user's own line breaks). */
function wrapText(ctx, text, maxW) {
  const lines = [];
  for (const para of text.split('\n')) {
    let cur = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = cur ? `${cur} ${word}` : word;
      if (cur && ctx.measureText(next).width > maxW) { lines.push(cur); cur = word; } else cur = next;
    }
    lines.push(cur);
  }
  return lines.filter((l, i, a) => l || (i > 0 && i < a.length - 1));
}

/**
 * Draw a title or message over the frame. spec = { text, style, pos }:
 * style 'bold' | 'box' | 'neon' | 'classic'; pos 'top' | 'middle' | 'bottom'.
 * Sizes are fractions of the frame, so the preview matches the export.
 */
export function drawText(ctx, W0, H0, spec) {
  const text = spec?.text?.trim();
  if (!text) return;
  // Lay out in a fixed 1000-unit space and scale to the real frame, so line
  // breaks are identical in the small preview and the full-size video.
  const k = Math.min(W0, H0) / 1000;
  const W = W0 / k, H = H0 / k, base = 1000;
  ctx.save();
  ctx.scale(k, k);
  const maxW = W * 0.86;
  const serif = spec.style === 'classic';
  const weight = serif ? '600' : '800';
  const family = serif ? SERIF : SANS;
  // Start large and shrink until it fits in three lines with no word too wide.
  let size = base * 0.085, lines;
  for (;;) {
    ctx.font = `${weight} ${size.toFixed(2)}px ${family}`;
    lines = wrapText(ctx, text, maxW);
    const tooWide = lines.some((l) => ctx.measureText(l).width > maxW);
    if ((lines.length <= 3 && !tooWide) || size < base * 0.035) break;
    size *= 0.9;
  }
  lines = lines.slice(0, 3);
  const lh = size * 1.22;
  const block = lh * lines.length;
  const margin = H * 0.08;
  let y = spec.pos === 'top' ? margin : spec.pos === 'middle' ? (H - block) / 2 : H - margin - block;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.lineJoin = 'round';
  for (const line of lines) {
    const ty = y + (lh - size) / 2;
    const w = ctx.measureText(line).width;
    switch (spec.style) {
      case 'box': {
        const px = size * 0.4, py = size * 0.18;
        ctx.fillStyle = 'rgba(10, 10, 20, 0.72)';
        roundRect(ctx, W / 2 - w / 2 - px, ty - py, w + 2 * px, size + 2 * py, size * 0.25);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.fillText(line, W / 2, ty);
        break;
      }
      case 'neon':
        ctx.shadowColor = '#8a7dff';
        ctx.shadowBlur = size * 0.6;
        ctx.fillStyle = '#fff';
        ctx.fillText(line, W / 2, ty);
        ctx.shadowBlur = size * 0.25;
        ctx.fillText(line, W / 2, ty);
        ctx.shadowBlur = 0;
        ctx.lineWidth = Math.max(1, size * 0.03);
        ctx.strokeStyle = '#c9c2ff';
        ctx.strokeText(line, W / 2, ty);
        break;
      default: // 'bold' and 'classic': white with a soft dark outline and shadow
        ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
        ctx.shadowBlur = size * 0.25;
        ctx.shadowOffsetY = size * 0.04;
        ctx.lineWidth = size * 0.1;
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
        ctx.strokeText(line, W / 2, ty);
        ctx.shadowColor = 'transparent';
        ctx.fillStyle = '#fff';
        ctx.fillText(line, W / 2, ty);
    }
    y += lh;
  }
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Longest crossfade between two pictures, in seconds. */
const CROSSFADE = 0.6;

/** Change times that share `dur` seconds equally between `count` pictures. */
export function evenCuts(count, dur) {
  return Array.from({ length: Math.max(0, count - 1) }, (_, k) => ((k + 1) * dur) / count);
}

/**
 * Slideshow timing. `cuts` are the times (seconds, increasing) at which each
 * picture hands over to the next; by default the pictures share `dur` equally.
 * Returns the picture showing at time `t`, and how far the fade into the next
 * one has got (0 = not fading, 1 = fully the next picture). The fade ends
 * exactly on the cut, so a cut on the beat lands on the beat.
 */
export function slideAt(count, t, dur, cuts = evenCuts(count, dur)) {
  if (count <= 1 || !(dur > 0)) return { index: 0, next: -1, mix: 0 };
  let index = 0;
  while (index < cuts.length && t >= cuts[index]) index += 1;
  index = Math.min(count - 1, index);
  if (index >= cuts.length) return { index, next: -1, mix: 0 };
  const start = index === 0 ? 0 : cuts[index - 1];
  const end = cuts[index];
  const fade = Math.min(CROSSFADE, (end - start) * 0.3);
  if (t > end - fade) return { index, next: index + 1, mix: (t - (end - fade)) / fade };
  return { index, next: -1, mix: 0 };
}

/** How far into its own on-screen time picture `i` is (0 to 1), counting its fade-in. */
function progressOf(i, t, dur, cuts) {
  const start = i === 0 ? 0 : cuts[i - 1];
  const end = i < cuts.length ? cuts[i] : dur;
  const lead = i === 0 ? 0 : Math.min(CROSSFADE, (start - (i === 1 ? 0 : cuts[i - 2])) * 0.3);
  return Math.min(1, Math.max(0, (t - (start - lead)) / (end - start + lead || 1)));
}

/** Draw one picture with optional gentle zoom ("Ken Burns"): even pictures zoom in, odd ones out. */
function drawPicture(ctx, W, H, it, i, p, fit, motion, extraScale = 1, shiftX = 0) {
  let z = extraScale, dx = shiftX, dy = 0;
  if (motion) {
    // Start 3% enlarged so the drift below never uncovers an edge.
    const amount = 0.08, cover = 1.03;
    z *= i % 2 === 0 ? cover + amount * p : cover + amount * (1 - p);
    dx += (i % 3 - 1) * W * 0.015 * (p - 0.5); // a slight drift, varied per picture
    dy += H * 0.01 * (p - 0.5);
  }
  if (z === 1 && dx === 0 && dy === 0) return drawFrame(ctx, W, H, it.el, it.w, it.h, fit);
  ctx.save();
  ctx.translate(W / 2 + dx, H / 2 + dy);
  ctx.scale(z, z);
  ctx.translate(-W / 2, -H / 2);
  // A cropped ("fill") picture is wider or taller than the frame: keep the
  // cut-off part from spilling over its neighbour while it slides.
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.clip();
  drawFrame(ctx, W, H, it.el, it.w, it.h, fit);
  ctx.restore();
}

const ease = (x) => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2);

/**
 * Draw the slideshow frame at time `t` (seconds into the selected sound).
 * opts.transition: 'fade' | 'slide' | 'zoom'; opts.motion: gentle zoom on each picture.
 */
export function drawSlideshow(ctx, W, H, items, t, dur, fit, cuts, opts = {}) {
  if (!items.length) return drawFrame(ctx, W, H, null);
  cuts = cuts ?? evenCuts(items.length, dur);
  const { transition = 'fade', motion = false } = opts;
  const s = slideAt(items.length, t, dur, cuts);
  const a = items[s.index];
  const pa = progressOf(s.index, t, dur, cuts);
  if (s.next < 0) return drawPicture(ctx, W, H, a, s.index, pa, fit, motion);

  const b = items[s.next];
  const pb = progressOf(s.next, t, dur, cuts);
  const m = ease(s.mix);
  if (transition === 'slide') {
    // The next picture pushes the current one out to the left.
    drawPicture(ctx, W, H, a, s.index, pa, fit, motion, 1, -m * W);
    drawPicture(ctx, W, H, b, s.next, pb, fit, motion, 1, (1 - m) * W);
    return;
  }
  drawPicture(ctx, W, H, a, s.index, pa, fit, motion);
  ctx.save();
  ctx.globalAlpha = transition === 'zoom' ? m : s.mix;
  // 'zoom': the next picture settles in from slightly enlarged; 'fade': a plain crossfade.
  drawPicture(ctx, W, H, b, s.next, pb, fit, motion, transition === 'zoom' ? 1 + 0.18 * (1 - m) : 1);
  ctx.restore();
}
