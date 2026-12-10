// The footplate and everything on it: the domed boiler backhead with its flanged pipes, small dim gauges
// and spoked handwheels, the recessed oval firehole with its sliding doors, the grimy walls, floor and
// roof underside, and the driver and fireman. It has its own material (materials.js, 'train-cab'), which
// lights all of this from the fire, so none of it picks up the open-air sheen of the outside paint.
// Local frame: the locomotive's (origin on the rail head at mid length, +z forward, +x the sun side). The
// crew look forward, so the driver's side (right hand) is -x and the fireman works toward +x.
import * as THREE from 'three/webgpu';
import {
  Part, Bucket, slab, cyl, lathe, tube, torus, sphere, rodBetween, surface, polygon, ellipsePts,
  moulding, fromGeometry, orient,
} from './geo.js';
import { belpaireSection, CAB_CUT, cabRoofY } from './loco.js';
import { mulberry32 } from '../core/rng.js';

/** The firehole in the backhead: centre, half sizes. The material lights the cab from just in front of it. */
export const FIREHOLE = { x: 0, y: 2.02, rx: 0.172, ry: 0.118 };
export const FLOOR_Y = 1.562;

const LAYOUT = {
  color: [3, [0.01, 0.01, 0.01]],
  cm: [4, [0.7, 0, 0, 1]],      // roughness, metalness, flame (1 = fire in the hole, 2 = lumps on the bed), openness
  uv: [2, [-1, -1]],            // gauge faces in the lettering atlas; x < 0 means none
};

const mat = (color, rough, metal = 0, open = 1, flame = 0) => ({ color, cm: [rough, metal, flame, open] });

// Everything in here has years of smoke, oil and coal dust on it: nothing is bright or clean.
const CAB = {
  wall: mat([0.0052, 0.0092, 0.0068], 0.78),                 // sooted green paint
  plate: mat([0.0105, 0.0095, 0.0088], 0.62, 0.35),          // the backhead: black iron under oily lagging paint
  flange: mat([0.014, 0.012, 0.0105], 0.52, 0.55),
  iron: mat([0.02, 0.017, 0.0145], 0.5, 0.6),
  castIron: mat([0.012, 0.0108, 0.01], 0.66, 0.45),
  worn: mat([0.13, 0.115, 0.098], 0.42, 0.9),                // steel handled every day
  copper: mat([0.085, 0.036, 0.019], 0.52, 0.9),             // tarnished brown
  brass: mat([0.125, 0.083, 0.031], 0.5, 0.88),              // dull, never polished in here
  rim: mat([0.058, 0.02, 0.012], 0.55, 0.45),                // handwheel rims: old red oxide
  glass: mat([0.004, 0.0045, 0.004], 0.07, 0),
  backing: mat([0.055, 0.05, 0.04], 0.6),
  dial: mat([0.05, 0.045, 0.034], 0.2, 0),
  soot: mat([0.0042, 0.0037, 0.0032], 0.97, 0, 0.55),        // the roof underside
  rib: mat([0.0065, 0.0058, 0.005], 0.8, 0.25, 0.6),
  wood: mat([0.024, 0.0135, 0.0075], 0.86),
  woodDark: mat([0.011, 0.0065, 0.004], 0.9),
  grip: mat([0.016, 0.0075, 0.004], 0.45),
  gap: mat([0.0022, 0.002, 0.0018], 1, 0, 0.4),
  coal: mat([0.0075, 0.0072, 0.0072], 0.52, 0.05),
  scoop: mat([0.0052, 0.0045, 0.004], 0.74, 0.3),             // a shovel blade black with slack
  firebrick: mat([0.03, 0.012, 0.006], 0.95, 0, 0.1),
  flame: mat([0.02, 0.008, 0.003], 1, 0, 0, 1),
  embers: mat([0.02, 0.008, 0.003], 1, 0, 0, 2),
  // the crew
  denim: mat([0.0105, 0.0145, 0.027], 0.94),
  denimDark: mat([0.0075, 0.0095, 0.017], 0.94),
  jacket: mat([0.0095, 0.0095, 0.0115], 0.9),
  shirt: mat([0.05, 0.043, 0.033], 0.93),
  skin: mat([0.082, 0.049, 0.032], 0.74),              // sweat and coal dust
  hair: mat([0.014, 0.0085, 0.005], 0.75),
  cloth: mat([0.085, 0.008, 0.006], 0.9),
  cap: mat([0.0058, 0.006, 0.0075], 0.82),
  boot: mat([0.0075, 0.0055, 0.0042], 0.55),
};

// ------------------------------------------------------------------ small builders

/** A run of straight pipe with properly bent elbows. */
function pipeRun(points, r, bend = 0.065, radial = 8) {
  const v = points.map((q) => new THREE.Vector3(...q));
  const path = new THREE.CurvePath();
  let from = v[0];
  for (let i = 1; i < v.length - 1; i++) {
    const a = v[i - 1], b = v[i], c = v[i + 1];
    const d0 = b.distanceTo(a), d1 = c.distanceTo(b);
    const cut = Math.min(bend, d0 * 0.45, d1 * 0.45);
    const p0 = b.clone().lerp(a, cut / d0), p1 = b.clone().lerp(c, cut / d1);
    path.add(new THREE.LineCurve3(from.clone(), p0));
    path.add(new THREE.QuadraticBezierCurve3(p0.clone(), b.clone(), p1.clone()));
    from = p1;
  }
  path.add(new THREE.LineCurve3(from.clone(), v[v.length - 1].clone()));
  const n = Math.max(8, Math.ceil(path.getLength() / 0.022));
  return fromGeometry(new THREE.TubeGeometry(path, n, r, radial, false));
}

/**
 * A smooth tapered body part swept along a spline through `points`, with rounded ends.
 * `radii` has one radius per point. The cross-section is `wide` across `right` and `deep` the other way.
 */
