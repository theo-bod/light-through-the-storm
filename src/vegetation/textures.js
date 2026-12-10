// Every vegetation texture is painted in code at load.
// Foliage atlas channels: R = leaf luminance, G = yellowness (mixes the two instance colours), B = twig mask.
// Grass atlas channels:   R = luminance, G = head/petal mask, B = flower-centre mask.
import { RepeatWrapping } from 'three/webgpu';
import { mulberry32 } from '../core/rng.js';
import { canvasOf, enc, makeCoverageTexture, readRGBA } from './atlas.js';

const CELL = 512;
export const FOLIAGE_GRID = 4;
export const LEAF = {
  OAK_A: 0, OAK_B: 1, BEECH: 2, SPRUCE_A: 3,
  SPRUCE_B: 4, PINE_A: 5, PINE_B: 6, POPLAR: 7,
  BIRCH: 8, BUSH_A: 9, BUSH_B: 10, BRACKEN: 11,
  SPRUCE_TOP: 12, DENSE: 13, BARK: 14,
};

/** UV rectangle [u0, v0, u1, v1] of a foliage cell, inset to stop bleeding. v grows downward (image rows). */
export function leafRect(cell) {
  const pad = 5 / (CELL * FOLIAGE_GRID);
  const cx = cell % FOLIAGE_GRID, cy = Math.floor(cell / FOLIAGE_GRID);
  return [cx / FOLIAGE_GRID + pad, cy / FOLIAGE_GRID + pad, (cx + 1) / FOLIAGE_GRID - pad, (cy + 1) / FOLIAGE_GRID - pad];
}

// ------------------------------------------------------------------ leaf shapes
function leafPath(ctx, len, wid, shape, rand) {
  // Leaf grows along +x from the petiole at the origin.
  const N = shape === 'oak' ? 16 : shape === 'tiny' ? 6 : 10;
  const pts = [];
  const phase = rand() * 6.28;
  for (let i = 0; i <= N; i++) {
    const s = i / N;
    let w;
    if (shape === 'oak') w = Math.sin(Math.PI * Math.pow(s, 0.72)) * (0.78 + 0.34 * Math.abs(Math.sin(s * Math.PI * 4.1 + phase * 0.15)));
    else if (shape === 'delta') w = Math.pow(s < 0.32 ? s / 0.32 : (1 - s) / 0.68, 0.72) * (1 + 0.06 * Math.sin(s * 34));
    else if (shape === 'birch') w = Math.pow(s < 0.36 ? s / 0.36 : (1 - s) / 0.64, 0.8) * (1 + 0.09 * Math.sin(s * 40));
    else w = Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(s, 0.82))), 0.8);
    pts.push([s * len, w * wid * 0.5]);
  }
  ctx.beginPath();
  ctx.moveTo(0, 0);
  for (const [x, y] of pts) ctx.lineTo(x, y);
  for (let i = pts.length - 1; i >= 0; i--) ctx.lineTo(pts[i][0], -pts[i][1]);
  ctx.closePath();
}

function drawLeaf(ctx, rand, x, y, angle, len, wid, shape, lum, yellow) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const grad = ctx.createLinearGradient(0, -wid * 0.5, len * 0.25, wid * 0.5);
  grad.addColorStop(0, enc(lum * 1.14, yellow));
  grad.addColorStop(0.48, enc(lum * 1.02, yellow));
  grad.addColorStop(0.52, enc(lum * 0.82, yellow * 0.8));
  grad.addColorStop(1, enc(lum * 0.72, yellow * 0.8));
  ctx.fillStyle = grad;
  leafPath(ctx, len, wid, shape, rand);
  ctx.fill();
  if (len > 20) {
    ctx.strokeStyle = enc(lum * 1.3, Math.min(1, yellow + 0.2), 0, 0.75);
    ctx.lineWidth = Math.max(1, len * 0.028);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(len * 0.86, 0);
    ctx.stroke();
  }
  ctx.restore();
}

