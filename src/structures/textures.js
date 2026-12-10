// Procedural surfaces, baked once at load into two texture arrays so every built thing samples the same
// two textures whatever it is made of (one pipeline, correct mipmaps, no branching in the shader).
//   albedo array: R = per-block tone, G = joint/mortar mask, B = fine grain, A = cavity occlusion
//   normal array: R = slope u, G = slope v, B = second per-block random (hue), A = height
// CPU on purpose: 8 layers x 512^2 takes about a quarter of a second once, behind the loading screen.
import * as THREE from 'three/webgpu';
import { mulberry32 } from '../core/rng.js';

export const SURF = { ASHLAR: 0, BRICK: 1, SLATE: 2, TILE: 3, BALLAST: 4, PAVING: 5, PLASTER: 6, TIMBER: 7 };
/** Metres covered by one tile of each layer. */
export const SURF_METRES = [4, 2, 2, 2, 1, 3, 4, 2];

const N = 512;
const LAYERS = 8;

function makeLattice(period, rand) {
  const v = new Float32Array(period * period);
  for (let i = 0; i < v.length; i++) v[i] = rand();
  return v;
}

/** Tileable value fbm in [0,1] over an N x N grid; cellsX/Y = cells of the first octave across the tile. */
function fbm(cellsX, cellsY, octaves, gain, seed) {
  const rand = mulberry32(seed);
  const out = new Float32Array(N * N);
  let norm = 0, amp = 1;
  for (let o = 0; o < octaves; o++) {
    const px = cellsX << o, py = cellsY << o;
    const lat = new Float32Array(px * py);
    for (let i = 0; i < lat.length; i++) lat[i] = rand();
    const x0s = new Int32Array(N), x1s = new Int32Array(N), us = new Float32Array(N);
    for (let x = 0; x < N; x++) {
      const fx = (x / N) * px, xi = Math.floor(fx), f = fx - xi;
      x0s[x] = xi % px; x1s[x] = (xi + 1) % px; us[x] = f * f * (3 - 2 * f);
    }
    for (let y = 0; y < N; y++) {
      const fy = (y / N) * py, yi = Math.floor(fy), f = fy - yi;
      const v = f * f * (3 - 2 * f);
      const r0 = (yi % py) * px, r1 = ((yi + 1) % py) * px;
      for (let x = 0; x < N; x++) {
        const a = lat[r0 + x0s[x]], b = lat[r0 + x1s[x]], c = lat[r1 + x0s[x]], d = lat[r1 + x1s[x]];
        const top = a + (b - a) * us[x];
        out[y * N + x] += amp * (top + (c + (d - c) * us[x] - top) * v);
      }
    }
    norm += amp; amp *= gain;
  }
  for (let i = 0; i < out.length; i++) out[i] /= norm;
  return out;
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const sstep = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

function newLayer() {
  return {
    tone: new Float32Array(N * N).fill(0.5),
    joint: new Float32Array(N * N),
    grain: new Float32Array(N * N).fill(0.5),
    ao: new Float32Array(N * N).fill(1),
    hue: new Float32Array(N * N).fill(0.5),
    height: new Float32Array(N * N),   // metres
  };
}

/**
 * Courses of rectangular units with mortar joints: ashlar, brick, slate and flagstones.
 * rows: number of courses; widths: [min,max] unit width in px; bond: 'random' | 'stretcher'
 */
function coursed(layer, { rows, widths, joint, seed, heightJitter = 0, bond = 'random', unit = 0 }) {
  const rand = mulberry32(seed);
  const heights = [];
  let sum = 0;
  for (let j = 0; j < rows; j++) { const h = 1 + (rand() - 0.5) * heightJitter; heights.push(h); sum += h; }
  let y0 = 0;
  const courses = heights.map((h, j) => {
    const y1 = j === rows - 1 ? N : Math.round(y0 + (h / sum) * N);
    const c = { y0, y1, blocks: [] };
    y0 = y1;
    if (bond === 'stretcher') {
      const count = Math.round(N / unit);
      const w = N / count;
      const off = (j % 2) * w * 0.5 + (rand() - 0.5) * 3;
      for (let i = 0; i < count; i++) c.blocks.push({ x0: off + i * w, w });
    } else {
      const start = rand() * N;
      let x = 0;
      while (x < N - 0.5) {
        let w = widths[0] + rand() * (widths[1] - widths[0]);
        if (N - x - w < widths[0]) w = N - x;
        c.blocks.push({ x0: start + x, w });
        x += w;
      }
    }
    for (const b of c.blocks) { b.tone = rand(); b.hue = rand(); b.bulge = rand(); b.tiltU = rand() - 0.5; b.tiltV = rand() - 0.5; }
    return c;
  });
  const wobble = fbm(24, 24, 3, 0.6, seed + 7);
  for (const c of courses) {
    const lookup = new Int32Array(N);
    const local = new Float32Array(N);
    c.blocks.forEach((b, bi) => {
      for (let k = 0; k < Math.round(b.w) + 1; k++) {
        const xf = Math.ceil(b.x0) + k;
        if (xf >= b.x0 + b.w) break;
        const x = ((xf % N) + N) % N;
        lookup[x] = bi; local[x] = xf - b.x0;
      }
    });
    for (let y = c.y0; y < c.y1; y++) {
      for (let x = 0; x < N; x++) {
        const i = y * N + x;
        const b = c.blocks[lookup[x]];
        const u = local[x], v = y - c.y0 + 0.5;
        const ch = c.y1 - c.y0;
        const edge = Math.min(u, b.w - u, v, ch - v) + (wobble[i] - 0.5) * joint * 2.2;
        layer.joint[i] = 1 - sstep(joint * 0.55, joint * 1.25, edge);
        layer.tone[i] = b.tone;
        layer.hue[i] = b.hue;
        c.paint?.(i);
        layer._edge ??= new Float32Array(N * N);
        layer._edge[i] = edge;
        layer._block ??= new Array(N * N);
        layer._block[i] = b;
        layer._uv ??= new Float32Array(N * N * 2);
        layer._uv[i * 2] = u / b.w; layer._uv[i * 2 + 1] = v / ch;
      }
    }
  }
}

function ashlar() {
  const L = newLayer();
  const joint = 2.1;
  coursed(L, { rows: 10, widths: [62, 168], joint, seed: 101, heightJitter: 0.3 });
  const rock = fbm(14, 14, 5, 0.58, 102), fine = fbm(96, 96, 2, 0.6, 103), pits = fbm(48, 48, 3, 0.55, 104);
  for (let i = 0; i < N * N; i++) {
    const b = L._block[i], e = L._edge[i];
    const face = sstep(joint * 0.7, joint * 4.2, e);
    const u = L._uv[i * 2], v = L._uv[i * 2 + 1];
    const rough = (rock[i] - 0.5) * (0.018 + 0.034 * b.bulge) + (fine[i] - 0.5) * 0.004;
    L.height[i] = face * (0.017 + rough + b.tiltU * 0.011 * (u - 0.5) + b.tiltV * 0.016 * (v - 0.5)) - L.joint[i] * 0.004;
    L.grain[i] = clamp01(0.5 + (pits[i] - 0.5) * 1.5 + (fine[i] - 0.5) * 0.7);
    L.ao[i] = 0.62 + 0.38 * sstep(0, joint * 3.4, e);
  }
  return L;
}

function brick() {
  const L = newLayer();
  const joint = 1.55;
  coursed(L, { rows: 28, joint, seed: 201, bond: 'stretcher', unit: N / 9 });
  const fine = fbm(96, 96, 2, 0.6, 203), blot = fbm(32, 32, 3, 0.6, 204);
  for (let i = 0; i < N * N; i++) {
    const e = L._edge[i];
    L.height[i] = sstep(joint * 0.5, joint * 2.4, e) * (0.006 + (fine[i] - 0.5) * 0.003);
    L.grain[i] = clamp01(0.5 + (blot[i] - 0.5) * 1.2 + (fine[i] - 0.5) * 0.8);
    L.ao[i] = 0.7 + 0.3 * sstep(0, joint * 2.6, e);
  }
  return L;
}

function slate() {
  const L = newLayer();
  const joint = 1.0;
  coursed(L, { rows: 10, widths: [44, 78], joint, seed: 301 });
  const fine = fbm(64, 96, 3, 0.6, 303);
  for (let i = 0; i < N * N; i++) {
    const v = L._uv[i * 2 + 1];
    const b = L._block[i];
    // Each course overlaps the one below, so its lower edge stands proud and throws a thin shadow line.
    L.height[i] = (1 - v) * 0.012 + (fine[i] - 0.5) * 0.003 + b.tiltU * 0.002;
    L.ao[i] = 0.55 + 0.45 * sstep(0.0, 0.2, 1 - v);
    L.grain[i] = fine[i];
    L.joint[i] *= 0.75;
  }
  return L;
}

function pantile() {
  const L = newLayer();
  const rand = mulberry32(401);
  const cols = 10, rows = 6;
  const tones = Array.from({ length: cols * rows }, () => [rand(), rand()]);
  const fine = fbm(80, 80, 3, 0.6, 403);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      const fr = (y / N) * rows, r = Math.floor(fr), v = fr - r;
      const fc = (x / N) * cols + (r % 2) * 0.04, c = Math.floor(fc), u = fc - c;
      const t = tones[(r % rows) * cols + (c % cols)];
      const roll = Math.sin(u * Math.PI * 2 - 0.6);
      L.height[i] = roll * 0.017 + (1 - v) * 0.016 + (fine[i] - 0.5) * 0.003;
      L.ao[i] = (0.62 + 0.38 * sstep(-1, 0.15, roll)) * (0.6 + 0.4 * sstep(0.0, 0.16, 1 - v));
      L.joint[i] = (1 - sstep(0.015, 0.05, 1 - v)) * 0.8;
      L.tone[i] = t[0]; L.hue[i] = t[1]; L.grain[i] = fine[i];
    }
  }
  return L;
}

