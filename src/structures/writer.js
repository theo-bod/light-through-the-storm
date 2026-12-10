// A small mesh compiler: everything built here (stone, brick, slate, iron, timber) is written into plain
// arrays and turned into one indexed geometry per material, so a whole viaduct or station is a few draws.
// Faces are oriented from the intended normal, so winding can never be wrong.
import * as THREE from 'three/webgpu';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const _n = new THREE.Vector3();

/** A growable typed array. Plain JS arrays of this size churn the garbage collector into visible pauses. */
export class List {
  constructor(Type = Float32Array, capacity = 1024) {
    this.a = new Type(capacity);
    this.length = 0;
  }

  reserve(extra) {
    if (this.length + extra <= this.a.length) return;
    const next = new this.a.constructor(Math.max(this.a.length * 2, this.length + extra));
    next.set(this.a);
    this.a = next;
  }

  push2(x, y) { this.reserve(2); const a = this.a; let n = this.length; a[n++] = x; a[n++] = y; this.length = n; }
  push3(x, y, z) { this.reserve(3); const a = this.a; let n = this.length; a[n++] = x; a[n++] = y; a[n++] = z; this.length = n; }
  push4(x, y, z, w) { this.reserve(4); const a = this.a; let n = this.length; a[n++] = x; a[n++] = y; a[n++] = z; a[n++] = w; this.length = n; }
  push1(x) { this.reserve(1); this.a[this.length++] = x; }
  copy() { return this.a.slice(0, this.length); }
}

export class Writer {
  /** extras: { name: itemSize } of the additional per-vertex attributes this writer carries. */
  constructor(extras = {}) {
    this.extras = extras;
    this.names = Object.keys(extras);
    this.reset();
  }

  reset() {
    this.p = new List(); this.n = new List(); this.u = new List(); this.idx = new List(Uint32Array);
    this.x = {};
    this.cur = {};
    for (const name of this.names) { this.x[name] = new List(); this.cur[name] = new Array(this.extras[name]).fill(0); }
    this.count = 0;
    this.matrix = null;
    this.normalMatrix = null;
    this.stack = [];
  }

  /** Current value of a per-vertex attribute for everything written next. */
  set(name, ...values) {
    const c = this.cur[name];
    for (let i = 0; i < c.length; i++) c[i] = values[i] ?? 0;
    return this;
  }

  push(matrix) {
    this.stack.push(this.matrix);
    const m = this.matrix ? this.matrix.clone().multiply(matrix) : matrix.clone();
    this.matrix = m;
    this.normalMatrix = new THREE.Matrix3().getNormalMatrix(m);
    return this;
  }

  pop() {
    this.matrix = this.stack.pop();
    this.normalMatrix = this.matrix ? new THREE.Matrix3().getNormalMatrix(this.matrix) : null;
    return this;
  }

  /** Translate (and optionally turn about Y) the local frame. */
  at(x, y, z, yaw = 0) {
    const m = new THREE.Matrix4().makeRotationY(yaw);
    m.setPosition(x, y, z);
    return this.push(m);
  }

  /** Add one vertex. `vals` may override attributes: { name: [..] } */
  vert(p, n, u, v, vals) {
    let px = p[0], py = p[1], pz = p[2];
    let nx = n[0], ny = n[1], nz = n[2];
    if (this.matrix) {
      _a.set(px, py, pz).applyMatrix4(this.matrix); px = _a.x; py = _a.y; pz = _a.z;
      _b.set(nx, ny, nz).applyMatrix3(this.normalMatrix).normalize(); nx = _b.x; ny = _b.y; nz = _b.z;
    }
    this.p.push3(px, py, pz);
    this.n.push3(nx, ny, nz);
    this.u.push2(u, v);
    for (let k = 0; k < this.names.length; k++) {
      const name = this.names[k];
      const src = vals?.[name] ?? this.cur[name];
      const dst = this.x[name];
      const size = this.extras[name];
      dst.reserve(size);
      for (let i = 0; i < size; i++) dst.a[dst.length++] = src[i] ?? 0;
    }
    return this.count++;
  }

  tri(a, b, c) { this.idx.push3(a, b, c); }