export function limb(points, radii, { seg = 12, wide = 1, deep = 1, right = [1, 0, 0], steps = 6 } = {}) {
  const part = new Part();
  const curve = new THREE.CatmullRomCurve3(points.map((q) => new THREE.Vector3(...q)), false, 'catmullrom', 0.5);
  const n = (points.length - 1) * steps;
  const rings = [];
  const side = new THREE.Vector3(...right).normalize();
  const u = new THREE.Vector3(), w = new THREE.Vector3();
  const radiusAt = (t) => {
    const k = t * (radii.length - 1);
    const i = Math.min(radii.length - 2, Math.floor(k));
    return radii[i] + (radii[i + 1] - radii[i]) * (k - i);
  };
  const frame = (tangent) => {
    u.copy(side).addScaledVector(tangent, -side.dot(tangent)).normalize();
    w.crossVectors(tangent, u).normalize();
  };
  const ring = (centre, r) => {
    const start = part.count;
    for (let j = 0; j <= seg; j++) {
      const a = (j / seg) * Math.PI * 2;
      const c = Math.cos(a) * wide * r, s = Math.sin(a) * deep * r;
      part.vert(centre.x + u.x * c + w.x * s, centre.y + u.y * c + w.y * s, centre.z + u.z * c + w.z * s);
    }
    rings.push(start);
  };
  // rounded cap, rings, rounded cap
  const cap = (t, dir, order) => {
    const p = curve.getPointAt(t), tangent = curve.getTangentAt(t);
    frame(tangent);
    const r = radiusAt(t);
    for (const k of order) {
      const a = (k / 3) * (Math.PI / 2);
      const centre = p.clone().addScaledVector(tangent, dir * Math.sin(a) * r * 0.75);
      ring(centre, Math.max(0.002, Math.cos(a) * r));
    }
  };
  cap(0, -1, [3, 2, 1]);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const p = curve.getPointAt(t);
    frame(curve.getTangentAt(t));
    ring(p, radiusAt(t));
  }
  cap(1, 1, [1, 2, 3]);
  for (let k = 0; k < rings.length - 1; k++) {
    const lo = rings[k], hi = rings[k + 1];
    for (let j = 0; j < seg; j++) part.quad(lo + j, lo + j + 1, hi + j + 1, hi + j);
  }
  part.computeNormals();
  // the sweep may come out inside out depending on which way it runs: face away from the spine
  const mid = curve.getPointAt(0.5);
  const first = rings[3 + Math.floor(n / 2)];
  const nx = part.n[first * 3], ny = part.n[first * 3 + 1], nz = part.n[first * 3 + 2];
  const out = (part.p[first * 3] - mid.x) * nx + (part.p[first * 3 + 1] - mid.y) * ny + (part.p[first * 3 + 2] - mid.z) * nz;
  if (out < 0) part.flip();
  return part;
}

const ellipsoid = (rx, ry, rz, w = 16, h = 12) => sphere(1, w, h).scale(rx, ry, rz);

/** A rough lump of coal: a jittered, flat-faced icosahedron. */
export function coalLump(rand, size, squash = 0.72) {
  const g = fromGeometry(new THREE.IcosahedronGeometry(1, 0));
  const jitter = new Map();
  g.warp((x, y, z) => {
    const key = `${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)}`;
    let k = jitter.get(key);
    if (k === undefined) { k = 0.6 + rand() * 0.75; jitter.set(key, k); }
    return [x * k, y * k * squash, z * k];
  }, false);
  return g.faceted().scale(size, size, size * (0.75 + rand() * 0.55)).rx(rand() * 6.3).ry(rand() * 6.3);
}

// ------------------------------------------------------------------ the backhead surface

const FRONT_Z = -4.352;                      // the inside of the spectacle plate
const OUTLINE = (() => {
  const head = belpaireSection.map(([x, y]) => [x * 0.985, 1.55 + (y - 1.7) * 0.99]);
  const pts = [[0.775, 1.556], ...head.filter(([, y]) => y > 1.6), [-0.775, 1.556]];
  for (let k = 1; k < 12; k++) pts.push([-0.775 + (1.55 * k) / 12, 1.556]);
  return pts;
})();

function edgeDistance(x, y) {
  let best = 9;
  for (let i = 0; i < OUTLINE.length; i++) {
    const [ax, ay] = OUTLINE[i], [bx, by] = OUTLINE[(i + 1) % OUTLINE.length];
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(x - ax - dx * t, y - ay - dy * t));
  }
  return best;
}

/** Depth of the backhead at (x, y): a rounded flange rolling off the front wall, then a shallow dome. */
export function backheadZ(x, y) {
  const R = 0.12;
  const k = Math.min(1, edgeDistance(x, y) / R);
  const flange = 0.125 * Math.sqrt(Math.max(0, 1 - (1 - k) * (1 - k)));
  const dome = 0.055 * Math.max(0, 1 - (x / 0.95) ** 2 - ((y - 2.3) / 1.3) ** 2);
  return FRONT_Z - flange - dome;
}

function backheadShell() {
  const part = new Part();
  const c = [0, 2.35];
  const rings = [1, 0.993, 0.98, 0.962, 0.94, 0.915, 0.885, 0.85, 0.8, 0.73, 0.64, 0.54, 0.43, 0.32, 0.21, 0.1];
  const n = OUTLINE.length;
  for (const s of rings) {
    for (let j = 0; j < n; j++) {
      const x = c[0] + (OUTLINE[j][0] - c[0]) * s, y = c[1] + (OUTLINE[j][1] - c[1]) * s;
      part.vert(x, y, backheadZ(x, y));
    }
  }
  const centre = part.vert(c[0], c[1], backheadZ(c[0], c[1]));
  for (let k = 0; k < rings.length - 1; k++) {
    for (let j = 0; j < n; j++) {
      const a = k * n + j, b = k * n + ((j + 1) % n);
      part.quad(a, b, b + n, a + n);
    }
  }
  const last = (rings.length - 1) * n;
  for (let j = 0; j < n; j++) part.tri(last + j, last + ((j + 1) % n), centre);
  part.computeNormals();
  return orient(part, () => [0, 0, -1]);
}

// ------------------------------------------------------------------ fittings

/** A bolted flange where something passes into the backhead. */
function flange(B, x, y, r = 0.034, proud = 0.018, recipe = CAB.flange) {
  const z = backheadZ(x, y);
  B.add(cyl(r, proud + 0.02, 14, 'z').at(x, y, z - proud / 2 + 0.01), recipe);
  B.add(cyl(r * 0.52, proud * 1.4, 10, 'z').at(x, y, z - proud * 0.9), CAB.iron);
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
    B.add(cyl(r * 0.14, 0.012, 6, 'z').at(x + Math.cos(a) * r * 0.74, y + Math.sin(a) * r * 0.74, z - proud - 0.004), CAB.iron);
  }
}

