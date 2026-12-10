// Everything beside the line in open country: telegraph poles carrying sagging wires, post-and-rail
// fences, quarter-mile posts, outlying farms, round bales in the stubble and dry-stone walls.
// Each chunk plans its own items once; a few instanced meshes are then re-packed with whatever lies
// within reach of the camera (the near ones casting shadows).
import * as THREE from 'three/webgpu';
import {
  float, vec2, attribute, texture, uv, positionWorld, cameraPosition, normalWorld, normalize, dot, pow, abs, fract,
} from 'three/tsl';
import { KIND, rgb } from './materials.js';
import { builtWriter, paint } from './buildkit.js';
import { instancedPrefab, fillInstances } from './instances.js';
import { hashFloat } from '../core/rng.js';
import { terrainSampler } from '../vegetation/ground.js';
import { CHUNK_LEN, OPENING_STRETCH } from '../world/config.js';
import { MILE_QUARTER, POLE_SPACING } from '../world/config.js';

const POLE_D = 6.75;
const FENCE_SPACING = 2.7;
// wire attachment points on a pole head: [across, below the top]
const WIRES = [[-0.74, -0.2], [-0.38, -0.2], [0.38, -0.2], [0.74, -0.2], [-0.58, -0.72], [0.58, -0.72]];

// ------------------------------------------------------------------------------------ prefabs
function poleGeometry() {
  const w = builtWriter();
  paint(w, KIND.TIMBER, 0x55463a);
  w.cylinder(0, -12.5, 0, 0.155, 0.1, 12.5, 7, { cap: true });
  for (const [y, half] of [[-0.34, 0.92], [-0.86, 0.74]]) {
    paint(w, KIND.TIMBER, 0x4a3d31);
    w.cube(0, y, 0.1, half * 2, 0.1, 0.085);
    paint(w, KIND.IRON, 0x2a2a28);
    for (const s of [-1, 1]) w.beam([s * half * 0.55, y - 0.04, 0.11], [s * 0.06, y - 0.42, 0.11], 0.03);
  }
  for (const [x, y] of WIRES) {
    paint(w, KIND.IRON, 0x202020);
    w.cube(x, y - 0.075, 0.1, 0.024, 0.09, 0.024);
    paint(w, KIND.PAINT, 0xd8ddd6);
    w.cylinder(x, y - 0.05, 0.1, 0.042, 0.036, 0.075, 6);
    w.cylinder(x, y + 0.025, 0.1, 0.026, 0.018, 0.03, 6);
  }
  paint(w, KIND.IRON, 0x33312c);
  w.cylinder(0, 0, 0, 0.115, 0.04, 0.09, 7);
  return w.geometry();
}

function fencePostGeometry() {
  const w = builtWriter();
  paint(w, KIND.TIMBER, 0x6d604e);
  w.frustum(0, -0.45, 0, 0.14, 0.13, 0.12, 0.11, 1.56, { top: true, bottom: true });
  w.frustum(0, 1.11, 0, 0.12, 0.11, 0.045, 0.04, 0.075);
  return w.geometry();
}
function fenceRailGeometry() {
  // one metre long, running along +Z from the origin
  const w = builtWriter();
  paint(w, KIND.TIMBER, 0x776a56);
  w.cube(0.07, 0, 0.5, 0.034, 0.1, 1.04);
  return w.geometry();
}

function milepostGeometry() {
  const w = builtWriter();
  // A low weathered post with a small plate; one iron bar across it for each quarter.
  paint(w, KIND.STONE, 0x8f877a);
  w.frustum(0, -0.4, 0, 0.075, 0.075, 0.062, 0.062, 0.92);
  paint(w, KIND.WHITE, 0xbdb6a4);
  w.cube(0, 0.6, 0, 0.17, 0.15, 0.05);
  paint(w, KIND.IRON, 0x201d1b);
  for (const z of [-0.027, 0.027]) w.cube(0, 0.6, z, 0.11, 0.018, 0.005);
  return w.geometry();
}

/**
 * A round bale lying on its side, axis along X, with the wound spiral showing on its ends. It has slumped
 * into the stubble: broad at the foot, darker underneath, ringed by trodden and spilled straw.
 * `old` is the second make: lower, greyer, more ragged, one weathered season in the field.
 */
