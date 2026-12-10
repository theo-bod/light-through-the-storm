// Small procedural-geometry toolkit for the train: parts (raw indexed triangles) are generated here,
// then merged into a few big buffers per vehicle and material. Winding is CCW seen from outside.
import * as THREE from 'three/webgpu';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _nm = new THREE.Matrix3();
const _m = new THREE.Matrix4();

export class Part {
  constructor() { this.p = []; this.n = []; this.t = []; this.i = []; }
  get count() { return this.p.length / 3; }
  vert(x, y, z, nx = 0, ny = 1, nz = 0, u = 0, v = 0) {
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.t.push(u, v);
    return this.p.length / 3 - 1;
  }
  tri(a, b, c) { this.i.push(a, b, c); return this; }
  quad(a, b, c, d) { this.i.push(a, b, c, a, c, d); return this; }
  clone() {
    const q = new Part();
    q.p = this.p.slice(); q.n = this.n.slice(); q.t = this.t.slice(); q.i = this.i.slice();
    return q;
  }
  append(other) {
    const base = this.count;
    for (const v of other.p) this.p.push(v);
    for (const v of other.n) this.n.push(v);
    for (const v of other.t) this.t.push(v);
    for (const v of other.i) this.i.push(v + base);
    return this;
  }
  apply(matrix) {
    _nm.getNormalMatrix(matrix);
    const p = this.p, n = this.n;
    for (let k = 0; k < p.length; k += 3) {
      _v.set(p[k], p[k + 1], p[k + 2]).applyMatrix4(matrix);
      p[k] = _v.x; p[k + 1] = _v.y; p[k + 2] = _v.z;
      _n.set(n[k], n[k + 1], n[k + 2]).applyMatrix3(_nm).normalize();
      n[k] = _n.x; n[k + 1] = _n.y; n[k + 2] = _n.z;
    }
    if (matrix.determinant() < 0) this.flipWinding();
    return this;
  }
  flipWinding() {
    const i = this.i;
    for (let k = 0; k < i.length; k += 3) { const t = i[k + 1]; i[k + 1] = i[k + 2]; i[k + 2] = t; }
    return this;
  }
  /** Turn the surface inside out. */
  flip() {
    for (let k = 0; k < this.n.length; k++) this.n[k] = -this.n[k];
    return this.flipWinding();
  }
  at(x, y, z) { return this.apply(_m.makeTranslation(x, y, z)); }
  rx(a) { return this.apply(_m.makeRotationX(a)); }
  ry(a) { return this.apply(_m.makeRotationY(a)); }
  rz(a) { return this.apply(_m.makeRotationZ(a)); }
  scale(x, y = x, z = x) { return this.apply(_m.makeScale(x, y, z)); }
  /** A copy reflected through the x = 0 plane. */
  mirrorX() { return this.clone().apply(new THREE.Matrix4().makeScale(-1, 1, 1)); }
  /** Move every vertex through fn(x, y, z) -> [x, y, z] and rebuild smooth normals. */
  warp(fn, recompute = true) {
    const p = this.p;
    for (let k = 0; k < p.length; k += 3) {
      const r = fn(p[k], p[k + 1], p[k + 2]);
      p[k] = r[0]; p[k + 1] = r[1]; p[k + 2] = r[2];
    }
    if (recompute) this.computeNormals();
    return this;
  }
  computeNormals() {
    const p = this.p, n = this.n, ix = this.i;
    n.fill(0);
    for (let k = 0; k < ix.length; k += 3) {
      const a = ix[k] * 3, b = ix[k + 1] * 3, c = ix[k + 2] * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      for (const q of [a, b, c]) { n[q] += x; n[q + 1] += y; n[q + 2] += z; }
    }
    for (let k = 0; k < n.length; k += 3) {
      const l = Math.hypot(n[k], n[k + 1], n[k + 2]) || 1;
      n[k] /= l; n[k + 1] /= l; n[k + 2] /= l;
      if (n[k] === 0 && n[k + 1] === 0 && n[k + 2] === 0) n[k + 1] = 1;
    }
    return this;
  }
  /** Split into flat-shaded triangles. */
  faceted() {
    const q = new Part();
    for (let k = 0; k < this.i.length; k += 3) {
      const base = q.count;
      for (let j = 0; j < 3; j++) {
        const v = this.i[k + j];
        q.vert(this.p[v * 3], this.p[v * 3 + 1], this.p[v * 3 + 2], 0, 1, 0, this.t[v * 2], this.t[v * 2 + 1]);
      }
      q.tri(base, base + 1, base + 2);
    }
    return q.computeNormals();
  }
}