  /** Index a triangle so that its front face agrees with the vertex normals. */
  orientedTri(a, b, c) {
    const p = this.p.a, n = this.n.a;
    _a.set(p[b * 3] - p[a * 3], p[b * 3 + 1] - p[a * 3 + 1], p[b * 3 + 2] - p[a * 3 + 2]);
    _b.set(p[c * 3] - p[a * 3], p[c * 3 + 1] - p[a * 3 + 1], p[c * 3 + 2] - p[a * 3 + 2]);
    _c.crossVectors(_a, _b);
    _n.set(n[a * 3] + n[b * 3] + n[c * 3], n[a * 3 + 1] + n[b * 3 + 1] + n[c * 3 + 1], n[a * 3 + 2] + n[b * 3 + 2] + n[c * 3 + 2]);
    if (_c.dot(_n) >= 0) this.idx.push3(a, b, c);
    else this.idx.push3(a, c, b);
  }

  orientedQuad(a, b, c, d) { this.orientedTri(a, b, c); this.orientedTri(a, c, d); }

  /**
   * Quad p0..p3 (in order round the edge). `normal` is the intended outward direction (vector or four).
   * UVs default to metres: u along the horizontal tangent, v up (flat faces use x/z).
   */
  quad(p0, p1, p2, p3, normal, uvs, vals) {
    let ns;
    if (!normal) {
      _a.set(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
      _b.set(p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]);
      _c.crossVectors(_a, _b).normalize();
      const n = [_c.x, _c.y, _c.z];
      ns = [n, n, n, n];
    } else ns = Array.isArray(normal[0]) ? normal : [normal, normal, normal, normal];
    const first = this.count;
    const each = Array.isArray(vals);
    for (let i = 0; i < 4; i++) {
      const p = i === 0 ? p0 : i === 1 ? p1 : i === 2 ? p2 : p3;
      const uv = uvs ? uvs[i] : planarUV(p, ns[i]);
      this.vert(p, ns[i], uv[0], uv[1], each ? vals[i] : vals);
    }
    this.orientedQuad(first, first + 1, first + 2, first + 3);
    return this;
  }

  /** Flat polygon (convex), fan triangulated. */
  poly(points, normal, uvs, vals) {
    const ids = points.map((p, i) => {
      const uv = uvs ? uvs[i] : planarUV(p, normal);
      return this.vert(p, normal, uv[0], uv[1], vals ? (Array.isArray(vals) ? vals[i] : vals) : undefined);
    });
    for (let i = 1; i < ids.length - 1; i++) this.orientedTri(ids[0], ids[i], ids[i + 1]);
    return this;
  }