function twig(ctx, pts, w0, w1, lum = 0.45) {
  ctx.lineCap = 'round';
  for (let i = 0; i < pts.length - 1; i++) {
    const t = i / (pts.length - 1);
    ctx.strokeStyle = enc(lum, 0.2, 1);
    ctx.lineWidth = w0 + (w1 - w0) * t;
    ctx.beginPath();
    ctx.moveTo(pts[i][0], pts[i][1]);
    ctx.lineTo(pts[i + 1][0], pts[i + 1][1]);
    ctx.stroke();
  }
}

function bezierPts(p0, p1, p2, n = 8) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push([u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]]);
  }
  return out;
}

/** A clump of broad leaves made of several overlapping sub-masses with ragged edges. */
function broadClump(ctx, rand, { shape, leaf, aspect, count, blobs, spread, blobR, yellowBias = 0.35, squash = 1, twigs = true }) {
  const S = CELL, cx = S * 0.5, cy = S * 0.5;
  const masses = [{ x: cx, y: cy, r: blobR * 1.35 * S }];
  const a0 = rand() * 6.28;
  for (let i = 0; i < blobs; i++) {
    const a = a0 + (i / blobs) * 6.283 + (rand() - 0.5) * 0.9;
    const d = spread * S * (0.7 + 0.5 * rand());
    masses.push({ x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d * squash, r: blobR * S * (0.65 + 0.55 * rand()) });
  }
  if (twigs) {
    for (let i = 1; i < masses.length; i++) {
      const m = masses[i];
      twig(ctx, bezierPts([cx + (rand() - 0.5) * 30, S * 0.8], [cx, cy], [m.x, m.y]), 7, 2, 0.4);
    }
  }
  const total = masses.reduce((s, m) => s + m.r * m.r, 0);
  const leaves = [];
  for (const m of masses) {
    const n = Math.round((count * m.r * m.r) / total);
    const tone = 0.86 + rand() * 0.28;
    const mYellow = yellowBias + (rand() - 0.5) * 0.35;
    for (let k = 0; k < n; k++) {
      const a = rand() * 6.283, q = Math.pow(rand(), 0.55);
      const x = m.x + Math.cos(a) * q * m.r, y = m.y + Math.sin(a) * q * m.r * squash;
      const depth = rand();
      leaves.push({
        x, y, a: a + (rand() - 0.5) * 1.7 + 0.35 * Math.sin(a), depth,
        lum: (0.3 + 0.58 * Math.pow(depth, 1.15)) * tone + (rand() - 0.5) * 0.14,
        yellow: Math.max(0, Math.min(1, mYellow + (rand() - 0.5) * 0.5 + depth * 0.18 - 0.08)),
      });
    }
  }
  leaves.sort((p, q) => p.depth - q.depth);
  for (const l of leaves) {
    const len = leaf * S * (0.74 + rand() * 0.5);
    // Keep the whole leaf inside the cell so no card ever shows a straight cut edge.
    const tx = l.x + Math.cos(l.a) * len, ty = l.y + Math.sin(l.a) * len;
    if (tx < 10 || tx > S - 10 || ty < 10 || ty > S - 10 || l.x < 10 || l.x > S - 10 || l.y < 10 || l.y > S - 10) continue;
    drawLeaf(ctx, rand, l.x, l.y, l.a, len, len * aspect * (0.85 + rand() * 0.3), shape, l.lum, l.yellow);
  }
}

function needle(ctx, x, y, a, len, w, lum, yellow) {
  ctx.strokeStyle = enc(lum, yellow);
  ctx.lineWidth = w;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
  ctx.stroke();
}

