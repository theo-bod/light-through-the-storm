// The 4-6-0 express engine: Brunswick green, copper-capped chimney, brass bonnet and dome, outside
// cylinders with a true slider-crank drive, the two sides quartered at 90 degrees.
// Local frame: origin on the rail head at mid length, +z forward, +x the engine's left (sun side).
import * as THREE from 'three/webgpu';
import {
  slab, box, cyl, lathe, toAxis, tube, torus, sphere, rodBetween, surface, polygon, strip, roundedRect, ellipsePts,
  extrudeSide, extrude, moulding,
} from './geo.js';
import { PAINT, look, lined, ZY, XY, paintBucket, lampBucket } from './livery.js';
import { spokedWheel, axle } from './wheels.js';
import { LOCO_ANCHORS, DRIVER_RADIUS, BOGIE_WHEEL_RADIUS } from './consist.js';

export const CRANK = 0.34;
export const MAIN_ROD = 4.0;
export const DRIVERS = [1.25, -0.95, -3.15];
const MAIN_AXLE = DRIVERS[1];
const BOGIE = [4.92, 2.88];
const AY = DRIVER_RADIUS;                 // driving axle height, also the cylinder centre line
const CYL_X = 1.12;
const BOILER_Y = 2.62;
const COUPLING_X = 0.935;
const CONNECTING_X = 1.025;
export const LEFT_PHASE = 0;
export const RIGHT_PHASE = Math.PI / 2;   // the right-hand crank leads by a quarter turn

const along = (profile, seg = 48, crease = 0.6) => toAxis(lathe(profile, seg, { crease }), 'z');
const up = (profile, seg = 28, crease = 0.6) => lathe(profile, seg, { crease });

/** Warm spill from the front lamps after dark. */
function lampLit(recipe, k = 0.55) {
  const [rough, metal, , clear] = recipe.surf;
  return {
    ...recipe,
    surf: (x, y, z) => {
      let sum = 0;
      for (const [lx, ly, lz, s] of [[0, 1.95, 6.9, 0.55], [1.02, 1.47, 6.52, 0.45], [-1.02, 1.47, 6.52, 0.45]]) {
        const d2 = (x - lx) ** 2 + (y - ly) ** 2 + (z - lz) ** 2;
        sum += s / (0.12 + d2 * 3.2);
      }
      return [rough, metal, -Math.min(3.2, k * sum * 1.9), clear];
    },
  };
}

/** Cross-section of the boiler or Belpaire firebox as a polyline from lower right over to lower left. */
function resample(pts, n) {
  const len = [0];
  for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = len[len.length - 1];
  const out = [];
  let j = 1;
  for (let k = 0; k <= n; k++) {
    const s = (total * k) / n;
    while (j < pts.length - 1 && len[j] < s) j++;
    const t = (s - len[j - 1]) / (len[j] - len[j - 1] || 1);
    out.push([pts[j - 1][0] + (pts[j][0] - pts[j - 1][0]) * t, pts[j - 1][1] + (pts[j][1] - pts[j - 1][1]) * t]);
  }
  return out;
}

const boilerRadius = (z) => 0.765 + 0.06 * Math.min(1, Math.max(0, (3.75 - z) / 4.8));
const roundSection = (r) => {
  const pts = [];
  for (let k = 0; k <= 80; k++) {
    const a = -1.07 + ((Math.PI + 2.14) * k) / 80;
    pts.push([Math.cos(a) * r, BOILER_Y + Math.sin(a) * r]);
  }
  return resample(pts, 56);
};
const BELPAIRE_HALF = [
  [0.78, 1.7], [0.845, 2.15], [0.875, 2.7], [0.872, 3.02], [0.855, 3.2], [0.81, 3.33], [0.73, 3.42], [0.6, 3.475],
  [0.36, 3.51], [0, 3.525],
];
export const belpaireSection = (() => {
  const full = BELPAIRE_HALF.concat(BELPAIRE_HALF.slice(0, -1).reverse().map(([x, y]) => [-x, y]));
  return resample(full, 56);
})();

/** The cab side above the doorway sill, as [z, y] from the front corner back to the open end. */
export const CAB_CUT = [[-4.34, 3.46], [-5.08, 3.46], [-5.115, 3.2], [-5.17, 2.84], [-5.3, 2.6], [-5.52, 2.49], [-5.86, 2.455], [-6.45, 2.455]];
/** Height of the top edge of the spectacle plate at x. */
export const cabRoofY = (x) => 3.46 + 0.285 * (1 - (x / 1.33) ** 2);

