// Effects drawn over a finished frame, before the text. Each one is driven by a
// pulse that jumps to 1 on a beat and dies away, so effects hit on the beat of
// the sound; without a clear beat the pulse keeps a steady 120 BPM.

export const FX = ['none', 'punch', 'shake', 'flash', 'rgb', 'vhs', 'blur', 'mirror', 'leaks'];

const STEADY = 0.5; // seconds between pulses when there is no beat
const DECAY = 0.16;

/** `beats`: beat times in seconds, increasing, on the same clock as `t`. */
export function pulseAt(t, beats) {
  let last = -1, idx = 0;
  if (beats?.length) {
    let lo = 0, hi = beats.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (beats[mid] <= t) { last = beats[mid]; idx = mid; lo = mid + 1; } else hi = mid - 1;
    }
    if (last < 0) return { e: 0, n: 0 };
  } else {
    idx = Math.floor(t / STEADY);
    last = idx * STEADY;
  }
  return { e: Math.exp(-(t - last) / DECAY), n: idx };
}

const pools = new Map();
function canvases(W, H) {
  const key = `${W}x${H}`;
  let p = pools.get(key);
  if (!p) {
    const make = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
    p = { copy: make(W, H), r: make(W, H), g: make(W, H), b: make(W, H), small: make(Math.max(8, Math.round(W / 14)), Math.max(8, Math.round(H / 14))) };
    pools.set(key, p);
  }
  return p;
}

let noise;
function noiseTile() {
  if (noise) return noise;
  noise = document.createElement('canvas');
  noise.width = noise.height = 256;
  const x = noise.getContext('2d');
  const img = x.createImageData(256, 256);
  let s = 12345;
  for (let i = 0; i < img.data.length; i += 4) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const v = s & 255;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  return noise;
}

function snapshot(ctx, W, H) {
  const p = canvases(W, H);
  const c = p.copy.getContext('2d');
  c.globalCompositeOperation = 'copy';
  c.drawImage(ctx.canvas, 0, 0);
  c.globalCompositeOperation = 'source-over';
  return p;
}

function drawScaled(ctx, src, W, H, z, dx = 0, dy = 0, rot = 0) {
  ctx.save();
  ctx.translate(W / 2 + dx, H / 2 + dy);
  if (rot) ctx.rotate(rot);
  ctx.scale(z, z);
  ctx.drawImage(src, -W / 2, -H / 2, W, H);
  ctx.restore();
}

// Each channel of the frame, shifted sideways by its own amount.
function splitChannels(ctx, p, W, H, shift) {
  const parts = [[p.r, '#f00', -shift], [p.g, '#0f0', 0], [p.b, '#00f', shift]];
  for (const [c, color] of parts) {
    const x = c.getContext('2d');
    x.globalCompositeOperation = 'copy';
    x.drawImage(p.copy, 0, 0);
    x.globalCompositeOperation = 'multiply';
    x.fillStyle = color;
    x.fillRect(0, 0, W, H);
  }
  ctx.save();
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  ctx.globalCompositeOperation = 'lighter';
  // stretched by the shift on both sides so no colour fringe shows at the edges
  for (const [c, , dx] of parts) ctx.drawImage(c, dx - shift, 0, W + 2 * shift, H);
  ctx.restore();
}

/**
 * Apply effect `name` at `t` seconds into the video. Sizes are fractions of
 * the frame, so the small preview matches the export.
 */
export function applyFx(ctx, W, H, name, t, beats) {
  if (!name || name === 'none') return;
  const { e, n } = pulseAt(t, beats);
  const u = Math.min(W, H);
  switch (name) {
    case 'punch': {
      const p = snapshot(ctx, W, H);
      drawScaled(ctx, p.copy, W, H, 1 + 0.09 * e);
      break;
    }
    case 'shake': {
      const p = snapshot(ctx, W, H);
      const a = n * 2.39996; // a different direction each beat
      const k = e * e;
      drawScaled(ctx, p.copy, W, H, 1.06, Math.cos(a) * u * 0.03 * k, Math.sin(a) * u * 0.03 * k, Math.sin(a * 3) * 0.03 * k);
      break;
    }
    case 'flash': {
      ctx.save();
      ctx.globalAlpha = 0.75 * e * e;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
      break;
    }
    case 'rgb': {
      const p = snapshot(ctx, W, H);
      splitChannels(ctx, p, W, H, u * (0.004 + 0.022 * e));
      break;
    }
    case 'vhs': {
      const p = snapshot(ctx, W, H);
      splitChannels(ctx, p, W, H, u * 0.005);
      // a band that tears sideways, stronger on the beat
      const bandH = H * 0.07, y = ((Math.sin(t * 0.7) + 1) / 2) * (H - bandH);
      const tear = u * (0.01 + 0.05 * e) * Math.sin(t * 23);
      ctx.drawImage(ctx.canvas, 0, y, W, bandH, tear, y, W, bandH);
      ctx.save();
      ctx.globalCompositeOperation = 'overlay';
      ctx.globalAlpha = 0.22;
      const tile = noiseTile();
      ctx.fillStyle = ctx.createPattern(tile, 'repeat');
      const ox = (n * 97 + Math.floor(t * 30) * 53) % 256, oy = (Math.floor(t * 30) * 89) % 256;
      ctx.translate(-ox, -oy);
      ctx.fillRect(0, 0, W + 256, H + 256);
      ctx.restore();
      ctx.save();
      ctx.globalAlpha = 0.18;
      ctx.fillStyle = '#000';
      const step = Math.max(2, Math.round(H / 240));
      for (let yy = 0; yy < H; yy += step * 2) ctx.fillRect(0, yy, W, step);
      ctx.globalCompositeOperation = 'soft-light';
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = 'rgb(255, 120, 200)';
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
      break;
    }
    case 'blur': {
      // Scale down and back up: a blur that looks the same in every browser.
      const p = snapshot(ctx, W, H);
      const s = p.small.getContext('2d');
      s.imageSmoothingQuality = 'high';
      s.drawImage(p.copy, 0, 0, p.small.width, p.small.height);
      ctx.save();
      ctx.globalAlpha = 0.85 * e;
      ctx.imageSmoothingQuality = 'high';
      drawScaled(ctx, p.small, W, H, 1 + 0.04 * e);
      ctx.restore();
      break;
    }
    case 'mirror': {
      const p = snapshot(ctx, W, H);
      ctx.save();
      ctx.translate(W, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(p.copy, 0, 0, W / 2, H, 0, 0, W / 2, H);
      ctx.restore();
      break;
    }
    case 'leaks': {
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const glow = (cx, cy, r, color, a) => {
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
        g.addColorStop(0, color.replace('A', a));
        g.addColorStop(1, color.replace('A', 0));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      };
      const k = 0.35 + 0.3 * e;
      glow(W * (0.15 + 0.25 * Math.sin(t * 0.45)), H * (0.2 + 0.15 * Math.cos(t * 0.3)), u * 0.75, 'rgba(255, 140, 50, A)', k);
      glow(W * (0.85 - 0.2 * Math.cos(t * 0.37)), H * (0.8 - 0.2 * Math.sin(t * 0.5)), u * 0.7, 'rgba(255, 60, 140, A)', k * 0.8);
      ctx.restore();
      break;
    }
  }
}