/** Crushed stone: two layers of angular polygonal chips with dark gaps between them. */
function ballast() {
  const L = newLayer();
  const make = (cells, seed) => {
    const rand = mulberry32(seed);
    const pts = [];
    for (let j = 0; j < cells; j++) {
      for (let i = 0; i < cells; i++) {
        const a = rand() * Math.PI * 2;
        pts.push({ x: i + 0.12 + rand() * 0.76, y: j + 0.12 + rand() * 0.76, tone: rand(), hue: rand(), lift: rand(), tx: Math.cos(a) * (0.35 + rand() * 0.9), ty: Math.sin(a) * (0.35 + rand() * 0.9) });
      }
    }
    return (px, py, out) => {
      const gx = (px / N) * cells, gy = (py / N) * cells;
      const ix = Math.floor(gx), iy = Math.floor(gy);
      let f1 = 99, f2 = 99, best = null, bx = 0, by = 0;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const cx = (ix + di + cells) % cells, cy = (iy + dj + cells) % cells;
          const p = pts[cy * cells + cx];
          const ex = p.x + (ix + di - cx) - gx, ey = p.y + (iy + dj - cy) - gy;
          const d = ex * ex + ey * ey;
          if (d < f1) { f2 = f1; f1 = d; best = p; bx = -ex; by = -ey; } else if (d < f2) f2 = d;
        }
      }
      out.edge = Math.sqrt(f2) - Math.sqrt(f1);
      out.p = best; out.x = bx; out.y = by;
      return out;
    };
  };
  const big = make(21, 501), small = make(47, 502);
  const warp = fbm(40, 40, 2, 0.6, 503), warp2 = fbm(40, 40, 2, 0.6, 504), fine = fbm(128, 128, 2, 0.6, 505);
  const a = {}, b = {};
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      const wx = x + (warp[i] - 0.5) * 16, wy = y + (warp2[i] - 0.5) * 16;
      big((wx + N) % N, (wy + N) % N, a);
      small((wx + N) % N, (wy + N) % N, b);
      const ha = sstep(0.02, 0.2, a.edge) * (0.55 + 0.45 * a.p.lift + (a.p.tx * a.x + a.p.ty * a.y) * 0.55);
      const hb = sstep(0.02, 0.25, b.edge) * (0.3 + 0.3 * b.p.lift + (b.p.tx * b.x + b.p.ty * b.y) * 0.25);
      const useBig = ha >= hb;
      const h = Math.max(ha, hb);
      const p = useBig ? a.p : b.p;
      L.height[i] = h * 0.022 + (fine[i] - 0.5) * 0.002;
      L.tone[i] = p.tone; L.hue[i] = p.hue;
      L.grain[i] = clamp01(0.5 + (fine[i] - 0.5) * 1.6);
      L.joint[i] = 1 - sstep(0.04, 0.24, h);
      L.ao[i] = 0.22 + 0.78 * sstep(0.02, 0.55, h);
    }
  }
  return L;
}