  /**
   * Hexahedron from 8 corners: b = bottom ring [4], t = top ring [4] in matching order.
   * skip: { top, bottom, side0..side3 }
   */
  hexa(b, t, skip = {}) {
    const centre = [0, 0, 0];
    for (let i = 0; i < 4; i++) for (let k = 0; k < 3; k++) centre[k] += (b[i][k] + t[i][k]) / 8;
    const face = (q, name) => {
      if (skip[name]) return;
      _a.set(q[2][0] - q[0][0], q[2][1] - q[0][1], q[2][2] - q[0][2]);
      _b.set(q[3][0] - q[1][0], q[3][1] - q[1][1], q[3][2] - q[1][2]);
      _c.crossVectors(_a, _b).normalize();
      const mx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4 - centre[0];
      const my = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4 - centre[1];
      const mz = (q[0][2] + q[1][2] + q[2][2] + q[3][2]) / 4 - centre[2];
      const s = _c.x * mx + _c.y * my + _c.z * mz < 0 ? -1 : 1;
      this.quad(q[0], q[1], q[2], q[3], [_c.x * s, _c.y * s, _c.z * s]);
    };
    face([t[0], t[1], t[2], t[3]], 'top');
    face([b[0], b[1], b[2], b[3]], 'bottom');
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      face([b[i], b[j], t[j], t[i]], `side${i}`);
    }
    return this;
  }

  /** Axis-aligned box from min to max corner (in the current local frame). */
  box(x0, y0, z0, x1, y1, z1, skip) {
    return this.hexa(
      [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
      [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]],
      skip,
    );
  }

  /** Box centred at (cx, cy, cz). */
  cube(cx, cy, cz, sx, sy, sz, skip) {
    return this.box(cx - sx / 2, cy - sy / 2, cz - sz / 2, cx + sx / 2, cy + sy / 2, cz + sz / 2, skip);
  }

  /** A box whose top is smaller than its base (plinths, caps, pyramids with tx = 0). */
  frustum(cx, y0, cz, bx, bz, tx, tz, h, skip) {
    return this.hexa(
      [[cx - bx / 2, y0, cz - bz / 2], [cx + bx / 2, y0, cz - bz / 2], [cx + bx / 2, y0, cz + bz / 2], [cx - bx / 2, y0, cz + bz / 2]],
      [[cx - tx / 2, y0 + h, cz - tz / 2], [cx + tx / 2, y0 + h, cz - tz / 2], [cx + tx / 2, y0 + h, cz + tz / 2], [cx - tx / 2, y0 + h, cz + tz / 2]],
      skip,
    );
  }

  /** A beam of square-ish section between two arbitrary points. */
  beam(a, b, w, h = w, skip) {
    const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    const ref = Math.abs(dir.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const s = new THREE.Vector3().crossVectors(dir, ref).normalize().multiplyScalar(w / 2);
    const t = new THREE.Vector3().crossVectors(s, dir).normalize().multiplyScalar(h / 2);
    const ring = (p) => [
      [p[0] - s.x - t.x, p[1] - s.y - t.y, p[2] - s.z - t.z],
      [p[0] + s.x - t.x, p[1] + s.y - t.y, p[2] + s.z - t.z],
      [p[0] + s.x + t.x, p[1] + s.y + t.y, p[2] + s.z + t.z],
      [p[0] - s.x + t.x, p[1] - s.y + t.y, p[2] - s.z + t.z],
    ];
    return this.hexa(ring(a), ring(b), skip);
  }

  /** Vertical (or lathe) cylinder / cone. */
  cylinder(cx, y0, cz, r0, r1, h, seg = 8, { cap = true, capBottom = false, smooth = true, phase = 0 } = {}) {
    const slope = (r0 - r1) / (h || 1);
    const ring = [];
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2 + phase;
      ring.push([Math.cos(a), Math.sin(a)]);
    }
    const circ = Math.PI * (r0 + r1);
    for (let i = 0; i < seg; i++) {
      const [c0, s0] = ring[i], [c1, s1] = ring[i + 1];
      let n0 = [c0, slope, s0], n1 = [c1, slope, s1];
      if (!smooth) {
        const mx = c0 + c1, mz = s0 + s1, l = Math.hypot(mx, mz) || 1;
        n0 = n1 = [mx / l, slope, mz / l];
      }
      const norm = (n) => { const l = Math.hypot(n[0], n[1], n[2]); return [n[0] / l, n[1] / l, n[2] / l]; };
      const u0 = (i / seg) * circ, u1 = ((i + 1) / seg) * circ;
      this.quad(
        [cx + c0 * r0, y0, cz + s0 * r0], [cx + c1 * r0, y0, cz + s1 * r0],
        [cx + c1 * r1, y0 + h, cz + s1 * r1], [cx + c0 * r1, y0 + h, cz + s0 * r1],
        [norm(n0), norm(n1), norm(n1), norm(n0)],
        [[u0, y0], [u1, y0], [u1, y0 + h], [u0, y0 + h]],
      );
    }
    const disc = (y, r, up) => {
      if (r < 1e-3) return;
      const pts = [];
      for (let i = 0; i < seg; i++) pts.push([cx + ring[i][0] * r, y, cz + ring[i][1] * r]);
      this.poly(pts, [0, up, 0]);
    };
    if (cap) disc(y0 + h, r1, 1);
    if (capBottom) disc(y0, r0, -1);
    return this;
  }

  /** Number of vertices so far. */
  get size() { return this.count; }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.p.copy(), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.n.copy(), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(this.u.copy(), 2));
    for (const name of this.names) g.setAttribute(name, new THREE.BufferAttribute(this.x[name].copy(), this.extras[name]));
    g.setIndex(new THREE.BufferAttribute(this.idx.copy(), 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

/** UVs in metres from a position and its face normal: courses stay level on every wall. */
export function planarUV(p, n) {
  const ny = Math.abs(n[1]);
  if (ny > 0.72) return [p[0], p[2]];
  const l = Math.hypot(n[0], n[2]) || 1;
  const tx = n[2] / l, tz = -n[0] / l;
  return [p[0] * tx + p[2] * tz, p[1]];
}
