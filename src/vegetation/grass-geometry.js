// Clump meshes for the three grass rings. x and z are metres around the clump centre; y is in units of
// the instance height. Ribbons carry their tangent, and are turned toward the camera in the vertex shader.
//   aBlade = [half width (signed, metres), height fraction, part, random]
//   part: 0 stem or leaf, 1 ear or seed head, 2 flower head (aTan.xy = corner offset), 3 far card
import * as THREE from 'three/webgpu';
import { mulberry32 } from '../core/rng.js';
import { GRASS_CELLS } from './grass-textures.js';

class Clump {
  constructor() { this.pos = []; this.tan = []; this.blade = []; this.uv = []; this.idx = []; this.n = 0; }
  vert(p, t, w, h, part, rnd, u, v) {
    this.pos.push(p[0], p[1], p[2]);
    this.tan.push(t[0], t[1], t[2]);
    this.blade.push(w, h, part, rnd);
    this.uv.push(u, v);
    return this.n++;
  }
  /** Ribbon along `pts` with half widths `widths`; a zero width at the tip closes it to a point. */
  ribbon(pts, widths, part, rnd, uvRect, vFrom = 1, vTo = 0) {
    const solid = uvRect === GRASS_CELLS.solid;
    const rows = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const t = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const f = i / (pts.length - 1);
      const v = solid ? (uvRect[1] + uvRect[3]) / 2 : uvRect[1] + (uvRect[3] - uvRect[1]) * (vFrom + (vTo - vFrom) * f);
      const u0 = solid ? (uvRect[0] + uvRect[2]) / 2 : uvRect[0];
      const u1 = solid ? u0 : uvRect[2];
      const h = Math.max(0, pts[i][1]);
      if (widths[i] === 0 && i === pts.length - 1) rows.push([this.vert(pts[i], t, 0, h, part, rnd, (u0 + u1) / 2, v)]);
      else rows.push([this.vert(pts[i], t, -widths[i], h, part, rnd, u0, v), this.vert(pts[i], t, widths[i], h, part, rnd, u1, v)]);
    }
    for (let i = 0; i < rows.length - 1; i++) {
      const a = rows[i], b = rows[i + 1];
      if (b.length === 1) this.idx.push(a[0], a[1], b[0]);
      else this.idx.push(a[0], a[1], b[0], a[1], b[1], b[0]);
    }
  }
  /** A small card that turns toward the camera and tips up toward the sky (flower heads). */
  head(centre, radius, rnd, uvRect) {
    const ids = [];
    for (const [cx, cy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const u = uvRect[0] + (uvRect[2] - uvRect[0]) * (cx * 0.5 + 0.5);
      const v = uvRect[1] + (uvRect[3] - uvRect[1]) * (cy * 0.5 + 0.5);
      ids.push(this.vert(centre, [cx * radius, cy * radius, 0], 0, centre[1], 2, rnd, u, v));
    }
    this.idx.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aTan', new THREE.Float32BufferAttribute(this.tan, 3));
    g.setAttribute('aBlade', new THREE.Float32BufferAttribute(this.blade, 4));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    return g;
  }
}

const range = (r, a, b) => a + (b - a) * r();
const inDisc = (r, radius, i, n) => {
  const a = i * 2.39996 + r() * 0.9, q = radius * Math.sqrt((i + range(r, 0.1, 0.9)) / n);
  return [Math.cos(a) * q, Math.sin(a) * q];
};
function curvePts(base, height, dir, lean, segments, power = 2) {
  const pts = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    pts.push([base[0] + dir[0] * lean * Math.pow(t, power), height * (t - 0.12 * lean * t * t), base[1] + dir[1] * lean * Math.pow(t, power)]);
  }
  return pts;
}
/** The nodding axis of an ear: starts along the stalk and curls over toward `dir`. */
function earAxis(tip, dir, length, droop, segments, start) {
  const pts = [tip.slice()];
  let p = tip.slice();
  for (let i = 1; i <= segments; i++) {
    const a = start + droop * (i / segments);
    const step = length / segments;
    p = [p[0] + dir[0] * Math.sin(a) * step, p[1] + Math.cos(a) * step * 1.08, p[2] + dir[1] * Math.sin(a) * step];
    pts.push(p);
  }
  return pts;
}

function wheatStalks(r, count, radius) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const base = inDisc(r, radius, i, count);
    const a = range(r, 0, 6.283);
    const dir = [Math.cos(a), Math.sin(a)];
    const height = range(r, 0.68, 0.98) * (r() < 0.12 ? 1.12 : 1);
    const lean = range(r, 0.02, 0.16);
    // most ears stand or nod; only a few hang right over
    out.push({ base, dir, height, lean, droop: 0.15 + 1.75 * r() ** 1.7, variant: Math.floor(range(r, 0, 3.999)), rnd: r(), earLen: range(r, 0.19, 0.26) });
  }
  return out;
}

/** The awns: fine pale bristles rising past the ear. As stem ribbons they never fall below a pixel, so the
 *  low sun picks them out as a bright whiskered fringe along the top of the crop. */
