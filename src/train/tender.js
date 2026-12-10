// The six-wheeled tender: outside frames with leaf springs, flared lined tank, crest, heaped coal.
// Local frame as consist.js: origin on the rail head at mid length, +z toward the engine.
import { slab, box, cyl, lathe, toAxis, tube, torus, sphere, rodBetween, surface, polygon, extrudeSide, extrude, ellipsePts } from './geo.js';
import { PAINT, look, lined, ZY, XY, paintBucket, lampBucket } from './livery.js';
import { spokedWheel, axle } from './wheels.js';
import { coalLump } from './cab.js';
import { TENDER_WHEEL_RADIUS } from './consist.js';
import { mulberry32 } from '../core/rng.js';

export const TENDER_AXLES = [2.25, 0, -2.25];
const along = (profile, seg = 36) => toAxis(lathe(profile, seg, { crease: 0.6 }), 'z');

/** Cab firelight falls on the front of the tender. The engine's fire sits 6.26 m ahead of the tender's middle. */
function glowFront(recipe, k = 2.4) {
  const [rough, metal, , clear] = recipe.surf;
  return {
    ...recipe,
    surf: (x, y, z, nx, ny, nz) => {
      const dx = -x, dy = 2.3 - y, dz = 5.4 - z;
      const d2 = dx * dx + dy * dy + dz * dz;
      const facing = Math.max(0, (nx * dx + ny * dy + nz * dz) / (Math.sqrt(d2) || 1));
      return [rough, metal, Math.min(1.1, (k * facing) / (0.6 + d2)), clear];
    },
  };
}

/** Sprung buffer pointing along dir (+1 or -1) from the beam face at z0 to the head face at z1. */
export function buffer(bucket, x, y, z0, z1, painted = PAINT.black) {
  const dir = Math.sign(z1 - z0), len = Math.abs(z1 - z0);
  const put = (part, recipe) => { if (dir < 0) part.ry(Math.PI); bucket.add(part.at(x, y, z0), recipe); };
  put(box(0.34, 0.34, 0.035, 0.015, 1).at(0, 0, 0.018), painted);
  put(along([[0.13, 0.03], [0.104, 0.07], [0.095, len * 0.55], [0.11, len * 0.58], [0.11, len * 0.65], [0.07, len * 0.66]], 18), painted);
  put(cyl(0.06, len * 0.3, 12, 'z').at(0, 0, len * 0.76), PAINT.iron);
  put(along([[0.06, len - 0.07], [0.215, len - 0.062], [0.222, len - 0.046], [0.216, len - 0.036]], 28), PAINT.buffer);
  put(along([[0.216, len - 0.036], [0.19, len - 0.018], [0.116, len - 0.012], [0.112, len - 0.013]], 28), PAINT.buffer);
  put(along([[0.112, len - 0.013], [0.096, len - 0.011], [0, len - 0.009]], 28), PAINT.bufferWorn);
}

