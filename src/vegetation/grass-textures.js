// The grass atlas, painted in code. R = luminance, G = head/petal mask, B = flower-centre mask.
import { mulberry32 } from '../core/rng.js';
import { canvasOf, enc, makeCoverageTexture, readRGBA } from './atlas.js';

const SIZE = 1024;

/** [u0, v0, u1, v1] with v increasing downwards (image rows). */
const rect = (x, y, w, h, pad = 3) => [(x + pad) / SIZE, (y + pad) / SIZE, (x + w - pad) / SIZE, (y + h - pad) / SIZE];
export const GRASS_CELLS = {
  ear: [0, 1, 2, 3].map((i) => rect(i * 128, 0, 128, 512)),
  seed: [0, 1, 2, 3].map((i) => rect(512 + i * 128, 0, 128, 256)),
  flower: [0, 1, 2, 3].map((i) => rect(512 + i * 128, 256, 128, 128, 4)),
  solid: rect(512 + 16, 400, 96, 96, 8),
  plume: rect(640, 384, 128, 128, 3),
  wheatCard: rect(0, 512, 1024, 256, 2),
  grassCard: rect(0, 768, 1024, 256, 2),
};
const BOXES = [
  ...[0, 1, 2, 3].map((i) => ({ x: i * 128, y: 0, w: 128, h: 512 })),
  ...[0, 1, 2, 3].map((i) => ({ x: 512 + i * 128, y: 0, w: 128, h: 256 })),
  ...[0, 1, 2, 3].map((i) => ({ x: 512 + i * 128, y: 256, w: 128, h: 128 })),
  { x: 512, y: 384, w: 128, h: 128 }, { x: 640, y: 384, w: 128, h: 128 }, { x: 768, y: 384, w: 256, h: 128 },
  { x: 0, y: 512, w: 1024, h: 256 }, { x: 0, y: 768, w: 1024, h: 256 },
];

function line(ctx, x0, y0, x1, y1, w, style) {
  ctx.strokeStyle = style;
  ctx.lineWidth = w;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}
function curve(ctx, x0, y0, cx, cy, x1, y1, w, style) {
  ctx.strokeStyle = style;
  ctx.lineWidth = w;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.quadraticCurveTo(cx, cy, x1, y1);
  ctx.stroke();
}
function spikelet(ctx, x, y, angle, len, wid, lum, head = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const grad = ctx.createLinearGradient(-wid / 2, 0, wid / 2, 0);
  grad.addColorStop(0, enc(lum * 0.62, head));
  grad.addColorStop(0.45, enc(Math.min(1, lum * 1.12), head));
  grad.addColorStop(1, enc(lum * 0.74, head));
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(wid * 0.72, -len * 0.42, 0, -len);
  ctx.quadraticCurveTo(-wid * 0.72, -len * 0.42, 0, 0);
  ctx.fill();
  ctx.restore();
}

/** A bearded wheat ear: two ranks of plump spikelets and long fine awns reaching upward. */
function wheatEar(ctx, rand, variant) {
  ctx.lineCap = 'round';
  const cx = 64;
  const awn = variant === 2 ? 0.45 : variant === 3 ? 0.78 : 1;
  const bodyTop = 215 + (variant % 2) * 22;
  line(ctx, cx, 512, cx, 480, 7, enc(0.55, 0.35));
  const n = variant % 2 ? 11 : 13;
  const step = (488 - bodyTop) / n;
  const bow = (rand() - 0.5) * 12;
  // Awns first so the grain sits over them.
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const y = 480 - i * step;
    const side = i % 2 ? 1 : -1;
    const x = cx + side * 11 + bow * Math.sin(t * 3.14);
    for (let k = 0; k < 2; k++) {
      const len = (150 + rand() * 120) * awn;
      const ex = x + side * (6 + rand() * 34) * (1 - t * 0.5) + (k - 0.5) * 12;
      const ey = Math.max(6, y - 42 - len);
      curve(ctx, x + side * 8, y - 36, x + side * (22 + rand() * 12), y - 42 - len * 0.45, Math.max(6, Math.min(122, ex)), ey, 2.1, enc(0.66 + rand() * 0.3, 0.8));
    }
  }
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const y = 484 - i * step;
    const side = i % 2 ? 1 : -1;
    const x = cx + side * 8 + bow * Math.sin(t * 3.14);
    const size = (0.72 + 0.42 * Math.sin(Math.PI * (0.12 + t * 0.78))) * (0.92 + rand() * 0.16);
    spikelet(ctx, x - side * 3, y + 2, side * 0.1, 50 * size, 25 * size, 0.42 + rand() * 0.18);
    spikelet(ctx, x + side * 6, y, side * (0.36 + rand() * 0.14), 52 * size, 27 * size, 0.66 + rand() * 0.3);
  }
  spikelet(ctx, cx + bow * 0.2, bodyTop + 26, 0, 46, 20, 0.8);
}