function awns(clump, r, axis, s, count, width) {
  for (let i = 0; i < count; i++) {
    const from = axis[Math.max(0, axis.length - 2 - (i % 2))];
    const tip = axis[axis.length - 1];
    const a = range(r, 0, 6.283), spread = range(r, 0.025, 0.06), reach = range(r, 0.07, 0.13);
    const end = [tip[0] + Math.cos(a) * spread, tip[1] + reach, tip[2] + Math.sin(a) * spread];
    clump.ribbon([from, end], [width, 0], 0, s.rnd, GRASS_CELLS.solid);
  }
}

export function wheatNear(seed = 11) {
  const r = mulberry32(seed);
  const stems = new Clump(), ears = new Clump();
  for (const s of wheatStalks(r, 12, 0.2)) {
    const pts = curvePts(s.base, s.height, s.dir, s.lean, 3);
    stems.ribbon(pts, [0.0032, 0.0028, 0.0024, 0.0019], 0, s.rnd, GRASS_CELLS.solid);
    // Dry flag leaves hang from the stalk.
    if (r() < 0.8) {
      const t = range(r, 0.22, 0.62);
      const from = [s.base[0] + s.dir[0] * s.lean * t * t, s.height * t, s.base[1] + s.dir[1] * s.lean * t * t];
      const a = range(r, 0, 6.283), reach = range(r, 0.09, 0.22);
      const mid = [from[0] + Math.cos(a) * reach * 0.55, from[1] + range(r, 0.04, 0.13), from[2] + Math.sin(a) * reach * 0.55];
      const end = [from[0] + Math.cos(a) * reach, from[1] + range(r, -0.1, 0.05), from[2] + Math.sin(a) * reach];
      stems.ribbon([from, mid, end], [0.0052, 0.004, 0], 0, r(), GRASS_CELLS.solid);
    }
    // Withered lower leaves close the dark foot of the crop.
    {
      const a = range(r, 0, 6.283), reach = range(r, 0.05, 0.16);
      const from = [s.base[0] + range(r, -0.05, 0.05), 0, s.base[1] + range(r, -0.05, 0.05)];
      stems.ribbon([from, [from[0] + Math.cos(a) * reach * 0.5, range(r, 0.14, 0.3), from[2] + Math.sin(a) * reach * 0.5], [from[0] + Math.cos(a) * reach, range(r, 0.1, 0.34), from[2] + Math.sin(a) * reach]], [0.009, 0.007, 0], 0, r(), GRASS_CELLS.solid);
    }
    const start = Math.atan(s.lean * 2 / Math.max(0.3, s.height));
    const axis = earAxis(pts[3], s.dir, s.earLen, s.droop, 3, start);
    ears.ribbon(axis, [0.027, 0.032, 0.033, 0.03], 1, s.rnd, GRASS_CELLS.ear[s.variant], 1, 0);
    awns(stems, r, axis, s, 3, 0.0011);
  }
  return { stems: stems.build(), heads: ears.build() };
}

export function wheatMid(seed = 23) {
  const r = mulberry32(seed);
  const c = new Clump();
  for (const s of wheatStalks(r, 9, 0.36)) {
    const pts = curvePts(s.base, s.height, s.dir, s.lean, 2);
    c.ribbon(pts, [0.0055, 0.0045, 0.0038], 0, s.rnd, GRASS_CELLS.solid);
    const axis = earAxis(pts[2], s.dir, s.earLen * 1.08, s.droop, 2, 0.1);
    c.ribbon(axis, [0.035, 0.043, 0.039], 1, s.rnd, GRASS_CELLS.ear[s.variant], 1, 0);
    awns(c, r, axis, s, 2, 0.0014);
    if (r() < 0.5) {
      const a = range(r, 0, 6.283);
      const from = [s.base[0], s.height * 0.35, s.base[1]];
      c.ribbon([from, [from[0] + Math.cos(a) * 0.1, from[1] + 0.12, from[2] + Math.sin(a) * 0.1], [from[0] + Math.cos(a) * 0.2, from[1] + 0.08, from[2] + Math.sin(a) * 0.2]], [0.008, 0.006, 0], 0, r(), GRASS_CELLS.solid);
    }
  }
  return c.build();
}

function cards(seed, cell, { count, radius, width, height, span }) {
  const r = mulberry32(seed);
  const c = new Clump();
  for (let i = 0; i < count; i++) {
    const [x, z] = inDisc(r, radius, i, count);
    const h = height * range(r, 0.86, 1.14);
    const u0 = range(r, 0, 1 - span);
    const du = cell[2] - cell[0];
    const sub = [cell[0] + du * u0, cell[1], cell[0] + du * (u0 + span), cell[3]];
    c.ribbon([[x, -0.04, z], [x, h, z]], [width / 2, width / 2], 3, r(), sub, 1, 0);
  }
  return c.build();
}
export const wheatFar = () => cards(31, GRASS_CELLS.wheatCard, { count: 4, radius: 0.72, width: 1.05, height: 1.04, span: 0.27 });
export const grassFar = () => cards(37, GRASS_CELLS.grassCard, { count: 5, radius: 0.76, width: 0.92, height: 1.02, span: 0.22 });

