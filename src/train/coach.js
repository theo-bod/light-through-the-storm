// Crimson lake coach: one body shared by all five (the window openings are real holes through it),
// glass panes as separate meshes, and bogies and wheelsets that are instanced along the train.
// Local frame as consist.js: origin on the rail head at mid length, +z forward, +x the sun side.
import {
  slab, box, cyl, lathe, toAxis, tube, torus, sphere, rodBetween, surface, polygon, strip, roundedRect, ellipsePts,
  moulding, extrudeSide, Bucket,
} from './geo.js';
import { PAINT, look, paintBucket, lampBucket } from './livery.js';
import { discWheel, axle } from './wheels.js';
import { buffer } from './tender.js';
import { COACH, COACH_WHEEL_RADIUS } from './consist.js';

const HALF = COACH.halfWidth;            // 1.40
const END = COACH.bodyHalfLength;        // 9.85
const SILL = COACH.sillY, HEAD = COACH.headY;
const WIN_W = COACH.windowWidth;
const WIN_CY = (SILL + HEAD) / 2, WIN_H = HEAD - SILL;
export const WINDOW_RADIUS = 0.1;
export const OVAL = { z: 7.63, y: 2.56, rx: 0.215, ry: 0.31 };
export const DOOR = { z: 8.56, half: 0.39 };
const BOTTOM = 1.18;
export const CANTRAIL = COACH.cantrailY;

/** Outer half width at height y: the lower panels tuck under. */
export const sideX = (y) => HALF - (y < 1.96 ? 0.075 * ((1.96 - y) / 0.78) ** 1.7 : 0);

export const windowOutline = (zk, grow = 0, cs = 6) => roundedRect(zk, WIN_CY, WIN_W + grow * 2, WIN_H + grow * 2, WINDOW_RADIUS + grow, cs);
const ovalOutline = (z, grow = 0) => ellipsePts(z, OVAL.y, OVAL.rx + grow, OVAL.ry + grow, 36);
const doorLight = (zd, grow = 0) => roundedRect(zd, 2.57, 0.5 + grow * 2, 0.72 + grow * 2, 0.14 + grow, 6);

const ROOF_PROFILE = (() => {
  const half = [[1.418, 3.322], [1.428, 3.36], [1.408, 3.42], [1.366, 3.535], [1.245, 3.678], [1.03, 3.792], [0.73, 3.868], [0.38, 3.91], [0, 3.922]];
  return half.concat(half.slice(0, -1).reverse().map(([x, y]) => [-x, y]));
})();
/** The roof rolls down into a dome over the last 70 cm. */
const domeAt = (z) => { const k = Math.max(0, (Math.abs(z) - 9.15) / 0.7); return 1 - 0.4 * k * k; };
const roofPoint = (i, z, lift = 0) => {
  const [x, y] = ROOF_PROFILE[i];
  return [x, y > CANTRAIL ? CANTRAIL + (y - CANTRAIL) * domeAt(z) + lift : y + lift, z];
};
function roofY(x, z) {
  const ax = Math.abs(x);
  for (let i = 0; i < 8; i++) {
    const [x0, y0] = ROOF_PROFILE[i], [x1, y1] = ROOF_PROFILE[i + 1];
    if (ax <= x0 && ax >= x1) return CANTRAIL + (y0 + ((x0 - ax) / (x0 - x1 || 1)) * (y1 - y0) - CANTRAIL) * domeAt(z);
  }
  return CANTRAIL;
}