/** A flat spruce branch seen from above: stem along +x, side shoots swept forward, dense short needles. */
function spruceSpray(ctx, rand, variant) {
  const S = CELL;
  const bend = (rand() - 0.5) * 0.05;
  const stemY = (u) => S * (0.5 + bend * Math.sin(u * Math.PI));
  ctx.lineCap = 'round';
  const shoots = [];
  for (let u = 0.03; u < 0.9; u += variant ? 0.052 : 0.044) {
    for (const side of [-1, 1]) {
      const uu = u + (rand() - 0.5) * 0.03;
      if (rand() < 0.07) continue;
      const len = S * (0.4 * Math.pow(1 - uu, 0.75) + 0.05) * (0.72 + rand() * 0.45);
      const ang = side * (0.72 + rand() * 0.36 - uu * 0.12);
      shoots.push({ u: uu, ang, len, layer: rand() });
    }
  }
  shoots.sort((a, b) => a.layer - b.layer);
  twig(ctx, [[S * 0.01, stemY(0)], [S * 0.5, stemY(0.5)], [S * 0.93, stemY(0.93)]], 11, 3, 0.4);
  const needles = (pts, tone, tipLight) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
      const dir = Math.atan2(y1 - y0, x1 - x0);
      const segLen = Math.hypot(x1 - x0, y1 - y0);
      const steps = Math.max(1, Math.round(segLen / 4.2));
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        const x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
        const frac = (i + t) / (pts.length - 1);
        const tip = Math.max(0, (frac - 0.62) / 0.38) * tipLight;
        for (const side of [-1, 1]) {
          const na = dir + side * (0.5 + rand() * 0.75);
          const nl = S * (0.022 + rand() * 0.018) * (1 - frac * 0.3);
          if (x + Math.cos(na) * nl < 4 || x + Math.cos(na) * nl > S - 4 || y + Math.sin(na) * nl < 4 || y + Math.sin(na) * nl > S - 4) continue;
          needle(ctx, x, y, na, nl, 3.1, tone * (0.72 + rand() * 0.55) + tip * 0.22, 0.2 + tip * 0.7 + rand() * 0.15);
        }
      }
    }
  };
  for (const s of shoots) {
    const x = S * s.u, y = stemY(s.u);
    const ex = Math.min(S * 0.975, x + Math.cos(s.ang) * s.len), ey = Math.max(S * 0.03, Math.min(S * 0.97, y + Math.sin(s.ang) * s.len));
    const mid = [(x + ex) / 2 + s.len * 0.1, (y + ey) / 2];
    const pts = bezierPts([x, y], mid, [ex, ey], 7);
    twig(ctx, pts, 3.4, 1.4, 0.34);
    needles(pts, 0.34 + s.layer * 0.34, 0.9);
    // Secondary twiglets make the outline jagged.
    for (let k = 2; k < pts.length - 1; k += 2) {
      const [px, py] = pts[k];
      const a = s.ang + (rand() < 0.5 ? -0.8 : 0.8);
      const l2 = s.len * 0.28 * (0.6 + rand() * 0.6);
      const e2 = [Math.min(S * 0.97, px + Math.cos(a) * l2), Math.max(S * 0.03, Math.min(S * 0.97, py + Math.sin(a) * l2))];
      const p2 = [[px, py], [(px + e2[0]) / 2 + 3, (py + e2[1]) / 2], e2];
      needles(p2, 0.38 + s.layer * 0.34, 1);
    }
  }
  needles([[S * 0.05, stemY(0.05)], [S * 0.5, stemY(0.5)], [S * 0.97, stemY(0.97)]], 0.62, 0.8);
}