function seedHead(ctx, rand, kind) {
  ctx.lineCap = 'round';
  const cx = 64;
  line(ctx, cx, 256, cx, 200, 4.5, enc(0.55, 0.2));
  if (kind === 0) {
    // Foxtail: a dense soft spike.
    for (let i = 0; i < 520; i++) {
      const t = rand();
      const y = 204 - t * 178;
      const half = 17 * Math.sin(Math.PI * Math.min(0.97, t * 0.9 + 0.06));
      const x = cx + (rand() - 0.5) * half * 1.5;
      const a = -Math.PI / 2 + (rand() - 0.5) * 1.5;
      line(ctx, x, y, x + Math.cos(a) * 11, y + Math.sin(a) * 11, 2.4, enc(0.45 + rand() * 0.55, 1));
    }
  } else if (kind === 1) {
    // Open panicle: fine branches carrying small seeds.
    line(ctx, cx, 200, cx + 3, 34, 3, enc(0.5, 0.4));
    for (let i = 0; i < 17; i++) {
      const y = 196 - i * 9.6;
      const side = i % 2 ? 1 : -1;
      const len = 52 * (1 - i / 22) * (0.7 + rand() * 0.5);
      const ex = cx + side * len, ey = y - 22 - rand() * 24;
      curve(ctx, cx, y, cx + side * len * 0.4, y - 28, ex, ey, 1.8, enc(0.6, 0.6));
      for (let k = 0; k < 8; k++) {
        const t = 0.35 + (k / 8) * 0.65;
        spikelet(ctx, cx + (ex - cx) * t + (rand() - 0.5) * 8, y + (ey - y) * t - Math.sin(t * 3.1) * 8, (rand() - 0.5) * 1.6, 11 + rand() * 5, 5.5, 0.6 + rand() * 0.4);
      }
    }
  } else if (kind === 2) {
    line(ctx, cx, 200, cx - 2, 22, 3, enc(0.52, 0.4));
    for (let i = 0; i < 19; i++) {
      const y = 204 - i * 9.4;
      const side = i % 2 ? 1 : -1;
      spikelet(ctx, cx - 1, y, side * (0.34 + rand() * 0.2), 30 - i * 0.5, 9.5, 0.55 + rand() * 0.45);
      line(ctx, cx + side * 9, y - 20, cx + side * 15, y - 40, 1.4, enc(0.75, 0.8));
    }
  } else {
    // Reed or pampas plume drooping to one side.
    line(ctx, cx, 200, cx, 90, 3.4, enc(0.5, 0.3));
    for (let i = 0; i < 90; i++) {
      const t = rand();
      const y = 176 - t * 130;
      const len = 26 + rand() * 40 * (1 - t * 0.5);
      const ex = cx + 10 + rand() * 40 * (0.3 + t), ey = y + (rand() - 0.62) * len;
      curve(ctx, cx + (rand() - 0.5) * 5, y, cx + 20, y - len * 0.5, Math.min(122, ex), ey, 1.7, enc(0.5 + rand() * 0.5, 1));
      spikelet(ctx, Math.min(120, ex), ey, 1.9 + rand(), 9, 3.5, 0.6 + rand() * 0.4);
    }
  }
}