function blades(c, r, count, radius, segments, width, uvRect) {
  for (let i = 0; i < count; i++) {
    const base = inDisc(r, radius, i, count);
    const out = Math.atan2(base[1], base[0]) + range(r, -1.2, 1.2);
    const dir = [Math.cos(out), Math.sin(out)];
    const height = 0.26 + Math.pow(r(), 0.9) * 0.74;
    const lean = range(r, 0.05, 0.42) * (1.2 - height * 0.4);
    const pts = curvePts(base, height, dir, lean, segments, 2.2);
    const w = width * range(r, 0.7, 1.3);
    const widths = pts.map((_, k) => (k === segments ? 0 : w * (1 - 0.45 * (k / segments))));
    c.ribbon(pts, widths, 0, r(), uvRect);
  }
}
function seedStems(c, r, count, radius, headWidth, headLength, stemWidth) {
  for (let i = 0; i < count; i++) {
    const base = inDisc(r, radius, i, count);
    const a = range(r, 0, 6.283);
    const dir = [Math.cos(a), Math.sin(a)];
    const height = range(r, 0.72, 1.12);
    const lean = range(r, 0.04, 0.24);
    const pts = curvePts(base, height, dir, lean, 2, 2);
    const rnd = r();
    c.ribbon(pts, [stemWidth, stemWidth * 0.85, stemWidth * 0.7], 0, rnd, GRASS_CELLS.solid);
    const kind = Math.floor(range(r, 0, 3.999)) % 3;
    const axis = earAxis(pts[2], dir, headLength * range(r, 0.8, 1.2), range(r, 0.15, 1.1), 2, 0.15);
    c.ribbon(axis, [headWidth * 0.9, headWidth, headWidth * 0.9], 1, rnd, GRASS_CELLS.seed[kind], 1, 0);
  }
}

export function grassNear(seed = 41) {
  const r = mulberry32(seed);
  const stems = new Clump(), heads = new Clump();
  blades(stems, r, 30, 0.2, 3, 0.0055, GRASS_CELLS.solid);
  seedStems(heads, r, 4, 0.15, 0.03, 0.17, 0.0022);
  return { stems: stems.build(), heads: heads.build() };
}

export function grassMid(seed = 47) {
  const r = mulberry32(seed);
  const c = new Clump();
  blades(c, r, 17, 0.38, 2, 0.0105, GRASS_CELLS.solid);
  seedStems(c, r, 3, 0.3, 0.045, 0.2, 0.0042);
  return c.build();
}

export function flowers(seed, { count, radius, head, leaves }) {
  const r = mulberry32(seed);
  const c = new Clump();
  for (let i = 0; i < count; i++) {
    const base = inDisc(r, radius, i, count);
    const a = range(r, 0, 6.283);
    const dir = [Math.cos(a), Math.sin(a)];
    const height = range(r, 0.55, 1.0);
    const pts = curvePts(base, height, dir, range(r, 0.02, 0.14), 2);
    const rnd = r();
    c.ribbon(pts, [0.0032, 0.0028, 0.0022], 0, rnd, GRASS_CELLS.solid);
    c.head(pts[2], head * range(r, 0.72, 1.25), rnd, GRASS_CELLS.flower[0]);
  }
  blades(c, r, leaves, radius, 2, 0.008, GRASS_CELLS.solid);
  return c.build();
}

/** A stand of reeds, in metres: arching blades, feathery plumes and a few brown cat's-tails. */
export function reedClump(seed = 67) {
  const r = mulberry32(seed);
  const c = new Clump();
  for (let i = 0; i < 22; i++) {
    const base = inDisc(r, 0.5, i, 22);
    const a = range(r, 0, 6.283);
    const dir = [Math.cos(a), Math.sin(a)];
    const height = range(r, 0.75, 1.65);
    const lean = range(r, 0.06, 0.55);
    const pts = curvePts(base, height, dir, lean, 3, 2.4);
    const w = range(r, 0.007, 0.013);
    c.ribbon(pts, [w, w * 0.9, w * 0.62, 0], 0, r(), GRASS_CELLS.solid);
  }
  for (let i = 0; i < 7; i++) {
    const base = inDisc(r, 0.42, i, 7);
    const a = range(r, 0, 6.283);
    const dir = [Math.cos(a), Math.sin(a)];
    const height = range(r, 1.35, 1.9);
    const lean = range(r, 0.04, 0.2);
    const pts = curvePts(base, height, dir, lean, 2);
    const cattail = i > 4;
    const rnd = cattail ? range(r, 0.82, 0.98) : range(r, 0.05, 0.68);
    c.ribbon(pts, [0.0055, 0.0045, 0.0035], 0, rnd * 0.7, GRASS_CELLS.solid);
    const axis = earAxis(pts[2], dir, cattail ? 0.24 : 0.36, cattail ? 0.1 : range(r, 0.4, 1.3), 2, 0.08);
    const half = cattail ? 0.032 : 0.07;
    c.ribbon(axis, [half, half * 1.05, half], 1, rnd, GRASS_CELLS.seed[cattail ? 0 : 3], 1, 0);
  }
  return c.build();
}