/** Upright conical mass used for the leader at a spruce's tip and the shaded core. */
function spruceTop(ctx, rand) {
  const S = CELL, cx = S * 0.5;
  twig(ctx, [[cx, S * 0.99], [cx, S * 0.04]], 12, 2, 0.35);
  for (let i = 0; i < 74; i++) {
    const v = Math.pow(i / 74, 0.92);
    const y = S * (0.97 - v * 0.9);
    const half = S * (0.44 * (1 - v) + 0.035) * (0.65 + rand() * 0.5);
    const side = i % 2 ? 1 : -1;
    const end = [cx + side * half, y + half * (0.22 + rand() * 0.3)];
    const pts = bezierPts([cx, y], [cx + side * half * 0.55, y - half * 0.08], end, 7);
    for (let k = 0; k < pts.length - 1; k++) {
      const [x0, y0] = pts[k], [x1, y1] = pts[k + 1];
      const dir = Math.atan2(y1 - y0, x1 - x0);
      for (let s = 0; s < 4; s++) {
        const t = s / 4;
        const x = x0 + (x1 - x0) * t, yy = y0 + (y1 - y0) * t;
        for (const sd of [-1, 1]) {
          const na = dir + sd * (0.6 + rand() * 0.8);
          const nl = S * (0.018 + rand() * 0.018);
          const tip = k / pts.length;
          needle(ctx, x, yy, na, nl, 3.0, 0.3 + rand() * 0.34 + tip * 0.24, 0.2 + tip * 0.4);
        }
      }
    }
  }
}

/** Scots pine: several upturned shoots, each ending in a brush of long paired needles. */
function pineTuft(ctx, rand, variant) {
  const S = CELL;
  const root = [S * 0.5, S * 0.86];
  const n = variant ? 11 : 9;
  const shoots = [];
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + ((i + 0.5) / n - 0.5) * 3.5 + (rand() - 0.5) * 0.35;
    const len = S * (0.16 + rand() * 0.2);
    const end = [root[0] + Math.cos(a) * len * 1.22, root[1] - S * 0.12 + Math.sin(a) * len * 0.95];
    shoots.push({ end, a, layer: rand() });
  }
  shoots.push({ end: [S * 0.5, S * 0.48], a: -Math.PI / 2, layer: 0.9 });
  shoots.push({ end: [S * 0.38, S * 0.62], a: -2.2, layer: 0.2 });
  shoots.push({ end: [S * 0.64, S * 0.6], a: -0.9, layer: 0.4 });
  shoots.sort((p, q) => p.layer - q.layer);
  ctx.lineCap = 'round';
  for (const s of shoots) {
    const mid = [(root[0] + s.end[0]) / 2, (root[1] + s.end[1]) / 2 + S * 0.05];
    const pts = bezierPts(root, mid, s.end, 8);
    twig(ctx, pts, 8, 3.5, 0.42);
    const tone = 0.34 + s.layer * 0.36;
    for (let k = 0; k < 150; k++) {
      const t = 0.5 + Math.pow(rand(), 0.7) * 0.5;
      const i = Math.min(pts.length - 2, Math.floor(t * (pts.length - 1)));
      const f = t * (pts.length - 1) - i;
      const x = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, y = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f;
      const a = s.a + (rand() - 0.5) * (t > 0.92 ? 3.4 : 2.5);
      const l = S * (0.085 + rand() * 0.085);
      const ex = x + Math.cos(a) * l, ey = y + Math.sin(a) * l;
      if (ex < 6 || ex > S - 6 || ey < 6 || ey > S - 6) continue;
      const lum = tone * (0.7 + rand() * 0.6) + (t - 0.5) * 0.25;
      needle(ctx, x, y, a, l, 2.5, lum, 0.25 + rand() * 0.3 + (t - 0.7) * 0.5);
    }
  }
}