export function buildCoach(textures) {
  const B = paintBucket();
  const rect = textures.decals.rects;
  const C = PAINT.crimson;

  for (const s of [1, -1]) {
    const out = [s, 0, 0];
    const faceOut = () => out;
    /** A stretch of side wall that follows the tumblehome. */
    const wall = (z0, z1, y0, y1, recipe = C, off = 0, rows = null) => {
      const ny = rows ?? (y0 < 1.96 ? 8 : 1);
      B.add(surface((u, v) => {
        const y = y0 + (y1 - y0) * v;
        return [s * (sideX(y) + off), y, z0 + (z1 - z0) * u];
      }, 1, ny, faceOut), recipe);
    };
    /** Wall with a lined panel: gold double line inset in the given stretch. */
    const panelled = (z0, z1, y0, y1, cz, cy, hw, hh) => wall(z0, z1, y0, y1, look(C, { panel: (x, y, z) => [z - cz, y - cy, hw, -hh] }));

    // ---- lower panels
    for (const zk of COACH.windowCentres) panelled(zk - 0.8, zk + 0.8, BOTTOM, 2.02, zk, 1.575, 0.725, 0.3);
    for (let k = 0; k < 6; k++) {
      const a = COACH.windowCentres[k] + 0.8;
      panelled(a, a + 0.5, BOTTOM, 2.02, a + 0.25, 1.575, 0.17, 0.3);
    }
    for (const e of [1, -1]) {
      const span = (p, q) => (e > 0 ? [p, q] : [-q, -p]);
      let [a, b] = span(7.1, DOOR.z - DOOR.half);
      panelled(a, b, BOTTOM, 2.02, (a + b) / 2, 1.575, (b - a) / 2 - 0.09, 0.3);
      [a, b] = span(DOOR.z + DOOR.half, END);
      panelled(a, b, BOTTOM, 2.02, (a + b) / 2, 1.575, (b - a) / 2 - 0.09, 0.3);
    }

    // ---- the window band: one cell per opening so the holes are true rounded rectangles
    const flat = (z, y) => [s * HALF, y, z];
    for (const zk of COACH.windowCentres) {
      B.add(polygon([[zk - 0.8, 2.02], [zk + 0.8, 2.02], [zk + 0.8, 3.02], [zk - 0.8, 3.02]], [windowOutline(zk)], flat, out), C);
      B.add(strip(windowOutline(zk).map(([z, y]) => [s * HALF, y, z]), windowOutline(zk).map(([z, y]) => [s * 1.352, y, z]),
        (x, y, z) => [0, WIN_CY - y, zk - z]), PAINT.crimsonDark);
      // cream surround with a gilt bead
      B.add(moulding((o) => windowOutline(zk, o), [[0.056, 0], [0.047, 0.016], [0.016, 0.018], [0.006, 0.007]], (z, y, h) => [s * (HALF + h), y, z], out), PAINT.cream);
      B.add(moulding((o) => windowOutline(zk, o), [[0.006, 0.007], [-0.007, 0.012], [-0.017, -0.002]], (z, y, h) => [s * (HALF + h), y, z], out), PAINT.gold);
      // toplights: a transom, a mullion and two small rounded lights above
      B.add(slab(s * 1.354, s * 1.396, 2.728, 2.77, zk - 0.752, zk + 0.752, 0.01, 1), PAINT.cream);
      B.add(slab(s * 1.356, s * 1.392, 2.76, HEAD, zk - 0.022, zk + 0.022, 0.008, 1), PAINT.cream);
      B.add(slab(s * 1.36, s * 1.386, SILL - 0.008, 2.735, zk - 0.017, zk + 0.017, 0.006, 1), PAINT.timber);
      for (const dz of [-0.375, 0.375]) {
        B.add(moulding((o) => roundedRect(zk + dz, 2.872, 0.64 + o * 2, 0.15 + o * 2, 0.055 + o, 4),
          [[0.045, -0.004], [0.03, 0.006], [0, 0.002]], (z, y, h) => [s * (1.378 + h), y, z], out), PAINT.cream);
      }
      // a brass drop handle on the surround under the pane (kept below the opening, or it floats in the view)
      B.add(slab(s * 1.4, s * 1.424, 1.993, 2.012, zk - 0.07, zk + 0.07, 0.006, 1), PAINT.brass);
    }
    for (let k = 0; k < 6; k++) {
      const a = COACH.windowCentres[k] + 0.8;
      wall(a, a + 0.5, 2.02, 3.02, look(C, { panel: (x, y, z) => [z - (a + 0.25), y - 2.52, 0.165, -0.43] }));
    }
    for (const e of [1, -1]) {
      const zo = e * OVAL.z;
      const a = e > 0 ? 7.1 : -(DOOR.z - DOOR.half);
      const b = e > 0 ? DOOR.z - DOOR.half : -7.1;
      B.add(polygon([[a, 2.02], [b, 2.02], [b, 3.02], [a, 3.02]], [ovalOutline(zo)], flat, out), C);
      B.add(strip(ovalOutline(zo).map(([z, y]) => [s * HALF, y, z]), ovalOutline(zo).map(([z, y]) => [s * 1.352, y, z]),
        (x, y, z) => [0, OVAL.y - y, zo - z]), PAINT.crimsonDark);
      B.add(moulding((o) => ovalOutline(zo, o), [[0.062, 0], [0.05, 0.018], [0.018, 0.02], [0.006, 0.008]], (z, y, h) => [s * (HALF + h), y, z], out), PAINT.cream);
      B.add(moulding((o) => ovalOutline(zo, o), [[0.006, 0.008], [-0.008, 0.013], [-0.018, -0.002]], (z, y, h) => [s * (HALF + h), y, z], out), PAINT.gold);
      const [c, d] = e > 0 ? [DOOR.z + DOOR.half, END] : [-END, -(DOOR.z + DOOR.half)];
      wall(c, d, 2.02, 3.02);
    }

    // ---- fascia above the windows, with the lined letterboard
    const board = (z0, z1, cz, hw) => wall(z0, z1, 3.02, CANTRAIL, look(C, { panel: (x, y, z) => [z - cz, y - 3.178, hw, -0.103] }), 0, 1);
    board(-(DOOR.z - DOOR.half), 0, -4.62, 2.62);
    board(0, DOOR.z - DOOR.half, 4.62, 2.62);
    for (const e of [1, -1]) {
      const zd = e * DOOR.z;
      wall(zd - DOOR.half, zd + DOOR.half, 3.17, CANTRAIL);
      const [c, d] = e > 0 ? [DOOR.z + DOOR.half, END] : [-END, -(DOOR.z + DOOR.half)];
      wall(c, d, 3.02, CANTRAIL);
    }

    // ---- mouldings: waist, cantrail and the bottom edge
    for (const [y0, y1, recipe, proud] of [[1.972, 2.016, PAINT.crimsonDark, 0.012], [3.31, 3.348, PAINT.black, 0.016], [BOTTOM - 0.012, BOTTOM + 0.04, PAINT.black, 0.012]]) {
      B.add(slab(s * (sideX(y0) - 0.012), s * (sideX(y1) + proud), y0, y1, -END, END, 0.008, 1), recipe);
    }
    for (const y of [1.968, 2.02]) B.add(slab(s * 1.404, s * 1.4155, y - 0.0035, y + 0.0035, -END, END), PAINT.bead);
    // the bead under the eaves picks up the light from the windows after dark
    B.add(slab(s * 1.41, s * 1.4215, 3.301, 3.317, -END, END), look(PAINT.bead, { surf: [0.74, 0.25, -0.42, -1] }));

    // ---- doors, set back into the side
    for (const e of [1, -1]) {
      const zd = e * DOOR.z;
      const z0 = zd - DOOR.half + 0.014, z1 = zd + DOOR.half - 0.014;
      const rec = -0.02;
      B.add(surface((u, v) => { const y = BOTTOM + 0.01 + (2.02 - BOTTOM - 0.01) * v; return [s * (sideX(y) + rec), y, z0 + (z1 - z0) * u]; }, 1, 8, faceOut),
        look(C, { panel: (x, y, z) => [z - zd, y - 1.575, 0.27, -0.3] }));
      B.add(polygon([[z0, 2.02], [z1, 2.02], [z1, 3.155], [z0, 3.155]], [doorLight(zd)], (z, y) => [s * (HALF + rec), y, z], out), C);
      B.add(moulding((o) => doorLight(zd, o), [[0.04, 0], [0.032, 0.016], [0.006, 0.012], [-0.012, -0.004]], (z, y, h) => [s * (HALF + rec + h), y, z], out), PAINT.cream);
      // droplight sash bar with its leather pull slot
      B.add(slab(s * 1.352, s * 1.372, 2.69, 2.712, zd - 0.25, zd + 0.25, 0.006, 1), PAINT.timber);
      // shadow gap all round the leaf
      for (const [a, b] of [[zd - DOOR.half, z0], [z1, zd + DOOR.half]]) wall(a, b, BOTTOM, 3.17, PAINT.matte, -0.026, 8);
      wall(zd - DOOR.half, zd + DOOR.half, 3.155, 3.17, PAINT.matte, -0.024, 1);
      for (const a of [zd - DOOR.half, zd + DOOR.half]) {
        B.add(surface((u, v) => { const y = BOTTOM + (3.17 - BOTTOM) * v; return [s * (sideX(y) - 0.028 * u), y, a]; }, 1, 8, () => [0, 0, zd - a]), PAINT.crimsonDark);
      }
      // brass: lever handle, commode rails, hinges
      const hz = zd - e * 0.27;
      B.add(cyl(0.017, 0.06, 8, 'x').at(s * 1.405, 2.075, hz), PAINT.brass);
      B.add(rodBetween([s * 1.437, 2.075, hz - 0.015], [s * 1.437, 2.075, hz + e * 0.12], 0.0165, 8), PAINT.brass);
      B.add(sphere(0.026, 10, 8).at(s * 1.437, 2.075, hz - e * 0.012), PAINT.brass);
      for (const rz of [zd - DOOR.half - 0.075, zd + DOOR.half + 0.075]) {
        B.add(tube([[s * 1.398, 1.46, rz], [s * 1.455, 1.52, rz], [s * 1.462, 2.1, rz], [s * 1.462, 2.62, rz], [s * 1.4, 2.7, rz]], 0.0185, 8, 40), PAINT.brass);
      }
      for (const y of [1.5, 2.25, 2.98]) B.add(cyl(0.016, 0.09, 8, 'y').at(s * (sideX(y) - 0.004), y, zd + e * (DOOR.half - 0.02)), PAINT.brass);
      // footboards
      for (const [y, reach] of [[0.99, 1.4], [0.62, 1.47]]) {
        B.add(slab(s * 1.16, s * reach, y, y + 0.04, zd - 0.4, zd + 0.4, 0.012, 1), PAINT.black);
        for (const dz of [-0.33, 0.33]) B.add(rodBetween([s * 1.2, 1.12, zd + dz], [s * (reach - 0.07), y + 0.02, zd + dz], 0.016, 5), PAINT.black);
      }
    }

    // ---- lettering, arms and class numerals
    const decal = (zc, yc, w, h, name, recipe = C, off = 0.005) => {
      const [u0, v0, u1, v1] = rect[name];
      const named = name === 'name' ? 2 : 0;
      B.add(surface((u, v) => {
        const y = yc - h / 2 + h * v;
        return [s * (sideX(y) + off), y, zc + s * (w / 2 - w * u)];
      }, 1, 4, faceOut), look(recipe, { uv: (x, y, z, nx, ny, nz, a, b) => [u0 + (u1 - u0) * a + named, v0 + (v1 - v0) * b] }));
    };
    decal(0, 3.178, 3.05, 0.229, 'letterboard');
    decal(0, 1.575, 1.34, 0.169, 'name');
    for (const zc of [-4.2, 4.2]) decal(zc, 1.575, 0.44, 0.44, 'crest');
    for (const e of [1, -1]) decal(e * DOOR.z, 1.575, 0.17, 0.227, 'classOne', C, -0.014);
  }

  // ------------------------------------------------------------ roof
  {
    const zs = [-END, -9.7, -9.52, -9.34, -9.15, -6.6, -3.3, 0, 3.3, 6.6, 9.15, 9.34, 9.52, 9.7, END];
    B.add(surface((u, v) => {
      const i = Math.round(u * (ROOF_PROFILE.length - 1));
      return roofPoint(i, zs[Math.round(v * (zs.length - 1))]);
    }, ROOF_PROFILE.length - 1, zs.length - 1, (x, y) => [x * 0.4, y - 3.0, 0]), PAINT.roof);
    // rain strips, canvas seams and the ventilators
    for (const s of [1, -1]) {
      B.add(rodBetween([s * 1.426, 3.372, -9.3], [s * 1.426, 3.372, 9.3], 0.02, 6), PAINT.strip);
      B.add(tube(zs.map((z) => [s * 1.13, roofY(1.13, z) + 0.008, z]), 0.016, 5, 120), PAINT.roofDark);
    }
    for (let k = -4; k <= 4; k++) {
      const z = k * 2.1 + 1.05;
      if (Math.abs(z) > 9.0) continue;
      B.add(tube(ROOF_PROFILE.slice(1, -1).map((_, i) => roofPoint(i + 1, z, 0.002)), 0.011, 4, 40), PAINT.roof);
    }
    // low torpedo ventilators and flat shell ventilators between them
    const vent = (x, z) => {
      const y = roofY(x, z);
      B.add(cyl(0.05, 0.05, 10, 'y').at(x, y + 0.012, z), PAINT.roofDark);
      B.add(toAxis(lathe([[0, -0.22], [0.034, -0.19], [0.064, -0.11], [0.072, 0], [0.05, 0.13], [0.018, 0.2], [0, 0.215]], 14), 'z').scale(1, 0.72, 1).at(x, y + 0.074, z), PAINT.roof);
      B.add(torus(0.073, 0.008, 4, 18).scale(1, 0.72, 1).at(x, y + 0.074, z), PAINT.roofDark);
      for (const s of [1, -1]) B.add(box(0.2, 0.05, 0.3, 0.022, 2).at(s * 0.72, roofY(0.72, z + 1.05) + 0.008, z + 1.05), PAINT.roof);
    };
    for (let k = -3; k <= 3; k++) vent(k % 2 ? 0.3 : -0.3, k * 2.1 + 0.1);
    for (const z of [-8.55, 8.55]) {
      B.add(box(0.7, 0.07, 0.46, 0.03).at(0, roofY(0.3, z) + 0.025, z), PAINT.roof);
      B.add(cyl(0.1, 0.06, 14, 'y').at(0.62, roofY(0.62, z) + 0.03, z * 0.96), PAINT.roofDark);
    }
  }

  // ------------------------------------------------------------ ends and corridor connections
  for (const e of [1, -1]) {
    const outline = [];
    for (let k = 0; k <= 10; k++) { const y = BOTTOM + ((CANTRAIL - BOTTOM) * k) / 10; outline.push([sideX(y), y]); }
    for (let i = 0; i < ROOF_PROFILE.length; i++) { const p = roofPoint(i, END); if (p[1] > CANTRAIL + 0.005) outline.push([p[0], p[1]]); }
    for (let k = 10; k >= 0; k--) { const y = BOTTOM + ((CANTRAIL - BOTTOM) * k) / 10; outline.push([-sideX(y), y]); }
    B.add(polygon(outline, [], (x, y) => [x, y, e * END], [0, 0, e]), PAINT.crimsonDark);
    const ribs = 8;
    const ribLoop = (i) => {
      const big = i % 2 === 0;
      return roundedRect(0, 2.27, big ? 1.2 : 1.09, big ? 2.14 : 2.03, 0.14, 4).map(([x, y]) => [x, y, e * (END + (i / ribs) * 0.4)]);
    };
    for (let i = 0; i < ribs; i++) B.add(strip(ribLoop(i), ribLoop(i + 1), (x, y) => [x, y - 2.27, 0]), PAINT.matte);
    B.add(polygon(roundedRect(0, 2.27, 1.2, 2.14, 0.14, 4), [roundedRect(0, 2.2, 0.76, 1.86, 0.1, 4)], (x, y) => [x, y, e * (END + 0.4)], [0, 0, e]), PAINT.black);
    B.add(polygon(roundedRect(0, 2.2, 0.76, 1.86, 0.1, 4), [], (x, y) => [x, y, e * (END + 0.3)], [0, 0, e]), PAINT.roofDark);
    // end steps, hand irons and pipes
    for (const x of [-1.05, 1.05]) {
      B.add(rodBetween([x - 0.12, 1.5, e * (END + 0.06)], [x - 0.12, 3.35, e * (END + 0.06)], 0.017, 6), PAINT.black);
      B.add(rodBetween([x + 0.12, 1.5, e * (END + 0.06)], [x + 0.12, 3.35, e * (END + 0.06)], 0.017, 6), PAINT.black);
      for (let k = 0; k < 7; k++) B.add(rodBetween([x - 0.12, 1.65 + k * 0.26, e * (END + 0.06)], [x + 0.12, 1.65 + k * 0.26, e * (END + 0.06)], 0.012, 4), PAINT.black);
    }
    B.add(slab(-1.32, 1.32, 0.96, 1.2, e * (END - 0.14), e * (END + 0.02), 0.012, 1), PAINT.black);
    for (const x of [-0.88, 0.88]) buffer(B, x, 1.07, e * (END + 0.02), e * 10.245);
    B.add(slab(-0.05, 0.05, 1.0, 1.14, e * END, e * 10.2, 0.02), PAINT.gear);
    for (const x of [-0.34, 0.34]) B.add(tube([[x, 0.98, e * 9.9], [x * 1.05, 0.72, e * 10.08], [x * 0.7, 0.7, e * 10.22]], 0.032, 7), PAINT.matte);
  }

  // ------------------------------------------------------------ underframe: solebars, trusses, tanks
  B.add(slab(-1.3, 1.3, 1.17, 1.22, -END + 0.02, END - 0.02), PAINT.matte);
  for (const s of [1, -1]) {
    B.add(slab(s * 1.18, s * 1.29, 1.025, 1.19, -9.76, 9.76, 0.012, 1), PAINT.black);
    B.add(slab(s * 1.16, s * 1.31, 1.02, 1.045, -9.76, 9.76), PAINT.gear);
    for (let k = -18; k <= 18; k++) B.add(sphere(0.014, 5, 4).at(s * 1.296, 1.11, k * 0.52), PAINT.gear);
    // truss rods on their queen posts
    const rod = [[s * 1.06, 1.08, -4.9], [s * 1.06, 0.6, -2.0], [s * 1.06, 0.6, 2.0], [s * 1.06, 1.08, 4.9]];
    for (let i = 0; i < 3; i++) B.add(rodBetween(rod[i], rod[i + 1], 0.024, 6), PAINT.gear);
    for (const z of [-2.0, 2.0]) B.add(rodBetween([s * 1.06, 1.04, z], [s * 1.06, 0.58, z], 0.035, 8), PAINT.gear);
  }
  for (const s of [1, -1]) {
    B.add(slab(s * 0.52, s * 1.14, 0.62, 0.99, 0.35, 1.7, 0.05), PAINT.black);
    for (const z of [0.55, 1.02, 1.5]) B.add(slab(s * 1.13, s * 1.15, 0.67, 0.94, z - 0.15, z + 0.15, 0.008, 1), PAINT.gear);
    B.add(cyl(0.2, 1.5, 18, 'z').at(s * 0.72, 0.8, -1.35), PAINT.black);
    for (const z of [-1.9, -1.35, -0.8]) B.add(torus(0.204, 0.015, 5, 24).at(s * 0.72, 0.8, z), PAINT.gear);
    B.add(slab(s * 0.6, s * 0.84, 0.96, 1.18, -1.75, -0.95), PAINT.gear);
  }
  B.add(cyl(0.17, 0.5, 16, 'x').at(0, 0.82, -3.2), PAINT.black);
  B.add(slab(-0.45, 0.45, 0.7, 1.0, 2.55, 3.35, 0.06), PAINT.black);
  B.add(rodBetween([0.35, 0.93, -4.6], [0.35, 0.93, 4.6], 0.03, 6), PAINT.gear);
  B.add(rodBetween([-0.35, 0.99, -9.6], [-0.35, 0.99, 9.6], 0.038, 6), PAINT.matte);

  // ------------------------------------------------------------ glass
  const glassLayout = { gl: [4, [0, 0, 0, 0]] };
  const saloonGlass = new Bucket(glassLayout);
  const endGlass = new Bucket(glassLayout);
  let id = 0;
  for (const s of [1, -1]) {
    const pane = (bucket, z0, z1, y0, y1, x, info) => {
      bucket.add(surface((u, v) => [s * x, y0 + (y1 - y0) * v, z0 + (z1 - z0) * u], 1, 1, () => [s, 0, 0]), { gl: info });
    };
    for (const zk of COACH.windowCentres) pane(saloonGlass, zk - 0.768, zk + 0.768, SILL - 0.016, HEAD + 0.016, 1.357, [zk, 0, ++id, 0]);
    for (const e of [1, -1]) {
      pane(endGlass, e * OVAL.z - 0.24, e * OVAL.z + 0.24, OVAL.y - 0.34, OVAL.y + 0.34, 1.356, [e * OVAL.z, 2, ++id, 0]);
      pane(endGlass, e * DOOR.z - 0.29, e * DOOR.z + 0.29, 2.18, 2.96, 1.362, [e * DOOR.z, 1, ++id, 0]);
    }
  }

  // ------------------------------------------------------------ bogie, built about its pivot at rail level
  const bogie = (() => {
    const b = paintBucket();
    for (const s of [1, -1]) {
      const put = (part, recipe) => b.add(s > 0 ? part : part.mirrorX(), recipe);
      put(extrudeSide([[-1.72, 0.64], [-1.56, 0.56], [-0.95, 0.56], [-0.72, 0.5], [0.72, 0.5], [0.95, 0.56], [1.56, 0.56], [1.72, 0.64], [1.72, 0.82], [-1.72, 0.82]], 0.965, 1.02,
        { holes: [roundedRect(0, 0.68, 1.1, 0.12, 0.055, 4)], bevel: 0.008 }), PAINT.black);
      put(slab(0.95, 1.05, 0.8, 0.835, -1.74, 1.74, 0.01, 1), PAINT.gear);
      for (const za of [-1.2, 1.2]) {
        put(slab(0.93, 1.11, 0.37, 0.63, za - 0.14, za + 0.14, 0.04), PAINT.gear);
        put(cyl(0.083, 0.06, 18, 'x').at(1.12, 0.5, za), PAINT.black);
        put(cyl(0.03, 0.03, 8, 'x').at(1.155, 0.5, za), PAINT.iron);
        for (const dz of [-0.25, 0.25]) {
          for (let k = 0; k < 4; k++) put(torus(0.062, 0.017, 4, 10).rx(Math.PI / 2).at(1.065, 0.55 + k * 0.055, za + dz), PAINT.spring);
          put(slab(1.0, 1.13, 0.5, 0.535, za + dz - 0.08, za + dz + 0.08), PAINT.black);
        }
        // brake blocks
        for (const e of [-1, 1]) {
          put(slab(0.7, 0.82, 0.3, 0.68, za + e * 0.53, za + e * 0.61, 0.02), PAINT.gear);
          put(rodBetween([0.76, 0.66, za + e * 0.57], [0.8, 0.8, za + e * 0.5], 0.02, 5), PAINT.gear);
        }
      }
      // laminated bolster spring under the middle of the side frame
      for (let k = 0; k < 6; k++) {
        const half = 0.56 - k * 0.065;
        put(surface((u, v) => {
          const z = -half + 2 * half * u;
          return [1.04 + 0.08 * v, 0.46 - k * 0.026 + 0.09 * (z / 0.56) ** 2, z];
        }, 12, 1, () => [0, 1, 0]), PAINT.spring);
        put(surface((u, v) => {
          const z = -half + 2 * half * u;
          return [1.12, 0.46 - k * 0.026 + 0.09 * (z / 0.56) ** 2 - 0.021 * v, z];
        }, 12, 1, () => [1, 0, 0]), PAINT.spring);
      }
      put(slab(1.03, 1.14, 0.27, 0.5, -0.07, 0.07, 0.015), PAINT.black);
      put(slab(1.06, 1.22, 0.25, 0.29, -0.62, 0.62, 0.012, 1), PAINT.black);
    }
    b.add(slab(-0.97, 0.97, 0.62, 0.84, -0.24, 0.24, 0.04), PAINT.gear);
    for (const z of [-1.68, 1.68, -0.62, 0.62]) b.add(slab(-0.97, 0.97, 0.66, 0.78, z - 0.04, z + 0.04), PAINT.gear);
    b.add(cyl(0.3, 0.26, 20, 'y').at(0, 0.92, 0), PAINT.black);
    return b.build();
  })();
  const wheelset = (() => {
    const b = paintBucket();
    for (const side of [1, -1]) discWheel(b, { R: COACH_WHEEL_RADIUS, side, seg: 36 });
    axle(b);
    return b.build();
  })();

  // ------------------------------------------------------------ tail lamp for the last coach (rear is -z)
  const tail = (() => {
    const b = paintBucket();
    const x = -0.92, y = 1.62, z = -END - 0.1;
    b.add(box(0.19, 0.24, 0.14, 0.04).at(x, y, z), PAINT.black);
    b.add(cyl(0.05, 0.08, 10, 'y').at(x, y + 0.16, z), PAINT.black);
    b.add(cyl(0.07, 0.02, 12, 'y').at(x, y + 0.21, z), PAINT.black);
    b.add(torus(0.075, 0.013, 6, 20).at(x, y, z - 0.076), PAINT.red);
    b.add(rodBetween([x, y - 0.1, z + 0.06], [x, y - 0.1, -END], 0.022, 6), PAINT.black);
    const l = lampBucket();
    l.add(toAxis(lathe([[0.072, 0], [0.056, 0.026], [0.03, 0.04], [0, 0.044]], 20), 'z').ry(Math.PI).at(x, y, z - 0.07), { color: [9, 0.28, 0.09] });
    return { body: b.build(), lens: l.build(), position: [x, y, z - 0.13] };
  })();

  return { body: B.build(), saloonGlass: saloonGlass.build(), endGlass: endGlass.build(), bogie, wheelset, tail };
}