/** A real handwheel: dished spokes, a rim, a hub and a square nut. Built facing -z, centred at its hub. */
function handwheel(R, spokes, thick, turn = 0, rim = CAB.rim) {
  const parts = [[torus(R, thick, 8, Math.max(28, Math.round(R * 420))), rim]];
  for (let k = 0; k < spokes; k++) {
    const a = turn + (k / spokes) * Math.PI * 2;
    parts.push([rodBetween([0, 0, 0.02], [Math.cos(a) * (R - thick * 0.4), Math.sin(a) * (R - thick * 0.4), 0], thick * 0.62, 6, thick * 0.55), CAB.iron]);
  }
  parts.push([cyl(R * 0.2, 0.026, 12, 'z').at(0, 0, 0.016), CAB.iron]);
  parts.push([cyl(R * 0.1, 0.022, 6, 'z').at(0, 0, -0.006), CAB.worn]);
  return parts;
}

/** A valve on the backhead: flange, body with its gland nut, spindle and handwheel facing the crew. */
function valve(B, x, y, R, spokes = 5, turn = 0.3, reach = 0.105) {
  const z = backheadZ(x, y);
  flange(B, x, y, R * 0.52 + 0.012, 0.014);
  B.add(sphere(R * 0.36 + 0.012, 12, 10).at(x, y, z - reach * 0.38), CAB.brass);
  B.add(cyl(R * 0.2 + 0.006, reach * 0.3, 6, 'z').at(x, y, z - reach * 0.62), CAB.brass);
  B.add(cyl(R * 0.09 + 0.003, reach * 0.5, 8, 'z').at(x, y, z - reach * 0.78), CAB.worn);
  for (const [part, recipe] of handwheel(R, spokes, Math.max(0.0065, R * 0.12), turn)) B.add(part.at(x, y, z - reach - 0.012), recipe);
  return z - reach;
}

/** A small round gauge on a short stalk: iron case, thin dull bezel, a dim dial from the atlas. */
function gauge(B, rect, x, y, r, stand = 0.075) {
  const z = backheadZ(x, y) - stand;
  B.add(rodBetween([x, y - r * 0.5, backheadZ(x, y - r * 0.5)], [x, y - r * 0.5, z + 0.02], 0.012, 8), CAB.brass);
  B.add(cyl(r + 0.009, 0.034, 24, 'z').at(x, y, z + 0.006), CAB.castIron);
  B.add(torus(r + 0.001, 0.0065, 8, 32).at(x, y, z - 0.013), CAB.brass);
  const [u0, v0, u1, v1] = rect;
  const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2, hu = ((u1 - u0) / 2) * 0.82, hv = ((v1 - v0) / 2) * 0.82;
  const face = polygon(ellipsePts(0, 0, r - 0.003, r - 0.003, 28), [], (a, b) => [x - a, y + b, z - 0.0125], [0, 0, -1]);
  B.add(face, { ...CAB.dial, uv: (px, py) => [cu + ((x - px) / r) * hu, cv + ((py - y) / r) * hv] });
  return z;
}

// ------------------------------------------------------------------ the crew

/**
 * A man in working clothes, from joint positions. `pose` gives hips, knees, ankles, waist, chest, neck,
 * head, shoulders, elbows and hands; `look` is the way the head faces (a flat unit vector). Legs go
 * into `B`; everything above the hips goes into `U`, so that a man can bend while his boots stay planted.
 */
function man(B, pose, dress, U = B) {
  const { right = [1, 0, 0], look = [0, 0, 1] } = pose;
  for (const s of [0, 1]) {
    const hip = pose.hips[s], knee = pose.knees[s], ankle = pose.ankles[s];
    const mid = [(hip[0] + knee[0]) / 2, (hip[1] + knee[1]) / 2, (hip[2] + knee[2]) / 2];
    B.add(limb([hip, mid, knee], [0.092, 0.08, 0.064], { right }), dress.legs);
    const calf = [knee[0] * 0.65 + ankle[0] * 0.35, knee[1] * 0.65 + ankle[1] * 0.35, knee[2] * 0.65 + ankle[2] * 0.35];
    B.add(limb([knee, calf, ankle], [0.067, 0.07, 0.052], { right }), dress.legs);
    // boot: ankle, then the foot running forward along the floor
    const dir = pose.toes?.[s] ?? look;
    B.add(limb([[ankle[0], ankle[1] + 0.03, ankle[2]], [ankle[0], FLOOR_Y + 0.052, ankle[2] + 0.01]], [0.056, 0.058], { right }), CAB.boot);
    B.add(limb([[ankle[0] - dir[0] * 0.035, FLOOR_Y + 0.048, ankle[2] - dir[2] * 0.035], [ankle[0] + dir[0] * 0.15, FLOOR_Y + 0.042, ankle[2] + dir[2] * 0.15]], [0.055, 0.047], { right, deep: 0.8 }), CAB.boot);
  }
  const hipMid = [(pose.hips[0][0] + pose.hips[1][0]) / 2, (pose.hips[0][1] + pose.hips[1][1]) / 2, (pose.hips[0][2] + pose.hips[1][2]) / 2];
  // pelvis and the seat of the overalls
  B.add(limb([pose.hips[0], pose.hips[1]], [0.108, 0.108], { right: [0, 1, 0], deep: 0.95 }), dress.legs);
  // torso: waist, ribcage, shoulders, one smooth form flattened front to back
  U.add(limb([hipMid, pose.waist, pose.chest, pose.upper], [0.15, 0.138, 0.176, 0.13], { right, wide: 1.1, deep: 0.74, seg: 18 }), dress.body);
  // bib and braces read as a second layer on the chest
  U.add(limb([pose.shoulders[0], pose.upper, pose.shoulders[1]], [0.074, 0.098, 0.074], { right: [0, 1, 0], deep: 0.86 }), dress.body);
  for (const s of [0, 1]) {
    const sh = pose.shoulders[s], el = pose.elbows[s], hand = pose.hands[s];
    const mid = [(sh[0] + el[0]) / 2, (sh[1] + el[1]) / 2, (sh[2] + el[2]) / 2];
    U.add(limb([sh, mid, el], [0.07, 0.056, 0.047], { right }), dress.body);
    const fore = [el[0] * 0.6 + hand[0] * 0.4, el[1] * 0.6 + hand[1] * 0.4, el[2] * 0.6 + hand[2] * 0.4];
    const wrist = [el[0] * 0.12 + hand[0] * 0.88, el[1] * 0.12 + hand[1] * 0.88, el[2] * 0.12 + hand[2] * 0.88];
    U.add(limb([el, fore, wrist], [0.047, 0.045, 0.029], { right }), dress.sleeves ?? dress.body);
    U.add(limb([wrist, hand], [0.033, 0.039], { right, wide: 1.1, deep: 0.74 }), CAB.skin);
  }
  // neck, collar, head and cap
  const h = pose.head;
  U.add(limb([pose.upper, pose.neck, [h[0], h[1] - 0.05, h[2]]], [0.072, 0.052, 0.05], { right }), CAB.skin);
  U.add(torus(0.062, 0.021, 8, 20).rx(Math.PI / 2).at(pose.neck[0], pose.neck[1] - 0.012, pose.neck[2]), dress.collar);
  const yaw = Math.atan2(look[0], look[2]);
  const place = (part, dx, dy, dz) => part.at(dx, dy, dz).ry(yaw).at(h[0], h[1], h[2]);
  U.add(place(ellipsoid(0.087, 0.112, 0.1, 20, 16), 0, 0, 0), CAB.skin);
  U.add(place(ellipsoid(0.095, 0.085, 0.092), 0, 0.012, -0.02), CAB.hair);
  U.add(place(ellipsoid(0.018, 0.026, 0.026, 10, 8), 0, -0.008, 0.098), CAB.skin);      // nose
  for (const s of [1, -1]) U.add(place(ellipsoid(0.012, 0.028, 0.02, 8, 8), s * 0.088, -0.005, -0.008), CAB.skin);
  // flat cap with a short stiff peak
  U.add(place(lathe([[0, -0.008], [0.096, -0.006], [0.112, 0.012], [0.108, 0.034], [0.084, 0.056], [0.044, 0.066], [0, 0.068]], 24, { crease: 0.9 }).rx(0.14), 0, 0.058, 0.006), dress.cap ?? CAB.cap);
  U.add(place(ellipsoid(0.066, 0.01, 0.056, 16, 6).rx(0.22), 0, 0.052, 0.106), dress.cap ?? CAB.cap);
}