function birchStrands(ctx, rand) {
  const S = CELL;
  const strands = [];
  for (let i = 0; i < 17; i++) {
    const x = S * (0.14 + 0.72 * ((i + rand()) / 17));
    const y = S * (0.04 + rand() * 0.26 + Math.abs(x / S - 0.5) * 0.18);
    strands.push({ x, y, len: S * (0.38 + rand() * 0.34), sway: (rand() - 0.5) * 0.24, layer: rand() });
  }
  strands.sort((a, b) => a.layer - b.layer);
  twig(ctx, bezierPts([S * 0.5, S * 0.02], [S * 0.34, S * 0.06], [S * 0.14, S * 0.25]), 5, 2, 0.35);
  twig(ctx, bezierPts([S * 0.5, S * 0.02], [S * 0.66, S * 0.06], [S * 0.86, S * 0.25]), 5, 2, 0.35);
  for (const s of strands) {
    const end = [s.x + s.sway * S, Math.min(S * 0.93, s.y + s.len)];
    const pts = bezierPts([s.x, s.y], [s.x + (s.x - S * 0.5) * 0.18, s.y + s.len * 0.4], end, 12);
    twig(ctx, pts, 2.4, 1, 0.34);
    for (let i = 1; i < pts.length; i++) {
      for (let k = 0; k < 3; k++) {
        const [x, y] = pts[i];
        const side = (i + k) % 2 ? 1 : -1;
        const a = Math.PI / 2 + side * (0.35 + rand() * 1.0);
        const len = S * (0.04 + rand() * 0.024);
        const lx = x + (rand() - 0.5) * 14, ly = y + (rand() - 0.5) * 20;
        if (lx < 16 || lx > S - 16 || ly > S - 40 || ly < 10) continue;
        drawLeaf(ctx, rand, lx, ly, a, len, len * 0.74, 'birch', 0.42 + s.layer * 0.34 + rand() * 0.22, 0.3 + rand() * 0.6);
      }
    }
  }
}

function bracken(ctx, rand) {
  const S = CELL;
  const root = [S * 0.5, S * 0.95];
  const fronds = 9;
  for (let i = 0; i < fronds; i++) {
    const a = ((i + 0.5) / fronds - 0.5) * 2.5 + (rand() - 0.5) * 0.25;
    const len = S * (0.48 + rand() * 0.3);
    const mid = [root[0] + Math.sin(a) * len * 0.45, root[1] - Math.cos(a) * len * 0.85];
    const end = [root[0] + Math.sin(a) * len * 0.75, root[1] - Math.cos(a) * len * 0.72];
    const pts = bezierPts(root, mid, end, 14);
    twig(ctx, pts, 4, 1, 0.5);
    const tone = 0.4 + rand() * 0.45;
    const yel = rand();
    for (let k = 2; k < pts.length; k++) {
      const t = k / pts.length;
      const [x, y] = pts[k];
      const dir = Math.atan2(y - pts[k - 1][1], x - pts[k - 1][0]);
      const l = S * 0.13 * Math.sin(Math.PI * Math.min(0.98, t * 0.92 + 0.06)) * (0.8 + rand() * 0.35);
      for (const side of [-1, 1]) {
        const la = dir + side * (0.95 + rand() * 0.2);
        const ex = x + Math.cos(la) * l, ey = y + Math.sin(la) * l;
        if (ex < 8 || ex > S - 8 || ey < 8 || ey > S - 8) continue;
        drawLeaf(ctx, rand, x, y, la, l, l * 0.3, 'oak', tone * (0.85 + rand() * 0.3), yel);
      }
    }
  }
}

function barkSwatch(ctx, rand) {
  const S = CELL;
  ctx.fillStyle = enc(0.52);
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 900; i++) {
    const x = rand() * S, y = rand() * S;
    ctx.strokeStyle = enc(0.25 + rand() * 0.65, 0, 0, 0.75);
    ctx.lineWidth = 2 + rand() * 8;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rand() - 0.5) * 18, y + 20 + rand() * 90);
    ctx.stroke();
  }
}

