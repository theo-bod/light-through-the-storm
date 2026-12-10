// The Pullman saloon inside the camera coach, built to the COACH constants that the window-seat camera
// relies on: mahogany and marquetry, pairs of winged velvet armchairs either side of every window with a
// table between, silk-shaded lamps, brass racks, old-gold curtains and a cream vaulted ceiling.
// Everything is in the coach's local frame. Daylight and lamplight are baked per vertex (bake.js).
import * as THREE from 'three/webgpu';
import {
  Part, fromGeometry, box, slab, cyl, lathe, toAxis, tube, torus, sphere, rodBetween, surface, strip, polygon, extrude,
  extrudeSide, roundedRect, moulding, ellipsePts, Bucket,
} from './geo.js';
import { createBaker, bakeGeometry } from './bake.js';
import { windowOutline, OVAL } from './coach.js';
import { COACH } from './consist.js';
import { mulberry32 } from '../core/rng.js';

const LAYOUT = {
  color: [3, [1, 1, 1]],
  bake: [4, [1, 0, 0, 0]],
  uv: [2, [0, 0]],
  sr: [2, [0.5, 0.04]],            // roughness, reflectance (or glow strength and pleat for shades)
};

const FLOOR = COACH.floorY;
const WALL = COACH.innerHalf;      // 1.31
const SILL = COACH.sillY, HEAD = COACH.headY;
const ENDZ = COACH.saloonHalfLength;
const BAYS = COACH.windowCentres;
const PILLARS = [-5.25, -3.15, -1.05, 1.05, 3.15, 5.25];
const SEAT_X = COACH.seatCentreX, SEAT_Z = COACH.seatOffsetZ;
const TABLE_TOP = FLOOR + 0.72;
const LAMP_X = 1.16;

const CEIL = [[1.31, 3.34], [1.265, 3.49], [1.12, 3.61], [0.86, 3.705], [0.55, 3.762], [0.28, 3.785], [0, 3.792]];
/** What casts the furniture's shadows: a few hundred triangles standing in for half a million. */
function shadowProxy() {
  const b = new Bucket({});
  const chair = new Part();
  chair.append(slab(-0.3, 0.3, 0.13, 0.43, -0.245, 0.24));
  chair.append(extrude([[-0.268, 0.42], [0.268, 0.42], [0.268, 1.03], [0.19, 1.082], [0, 1.108], [-0.19, 1.082], [-0.268, 1.03]], 0.05).at(0, 0, -0.234));
  for (const s of [1, -1]) {
    const wing = extrudeSide([[-0.262, 0.62], [-0.09, 0.66], [-0.062, 0.84], [-0.14, 1.0], [-0.22, 1.055], [-0.262, 1.055]], 0.29, 0.326);
    chair.append(s > 0 ? wing : wing.mirrorX());
    chair.append(cyl(0.042, 0.43, 8, 'z').at(s * 0.31, 0.605, 0.01));
    chair.append(slab(s * 0.285, s * 0.33, 0.42, 0.6, -0.23, 0.22));
  }
  const matrix = new THREE.Matrix4();
  for (const s of [1, -1]) {
    for (const zk of BAYS) {
      for (const turned of [false, true]) {
        matrix.makeRotationY(turned ? Math.PI : 0).setPosition(s * SEAT_X, FLOOR, zk + (turned ? SEAT_Z : -SEAT_Z));
        b.add(chair.clone().apply(matrix));
      }
      b.add(slab(s * 0.5, s * 1.29, TABLE_TOP - 0.03, TABLE_TOP - 0.012, zk - 0.265, zk + 0.265));
      b.add(rodBetween([s * 0.9, FLOOR, zk], [s * 0.9, TABLE_TOP - 0.03, zk], 0.026, 6));
      b.add(lathe([[0.1, 0.255], [0.048, 0.378]], 12).at(s * LAMP_X, TABLE_TOP + 0.006, zk));
      b.add(rodBetween([s * LAMP_X, TABLE_TOP, zk], [s * LAMP_X, TABLE_TOP + 0.27, zk], 0.008, 4));
      b.add(cyl(0.062, 0.012, 10).at(s * LAMP_X, TABLE_TOP + 0.012, zk));
      b.add(sphere(0.048, 8, 6).at(s * 0.96, TABLE_TOP + 0.062, zk - 0.04));
      b.add(cyl(0.028, 0.045, 8).at(s * 0.59, TABLE_TOP + 0.032, zk + 0.055));
    }
    for (const x of [1.045, 1.17]) b.add(rodBetween([s * x, 3.105, -7.45], [s * x, 3.105, 7.45], 0.01, 4));
    for (let z = -7.4; z <= 7.41; z += 0.23) b.add(rodBetween([s * 1.3, 3.11, z], [s * 1.045, 3.103, z], 0.006, 3));
  }
  for (const [s, z, len] of [[1, 1.62, 0.46], [1, -3.55, 0.5], [-1, 0.55, 0.58], [-1, 2.55, 0.38], [-1, -2.2, 0.46], [1, 4.7, 0.42]]) {
    b.add(slab(s * 1.08, s * 1.26, 3.14, 3.22, z - len / 2, z + len / 2));
  }
  return b.build();
}

function ceilingY(x) {
  const ax = Math.abs(x);
  for (let i = 0; i < CEIL.length - 1; i++) {
    const [x0, y0] = CEIL[i], [x1, y1] = CEIL[i + 1];
    if (ax <= x0 && ax >= x1) return y0 + ((x0 - ax) / (x0 - x1)) * (y1 - y0);
  }
  return CEIL[0][1];
}

/** A rounded box with vertices spread over every face, so it can be shaped and lit per vertex. */
function pillow(w, h, d, r, step = 0.04, shape = null) {
  const n = (v) => Math.max(4, Math.ceil(v / step));
  const g = new THREE.BoxGeometry(w, h, d, n(w), n(h), n(d));
  const pos = g.attributes.position, nor = g.attributes.normal;
  const radius = Math.min(r, w * 0.499, h * 0.499, d * 0.499);
  const half = [w / 2, h / 2, d / 2];
  for (let i = 0; i < pos.count; i++) {
    const p = [pos.getX(i), pos.getY(i), pos.getZ(i)];
    // crowd the vertices toward the edges, where the surface turns
    for (let k = 0; k < 3; k++) { const t = p[k] / half[k]; p[k] = Math.sign(t) * Math.abs(t) ** 0.62 * half[k]; }
    const c = p.map((v, k) => Math.max(-(half[k] - radius), Math.min(half[k] - radius, v)));
    const e = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    const l = Math.hypot(...e);
    if (l > 1e-6) {
      pos.setXYZ(i, c[0] + (e[0] / l) * radius, c[1] + (e[1] / l) * radius, c[2] + (e[2] / l) * radius);
      nor.setXYZ(i, e[0] / l, e[1] / l, e[2] / l);
    }
  }
  const part = fromGeometry(g);
  if (shape) part.warp((x, y, z) => shape(x, y, z), true);
  return part;
}