function petal(ctx, a, len, wid, lum, from = 0) {
  ctx.save();
  ctx.translate(64, 64);
  ctx.rotate(a);
  const grad = ctx.createLinearGradient(from, 0, len, 0);
  grad.addColorStop(0, enc(lum * 0.7, 1));
  grad.addColorStop(0.5, enc(lum, 1));
  grad.addColorStop(1, enc(Math.min(1, lum * 1.08), 1));
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(from, 0);
  ctx.bezierCurveTo(len * 0.35, -wid, len * 1.02, -wid * 0.72, len, 0);
  ctx.bezierCurveTo(len * 1.02, wid * 0.72, len * 0.35, wid, from, 0);
  ctx.fill();
  ctx.restore();
}
function disc(ctx, x, y, r, style) {
  ctx.fillStyle = style;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, 6.2832);
  ctx.fill();
}

function flower(ctx, rand, kind) {
  if (kind === 0) {
    for (let i = 0; i < 19; i++) petal(ctx, (i / 19) * 6.283 + rand() * 0.15, 50 + rand() * 9, 8.5, 0.8 + rand() * 0.2, 9);
    disc(ctx, 64, 64, 16, enc(0.7, 0, 1));
    for (let i = 0; i < 40; i++) disc(ctx, 64 + (rand() - 0.5) * 24, 64 + (rand() - 0.5) * 24, 2.2, enc(0.55 + rand() * 0.45, 0, 1));
  } else if (kind === 1) {
    for (let i = 0; i < 5; i++) petal(ctx, (i / 5) * 6.283, 56, 31, 0.76 + rand() * 0.24);
    disc(ctx, 64, 64, 11, enc(0.55, 0, 1));
  } else if (kind === 2) {
    for (let i = 0; i < 4; i++) petal(ctx, (i / 4) * 6.283 + (i % 2) * 0.15, 55 - (i % 2) * 6, 46, 0.66 + (i % 2) * 0.3);
    disc(ctx, 64, 64, 13, enc(0.12, 0.2, 0));
    for (let i = 0; i < 24; i++) {
      const a = rand() * 6.283;
      disc(ctx, 64 + Math.cos(a) * 17, 64 + Math.sin(a) * 17, 2.4, enc(0.1, 0.2, 0));
    }
  } else {
    // Knapweed / scabious: a fuzzy head of thin florets.
    for (let i = 0; i < 150; i++) {
      const a = rand() * 6.283, r = 20 + rand() * 36;
      line(ctx, 64 + Math.cos(a) * 8, 64 + Math.sin(a) * 8, 64 + Math.cos(a) * r, 64 + Math.sin(a) * r, 3, enc(0.55 + rand() * 0.45, 1));
    }
    disc(ctx, 64, 64, 15, enc(0.62, 1, 0));
  }
}