export function fromGeometry(geometry) {
  if (!geometry.attributes.normal) geometry.computeVertexNormals();
  const part = new Part();
  const pos = geometry.attributes.position, nor = geometry.attributes.normal, uv = geometry.attributes.uv;
  for (let k = 0; k < pos.count; k++) {
    part.vert(pos.getX(k), pos.getY(k), pos.getZ(k), nor.getX(k), nor.getY(k), nor.getZ(k), uv ? uv.getX(k) : 0, uv ? uv.getY(k) : 0);
  }
  if (geometry.index) for (let k = 0; k < geometry.index.count; k++) part.i.push(geometry.index.getX(k));
  else for (let k = 0; k < pos.count; k++) part.i.push(k);
  geometry.dispose();
  return part;
}

/** Box centred on the origin; r > 0 rounds every edge. */
export function box(w, h, d, r = 0, seg = 2) {
  const radius = Math.min(r, Math.min(w, h, d) * 0.49);
  return fromGeometry(radius > 0 ? new RoundedBoxGeometry(w, h, d, seg, radius) : new THREE.BoxGeometry(w, h, d));
}

/** Box from min/max corners. */
export function slab(x0, x1, y0, y1, z0, z1, r = 0, seg = 2) {
  return box(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0), r, seg)
    .at((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
}

/** A box with extra vertices (for per-vertex baked lighting). */
export function boxDense(w, h, d, step = 0.08) {
  const n = (v) => Math.max(1, Math.ceil(v / step));
  return fromGeometry(new THREE.BoxGeometry(w, h, d, n(w), n(h), n(d)));
}

export function slabDense(x0, x1, y0, y1, z0, z1, step = 0.08) {
  return boxDense(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0), step)
    .at((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
}

/**
 * Revolve a profile [[radius, height], ...] about +Y. Going "up" the profile, the surface faces outward.
 * Corners sharper than `crease` get split normals.
 */
export function lathe(profile, seg = 24, { crease = 0.7, a0 = 0, a1 = Math.PI * 2 } = {}) {
  const part = new Part();
  const norms = [];
  for (let k = 0; k < profile.length - 1; k++) {
    const dr = profile[k + 1][0] - profile[k][0], dy = profile[k + 1][1] - profile[k][1];
    const l = Math.hypot(dr, dy);
    norms.push(l < 1e-7 ? null : [dy / l, -dr / l]);
  }
  let vAccum = 0;
  const rings = [];
  const ring = (r, y, nr, ny, v) => {
    const start = part.count;
    for (let j = 0; j <= seg; j++) {
      const a = a0 + ((a1 - a0) * j) / seg;
      const s = Math.sin(a), c = Math.cos(a);
      part.vert(r * s, y, r * c, nr * s, ny, nr * c, j / seg, v);
    }
    return start;
  };
  const join = (lo, hi) => {
    for (let j = 0; j < seg; j++) part.quad(lo + j, lo + j + 1, hi + j + 1, hi + j);
  };
  for (let k = 0; k < profile.length - 1; k++) {
    const nk = norms[k];
    if (!nk) continue;
    const blend = (other) => {
      if (!other) return nk;
      const dot = nk[0] * other[0] + nk[1] * other[1];
      if (dot < Math.cos(crease)) return nk;
      const x = nk[0] + other[0], y = nk[1] + other[1];
      const l = Math.hypot(x, y) || 1;
      return [x / l, y / l];
    };
    const prev = norms.slice(0, k).reverse().find((q) => q);
    const next = norms.slice(k + 1).find((q) => q);
    const na = blend(prev), nb = blend(next);
    const len = Math.hypot(profile[k + 1][0] - profile[k][0], profile[k + 1][1] - profile[k][1]);
    const lo = ring(profile[k][0], profile[k][1], na[0], na[1], vAccum);
    vAccum += len;
    const hi = ring(profile[k + 1][0], profile[k + 1][1], nb[0], nb[1], vAccum);
    join(lo, hi);
    rings.push(lo);
  }
  return part;
}

/** Turn a +Y-axis part so its axis lies along 'x', 'y' or 'z'. */
export function toAxis(part, axis) {
  if (axis === 'z') part.rx(Math.PI / 2);
  else if (axis === 'x') part.rz(-Math.PI / 2);
  return part;
}

/** Capped cylinder (or cone: r at -len/2, r2 at +len/2) centred on the origin. */
export function cyl(r, len, seg = 16, axis = 'y', r2 = r) {
  const h = len / 2;
  return toAxis(lathe([[0, -h], [r, -h], [r2, h], [0, h]], seg, { crease: 0.5 }), axis);
}

/** Cylinder from point a to point b. */
export function rodBetween(a, b, r, seg = 8, r2 = r) {
  const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = dir.length();
  const part = cyl(r, len, seg, 'y', r2);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  part.apply(new THREE.Matrix4().makeRotationFromQuaternion(q));
  return part.at((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
}

export function tube(points, r, radial = 8, tubular = null, closed = false) {
  const pts = points.map((q) => new THREE.Vector3(q[0], q[1], q[2]));
  const curve = new THREE.CatmullRomCurve3(pts, closed, 'centripetal');
  const n = tubular ?? Math.max(8, Math.ceil(curve.getLength() / 0.06));
  const part = fromGeometry(new THREE.TubeGeometry(curve, n, r, radial, closed));
  if (!closed) {
    for (const [t, sign] of [[0, -1], [1, 1]]) {
      const c = curve.getPointAt(t), d = curve.getTangentAt(t).multiplyScalar(sign);
      const cap = lathe([[r, 0], [0, 0]], radial, {});
      cap.apply(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d)));
      part.append(cap.at(c.x, c.y, c.z));
    }
  }
  return part;
}

export function torus(R, r, radial = 6, tubular = 32, arc = Math.PI * 2) {
  return fromGeometry(new THREE.TorusGeometry(R, r, radial, tubular, arc));
}

export function sphere(r, w = 12, h = 8) {
  return fromGeometry(new THREE.SphereGeometry(r, w, h));
}

/**
 * Grid surface fn(u, v) -> [x, y, z] for u, v in [0, 1]. `hint(x,y,z)` returns the way it should face.
 * Texture coordinates are (u, v).
 */
export function surface(fn, nu, nv, hint = null) {
  const part = new Part();
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      const r = fn(i / nu, j / nv);
      part.vert(r[0], r[1], r[2], 0, 1, 0, i / nu, j / nv);
    }
  }
  const w = nu + 1;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * w + i;
      part.quad(a, a + 1, a + w + 1, a + w);
    }
  }
  part.computeNormals();
  if (hint) orient(part, hint);
  return part;
}