const DRIVER = {
  look: [-0.34, 0, 0.94],
  toes: [[-0.12, 0, 0.99], [-0.42, 0, 0.9]],
  hips: [[-0.65, 2.43, -5.27], [-0.83, 2.43, -5.3]],
  knees: [[-0.62, 2.02, -5.19], [-0.88, 2.01, -5.27]],
  ankles: [[-0.62, 1.66, -5.25], [-0.9, 1.66, -5.36]],
  waist: [-0.74, 2.6, -5.28],
  chest: [-0.75, 2.8, -5.23],
  upper: [-0.76, 2.93, -5.21],
  neck: [-0.77, 3.02, -5.19],
  head: [-0.79, 3.145, -5.15],
  shoulders: [[-0.57, 2.935, -5.22], [-0.95, 2.935, -5.19]],
  // inner hand up on the regulator, outer one resting on the cab side sill
  elbows: [[-0.47, 2.68, -5.08], [-1.09, 2.67, -5.3]],
  hands: [[-0.44, 2.8, -4.78], [-1.2, 2.53, -5.12]],
};

// The fireman, mid stroke: weight over the leading foot, shovel low toward the firehole.
const FIREMAN = {
  look: [-0.3, 0, 0.95],
  toes: [[-0.28, 0, 0.96], [0.2, 0, 0.98]],
  hips: [[0.33, 2.3, -5.72], [0.54, 2.31, -5.79]],
  knees: [[0.27, 1.98, -5.5], [0.62, 1.96, -5.82]],
  ankles: [[0.26, 1.66, -5.52], [0.62, 1.66, -5.99]],
  waist: [0.42, 2.45, -5.66],
  chest: [0.38, 2.62, -5.52],
  upper: [0.35, 2.72, -5.43],
  neck: [0.33, 2.8, -5.38],
  head: [0.31, 2.9, -5.31],
  shoulders: [[0.18, 2.7, -5.44], [0.53, 2.76, -5.48]],
  elbows: [[0.07, 2.4, -5.32], [0.64, 2.46, -5.52]],
  hands: [[0.13, 2.19, -5.13], [0.43, 2.39, -5.39]],
};
export const FIREMAN_PIVOT = [0.43, 2.3, -5.76];

// ------------------------------------------------------------------ the cab