function paving() {
  const L = newLayer();
  const joint = 1.2;
  coursed(L, { rows: 5, widths: [90, 190], joint, seed: 601 });
  const fine = fbm(80, 80, 3, 0.6, 603), blot = fbm(10, 10, 4, 0.6, 604);
  for (let i = 0; i < N * N; i++) {
    const e = L._edge[i];
    L.height[i] = sstep(0, joint * 2.5, e) * 0.006 + (fine[i] - 0.5) * 0.002;
    L.grain[i] = clamp01(0.5 + (blot[i] - 0.5) * 1.3 + (fine[i] - 0.5) * 0.9);
    L.ao[i] = 0.75 + 0.25 * sstep(0, joint * 2, e);
  }
  return L;
}

function plaster() {
  const L = newLayer();
  const a = fbm(6, 6, 6, 0.6, 701), b = fbm(96, 96, 2, 0.6, 702), c = fbm(24, 24, 3, 0.55, 703);
  for (let i = 0; i < N * N; i++) {
    L.tone[i] = clamp01(0.5 + (a[i] - 0.5) * 1.6);
    L.grain[i] = clamp01(0.5 + (b[i] - 0.5) * 1.2);
    L.hue[i] = c[i];
    L.height[i] = (b[i] - 0.5) * 0.002 + (c[i] - 0.5) * 0.004;
  }
  return L;
}