function baleGeometry(old = false) {
  const w = builtWriter();
  const R = 0.66, L = old ? 1.16 : 1.24, SEG = 18;
  let n = old ? 900 : 100;
  const rand = () => hashFloat(++n, 5151);
  const tone = (hex, k) => {
    const r = Math.min(255, Math.round(((hex >> 16) & 255) * k));
    const g = Math.min(255, Math.round(((hex >> 8) & 255) * k));
    const b = Math.min(255, Math.round((hex & 255) * k));
    return (r << 16) | (g << 8) | b;
  };
  const straw = old ? [0xa08a56, 0x8d784a] : [0xbf9d52, 0xb2904a];
  const ring = [];
  for (let i = 0; i <= SEG; i++) {
    const a = (i / SEG) * Math.PI * 2;
    const sn = Math.sin(a), cs = Math.cos(a);
    const settle = sn < -0.66 ? (old ? 0.86 : 0.9) : sn > 0 && old ? 0.93 : 1;   // it slumps under its weight
    const spread = sn < 0 ? 1 + 0.09 * Math.min(1, -sn * 1.6) : 1;                // and bulges at the foot
    ring.push([cs * spread, sn * settle]);
  }
  ring[SEG] = ring[0];
  const xs = [-L / 2, -L / 2 + 0.09, -0.2, 0.2, L / 2 - 0.09, L / 2];
  const radii = [R * 0.93, R, R * 0.985, R * 0.975, R, R * 0.93];
  const jitter = xs.map(() => Array.from({ length: SEG }, () => 1 + (rand() - 0.5) * (old ? 0.085 : 0.045)));
  const lift = R * 0.9;
  const rr = (k, i) => radii[k] * jitter[k][i % SEG];
  for (let k = 0; k < xs.length - 1; k++) {
    for (let i = 0; i < SEG; i++) {
      const [c0, s0] = ring[i], [c1, s1] = ring[i + 1];
      // Light pools on the shoulders and dies away under the belly, where the bale meets the ground.
      const shade = (sn) => ({ aColor: rgb(tone(straw[0], 1 - 0.52 * Math.pow(Math.max(0, -sn), 0.7))) });
      paint(w, KIND.STRAW, straw[0]);
      const p = (x, r, c, sn) => [x, lift + sn * r, c * r];
      const u0 = (i / SEG) * 4.1, u1 = ((i + 1) / SEG) * 4.1;
      w.quad(p(xs[k], rr(k, i), c0, s0), p(xs[k], rr(k, i + 1), c1, s1), p(xs[k + 1], rr(k + 1, i + 1), c1, s1), p(xs[k + 1], rr(k + 1, i), c0, s0),
        [[0, s0, c0], [0, s1, c1], [0, s1, c1], [0, s0, c0]], [[xs[k], u0], [xs[k], u1], [xs[k + 1], u1], [xs[k + 1], u0]],
        [shade(s0), shade(s1), shade(s1), shade(s0)]);
    }
  }
  for (const side of [-1, 1]) {
    const rings = [0.93, 0.8, 0.69, 0.55, 0.43, 0.29, 0.16, 0];
    const end = side < 0 ? 0 : xs.length - 1;
    for (let k = 0; k < rings.length - 1; k++) {
      for (let i = 0; i < SEG; i++) {
        const [c0, s0] = ring[i], [c1, s1] = ring[i + 1];
        const under = Math.max(0, -(s0 + s1) / 2);
        const wound = k % 2 ? (old ? 0x8a7440 : 0xa88940) : (old ? 0x9f8952 : 0xc2a055);
        paint(w, KIND.STRAW, tone(wound, (1 - 0.42 * under) * (0.93 + rand() * 0.14) * (k > 4 ? 0.86 : 1)));
        const bulge = (r) => side * (L / 2 + (0.93 - r) * (old ? 0.035 : 0.065));
        const p = (r, c, sn, j) => {
          const ragged = r === 0 ? 0 : 1 + (hashFloat(Math.round(r * 100), j % SEG, old ? 78 : 77) - 0.5) * 0.17;
          const scale = r === 0.93 ? rr(end, j) / R : r * ragged;
          return [bulge(r), lift + sn * R * scale, c * R * scale];
        };
        w.quad(p(rings[k], c0, s0, i), p(rings[k], c1, s1, i + 1), p(rings[k + 1], c1, s1, i + 1), p(rings[k + 1], c0, s0, i), [side, 0, 0]);
      }
    }
  }
  // the pressed, shadowed bed of straw it sits in: a ragged dark mat just clear of the ground
  const mat = [];
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2;
    const reach = 0.84 + rand() * 0.2;
    mat.push([Math.cos(a) * (L / 2 + 0.12) * reach, 0.075, Math.sin(a) * 0.82 * reach]);
  }
  paint(w, KIND.STRAW, old ? 0x34280f : 0x40320f);
  w.poly(mat, [0, 1, 0]);
  // loose straws lying and sticking out all round the foot
  for (let i = 0; i < 70; i++) {
    const a = rand() * Math.PI * 2;
    const far = 0.8 + rand() * rand() * 0.75;
    const x = Math.cos(a) * (L / 2 + 0.06) * far, z = Math.sin(a) * 0.76 * far;
    const turn = a + (rand() - 0.5) * 2.2, len = 0.14 + rand() * 0.26, rise = rand() < 0.3 ? 0.07 + rand() * 0.13 : 0.015;
    const dx = Math.cos(turn) * len, dz = Math.sin(turn) * len;
    const wx = -Math.sin(turn) * 0.012, wz = Math.cos(turn) * 0.012;
    paint(w, KIND.STRAW, tone(straw[i % 2], 0.85 + rand() * 0.45));
    w.poly([[x - wx, 0.09, z - wz], [x + wx, 0.09, z + wz], [x + dx, 0.09 + rise, z + dz]], [0, 1, 0]);
  }
  return w.geometry();
}

/** A handful of loose ballast: small broken stones, half sunk in the cinders, no two the same shape. */
function toeGeometry() {
  const w = builtWriter();
  let n = 0;
  const rand = () => hashFloat(++n, 7373);
  const tones = [0x8b8276, 0x756d63, 0x968a7a, 0x655e55, 0x7f6f5c];
  // the twelve corners and twenty faces of an icosahedron, to be knocked out of true
  const g = (1 + Math.sqrt(5)) / 2;
  const corners = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]];
  const faces = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  for (let k = 0; k < 13; k++) {
    const x = (rand() - 0.5) * 0.85, z = (rand() - 0.5) * 0.85;
    const size = 0.018 + rand() * rand() * rand() * 0.06;
    const sx = 0.75 + rand() * 0.7, sy = 0.4 + rand() * 0.45, sz = 0.75 + rand() * 0.7;
    const turn = rand() * 6.283, c = Math.cos(turn), s = Math.sin(turn);
    const lift = size * sy * 0.22;
    const points = corners.map(([a, b, d]) => {
      const knock = (size / 1.9) * (0.62 + rand() * 0.76);
      const px = a * knock * sx, py = b * knock * sy, pz = d * knock * sz;
      return [x + px * c - pz * s, lift + py, z + px * s + pz * c];
    });
    paint(w, KIND.STONE, tones[Math.floor(rand() * tones.length)]);
    for (const [i0, i1, i2] of faces) {
      const a = points[i0], b = points[i1], d = points[i2];
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      // normals leaned toward the sky soften the facets, so a chip never reads as a flat black shape
      nx /= len; ny = ny / len + 0.45; nz /= len;
      const l2 = Math.hypot(nx, ny, nz) || 1;
      w.poly([a, b, d], [nx / l2, ny / l2, nz / l2]);
    }
  }
  return w.geometry();
}

/** A scatter of fine gravel, a metre across: what the strip beside the ballast is really made of. */
function gritGeometry() {
  const w = builtWriter();
  let n = 0;
  const rand = () => hashFloat(++n, 9191);
  const tones = [0x8d8374, 0x6c655a, 0xa3947c, 0x544d43, 0x836b52, 0x7a7870];
  for (let k = 0; k < 74; k++) {
    const x = (rand() - 0.5) * 1.1, z = (rand() - 0.5) * 1.1;
    const size = 0.008 + rand() * rand() * 0.024;
    const turn = rand() * 6.283;
    const ring = [0, 1, 2, 3].map((i) => {
      const a = turn + (i / 4) * Math.PI * 2 + (rand() - 0.5) * 0.9;
      const r = size * (0.7 + rand() * 0.8);
      return [x + Math.cos(a) * r, 0.004, z + Math.sin(a) * r];
    });
    const top = [x + (rand() - 0.5) * size, 0.004 + size * (0.55 + rand() * 0.5), z + (rand() - 0.5) * size];
    paint(w, KIND.STONE, tones[Math.floor(rand() * tones.length)]);
    for (let i = 0; i < 4; i++) {
      const a = ring[i], b = ring[(i + 1) % 4];
      const mx = (a[0] + b[0]) / 2 - x, mz = (a[2] + b[2]) / 2 - z, len = Math.hypot(mx, mz) || 1;
      w.poly([top, a, b], [(mx / len) * 0.55, 0.83, (mz / len) * 0.55]);
    }
  }
  return w.geometry();
}