/**
 * Low-poly stand-in that casts a coach's shadow. It sits just inside the visible surfaces. With
 * `openings` true the side walls have the rounded window holes and glazing bars. 'seated' leaves the
 * saloon's sides out altogether: it is used while the camera sits inside, where the window-shaped light
 * is computed in the saloon's own materials and the shadow map must only add trees, poles and furniture.
 */
export function buildCoachShadow(openings) {
  const b = new Bucket({});
  for (const s of [1, -1]) {
    const x = s * 1.368;
    const at = (z, y) => [x, y, z];
    const quad = (z0, z1, y0, y1) => b.add(polygon([[z0, y0], [z1, y0], [z1, y1], [z0, y1]], [], at, [s, 0, 0]));
    if (openings === 'seated') {
      quad(-9.8, 9.8, 1.2, 1.26);
      quad(-9.8, 9.8, 3.3, 3.36);
    } else if (openings) {
      quad(-9.8, 9.8, 1.2, 2.02);
      quad(-9.8, 9.8, 3.02, 3.36);
      quad(-9.8, -7.1, 2.02, 3.02);
      quad(7.1, 9.8, 2.02, 3.02);
      for (let k = 0; k < 6; k++) quad(COACH.windowCentres[k] + 0.8, COACH.windowCentres[k] + 1.3, 2.02, 3.02);
      for (const zk of COACH.windowCentres) {
        b.add(polygon([[zk - 0.8, 2.02], [zk + 0.8, 2.02], [zk + 0.8, 3.02], [zk - 0.8, 3.02]], [windowOutline(zk, 0, 4)], at, [s, 0, 0]));
        b.add(slab(s * 1.352, s * 1.384, 2.73, 2.768, zk - 0.752, zk + 0.752));
        b.add(slab(s * 1.354, s * 1.382, 2.76, HEAD, zk - 0.02, zk + 0.02));
        b.add(slab(s * 1.354, s * 1.382, SILL - 0.008, 2.735, zk - 0.018, zk + 0.018));
      }
    } else {
      quad(-9.8, 9.8, 1.2, 3.36);
    }
    for (const e of [1, -1]) b.add(slab(s * 1.16, s * 1.38, 0.96, 1.0, e * DOOR.z - 0.38, e * DOOR.z + 0.38));
    b.add(slab(s * 1.18, s * 1.28, 1.04, 1.18, -9.7, 9.7));
    b.add(slab(s * 0.55, s * 1.12, 0.64, 0.97, 0.38, 1.68));
    b.add(rodBetween([s * 0.72, 0.8, -2.1], [s * 0.72, 0.8, -0.6], 0.19, 8));
    b.add(rodBetween([s * 1.06, 0.6, -2.0], [s * 1.06, 0.6, 2.0], 0.022, 4));
    for (const zb of [-6.6, 6.6]) {
      b.add(slab(s * 0.97, s * 1.02, 0.52, 0.8, zb - 1.68, zb + 1.68));
      b.add(slab(s * 1.0, s * 1.1, 0.27, 0.45, zb - 0.5, zb + 0.5));
      for (const za of [-1.2, 1.2]) b.add(cyl(COACH_WHEEL_RADIUS - 0.02, 0.09, 14, 'x').at(s * 0.775, COACH_WHEEL_RADIUS, zb + za));
    }
  }
  // roof, floor, ends and corridor connections
  const roof = [[1.37, 3.35], [1.34, 3.5], [1.0, 3.75], [0.4, 3.87], [-0.4, 3.87], [-1.0, 3.75], [-1.34, 3.5], [-1.37, 3.35]];
  b.add(surface((u, v) => {
    const [x, y] = roof[Math.round(u * (roof.length - 1))];
    return [x, y, -9.78 + 19.56 * v];
  }, roof.length - 1, 1, (x) => [x * 0.4, 1, 0]));
  b.add(slab(-1.3, 1.3, 1.17, 1.2, -9.8, 9.8));
  for (const e of [1, -1]) {
    b.add(polygon([[-1.34, 1.2], [1.34, 1.2], [1.34, 3.4], [0.8, 3.7], [-0.8, 3.7], [-1.34, 3.4]], [], (x, y) => [x, y, e * 9.78], [0, 0, e]));
    b.add(slab(-0.54, 0.54, 1.3, 3.26, e * 9.8, e * 10.22));
    for (const x of [-0.88, 0.88]) b.add(rodBetween([x, 1.07, e * 9.8], [x, 1.07, e * 10.22], 0.1, 6));
  }
  return b.build();
}