export function createFoliageAtlas() {
  const size = CELL * FOLIAGE_GRID;
  const { ctx } = canvasOf(size, size);
  const paint = [
    (r) => broadClump(ctx, r, { shape: 'oak', leaf: 0.118, aspect: 0.62, count: 235, blobs: 6, spread: 0.24, blobR: 0.15, yellowBias: 0.32 }),
    (r) => broadClump(ctx, r, { shape: 'oak', leaf: 0.112, aspect: 0.6, count: 175, blobs: 7, spread: 0.27, blobR: 0.12, yellowBias: 0.46 }),
    (r) => broadClump(ctx, r, { shape: 'oval', leaf: 0.092, aspect: 0.64, count: 290, blobs: 7, spread: 0.24, blobR: 0.14, yellowBias: 0.4 }),
    (r) => spruceSpray(ctx, r, 0),
    (r) => spruceSpray(ctx, r, 1),
    (r) => pineTuft(ctx, r, 0),
    (r) => pineTuft(ctx, r, 1),
    (r) => broadClump(ctx, r, { shape: 'delta', leaf: 0.074, aspect: 0.82, count: 330, blobs: 6, spread: 0.23, blobR: 0.14, yellowBias: 0.45, squash: 1.2 }),
    (r) => birchStrands(ctx, r),
    (r) => broadClump(ctx, r, { shape: 'oval', leaf: 0.066, aspect: 0.62, count: 470, blobs: 8, spread: 0.25, blobR: 0.13, yellowBias: 0.34 }),
    (r) => broadClump(ctx, r, { shape: 'delta', leaf: 0.062, aspect: 0.7, count: 390, blobs: 8, spread: 0.27, blobR: 0.12, yellowBias: 0.55 }),
    (r) => bracken(ctx, r),
    (r) => spruceTop(ctx, r),
    (r) => broadClump(ctx, r, { shape: 'oval', leaf: 0.075, aspect: 0.7, count: 520, blobs: 7, spread: 0.23, blobR: 0.17, yellowBias: 0.38, twigs: false }),
    (r) => barkSwatch(ctx, r),
  ];
  const cells = [];
  paint.forEach((fn, i) => {
    const x = (i % FOLIAGE_GRID) * CELL, y = Math.floor(i / FOLIAGE_GRID) * CELL;
    cells.push({ x, y, w: CELL, h: CELL });
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, CELL, CELL);
    ctx.clip();
    ctx.translate(x, y);
    fn(mulberry32(1000 + i * 77));
    ctx.restore();
  });
  const rgba = readRGBA(ctx, size, size);
  return makeCoverageTexture(rgba, size, size, cells, { levels: 7, cutoff: 0.45, anisotropy: 4 });
}

// ------------------------------------------------------------------ bark (opaque, tiles vertically)
function periodicNoise(seed, px, py) {
  const rand = mulberry32(seed);
  const t = new Float32Array(px * py);
  for (let i = 0; i < t.length; i++) t[i] = rand();
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const x0 = ((xi % px) + px) % px, y0 = ((yi % py) + py) % py;
    const x1 = (x0 + 1) % px, y1 = (y0 + 1) % py;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = t[y0 * px + x0], b = t[y0 * px + x1], c = t[y1 * px + x0], d = t[y1 * px + x1];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}