/** A strip of standing wheat seen from the side, used by the far ring. Ears carry G = 1. */
function wheatCard(ctx, rand) {
  ctx.lineCap = 'round';
  const stalks = [];
  for (let i = 0; i < 230; i++) {
    const x = 14 + rand() * 996;
    const edge = Math.min(1, Math.min(x, 1024 - x) / 110);
    stalks.push({ x, h: (118 + rand() * 118) * (0.62 + 0.38 * edge), lean: (rand() - 0.5) * 34, depth: rand() });
  }
  stalks.sort((a, b) => a.depth - b.depth);
  for (const s of stalks) {
    const lum = 0.36 + s.depth * 0.5;
    const tx = s.x + s.lean, ty = 256 - s.h;
    curve(ctx, s.x, 258, s.x + s.lean * 0.15, 256 - s.h * 0.55, tx, ty, 3.4, enc(lum * 0.9, 0));
    if (rand() < 0.55) curve(ctx, s.x, 256 - s.h * 0.25, s.x + (rand() - 0.5) * 50, 256 - s.h * 0.5, s.x + (rand() - 0.5) * 78, 256 - s.h * 0.36, 3.2, enc(lum * 0.7, 0));
    // Nodding ear.
    const dir = s.lean >= 0 ? 1 : -1;
    const droop = 0.35 + rand() * 1.5;
    let px = tx, py = ty;
    for (let k = 0; k < 6; k++) {
      const a = -Math.PI / 2 + dir * droop * (k / 6);
      px += Math.cos(a) * 5.2;
      py += Math.sin(a) * 5.2;
      spikelet(ctx, px, py + 5, a + Math.PI / 2 + (k % 2 ? 0.45 : -0.45), 13, 7.5, Math.min(1, lum + 0.16 + rand() * 0.2));
      line(ctx, px, py, px + Math.cos(a + (rand() - 0.5) * 0.9) * 17, py + Math.sin(a + (rand() - 0.5) * 0.9) * 17, 1.3, enc(Math.min(1, lum + 0.24), 0.75));
    }
  }
  // A dense dim skirt so the foot of the crop is closed.
  for (let i = 0; i < 520; i++) {
    const x = 6 + rand() * 1012, h = 24 + rand() * 82 * Math.min(1, Math.min(x, 1024 - x) / 90);
    line(ctx, x, 258, x + (rand() - 0.5) * 26, 256 - h, 3.6, enc(0.18 + rand() * 0.3, 0));
  }
}

function grassCard(ctx, rand) {
  ctx.lineCap = 'round';
  const blades = [];
  for (let i = 0; i < 640; i++) {
    const clump = Math.floor(rand() * 11);
    const x = 50 + clump * 92 + (rand() - 0.5) * 110;
    const edge = Math.min(1, Math.max(0.15, Math.min(x, 1024 - x) / 100));
    blades.push({ x: Math.max(4, Math.min(1020, x)), h: (46 + Math.pow(rand(), 1.4) * 165 * (0.55 + 0.45 * Math.sin(clump * 2.3) ** 2)) * edge, lean: (rand() - 0.5) * 100, depth: rand() });
  }
  blades.sort((a, b) => a.depth - b.depth);
  for (const b of blades) {
    const tx = Math.max(3, Math.min(1021, b.x + b.lean)), ty = 256 - b.h;
    curve(ctx, b.x, 258, b.x + b.lean * 0.18, 256 - b.h * 0.72, tx, ty, 2.2 + b.depth * 2.2, enc(0.3 + b.depth * 0.55 + rand() * 0.12, 0));
    if (rand() < 0.07) {
      for (let k = 0; k < 10; k++) spikelet(ctx, tx + (rand() - 0.5) * 7, ty - k * 3 + 12, (rand() - 0.5) * 1.5, 9, 4, 0.7 + rand() * 0.3);
    }
  }
}

export function createGrassAtlas() {
  const { ctx } = canvasOf(SIZE, SIZE);
  const into = (x, y, w, h, seed, fn) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.translate(x, y);
    fn(mulberry32(seed));
    ctx.restore();
  };
  for (let i = 0; i < 4; i++) into(i * 128, 0, 128, 512, 500 + i, (r) => wheatEar(ctx, r, i));
  for (let i = 0; i < 4; i++) into(512 + i * 128, 0, 128, 256, 600 + i, (r) => seedHead(ctx, r, i));
  for (let i = 0; i < 4; i++) into(512 + i * 128, 256, 128, 128, 700 + i, (r) => flower(ctx, r, i));
  into(512, 384, 128, 128, 1, () => { ctx.fillStyle = enc(0.8, 0, 0); ctx.fillRect(0, 0, 128, 128); });
  into(0, 512, 1024, 256, 811, (r) => wheatCard(ctx, r));
  into(0, 768, 1024, 256, 913, (r) => grassCard(ctx, r));
  const rgba = readRGBA(ctx, SIZE, SIZE);
  return makeCoverageTexture(rgba, SIZE, SIZE, BOXES, { levels: 7, cutoff: 0.4, anisotropy: 4 });
}