export function buildSaloon(ctx, textures, materials) {
  const rand = mulberry32(1927);
  const names = ['wood', 'inlay', 'carpet', 'velvet', 'drape', 'metal', 'matte', 'art', 'shade', 'crystal'];
  const bk = Object.fromEntries(names.map((n) => [n, new Bucket(LAYOUT)]));

  // ---------------------------------------------------------------- finishes
  const woodUV = (grain) => (x, y, z, nx, ny, nz) => {
    let a, b;
    if (Math.abs(ny) > 0.72) { a = z; b = x; } else if (Math.abs(nx) > Math.abs(nz)) { a = z; b = y; } else { a = x; b = y; }
    return grain === 'v' ? [b / 1.25, a / 1.25] : [a / 1.25, b / 1.25];
  };
  const mahogany = (k = 1, grain = 'h') => ({ color: [k, k, k], uv: woodUV(grain), sr: [0.22, 0.05] });
  const brass = { color: [0.86, 0.6, 0.23], sr: [0.24, 1] };
  const gilt = { color: [0.78, 0.52, 0.17], sr: [0.34, 1] };
  const silver = { color: [0.86, 0.84, 0.8], sr: [0.13, 1] };
  const cream = { color: [0.82, 0.69, 0.49], sr: [0.5, 0.03] };
  // damask is cream, not white: it has to leave room above it for the sun
  const linen = { color: [0.6, 0.545, 0.445], sr: [0.9, 0.02] };
  const china = { color: [0.76, 0.73, 0.65], sr: [0.09, 0.06] };
  const crimson = { color: [0.168, 0.0072, 0.022] };
  const claret = { color: [0.108, 0.0046, 0.0155] };
  const braid = { color: [0.36, 0.18, 0.035] };
  const oldGold = { color: [0.27, 0.128, 0.021] };
  const paint = (color, rough = 0.5, f0 = 0.04) => ({ color, sr: [rough, f0] });
  const glow = (color, strength, pleat = 0) => ({ color, sr: [strength, pleat], uv: (x, y, z, nx, ny, nz, u, v) => [u, v] });

  const inlayQuad = (corners, name, k = 1, nu = 10, nv = 16) => {
    const [bl, br, , tl] = corners;
    const [u0, v0, u1, v1] = textures.inlay.rects[name];
    const u = [br[0] - bl[0], br[1] - bl[1], br[2] - bl[2]], w = [tl[0] - bl[0], tl[1] - bl[1], tl[2] - bl[2]];
    const n = new THREE.Vector3(...u).cross(new THREE.Vector3(...w)).normalize();
    const part = surface((a, b) => [bl[0] + u[0] * a + w[0] * b, bl[1] + u[1] * a + w[1] * b, bl[2] + u[2] * a + w[2] * b], nu, nv, () => [n.x, n.y, n.z]);
    bk.inlay.add(part, { color: [k, k, k], uv: (x, y, z, nx, ny, nz, a, b) => [u0 + (u1 - u0) * a, v0 + (v1 - v0) * b] });
  };
  const artQuad = (corners, name, k = 1, rough = 0.6, nu = 6, nv = 6) => {
    const [bl, br, , tl] = corners;
    const [u0, v0, u1, v1] = textures.art.rects[name];
    const u = [br[0] - bl[0], br[1] - bl[1], br[2] - bl[2]], w = [tl[0] - bl[0], tl[1] - bl[1], tl[2] - bl[2]];
    const n = new THREE.Vector3(...u).cross(new THREE.Vector3(...w)).normalize();
    const part = surface((a, b) => [bl[0] + u[0] * a + w[0] * b, bl[1] + u[1] * a + w[1] * b, bl[2] + u[2] * a + w[2] * b], nu, nv, () => [n.x, n.y, n.z]);
    bk.art.add(part, { color: [k, k, k], sr: [rough, 0.04], uv: (x, y, z, nx, ny, nz, a, b) => [u0 + (u1 - u0) * a, v0 + (v1 - v0) * b] });
  };
  /** An upright panel on a side wall, facing the aisle. */
  const onWall = (s, off, zc, yc, w, h) => {
    const x = s * (WALL - off);
    const z0 = zc - s * (w / 2), z1 = zc + s * (w / 2);
    return [[x, yc - h / 2, z0], [x, yc - h / 2, z1], [x, yc + h / 2, z1], [x, yc + h / 2, z0]];
  };
  /** A raised moulding framing a rectangle on a side wall. */
  const wallFrame = (s, zc, yc, w, h, r, profile, recipe, bucket = 'wood', cs = 4) => {
    bk[bucket].add(moulding((o) => roundedRect(zc, yc, w + 2 * o, h + 2 * o, r + o, cs), profile, (z, y, lift) => [s * (WALL - lift), y, z], [-s, 0, 0]), recipe);
  };
  const BEAD = [[0.022, 0], [0.016, 0.014], [0.004, 0.014], [-0.004, 0.003]];
  const FINE = [[0.006, 0], [0.002, 0.006], [-0.004, 0.001]];

  // ---------------------------------------------------------------- floor
  bk.carpet.add(surface((u, v) => [-WALL + 2 * WALL * u, FLOOR + 0.001, -ENDZ + 2 * ENDZ * v], 34, 190, () => [0, 1, 0]), {});

  // ---------------------------------------------------------------- side walls
  for (const s of [1, -1]) {
    const face = () => [-s, 0, 0];
    const panel = (z0, z1, y0, y1, recipe, off = 0, step = 0.088) => {
      bk.wood.add(surface((u, v) => [s * (WALL - off), y0 + (y1 - y0) * v, z0 + (z1 - z0) * u],
        Math.max(1, Math.ceil((z1 - z0) / step)), Math.max(1, Math.ceil((y1 - y0) / step)), face), recipe);
    };
    panel(-ENDZ, ENDZ, FLOOR, SILL - 0.04, mahogany(0.8, 'h'));
    panel(-ENDZ, ENDZ, HEAD + 0.05, 3.345, mahogany(0.95, 'h'));
    panel(-ENDZ, -7.1, SILL - 0.04, HEAD + 0.05, mahogany(0.9, 'v'));
    panel(7.1, ENDZ, SILL - 0.04, HEAD + 0.05, mahogany(0.9, 'v'));
    for (const zp of PILLARS) panel(zp - 0.25, zp + 0.25, SILL - 0.04, HEAD + 0.05, mahogany(0.92, 'v'), 0, 0.055);

    for (const zk of BAYS) {
      // wall round each opening: four bands and the four corner pieces
      const r = 0.1, hw = COACH.windowWidth / 2;
      panel(zk - 0.8, zk + 0.8, SILL - 0.04, SILL, mahogany(0.9));
      panel(zk - 0.8, zk + 0.8, HEAD, HEAD + 0.05, mahogany(0.95));
      panel(zk - 0.8, zk - hw, SILL, HEAD, mahogany(0.92, 'v'), 0, 0.06);
      panel(zk + hw, zk + 0.8, SILL, HEAD, mahogany(0.92, 'v'), 0, 0.06);
      for (const [cz, cy, sz, sy] of [[zk - hw, SILL, 1, 1], [zk + hw, SILL, -1, 1], [zk + hw, HEAD, -1, -1], [zk - hw, HEAD, 1, -1]]) {
        const pts = [[cz, cy]];
        for (let k = 0; k <= 8; k++) {
          const a = (k / 8) * (Math.PI / 2);
          pts.push([cz + sz * r * (1 - Math.sin(a)), cy + sy * r * (1 - Math.cos(a))]);
        }
        bk.wood.add(polygon(pts, [], (z, y) => [s * WALL, y, z], [-s, 0, 0]), mahogany(0.92, 'v'));
      }
      // the reveal through the thickness of the wall
      const loops = [WALL - 0.001, 1.325, 1.34, 1.356].map((x) => windowOutline(zk, 0, 10).map(([z, y]) => [s * x, y, z]));
      for (let i = 0; i < loops.length - 1; i++) bk.wood.add(strip(loops[i], loops[i + 1], (x, y, z) => [0, 2.51 - y, zk - z]), mahogany(1.15));
      // mahogany surround and a brass bead
      bk.wood.add(moulding((o) => windowOutline(zk, o, 8), [[0.062, 0], [0.052, 0.018], [0.036, 0.022], [0.02, 0.012], [0.004, 0.016], [-0.004, 0.004]],
        (z, y, lift) => [s * (WALL - lift), y, z], [-s, 0, 0]), mahogany(1.2));
      bk.metal.add(moulding((o) => windowOutline(zk, o, 8), [[-0.002, 0.006], [-0.01, 0.012], [-0.018, -0.002]],
        (z, y, lift) => [s * (WALL - lift), y, z], [-s, 0, 0]), brass);
      // a slim glazing bar parting the main light, in line with the toplight bar above
      bk.wood.add(slab(s * 1.322, s * 1.352, SILL - 0.008, 2.735, zk - 0.017, zk + 0.017, 0.007, 1), mahogany(1.15, 'v'));
      bk.metal.add(slab(s * 1.3195, s * 1.3225, SILL - 0.006, 2.73, zk - 0.0035, zk + 0.0035), brass);
      // toplight joinery matching the outside
      bk.wood.add(slab(s * 1.312, s * 1.353, 2.724, 2.774, zk - 0.755, zk + 0.755, 0.012, 1), mahogany(1.1));
      bk.wood.add(slab(s * 1.318, s * 1.353, 2.76, HEAD, zk - 0.025, zk + 0.025, 0.01, 1), mahogany(1.1, 'v'));
      for (const dz of [-0.375, 0.375]) {
        bk.wood.add(moulding((o) => roundedRect(zk + dz, 2.872, 0.64 + o * 2, 0.15 + o * 2, 0.055 + o, 4),
          [[0.048, -0.004], [0.03, 0.01], [0, 0.003]], (z, y, lift) => [s * (1.336 - lift), y, z], [-s, 0, 0]), mahogany(1.2));
        bk.metal.add(sphere(0.011, 8, 6).at(s * 1.3, 2.75, zk + dz), brass);
      }
      // the bottom rail of the sash, with its two brass lifts screwed to it
      bk.wood.add(slab(s * 1.328, s * 1.354, SILL - 0.012, SILL + 0.04, zk - 0.748, zk + 0.748, 0.006, 1), mahogany(1.2));
      for (const dz of [-0.52, 0.52]) {
        bk.metal.add(slab(s * 1.3245, s * 1.329, SILL + 0.006, SILL + 0.032, zk + dz - 0.055, zk + dz + 0.055, 0.0018, 1), brass);
        for (const e of [-0.026, 0.026]) bk.metal.add(rodBetween([s * 1.326, SILL + 0.022, zk + dz + e], [s * 1.312, SILL + 0.022, zk + dz + e], 0.004, 6), brass);
        bk.metal.add(rodBetween([s * 1.312, SILL + 0.022, zk + dz - 0.032], [s * 1.312, SILL + 0.022, zk + dz + 0.032], 0.0055, 8), brass);
      }
      // marquetry under the window
      inlayQuad(onWall(s, 0.006, zk, 1.66, 1.24, 0.41), 'wide', 1.05, 22, 8);
      wallFrame(s, zk, 1.66, 1.25, 0.42, 0.012, BEAD, mahogany(1.15));
      wallFrame(s, zk, 1.66, 1.38, 0.54, 0.034, FINE, brass, 'metal', 8);
    }

    // pillars: marquetry urns, brass candle-lamps and coat hooks
    for (const zp of PILLARS) {
      inlayQuad(onWall(s, 0.006, zp, 2.42, 0.25, 0.75), 'pillar', 1.1, 8, 20);
      wallFrame(s, zp, 2.42, 0.26, 0.76, 0.01, BEAD, mahogany(1.2, 'v'));
      inlayQuad(onWall(s, 0.006, zp, 1.66, 0.25, 0.25), 'band', 1.1, 6, 6);
      // wall lamp
      bk.metal.add(toAxis(lathe([[0.045, 0], [0.04, 0.012], [0.012, 0.018], [0, 0.02]], 16), 'x').ry(s > 0 ? Math.PI : 0).at(s * (WALL - 0.002), 2.93, zp), brass);
      bk.metal.add(tube([[s * 1.3, 2.93, zp], [s * 1.25, 2.9, zp], [s * 1.215, 2.915, zp], [s * 1.215, 2.955, zp]], 0.008, 6), brass);
      bk.shade.add(lathe([[0.016, 0], [0.034, 0.022], [0.047, 0.056], [0.058, 0.078]], 20).at(s * 1.215, 2.955, zp), glow([1.0, 0.66, 0.34], 1.5, 0.5));
      bk.metal.add(torus(0.058, 0.0035, 5, 20).rx(Math.PI / 2).at(s * 1.215, 3.033, zp), brass);
    }

    // skirting, sill ledge, picture rail and cornice
    bk.wood.add(slab(s * (WALL - 0.028), s * WALL, FLOOR, FLOOR + 0.11, -ENDZ, ENDZ, 0.008, 1), mahogany(0.55));
    bk.metal.add(slab(s * (WALL - 0.032), s * (WALL - 0.027), FLOOR + 0.105, FLOOR + 0.113, -ENDZ, ENDZ), gilt);
    bk.wood.add(slabLong(s * (WALL - 0.06), s * WALL, SILL - 0.045, SILL - 0.012, -ENDZ, ENDZ), mahogany(1.2));
    bk.metal.add(cyl(0.0055, ENDZ * 2, 8, 'z').at(s * (WALL - 0.061), SILL - 0.022, 0), brass);
    bk.wood.add(slab(s * (WALL - 0.022), s * WALL, HEAD + 0.07, HEAD + 0.1, -ENDZ, ENDZ, 0.007, 1), mahogany(1.2));
    bk.metal.add(slab(s * (WALL - 0.008), s * WALL, 3.19, 3.198, -ENDZ, ENDZ), gilt);
    bk.wood.add(slab(s * (WALL - 0.045), s * WALL, 3.305, 3.36, -ENDZ, ENDZ, 0.014, 2), mahogany(1.0));
    bk.metal.add(slab(s * (WALL - 0.05), s * (WALL - 0.044), 3.322, 3.332, -ENDZ, ENDZ), gilt);

    // brass luggage racks
    for (const x of [1.045, 1.17]) bk.metal.add(cyl(0.011, ENDZ * 2 - 0.16, 8, 'z').at(s * x, 3.105, 0), brass);
    bk.metal.add(cyl(0.008, ENDZ * 2 - 0.16, 8, 'z').at(s * 1.032, 3.153, 0), brass);
    for (let z = -7.4; z <= 7.41; z += 0.115) bk.metal.add(rodBetween([s * 1.3, 3.112, z], [s * 1.045, 3.103, z], 0.0045, 4), brass);
    for (const z of [-7.45, ...PILLARS, 7.45]) {
      bk.metal.add(tube([[s * 1.3, 2.995, z], [s * 1.22, 3.0, z], [s * 1.1, 3.05, z], [s * 1.04, 3.1, z], [s * 1.032, 3.158, z]], 0.012, 6, 24), brass);
      bk.metal.add(tube([[s * 1.3, 3.045, z], [s * 1.23, 3.03, z], [s * 1.2, 3.055, z], [s * 1.23, 3.078, z], [s * 1.255, 3.062, z]], 0.006, 5, 24), brass);
      bk.metal.add(sphere(0.019, 10, 8).at(s * 1.032, 3.168, z), brass);
    }

    // the alarm signal notice and chain
    artQuad(onWall(s, 0.012, 2.1, 3.06, 0.3, 0.075), 'notice', 0.9);
    bk.metal.add(cyl(0.004, 3.2, 6, 'z').at(s * (WALL - 0.014), 3.015, 2.1), { color: [0.5, 0.06, 0.03], sr: [0.35, 1] });
  }

  function slabLong(x0, x1, y0, y1, z0, z1) {
    const part = slab(x0, x1, y0, y1, z0, z1);
    // subdivide along the coach so the baked light can vary
    const dense = fromGeometry(new THREE.BoxGeometry(Math.abs(x1 - x0), y1 - y0, z1 - z0, 2, 1, Math.ceil((z1 - z0) / 0.09)));
    dense.at((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    part.p.length = 0; part.n.length = 0; part.t.length = 0; part.i.length = 0;
    return part.append(dense);
  }

  // ---------------------------------------------------------------- luggage on the racks
  const suitcase = (s, z, len, h, d, tone) => {
    const y = 3.122 + h / 2;
    const x = s * 1.17;
    bk.matte.add(pillow(d, h, len, 0.022, 0.05).at(x, y, z), paint(tone, 0.42, 0.045));
    for (const dz of [-len * 0.28, len * 0.28]) bk.matte.add(slab(x - d / 2 - 0.004, x + d / 2 + 0.004, y - h / 2 - 0.002, y + h / 2 + 0.004, z + dz - 0.016, z + dz + 0.016, 0.004, 1), paint([0.045, 0.018, 0.007], 0.5));
    bk.metal.add(torus(0.045, 0.007, 5, 14, Math.PI).ry(Math.PI / 2).at(s * (1.17 - d / 2 - 0.008), y, z), brass);
    for (const dz of [-len / 2 + 0.025, len / 2 - 0.025]) for (const dy of [-h / 2 + 0.025, h / 2 - 0.025]) bk.metal.add(sphere(0.019, 8, 6).at(s * (1.17 - d / 2), y + dy, z + dz), brass);
  };
  suitcase(1, 1.62, 0.5, 0.14, 0.24, [0.15, 0.062, 0.018]);
  suitcase(1, -3.55, 0.55, 0.16, 0.24, [0.05, 0.022, 0.012]);
  suitcase(-1, 0.55, 0.62, 0.17, 0.25, [0.17, 0.075, 0.022]);
  suitcase(-1, 2.55, 0.42, 0.12, 0.22, [0.035, 0.045, 0.026]);
  suitcase(-1, -2.2, 0.5, 0.15, 0.24, [0.09, 0.03, 0.012]);
  suitcase(1, 4.7, 0.46, 0.13, 0.22, [0.2, 0.1, 0.032]);
  for (const [s, z] of [[1, 2.3], [-1, -0.4]]) {
    bk.matte.add(lathe([[0, 0], [0.12, 0], [0.122, 0.13], [0.13, 0.135], [0.13, 0.165], [0, 0.17]], 28).at(s * 1.16, 3.122, z), paint([0.32, 0.23, 0.13], 0.55));
    bk.matte.add(torus(0.122, 0.008, 5, 30).rx(Math.PI / 2).at(s * 1.16, 3.19, z), paint([0.12, 0.008, 0.016], 0.5));
  }

  // ---------------------------------------------------------------- ceiling
  {
    const profile = CEIL.concat(CEIL.slice(0, -1).reverse().map(([x, y]) => [-x, y]));
    const at = (u) => {
      const k = u * (profile.length - 1);
      const i = Math.min(profile.length - 2, Math.floor(k));
      const t = k - i;
      return [profile[i][0] + (profile[i + 1][0] - profile[i][0]) * t, profile[i][1] + (profile[i + 1][1] - profile[i][1]) * t];
    };
    bk.matte.add(surface((u, v) => { const [x, y] = at(u); return [x, y, -ENDZ + 2 * ENDZ * v]; }, 36, 150, (x) => [-x * 0.4, -1, 0]), cream);
    // ribs across, gilt lines along
    const rib = (z, w, lift, recipe, bucket) => {
      const loop = (dz) => Array.from({ length: 37 }, (_, i) => { const [x, y] = at(i / 36); return [x * (1 - lift), y - lift * 0.9, z + dz]; });
      bk[bucket].add(strip(loop(-w / 2), loop(w / 2), (x) => [-x * 0.4, -1, 0], false, true), recipe);
    };
    for (const z of [-7.46, ...PILLARS, 7.46]) {
      rib(z, 0.085, 0.012, mahogany(1.05), 'wood');
      for (const dz of [-0.06, 0.06]) rib(z + dz, 0.009, 0.007, gilt, 'metal');
    }
    for (const x of [-1.15, -0.58, 0.58, 1.15]) {
      const y = ceilingY(x) - 0.007;
      bk.metal.add(cyl(0.0058, ENDZ * 2, 5, 'z').at(x, y, 0), gilt);
    }
    for (const x of [-0.26, 0.26]) bk.wood.add(slabLong(x - 0.018, x + 0.018, ceilingY(x) - 0.03, ceilingY(x) + 0.004, -ENDZ, ENDZ), mahogany(1.05));
    for (const z of PILLARS) {
      const y = ceilingY(0) - 0.014;
      bk.metal.add(lathe([[0.19, 0.012], [0.175, -0.014], [0.14, -0.022], [0.132, -0.008]].reverse(), 36).at(0, y, z), brass);
      bk.shade.add(lathe([[0, -0.092], [0.05, -0.086], [0.098, -0.066], [0.126, -0.038], [0.134, -0.012]], 36).at(0, y, z), glow([1.0, 0.76, 0.48], 1.35));
      bk.metal.add(sphere(0.017, 10, 8).at(0, y - 0.1, z), brass);
      bk.metal.add(torus(0.1, 0.004, 5, 32).rx(Math.PI / 2).at(0, y - 0.067, z), brass);
    }
  }

  // ---------------------------------------------------------------- end partitions
  for (const e of [1, -1]) {
    const z = e * ENDZ;
    const face = () => [0, 0, -e];
    const sheet = (x0, x1, y0, topFn, recipe, off = 0) => {
      bk.wood.add(surface((u, v) => { const x = x0 + (x1 - x0) * u; return [x, y0 + (topFn(x) - y0) * v, z - e * off]; },
        Math.max(2, Math.ceil((x1 - x0) / 0.075)), 28, face), recipe);
    };
    const top = (x) => ceilingY(x) + 0.004;
    sheet(-WALL, -0.37, FLOOR, top, mahogany(0.9, 'v'));
    sheet(0.37, WALL, FLOOR, top, mahogany(0.9, 'v'));
    sheet(-0.37, 0.37, 3.22, top, mahogany(1.0));
    sheet(-0.33, 0.33, FLOOR, () => 3.2, mahogany(1.12, 'v'), -0.02);
    const quad = (xc, yc, w, h, off) => {
      const x0 = xc + e * (w / 2), x1 = xc - e * (w / 2), zz = z - e * off;
      return [[x0, yc - h / 2, zz], [x1, yc - h / 2, zz], [x1, yc + h / 2, zz], [x0, yc + h / 2, zz]];
    };
    const frame = (xc, yc, w, h, r, profile, recipe, bucket = 'wood', off = 0) => {
      bk[bucket].add(moulding((o) => roundedRect(xc, yc, w + 2 * o, h + 2 * o, r + o, 4), profile, (x, y, lift) => [x, y, z - e * (lift + off)], [0, 0, -e]), recipe);
    };
    for (const x of [-0.83, 0.83]) {
      inlayQuad(quad(x, 2.52, 0.52, 1.04, 0.006), 'arch', 1.05, 12, 20);
      frame(x, 2.52, 0.53, 1.05, 0.015, BEAD, mahogany(1.2));
      frame(x, 2.52, 0.66, 1.2, 0.03, FINE, brass, 'metal');
      inlayQuad(quad(x, 1.62, 0.58, 0.4, 0.006), 'oval', 1.05, 10, 8);
      frame(x, 1.62, 0.59, 0.41, 0.012, BEAD, mahogany(1.2));
    }
    // glazed door
    frame(0, 2.24, 0.72, 1.92, 0.02, [[0.05, 0], [0.04, 0.03], [0.006, 0.02], [-0.012, 0.0]], mahogany(1.15, 'v'));
    artQuad(quad(0, 2.55, 0.42, 0.84, -0.012), 'etched', 0.95, 0.12, 8, 14);
    frame(0, 2.55, 0.43, 0.85, 0.12, BEAD, brass, 'metal', -0.016);
    inlayQuad(quad(0, 1.66, 0.46, 0.46, -0.012), 'oval', 1.1, 8, 8);
    frame(0, 1.66, 0.47, 0.47, 0.01, FINE, brass, 'metal', -0.016);
    bk.metal.add(sphere(0.032, 12, 10).at(e * -0.24, 2.08, z - e * 0.03), brass);
    bk.metal.add(slab(e * -0.27, e * -0.21, 2.12, 2.36, z - e * 0.008, z - e * -0.018, 0.006, 1), brass);
    artQuad(quad(0, 3.46, 0.27, 0.27, 0.018), 'clock', 0.95, 0.2, 4, 4);
    bk.metal.add(torus(0.136, 0.018, 8, 36).at(0, 3.46, z - e * 0.02), brass);
  }

  // ---------------------------------------------------------------- the armchair
  const chair = (() => {
    const out = [];
    const add = (bucket, part, style) => out.push([bucket, part, style]);
    for (const x of [-0.275, 0.275]) {
      for (const z of [-0.235, 0.215]) add('wood', lathe([[0, 0], [0.019, 0], [0.032, 0.018], [0.022, 0.046], [0.034, 0.082], [0.036, 0.104]], 14).at(x, 0, z), mahogany(0.7, 'v'));
    }
    add('wood', pillow(0.67, 0.062, 0.54, 0.018, 0.07).at(0, 0.13, -0.006), mahogany(0.9));
    add('velvet', pillow(0.655, 0.15, 0.525, 0.036, 0.075).at(0, 0.232, -0.008), claret);
    add('metal', cyl(0.0048, 0.64, 6, 'x').at(0, 0.163, 0.262), brass);
    for (let k = -9; k <= 9; k++) add('metal', sphere(0.0085, 5, 3).at(k * 0.033, 0.186, 0.256), brass);

    // seat cushion with a gentle crown
    add('velvet', pillow(0.52, 0.15, 0.455, 0.062, 0.046, (x, y, z) => {
      const crown = Math.max(0, 1 - (x / 0.26) ** 2) * Math.max(0, 1 - (z / 0.228) ** 2);
      return [x, y > 0 ? y + 0.03 * crown : y, z];
    }).at(0, 0.38, 0.075), crimson);
    add('velvet', tube([[-0.247, 0.428, -0.12], [-0.249, 0.432, 0.24], [-0.226, 0.434, 0.29], [0, 0.436, 0.301], [0.226, 0.434, 0.29], [0.249, 0.432, 0.24], [0.247, 0.428, -0.12]], 0.0068, 5, 40), braid);

    // deep-buttoned back, raked, with an arched crown
    const BW = 0.292;
    const crownY = (x) => 1.062 + 0.072 * Math.cos((Math.min(1, Math.abs(x) / BW) * Math.PI) / 2) ** 0.8;
    const buttons = [];
    [[0.655, 3], [0.775, 2], [0.895, 3], [1.0, 2]].forEach(([y, n]) => {
      for (let i = 0; i < n; i++) buttons.push([(i - (n - 1) / 2) * 0.155, y]);
    });
    const links = [];
    for (let i = 0; i < buttons.length; i++) {
      for (let j = i + 1; j < buttons.length; j++) {
        const dx = buttons[j][0] - buttons[i][0], dy = buttons[j][1] - buttons[i][1];
        if (Math.abs(dx) < 0.09 && Math.abs(dy) < 0.14 && Math.abs(dy) > 0.05) links.push([buttons[i], buttons[j]]);
      }
    }
    const tuft = (x, y) => {
      let d = 0;
      for (const [bx, by] of buttons) {
        const r2 = (x - bx) ** 2 + (y - by) ** 2;
        d += 0.033 * Math.exp(-r2 / 0.00062) + 0.011 * Math.exp(-r2 / 0.0038);
      }
      let crease = 0;
      for (const [a, b] of links) {
        const vx = b[0] - a[0], vy = b[1] - a[1];
        const t = Math.max(0, Math.min(1, ((x - a[0]) * vx + (y - a[1]) * vy) / (vx * vx + vy * vy)));
        const r2 = (x - a[0] - vx * t) ** 2 + (y - a[1] - vy * t) ** 2;
        crease = Math.max(crease, 0.0135 * Math.exp(-r2 / 0.00014));
      }
      return d + crease;
    };
    const frontZ = (x, y) => {
      const rake = -0.128 - 0.082 * Math.max(0, (y - 0.42) / 0.68);
      const belly = 0.03 * Math.max(0, 1 - (x / BW) ** 4) * Math.sin(Math.PI * Math.max(0, Math.min(1, (y - 0.4) / 0.72)));
      return rake + belly + 0.028 * Math.exp(-(((y - 0.53) / 0.07) ** 2));
    };
    const rearZ = (y) => -0.268 - 0.018 * Math.max(0, (y - 0.42) / 0.68);
    const roundK = (x, y) => {
      const e = Math.min(BW - Math.abs(x), crownY(x) - y);
      const t = Math.max(0, Math.min(1, e / 0.062));
      return Math.sqrt(1 - (1 - t) ** 2);
    };
    const backPoint = (x, y, front) => {
      const zf = frontZ(x, y), zr = rearZ(y), mid = (zf + zr) / 2, k = roundK(x, y);
      return [x, y, front ? mid + (zf - mid) * k - tuft(x, y) * k : mid + (zr - mid) * k];
    };
    const gridX = (u) => { const t = u * 2 - 1; return BW * Math.sign(t) * (1 - (1 - Math.abs(t)) ** 1.45); };
    // The pile is darker down in each button dimple and crease, and in the shade under the headrest cover.
    const dimpled = (px, py, pz, nx, ny, nz, u, v) => {
      const x = gridX(u), y = 0.4 + (crownY(x) - 0.4) * (1 - (1 - v) ** 1.3);
      let k = 1 - 0.62 * Math.min(1, tuft(x, y) / 0.04) ** 1.15;
      const hemY = crownY(x) - 0.218;
      const across = Math.max(0, Math.min(1, (0.2 - Math.abs(x)) / 0.025));
      if (y < hemY + 0.012) k *= 1 - 0.42 * across * Math.exp(-(((y - hemY) / 0.03) ** 2));
      return [crimson.color[0] * k, crimson.color[1] * k, crimson.color[2] * k];
    };
    for (const front of [true, false]) {
      add('velvet', surface((u, v) => {
        const x = gridX(u);
        const t = 1 - (1 - v) ** (front ? 1.3 : 1.6);
        return backPoint(x, 0.4 + (crownY(x) - 0.4) * t, front);
      }, front ? 32 : 14, front ? 40 : 14, () => [0, 0.05, front ? 1 : -1]), front ? { color: dimpled } : claret);
    }
    // covered buttons sunk to the bottom of their hollows
    for (const [bx, by] of buttons) add('velvet', sphere(0.0115, 8, 5).scale(1, 1, 0.4).at(bx, by, backPoint(bx, by, true)[2] + 0.0022), { color: [0.05, 0.0022, 0.0066] });
    // piped seam over the crown and down the sides
    const seam = [];
    const seamAt = (x, y) => [x, y, (frontZ(x, y) + rearZ(y)) / 2];
    for (let y = 0.62; y < 1.05; y += 0.09) seam.push(seamAt(-BW - 0.001, y));
    for (let i = 0; i <= 14; i++) { const x = -BW + 0.012 + ((2 * BW - 0.024) * i) / 14; seam.push(seamAt(x, crownY(x) + 0.002)); }
    for (let y = 1.05; y > 0.62; y -= 0.09) seam.push(seamAt(BW + 0.001, y));
    add('velvet', tube(seam, 0.0068, 5, 60), braid);
    // the back of the chair, seen down the car: a piped panel studded with brass nails
    const rearAt = (x, y, lift) => { const q = backPoint(x, y, false); return [q[0], q[1], q[2] - lift]; };
    const panelPath = [];
    for (let y = 0.52; y < 0.96; y += 0.088) panelPath.push(rearAt(-0.2, y, 0.004));
    for (let i = 0; i <= 8; i++) { const x = -0.2 + (0.4 * i) / 8; panelPath.push(rearAt(x, crownY(x) - 0.1, 0.004)); }
    for (let y = 0.96; y > 0.5; y -= 0.088) panelPath.push(rearAt(0.2, y, 0.004));
    panelPath.push(rearAt(0.19, 0.5, 0.004), rearAt(0, 0.5, 0.004), rearAt(-0.19, 0.5, 0.004));
    add('velvet', tube(panelPath, 0.0062, 4, 70, true), braid);
    for (let i = 0; i < panelPath.length - 3; i++) {
      const [px, py] = panelPath[i];
      const [qx, qy] = panelPath[i + 1];
      for (const t of [0.25, 0.75]) {
        const x = (px + (qx - px) * t) * 1.09, y = 0.74 + (py + (qy - py) * t - 0.74) * 1.05;
        // seated on the panel itself: a stud placed by eye pokes through the thin edge and glints in front
        add('metal', sphere(0.0066, 5, 3).at(x, y, backPoint(x, y, false)[2] - 0.001), brass);
      }
    }
    // a show-wood rail along the foot of the back
    add('wood', box(0.6, 0.05, 0.03, 0.012, 1).at(0, 0.43, -0.279), mahogany(1.1));

    // wings and rolled arms
    const wingEdge = new THREE.CatmullRomCurve3([[-0.115, 0.6], [-0.098, 0.72], [-0.108, 0.87], [-0.126, 0.975], [-0.153, 1.028], [-0.2, 1.056], [-0.262, 1.066]].map(([z, y]) => new THREE.Vector3(z, y, 0)))
      .getPoints(40);
    const frontOfWing = (y) => {
      for (let i = 1; i < wingEdge.length; i++) {
        if (wingEdge[i].y >= y) {
          const a = wingEdge[i - 1], b = wingEdge[i];
          return a.x + (b.x - a.x) * Math.max(0, Math.min(1, (y - a.y) / (b.y - a.y || 1)));
        }
      }
      return wingEdge[wingEdge.length - 1].x;
    };
    // a stuffed wing: thickness rolls to nothing round the whole edge, so no flat faces or hard facets
    const wingPoint = (u, v, outer) => {
      const y = 0.56 + (1.066 - 0.56) * v;
      const zf = frontOfWing(Math.max(0.6, y)), zb = -0.29;
      const z = zb + (zf - zb) * u;
      const edge = Math.min((z - zb) / 0.05, (zf - z) / 0.05, (1.069 - y) / 0.045, 1);
      const k = Math.sqrt(Math.max(0, 1 - (1 - Math.max(0, edge)) ** 2));
      const swell = 1 + 0.06 * Math.sin(Math.PI * u) * Math.sin(Math.PI * Math.min(1, v * 1.1));
      return [0.308 + (outer ? 0.027 * swell : -0.03) * k, y, z];
    };
    const spread = (t) => 0.5 - 0.5 * Math.cos(Math.PI * t);
    for (const s of [1, -1]) {
      for (const outer of [true, false]) {
        const face = surface((u, v) => wingPoint(spread(u), 1 - (1 - v) ** 1.5, outer), 16, 18, () => [outer ? 1 : -1, 0, 0]);
        add('velvet', s > 0 ? face : face.mirrorX(), outer ? claret : crimson);
      }
      const rimPath = [];
      for (let i = 4; i <= 20; i++) { const v = i / 20; rimPath.push([s * 0.309, 0.56 + 0.5 * v, frontOfWing(Math.max(0.6, 0.56 + 0.5 * v)) + 0.003]); }
      // carried on round the top of the wing into the seam of the back, so the cord has no loose end
      rimPath.push([s * 0.309, 1.064, -0.272], seamAt(s * (BW + 0.004), 1.03), seamAt(s * (BW - 0.001), 0.985));
      add('velvet', tube(rimPath, 0.0066, 5, 36), braid);
      add('velvet', pillow(0.082, 0.31, 0.51, 0.03, 0.085).at(s * 0.302, 0.45, -0.014), claret);
      add('velvet', cyl(0.06, 0.455, 18, 'z').at(s * 0.299, 0.607, 0.012), crimson);
      add('velvet', sphere(0.06, 14, 8).scale(1, 1, 0.45).at(s * 0.299, 0.607, 0.236), crimson);
      add('wood', toAxis(lathe([[0.062, 0], [0.058, 0.014], [0.042, 0.022], [0.03, 0.014], [0.016, 0.024], [0, 0.026]], 24), 'z').at(s * 0.299, 0.607, 0.248), mahogany(1.2));
      add('wood', extrudeSide([[0.236, 0.13], [0.285, 0.13], [0.272, 0.34], [0.263, 0.47], [0.268, 0.575], [0.236, 0.575]], 0.277, 0.343, { bevel: 0.012, bevelSeg: 2 }), mahogany(1.1, 'v'));
      if (s < 0) { const last = out[out.length - 1]; last[1] = last[1].mirrorX(); }
      add('metal', sphere(0.012, 8, 5).at(s * 0.299, 0.607, 0.274), brass);
      add('velvet', torus(0.059, 0.0062, 5, 24).at(s * 0.299, 0.607, 0.238), braid);
    }

    {
      const topCurve = new THREE.CatmullRomCurve3([[0.262, 0.545], [0.2, 0.575], [0.08, 0.562], [-0.05, 0.585], [-0.13, 0.66], [-0.175, 0.76], [-0.23, 0.825], [-0.296, 0.84]].map(([z, y]) => new THREE.Vector3(z, y, 0)))
        .getPoints(28).map((v) => [v.x, v.y]);
      const outline = [[-0.296, 0.1], [0.262, 0.1], ...topCurve];
      const [u0, v0, u1, v1] = textures.inlay.rects.oval;
      for (const s of [1, -1]) {
        const slabSide = extrudeSide(outline, 0.343, 0.364, { bevel: 0.008, bevelSeg: 2 });
        add('wood', s > 0 ? slabSide : slabSide.mirrorX(), mahogany(1.2, 'v'));
        // one unbroken brass wire round the side panel: along the scrolled top, down the front, back along the foot
        const wire = topCurve.filter(([z]) => z < 0.222 && z > -0.262).map(([z, y]) => [z, y - 0.022]);
        wire.sort((a, b) => b[0] - a[0]);
        const down = [[-0.262, wire[wire.length - 1][1] - 0.03], [-0.262, 0.5], [-0.262, 0.32], [-0.261, 0.17], [-0.248, 0.145], [-0.222, 0.139],
          [-0.08, 0.139], [0.06, 0.139], [0.2, 0.139], [0.222, 0.146], [0.229, 0.172], [0.229, 0.3], [0.229, wire[0][1] - 0.05], [0.226, wire[0][1] - 0.014]];
        add('metal', tube(wire.concat(down).map(([z, y]) => [s * 0.3652, y, z]), 0.0036, 6, 96, true), brass);
        const medal = surface((u, v) => [s * 0.3654, 0.19 + 0.27 * v, -0.015 + s * (0.135 - 0.27 * u)], 6, 6, () => [s, 0, 0]);
        add('inlay', medal, { color: [1.15, 1.15, 1.15], uv: (x, y, z, nx, ny, nz, u, v) => [u0 + (u1 - u0) * u, v0 + (v1 - v0) * v] });
        add('metal', moulding((o) => ellipsePts(-0.015, 0.325, 0.12 + o, 0.12 + o, 28), [[0.008, 0], [0.003, 0.006], [-0.003, 0.001]],
          (z, y, lift) => [s * (0.365 + lift), y, z], [s, 0, 0]), brass);
      }
    }

    // the lace antimacassar, draped over the crown
    {
      const [u0, v0, u1, v1] = textures.art.rects.lace;
      const half = 0.17, drop = 0.215, hang = 0.13;
      const path = (x0, t) => {
        // soft cloth: it narrows a little as it falls, its hem sags between the corners and it lies in
        // two shallow folds instead of following the upholstery like a card
        const free = Math.max(0, 1 - t / 0.55);
        const x = x0 * (1 - 0.05 * free);
        const top = crownY(x);
        if (t < 0.55) {
          const sag = drop * (1 + 0.075 * Math.cos((x0 / half) * Math.PI * 1.5) - 0.05 * (x0 / half) ** 2);
          const y = top - sag + (t / 0.55) * (sag - 0.022);
          const p = backPoint(x, y, true);
          const fold = Math.max(0, Math.sin(x0 * 31 + 0.7)) ** 2 * 0.0085 + Math.max(0, Math.sin(x0 * 53 - 1.9)) ** 3 * 0.004;
          const lift = 0.007 + fold * Math.min(1, free * 2.4) + 0.011 * free * free;
          return [x, y, p[2] + lift];
        }
        if (t < 0.7) {
          const a = ((t - 0.55) / 0.15) * Math.PI;
          const zf = backPoint(x, top - 0.022, true)[2] + 0.0085, zr = backPoint(x, top - 0.022, false)[2] - 0.0085;
          return [x, top - 0.022 + Math.sin(a) * 0.031, (zf + zr) / 2 + Math.cos(a) * ((zf - zr) / 2)];
        }
        const y = top - 0.022 - ((t - 0.7) / 0.3) * hang;
        return [x, y, backPoint(x, y, false)[2] - 0.0085];
      };
      const part = surface((u, v) => path(-half + 2 * half * u, v), 28, 22, null);
      add('art', part, { color: [0.93, 0.9, 0.82], sr: [0.92, 0.02], uv: (x, y, z, nx, ny, nz, u, v) => [u0 + (u1 - u0) * u, v0 + (v1 - v0) * Math.min(1, v / 0.9)] });
    }
    return out;
  })();

  for (const s of [1, -1]) {
    for (const zk of BAYS) {
      for (const turned of [false, true]) {
        const m = new THREE.Matrix4();
        if (turned) m.makeRotationY(Math.PI);
        m.setPosition(s * SEAT_X, FLOOR, zk + (turned ? SEAT_Z : -SEAT_Z));
        for (const [bucket, part, style] of chair) {
          // wood grain is projected after placing, so every chair shows its own figure
          bk[bucket].add(part.clone().apply(m), style);
        }
      }
    }
  }

  // ---------------------------------------------------------------- tables, lamps and place settings
  const TOP_X0 = 0.47, TOP_X1 = WALL - 0.012;
  const topOutline = (s) => {
    const pts = [[TOP_X1, -0.29], [TOP_X1, 0.29]];
    for (let k = 0; k <= 8; k++) { const a = Math.PI / 2 + (k / 8) * (Math.PI / 2); pts.push([TOP_X0 + 0.1 + Math.cos(a) * 0.1, 0.19 + Math.sin(a) * 0.1]); }
    for (let k = 0; k <= 8; k++) { const a = Math.PI + (k / 8) * (Math.PI / 2); pts.push([TOP_X0 + 0.1 + Math.cos(a) * 0.1, -0.19 + Math.sin(a) * 0.1]); }
    return pts.map(([x, z]) => [s * x, z]);
  };

  const porcelainPlate = (x, z, y, r = 0.112) => {
    bk.matte.add(lathe([[0, 0.002], [r * 0.6, 0.002], [r * 0.66, 0.004], [r * 0.97, 0.017], [r, 0.0145], [r * 0.66, 0.0], [0, 0]].reverse(), 40).at(x, y, z), china);
    bk.metal.add(torus(r * 0.975, 0.0021, 4, 48).rx(Math.PI / 2).at(x, y + 0.0168, z), brass);
    bk.metal.add(torus(r * 0.69, 0.0012, 3, 40).rx(Math.PI / 2).at(x, y + 0.0052, z), brass);
  };
  const wineGlass = (x, z, y, wine) => {
    // foot with a turned-up edge, a drawn stem with a knop, a tulip bowl and a gilt lip
    bk.crystal.add(lathe([[0.033, 0.001], [0.032, 0.0035], [0.017, 0.0058], [0.0066, 0.011], [0.0048, 0.022], [0.0048, 0.05], [0.0078, 0.058], [0.0048, 0.066],
      [0.0052, 0.078], [0.014, 0.086], [0.0285, 0.099], [0.037, 0.118], [0.038, 0.135], [0.0348, 0.163]], 36, { crease: 1.2 }).at(x, y, z), { color: [1, 0.97, 0.92] });
    bk.crystal.add(torus(0.0322, 0.0013, 5, 36).rx(Math.PI / 2).at(x, y + 0.0028, z), { color: [1, 0.97, 0.92] });
    bk.metal.add(torus(0.0348, 0.0011, 4, 36).rx(Math.PI / 2).at(x, y + 0.163, z), brass);
    if (wine) bk.matte.add(lathe([[0, 0.087], [0.012, 0.088], [0.0272, 0.1], [0.0345, 0.1165], [0.0348, 0.119], [0.03, 0.118], [0, 0.1175]], 28, { crease: 0.9 }).at(x, y, z), paint([0.075, 0.0015, 0.006], 0.05, 0.06));
  };
  const cupAndSaucer = (x, z, y, turn) => {
    bk.matte.add(lathe([[0, 0], [0.036, 0], [0.04, 0.0035], [0.052, 0.006], [0.067, 0.013], [0.0662, 0.0152], [0.05, 0.0092], [0.03, 0.0062], [0.028, 0.0048], [0, 0.0048]], 40).at(x, y, z), china);
    bk.metal.add(torus(0.0662, 0.0011, 4, 44).rx(Math.PI / 2).at(x, y + 0.0148, z), brass);
    // a footed cup with a flared lip, filled with tea
    bk.matte.add(lathe([[0, 0.006], [0.019, 0.006], [0.02, 0.0115], [0.0165, 0.014], [0.03, 0.022], [0.0375, 0.038], [0.0392, 0.052], [0.0425, 0.0598],
      [0.0405, 0.0605], [0.037, 0.0535], [0.0345, 0.038], [0.027, 0.0235], [0, 0.018]], 36, { crease: 1.0 }).at(x, y, z), china);
    bk.matte.add(lathe([[0, 0.049], [0.0366, 0.049]].reverse(), 36).at(x, y, z), paint([0.15, 0.05, 0.011], 0.05, 0.05));
    bk.metal.add(torus(0.0418, 0.0012, 4, 40).rx(Math.PI / 2).at(x, y + 0.0603, z), brass);
    // an ear-shaped handle, with the silver spoon lying in the saucer
    const ear = tube([[0.034, 0.05, 0], [0.056, 0.054, 0], [0.063, 0.041, 0], [0.054, 0.028, 0], [0.032, 0.025, 0]], 0.0044, 8, 24);
    bk.matte.add(ear.ry(turn).at(x, y, z), china);
    const bowl = turn + 2.2;
    bk.metal.add(rodBetween([x + Math.cos(bowl) * 0.05, y + 0.012, z - Math.sin(bowl) * 0.05], [x + Math.cos(bowl + 0.9) * 0.062, y + 0.017, z - Math.sin(bowl + 0.9) * 0.062], 0.0022, 5), silver);
    bk.metal.add(sphere(0.5, 10, 6).scale(0.018, 0.005, 0.012).ry(bowl).at(x + Math.cos(bowl) * 0.052, y + 0.0115, z - Math.sin(bowl) * 0.052), silver);
  };
  const cutlery = (x, z, y) => {
    for (const [dx, w] of [[-0.122, 0.011], [0.122, 0.009], [0.143, 0.01]]) {
      bk.metal.add(slab(x + dx - w / 2, x + dx + w / 2, y, y + 0.0035, z - 0.075, z + 0.012, 0.0016, 1), silver);
      bk.metal.add(sphere(0.5, 10, 6).scale(w * 1.8, 0.0042, 0.072).at(x + dx, y + 0.0024, z + 0.04), silver);
    }
  };
  /** A dinner napkin pressed into thirds and folded over: soft layers with rounded, slightly uneven edges. */
  const napkin = (x, z, y, turn) => {
    const leaf = (w, h, d, ox, oy, oz, lift, k) => {
      const part = pillow(w, h, d, Math.min(h * 0.48, 0.0026), 0.0085, (px, py, pz) => {
        const across = px / (w / 2), along = pz / (d / 2);
        const puff = (1 - across * across) * (1 - along * along * 0.7);
        const crease = 0.0022 * Math.exp(-((px - 0.007 * k) ** 2) / 0.000035);
        const uneven = 0.0016 * Math.sin(pz * 61 + k * 2.1) * across * across;
        return [px + uneven, py + (py > 0 ? puff * 0.0042 - crease : 0) + lift * Math.max(0, along) ** 2, pz];
      });
      bk.matte.add(part.at(ox, oy, oz).ry(turn).at(x, y, z), linen);
    };
    leaf(0.092, 0.0075, 0.15, 0, 0.0038, 0, 0, 1);
    leaf(0.086, 0.0058, 0.138, -0.002, 0.0098, 0.002, 0, -1);
    leaf(0.05, 0.0046, 0.134, 0.016, 0.0144, 0.0, 0.0035, 2);
  };
  const teapot = (x, z, y, turn) => {
    const place = (part) => part.ry(turn).at(x, y, z);
    // foot ring, a full belly drawn in to the shoulder, a domed lid with its knop
    bk.metal.add(place(lathe([[0, 0], [0.046, 0], [0.049, 0.004], [0.0475, 0.0085], [0.037, 0.012], [0.0385, 0.017], [0.053, 0.026], [0.064, 0.039], [0.0695, 0.056],
      [0.0675, 0.073], [0.059, 0.089], [0.047, 0.1], [0.0355, 0.107], [0.0375, 0.1105], [0.0372, 0.114], [0.031, 0.1175], [0.022, 0.125], [0.011, 0.1295],
      [0.0065, 0.132], [0.0115, 0.1385], [0.012, 0.144], [0.0065, 0.149], [0, 0.1495]], 52, { crease: 1.15 })), silver);
    bk.metal.add(place(torus(0.0698, 0.0016, 5, 52).rx(Math.PI / 2).at(0, 0.0575, 0)), silver);
    bk.metal.add(place(tube([[0.056, 0.042, 0], [0.084, 0.05, 0], [0.097, 0.074, 0], [0.105, 0.098, 0], [0.12, 0.112, 0], [0.129, 0.1145, 0]], 0.0095, 12, 36)), silver);
    bk.metal.add(place(torus(0.0095, 0.0018, 6, 16).ry(Math.PI / 2).at(0.1295, 0.1145, 0)), silver);
    bk.matte.add(place(tube([[-0.05, 0.096, 0], [-0.082, 0.108, 0], [-0.108, 0.09, 0], [-0.106, 0.06, 0], [-0.087, 0.042, 0], [-0.06, 0.036, 0]], 0.0078, 10, 40)), paint([0.014, 0.007, 0.004], 0.2, 0.06));
  };
  const flowers = (x, z, y) => {
    bk.metal.add(lathe([[0, 0], [0.03, 0], [0.032, 0.008], [0.013, 0.02], [0.014, 0.04], [0.03, 0.072], [0.021, 0.115], [0.03, 0.13]], 24).at(x, y, z), silver);
    const tones = [[0.55, 0.035, 0.03], [0.86, 0.72, 0.42], [0.62, 0.06, 0.05], [0.9, 0.83, 0.62], [0.5, 0.02, 0.05]];
    for (let i = 0; i < 5; i++) {
      const a = i * 1.35 + rand(), r = 0.018 + rand() * 0.035;
      const tip = [x + Math.cos(a) * r, y + 0.185 + rand() * 0.05 - r * 0.4, z + Math.sin(a) * r];
      bk.matte.add(tube([[x, y + 0.09, z], [(x + tip[0]) / 2, y + 0.16, (z + tip[2]) / 2], tip], 0.0022, 4, 8), paint([0.03, 0.08, 0.012], 0.6));
      bk.matte.add(sphere(0.014, 6, 4).at(...tip), paint(tones[i].map((c) => c * 0.7), 0.7));
      for (let k = 0; k < 7; k++) {
        const b = (k / 7) * Math.PI * 2 + i;
        bk.matte.add(sphere(0.0135, 6, 4).scale(1, 0.38, 0.72).rz(0.5).ry(-b).at(tip[0] + Math.cos(b) * 0.014, tip[1] + 0.004, tip[2] + Math.sin(b) * 0.014), paint(tones[i], 0.7));
      }
    }
    for (let k = 0; k < 7; k++) {
      const b = k * 0.9;
      bk.matte.add(sphere(0.026, 6, 4).scale(1, 0.12, 0.42).rz(0.35).ry(-b).at(x + Math.cos(b) * 0.04, y + 0.138 + rand() * 0.015, z + Math.sin(b) * 0.04), paint([0.025, 0.1, 0.014], 0.5, 0.04));
    }
  };

  const tableLamp = (s, zk, y) => {
    const x = s * LAMP_X;
    bk.metal.add(lathe([[0, 0], [0.074, 0], [0.078, 0.009], [0.064, 0.016], [0.05, 0.019], [0.022, 0.03], [0.012, 0.05], [0.014, 0.068], [0.028, 0.098], [0.026, 0.12], [0.011, 0.14], [0.008, 0.19], [0.012, 0.21], [0.007, 0.22], [0.007, 0.268]], 28).at(x, y, zk), brass);
    const shade = [1.0, 0.52, 0.19];
    // pleated silk
    const part = lathe([[0.112, 0.245], [0.103, 0.272], [0.082, 0.318], [0.064, 0.357], [0.052, 0.385]], 80);
    part.warp((px, py, pz) => { const a = Math.atan2(px, pz); const k = 1 + 0.035 * Math.abs(Math.sin(a * 16)); return [px * k, py, pz * k]; }, true);
    bk.shade.add(part.at(x, y, zk), {
      color: (px, py) => { const k = 1.3 - 3.9 * Math.max(0, py - y - 0.245); return [shade[0] * k, shade[1] * k * (0.9 + 0.1 * k), shade[2] * k * (0.8 + 0.2 * k)]; },
      sr: [1.45, 1], uv: (px, py, pz, nx, ny, nz, u, v) => [u, v],
    });
    for (const [r, h] of [[0.115, 0.245], [0.054, 0.385]]) bk.metal.add(torus(r, 0.0042, 5, 40).rx(Math.PI / 2).at(x, y + h, zk), brass);
    for (let k = 0; k < 40; k++) {
      const a = (k / 40) * Math.PI * 2;
      bk.matte.add(cyl(0.0021, 0.028, 3, 'y').at(x + Math.sin(a) * 0.115, y + 0.229, zk + Math.cos(a) * 0.115), paint([0.7, 0.45, 0.12], 0.3, 0.2));
      if (k % 2 === 0) bk.metal.add(sphere(0.0042, 4, 3).at(x + Math.sin(a) * 0.115, y + 0.213, zk + Math.cos(a) * 0.115), brass);
    }
    bk.shade.add(sphere(0.026, 12, 10).at(x, y + 0.292, zk), glow([1.0, 0.82, 0.55], 9));
    bk.metal.add(lathe([[0.006, 0.385], [0.012, 0.398], [0.004, 0.41], [0.009, 0.42], [0, 0.432]], 14).at(x, y, zk), brass);
  };

  BAYS.forEach((zk, bayIndex) => {
    for (const s of [1, -1]) {
      const laid = bayIndex >= 1 && bayIndex <= 5 && !(s < 0 && bayIndex === 2);
      const y = TABLE_TOP;
      // top: polished veneer inside a brass edge
      const outline = topOutline(s);
      const [u0, v0, u1, v1] = textures.inlay.rects.table;
      const topFace = surface((u, v) => {
        const x = TOP_X0 + (TOP_X1 - TOP_X0) * u;
        const inCorner = Math.max(0, TOP_X0 + 0.1 - x) / 0.1;
        const halfZ = 0.19 + 0.1 * Math.sqrt(Math.max(0, 1 - inCorner * inCorner));
        return [s * x, y - 0.0005, zk - halfZ + 2 * halfZ * v];
      }, 26, 16, () => [0, 1, 0]);
      bk.inlay.add(topFace, { uv: (px, py, pz) => [u0 + (u1 - u0) * ((pz - zk) / 0.62 + 0.5), v0 + (v1 - v0) * ((Math.abs(px) - TOP_X0) / (TOP_X1 - TOP_X0))] });
      const rim = (h) => outline.map(([x, z]) => [x, h, zk + z]);
      bk.wood.add(strip(rim(y - 0.001), rim(y - 0.036), (px, py, pz) => [px - s * 0.9, 0, pz - zk]), mahogany(1.1));
      bk.wood.add(polygon(outline, [], (x, z) => [x, y - 0.036, zk + z], [0, -1, 0]), mahogany(0.7));
      if (!laid) bk.metal.add(tube(rim(y - 0.008), 0.0055, 6, 72, true), brass);
      // turned pedestal and a wall cleat
      bk.wood.add(lathe([[0, 0], [0.15, 0], [0.145, 0.022], [0.08, 0.036], [0.038, 0.07], [0.03, 0.26], [0.058, 0.31], [0.062, 0.34], [0.03, 0.39], [0.027, 0.62], [0.044, 0.65], [0.085, 0.684]], 24).at(s * 0.9, FLOOR, zk), mahogany(0.75, 'v'));
      bk.metal.add(torus(0.063, 0.0045, 5, 28).rx(Math.PI / 2).at(s * 0.9, FLOOR + 0.325, zk), brass);
      bk.wood.add(slab(s * 1.24, s * WALL, y - 0.1, y - 0.036, zk - 0.18, zk + 0.18, 0.012, 1), mahogany(0.8));

      let deck = y;
      if (laid) {
        deck = y + 0.006;
        // what stands on this table: [x, z, radius, darkness] of each foot, for its contact shadow
        const pot = bayIndex % 2 === 1;
        const feet = [
          [LAMP_X + 0.005, 0, 0.076, 0.62], pot ? [1.045, 0.172, 0.052, 0.68] : [1.07, 0.16, 0.034, 0.6],
          [0.748, 0.152, 0.1, 0.46], [0.748, -0.152, 0.1, 0.46], [0.548, -0.006, 0.064, 0.44], [0.556, -0.212, 0.064, 0.44],
          [0.945, -0.012, 0.032, 0.46], [0.935, -0.222, 0.032, 0.46], [1.085, -0.15, 0.04, 0.52],
        ];
        const damask = (px, py, pz) => {
          let shade = 0;
          for (const [fx, fz, r, k] of feet) {
            const d = Math.hypot(Math.abs(px) - fx, pz - zk - fz);
            const t = Math.max(0, Math.min(1, (d - r * 0.82) / (r * 0.18 + 0.026)));
            shade = Math.max(shade, k * (1 - t * t * (3 - 2 * t)));
          }
          return [linen.color[0] * (1 - shade), linen.color[1] * (1 - shade), linen.color[2] * (1 - shade)];
        };
        // The skirt: a rounded edge, then folds that open toward a softly waved hem. The table outline is
        // walked by arc length so the folds keep one size along the straight sides and round the corners.
        const walk = [0];
        for (let i = 1; i <= outline.length; i++) {
          const a = outline[i - 1], b = outline[i % outline.length];
          walk.push(walk[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
        }
        const round = walk[walk.length - 1];
        const EDGE = 0.017;
        const cloth = (u, v) => {
          const l = u * round;
          let i = 1;
          while (i < outline.length && walk[i] < l) i++;
          const a = outline[i - 1], b = outline[i % outline.length], t = (l - walk[i - 1]) / (walk[i] - walk[i - 1] || 1);
          const ex = Math.abs(a[0] + (b[0] - a[0]) * t), ez = a[1] + (b[1] - a[1]) * t;
          // outward direction, blended so it turns smoothly round every corner
          const nx = (ex - 0.9) / 0.44, nz = ez / 0.3;
          const gx = Math.sign(nx) * Math.abs(nx) ** 5, gz = Math.sign(nz) * Math.abs(nz) ** 5;
          const gl = Math.hypot(gx, gz) || 1;
          const wallSide = Math.max(0, Math.min(1, (ex - (TOP_X1 - 0.07)) / 0.055));
          const corner = Math.exp(-(((ex - 0.5) / 0.1) ** 2) - (((Math.abs(ez) - 0.24) / 0.09) ** 2));
          const wave = Math.sin((l / 0.118) * Math.PI * 2 + 1.3 + Math.sin(l * 9.5) * 0.9) * 0.72 + Math.sin((l / 0.067) * Math.PI * 2 + bayIndex) * 0.28;
          let out, drop;
          if (v < 0.24) {
            const q = (v / 0.24) * (Math.PI / 2);
            out = EDGE * Math.sin(q);
            drop = EDGE * (1 - Math.cos(q));
          } else {
            const h = (v - 0.24) / 0.76;
            out = EDGE + h * 0.01 + wave * 0.0135 * h ** 0.8 * (1 + corner * 1.1);
            drop = EDGE + h * (0.138 + 0.014 * Math.sin(l * 11 + bayIndex * 1.7) + wave * 0.006 + corner * 0.022);
          }
          out *= 1 - wallSide;
          return [s * Math.min(TOP_X1, ex + (gx / gl) * out), deck - drop, zk + ez + (gz / gl) * out];
        };
        bk.matte.add(surface(cloth, 176, 8, (px, py, pz) => [px - s * 0.9, 0.12, pz - zk]), linen);
        const flat = surface((u, v) => {
          const x = TOP_X0 + (TOP_X1 - TOP_X0) * u;
          const inCorner = Math.max(0, TOP_X0 + 0.1 - x) / 0.1;
          const halfZ = 0.19 + 0.1 * Math.sqrt(Math.max(0, 1 - inCorner * inCorner));
          return [s * x, deck + 0.00035 * Math.sin(x * 70) * Math.sin(v * 25), zk - halfZ + 2 * halfZ * v];
        }, 42, 32, () => [0, 1, 0]);
        bk.matte.add(flat, { color: damask, sr: linen.sr });

        const hero = s > 0 ? bayIndex >= 2 && bayIndex <= 4 : true;
        // two places face to face, nothing touching anything else
        for (const e of [1, -1]) {
          porcelainPlate(s * 0.748, zk + e * 0.152, deck, 0.098);
          napkin(s * 0.748, zk + e * 0.152, deck + 0.003, e * s * 0.2);
          cutlery(s * 0.748, zk + e * 0.152, deck + 0.0012);
        }
        if (hero) {
          wineGlass(s * 0.945, zk - 0.012, deck, s > 0);
          wineGlass(s * 0.935, zk - 0.222, deck, bayIndex % 2 === 0);
        }
        cupAndSaucer(s * 0.548, zk - 0.006, deck, s > 0 ? 2.2 : 0.9);
        cupAndSaucer(s * 0.556, zk - 0.212, deck, s > 0 ? 3.5 : -0.4);
        if (pot) teapot(s * 1.045, zk + 0.172, deck, Math.PI / 2);
        else flowers(s * 1.07, zk + 0.16, deck);
        // the menu card in its brass stand, printed on both faces so neither side reads backwards
        const mx = s * 1.085, mz = zk - 0.15;
        for (const face of [1, -1]) {
          const hx = 0.043 * face, hz = -0.018 * s * face, off = 0.0012 * face;
          artQuad([[mx - hx, deck + 0.012, mz - hz + off], [mx + hx, deck + 0.012, mz + hz + off], [mx + hx, deck + 0.128, mz + hz + off], [mx - hx, deck + 0.128, mz - hz + off]], 'menu', 0.82, 0.7, 3, 3);
        }
        bk.metal.add(slab(mx - 0.046, mx + 0.046, deck, deck + 0.012, mz - 0.017, mz + 0.017, 0.003, 1), brass);
      } else {
        // a bare polished table: a book, a folded newspaper and a decanter tray
        bk.matte.add(slab(s * 0.66, s * 0.82, y, y + 0.026, zk - 0.14, zk + 0.07, 0.004, 1), paint([0.025, 0.07, 0.035], 0.45));
        bk.matte.add(slab(s * 0.667, s * 0.826, y + 0.004, y + 0.022, zk - 0.133, zk + 0.063), paint([0.74, 0.68, 0.52], 0.8));
        bk.metal.add(lathe([[0, 0], [0.1, 0], [0.106, 0.009], [0.1, 0.0095], [0.095, 0.004], [0, 0.0035]], 36).at(s * 0.94, y, zk + 0.07), silver);
        bk.crystal.add(lathe([[0, 0.006], [0.042, 0.006], [0.046, 0.02], [0.046, 0.1], [0.018, 0.135], [0.013, 0.165], [0.019, 0.172]], 24).at(s * 0.95, y, zk + 0.09), { color: [1, 0.95, 0.88] });
        bk.matte.add(lathe([[0, 0.008], [0.04, 0.008], [0.0435, 0.02], [0.0435, 0.07], [0, 0.07]], 20).at(s * 0.95, y, zk + 0.09), paint([0.2, 0.055, 0.008], 0.08, 0.05));
        bk.crystal.add(sphere(0.022, 12, 10).at(s * 0.95, y + 0.19, zk + 0.09), { color: [1, 0.97, 0.92] });
        wineGlass(s * 0.86, zk + 0.14, y + 0.004, false);
      }
      tableLamp(s, zk, deck);
    }
  });

  // ---------------------------------------------------------------- curtains tied back at every window
  const TIE = 2.36;
  for (const side of [1, -1]) {
    for (const zk of BAYS) {
      for (const e of [1, -1]) {
        const s = side;
        const widthAt = (y) => {
          if (y > TIE) { const t = Math.min(1, (y - TIE) / 0.62); return 0.062 + 0.17 * t ** 1.6; }
          const t = Math.min(1, (TIE - y) / 0.3);
          return 0.062 + 0.082 * t ** 0.8;
        };
        const jitter = rand() * 6.3;
        // folds of uneven width that crowd together into the tie and open out again above and below it
        const foldAt = (u, y) => {
          const away = Math.min(1, Math.abs(y - TIE) / 0.34);
          const lean = (y - TIE) * (y > TIE ? 2.2 : -3.1);
          const a = Math.sin(u * 19.5 + jitter + Math.sin(u * 7 + jitter) * 1.4 + lean);
          const b = Math.sin(u * 37 + jitter * 2.3 - lean * 1.6);
          return { wave: Math.sign(a) * Math.abs(a) ** 0.7 * 0.78 + b * 0.22, depth: 0.011 + 0.017 * away };
        };
        const heightAt = (v) => 3.035 - v * 0.995;
        const hang = surface((u, v) => {
          const y = heightAt(v);
          const w = widthAt(y);
          const z = zk + e * (0.79 - u * w);
          const f = foldAt(u, y);
          // the cloth bellies out into the room just above the cord, which bites into it
          const belly = -0.024 * Math.exp(-(((y - TIE - 0.085) / 0.075) ** 2)) * Math.sin(u * Math.PI);
          const pinch = 0.02 * Math.exp(-(((y - TIE) / 0.035) ** 2));
          return [s * (WALL - 0.062 + f.wave * f.depth * (1 - pinch * 22) + belly + pinch * 0.5), y, z];
        }, 44, 36, () => [-s, 0, 0]);
        bk.drape.add(hang, {
          color: (px, py, pz, nx, ny, nz, u, v) => {
            const f = foldAt(u, heightAt(v));
            const k = 0.5 + 0.62 * (0.5 - 0.5 * f.wave) - 0.18 * Math.exp(-(((heightAt(v) - TIE) / 0.05) ** 2));
            return [oldGold.color[0] * k, oldGold.color[1] * k, oldGold.color[2] * k];
          },
        });
        // a twisted two-ply cord from a rosette on the wall, round the gathered cloth and back to it
        const tz = zk + e * 0.757;
        const path = new THREE.CatmullRomCurve3([[WALL - 0.012, 2.43, tz - e * 0.058], [WALL - 0.062, 2.395, tz - e * 0.053], [WALL - 0.095, 2.357, tz - e * 0.028],
          [WALL - 0.108, 2.345, tz + e * 0.006], [WALL - 0.092, 2.356, tz + e * 0.038], [WALL - 0.05, 2.388, tz + e * 0.052], [WALL - 0.012, 2.418, tz + e * 0.05]]
          .map(([x, y, z]) => new THREE.Vector3(s * x, y, z)), false, 'centripetal');
        const frames = path.computeFrenetFrames(52, false);
        for (const [turn, tone] of [[0, { color: [0.2, 0.006, 0.016] }], [Math.PI, { color: [0.31, 0.12, 0.018] }]]) {
          const ply = [];
          for (let k = 0; k <= 52; k++) {
            const q = path.getPointAt(k / 52), a = (k / 52) * Math.PI * 13 + turn;
            const c = Math.cos(a) * 0.0052, d = Math.sin(a) * 0.0052;
            const N = frames.normals[k], B = frames.binormals[k];
            ply.push([q.x + N.x * c + B.x * d, q.y + N.y * c + B.y * d, q.z + N.z * c + B.z * d]);
          }
          bk.velvet.add(tube(ply, 0.0058, 4, 56), tone);
        }
        for (const [y, z] of [[2.43, tz - e * 0.058], [2.418, tz + e * 0.05]]) {
          bk.metal.add(toAxis(lathe([[0.026, 0], [0.023, 0.007], [0.014, 0.009], [0.012, 0.015], [0.0, 0.019]], 18), 'x').ry(s > 0 ? Math.PI : 0).at(s * (WALL - 0.004), y, z), brass);
          bk.metal.add(sphere(0.0085, 8, 6).at(s * (WALL - 0.024), y, z), gilt);
        }
        // the tassel hangs from the cord: a turned head, a gilt collar and a full skirt of fine strands
        {
          const hx = s * (WALL - 0.121), hy = 2.318, hz = tz + e * 0.006;
          bk.velvet.add(rodBetween([s * (WALL - 0.108), 2.343, hz], [hx, hy, hz], 0.0036, 6), braid);
          bk.velvet.add(lathe([[0, -0.036], [0.0125, -0.033], [0.0095, -0.027], [0.0085, -0.02], [0.0165, -0.009], [0.014, 0.001], [0.006, 0.006], [0, 0.007]], 18, { crease: 1.1 }).at(hx, hy, hz), { color: [0.22, 0.007, 0.018] });
          bk.metal.add(torus(0.0105, 0.0026, 5, 18).rx(Math.PI / 2).at(hx, hy - 0.025, hz), gilt);
          bk.velvet.add(lathe([[0.019, -0.098], [0.0135, -0.062], [0.01, -0.036], [0, -0.034]], 14).at(hx, hy, hz), { color: [0.07, 0.002, 0.007] });
          for (let k = 0; k < 33; k++) {
            const a = (k / 33) * Math.PI * 2 * 3 + rand() * 0.3;
            const ring = 0.74 + 0.13 * Math.floor(k / 11);
            const r0 = 0.0105 * ring, r1 = (0.02 + rand() * 0.007) * ring;
            const tone = 0.7 + rand() * 0.65;
            bk.velvet.add(rodBetween([hx + Math.cos(a) * r0, hy - 0.036, hz + Math.sin(a) * r0], [hx + Math.cos(a) * r1, hy - 0.103 - rand() * 0.013, hz + Math.sin(a) * r1], 0.0014, 3), { color: [0.27 * tone, 0.01 * tone, 0.021 * tone] });
          }
        }
      }
      const s = side;
      // swagged pelmet on a brass rail
      const val = surface((u, v) => {
        const z = zk - 0.81 + 1.62 * u;
        const swag = Math.abs(Math.sin(u * Math.PI * 3));
        const lower = 2.985 - 0.062 * swag;
        const y = 3.062 - v * (3.062 - lower);
        return [s * (WALL - 0.088 - Math.sin(v * Math.PI * 2.5) * 0.009 * swag - Math.sin(u * 90) * 0.004), y, z];
      }, 54, 5, () => [-s, 0, 0]);
      bk.drape.add(val, crimson);
      const fringe = [];
      for (let i = 0; i <= 90; i++) { const u = i / 90; fringe.push([s * (WALL - 0.09), 2.985 - 0.062 * Math.abs(Math.sin(u * Math.PI * 3)), zk - 0.81 + 1.62 * u]); }
      bk.velvet.add(tube(fringe, 0.008, 4, 72), braid);
      bk.metal.add(cyl(0.012, 1.7, 8, 'z').at(s * (WALL - 0.072), 3.07, zk), brass);
      for (const dz of [-0.86, 0.86]) bk.metal.add(sphere(0.026, 10, 8).at(s * (WALL - 0.072), 3.07, zk + dz), brass);
    }
  }

  // framed views of the line beside the end doors' vestibule windows
  for (const s of [1, -1]) {
    for (const e of [1, -1]) {
      const zc = e * 7.33;
      artQuad(onWall(s, 0.016, zc, 2.45, 0.3, 0.214), (s * e > 0) ? 'paintingA' : 'paintingB', 0.9, 0.18);
      wallFrame(s, zc, 2.45, 0.31, 0.224, 0.008, [[0.04, 0], [0.032, 0.022], [0.01, 0.018], [-0.006, 0.006]], brass, 'metal', 2);
    }
  }

  // ---------------------------------------------------------------- bake the light
  const boxes = [];
  for (const s of [1, -1]) {
    const span = (a, b) => (s > 0 ? [a, b] : [-b, -a]);
    for (const zk of BAYS) {
      for (const dir of [1, -1]) {
        const c = zk - dir * SEAT_Z;
        const seg = (x0, x1, y0, y1, z0, z1) => {
          const [a, b] = span(x0, x1);
          boxes.push([a, y0, c + Math.min(z0 * dir, z1 * dir), b, y1, c + Math.max(z0 * dir, z1 * dir)]);
        };
        seg(SEAT_X - 0.315, SEAT_X + 0.315, FLOOR + 0.11, FLOOR + 0.43, -0.25, 0.265);
        seg(SEAT_X - 0.255, SEAT_X + 0.255, FLOOR + 0.43, FLOOR + 1.07, -0.262, -0.215);
        seg(SEAT_X - 0.34, SEAT_X - 0.285, FLOOR + 0.42, FLOOR + 0.64, -0.24, 0.23);
        seg(SEAT_X + 0.285, SEAT_X + 0.34, FLOOR + 0.42, FLOOR + 0.64, -0.24, 0.23);
      }
      const [a, b] = span(TOP_X0 + 0.04, TOP_X1 - 0.01);
      boxes.push([a, TABLE_TOP - 0.03, zk - 0.26, b, TABLE_TOP - 0.012, zk + 0.26]);
      const [c, d] = span(0.86, 0.94);
      boxes.push([c, FLOOR, zk - 0.04, d, TABLE_TOP - 0.05, zk + 0.04]);
    }
    const [a, b] = span(1.05, 1.3);
    boxes.push([a, 3.095, -7.45, b, 3.108, 7.45]);
  }
  const lamps = [];
  for (const s of [1, -1]) {
    for (const zk of BAYS) lamps.push({ x: s * LAMP_X, y: TABLE_TOP + 0.31, z: zk, power: 0.62, soft: 0.05, range: 2.2, reach: 0.15, shade: true });
    for (const zp of PILLARS) lamps.push({ x: s * 1.2, y: 3.0, z: zp, power: 0.24, soft: 0.07, range: 1.5, reach: 0.12 });
  }
  for (const zp of PILLARS) lamps.push({ x: 0, y: 3.66, z: zp, power: 1.05, soft: 0.25, range: 2.8, reach: 0.18, down: true });
  const baker = createBaker({ boxes, lamps });

  const spec = {
    wood: {}, inlay: {}, carpet: {}, velvet: {},
    drape: { material: 'velvet' },    // no shadow: the window-light mask already draws the curtains' outline
    metal: {}, matte: { two: true }, art: { two: true },
    shade: { raw: true }, crystal: { raw: true, receive: false, order: 3 },
  };
  const out = [];
  for (const name of names) {
    const geometry = bk[name].build();
    const info = spec[name];
    if (!info.raw) bakeGeometry(baker, geometry, !!info.two);
    out.push({
      name: `saloon-${name}`, geometry, material: materials.saloon[info.material ?? name], cast: !!info.cast,
      receive: info.receive ?? true, order: info.order ?? -4,
    });
  }
  out.push({ name: 'saloon-shadow', geometry: shadowProxy(), material: materials.shadowOnly, cast: true, receive: false, order: 5 });
  return out;
}