/** Four bark strips side by side: oak, pine plates, birch, spruce scales. R = luminance, G = dark marks. */
export function createBarkTexture() {
  const W = 1024, H = 1024, SW = 256;
  const data = new Uint8Array(W * H * 4);
  const n1 = periodicNoise(5, 16, 16), n2 = periodicNoise(9, 32, 64), n3 = periodicNoise(13, 64, 256);
  const n4 = periodicNoise(21, 8, 32), n5 = periodicNoise(23, 12, 24);
  const rand = mulberry32(41);
  // Voronoi plates for pine and spruce bark.
  const plates = (cols, rows, seed) => {
    const r = mulberry32(seed);
    const pts = [];
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) pts.push([r(), r(), r()]);
    return (u, v) => {
      const x = u * cols, y = v * rows;
      const ix = Math.floor(x), iy = Math.floor(y);
      let f1 = 9, f2 = 9, id = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const cx = (ix + dx + cols * 4) % cols, cy = (iy + dy + rows * 4) % rows;
          const p = pts[cy * cols + cx];
          const ex = ix + dx + p[0] - x, ey = (iy + dy + p[1] - y) * 0.7;
          const d = Math.hypot(ex, ey);
          if (d < f1) { f2 = f1; f1 = d; id = p[2]; } else if (d < f2) f2 = d;
        }
      }
      return [f2 - f1, id];
    };
  };
  const pine = plates(8, 9, 3), spruce = plates(10, 40, 7);
  // Birch lenticels.
  const marks = [];
  for (let i = 0; i < 240; i++) marks.push({ x: rand() * SW, y: rand() * H, w: 6 + rand() * 34, h: 1.5 + rand() * 4 });
  const patches = [];
  for (let i = 0; i < 13; i++) patches.push({ x: rand() * SW, y: rand() * H, w: 16 + rand() * 46, h: 18 + rand() * 60 });
  const wrapDist = (a, b, p) => { let d = Math.abs(a - b) % p; return d > p / 2 ? p - d : d; };
  for (let y = 0; y < H; y++) {
    const v = y / H;
    for (let x = 0; x < W; x++) {
      const strip = (x / SW) | 0;
      const lx = x % SW, u = lx / SW;
      let lum = 0.6, mark = 0;
      if (strip === 0) {
        // Oak: long interlacing ridges split by deep furrows.
        const warp = (n1(u * 16, v * 16) - 0.5) * 2.6 + (n4(u * 8, v * 32) - 0.5) * 0.9;
        const ridge = Math.abs(n2(u * 11 + warp, v * 9) - 0.5) * 2;
        const crack = Math.abs(n3(u * 30 + warp * 1.7, v * 34) - 0.5) * 2;
        lum = 0.24 + Math.pow(Math.min(1, ridge * 2.1), 0.7) * 0.46 + crack * 0.2 + (n3(u * 64, v * 200) - 0.5) * 0.24;
      } else if (strip === 1) {
        // Scots pine: tall flaking plates with soft fissures and thin peeling scales.
        const [edge, id] = pine(u + (n1(u * 16, v * 16) - 0.5) * 0.16, v + (n4(u * 8, v * 32) - 0.5) * 0.05);
        const fissure = Math.min(1, edge * 2.4);
        const flake = (n2(u * 22, v * 52) - 0.5) * 0.34 + (n3(u * 52, v * 150) - 0.5) * 0.24;
        lum = 0.36 + fissure * (0.3 + id * 0.24) + flake;
      } else if (strip === 2) {
        lum = 0.86 + (n2(u * 32, v * 64) - 0.5) * 0.16 + (n4(u * 8, v * 32) - 0.5) * 0.18;
        for (const m of marks) {
          if (Math.abs(y - m.y) > m.h) continue;
          if (wrapDist(lx, m.x, SW) < m.w * 0.5 * (1 - Math.abs(y - m.y) / m.h)) { mark = 0.75; lum *= 0.45; break; }
        }
        for (const p of patches) {
          const dx = wrapDist(lx, p.x, SW) / p.w, dy = wrapDist(y, p.y, H) / p.h;
          if (dx * dx + dy * dy < 0.25 + n5(u * 12, v * 24) * 0.7) { mark = 1; lum = 0.16 + n3(u * 64, v * 256) * 0.2; break; }
        }
      } else {
        const [edge, id] = spruce(u, v);
        lum = 0.3 + Math.min(1, edge * 3) * (0.35 + id * 0.35) + (n3(u * 64, v * 256) - 0.5) * 0.24;
      }
      const o = (y * W + x) * 4;
      data[o] = Math.max(0, Math.min(255, lum * 255));
      data[o + 1] = mark * 255;
      data[o + 2] = 0;
      data[o + 3] = 255;
    }
  }
  const tex = makeCoverageTexture(data, W, H, [{ x: 0, y: 0, w: W, h: H }], { levels: 8, anisotropy: 4 });
  tex.wrapT = RepeatWrapping;
  return tex;
}
