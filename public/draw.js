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