/** Two metres of dry-stone wall: coursed rough stones with a cope of slabs set on edge. */
function wallGeometry() {
  const w = builtWriter();
  let n = 0;
  const rand = () => hashFloat(++n, 4242);
  const courses = [[-0.3, 0.06, 0.64], [0.06, 0.32, 0.58], [0.32, 0.58, 0.5], [0.58, 0.8, 0.43], [0.8, 0.98, 0.37]];
  courses.forEach(([y0, y1, width], c) => {
    let z = -1.04 + (c % 2) * 0.1;
    while (z < 1.0) {
      const len = Math.min(0.22 + rand() * 0.34, 1.04 - z);
      const hex = [0x837d6c, 0x6f6a5c, 0x8f8774, 0x5f5c4e, 0x6d6a50][Math.floor(rand() * 5)];
      paint(w, KIND.STONE, hex);
      const j = () => (rand() - 0.5) * 0.055;
      const hw = width / 2;
      w.hexa(
        [[-hw + j(), y0, z + 0.008], [hw + j(), y0, z + 0.008], [hw + j(), y0, z + len - 0.008], [-hw + j(), y0, z + len - 0.008]],
        [[-hw * 0.94 + j(), y1 + j() * 0.5, z + 0.02 + j()], [hw * 0.94 + j(), y1 + j() * 0.5, z + 0.02 + j()], [hw * 0.94 + j(), y1 + j() * 0.5, z + len - 0.02 + j()], [-hw * 0.94 + j(), y1 + j() * 0.5, z + len - 0.02 + j()]],
        { bottom: true },
      );
      z += len;
    }
  });
  for (let z = -1.0; z < 0.98; z += 0.135) {
    const hex = [0x8b8472, 0x75705f, 0x6a6d4c][Math.floor(rand() * 3)];
    paint(w, KIND.STONE, hex);
    const h = 0.16 + rand() * 0.13, lean = 0.05 + rand() * 0.05, hw = 0.17 + rand() * 0.05;
    w.hexa(
      [[-hw, 0.97, z], [hw, 0.97, z], [hw, 0.97, z + 0.1], [-hw, 0.97, z + 0.1]],
      [[-hw * 0.7, 0.97 + h, z + lean], [hw * 0.6, 0.97 + h * 0.9, z + lean], [hw * 0.6, 0.97 + h * 0.9, z + lean + 0.075], [-hw * 0.7, 0.97 + h, z + lean + 0.075]],
      { bottom: true },
    );
  }
  return w.geometry();
}
function wallFarGeometry() {
  const w = builtWriter();
  // four lumps of unequal height and tone, so a distant wall reads as stone and never as a painted line
  const parts = [[-1.03, -0.46, 1.06, 0x6c6758], [-0.46, 0.04, 0.86, 0x55533f], [0.04, 0.62, 1.12, 0x756e5d], [0.62, 1.03, 0.95, 0x4f4d3f]];
  for (const [z0, z1, h, hex] of parts) {
    paint(w, KIND.STONE, hex);
    w.hexa(
      [[-0.31, -0.3, z0], [0.31, -0.3, z0], [0.31, -0.3, z1], [-0.31, -0.3, z1]],
      [[-0.16, h, z0 + 0.05], [0.16, h - 0.07, z0 + 0.05], [0.14, h - 0.02, z1 - 0.05], [-0.18, h - 0.09, z1 - 0.05]],
      { bottom: true },
    );
  }
  return w.geometry();
}

/**
 * Hay has a surface of its own: strands wound round the bale, light thrown back up by the sunlit field
 * that keeps the shaded side straw-gold, and a fuzz of loose ends that lights up against the sun.
 */
function strawMaterial(ctx) {
  const sun = ctx.atmosphere.uniforms;
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.97, metalness: 0, side: THREE.DoubleSide });
  const data = attribute('iData', 'vec4');
  const noise = texture(ctx.textures.noise);
  const wound = noise.sample(uv().mul(vec2(1.7, 0.23)).add(vec2(data.x, data.x.mul(3.7)))).b;
  const clumps = noise.sample(uv().mul(vec2(0.55, 0.4)).add(vec2(data.x.mul(5.1), data.x))).g;
  const batch = fract(data.x.mul(13.7)).sub(0.5).mul(0.3).add(1);
  const colour = attribute('aColor', 'vec3').mul(wound.sub(0.5).mul(1.25).add(1)).mul(clumps.sub(0.5).mul(0.55).add(1)).mul(batch);
  material.colorNode = colour;
  const horizon = ctx.horizonVisibility(data.y.toVarying('v_baleHorizon'), ctx.atmosphere);
  material.userData.horizonNode = horizon;
  const toEye = normalize(cameraPosition.sub(positionWorld));
  const grazing = pow(float(1).sub(abs(dot(normalWorld, toEye))).saturate(), 2);
  const into = pow(dot(toEye.negate(), sun.sunDir).saturate(), 3);
  const fringe = colour.mul(sun.sunColor).mul(sun.sunIntensity.mul(0.2)).mul(into).mul(grazing).mul(horizon).mul(sun.sunVisible).mul(1.9);
  material.emissiveNode = fringe.add(colour.mul(sun.bounce).mul(1.05)).add(colour.mul(sun.horizonSun).mul(0.09));
  material.name = 'structures-straw';
  return material;
}

/** Loose grit at the foot of the ballast: flat-faced, lit by sun, sky and the warm ground about it. */
function gritMaterial(ctx) {
  const sun = ctx.atmosphere.uniforms;
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.96, metalness: 0 });
  const data = attribute('iData', 'vec4');
  const colour = attribute('aColor', 'vec3').mul(fract(data.x.mul(17.3)).mul(0.5).add(0.72));
  material.colorNode = colour;
  material.userData.horizonNode = ctx.horizonVisibility(data.y.toVarying('v_gritHorizon'), ctx.atmosphere);
  // a stone this small is never black on its shaded side: the sky and its neighbours light it
  material.emissiveNode = colour.mul(sun.bounce.mul(0.8).add(sun.mid.mul(0.13)));
  material.name = 'structures-grit';
  return material;
}