export function buildLoco(textures) {
  const B = paintBucket();
  const Lm = lampBucket();
  const rect = textures.decals.rects;

  /** A flat lettered plate. corners: bottom-left, bottom-right, top-right, top-left as seen. */
  const plate = (corners, name, recipe = PAINT.black) => {
    const [bl, br, tr, tl] = corners;
    const [u0, v0, u1, v1] = rect[name];
    const u = [br[0] - bl[0], br[1] - bl[1], br[2] - bl[2]], w = [tl[0] - bl[0], tl[1] - bl[1], tl[2] - bl[2]];
    const n = new THREE.Vector3(...u).cross(new THREE.Vector3(...w)).normalize();
    const part = surface((a, b) => [bl[0] + u[0] * a + w[0] * b, bl[1] + u[1] * a + w[1] * b, bl[2] + u[2] * a + w[2] * b], 1, 1, () => [n.x, n.y, n.z]);
    B.add(part, look(recipe, { uv: (x, y, z, nx, ny, nz, a, b) => [u0 + (u1 - u0) * a, v0 + (v1 - v0) * b] }));
  };
  /** A plate on either flank, reading the right way round. */
  const flankPlate = (side, x, zc, yc, w, h, name, recipe) => {
    const z0 = zc + side * (w / 2), z1 = zc - side * (w / 2);
    plate([[side * x, yc - h / 2, z0], [side * x, yc - h / 2, z1], [side * x, yc + h / 2, z1], [side * x, yc + h / 2, z0]], name, recipe);
  };

  // ------------------------------------------------------------ frames and what shows between the wheels
  {
    const outline = [[-6.4, 0.96], [-4.5, 0.96], [-4.3, 0.7], [-3.5, 0.7], [-3.45, 1.12], [-2.85, 1.12], [-2.8, 0.7],
      [-1.3, 0.7], [-1.25, 1.12], [-0.65, 1.12], [-0.6, 0.7], [0.9, 0.7], [0.95, 1.12], [1.55, 1.12], [1.6, 0.7],
      [2.5, 0.7], [2.62, 0.9], [5.5, 0.9], [6.36, 1.0], [6.36, 1.56], [-4.3, 1.56], [-4.36, 1.49], [-6.4, 1.49]];
    const holes = [ellipsePts(0.12, 1.12, 0.3, 0.17, 18), ellipsePts(-2.05, 1.12, 0.3, 0.17, 18), ellipsePts(-5.1, 1.26, 0.28, 0.14, 18)];
    B.pair(extrudeSide(outline, 0.575, 0.625, { holes }), PAINT.black);
    B.add(slab(-0.5, 0.5, 1.2, 1.72, -4.3, 5.4), PAINT.matte);
    for (const z of [5.5, 2.3, 0.15, -2.05, -4.3, -6.2]) B.add(slab(-0.58, 0.58, 0.82, 1.2, z - 0.05, z + 0.05), PAINT.gear);
    // brake gear: blocks bearing on the trailing side of each driver, hangers and the pull rod
    for (const zd of DRIVERS) {
      const r = DRIVER_RADIUS + 0.055;
      for (const sgn of [1, -1]) {
        const pts = [];
        for (let k = 0; k <= 8; k++) { const a = -0.62 + (k / 8) * 0.62; pts.push([zd - Math.cos(a) * r, AY + Math.sin(a) * r]); }
        for (let k = 8; k >= 0; k--) { const a = -0.62 + (k / 8) * 0.62; pts.push([zd - Math.cos(a) * (r + 0.085), AY + Math.sin(a) * (r + 0.085)]); }
        const shoe = extrudeSide(pts, 0.72, 0.82, { bevel: 0.012 });
        B.add(sgn > 0 ? shoe : shoe.mirrorX(), PAINT.gear);
        B.add(rodBetween([sgn * 0.69, 1.56, zd - 1.02], [sgn * 0.7, 0.42, zd - 0.86], 0.025, 6), PAINT.gear);
        B.add(rodBetween([sgn * 0.62, 0.42, zd - 0.86], [sgn * 0.62, 0.36, zd + 1.3], 0.018, 5), PAINT.iron);
      }
      B.add(rodBetween([-0.72, 0.42, zd - 0.86], [0.72, 0.42, zd - 0.86], 0.03, 6), PAINT.gear);
    }
    // sand pipes ahead of the leading driver
    for (const sgn of [1, -1]) {
      B.add(tube([[sgn * 0.66, 1.56, 2.52], [sgn * 0.74, 1.1, 2.34], [sgn * 0.76, 0.45, 2.12], [sgn * 0.76, 0.1, 2.03]], 0.028, 6), PAINT.iron);
      B.add(slab(sgn * 0.62, sgn * 0.98, 1.34, 1.56, 2.34, 2.6, 0.04), PAINT.black);
    }
  }

  // ------------------------------------------------------------ running plate, valances, steps
  {
    B.add(slab(-1.36, 1.36, 1.578, 1.628, -4.36, 5.56, 0.008, 1), PAINT.plate);
    const valance = lined(PAINT.black, ZY, 0.6, 1.525, 4.9, 0.042);
    B.pair(slab(1.338, 1.362, 1.458, 1.592, -4.36, 5.56), valance, lined(PAINT.black, ZY, 0.6, 1.525, 4.9, 0.042));
    // the plate sweeps down to the buffer beam
    const drop = [[5.54, 1.628], [5.74, 1.605], [5.9, 1.51], [6.0, 1.38], [6.14, 1.325], [6.37, 1.322]];
    const lower = drop.slice().reverse().map(([z, y]) => [z, y - 0.052]);
    B.add(extrudeSide(drop.concat(lower), -1.36, 1.36, { bevel: 0.006 }), lampLit(PAINT.black, 0.3));
    B.pair(extrudeSide(drop.concat(drop.slice().reverse().map(([z, y]) => [z, y - 0.13])), 1.338, 1.364), PAINT.black);
    // crew steps below the cab
    for (const [y, w] of [[0.46, 0.5], [0.93, 0.44]]) {
      B.pair(slab(1.1, 1.38, y, y + 0.04, -5.98 - w / 2, -5.98 + w / 2, 0.012, 1), PAINT.plate);   // trodden chequer plate
      B.pair(slab(1.36, 1.385, y - 0.035, y + 0.05, -5.98 - w / 2, -5.98 + w / 2), PAINT.red);
    }
    for (const z of [-5.74, -6.22]) B.pair(rodBetween([1.2, 1.5, z], [1.26, 0.46, z], 0.024, 6), PAINT.black);
  }

  // ------------------------------------------------------------ splashers over the drivers, nameplates
  {
    const R = DRIVER_RADIUS + 0.095;
    const a0 = Math.asin((1.625 - AY) / R);
    DRIVERS.forEach((zd, k) => {
      const arc = [];
      for (let i = 0; i <= 26; i++) { const a = a0 + ((Math.PI - 2 * a0) * i) / 26; arc.push([zd + Math.cos(a) * R, AY + Math.sin(a) * R]); }
      for (const s of [1, -1]) {
        const face = extrudeSide(arc, 0.896, 0.936, { bevel: 0.008 });
        B.add(s > 0 ? face : face.mirrorX(), PAINT.green);
        B.add(surface((u, v) => {
          const a = a0 + (Math.PI - 2 * a0) * u;
          return [s * (0.62 + 0.3 * v), AY + Math.sin(a) * R, zd + Math.cos(a) * R];
        }, 26, 1, (x, y, z) => [0, y - AY, z - zd]), PAINT.black);
        const bead = arc.map(([z, y]) => [s * 0.942, y, z]);
        B.add(tube(bead, 0.019, 7, 60), PAINT.agedBrass);
        B.add(rodBetween([s * 0.942, 1.633, zd - Math.cos(a0) * R], [s * 0.942, 1.633, zd + Math.cos(a0) * R], 0.013, 6), PAINT.agedBrass);
        if (k === 1) {
          B.add(slab(s * 0.93, s * 0.953, 1.722, 1.902, zd - 0.665, zd + 0.665, 0.006, 1), PAINT.agedBrass);
          flankPlate(s, 0.9545, zd, 1.812, 1.3, 0.163, 'nameplate', PAINT.black);
        }
      }
    });
  }

  // ------------------------------------------------------------ cylinders, steam chests, slide bars
  for (const s of [1, -1]) {
    const put = (part, recipe) => B.add(s > 0 ? part : part.mirrorX(), recipe);
    put(along([[0, 4.1], [0.255, 4.1], [0.255, 4.14], [0.298, 4.15], [0.298, 4.19], [0.282, 4.2], [0.282, 5.16], [0.298, 5.17], [0.298, 5.215], [0.255, 5.23], [0, 5.23]], 30, 0.4).at(CYL_X, AY, 0),
      PAINT.black);
    put(along([[0.286, 4.24], [0.292, 4.245], [0.292, 5.115], [0.286, 5.12]], 30).at(CYL_X, AY, 0),
      look(PAINT.green, { panel: (x, y, z) => [z - 4.68, 0, 0.39, 8] }));
    // front cover: flat, oily black, a raised joint ring inside its bolt circle (no convex mirror)
    put(along([[0.186, 5.23], [0.182, 5.243], [0.15, 5.246], [0.144, 5.238], [0.062, 5.238], [0.056, 5.252], [0, 5.254]], 28, 0.35).at(CYL_X, AY, 0), PAINT.dull);
    put(torus(0.246, 0.006, 5, 40).at(CYL_X, AY, 5.231), PAINT.gear);
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2 + 0.26;
      put(cyl(0.017, 0.028, 6, 'z').at(CYL_X + Math.cos(a) * 0.215, AY + Math.sin(a) * 0.215, 5.237), PAINT.buffer);
    }
    // piston gland
    put(cyl(0.085, 0.08, 14, 'z').at(CYL_X, AY, 4.075), PAINT.steel);
    // steam chest and valve covers
    put(slab(0.74, 1.35, 1.2, 1.56, 4.18, 5.2, 0.07), PAINT.black);
    put(cyl(0.125, 0.09, 18, 'z').at(1.06, 1.36, 5.23), PAINT.dull);
    put(cyl(0.05, 0.07, 10, 'z').at(1.06, 1.36, 5.3), PAINT.gear);
    // drain cocks: the anchors are where the steam blows from
    for (const [z0, z1] of [[5.13, LOCO_ANCHORS.cylinderCocks[0][2]], [4.34, 4.24]]) {
      put(rodBetween([CYL_X, AY - 0.28, z0], [CYL_X, 0.55, z1], 0.021, 7), PAINT.copper);
      put(sphere(0.036, 8, 6).at(CYL_X, 0.648, (z0 + z1) / 2), PAINT.brass);
      put(torus(0.022, 0.008, 5, 10).at(CYL_X, 0.55, z1), PAINT.brass);
    }
    put(rodBetween([CYL_X - 0.02, 0.65, 5.18], [0.72, 0.84, 2.6], 0.011, 4), PAINT.iron);
    // slide bars and the motion bracket that carries their far end
    for (const dy of [-0.158, 0.158]) {
      put(slab(CYL_X - 0.03, CYL_X + 0.07, AY + dy - 0.022, AY + dy + 0.022, 2.52, 4.12, 0.008, 1), PAINT.steel);
    }
    put(slab(0.6, 1.2, AY + 0.17, AY + 0.31, 2.44, 2.55, 0.02), PAINT.black);
    put(slab(0.6, 0.72, AY - 0.3, AY + 0.31, 2.45, 2.54, 0.02), PAINT.black);
    // mechanical lubricator on the running plate and its oil pipes
    put(slab(1.0, 1.24, 1.628, 1.8, 4.32, 4.62, 0.025), PAINT.black);
    put(cyl(0.03, 0.05, 8, 'y').at(1.12, 1.82, 4.47), PAINT.brass);
    put(tube([[1.12, 1.72, 4.62], [1.1, 1.66, 4.85], [0.98, 1.6, 4.95]], 0.012, 5), PAINT.copper);
    // steam pipe dropping from the smokebox into the steam chest
    put(tube([[0.7, 2.2, 4.72], [0.9, 1.95, 4.72], [0.98, 1.7, 4.72], [0.98, 1.54, 4.72]], 0.115, 12), PAINT.black);
    put(torus(0.118, 0.014, 6, 18).rx(Math.PI / 2).at(0.98, 1.64, 4.72), PAINT.black);
  }

  // ------------------------------------------------------------ bogie frame
  for (const s of [1, -1]) {
    const put = (part, recipe) => B.add(s > 0 ? part : part.mirrorX(), recipe);
    put(extrudeSide([[2.5, 0.55], [2.7, 0.4], [3.35, 0.44], [3.55, 0.62], [4.25, 0.62], [4.45, 0.44], [5.1, 0.4], [5.3, 0.55], [5.25, 0.72], [2.55, 0.72]], 0.575, 0.625, { bevel: 0.01 }), PAINT.black);
    for (let k = 0; k < 5; k++) put(slab(0.63, 0.665, 0.4 - k * 0.026, 0.42 - k * 0.026, 3.52 + k * 0.05, 4.28 - k * 0.05, 0.006, 1), PAINT.gear);
    put(slab(0.62, 0.67, 0.28, 0.56, 3.84, 3.96, 0.015), PAINT.gear);
  }
  B.add(slab(-0.62, 0.62, 0.52, 0.8, 3.7, 4.1, 0.04), PAINT.black);

  // ------------------------------------------------------------ smokebox, door, dart, number plate
  B.add(along([[0.8, 3.68], [0.832, 3.7], [0.832, 5.76], [0.815, 5.79], [0.72, 5.8]], 56).at(0, BOILER_Y, 0), PAINT.satin);
  for (const z of [3.74, 5.72]) B.add(torus(0.834, 0.017, 6, 64).at(0, BOILER_Y, z), PAINT.black);
  for (let k = 0; k < 36; k++) {
    const a = (k / 36) * Math.PI * 2;
    B.add(sphere(0.011, 5, 4).at(Math.cos(a) * 0.834, BOILER_Y + Math.sin(a) * 0.834, 5.66), PAINT.satin);
  }
  {
    const door = [[0.73, 5.79], [0.715, 5.825], [0.68, 5.84], [0.665, 5.875], [0.55, 5.925], [0.38, 5.962], [0.2, 5.982], [0, 5.99]];
    B.add(along(door, 56, 0.5).at(0, BOILER_Y, 0), lampLit(PAINT.black, 0.25));
    B.add(torus(0.71, 0.016, 6, 56).at(0, BOILER_Y, 5.828), lampLit(PAINT.black, 0.35));
    const faceZ = (x, y) => {
      const r = Math.hypot(x, y);
      for (let i = 3; i < door.length - 1; i++) {
        const [r0, z0] = door[i], [r1, z1] = door[i + 1];
        if (r <= r0 && r >= r1) return z0 + ((r0 - r) / (r0 - r1)) * (z1 - z0);
      }
      return 5.87;
    };
    for (const dy of [0.3, -0.3]) {
      const pts = [];
      for (let i = 0; i <= 12; i++) { const x = -0.64 + (0.98 * i) / 12; pts.push([x, BOILER_Y + dy, faceZ(x, dy) + 0.016]); }
      B.add(tube(pts, 0.021, 6, 24), PAINT.satin);
      B.add(cyl(0.045, 0.2, 10, 'y').at(-0.66, BOILER_Y + dy, 5.86), PAINT.black);
    }
    B.add(cyl(0.08, 0.05, 20, 'z').at(0, BOILER_Y, 6.005), PAINT.black);
    B.add(torus(0.062, 0.011, 6, 20).at(0, BOILER_Y, 6.03), PAINT.steel);
    for (const [a, z] of [[-0.12, 6.05], [-1.08, 6.075]]) {
      const tip = [Math.cos(a) * 0.25, BOILER_Y + Math.sin(a) * 0.25, z + 0.006];
      B.add(rodBetween([0, BOILER_Y, z], tip, 0.021, 8, 0.015), PAINT.steel);
      B.add(sphere(0.03, 10, 8).at(...tip), PAINT.steel);
      B.add(cyl(0.032, 0.03, 10, 'z').at(0, BOILER_Y, z), PAINT.steel);
    }
    B.add(sphere(0.026, 10, 8).at(0, BOILER_Y, 6.095), PAINT.brass);
    B.add(slab(-0.25, 0.25, 2.99, 3.15, 5.9, 5.955, 0.008, 1), PAINT.agedBrass);
    plate([[-0.235, 2.997, 5.958], [0.235, 2.997, 5.958], [0.235, 3.143, 5.958], [-0.235, 3.143, 5.958]], 'smokePlate');
    // saddle between the frames
    B.add(extrude([[-0.66, 1.62], [0.66, 1.62], [0.58, 1.8], [0.62, 2.1], [-0.62, 2.1], [-0.58, 1.8]], 1.15, { bevel: 0.03 }).at(0, 0, 4.75), lampLit(PAINT.black, 0.3));
    // lamp irons over the door
    for (const x of [-0.5, 0.5]) B.add(slab(x - 0.02, x + 0.02, 3.2, 3.34, 5.84, 5.87), PAINT.black);
  }

  // ------------------------------------------------------------ chimney: black barrel, copper cap
  {
    const [, top, z] = LOCO_ANCHORS.chimney;
    B.add(up([[0.42, 3.39], [0.35, 3.44], [0.285, 3.49], [0.245, 3.56], [0.222, 3.66], [0.208, 3.93]]).at(0, 0, z), PAINT.black);
    // weathered copper: brown, with soot laid thickest round the lip and blown back over the rear half
    const sooted = {
      ...PAINT.capCopper,
      color: (x, y, zz) => {
        const lip = Math.max(0, Math.min(1, (y - 4.03) / 0.08));
        const lee = Math.max(0, Math.min(1, (z - zz) / 0.28 + 0.25));
        const blot = 0.5 + 0.5 * Math.sin(x * 31 + y * 57) * Math.sin(zz * 27 - y * 23);
        const k = Math.min(0.9, 0.2 + 0.16 * blot + lip * (0.42 + 0.3 * blot) + lee * 0.3);
        return PAINT.capCopper.color.map((v, i) => v * (1 - k) + [0.009, 0.008, 0.0075][i] * k);
      },
    };
    B.add(up([[0.208, 3.93], [0.228, 3.945], [0.226, 3.975], [0.216, 3.995], [0.226, 4.03], [0.256, 4.062], [0.29, 4.076], [0.296, 4.096], [0.28, top - 0.008], [0.24, top], [0.205, top - 0.006]], 32).at(0, 0, z), sooted);
    B.add(up([[0.205, top - 0.006], [0.186, 4.03], [0.0, 4.03]], 24).at(0, 0, z), PAINT.matte);
  }

  // ------------------------------------------------------------ taper boiler and Belpaire firebox
  {
    const soot = (recipe) => ({
      ...recipe,
      color: (x, y, z) => {
        const k = 1 - 0.55 * Math.max(0, Math.min(1, (y - 3.0) / 0.4)) * Math.max(0, 1 - Math.abs(z - 3.6) / 2.6);
        return [recipe.color[0] * k + (1 - k) * 0.006, recipe.color[1] * k + (1 - k) * 0.006, recipe.color[2] * k + (1 - k) * 0.006];
      },
    });
    B.add(along(Array.from({ length: 13 }, (_, i) => { const z = -1.72 + (i / 12) * 5.44; return [boilerRadius(z), z]; }), 64, 0.4).at(0, BOILER_Y, 0), soot(PAINT.green));
    for (const zb of [3.66, 2.38, 0.58, -0.28, -1.62]) {
      const r = boilerRadius(zb) + 0.011;
      B.add(along([[r - 0.012, zb - 0.058], [r, zb - 0.048], [r + 0.001, zb + 0.048], [r - 0.012, zb + 0.058]], 64).at(0, BOILER_Y, 0),
        look(PAINT.green, { panel: (x, y, z) => [z - zb, 0, 0.026, 9] }));
    }
    // firebox: round at the boiler joint, square shouldered further back
    const joint = roundSection(boilerRadius(-1.72));
    const zs = [-4.36, -2.45, -2.3, -2.15, -2.0, -1.86, -1.72];
    const mixAt = [1, 1, 0.94, 0.74, 0.44, 0.14, 0];
    B.add(surface((u, v) => {
      const k = Math.round(v * (zs.length - 1));
      const i = Math.round(u * 56);
      const m = mixAt[k];
      return [joint[i][0] + (belpaireSection[i][0] - joint[i][0]) * m, joint[i][1] + (belpaireSection[i][1] - joint[i][1]) * m, zs[k]];
    }, 56, zs.length - 1, (x, y) => [x, y - 2.45, 0]), soot(PAINT.green));
    // the cladding band at the front of the firebox, and washout plugs
    for (const zb of [-2.46, -3.42]) {
      const loop = (dz, grow) => belpaireSection.map(([x, y]) => [x * (1 + grow), 2.45 + (y - 2.45) * (1 + grow), zb + dz]);
      B.add(strip(loop(-0.045, 0.012), loop(0.045, 0.012), (x, y) => [x, y - 2.45, 0], false, true),
        look(PAINT.green, { panel: (x, y, z) => [z - zb, 0, 0.024, 9] }));
    }
    for (const s of [1, -1]) {
      for (const z of [-2.75, -3.15, -3.75, -4.05]) B.add(cyl(0.05, 0.045, 12, 'x').rz(-s * 0.62).at(s * 0.76, 3.37, z), PAINT.green);
    }
  }

  // ------------------------------------------------------------ boiler fittings
  {
    const [, vy, vz] = LOCO_ANCHORS.safetyValves;
    B.add(up([[0.4, 3.37], [0.345, 3.43], [0.262, 3.475], [0.214, 3.535], [0.19, 3.63], [0.182, 3.74], [0.192, 3.83], [0.214, 3.885], [0.218, 3.905], [0.2, 3.93], [0.15, 3.945], [0, 3.95]], 40).at(0, 0, vz), PAINT.brass);
    for (const x of [-0.075, 0.075]) {
      B.add(cyl(0.036, vy - 3.9, 12, 'y').at(x, (vy + 3.9) / 2, vz), PAINT.brass);
      B.add(torus(0.032, 0.008, 5, 12).rx(Math.PI / 2).at(x, vy - 0.006, vz), PAINT.steel);
    }
    // the polished dome
    B.add(up([[0.47, 3.33], [0.39, 3.43], [0.34, 3.49], [0.318, 3.57], [0.312, 3.68], [0.297, 3.755], [0.255, 3.828], [0.178, 3.885], [0.09, 3.912], [0, 3.92]], 44).at(0, 0, 1.45), PAINT.brass);
    // whistle at its anchor, with a smaller shrill one beside it
    const whistle = (x, y, z, s = 1) => {
      B.add(cyl(0.024 * s, y - 0.2 - 3.46, 8, 'y').at(x, (3.46 + y - 0.2) / 2, z), PAINT.brass);
      B.add(sphere(0.047 * s, 12, 8).at(x, y - 0.235, z), PAINT.brass);
      B.add(up([[0, y - 0.2], [0.058 * s, y - 0.195], [0.06 * s, y - 0.17], [0.03 * s, y - 0.157], [0.048 * s, y - 0.146], [0.052 * s, y - 0.05], [0.044 * s, y - 0.018], [0.016 * s, y - 0.004], [0, y]], 16).at(x, 0, z), PAINT.brass);
      B.add(rodBetween([x, y - 0.235, z], [x * 0.5, y - 0.24, z - 0.3], 0.011 * s, 5), PAINT.brass);
    };
    const [wx, wy, wz] = LOCO_ANCHORS.whistle;
    whistle(wx, wy, wz, 1.3);
    whistle(-0.15, wy - 0.07, wz - 0.12, 0.95);
    // handrails with their knobs, carried round over the smokebox door
    const railX = (z) => (z > -1.9 ? Math.sqrt(Math.max(0.1, Math.max(boilerRadius(z), z > 3.7 ? 0.832 : 0) ** 2 - 0.1)) + 0.085 : 0.965);
    for (const s of [1, -1]) {
      const pts = [[0.968, 2.94, -4.3], [0.968, 2.94, -3.2], [0.965, 2.94, -2.3]];
      for (const z of [-1.6, -0.4, 0.9, 2.3, 3.7, 4.6, 5.5]) pts.push([railX(z), 2.94, z]);
      pts.push([0.74, 3.07, 5.82], [0.46, 3.31, 5.9], [0.2, 3.405, 5.915], [0, 3.425, 5.92]);
      B.add(tube(pts.map(([x, y, z]) => [s * x, y, z]), 0.0225, 8, 150), PAINT.rail);
      for (const z of [-3.9, -2.75, -1.5, -0.55, 0.45, 1.5, 2.65, 3.45, 4.35, 5.35]) {
        const x = railX(z);
        B.add(rodBetween([s * (x - 0.1), 2.935, z], [s * x, 2.94, z], 0.019, 6), PAINT.gear);
        B.add(sphere(0.029, 10, 8).at(s * x, 2.94, z), PAINT.rail);
      }
    }
    // top feed clacks and their delivery pipes
    for (const s of [1, -1]) {
      B.add(sphere(0.085, 14, 10).at(s * 0.6, 3.16, 2.05), PAINT.brass);
      B.add(cyl(0.05, 0.1, 12, 'x').at(s * 0.65, 3.17, 2.05), PAINT.brass);
      B.add(tube([[s * 0.65, 3.14, 2.05], [s * 0.775, 2.9, 2.04], [s * 0.827, 2.62, 2.02], [s * 0.79, 2.32, 2.0], [s * 0.7, 2.08, 1.98], [s * 0.66, 1.9, 1.97]], 0.026, 8), PAINT.copper);
    }
    // ejector pipe along the left, reversing rod along the right
    B.add(tube([[0.93, 2.5, -4.298], [0.9, 2.46, -1.9], [0.835, 2.44, -0.5], [0.81, 2.44, 2.0], [0.8, 2.48, 3.9], [0.78, 2.7, 4.2]], 0.045, 9), PAINT.black);
    B.add(tube([[-1.02, 2.3, -4.298], [-0.98, 1.95, -3.2], [-0.92, 1.9, -1.7], [-0.66, 1.78, -0.1]], 0.028, 7), PAINT.steel);
    // injectors and pipes slung below the cab
    for (const s of [1, -1]) {
      B.add(cyl(0.085, 0.42, 12, 'z').at(s * 1.08, 0.86, -4.7), PAINT.iron);
      B.add(tube([[s * 1.08, 0.86, -4.5], [s * 1.06, 0.8, -4.2], [s * 0.7, 0.95, -4.0], [s * 0.66, 1.5, -3.9]], 0.035, 7), PAINT.copper);
      B.add(tube([[s * 1.12, 0.84, -4.92], [s * 1.18, 0.62, -5.5], [s * 1.05, 0.55, -6.45], [s * 0.7, 0.6, -6.75]], 0.045, 8), PAINT.black);
    }
  }

  // ------------------------------------------------------------ cab, outside (the footplate is cab.js)
  {
    const side = [[-6.45, 1.6], [-4.34, 1.6]].concat(CAB_CUT);
    for (const s of [1, -1]) {
      const put = (part, recipe) => B.add(s > 0 ? part : part.mirrorX(), recipe);
      put(polygon(side, [], (z, y) => [1.326, y, z], [1, 0, 0]), lined(PAINT.green, ZY, -5.39, 2.03, 0.98, 0.35));
      put(strip(side.map(([z, y]) => [1.292, y, z]), side.map(([z, y]) => [1.326, y, z]), (x, y, z) => [0, y - 2.2, z + 5.3]), PAINT.black);
      B.add(tube(CAB_CUT.map(([z, y]) => [s * 1.318, y + 0.01, z - (y > 3.3 ? 0 : 0.012)]), 0.022, 8, 70), PAINT.bead2);
      // side window and its brass surround
      const win = (o) => roundedRect(-4.72, 3.07, 0.42 + o * 2, 0.4 + o * 2, 0.09 + o);
      // the fire shows faintly through the cab side window once the light has gone
      put(polygon(win(0), [], (z, y) => [1.329, y, z], [1, 0, 0]), look(PAINT.glass, { surf: [0.12, 0, 0.7, 0.5] }));
      put(moulding(win, [[0.026, 0], [0.019, 0.012], [0.006, 0.012], [0, 0.003]], (z, y, h) => [1.328 + h, y, z], [1, 0, 0]), PAINT.agedBrass);
      // cab handrails at the doorway: steel, browned except where hands have worn it
      B.add(rodBetween([s * 1.335, 1.66, -6.46], [s * 1.335, 3.12, -6.46], 0.022, 8), PAINT.grab);
      for (const y of [1.68, 2.42, 3.1]) B.add(rodBetween([s * 1.29, y, -6.43], [s * 1.335, y, -6.46], 0.016, 6), PAINT.gear);
      // lower valance below the footplate
      B.add(slab(s * 1.3, s * 1.345, 1.13, 1.6, -5.68, -4.34, 0.012, 1), lined(PAINT.black, ZY, -5.01, 1.365, 0.63, 0.19));
      flankPlate(s, 1.3345, -5.43, 2.05, 0.66, 0.289, 'locoPlate', PAINT.black);
      // the half doors across the gap to the tender: they close the daylight out of the coupling
      const door = [[-7.5, 1.585], [-6.46, 1.585], [-6.46, 2.4], [-6.56, 2.44], [-7.4, 2.44], [-7.5, 2.36]];
      put(polygon(door, [], (z, y) => [1.272, y, z], [1, 0, 0]), lined(PAINT.green, ZY, -6.98, 2.01, 0.43, 0.35));
      put(polygon(door, [], (z, y) => [1.258, y, z], [-1, 0, 0]), PAINT.shade);
      B.add(tube([[-7.5, 2.36], [-7.43, 2.425], [-7.36, 2.438], [-6.98, 2.438], [-6.6, 2.438], [-6.53, 2.425], [-6.46, 2.4]].map(([z, y]) => [s * 1.265, y, z]), 0.015, 7, 48), PAINT.strip);
      for (const y of [1.74, 2.26]) B.add(cyl(0.022, 0.1, 8, 'y').at(s * 1.282, y, -6.485), PAINT.gear);
    }
    // spectacle plate, front face
    const front = [[-1.33, 1.6], [1.33, 1.6]];
    for (let i = 0; i <= 24; i++) { const x = 1.33 - (2.66 * i) / 24; front.push([x, cabRoofY(x)]); }
    const spectacles = [ellipsePts(1.08, 3.1, 0.158, 0.158, 28), ellipsePts(-1.08, 3.1, 0.158, 0.158, 28)];
    B.add(polygon(front, spectacles, (x, y) => [x, y, -4.3], [0, 0, 1]), PAINT.green);
    for (const sx of [1.08, -1.08]) {
      B.add(torus(0.166, 0.013, 8, 32).at(sx, 3.1, -4.294), PAINT.rail);
      B.add(polygon(ellipsePts(sx, 3.1, 0.157, 0.157, 28), [], (x, y) => [x, y, -4.312], [0, 0, 1]), PAINT.glass);
    }
    // roof, with rain strips
    B.add(surface((u, v) => {
      const x = -1.39 + 2.78 * u;
      const z = -6.08 + 1.84 * v;
      return [x, 3.452 + 0.29 * Math.max(0, 1 - (x / 1.39) ** 2) + 0.035, z];
    }, 28, 3, () => [0, 1, 0]), PAINT.roof);
    for (const z of [-6.08, -4.24]) {
      const edge = [];
      for (let i = 0; i <= 20; i++) { const x = -1.39 + (2.78 * i) / 20; edge.push([x, 3.466 + 0.29 * Math.max(0, 1 - (x / 1.39) ** 2), z]); }
      B.add(tube(edge, 0.027, 6, 40), PAINT.black);
    }
    for (const s of [1, -1]) B.add(rodBetween([s * 1.39, 3.47, -6.08], [s * 1.39, 3.47, -4.24], 0.028, 6), PAINT.black);

    // rear drag beam, and the drawgear that couples the engine to its tender: a fall plate bridging the
    // two footplates, the drawbar and its pins, the side buffers between them and the hoses. All of it
    // black with oil, so no daylight shows through the joint.
    B.add(slab(-1.3, 1.3, 1.0, 1.5, -6.58, -6.42, 0.02), PAINT.shade);
    B.add(slab(-1.25, 1.25, 1.568, 1.584, -7.04, -6.42, 0.004, 1), PAINT.plate);
    B.add(slab(-1.25, 1.25, 1.558, 1.572, -7.58, -7.02, 0.004, 1), PAINT.plate);
    for (const x of [-1.16, -0.4, 0.4, 1.16]) B.add(cyl(0.02, 0.18, 8, 'x').at(x, 1.575, -6.45), PAINT.gear);
    B.add(slab(-1.2, 1.2, 1.38, 1.55, -7.56, -6.56, 0.01, 1), PAINT.shade);
    B.add(slab(-0.5, 0.5, 0.9, 1.4, -7.58, -6.56, 0.02), PAINT.shade);
    B.add(slab(-0.11, 0.11, 0.98, 1.1, -7.62, -6.5, 0.02, 1), PAINT.shade);
    for (const x of [-0.84, 0.84]) {
      B.add(cyl(0.09, 0.62, 14, 'z').at(x, 1.14, -6.86), PAINT.shade);
      B.add(cyl(0.15, 0.06, 18, 'z').at(x, 1.14, -7.18), PAINT.buffer);
      B.add(tube([[x * 0.62, 1.02, -6.52], [x * 0.6, 0.62, -6.78], [x * 0.58, 0.56, -7.1], [x * 0.6, 0.78, -7.42], [x * 0.62, 1.02, -7.58]], 0.042, 8, 30), PAINT.matte);
    }
  }

  // ------------------------------------------------------------ buffer beam, buffers, coupling, steps
  {
    const beam = lined(lampLit(PAINT.beam, 0.026), XY, 0, 1.13, 1.268, 0.135);
    B.add(slab(-1.335, 1.335, 0.935, 1.325, 6.34, 6.475, 0.012, 1), beam);
    plate([[0.19, 1.048, 6.478], [0.65, 1.048, 6.478], [0.65, 1.192, 6.478], [0.19, 1.192, 6.478]], 'bufferNum', lampLit(PAINT.beam, 0.026));
    // bolt heads along the top and bottom of the beam
    for (let k = -12; k <= 12; k++) for (const y of [0.958, 1.303]) B.add(sphere(0.012, 6, 4).at(k * 0.108, y, 6.476), PAINT.dull);
    for (const s of [1, -1]) {
      const x = s * 0.9;
      B.add(slab(x - 0.17, x + 0.17, 0.96, 1.3, 6.47, 6.505, 0.015, 1), lampLit(PAINT.black, 0.4));
      for (const [dx, dy] of [[-0.12, -0.12], [0.12, -0.12], [-0.12, 0.12], [0.12, 0.12]]) B.add(sphere(0.022, 6, 5).at(x + dx, 1.13 + dy, 6.51), PAINT.iron);
      B.add(along([[0.135, 6.5], [0.108, 6.54], [0.098, 6.62], [0.114, 6.63], [0.114, 6.655], [0.07, 6.66]], 24).at(x, 1.13, 0), lampLit(PAINT.buffer, 0.4));
      B.add(cyl(0.062, 0.12, 14, 'z').at(x, 1.13, 6.7), PAINT.iron);
      // dark forged head, flat faced, with the greasy patch where the next vehicle bears on it
      B.add(along([[0.062, 6.735], [0.22, 6.74], [0.228, 6.756], [0.222, 6.768]], 36).at(x, 1.13, 0), PAINT.buffer);
      B.add(along([[0.222, 6.768], [0.196, 6.782]], 36).at(x, 1.13, 0), PAINT.buffer);
      B.add(along([[0.196, 6.782], [0.12, 6.788], [0.116, 6.787]], 36).at(x, 1.13, 0), PAINT.buffer);
      B.add(along([[0.116, 6.787], [0.1, 6.789], [0, 6.791]], 36).at(x, 1.13, 0), PAINT.bufferWorn);
      // marker lamp on its iron
      B.add(slab(s * 0.98, s * 1.06, 1.32, 1.37, 6.38, 6.46), PAINT.black);
      B.add(along([[0, 6.36], [0.072, 6.37], [0.078, 6.5], [0.066, 6.512]], 18).at(s * 1.02, 1.455, 0), PAINT.black);
      B.add(cyl(0.028, 0.05, 8, 'y').at(s * 1.02, 1.55, 6.43), PAINT.black);
      B.add(torus(0.064, 0.0065, 6, 24).at(s * 1.02, 1.455, 6.51), PAINT.gear);
      Lm.add(along([[0.061, 6.508], [0.057, 6.522], [0.048, 6.533], [0.034, 6.542], [0.018, 6.547], [0, 6.549]], 24).at(s * 1.02, 1.455, 0), { color: [3.4, 2.25, 1.0] });
      // guard irons and front steps
      B.add(tube([[s * 0.76, 0.95, 5.63], [s * 0.76, 0.5, 5.67], [s * 0.76, 0.22, 5.6], [s * 0.76, 0.12, 5.52]], 0.03, 6), PAINT.black);
      // Two treads on a pair of flat hanger irons that are bolted to the back of the beam and up into the
      // drop plate, with a diagonal brace each: from a low camera nothing may seem to float against the sky.
      for (const y of [0.62, 0.9]) B.add(slab(s * 1.04, s * 1.34, y, y + 0.035, 6.0, 6.36, 0.01, 1), PAINT.black);
      for (const xh of [1.062, 1.318]) {
        const iron = extrudeSide([[6.02, 0.6], [6.24, 0.6], [6.32, 0.86], [6.375, 0.97], [6.375, 1.29], [6.16, 1.3], [6.12, 1.02], [6.02, 0.9]], s * xh - 0.016, s * xh + 0.016, { bevel: 0.006 });
        B.add(iron, PAINT.black);
        for (const [y, z] of [[1.06, 6.31], [1.22, 6.3], [0.66, 6.12], [0.94, 6.1]]) B.add(sphere(0.018, 6, 4).at(s * (xh + (xh > 1.2 ? 0.018 : -0.018)), y, z), PAINT.iron);
      }
      // a short gusset under the beam and a tie bar behind the lower tread hold the pair square
      B.add(slab(s * 1.07, s * 1.31, 1.08, 1.285, 6.19, 6.215, 0.004, 1), PAINT.black);
      B.add(rodBetween([s * 1.062, 0.66, 6.06], [s * 1.318, 0.66, 6.06], 0.017, 6), PAINT.black);
    }
    // draw hook, screw coupling and vacuum pipe
    B.add(extrudeSide([[6.46, 1.05], [6.58, 1.05], [6.66, 1.09], [6.68, 1.17], [6.62, 1.2], [6.6, 1.14], [6.55, 1.11], [6.46, 1.2]], -0.035, 0.035, { bevel: 0.012 }), lampLit(PAINT.black, 0.3));
    for (const [y, z] of [[1.03, 6.62], [0.94, 6.62], [0.86, 6.6]]) B.add(torus(0.055, 0.014, 6, 14).ry(Math.PI / 2).at(0, y, z), PAINT.iron);
    B.add(tube([[-0.36, 1.0, 6.46], [-0.38, 1.16, 6.56], [-0.4, 1.4, 6.57], [-0.46, 1.5, 6.53], [-0.52, 1.38, 6.52], [-0.52, 1.22, 6.53]], 0.033, 9), PAINT.matte);
    B.add(tube([[-0.2, 0.97, 6.46], [-0.22, 0.77, 6.55], [-0.29, 0.69, 6.53], [-0.35, 0.8, 6.49]], 0.028, 8), PAINT.matte);
  }

  // ------------------------------------------------------------ the headlamp on its bracket
  {
    const [hx, hy, hz] = LOCO_ANCHORS.headlamp;
    B.add(along([[0, 6.6], [0.1, 6.61], [0.152, 6.655], [0.168, 6.69], [0.168, hz - 0.035], [0.182, hz - 0.03], [0.182, hz - 0.004], [0.156, hz - 0.002]], 36).at(hx, hy, 0), PAINT.black);
    B.add(torus(0.155, 0.01, 8, 44).at(hx, hy, hz - 0.004), PAINT.agedBrass);
    B.add(up([[0.06, 0], [0.058, 0.07], [0.085, 0.085], [0.07, 0.11], [0, 0.13]], 16).at(hx, hy + 0.15, 6.72), PAINT.black);
    B.add(torus(0.07, 0.011, 6, 18, Math.PI).at(hx, hy + 0.24, 6.72), PAINT.gear);
    // a short solid pedestal bolted down on the beam: broad foot, two webbed cheeks and a saddle under the lamp
    B.add(slab(-0.23, 0.23, 1.318, 1.356, 6.3, 6.7, 0.01, 1), lampLit(PAINT.black, 0.3));
    for (const s of [1, -1]) {
      const cheek = extrudeSide([[6.32, 1.35], [6.66, 1.35], [6.72, 1.56], [6.76, hy - 0.17], [6.58, hy - 0.17], [6.44, 1.6]], 0.082, 0.128, { bevel: 0.012 });
      B.add(s > 0 ? cheek : cheek.mirrorX(), lampLit(PAINT.black, 0.3));
      for (const z of [6.34, 6.68]) B.add(sphere(0.018, 6, 4).at(s * 0.19, 1.36, z), PAINT.iron);
    }
    B.add(slab(-0.11, 0.11, 1.35, 1.66, 6.5, 6.64, 0.02, 1), lampLit(PAINT.black, 0.3));
    B.add(slab(-0.17, 0.17, hy - 0.19, hy - 0.155, 6.56, 6.8, 0.012, 1), PAINT.black);
    B.add(extrude([[-0.17, -0.155], [0.17, -0.155], [0.15, -0.1], [0.07, -0.15], [-0.07, -0.15], [-0.15, -0.1]], 0.05, { bevel: 0.006 }).at(hx, hy, 6.7), PAINT.black);
    Lm.add(along([[0.15, hz - 0.006], [0.14, hz + 0.017], [0.12, hz + 0.036], [0.09, hz + 0.052], [0.05, hz + 0.062], [0, hz + 0.065]], 44).at(hx, hy, 0), { color: [15, 11.2, 6.0] });
  }

  // ------------------------------------------------------------ moving parts
  const driverGeometry = (main) => {
    const b = paintBucket();
    for (const [side, phase] of [[1, LEFT_PHASE], [-1, RIGHT_PHASE]]) {
      spokedWheel(b, {
        R: DRIVER_RADIUS, side, spokes: 18, seg: 64,
        crank: { angle: phase, r: CRANK, pinTo: main ? 1.082 : 0.985 },
        balance: main ? 0.74 : 0.56,
      });
    }
    axle(b);
    return b.build();
  };
  const bogieGeometry = (() => {
    const b = paintBucket();
    for (const side of [1, -1]) spokedWheel(b, { R: BOGIE_WHEEL_RADIUS, side, spokes: 9, seg: 40 });
    axle(b);
    return b.build();
  })();

  // coupling rod: all three pins move on equal circles, so it only translates
  const coupling = (s) => {
    const b = paintBucket();
    const x = s * COUPLING_X;
    const z0 = DRIVERS[2], z1 = DRIVERS[0];
    b.add(slab(x - 0.026, x + 0.026, AY - 0.058, AY + 0.058, z0, z1, 0.016, 2), PAINT.steel);
    b.add(slab(x + s * 0.022, x + s * 0.0285, AY - 0.026, AY + 0.026, z0 + 0.16, z1 - 0.16, 0.002, 1), PAINT.iron);
    for (const z of DRIVERS) {
      b.add(cyl(0.103, 0.07, 22, 'x').at(x, AY, z), PAINT.steel);
      b.add(torus(0.06, 0.012, 6, 20).ry(Math.PI / 2).at(x + s * 0.037, AY, z), PAINT.brass);
      b.add(cyl(0.022, 0.05, 6, 'y').at(x, AY + 0.115, z), PAINT.brass);
    }
    return b.build();
  };
  // connecting rod, drawn along +z from the big end
  const connecting = (s) => {
    const b = paintBucket();
    const taper = [[0, -0.088], [MAIN_ROD, -0.062], [MAIN_ROD, 0.062], [0, 0.088]];
    b.add(extrudeSide(taper, -0.03, 0.03, { bevel: 0.014 }), PAINT.steel);
    const flute = [[0.3, -0.036], [MAIN_ROD - 0.25, -0.022], [MAIN_ROD - 0.25, 0.022], [0.3, 0.036]];
    b.add(extrudeSide(flute, s * 0.027, s * 0.0325), PAINT.iron);
    b.add(cyl(0.128, 0.075, 24, 'x'), PAINT.steel);
    b.add(torus(0.07, 0.015, 6, 22).ry(Math.PI / 2).at(s * 0.04, 0, 0), PAINT.brass);
    b.add(slab(-0.036, 0.036, -0.07, 0.07, 0.09, 0.22, 0.016, 1), PAINT.steel);
    b.add(cyl(0.082, 0.07, 20, 'x').at(0, 0, MAIN_ROD), PAINT.steel);
    b.add(cyl(0.03, 0.09, 10, 'x').at(s * 0.012, 0, MAIN_ROD), PAINT.iron);
    b.add(cyl(0.02, 0.05, 6, 'y').at(0, 0.135, 0), PAINT.brass);
    return b.build();
  };
  // crosshead and piston rod, origin at the gudgeon pin
  const crosshead = (s) => {
    const b = paintBucket();
    const x = s * CYL_X;
    for (const dy of [-0.112, 0.112]) b.add(slab(x - 0.03, x + 0.072, dy - 0.022, dy + 0.022, -0.2, 0.2, 0.008, 1), PAINT.steel);
    b.add(slab(x + s * 0.002, x + s * 0.068, -0.1, 0.1, -0.13, 0.16, 0.02), PAINT.iron);
    b.add(cyl(0.055, 0.2, 14, 'x').at(x - s * 0.03, 0, 0), PAINT.steel);
    b.add(cyl(0.03, 0.03, 8, 'x').at(x + s * 0.078, 0, 0), PAINT.brass);
    b.add(cyl(0.07, 0.16, 14, 'z').at(x, 0, 0.2), PAINT.iron);
    b.add(cyl(0.043, 1.4, 14, 'z').at(x, 0, 0.96), PAINT.steel);
    return b.build();
  };

  return {
    body: B.build(),
    lamps: Lm.build(),
    driver: driverGeometry(false),
    driverMain: driverGeometry(true),
    bogie: bogieGeometry,
    rods: [1, -1].map((s) => ({ s, phase: s > 0 ? LEFT_PHASE : RIGHT_PHASE, coupling: coupling(s), connecting: connecting(s), crosshead: crosshead(s) })),
    constants: { AY, CRANK, MAIN_ROD, DRIVERS, MAIN_AXLE, BOGIE, CONNECTING_X },
  };
}