/** Boards running along u, with stretched grain and splits. */
function timber() {
  const L = newLayer();
  const rand = mulberry32(801);
  const rows = 11;
  const boards = Array.from({ length: rows }, () => [rand(), rand()]);
  const grain = fbm(4, 96, 4, 0.62, 802), split = fbm(8, 64, 3, 0.55, 803), fine = fbm(64, 128, 2, 0.6, 804);
  for (let y = 0; y < N; y++) {
    const fr = (y / N) * rows, r = Math.floor(fr), v = fr - r;
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      const g = grain[i];
      const crack = sstep(0.66, 0.74, split[i]);
      L.tone[i] = boards[r][0]; L.hue[i] = boards[r][1];
      L.grain[i] = clamp01(0.5 + (g - 0.5) * 2.2 + (fine[i] - 0.5) * 0.5 - crack * 0.35);
      L.joint[i] = Math.max(1 - sstep(0.02, 0.07, Math.min(v, 1 - v)), crack * 0.55);
      L.height[i] = sstep(0, 0.1, Math.min(v, 1 - v)) * 0.004 + (g - 0.5) * 0.004 - crack * 0.003;
      L.ao[i] = 1 - L.joint[i] * 0.35;
    }
  }
  return L;
}

export function createSurfaceTextures() {
  const makers = [ashlar, brick, slate, pantile, ballast, paving, plaster, timber];
  const albedo = new Uint8Array(N * N * 4 * LAYERS);
  const normal = new Uint8Array(N * N * 4 * LAYERS);
  makers.forEach((make, layerIndex) => {
    const L = make();
    const texel = SURF_METRES[layerIndex] / N;
    const base = layerIndex * N * N * 4;
    let minH = 1e9, maxH = -1e9;
    for (let i = 0; i < N * N; i++) { if (L.height[i] < minH) minH = L.height[i]; if (L.height[i] > maxH) maxH = L.height[i]; }
    for (let y = 0; y < N; y++) {
      const up = ((y + 1) % N) * N, down = ((y + N - 1) % N) * N, row = y * N;
      for (let x = 0; x < N; x++) {
        const i = row + x;
        const du = (L.height[row + ((x + 1) % N)] - L.height[row + ((x + N - 1) % N)]) / (2 * texel);
        const dv = (L.height[up + x] - L.height[down + x]) / (2 * texel);
        const o = base + i * 4;
        albedo[o] = Math.round(clamp01(L.tone[i]) * 255);
        albedo[o + 1] = Math.round(clamp01(L.joint[i]) * 255);
        albedo[o + 2] = Math.round(clamp01(L.grain[i]) * 255);
        albedo[o + 3] = Math.round(clamp01(L.ao[i]) * 255);
        // slopes are stored at half scale so that steep stone edges survive the 8-bit range
        normal[o] = Math.round(clamp01(0.5 - du * 0.25) * 255);
        normal[o + 1] = Math.round(clamp01(0.5 - dv * 0.25) * 255);
        normal[o + 2] = Math.round(clamp01(L.hue[i]) * 255);
        normal[o + 3] = Math.round(clamp01((L.height[i] - minH) / Math.max(1e-5, maxH - minH)) * 255);
      }
    }
  });
  const wrap = (data) => {
    const t = new THREE.DataArrayTexture(data, N, N, LAYERS);
    t.format = THREE.RGBAFormat;
    t.type = THREE.UnsignedByteType;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  return { albedo: wrap(albedo), normal: wrap(normal) };
}

/** A cluster of ivy leaves with an alpha mask, for the creepers on portals and old walls. */
export function createIvyTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d');
  c.clearRect(0, 0, size, size);
  const rand = mulberry32(911);
  const leaf = (x, y, r, a, light) => {
    c.save();
    c.translate(x, y);
    c.rotate(a);
    const hue = 70 + rand() * 38, sat = 38 + rand() * 24;
    c.fillStyle = `hsl(${hue} ${sat}% ${light}%)`;
    c.beginPath();
    // a three-lobed ivy leaf
    c.moveTo(0, -r);
    c.quadraticCurveTo(r * 0.28, -r * 0.42, r * 0.86, -r * 0.3);
    c.quadraticCurveTo(r * 0.6, r * 0.2, r * 0.42, r * 0.5);
    c.quadraticCurveTo(r * 0.1, r * 0.42, 0, r * 0.74);
    c.quadraticCurveTo(-r * 0.1, r * 0.42, -r * 0.42, r * 0.5);
    c.quadraticCurveTo(-r * 0.6, r * 0.2, -r * 0.86, -r * 0.3);
    c.quadraticCurveTo(-r * 0.28, -r * 0.42, 0, -r);
    c.fill();
    c.strokeStyle = `hsl(${hue} ${sat - 8}% ${light + 14}%)`;
    c.lineWidth = 1;
    c.beginPath(); c.moveTo(0, r * 0.6); c.lineTo(0, -r * 0.75); c.stroke();
    c.restore();
  };
  // A ragged spray, never a disc (a filled circle of leaves read from a few yards as a round green blob):
  // twigs of unequal length fanning out from low in the card, leaves strung along them, sky between them.
  const spots = [];
  const TWIGS = 8;
  for (let k = 0; k < TWIGS; k++) {
    let angle = -Math.PI / 2 + (k / (TWIGS - 1) - 0.5) * 4.3 + (rand() - 0.5) * 0.45;
    const reach = size * (0.17 + rand() * 0.23);
    const bend = (rand() - 0.5) * 1.1;
    let x = size / 2 + (rand() - 0.5) * 26, y = size * 0.57 + (rand() - 0.5) * 26;
    c.strokeStyle = 'hsl(52 24% 12%)';
    c.lineWidth = 2.6;
    c.beginPath();
    c.moveTo(x, y);
    const STEPS = 7;
    for (let j = 1; j <= STEPS; j++) {
      angle += bend / STEPS;
      x += (Math.cos(angle) * reach) / STEPS;
      y += (Math.sin(angle) * reach) / STEPS;
      c.lineTo(x, y);
      const across = (j % 2 ? 1 : -1) * (6 + rand() * 11);
      spots.push([x - Math.sin(angle) * across, y + Math.cos(angle) * across, 14.5 - (j / STEPS) * 5 + rand() * 5.5, angle + Math.PI / 2 + (j % 2 ? 0.75 : -0.75)]);
      if (rand() < 0.45) spots.push([x + (rand() - 0.5) * 24, y + (rand() - 0.5) * 24, 7 + rand() * 7, rand() * 6.28]);
    }
    c.stroke();
  }
  // the shaded leaves first, the lit ones over them
  for (let i = 0; i < spots.length; i++) {
    const [x, y, r, a] = spots[(i * 37) % spots.length];
    leaf(x, y, r, a + (rand() - 0.5) * 0.9, 9 + (i / spots.length) * 21 + rand() * 7);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.premultiplyAlpha = false;
  return tex;
}

/** Enamel station signs. One canvas per pool slot, redrawn when a new town comes up the line. */
export function createSignTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 192;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  function draw(name) {
    // a CPU canvas: its cost is small and steady, with no stall waiting on the busy GPU
    const c = canvas.getContext('2d', { willReadFrequently: true });
    c.fillStyle = '#e9e1c8';
    c.fillRect(0, 0, 1024, 192);
    c.strokeStyle = '#1f3a2c';
    c.lineWidth = 14;
    c.strokeRect(13, 13, 998, 166);
    c.lineWidth = 3;
    c.strokeRect(30, 30, 964, 132);
    const text = name.toUpperCase();
    // one measurement, then scale to fit: repeated font changes are surprisingly dear
    const font = (size) => `700 ${size}px "Gill Sans MT", "Gill Sans", "Trebuchet MS", Georgia, sans-serif`;
    c.font = font(100);
    c.font = font(Math.max(40, Math.min(104, Math.floor((100 * 900) / c.measureText(text).width))));
    c.fillStyle = '#1d2f25';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(text, 512, 101);
    // years of rain: faint grime along the bottom and a couple of rust spots
    const grime = c.createLinearGradient(0, 110, 0, 192);
    grime.addColorStop(0, 'rgba(90,70,40,0)');
    grime.addColorStop(1, 'rgba(90,70,40,0.3)');
    c.fillStyle = grime;
    c.fillRect(0, 110, 1024, 82);
    const rand = mulberry32(name.length * 977 + name.charCodeAt(0));
    for (let i = 0; i < 26; i++) {
      c.fillStyle = `rgba(120,62,24,${0.12 + rand() * 0.3})`;
      c.beginPath();
      c.arc(rand() * 1024, rand() < 0.5 ? rand() * 24 : 168 + rand() * 24, 1 + rand() * 5, 0, Math.PI * 2);
      c.fill();
    }
    tex.needsUpdate = true;
  }
  draw('Thorncombe Junction');   // primes the font cache behind the loading screen
  return { texture: tex, draw };
}