// ------------------------------------------------------------------------------------ module
export function createLineside({ ctx, helpers, materials }, housePrefabs) {
  const { scene, origin } = ctx;
  const { track, terrain } = helpers;
  const chunks = new Map();

  /** A pool pair: items near the camera cast shadows, the rest do not. */
  function ring(name, kinds, geometry, farGeometry, { capNear, capFar, near, far, cast = true, material = materials.builtInst }) {
    const make = (g, cap, suffix) => {
      const mesh = instancedPrefab(g, material, cap, { name: `${name}-${suffix}` });
      mesh.frustumCulled = true;
      scene.add(mesh);
      return mesh;
    };
    return {
      kinds,
      nearMesh: capNear ? make(geometry, capNear, 'near') : null,
      farMesh: make(farGeometry ?? geometry, capFar, 'far'),
      near, far, cast,
    };
  }
  const straw = strawMaterial(ctx);
  const grit = gritMaterial(ctx);
  const rings = [
    ring('poles', 'poles', poleGeometry(), null, { capNear: 24, capFar: 90, near: 190, far: 1500 }),
    ring('posts', 'posts', fencePostGeometry(), null, { capNear: 220, capFar: 900, near: 110, far: 520 }),
    ring('rails', 'rails', fenceRailGeometry(), null, { capNear: 440, capFar: 1800, near: 110, far: 520 }),
    ring('mileposts', 'miles', milepostGeometry(), null, { capNear: 0, capFar: 16, near: 0, far: 700 }),
    ring('bales', 'bales', baleGeometry(), null, { capNear: 48, capFar: 150, near: 170, far: 1100, material: straw }),
    ring('bales-old', 'oldBales', baleGeometry(true), null, { capNear: 28, capFar: 90, near: 170, far: 1100, material: straw }),
    ring('ballast-toe', 'toe', toeGeometry(), null, { capNear: 0, capFar: 560, near: 0, far: 38, cast: false, material: grit }),
    ring('ballast-grit', 'toe', gritGeometry(), null, { capNear: 0, capFar: 220, near: 0, far: 30, cast: false, material: grit }),
    ring('drystone', 'walls', wallGeometry(), wallFarGeometry(), { capNear: 230, capFar: 1300, near: 150, far: 1100 }),
    ...housePrefabs.map((g, v) => ring(`farm-${v}`, `farm${v}`, g, null, { capNear: 6, capFar: 24, near: 330, far: 2300 })),
  ];

  // ---- wires: a strip template instanced once per span ----
  const WIRE_CAP = 360;
  const wireGeometry = new THREE.InstancedBufferGeometry();
  {
    const N = 12;
    const pos = [], idx = [];
    for (let i = 0; i <= N; i++) for (const s of [-1, 1]) pos.push(i / N, s, 0);
    for (let i = 0; i < N; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
    wireGeometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    wireGeometry.setIndex(idx);
  }
  const wireA = new THREE.InstancedBufferAttribute(new Float32Array(WIRE_CAP * 4), 4);
  const wireB = new THREE.InstancedBufferAttribute(new Float32Array(WIRE_CAP * 4), 4);
  wireGeometry.setAttribute('iA', wireA);
  wireGeometry.setAttribute('iB', wireB);
  wireGeometry.instanceCount = 0;
  const wires = new THREE.Mesh(wireGeometry, materials.wire);
  wires.name = 'telegraph-wires';
  wires.frustumCulled = false;
  wires.matrixAutoUpdate = false;
  wires.visible = false;
  scene.add(wires);

  // ---------------------------------------------------------------- planning
  const poleCache = new Map();
  function spanNear(z, margin) {
    for (const dz of [-margin, 0, margin]) {
      const state = terrain.lineStateAt(z + dz);
      if (state.tunnel || state.bridge) return true;
    }
    return false;
  }
  function townAt(z, reach = 150) {
    for (const seg of ctx.world.layout.inRange(z - reach - 400, z + reach + 400)) {
      if (seg.type !== 'town') continue;
      const plan = terrain.features(seg).plan;
      if (Math.abs(z - plan.zc) < reach) return plan;
    }
    return null;
  }

  /** The k-th telegraph pole on the line, or null where the wires go underground. */
  function pole(k) {
    let p = poleCache.get(k);
    if (p !== undefined) return p;
    const z = k * POLE_SPACING + (hashFloat(k, 301) - 0.5) * 4;
    const plan = townAt(z, 170);
    const blocked = spanNear(z, 16)
      || (plan && plan.side > 0 && Math.abs(z - plan.zc) < 62)
      || (plan && Math.abs(z - plan.station.crossingZ) < 5);
    if (blocked) p = null;
    else {
      const f = helpers.lineAt(z, {});
      const x = f.x + f.sx * POLE_D, pz = z + f.sz * POLE_D;
      const g = terrain.height(x, pz);
      const level = terrain.waterLevelAt(x, pz);
      if (level !== null && g < level + 0.2) p = null;
      else {
        const top = Math.max(g + 7.3 + hashFloat(k, 302) * 0.45, f.y + 5.3);
        p = { z: pz, x, y: top, sx: f.sx, sz: f.sz, heading: f.heading, roll: (hashFloat(k, 303) - 0.5) * 0.035, horizon: helpers.horizonTan(x, top - 2, pz), k };
      }
    }
    poleCache.set(k, p);
    if (poleCache.size > 900) poleCache.delete(poleCache.keys().next().value);
    return p;
  }

  const FENCE_RUN = 24;                       // shorter stretches than this are not worth fencing
  const fenceOffset = (z, side) => side * (10.1 + 0.8 * Math.sin(z * 0.021 + side * 2) + 0.35 * Math.sin(z * 0.0067 + side));
  const fenceCache = new Map();
  /** Whether the ground at post n would take a fence at all. */
  function fenceGround(n, side) {
    const key = n * 2 + (side > 0 ? 1 : 0);
    let ok = fenceCache.get(key);
    if (ok !== undefined) return ok;
    const z = n * FENCE_SPACING;
    // Only the sun side is fenced, and not all the way. On the near side, where most cameras ride, a ruled
    // fence across the foreground flattened every view: clumps of thorn and bracken stand there instead
    // (world/chunk.js). The opening has no fence at all: half sunk in standing wheat it read as a chain.
    const opening = z > OPENING_STRETCH.z0 - 120 && z < OPENING_STRETCH.z1 + 40;
    ok = side > 0 && !opening && hashFloat(Math.floor((z - 170) / 430), side, 321) < 0.5;
    if (ok) ok = !spanNear(z, 22) && !townAt(z, 168);
    if (ok) {
      const x = track.X(z) + fenceOffset(z, side);
      const y = terrain.height(x, z, false);
      const level = terrain.waterLevelAt(x, z);
      if ((level !== null && y < level + 0.25) || y - track.Y(z) > 5.5 || y - track.Y(z) < -7) ok = false;
      else if (terrain.biomeAt(z).pine > 0.55) ok = false;
    }
    fenceCache.set(key, ok);
    if (fenceCache.size > 5000) fenceCache.delete(fenceCache.keys().next().value);
    return ok;
  }
  /** Post n is built only as part of a run long enough to read as a field boundary. */
  function fenceStands(n, side) {
    if (!fenceGround(n, side)) return false;
    let run = 1;
    for (let k = 1; run < FENCE_RUN && fenceGround(n - k, side); k++) run++;
    for (let k = 1; run < FENCE_RUN && fenceGround(n + k, side); k++) run++;
    return run >= FENCE_RUN;
  }
  function fenceRails(items, a, b, key, horizon) {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const flat = Math.hypot(dx, dz);
    for (const [h, jitter] of [[0.52, 327], [0.94, 328]]) {
      items.rails.push({
        x: a.x, y: a.y + h + (hashFloat(key, 1, jitter) - 0.5) * 0.05, z: a.z,
        yaw: Math.atan2(dx, dz), pitch: -Math.atan2(dy + (hashFloat(key, 2, jitter + 7) - 0.5) * 0.05, flat),
        sz: Math.hypot(flat, dy), d0: hashFloat(key, 3, jitter + 3), d1: horizon,
      });
    }
  }
  /** Turns the corner and runs a few bays away from the line, falling lower as it goes. */
  function fenceReturn(items, from, d, side, n, horizon) {
    let previous = from;
    const bays = 4 + Math.floor(hashFloat(n, side, 331) * 4);
    for (let k = 1; k <= bays; k++) {
      const z = from.z + (hashFloat(n + k, side, 332) - 0.5) * 0.5;
      const x = from.x + side * k * FENCE_SPACING;
      const y = terrain.height(x, z);
      const level = terrain.waterLevelAt(x, z);
      if ((level !== null && y < level + 0.25) || Math.abs(y - previous.y) > 1.1) break;
      const here = { x, y, z };
      fenceRails(items, previous, here, n * 31 + k + side, horizon);
      items.posts.push({
        x, y, z, yaw: Math.PI / 2 + (hashFloat(n + k, side, 333) - 0.5) * 0.3, roll: (hashFloat(n + k, side, 334) - 0.5) * 0.13,
        sx: k === bays ? 1.6 : 1, sz: k === bays ? 1.6 : 1, sy: k === bays ? 1.1 : 0.9 + hashFloat(n + k, side, 335) * 0.12,
        d0: hashFloat(n + k, side, 336), d1: horizon,
      });
      previous = here;
    }
  }

  /** Loose stones strewn along the foot of the ballast on both sides, in open country. */
  function planToe(data, record, drawn) {
    const STEP = 0.5;
    for (let j = 0; j * STEP < CHUNK_LEN; j++) {
      const z = data.z0 + j * STEP;
      if (j % 16 === 0 && spanNear(z + 5, 6)) { j += 15; continue; }
      for (const side of [-1, 1]) {
        const r = (k) => hashFloat(data.index * 4099 + j, side, 700 + k);
        const d = side * (3.12 + r(1) * r(1) * 1.45);
        const along = z + r(2) * STEP;
        if (along >= data.z0 + CHUNK_LEN) continue;
        const f = track.X(along);
        record.items.toe.push({
          x: f + d, y: drawn(d, along - data.z0) + 0.006, z: along, yaw: r(3) * Math.PI * 2,
          sx: 0.75 + r(4) * 0.6, sy: 0.7 + r(5) * 0.6, sz: 0.75 + r(4) * 0.6, d0: r(6), d1: drawn.horizon(d, along),
        });
      }
    }
  }

  function* plan(data, record, drawn) {
    const z0 = data.z0, z1 = z0 + CHUNK_LEN;
    const sample = helpers.groundSampler(data);
    const items = record.items;

    // poles and the wires that leave them toward the next pole
    for (let k = Math.ceil((z0 - 2) / POLE_SPACING); ; k++) {
      const p = pole(k);
      if (p === null) { if (k * POLE_SPACING >= z1) break; continue; }
      if (p.z >= z1) break;
      if (p.z < z0) continue;
      items.poles.push({ x: p.x, y: p.y, z: p.z, yaw: p.heading, roll: p.roll, d0: hashFloat(k, 304), d1: p.horizon, d3: 0 });
      const q = pole(k + 1);
      if (!q || q.z - p.z > 60) continue;
      WIRES.forEach(([across, below], i) => {
        const at = (o) => [o.x + o.sx * across - Math.sin(o.heading) * -0.1, o.y + below + 0.02, o.z + o.sz * across + Math.cos(o.heading) * 0.1];
        items.wires.push({ a: at(p), b: at(q), sag: 0.72 + hashFloat(k, 310 + i) * 0.34 });
      });
    }
    yield;

    // post-and-rail fences in open country: long runs that leave the frame, each closed at its ends by a
    // heavy corner post and a short return into the field, never a stub standing on its own
    for (const side of [-1, 1]) {
      let previous = null;
      const first = Math.ceil(z0 / FENCE_SPACING);
      for (let n = first - 1; n * FENCE_SPACING <= z1 + FENCE_SPACING; n++) {
        if (!fenceStands(n, side)) { previous = null; continue; }
        const z = n * FENCE_SPACING;
        const d = fenceOffset(z, side);
        const x = track.X(z) + d;
        const y = z >= z0 && z <= z1 ? sample.height(d, z) : terrain.height(x, z);
        const horizon = sample.horizon(d, Math.min(z1, Math.max(z0, z)));
        const here = { x, y, z };
        if (previous && previous.z >= z0 && previous.z < z1) fenceRails(items, previous, here, n * 2 + side, horizon);
        if (z >= z0 && z < z1) {
          const starts = !fenceStands(n - 1, side), ends = !fenceStands(n + 1, side);
          const corner = starts || ends;
          items.posts.push({
            x, y, z, yaw: Math.atan2(track.slopeX(z), 1) + (hashFloat(n, side, 323) - 0.5) * 0.3,
            roll: (hashFloat(n, side, 324) - 0.5) * 0.09, sx: corner ? 1.7 : 1, sz: corner ? 1.7 : 1,
            sy: corner ? 1.14 : 0.93 + hashFloat(n, side, 325) * 0.14, d0: hashFloat(n, side, 326), d1: horizon,
          });
          if (corner) fenceReturn(items, here, d, side, n, horizon);
        }
        previous = here;
      }
    }
    yield;

    // quarter-mile posts
    const s0 = track.sOfZ(z0), s1 = track.sOfZ(z1);
    for (let k = Math.ceil(s0 / MILE_QUARTER); k * MILE_QUARTER < s1; k++) {
      const z = track.zOfS(k * MILE_QUARTER);
      if (spanNear(z, 8) || townAt(z, 70)) continue;
      const f = helpers.lineAt(z, {});
      const d = -6.9;
      const x = f.x + f.sx * d;
      items.miles.push({ x, y: sample.height(d, z), z: z + f.sz * d, yaw: f.heading, d0: 0.5, d1: sample.horizon(d, z) });
    }
    yield;

    const state = { biome: terrain.biomeAt(z0 + 100) };
    planBales(data, record, sample);
    yield;
    drawn.horizon = sample.horizon;
    planToe(data, record, drawn);
    yield;
    yield* planWalls(data, record, state.biome);
  }

  const treesNear = (data, x, z, radius) => {
    const t = data.trees?.data;
    if (!t) return 0;
    let n = 0;
    const lz = z - data.z0, r2 = radius * radius;
    for (let i = 0; i < t.length; i += 8) {
      const dx = t[i] - x, dz = t[i + 2] - lz;
      if (dx * dx + dz * dz < r2 && ++n > 1) break;
    }
    return n;
  };

  function openGround(x, z, d, reach) {
    const h = terrain.height(x, z, false);
    const slope = Math.max(
      Math.abs(terrain.height(x + reach, z, false) - h), Math.abs(terrain.height(x - reach, z, false) - h),
      Math.abs(terrain.height(x, z + reach, false) - h), Math.abs(terrain.height(x, z - reach, false) - h),
    ) / reach;
    if (slope > 0.11) return null;
    for (const [ox, oz] of [[0, 0], [reach * 2, 0], [-reach * 2, 0], [0, reach * 2], [0, -reach * 2]]) {
      const level = terrain.waterLevelAt(x + ox, z + oz);
      if (level !== null && terrain.height(x + ox, z + oz, false) < level + 1.2) return null;
    }
    if (terrain.townInfluence(x, z)) return null;
    if (terrain.forestAt(x, z, h, slope, d, terrain.biomeAt(z)) > 0.28) return null;
    return h;
  }

  function planFarm(data, record) {
    const index = data.index;
    if (hashFloat(index, 401) > 0.55) return;
    for (let attempt = 0; attempt < 7; attempt++) {
      const r = (k) => hashFloat(index, attempt * 31 + k, 402);
      const sideSign = r(1) < 0.5 ? -1 : 1;
      const d = sideSign * (52 + r(2) * r(2) * 230);
      const z = data.z0 + 30 + r(3) * 140;
      if (spanNear(z, 90) || townAt(z, 330)) continue;
      const x = track.X(z) + d;
      if (openGround(x, z, d, 14) === null || treesNear(data, x, z, 17) > 1) continue;
      // the house looks across its yard toward the railway
      const base = (sideSign > 0 ? -Math.PI / 2 : Math.PI / 2) + (r(4) - 0.5) * 1.1;
      const fx = Math.sin(base), fz = Math.cos(base), rx = fz, rz = -fx;
      const put = (variant, along, ahead, turn, scale, seedKey) => {
        const px = x + rx * along + fx * ahead, pz = z + rz * along + fz * ahead;
        const y = terrain.height(px, pz) - 0.05;
        record.items[`farm${variant}`].push({ x: px, y, z: pz, yaw: base + turn, sx: scale, sy: scale, sz: scale, d0: r(seedKey), d1: helpers.horizonTan(px, y + 4, pz), d3: r(seedKey + 1) });
      };
      put(r(5) < 0.6 ? 4 : 2, 0, 0, 0, 1.02, 6);
      put(5, 13.5, 8, -Math.PI / 2, 1.0, 8);
      if (r(10) < 0.55) put(5, -4, 21, Math.PI, 0.78, 11);
      if (r(13) < 0.4) put(1, -14, 3, Math.PI / 2, 0.92, 14);
      record.yards.push({ x, z, rx, rz, fx, fz });
      // a walled yard, open toward the lane
      const corners = [[-21, -7], [22, -7], [22, 27], [-21, 27]].map(([a, f]) => [x + rx * a + fx * f, z + rz * a + fz * f]);
      for (let k = 0; k < 3; k++) wallLine(record, corners[k], corners[k + 1], k === 2 ? 0.18 : 0);
      // bales stacked behind the barn
      for (let i = 0; i < 7; i++) {
        const a = 20 - (i % 4) * 1.35, f = -1 + Math.floor(i / 4) * 1.5;
        const px = x + rx * a + fx * f, pz = z + rz * a + fz * f;
        record.items[i % 3 === 1 ? 'oldBales' : 'bales'].push({ x: px, y: terrain.height(px, pz) - 0.1 + (i >= 4 ? 0.04 : 0), z: pz, yaw: base + (r(20 + i) - 0.5) * 0.3, sy: 0.93 + r(40 + i) * 0.12, d0: r(30 + i), d1: -0.2 });
      }
      return;
    }
  }

  function planBales(data, record, sample) {
    const CELL = 15;
    for (let j = 0; j < Math.floor(CHUNK_LEN / CELL); j++) {
      for (const sideSign of [-1, 1]) {
        for (let i = 0; i < 9; i++) {
          const r = (k) => hashFloat(data.index * 977 + j, i * 2 + (sideSign > 0 ? 1 : 0), 500 + k);
          // Dropped where the baler happened to be: thick in one corner of a field, none in the next.
          const bunch = hashFloat(Math.floor((data.z0 + j * CELL) / 46), Math.floor(i / 3) + (sideSign > 0 ? 40 : 0), 519);
          if (r(0) > (bunch > 0.68 ? 0.72 : 0.07)) continue;
          const d = sideSign * (14 + (i + 0.15 + r(1) * 0.7) * CELL);
          const z = data.z0 + (j + 0.15 + r(2) * 0.7) * CELL;
          if (Math.abs(d) > 126) continue;
          const x = track.X(z) + d;
          const field = terrain.fieldAt(x, z);
          if (field.kind !== 2 || field.edge < 4 || terrain.biomeAt(z).viaduct > 0.35) continue;
          const row = field.row;
          if (spanNear(z, 10) || townAt(z, 230) || terrain.waterLevelAt(x, z) !== null) continue;
          const y = sample.height(d, z);
          if (Math.abs(sample.height(d + (Math.abs(d) < 122 ? 3 : -3), z) - y) > 0.5) continue;
          if (terrain.forestAt(x, z, y, 0.05, d, terrain.biomeAt(z)) > 0.2) continue;
          // Mostly dropped along the swathe, but some have rolled or been shoved well off it.
          const kind = r(7) < 0.36 ? 'oldBales' : 'bales';
          const askew = r(8) < 0.24 ? (r(9) - 0.5) * 2.6 : (r(3) - 0.5) * 0.75;
          const size = 0.87 + r(10) * 0.24;
          const yaw = -0.23 + (row ? Math.PI / 2 : 0) + askew;
          const horizon = sample.horizon(d, z);
          record.items[kind].push({
            x, y: y - 0.1, z, yaw,
            pitch: (r(11) - 0.5) * 0.07, roll: (r(12) - 0.5) * 0.09,
            sx: size * (0.9 + r(4) * 0.2), sy: size * (0.9 + r(5) * 0.17), sz: size * (0.93 + r(13) * 0.14), d0: r(6), d1: horizon,
          });
          // Some have been pushed up together, waiting for the cart.
          if (r(14) < 0.3) {
            const beside = r(15) < 0.5 ? 1 : -1;
            const ox = Math.sin(yaw + Math.PI / 2) * beside, oz = Math.cos(yaw + Math.PI / 2) * beside;
            const gap = 1.35 + r(16) * 0.5;
            const px = x + ox * gap, pz = z + oz * gap;
            if (pz > data.z0 && pz < data.z0 + CHUNK_LEN) {
              record.items[r(17) < 0.5 ? 'bales' : 'oldBales'].push({
                x: px, y: terrain.height(px, pz) - 0.1, z: pz, yaw: yaw + (r(18) - 0.5) * 0.9,
                sx: size * 0.9, sy: size * (0.82 + r(19) * 0.2), sz: size * 0.92, d0: r(20), d1: horizon,
              });
            }
          }
        }
      }
    }
  }

  /** Walls follow the ground between two points; `gap` leaves an opening in the middle. */
  function wallLine(record, a, b, gap = 0, stats = null) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.round(len / 2.0));
    let prevY = null;
    for (let i = 0; i < n; i++) {
      const t0 = i / n, t1 = (i + 1) / n;
      if (gap && Math.abs((t0 + t1) / 2 - 0.5) < gap / 2) { prevY = null; continue; }
      const x0 = a[0] + (b[0] - a[0]) * t0, z0 = a[1] + (b[1] - a[1]) * t0;
      const x1 = a[0] + (b[0] - a[0]) * t1, z1 = a[1] + (b[1] - a[1]) * t1;
      const y0 = prevY ?? terrain.height(x0, z0, false), y1 = terrain.height(x1, z1, false);
      prevY = y1;
      const dx = x1 - x0, dz = z1 - z0, flat = Math.hypot(dx, dz);
      const key = Math.round(x0 * 3 + z0 * 7);
      record.items.walls.push({
        x: (x0 + x1) / 2, y: (y0 + y1) / 2 - 0.15, z: (z0 + z1) / 2,
        yaw: Math.atan2(dx, dz), pitch: -Math.atan2(y1 - y0, flat), roll: (hashFloat(key, 61) - 0.5) * 0.05,
        sz: Math.hypot(flat, y1 - y0) / 2.02, sy: 0.9 + hashFloat(key, 62) * 0.16, sx: 0.94 + hashFloat(key, 63) * 0.12,
        d0: hashFloat(key, 64), d1: stats?.horizon ?? -0.2,
      });
    }
  }

  function* planWalls(data, record, biome) {
    // upland walls crowd the viaduct valley and the fells by the tunnels; elsewhere they are occasional
    const upland = Math.max(biome.viaduct, biome.tunnel * 0.6);
    const runs = upland > 0.35 ? 7 : hashFloat(data.index, 601) < 0.45 ? 2 : 0;
    const FIELD_ANGLE = -0.23;
    for (let run = 0; run < runs; run++) {
      const r = (k) => hashFloat(data.index, run * 53 + k, 602);
      const sideSign = r(1) < 0.5 ? -1 : 1;
      let d = sideSign * (16 + r(2) * (upland > 0.35 ? 420 : 150));
      let z = data.z0 + r(3) * CHUNK_LEN;
      let x = track.X(z) + d;
      let heading = FIELD_ANGLE + Math.floor(r(4) * 4) * (Math.PI / 2);
      const total = 36 + r(5) * (upland > 0.35 ? 190 : 90);
      const horizon = helpers.horizonTan(x, terrain.height(x, z, false) + 1, z);
      const STEP = 8;
      for (let done = 0; done < total; done += STEP) {
        heading += (hashFloat(data.index * 31 + run, done, 603) - 0.5) * 0.22;
        const nx = x + Math.sin(heading) * STEP, nz = z + Math.cos(heading) * STEP;
        const nd = nx - track.X(nz);
        if (Math.abs(nd) < 13) break;
        const y = terrain.height(x, z, false), ny = terrain.height(nx, nz, false);
        if (Math.abs(ny - y) / STEP > 0.55) break;
        const level = terrain.waterLevelAt(nx, nz);
        if (level !== null && ny < level + 0.5) break;
        if (terrain.townInfluence(nx, nz)) break;
        wallLine(record, [x, z], [nx, nz], 0, { horizon });
        x = nx; z = nz; d = nd;
      }
      yield;
    }
  }

  // ---------------------------------------------------------------- packing
  const lastPack = new THREE.Vector3(1e9, 0, 1e9);
  let pending = 0;          // index of the next ring to re-pack, or rings.length + 1 when all are done
  let anchorZ = 0;
  let wireAnchor = 0;

  const KEYS = ['poles', 'posts', 'rails', 'miles', 'bales', 'oldBales', 'toe', 'walls', 'farm0', 'farm1', 'farm2', 'farm3', 'farm4', 'farm5', 'wires'];

  // Re-packing happens every few seconds for the whole ride, so it works in reused scratch lists: no
  // garbage, no collector pauses.
  const found = [], nearList = [], farList = [];
  const byDistance = (a, b) => a.dist - b.dist;
  // A composed camera take can ask for a stretch of the pole line to be left out of its frame.
  let clearPoles = null;
  const cleared = (z) => clearPoles !== null && z > clearPoles[0] && z < clearPoles[1];

  function gather(kind, camera, reach) {
    found.length = 0;
    for (const record of chunks.values()) {
      const dz = Math.max(record.z0 - 260 - camera.z, camera.z - record.z0 - 460, 0);
      if (dz > reach) continue;
      for (const item of record.items[kind]) {
        if (kind === 'poles' && cleared(item.z)) continue;
        const dx = item.x - camera.x, ddz = (kind === 'wires' ? item.a[2] : item.z) - camera.z;
        const dist = dx * dx + ddz * ddz;
        if (dist < reach * reach) { item.dist = dist; found.push(item); }
      }
    }
    return found;
  }

  function packRing(r, camera) {
    gather(r.kinds, camera, r.far);
    const capacity = (r.nearMesh?.userData.capacity ?? 0) + r.farMesh.userData.capacity;
    if (found.length > capacity || r.nearMesh) found.sort(byDistance);
    nearList.length = farList.length = 0;
    const nearLimit = r.near * r.near;
    const nearCapacity = r.nearMesh?.userData.capacity ?? 0;
    for (const item of found) {
      if (item.dist < nearLimit && nearList.length < nearCapacity) nearList.push(item);
      else if (farList.length < r.farMesh.userData.capacity) farList.push(item);
    }
    for (let k = 0; k < 2; k++) {
      const mesh = k ? r.farMesh : r.nearMesh;
      if (!mesh) continue;
      const list = k ? farList : nearList;
      fillInstances(mesh, list, list.length, anchorZ);
      mesh.visible = list.length > 0;
      mesh.castShadow = r.cast && k === 0;
      origin.anchor(mesh, anchorZ);
    }
  }

  function packWires(camera) {
    found.length = 0;
    for (const record of chunks.values()) {
      for (const span of record.items.wires) {
        if (cleared(span.a[2]) || cleared(span.b[2])) continue;
        const dx = span.a[0] - camera.x, dz = span.a[2] - camera.z;
        const dist = dx * dx + dz * dz;
        if (dist < 420 * 420) { span.dist = dist; found.push(span); }
      }
    }
    found.sort(byDistance);
    const n = Math.min(found.length, WIRE_CAP);
    wireAnchor = anchorZ;
    const A = wireA.array, B = wireB.array;
    for (let i = 0; i < n; i++) {
      const span = found[i], o = i * 4;
      A[o] = span.a[0]; A[o + 1] = span.a[1]; A[o + 2] = span.a[2] - wireAnchor; A[o + 3] = span.sag;
      B[o] = span.b[0]; B[o + 1] = span.b[1]; B[o + 2] = span.b[2] - wireAnchor; B[o + 3] = 0.015;
    }
    wireA.needsUpdate = wireB.needsUpdate = true;
    wireGeometry.instanceCount = n;
    wires.visible = n > 0;
    origin.anchor(wires, wireAnchor);
  }

  let dirty = true;

  return {
    add(data) {
      const items = {};
      for (const key of KEYS) items[key] = [];
      const record = { z0: data.z0, items, ready: false, yards: [] };
      chunks.set(data.index, record);
      // the farm is sited at once, so that its yard can be cleared before anything is planted there
      planFarm(data, record);
      // keep only what the planner needs from the chunk
      const slim = { index: data.index, z0: data.z0, ground: data.ground };
      // small stones must lie on the triangles that are drawn, not on the smooth height they came from
      const drawn = terrainSampler(data);
      const job = (function* job() {
        yield* plan(slim, record, drawn);
        record.ready = true;
        dirty = true;
      })();
      return { job, yards: record.yards };
    },
    remove(index) {
      if (chunks.delete(index)) dirty = true;
    },
    update(frame) {
      const cam = frame.cameraTrue;
      // A cut into or out of such a take re-packs everything on the spot, where the change cannot be seen.
      const recomposed = frame.clearPoles !== clearPoles;
      clearPoles = frame.clearPoles ?? null;
      const urgent = frame.dt === 0 || frame.jumped;
      // Only the poles and their wires change with it, so only they are packed again on the spot.
      if (recomposed && !urgent) {
        packRing(rings[0], lastPack);
        packWires(lastPack);
      }
      if (dirty || urgent || Math.hypot(cam.x - lastPack.x, cam.z - lastPack.z) > 28) {
        if (pending > rings.length || urgent) {
          pending = 0;
          dirty = false;
          lastPack.copy(cam);
          anchorZ = Math.round(cam.z / 512) * 512;
        }
      }
      // one pool per frame keeps the cost of re-packing invisible
      let budget = urgent ? rings.length + 1 : 1;
      while (budget-- > 0 && pending <= rings.length) {
        if (pending === rings.length) packWires(lastPack);
        else packRing(rings[pending], lastPack);
        pending++;
      }
    },
    warmup(on) {
      for (const r of rings) {
        for (const mesh of [r.nearMesh, r.farMesh]) {
          if (!mesh) continue;
          if (on) { mesh.userData.warmCount = mesh.count; mesh.userData.warmCast = mesh.castShadow; mesh.count = Math.max(1, mesh.count); mesh.castShadow = true; }
          else { mesh.count = mesh.userData.warmCount ?? 0; mesh.castShadow = mesh.userData.warmCast ?? false; }
        }
      }
      if (on) { wires.userData.warm = wireGeometry.instanceCount; wireGeometry.instanceCount = Math.max(1, wireGeometry.instanceCount); }
      else wireGeometry.instanceCount = wires.userData.warm ?? 0;
    },
  };
}