/** Flip the whole part if its faces mostly disagree with hint(x, y, z) -> [nx, ny, nz]. */
export function orient(part, hint) {
  const p = part.p, ix = part.i;
  let score = 0;
  for (let k = 0; k < ix.length; k += 3) {
    const a = ix[k] * 3, b = ix[k + 1] * 3, c = ix[k + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const h = hint((p[a] + p[b] + p[c]) / 3, (p[a + 1] + p[b + 1] + p[c + 1]) / 3, (p[a + 2] + p[b + 2] + p[c + 2]) / 3);
    score += nx * h[0] + ny * h[1] + nz * h[2];
  }
  if (score < 0) part.flip();
  return part;
}

/** Flat polygon with holes. 2D points [a, b] are mapped by map(a, b) -> [x, y, z]; every face gets `normal`. */
export function polygon(outer, holes, map, normal) {
  const contour = outer.map((q) => new THREE.Vector2(q[0], q[1]));
  const holeV = holes.map((h) => h.map((q) => new THREE.Vector2(q[0], q[1])));
  const faces = THREE.ShapeUtils.triangulateShape(contour, holeV);
  const all = outer.concat(...holes);
  const part = new Part();
  for (const q of all) {
    const r = map(q[0], q[1]);
    part.vert(r[0], r[1], r[2], normal[0], normal[1], normal[2], q[0], q[1]);
  }
  for (const f of faces) {
    const a = f[0] * 3, b = f[1] * 3, c = f[2] * 3, p = part.p;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const dot = (uy * vz - uz * vy) * normal[0] + (uz * vx - ux * vz) * normal[1] + (ux * vy - uy * vx) * normal[2];
    if (dot >= 0) part.tri(f[0], f[1], f[2]);
    else part.tri(f[0], f[2], f[1]);
  }
  return part;
}

/** Band between two 3D loops of equal length, flat shaded per quad, facing hint(centroid). */
export function strip(loopA, loopB, hint, closed = true, smooth = false) {
  const part = new Part();
  const n = loopA.length;
  const last = closed ? n : n - 1;
  if (smooth) {
    for (let k = 0; k < n; k++) {
      part.vert(...loopA[k], 0, 1, 0, k / n, 0);
      part.vert(...loopB[k], 0, 1, 0, k / n, 1);
    }
    for (let k = 0; k < last; k++) {
      const a = k * 2, b = ((k + 1) % n) * 2;
      part.quad(a, b, b + 1, a + 1);
    }
    part.computeNormals();
    return orient(part, hint);
  }
  for (let k = 0; k < last; k++) {
    const m = (k + 1) % n;
    const q = new Part();
    q.vert(...loopA[k], 0, 1, 0, k / n, 0); q.vert(...loopA[m], 0, 1, 0, (k + 1) / n, 0);
    q.vert(...loopB[m], 0, 1, 0, (k + 1) / n, 1); q.vert(...loopB[k], 0, 1, 0, k / n, 1);
    q.quad(0, 1, 2, 3);
    q.computeNormals();
    orient(q, hint);
    part.append(q);
  }
  return part;
}

/** Rounded rectangle outline, counter-clockwise, with a fixed point count so loops can be bridged. */
export function roundedRect(cx, cy, w, h, r, cs = 6) {
  const rad = Math.max(0.001, Math.min(r, w / 2 - 0.0005, h / 2 - 0.0005));
  const hw = w / 2 - rad, hh = h / 2 - rad;
  const pts = [];
  const corners = [[hw, -hh, -Math.PI / 2], [hw, hh, 0], [-hw, hh, Math.PI / 2], [-hw, -hh, Math.PI]];
  for (const [ox, oy, start] of corners) {
    for (let k = 0; k <= cs; k++) {
      const a = start + (Math.PI / 2) * (k / cs);
      pts.push([cx + ox + Math.cos(a) * rad, cy + oy + Math.sin(a) * rad]);
    }
  }
  return pts;
}

export function ellipsePts(cx, cy, rx, ry, n = 32) {
  const pts = [];
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  return pts;
}

/**
 * A moulding swept round an outline. `outline(offset)` returns the loop grown by `offset`; `profile` is
 * [[offset, height], ...] from outside to inside; map(a, b, height) places it; `up` is the +height direction.
 */
export function moulding(outline, profile, map, up) {
  const part = new Part();
  const loops = profile.map(([o, h]) => outline(o).map(([a, b]) => map(a, b, h)));
  const centre = [0, 0, 0];
  for (const q of loops[0]) { centre[0] += q[0] / loops[0].length; centre[1] += q[1] / loops[0].length; centre[2] += q[2] / loops[0].length; }
  for (let k = 0; k < loops.length - 1; k++) {
    // Profile runs inward, so the visible face is the segment direction turned toward +height.
    const radial = profile[k + 1][1] - profile[k][1];
    const along = -(profile[k + 1][0] - profile[k][0]);
    part.append(strip(loops[k], loops[k + 1], (x, y, z) => {
      const ox = x - centre[0], oy = y - centre[1], oz = z - centre[2];
      const d = ox * up[0] + oy * up[1] + oz * up[2];
      const rx = ox - d * up[0], ry = oy - d * up[1], rz = oz - d * up[2];
      const l = Math.hypot(rx, ry, rz) || 1;
      return [up[0] * along + (rx / l) * radial, up[1] * along + (ry / l) * radial, up[2] * along + (rz / l) * radial];
    }, true, false));
  }
  return part;
}

/** Extrude a 2D outline (in XY) from z = -depth/2 to +depth/2, with an optional rounded bevel. */
export function extrude(points, depth, { bevel = 0, bevelSeg = 1, holes = [], curve = 8 } = {}) {
  const shape = new THREE.Shape(points.map((q) => new THREE.Vector2(q[0], q[1])));
  for (const h of holes) shape.holes.push(new THREE.Path(h.map((q) => new THREE.Vector2(q[0], q[1]))));
  const inner = Math.max(0.001, depth - bevel * 2);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: inner, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel,
    bevelSegments: bevelSeg, curveSegments: curve, steps: 1,
  });
  const part = fromGeometry(geometry);
  return part.at(0, 0, -inner / 2);
}