export function buildTender(textures) {
  const B = paintBucket();
  const Lm = lampBucket();
  const rect = textures.decals.rects;
  const rand = mulberry32(1904);

  // ------------------------------------------------------------ outside frames, axleboxes, springs
  const outline = [[-3.46, 1.35], [-3.46, 0.98]];
  for (const za of [-2.25, 0, 2.25]) outline.push([za - 0.46, 0.98], [za - 0.27, 0.46], [za + 0.27, 0.46], [za + 0.46, 0.98]);
  outline.push([3.46, 0.98], [3.46, 1.35]);
  const holes = [-1.125, 1.125].map((z) => ellipsePts(z, 1.165, 0.34, 0.095, 20));
  B.pair(extrudeSide(outline, 0.99, 1.045, { holes, bevel: 0.008 }), PAINT.black);
  for (const s of [1, -1]) {
    const put = (part, recipe) => B.add(s > 0 ? part : part.mirrorX(), recipe);
    for (const za of TENDER_AXLES) {
      put(slab(1.04, 1.13, 0.47, 0.78, za - 0.15, za + 0.15, 0.035), PAINT.black);
      put(cyl(0.095, 0.05, 20, 'x').at(1.15, TENDER_WHEEL_RADIUS, za), PAINT.gear);
      put(cyl(0.035, 0.04, 8, 'x').at(1.18, TENDER_WHEEL_RADIUS, za), PAINT.iron);
      // laminated spring standing on the box, its ends shackled to the frame
      for (let k = 0; k < 6; k++) {
        const half = 0.6 - k * 0.07;
        const top = 0.93 - k * 0.026;
        put(surface((u, v) => {
          const z = za - half + 2 * half * u;
          return [1.075 + 0.075 * v, top - 0.13 * (1 - ((z - za) / 0.6) ** 2), z];
        }, 14, 1, () => [0, 1, 0]), PAINT.spring);
        put(surface((u, v) => {
          const z = za - half + 2 * half * u;
          return [1.15, top - 0.13 * (1 - ((z - za) / 0.6) ** 2) - 0.022 * v, z];
        }, 14, 1, () => [1, 0, 0]), PAINT.spring);
      }
      put(slab(1.07, 1.16, 0.74, 0.82, za - 0.07, za + 0.07, 0.012, 1), PAINT.black);
      for (const e of [-0.6, 0.6]) {
        put(rodBetween([1.11, 0.92, za + e], [1.11, 1.1, za + e * 1.03], 0.022, 6), PAINT.black);
        put(slab(1.03, 1.15, 1.07, 1.14, za + e * 1.03 - 0.04, za + e * 1.03 + 0.04, 0.012, 1), PAINT.black);
      }
    }
    // pull rods and brake blocks
    for (const za of TENDER_AXLES) put(extrudeSide([[za - 0.7, 0.86], [za - 0.66, 0.4], [za - 0.76, 0.38], [za - 0.82, 0.84]], 0.72, 0.82, { bevel: 0.012 }), PAINT.gear);
    put(rodBetween([0.78, 0.34, -3.0], [0.78, 0.34, 2.0], 0.018, 5), PAINT.iron);
  }
  B.add(slab(-0.9, 0.9, 0.98, 1.36, -3.4, 3.4), PAINT.matte);

  // ------------------------------------------------------------ footplate and valance
  B.add(slab(-1.31, 1.31, 1.352, 1.43, -3.48, 3.48, 0.012, 1), PAINT.plate);
  B.pair(slab(1.296, 1.32, 1.3, 1.428, -3.47, 3.47), lined(PAINT.black, ZY, 0, 1.364, 3.43, 0.036), lined(PAINT.black, ZY, 0, 1.364, 3.43, 0.036));
  B.add(slab(-1.18, 1.18, 1.43, 1.555, 2.85, 3.62, 0.015, 1), glowFront(PAINT.black));
  B.add(slab(-0.86, 0.86, 1.52, 1.556, 3.55, 4.12, 0.008, 1), glowFront(PAINT.gear, 0.8));

  // ------------------------------------------------------------ tank sides with flared coping
  const sideProfile = [[1.268, 1.43], [1.268, 1.9], [1.268, 2.4], [1.268, 2.6], [1.282, 2.7], [1.315, 2.79], [1.37, 2.855], [1.4, 2.872]];
  const zFront = 3.0, zBack = -3.42;
  const frontCut = (y) => (y > 2.35 ? zFront - 0.34 * Math.min(1, (y - 2.35) / 0.35) : zFront);
  for (const s of [1, -1]) {
    const shell = (off, hint, recipe) => B.add(surface((u, v) => {
      const k = v * (sideProfile.length - 1);
      const i = Math.min(sideProfile.length - 2, Math.floor(k));
      const t = k - i;
      const x = sideProfile[i][0] + (sideProfile[i + 1][0] - sideProfile[i][0]) * t;
      const y = sideProfile[i][1] + (sideProfile[i + 1][1] - sideProfile[i][1]) * t;
      return [s * (x - off), y, zBack + (frontCut(y) - zBack) * u];
    }, 30, sideProfile.length - 1, () => [s * hint, 0, 0]), recipe);
    shell(0, 1, lined(PAINT.green, ZY, -0.24, 2.0, 2.98, 0.47));
    shell(0.04, -1, PAINT.black);
    // coping bead along the top of the flare, round the rear and down the front cut
    const bead = [[s * 1.398, 2.875, zBack + 0.02], [s * 1.398, 2.875, 0], [s * 1.398, 2.875, 2.66], [s * 1.32, 2.78, 2.76], [s * 1.272, 2.6, 2.86], [s * 1.266, 2.4, 3.0], [s * 1.266, 1.45, 3.005]];
    B.add(tube(bead, 0.026, 7, 110), PAINT.black);
    // crest
    const [u0, v0, u1, v1] = rect.crest;
    const half = 0.43;
    B.add(surface((u, v) => [s * 1.2715, 1.585 + 0.86 * v, -0.24 + s * (half - 2 * half * u)], 1, 1, () => [s, 0, 0]),
      look(PAINT.green, { uv: (x, y, z, nx, ny, nz, a, b) => [u0 + (u1 - u0) * a, v0 + (v1 - v0) * b] }));
    // front handrails and the steps to the cab
    B.add(rodBetween([s * 1.285, 1.5, 3.44], [s * 1.285, 2.82, 3.44], 0.022, 8), PAINT.grab);
    B.add(sphere(0.036, 8, 6).at(s * 1.285, 2.84, 3.44), PAINT.agedBrass);
    for (const [zs, zw] of [[3.2, 0.46], [-3.2, 0.42]]) {
      for (const y of [0.5, 0.94]) {
        B.add(slab(s * 1.12, s * 1.39, y, y + 0.038, zs - zw / 2, zs + zw / 2, 0.012, 1), PAINT.plate);
        B.add(slab(s * 1.375, s * 1.396, y - 0.03, y + 0.05, zs - zw / 2, zs + zw / 2), PAINT.red);
      }
      for (const e of [-0.2, 0.2]) B.add(rodBetween([s * 1.22, 1.36, zs + e], [s * 1.28, 0.5, zs + e], 0.022, 6), PAINT.black);
    }
    // front tool lockers beside the coal door
    B.add(slab(s * 0.82, s * 1.23, 1.55, 2.42, 2.5, 3.0, 0.03), glowFront(PAINT.black));
    B.add(slab(s * 0.88, s * 1.17, 2.18, 2.22, 2.995, 3.02, 0.006, 1), glowFront(PAINT.brass));
  }

  // ------------------------------------------------------------ rear of the tank and top deck
  const rear = [[-1.265, 1.43], [1.265, 1.43], [1.265, 2.6], [1.31, 2.78], [1.385, 2.86], [-1.385, 2.86], [-1.31, 2.78], [-1.265, 2.6]];
  B.add(polygon(rear, [], (x, y) => [x, y, zBack], [0, 0, -1]), lined(PAINT.green, XY, 0, 2.02, 1.13, 0.48));
  B.add(polygon(rear, [], (x, y) => [x, y, zBack + 0.04], [0, 0, 1]), PAINT.black);
  B.add(slab(-1.25, 1.25, 2.52, 2.58, zBack, -1.9, 0.01, 1), PAINT.black);
  B.add(slab(-1.25, 1.25, 1.55, 2.54, -1.96, -1.9), PAINT.black);
  B.add(cyl(0.27, 0.16, 28, 'y').at(0, 2.66, -2.75), PAINT.black);
  B.add(cyl(0.3, 0.035, 28, 'y').at(0, 2.75, -2.75), PAINT.black);
  B.add(torus(0.07, 0.016, 6, 16, Math.PI).at(0, 2.77, -2.75), PAINT.brass);
  for (const x of [-0.75, 0.75]) B.add(slab(x - 0.3, x + 0.3, 2.58, 2.82, -2.35, -2.05, 0.06), PAINT.black);
  // ladder up the back
  for (const x of [0.55, 0.85]) B.add(rodBetween([x, 1.42, zBack - 0.07], [x, 2.92, zBack - 0.07], 0.018, 6), PAINT.black);
  for (let k = 0; k < 6; k++) B.add(rodBetween([0.55, 1.55 + k * 0.24, zBack - 0.07], [0.85, 1.55 + k * 0.24, zBack - 0.07], 0.012, 5), PAINT.black);

  // ------------------------------------------------------------ shovelling plate and coal door
  B.add(polygon([[-0.82, 1.55], [0.82, 1.55], [0.82, 2.34], [-0.82, 2.34]], [[[-0.3, 1.56], [-0.3, 1.98], [0.3, 1.98], [0.3, 1.56]]], (x, y) => [x, y, 2.74], [0, 0, 1]), glowFront(PAINT.iron));
  B.add(slab(-0.34, 0.34, 1.98, 2.04, 2.7, 2.78, 0.012, 1), glowFront(PAINT.iron));
  B.add(slab(-0.3, 0.3, 1.55, 1.58, 2.74, 3.06, 0.006, 1), glowFront(PAINT.iron));
  B.add(slab(-0.82, 0.82, 2.3, 2.36, 2.66, 2.76, 0.012, 1), glowFront(PAINT.black));
  B.add(torus(0.17, 0.018, 6, 24).at(-0.62, 2.14, 2.82), glowFront(PAINT.steel));
  B.add(rodBetween([-0.62, 2.14, 2.74], [-0.62, 2.14, 2.82], 0.02, 6), glowFront(PAINT.iron));

  // ------------------------------------------------------------ coal: a dark mound under lumps of four sizes
  const coalTop = (x, z) => {
    const fall = Math.max(0, Math.min(1, (z - 0.9) / 1.75));
    const base = 2.64 - 0.72 * fall * fall;
    const heap = 0.42 * Math.exp(-((z + 0.35) ** 2) / 1.5) + 0.2 * Math.exp(-((z - 1.0) ** 2) / 0.35);
    const across = Math.max(0, 1 - (x / 1.3) ** 2);
    return base + heap * across + 0.06 * Math.sin(x * 4.1 + z * 2.3) * Math.sin(z * 3.7 - x * 1.9);
  };
  // the mound itself is slack and shadow: it only shows in the gaps
  B.add(surface((u, v) => {
    const x = -1.23 + 2.46 * u, z = -1.92 + 4.66 * v;
    return [x, coalTop(x, z) - 0.075 + 0.016 * Math.sin(x * 23.0 + z * 17.0) * Math.sin(z * 29.0 - x * 11.0), z];
  }, 40, 72, () => [0, 1, 0]), { ...PAINT.coal, surf: [0.8, 0, 0, -1], uv: [-1, 0.42] });
  // big lumps first, then the smaller stuff that fills between them: [how many, size, spread, lift]
  const GRADES = [[46, 0.105, 0.04, 0.035], [150, 0.07, 0.024, 0.016], [430, 0.044, 0.016, 0.0], [900, 0.024, 0.01, -0.012]];
  for (const [count, size0, spread, lift] of GRADES) {
    for (let i = 0; i < count; i++) {
      const x = (rand() * 2 - 1) * 1.18;
      const z = -1.87 + rand() * 4.52;
      const size = size0 + (rand() - 0.35) * spread * 1.6;
      const sink = rand();
      const y = coalTop(x, z) - 0.062 + lift + sink * 0.05;
      // lumps lying low are shaded by the ones above them
      const shade = 0.34 + 0.66 * Math.min(1, sink * 1.1 + Math.max(0, lift) * 9);
      const tone = 0.6 + rand() * 0.85;
      const glint = rand() < 0.035;                       // a freshly broken face
      const c = PAINT.coal.color;
      B.add(coalLump(rand, size).at(x, y, z), {
        color: [c[0] * tone, c[1] * tone, c[2] * tone],
        surf: [glint ? 0.24 : 0.4 + rand() * 0.28, 0, 0, -1],
        uv: [-1, shade],
      });
    }
  }
  // a few lumps that have spilled onto the footplate
  for (let i = 0; i < 40; i++) {
    const size = 0.016 + rand() ** 2 * 0.05;
    B.add(coalLump(rand, size).at((rand() - 0.5) * 0.9, 1.568 + size * 0.34, 2.8 + rand() * 0.46), glowFront(PAINT.coal, 1.4));
  }

  // the fireman's shovel resting in the coal
  B.add(rodBetween([0.45, 1.62, 3.2], [0.62, 2.45, 2.45], 0.022, 7), PAINT.timber);
  B.add(extrude([[-0.12, 0], [0.12, 0], [0.1, 0.26], [-0.1, 0.26]], 0.018, { bevel: 0.004 }).rx(0.9).at(0.45, 1.6, 3.2), PAINT.iron);

  // ------------------------------------------------------------ rear buffer beam, buffers, lamp irons
  B.add(slab(-1.33, 1.33, 0.95, 1.33, -3.6, -3.47, 0.012, 1), lined(PAINT.red, XY, 0, 1.14, 1.265, 0.13));
  for (const s of [1, -1]) buffer(B, s * 0.88, 1.08, -3.6, -3.95);
  B.add(slab(-0.05, 0.05, 1.0, 1.16, -3.72, -3.6, 0.02), PAINT.black);
  B.add(tube([[0.35, 1.0, -3.6], [0.37, 1.2, -3.68], [0.42, 1.34, -3.67], [0.48, 1.2, -3.66]], 0.032, 8), PAINT.matte);
  for (const x of [-0.9, 0, 0.9]) B.add(slab(x - 0.025, x + 0.025, 1.35, 1.5, -3.54, -3.51), PAINT.black);

  const wheel = (() => {
    const b = paintBucket();
    for (const side of [1, -1]) spokedWheel(b, { R: TENDER_WHEEL_RADIUS, side, spokes: 11, seg: 40 });
    axle(b);
    return b.build();
  })();

  return { body: B.build(), wheel, lamps: Lm.count ? Lm.build() : null };
}