export function buildCab(textures) {
  const B = new Bucket(LAYOUT);
  const rect = textures.decals.rects;
  const rand = mulberry32(5107);

  // ---------------------------------------------------------------- floor: boards of uneven width under coal dust
  B.add(slab(-1.31, 1.31, 1.5, FLOOR_Y - 0.008, -6.5, -4.34), CAB.gap);
  {
    let x = -1.29;
    while (x < 1.28) {
      const w = Math.min(1.29 - x, 0.13 + rand() * 0.07);
      const tone = 0.62 + rand() * 0.6;
      let z = -6.49;
      while (z < -4.5) {
        const len = Math.min(-4.47 - z, 0.7 + rand() * 1.3);
        const c = CAB.wood.color;
        B.add(slab(x + 0.004, x + w - 0.002, FLOOR_Y - 0.02, FLOOR_Y - rand() * 0.0016, z, z + len - 0.004, 0.003, 1),
          { color: [c[0] * tone, c[1] * tone, c[2] * tone], cm: CAB.wood.cm });
        z += len;
      }
      x += w;
    }
  }
  // the steel shovelling lip under the firehole, polished only where the shovel strikes it
  B.add(slab(-0.31, 0.31, FLOOR_Y - 0.004, FLOOR_Y + 0.006, -4.86, -4.5, 0.002, 1), CAB.iron);
  B.add(slab(-0.17, 0.17, FLOOR_Y, FLOOR_Y + 0.009, -4.9, -4.84, 0.003, 1), CAB.castIron);
  // coal dust, slack and the odd lump underfoot, thickest where it spills in from the tender
  for (let i = 0; i < 210; i++) {
    const back = rand() < 0.68;
    const x = back ? (rand() * 2 - 1) * 0.92 * (0.4 + 0.6 * rand()) : (rand() * 2 - 1) * 0.55;
    const z = back ? -6.46 + rand() ** 2.2 * 1.1 : -4.62 - rand() * 0.6;
    const size = 0.008 + rand() ** 3 * 0.045;
    B.add(coalLump(rand, size, 0.62).at(x, FLOOR_Y + size * 0.28, z), CAB.coal);
  }

  // ---------------------------------------------------------------- side walls inside
  const side = [[-6.45, 1.6], [-4.34, 1.6]].concat(CAB_CUT);
  for (const s of [1, -1]) {
    B.add(polygon(side, [], (z, y) => [s * 1.292, y, z], [-s, 0, 0]), CAB.wall);
    // the stiffening flat that runs round the inside of the cut-out, and its rivets
    B.add(tube(CAB_CUT.map(([z, y]) => [s * 1.272, y - 0.032, z + (y > 3.3 ? 0 : 0.016)]), 0.016, 6, 60), CAB.rib);
    B.add(slab(s * 1.262, s * 1.292, 2.16, 2.2, -6.43, -4.36, 0.004, 1), CAB.rib);
    for (let z = -6.3; z < -4.4; z += 0.16) B.add(sphere(0.011, 6, 4).at(s * 1.279, 1.72, z), CAB.iron);
    // a grab rail inside the doorway
    B.add(rodBetween([s * 1.25, 1.62, -6.38], [s * 1.25, 2.4, -6.38], 0.016, 8), CAB.worn);
    for (const y of [1.66, 2.36]) B.add(rodBetween([s * 1.25, y, -6.38], [s * 1.292, y, -6.38], 0.012, 6), CAB.iron);
    // the front wall beside the firebox, and the frames of its two round lookout windows
    B.add(torus(0.162, 0.014, 8, 32).at(s * 1.08, 3.1, -4.362), CAB.rib);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      B.add(sphere(0.01, 6, 4).at(s * 1.08 + Math.cos(a) * 0.188, 3.1 + Math.sin(a) * 0.188, -4.357), CAB.rib);
    }
    // the padded arm rest along the sill of the cut-out, worn leather on a wooden capping
    B.add(limb([[s * 1.296, 2.468, -6.42], [s * 1.296, 2.474, -6.14], [s * 1.296, 2.492, -5.86], [s * 1.296, 2.525, -5.66]], [0.036, 0.043, 0.04, 0.024], { right: [1, 0, 0], wide: 0.9 }), CAB.boot);
    // tip-up seat on its bracket
    B.add(slab(s * 1.04, s * 1.27, 2.14, 2.185, -6.12, -5.86, 0.016, 1), CAB.wood);
    B.add(rodBetween([s * 1.09, 2.14, -5.99], [s * 1.29, 1.9, -5.99], 0.014, 6), CAB.iron);
  }
  {
    const front = [[-1.292, 1.6], [1.292, 1.6]];
    for (let i = 0; i <= 24; i++) { const x = 1.292 - (2.584 * i) / 24; front.push([x, cabRoofY(x) - 0.012]); }
    const spectacles = [ellipsePts(1.08, 3.1, 0.155, 0.155, 28), ellipsePts(-1.08, 3.1, 0.155, 0.155, 28)];
    B.add(polygon(front, spectacles, (x, y) => [x, y, -4.346], [0, 0, -1]), CAB.wall);
    for (const s of [1, -1]) B.add(polygon(ellipsePts(s * 1.08, 3.1, 0.156, 0.156, 28), [], (x, y) => [x, y, -4.332], [0, 0, -1]), CAB.glass);
  }

  // ---------------------------------------------------------------- roof underside: soot, and two hoops
  B.add(surface((u, v) => {
    const x = -1.385 + 2.77 * u;
    const z = -6.075 + 1.83 * v;
    return [x, 3.444 + 0.29 * Math.max(0, 1 - (x / 1.39) ** 2), z];
  }, 28, 8, () => [0, -1, 0]), CAB.soot);
  for (const z of [-4.66, -5.38, -5.98]) {
    const pts = [];
    for (let i = 0; i <= 20; i++) { const x = -1.27 + (2.54 * i) / 20; pts.push([x, 3.414 + 0.29 * Math.max(0, 1 - (x / 1.39) ** 2), z]); }
    B.add(tube(pts, 0.019, 6, 40), CAB.rib);
  }
  for (const x of [-0.62, 0, 0.62]) B.add(rodBetween([x, 3.429 + 0.29 * (1 - (x / 1.39) ** 2), -6.03], [x, 3.429 + 0.29 * (1 - (x / 1.39) ** 2), -4.37], 0.009, 5), CAB.rib);

  // ---------------------------------------------------------------- the backhead
  B.add(backheadShell(), CAB.plate);
  // rivets round the flange
  {
    let acc = 0;
    for (let i = 0; i < OUTLINE.length; i++) {
      const [ax, ay] = OUTLINE[i], [bx, by] = OUTLINE[(i + 1) % OUTLINE.length];
      const len = Math.hypot(bx - ax, by - ay);
      while (acc < len) {
        const x0 = ax + ((bx - ax) * acc) / len, y0 = ay + ((by - ay) * acc) / len;
        const dx = -x0, dy = 2.35 - y0, l = Math.hypot(dx, dy) || 1;
        const x = x0 + (dx / l) * 0.135, y = y0 + (dy / l) * 0.135;
        if (y > 1.62) B.add(sphere(0.0125, 6, 4).at(x, y, backheadZ(x, y)), CAB.flange);
        acc += 0.082;
      }
      acc -= len;
    }
  }
  // stay heads in rows across the shoulders of the firebox
  for (let row = 0; row < 3; row++) {
    for (let k = -5; k <= 5; k++) {
      const x = k * 0.112 + (row % 2) * 0.056, y = 3.16 - row * 0.1;
      if (edgeDistance(x, y) > 0.17 && (Math.abs(x) > 0.38 || row === 0)) B.add(sphere(0.014, 7, 5).at(x, y, backheadZ(x, y)), CAB.castIron);
    }
  }
  // washout plugs in the corners, each an oval cover with a bridge bar
  for (const [x, y] of [[-0.6, 1.76], [0.6, 1.76], [-0.55, 3.04], [0.55, 3.04]]) {
    const z = backheadZ(x, y);
    B.add(cyl(0.056, 0.03, 18, 'z').at(0, 0, 0).scale(1.25, 1, 1).at(x, y, z - 0.008), CAB.castIron);
    B.add(slab(x - 0.075, x + 0.075, y - 0.013, y + 0.013, z - 0.038, z - 0.022, 0.006, 1), CAB.iron);
    B.add(cyl(0.015, 0.02, 6, 'z').at(x, y, z - 0.046), CAB.iron);
  }

  // ---------------------------------------------------------------- the firehole, recessed in a cast ring
  {
    const { x: fx, y: fy, rx, ry } = FIREHOLE;
    const face = backheadZ(fx, fy) - 0.004;
    const oval = (o) => ellipsePts(fx, fy, rx + o, ry + o, 40);
    // the glowing hole itself, set back at the plate
    B.add(polygon(oval(0.004), [], (x, y) => [x, y, face - 0.002], [0, 0, -1]), CAB.flame);
    // a heap of burning lumps along the bottom of the opening, for depth
    for (let i = 0; i < 46; i++) {
      const t = rand() * 2 - 1;
      const x = fx + t * rx * 0.82;
      const top = fy - ry * 0.35 - Math.abs(t) * ry * 0.1;
      const floor = fy - ry * Math.sqrt(1 - Math.min(0.96, (t * 0.82) ** 2)) + 0.012;
      const y = floor + rand() * Math.max(0, top - floor);
      B.add(coalLump(rand, 0.012 + rand() * 0.022, 0.8).at(x, y, face - 0.012 - rand() * 0.022), CAB.embers);
    }
    // lining of the hole, and the ring that stands proud of it: the fire sits well back inside
    B.add(moulding(oval, [[0.004, 0.062], [-0.006, 0.0]], (x, y, h) => [x, y, face - h], [0, 0, -1]), CAB.firebrick);
    B.add(moulding(oval, [[0.082, 0.0], [0.074, 0.044], [0.05, 0.066], [0.018, 0.07], [0.004, 0.062]], (x, y, h) => [x, y, face - h], [0, 0, -1]), CAB.castIron);
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * Math.PI * 2 + 0.2;
      B.add(sphere(0.012, 6, 4).at(fx + Math.cos(a) * (rx + 0.052), fy + Math.sin(a) * (ry + 0.052), face - 0.064), CAB.iron);
    }
    // two sliding doors run on bars above and below; they stand part open
    for (const y of [fy + ry + 0.034, fy - ry - 0.034]) B.add(slab(-0.36, 0.36, y - 0.011, y + 0.011, face - 0.098, face - 0.078, 0.004, 1), CAB.iron);
    for (const [s, inner] of [[1, 0.088], [-1, 0.112]]) {
      const leaf = [[inner, -0.122], [0.235, -0.122], [0.262, -0.05], [0.262, 0.05], [0.235, 0.122], [inner, 0.122], [inner + 0.022, 0.05], [inner + 0.022, -0.05]];
      B.add(polygon(leaf, [], (a, b) => [fx + s * a, fy + b, face - 0.092], [0, 0, -1]), CAB.castIron);
      B.add(tube(leaf.concat([leaf[0]]).map(([a, b]) => [fx + s * a, fy + b, face - 0.093]), 0.007, 5, 50), CAB.iron);
      B.add(rodBetween([fx + s * 0.19, fy, face - 0.094], [fx + s * 0.19, fy, face - 0.126], 0.009, 6), CAB.worn);
      B.add(sphere(0.017, 8, 6).at(fx + s * 0.19, fy, face - 0.128), CAB.worn);
      for (const dy of [-0.07, 0.07]) B.add(cyl(0.012, 0.012, 6, 'z').at(fx + s * 0.205, fy + dy, face - 0.096), CAB.iron);
    }
    // the deflector hood over the hole and the flap it drops into
    const hood = surface((u, v) => {
      const x = fx - 0.19 + 0.38 * u;
      const bow = 1 - (2 * u - 1) ** 2;
      return [x, fy + ry + 0.072 + bow * 0.022 - v * 0.016, face - 0.02 - v * 0.105];
    }, 14, 3, () => [0, 1, -0.2]);
    B.add(hood, CAB.iron);
    B.add(hood.clone().at(0, -0.007, 0).flip(), CAB.castIron);
    // the chain that works the doors
    B.add(tube([[fx + 0.19, fy + 0.02, face - 0.13], [fx + 0.27, fy - 0.12, face - 0.13], [fx + 0.36, fy - 0.1, face - 0.1], [fx + 0.4, fy - 0.2, face - 0.05]], 0.0055, 5), CAB.iron);
  }

  // ---------------------------------------------------------------- the warming shelf over the fire, with a tea can
  {
    const y = 2.315;
    const z = backheadZ(0, y);
    B.add(slab(-0.24, 0.24, y - 0.012, y, z - 0.115, z + 0.004, 0.003, 1), CAB.iron);
    B.add(slab(-0.24, 0.24, y - 0.004, y + 0.024, z - 0.118, z - 0.108, 0.003, 1), CAB.iron);
    for (const x of [-0.19, 0.19]) B.add(rodBetween([x, y - 0.012, z - 0.09], [x, y - 0.085, backheadZ(x, y - 0.085)], 0.009, 5), CAB.iron);
    B.add(cyl(0.043, 0.105, 16, 'y').at(0.13, y + 0.053, z - 0.062), CAB.worn);
    B.add(cyl(0.046, 0.012, 16, 'y').at(0.13, y + 0.11, z - 0.062), CAB.castIron);
    B.add(torus(0.04, 0.004, 5, 20, Math.PI).at(0.13, y + 0.116, z - 0.062), CAB.iron);
    B.add(cyl(0.03, 0.062, 12, 'y').at(-0.14, y + 0.031, z - 0.06), CAB.copper);
  }

  // ---------------------------------------------------------------- steam turret across the top with its wheels
  {
    const y = 3.17;
    const z = backheadZ(0, y) - 0.085;
    B.add(cyl(0.04, 0.6, 14, 'x').at(0, y, z), CAB.brass);
    for (const x of [-0.3, 0.3]) B.add(sphere(0.047, 12, 8).at(x, y, z), CAB.brass);
    for (const x of [-0.17, 0.19]) {
      B.add(rodBetween([x, y, z], [x, y, backheadZ(x, y)], 0.03, 10), CAB.iron);
      flange(B, x, y, 0.052, 0.014);
    }
    [-0.24, -0.075, 0.095, 0.245].forEach((x, k) => {
      B.add(cyl(0.019, 0.05, 6, 'z').at(x, y, z - 0.045), CAB.brass);
      B.add(cyl(0.007, 0.05, 6, 'z').at(x, y, z - 0.085), CAB.worn);
      for (const [part, recipe] of handwheel(0.04, 5, 0.0064, k * 0.7)) B.add(part.at(x, y, z - 0.112), recipe);
    });
    // main steam off the top, up through the cab front
    B.add(pipeRun([[0.0, y + 0.03, z], [0.0, 3.33, z], [0.1, 3.4, -4.4], [0.1, 3.42, -4.34]], 0.028, 0.05, 10), CAB.iron);
    B.add(torus(0.03, 0.008, 6, 16).rx(Math.PI / 2).at(0, y + 0.07, z), CAB.brass);
  }

  // ---------------------------------------------------------------- pipework, every end seated in a flange or a valve
  {
    const off = (x, y, d = 0.048) => [x, y, backheadZ(x, y) - d];
    const into = (x, y) => [x, y, backheadZ(x, y) + 0.01];
    const turretZ = backheadZ(0, 3.17) - 0.085;
    const runs = [
      // delivery to the two injector steam valves, then down into the footplate
      [[[-0.31, 3.17, turretZ], off(-0.45, 3.15, 0.062), off(-0.5, 2.95), off(-0.505, 2.47, 0.055), into(-0.505, 2.47)], 0.019, CAB.copper],
      [[[0.31, 3.17, turretZ], off(0.46, 3.13, 0.062), off(0.505, 2.92), off(0.5, 2.42, 0.055), into(0.5, 2.42)], 0.019, CAB.copper],
      [[off(-0.5, 2.37, 0.05), off(-0.52, 2.2), off(-0.43, 2.0), off(-0.43, 1.74), [-0.46, 1.55, backheadZ(-0.46, 1.66) - 0.05]], 0.024, CAB.copper],
      [[off(0.5, 2.32, 0.05), off(0.52, 2.16), off(0.43, 1.96), off(0.43, 1.74), [0.47, 1.55, backheadZ(0.47, 1.66) - 0.05]], 0.024, CAB.copper],
      // blower valve and its feed
      [[[-0.17, 3.14, turretZ], off(-0.17, 3.02, 0.06), off(-0.36, 2.9), off(-0.37, 2.67, 0.05), into(-0.37, 2.67)], 0.012, CAB.copper],
      // gauge pipes, small bore
      [[[0.18, 3.19, turretZ], off(0.2, 3.1, 0.07), off(0.17, 3.03, 0.075)], 0.007, CAB.copper],
      [[[-0.28, 3.15, turretZ], off(-0.38, 3.06, 0.06), off(-0.43, 2.99, 0.068)], 0.006, CAB.copper],
      [[off(0.44, 2.72, 0.06), off(0.41, 2.64, 0.05), off(0.31, 2.62, 0.045), into(0.31, 2.62)], 0.006, CAB.copper],
      // a long sanding and brake pipe across the foot of the plate
      [[into(-0.68, 1.88), off(-0.62, 1.88, 0.04), off(-0.52, 1.7, 0.035), off(0.52, 1.7, 0.035), off(0.62, 1.88, 0.04), into(0.68, 1.88)], 0.013, CAB.iron],
    ];
    for (const [pts, r, recipe] of runs) {
      B.add(pipeRun(pts, r, 0.06, 8), recipe);
      // unions part way along the larger runs
      if (r > 0.015) {
        for (const i of [1, 2]) {
          if (i + 1 >= pts.length) break;
          const a = pts[i], b = pts[i + 1];
          const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
          const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
          B.add(rodBetween([m[0] - d.x * 0.018, m[1] - d.y * 0.018, m[2] - d.z * 0.018], [m[0] + d.x * 0.018, m[1] + d.y * 0.018, m[2] + d.z * 0.018], r * 1.34, 6), CAB.flange);
          // and a saddle clip screwed to the plate
          const cy = m[1] + d.y * 0.1, cx = m[0] + d.x * 0.1, cz = m[2] + d.z * 0.1;
          if (cz < backheadZ(cx, cy) - 0.02) B.add(rodBetween([cx, cy, cz], [cx, cy, backheadZ(cx, cy)], 0.008, 6), CAB.iron);
          B.add(torus(r + 0.004, 0.005, 5, 14).rx(Math.PI / 2).at(cx, cy, cz), CAB.iron);
        }
      }
    }
    // elbow flanges at the ends that go into the footplate
    for (const x of [-0.46, 0.47]) B.add(cyl(0.05, 0.03, 14, 'y').at(x, 1.575, backheadZ(x, 1.66) - 0.05), CAB.flange);
    for (const [x, y] of [[-0.68, 1.88], [0.68, 1.88], [0.31, 2.62], [-0.37, 2.67], [-0.505, 2.47], [0.5, 2.42]]) flange(B, x, y, 0.03, 0.012);
  }
  valve(B, -0.505, 2.42, 0.082, 6, 0.2, 0.12);
  valve(B, 0.5, 2.37, 0.082, 6, 0.75, 0.12);
  valve(B, -0.37, 2.63, 0.05, 5, 1.1, 0.095);

  // ---------------------------------------------------------------- gauges, small and dim
  gauge(B, rect.gauge0, 0.17, 2.985, 0.062);
  gauge(B, rect.gauge1, -0.44, 2.945, 0.044);
  gauge(B, rect.gauge2, 0.44, 2.765, 0.037);

  // ---------------------------------------------------------------- two water gauges with their cocks and guards
  for (const x of [-0.255, 0.275]) {
    const lo = 2.405, hi = 2.68;
    const z = Math.min(backheadZ(x, lo), backheadZ(x, hi)) - 0.072;
    for (const y of [lo, hi]) {
      flange(B, x, y, 0.03, 0.012);
      B.add(rodBetween([x, y, backheadZ(x, y)], [x, y, z], 0.017, 8), CAB.brass);
      B.add(sphere(0.026, 10, 8).at(x, y, z), CAB.brass);
      const s = Math.sign(x);
      B.add(rodBetween([x, y, z], [x + s * 0.07, y - 0.012, z - 0.012], 0.0065, 6), CAB.worn);
      B.add(sphere(0.011, 8, 6).at(x + s * 0.072, y - 0.012, z - 0.012), CAB.castIron);
    }
    B.add(cyl(0.0095, hi - lo - 0.04, 10, 'y').at(x, (lo + hi) / 2, z), CAB.glass);
    B.add(slab(x - 0.026, x + 0.026, lo + 0.035, hi - 0.035, z + 0.016, z + 0.021), CAB.backing);
    for (const dx of [-0.028, 0.028]) B.add(rodBetween([x + dx, lo + 0.02, z - 0.008], [x + dx, hi - 0.02, z - 0.008], 0.0042, 5), CAB.brass);
    B.add(rodBetween([x, lo, z], [x, 2.05 + 0.2, z + 0.03], 0.006, 5), CAB.copper);
  }

  // ---------------------------------------------------------------- the regulator: stuffing box and long handle
  {
    const y = 2.9;
    const z = backheadZ(0, y);
    B.add(cyl(0.075, 0.07, 20, 'z').at(0, y, z - 0.026), CAB.castIron);
    B.add(cyl(0.048, 0.05, 6, 'z').at(0, y, z - 0.072), CAB.brass);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      B.add(cyl(0.01, 0.016, 6, 'z').at(Math.cos(a) * 0.06, y + Math.sin(a) * 0.06, z - 0.066), CAB.iron);
    }
    const hz = z - 0.115;
    B.add(cyl(0.021, 0.06, 10, 'z').at(0, y, hz + 0.012), CAB.worn);
    B.add(tube([[0.13, y + 0.035, hz], [0.02, y + 0.004, hz], [-0.18, y - 0.045, hz - 0.01], [-0.34, y - 0.075, hz - 0.03], [-0.41, y - 0.09, hz - 0.05]], 0.016, 8), CAB.worn);
    B.add(rodBetween([-0.405, y - 0.09, hz - 0.048], [-0.47, y - 0.105, hz - 0.115], 0.022, 10, 0.026), CAB.grip);
    B.add(sphere(0.027, 10, 8).at(-0.47, y - 0.105, hz - 0.115), CAB.grip);
  }

  // ---------------------------------------------------------------- driver's side: screw reverser and brake valve
  {
    // the reverser pedestal against the right-hand side, its wheel turned inward
    B.add(slab(-1.28, -1.13, FLOOR_Y, 2.2, -4.83, -4.65, 0.04), CAB.castIron);
    B.add(slab(-1.29, -1.2, 2.18, 2.26, -4.95, -4.55, 0.012, 1), CAB.iron);
    B.add(cyl(0.035, 0.14, 10, 'x').at(-1.1, 2.3, -4.74), CAB.worn);
    for (const [part, recipe] of handwheel(0.145, 6, 0.014, 0.35, CAB.iron)) B.add(part.ry(Math.PI / 2).at(-1.03, 2.3, -4.74), recipe);
    B.add(rodBetween([-1.03, 2.425, -4.67], [-0.97, 2.425, -4.67], 0.013, 8), CAB.grip);
    // brake valve on its stand beside the firebox
    B.add(rodBetween([-0.9, FLOOR_Y, -4.6], [-0.9, 2.37, -4.6], 0.028, 10), CAB.castIron);
    B.add(cyl(0.055, 0.07, 16, 'y').at(-0.9, 2.4, -4.6), CAB.brass);
    B.add(rodBetween([-0.9, 2.44, -4.6], [-0.76, 2.47, -4.74], 0.012, 8), CAB.worn);
    B.add(sphere(0.022, 10, 8).at(-0.76, 2.47, -4.74), CAB.grip);
    B.add(pipeRun([[-0.9, 2.37, -4.6], [-0.98, 2.2, -4.5], [-1.06, 1.9, -4.46], [-1.06, 1.55, -4.46]], 0.016, 0.08, 7), CAB.iron);
    // damper handles by the floor
    for (const x of [-0.78, -0.7]) {
      B.add(rodBetween([x, FLOOR_Y, -4.62], [x, 1.98, -4.66], 0.011, 6), CAB.iron);
      B.add(torus(0.032, 0.007, 6, 16).at(x, 2.005, -4.662), CAB.worn);
    }
  }
  // ---------------------------------------------------------------- fireman's side: locker, lamp and irons
  {
    B.add(slab(0.98, 1.28, FLOOR_Y, 2.06, -4.82, -4.44, 0.02), CAB.woodDark);
    B.add(slab(0.965, 1.285, 2.06, 2.09, -4.84, -4.43, 0.008, 1), CAB.wood);
    B.add(slab(0.968, 0.985, 1.87, 1.9, -4.66, -4.6, 0.004, 1), CAB.brass);
    B.add(cyl(0.05, 0.16, 14, 'y').at(1.12, 2.17, -4.62), CAB.worn);
    B.add(rodBetween([1.12, 2.22, -4.62], [1.02, 2.31, -4.66], 0.008, 6), CAB.worn);
    // fire irons stood in the corner
    for (const [x, z, lean] of [[1.2, -4.94, 0.03], [1.23, -5.03, -0.02]]) {
      B.add(rodBetween([x - 0.03, FLOOR_Y, z + lean * 3], [x + 0.02, 2.96, z], 0.0095, 6), CAB.iron);
      B.add(torus(0.045, 0.0085, 6, 16).ry(Math.PI / 2).at(x + 0.022, 3.0, z), CAB.iron);
    }
    // a coat hung on its hook
    B.add(limb([[-1.245, 2.97, -4.5], [-1.24, 2.78, -4.52], [-1.235, 2.45, -4.53]], [0.03, 0.09, 0.075], { right: [0, 0, 1], deep: 0.42 }), CAB.jacket);
    B.add(sphere(0.018, 8, 6).at(-1.26, 3.0, -4.5), CAB.brass);
  }

  // ---------------------------------------------------------------- the driver
  man(B, DRIVER, { body: CAB.jacket, legs: CAB.denimDark, collar: CAB.shirt });

  // ---------------------------------------------------------------- the fireman and his shovel (they move)
  const F = new Bucket(LAYOUT);
  man(B, FIREMAN, { body: CAB.denim, legs: CAB.denim, sleeves: CAB.skin, collar: CAB.cloth }, F);
  {
    const grip = [0.5, 2.43, -5.47], neck = [0.075, 2.1, -4.97];
    F.add(rodBetween(grip, neck, 0.018, 8), CAB.woodDark);
    F.add(torus(0.045, 0.011, 6, 16).ry(0.7).at(grip[0] + 0.03, grip[1] + 0.025, grip[2] - 0.035), CAB.woodDark);
    // the scoop: a shallow tray with raised sides, tipped toward the hole
    const scoop = (u, v) => {
      const w = (2 * u - 1) * (0.085 + 0.022 * v);
      const lip = Math.abs(2 * u - 1) ** 3 * 0.03 * (1 - v * 0.5) + (v < 0.12 ? 0.03 * (1 - v / 0.12) : 0);
      return [0.075 - v * 0.062 + w * 0.97, 2.095 - v * 0.095 + lip, -4.975 + v * 0.215 - w * 0.24];
    };
    const tray = surface(scoop, 10, 8, () => [0, 1, 0.3]);
    F.add(tray, CAB.scoop);
    F.add(tray.clone().at(0, -0.006, 0).flip(), CAB.scoop);
    for (let i = 0; i < 16; i++) {
      const p = scoop(0.2 + rand() * 0.6, 0.15 + rand() * 0.7);
      F.add(coalLump(rand, 0.016 + rand() * 0.022).at(p[0], p[1] + 0.018, p[2]), CAB.coal);
    }
  }

  return { body: B.build(), fireman: F.build() };
}