/** Extrude a (z, y) outline across x from x0 to x1. */
export function extrudeSide(points, x0, x1, opts) {
  // Build in XY with X = z, then swing so local X becomes world +Z and local Z becomes world -X.
  const part = extrude(points, Math.abs(x1 - x0), opts);
  part.ry(-Math.PI / 2);
  return part.at((x0 + x1) / 2, 0, 0);
}

/**
 * Collects parts into one BufferGeometry with extra per-vertex attributes.
 * layout: { name: [itemSize, defaultValue[]] }. A style value is an array or fn(x,y,z,nx,ny,nz,u,v).
 */
export class Bucket {
  constructor(layout) {
    this.layout = layout;
    this.pos = []; this.nor = []; this.idx = [];
    this.extra = {};
    for (const key of Object.keys(layout)) this.extra[key] = [];
  }
  get count() { return this.pos.length / 3; }
  get triangles() { return this.idx.length / 3; }
  add(part, style = {}) {
    const base = this.count;
    const { p, n, t } = part;
    for (let k = 0; k < p.length; k++) { this.pos.push(p[k]); this.nor.push(n[k]); }
    for (const [key, [size, def]] of Object.entries(this.layout)) {
      const value = style[key] ?? def;
      const out = this.extra[key];
      if (typeof value === 'function') {
        for (let v = 0; v < part.count; v++) {
          const r = value(p[v * 3], p[v * 3 + 1], p[v * 3 + 2], n[v * 3], n[v * 3 + 1], n[v * 3 + 2], t[v * 2], t[v * 2 + 1]);
          for (let c = 0; c < size; c++) out.push(r[c]);
        }
      } else {
        for (let v = 0; v < part.count; v++) for (let c = 0; c < size; c++) out.push(value[c]);
      }
    }
    for (const v of part.i) this.idx.push(v + base);
    return this;
  }
  /** Add the part and its mirror image. Pass a second style for the mirrored copy if it differs. */
  pair(part, style, mirrorStyle = style) {
    this.add(part, style);
    this.add(part.mirrorX(), mirrorStyle);
    return this;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    for (const [key, [size]] of Object.entries(this.layout)) g.setAttribute(key, new THREE.Float32BufferAttribute(this.extra[key], size));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}
