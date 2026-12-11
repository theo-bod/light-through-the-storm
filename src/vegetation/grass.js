// Wheat, grass and wildflowers around the camera. A sliding window of the chunks' ground data sits in
// storage buffers; each frame a compute pass walks three rings of world-fixed candidate cells, reads the
// crop masks under each, and appends the survivors to indirect draw lists. Placement depends only on
// world cell coordinates, so nothing swims, and a camera cut is correct on its very first frame.
import * as THREE from 'three/webgpu';
import {
  Fn, If, uniform, uniformArray, storage, attributeArray, instanceIndex, atomicAdd, atomicStore, atomicLoad,
  uint, int, float, vec2, vec3, vec4, positionGeometry, uv, attribute, varyingProperty, transformNormalToView,
  cameraPosition, positionWorld, normalize, dot, length, min, max, mix, smoothstep, fract, floor, sin, cos,
  select, clamp, pow, step, fwidth, texture, cross, hash, abs, bool,
} from 'three/tsl';
import { BladeMaterial } from './shading.js';
import { GRASS_CELLS } from './grass-textures.js';
import * as shapes from './grass-geometry.js';
import { terrainSampler } from './ground.js';
import { createTrample } from '../drive/trample.js';
import { CHUNK_LEN, GROUND_COLS, GROUND_ROWS, GROUND_ROW_STEP, GROUND_HALF_D, SUN_AZIMUTH } from '../world/config.js';

const WINDOW = 8;
const TEXELS = GROUND_COLS * GROUND_ROWS;

// Candidate lattices. Spacings divide 1024 m, so cell identities survive floating-origin shifts.
const RINGS = [
  { spacing: 0.32, grid: 116, inner: [0, 0], outer: [13, 17.5] },
  { spacing: 0.64, grid: 168, inner: [13, 17.5], outer: [43, 52] },
  { spacing: 1.28, grid: 220, inner: [43, 52], outer: [108, 138] },
];
const WHEAT = 0, GRASS = 1, FLOWER = 2;

export function createGrassSystem(ctx, { atlas, wind }) {
  const { renderer, scene, camera, atmosphere, world, LAYER } = ctx;
  const sunU = atmosphere.uniforms;
  const track = world.track;

  // ------------------------------------------------------------------ ground window
  const arrayA = new Float32Array(WINDOW * TEXELS * 4);
  const arrayB = new Float32Array(WINDOW * TEXELS * 4);
  const arrayRow = new Float32Array(WINDOW * GROUND_ROWS);
  const arraySlot = new Float32Array(WINDOW * 4).fill(-1e6);
  const attrA = new THREE.StorageBufferAttribute(arrayA, 4);
  const attrB = new THREE.StorageBufferAttribute(arrayB, 4);
  const attrRow = new THREE.StorageBufferAttribute(arrayRow, 1);
  const attrSlot = new THREE.StorageBufferAttribute(arraySlot, 4);
  const groundA = storage(attrA, 'vec4', WINDOW * TEXELS).toReadOnly();
  const groundB = storage(attrB, 'vec4', WINDOW * TEXELS).toReadOnly();
  const rowX = storage(attrRow, 'float', WINDOW * GROUND_ROWS).toReadOnly();
  const slotInfo = storage(attrSlot, 'vec4', WINDOW).toReadOnly();

  const chunks = new Map();                       // index -> {a, b, rows}
  const inWindow = new Array(WINDOW).fill(null);  // chunk index held by each slot

  function addChunk(data) {
    // Stand the plants on the drawn terrain triangles rather than the analytic height.
    const sample = terrainSampler(data);
    const a = data.ground.data;
    const colD = new Float32Array(GROUND_COLS);
    for (let i = 0; i < GROUND_COLS; i++) colD[i] = -GROUND_HALF_D + i;
    for (let j = 0; j < GROUND_ROWS; j++) {
      const zl = j * GROUND_ROW_STEP;
      for (let i = 0; i < GROUND_COLS; i++) {
        const o = (j * GROUND_COLS + i) * 4;
        a[o] = sample(colD[i], zl);
      }
    }
    const rows = new Float32Array(GROUND_ROWS);
    for (let j = 0; j < GROUND_ROWS; j++) rows[j] = track.X(data.z0 + j * GROUND_ROW_STEP);
    chunks.set(data.index, { a, b: data.ground.albedo, rows });
  }
  function removeChunk(index) {
    chunks.delete(index);
    const slot = ((index % WINDOW) + WINDOW) % WINDOW;
    if (inWindow[slot] === index) {
      inWindow[slot] = null;
      arraySlot[slot * 4] = -1e6;
      attrSlot.needsUpdate = true;
    }
  }
  function upload(slot, index) {
    const c = chunks.get(index);
    arrayA.set(c.a, slot * TEXELS * 4);
    arrayB.set(c.b, slot * TEXELS * 4);
    arrayRow.set(c.rows, slot * GROUND_ROWS);
    attrA.addUpdateRange(slot * TEXELS * 4, TEXELS * 4);
    attrB.addUpdateRange(slot * TEXELS * 4, TEXELS * 4);
    attrRow.addUpdateRange(slot * GROUND_ROWS, GROUND_ROWS);
    attrA.needsUpdate = attrB.needsUpdate = attrRow.needsUpdate = true;
    inWindow[slot] = index;
    arraySlot[slot * 4] = index;
    attrSlot.needsUpdate = true;
  }
  /** Keeps the chunks around the camera resident; `budget` limits uploads per frame. */
  function slide(cameraZ, budget) {
    const centre = Math.floor(cameraZ / CHUNK_LEN);
    let done = 0;
    for (const offset of [0, 1, -1, 2, -2, 3, -3, 4]) {
      const index = centre + offset;
      const slot = ((index % WINDOW) + WINDOW) % WINDOW;
      if (inWindow[slot] === index) continue;
      if (!chunks.has(index)) {
        if (inWindow[slot] !== null) { inWindow[slot] = null; arraySlot[slot * 4] = -1e6; attrSlot.needsUpdate = true; }
        continue;
      }
      if (done >= budget) break;
      upload(slot, index);
      done++;
    }
  }

  // ------------------------------------------------------------------ draw lists
  // bucket: [type, ring, capacity]
  const BUCKETS = [
    { key: 'wheat0', type: WHEAT, ring: 0, cap: 7000 }, { key: 'grass0', type: GRASS, ring: 0, cap: 7000 }, { key: 'flower0', type: FLOWER, ring: 0, cap: 1200 },
    { key: 'wheat1', type: WHEAT, ring: 1, cap: 9000 }, { key: 'grass1', type: GRASS, ring: 1, cap: 9000 }, { key: 'flower1', type: FLOWER, ring: 1, cap: 2400 },
    { key: 'wheat2', type: WHEAT, ring: 2, cap: 9000 }, { key: 'grass2', type: GRASS, ring: 2, cap: 9000 },
  ];
  const offsets = [];
  let total = 0;
  for (const b of BUCKETS) { offsets.push(total); total += b.cap; }
  const NB = BUCKETS.length;
  const records = attributeArray(total * 4, 'vec4');
  const counters = attributeArray(NB, 'uint').toAtomic();
  const bucketInfo = uniformArray(BUCKETS.map((b, i) => new THREE.Vector4(offsets[i], b.cap, 0, 0)), 'vec4');

  // ------------------------------------------------------------------ culling compute
  const planes = uniformArray(Array.from({ length: 6 }, () => new THREE.Vector4()), 'vec4');
  const camPosC = uniform(new THREE.Vector3());
  const camGroundC = uniform(0);
  const zShift = uniform(0);
  const chunkBase = uniform(0, 'int');
  const snaps = RINGS.map(() => uniform(new THREE.Vector2()));
  const originCells = RINGS.map(() => uniform(0));
  const density = uniform(1);
  const noise = texture(ctx.textures.noise);
  const trample = createTrample(total);

  const reset = Fn(() => { atomicStore(counters.element(instanceIndex), uint(0)); })().compute(NB);

  const ringPass = (r) => Fn(() => {
    const ring = RINGS[r];
    const N = uint(ring.grid);
    const half = float(ring.grid / 2);
    const gx = float(instanceIndex.mod(N)).sub(half).add(snaps[r].x).toVar();
    const gz = float(instanceIndex.div(N)).sub(half).add(snaps[r].y).toVar();
    const seed = uint(gx.add(1048576)).mul(uint(7919)).add(uint(gz.add(originCells[r]).add(4194304)).mul(uint(104729))).add(uint(r * 15485863)).toVar();
    const h1 = hash(seed).toVar(), h2 = hash(seed.add(uint(1))).toVar(), h3 = hash(seed.add(uint(2))).toVar();
    const px = gx.add(h1.mul(0.92).add(0.04)).mul(ring.spacing).toVar();
    const pz = gz.add(h2.mul(0.92).add(0.04)).mul(ring.spacing).toVar();
    const flat = length(vec2(px.sub(camPosC.x), pz.sub(camPosC.z))).toVar();
    const dist = length(vec2(flat, max(camPosC.y.sub(camGroundC).sub(2.5), 0))).toVar();
    // Rings hand over to each other by thinning stochastically across the overlap.
    const fadeIn = ring.inner[1] > 0 ? smoothstep(ring.inner[0], ring.inner[1], dist) : float(1);
    const fadeOut = smoothstep(ring.outer[0], ring.outer[1], dist).oneMinus();
    If(h3.lessThan(fadeIn.mul(fadeOut).mul(density)), () => {
      const chunkF = pz.add(zShift).div(CHUNK_LEN).toVar();
      const ci = floor(chunkF).toVar();
      const chunk = int(ci).add(chunkBase).toVar();
      const slot = chunk.bitAnd(int(WINDOW - 1)).toVar();
      If(slotInfo.element(uint(slot)).x.equal(float(chunk)), () => {
        const row = chunkF.sub(ci).mul(CHUNK_LEN / GROUND_ROW_STEP).toVar();
        const r0 = clamp(floor(row), 0, GROUND_ROWS - 2).toVar();
        const fr = row.sub(r0).saturate().toVar();
        const rowBase = uint(slot).mul(uint(GROUND_ROWS)).add(uint(r0));
        const lineX = mix(rowX.element(rowBase), rowX.element(rowBase.add(uint(1))), fr).toVar();
        const lateral = px.sub(lineX).toVar();
        // Never on the track: clumps keep their whole footprint clear of the ballast shoulder.
        If(abs(lateral).greaterThan(3.55).and(abs(lateral).lessThan(GROUND_HALF_D - 1)), () => {
          const col = lateral.add(GROUND_HALF_D).toVar();
          const c0 = floor(col).toVar();
          const fc = col.sub(c0).toVar();
          const texel = uint(slot).mul(uint(TEXELS)).add(uint(r0).mul(uint(GROUND_COLS))).add(uint(c0)).toVar();
          const bi = (buffer) => mix(
            mix(buffer.element(texel), buffer.element(texel.add(uint(1))), fc),
            mix(buffer.element(texel.add(uint(GROUND_COLS))), buffer.element(texel.add(uint(GROUND_COLS + 1))), fc),
            fr,
          );
          const ground = bi(groundA).toVar();
          // The chunk masks ignore steepness, so read it from the heights: bare rock stays bare.
          const h00 = groundA.element(texel).x, h10 = groundA.element(texel.add(uint(1))).x;
          const h01 = groundA.element(texel.add(uint(GROUND_COLS))).x, h11 = groundA.element(texel.add(uint(GROUND_COLS + 1))).x;
          const slope = length(vec2(h10.sub(h00).add(h11.sub(h01)).mul(0.5), h01.sub(h00).add(h11.sub(h10)).mul(0.25)));
          const bare = smoothstep(0.52, 0.8, slope).toVar();
          const albedo = bi(groundB).toVar();
          const kindTint = groundA.element(texel.add(uint(fr.greaterThan(0.5).select(uint(GROUND_COLS), uint(0))))).w;
          const kind = floor(kindTint).toVar();
          const fieldTint = fract(kindTint).toVar();
          const h4 = hash(seed.add(uint(3))).toVar(), h5 = hash(seed.add(uint(4))).toVar(), h6 = hash(seed.add(uint(5))).toVar();
          // Stubble is a dense short pile, not a scatter of lone stalks.
          const stubble = kind.equal(2);
          const wheatShare = ground.y.mul(select(stubble, float(2.65), float(1))).min(1).toVar();
          // A few short, tough tufts creep out into the cinders, so the strip has no ruled edge.
          const creeping = smoothstep(3.55, 3.8, abs(lateral)).mul(smoothstep(4.4, 5.1, abs(lateral)).oneMinus())
            .mul(smoothstep(0.42, 0.7, noise.sample(vec2(px, pz).div(8).add(vec2(0.29, 0.41))).level(0).g));
          const grassShare = max(ground.z, creeping.mul(0.5)).toVar();
          const isWheat = h4.lessThan(wheatShare).toVar();
          const isGrass = isWheat.not().and(h4.lessThan(wheatShare.add(grassShare))).toVar();
          If(isWheat.or(isGrass).and(hash(seed.add(uint(7))).greaterThanEqual(bare)), () => {
            const renderXZ = vec2(px, pz);
            const patchy = noise.sample(renderXZ.div(16)).level(0).toVar();
            const broad = noise.sample(renderXZ.div(64).add(vec2(0.19, 0.53))).level(0).toVar();
            const verge = smoothstep(15, 8, abs(lateral)).toVar();
            // Heights: standing wheat is even, stubble short, meadow tall, pasture grazed with rank tufts.
            const wheatH = select(kind.equal(2), float(0.17), float(0.84).add(broad.g.sub(0.5).mul(0.22)).add(fieldTint.sub(0.5).mul(0.12)));
            // (kind 5, a green leaf crop, stands knee-high and even)
            const meadowH = select(kind.equal(4), float(0.52), select(kind.equal(1), float(0.19), select(kind.equal(5), float(0.36), float(0.27)))).toVar();
            // No rank tufts in cut stubble: from any height they read as straw patches stamped on bare ground.
            const rank = smoothstep(0.52, 0.74, patchy.g).mul(select(kind.equal(2).or(kind.equal(5)), float(0), float(1)));
            meadowH.addAssign(rank.mul(select(kind.equal(1), float(0.12), float(0.24))));
            meadowH.assign(mix(meadowH, float(0.4).add(smoothstep(0.35, 0.75, patchy.r).mul(0.4)), verge));
            // A trimmed shoulder right beside the ballast.
            meadowH.mulAssign(smoothstep(3.4, 5.4, abs(lateral)).mul(0.46).add(0.54));
            // Turf grows in thick patches and thin ones, and no two tufts stand the same height.
            const thick = noise.sample(renderXZ.div(8).add(vec2(0.13, 0.67))).level(0).g;
            meadowH.mulAssign(smoothstep(0.3, 0.72, thick).mul(0.42).add(0.81));
            const height = select(isWheat, wheatH.mul(h5.mul(0.18).add(0.91)), meadowH.mul(h5.mul(h5).mul(0.8).add(0.77))).toVar();
            // Keep blades out of the lens when the camera sits down in the grass.
            const lowCamera = smoothstep(2.6, 1.0, camPosC.y.sub(ground.x));
            height.mulAssign(mix(float(1), smoothstep(0.8, 4.4, flat).mul(0.56).add(0.44), lowCamera));
            if (r === 2) height.mulAssign(smoothstep(104, 140, dist).mul(0.45).oneMinus());
            const centre = vec3(px, ground.x.add(height.mul(0.5)), pz).toVar();
            const reach = float(r === 2 ? 1.35 : r === 1 ? 0.75 : 0.55).add(height.mul(0.5));
            let inside = flat.greaterThan(mix(float(0), float(0.42), lowCamera));
            // Seen from far off, stubble and grazed turf are flat: the terrain carries them better than cards.
            if (r === 2) inside = inside.and(height.greaterThan(select(isWheat, float(0.3), hash(seed.add(uint(8))).mul(0.34).add(0.2))));
            // The stubble's own pile ends well short of the horizon; the ground's drill rows carry on from there.
            if (r > 0) inside = inside.and(kind.notEqual(2).or(dist.lessThan(h5.mul(16).add(24))).or(verge.greaterThan(0.35).and(dist.lessThan(h6.mul(34).add(28)))));
            if (r === 2) {
              const lookingDown = camPosC.y.sub(ground.x).div(max(flat, 1));
              inside = inside.and(isWheat.or(lookingDown.lessThan(h6.mul(0.1).add(0.15))));
            }
            for (let k = 0; k < 6; k++) {
              const pl = planes.element(k);
              inside = inside.and(dot(pl.xyz, centre).add(pl.w).greaterThan(reach.negate()));
            }
            If(inside, () => {
              // Wildflowers gather in drifts, thickest on the verge and in hay meadows.
              const drift = noise.sample(renderXZ.div(32).add(vec2(0.71, 0.11))).level(0).toVar();
              const bloom = smoothstep(0.56, 0.74, drift.g).mul(verge.mul(0.7).add(select(kind.equal(4), float(0.75), float(0.12))));
              // A flower head close to a low lens reads as a flat paper shape, so none grow within a few metres.
              const underLens = mix(float(1), smoothstep(4.5, 9.0, flat), lowCamera);
              const isFlower = isGrass.and(h6.lessThan(bloom.mul(r === 0 ? 0.5 : 0.7).mul(underLens))).and(bool(r < 2));
              const type = select(isWheat, uint(WHEAT), select(isFlower, uint(FLOWER), uint(GRASS)));
              const bucket = (r === 0 ? type : r === 1 ? uint(3).add(type) : uint(6).add(select(isWheat, uint(0), uint(1)))).toVar();
              const info = bucketInfo.element(bucket);
              const k = atomicAdd(counters.element(bucket), uint(1)).toVar();
              If(k.lessThan(uint(info.y)), () => {
                const at = uint(info.x).add(k).mul(uint(4)).toVar();
                const flowerKind = floor(fract(noise.sample(renderXZ.div(64).add(vec2(0.43, 0.87))).level(0).g.mul(5.3).add(hash(seed.add(uint(6))).mul(0.22))).mul(5));
                // Heads ride down among the blades rather than standing clear on top of them.
              const tall = select(isFlower, height.mul(0.82).add(0.05), height);
                records.element(at).assign(vec4(px, ground.x, pz, tall));
                records.element(at.add(uint(1))).assign(vec4(h6, albedo.w, select(isFlower, flowerKind, kind), verge));
                records.element(at.add(uint(2))).assign(vec4(albedo.xyz, fieldTint));
                // Everything that is the same for the whole clump: gust, roll of the wave, broad tone drifts.
                const gust = wind.gustAt(renderXZ);
                const swellPhase = broad.r.mul(7);
                const n256 = noise.sample(renderXZ.div(256)).level(0).r;
                const n32 = noise.sample(renderXZ.div(32)).level(0).g;
                const drifts = n256.sub(0.5).mul(0.42).add(1).mul(n32.sub(0.5).mul(0.36).add(1));
                // Crop: thick and thin places a few metres across. Turf: broad dry patches.
                const dryPatch = noise.sample(renderXZ.div(64).add(vec2(0.81, 0.27))).level(0).g;
                records.element(at.add(uint(3))).assign(vec4(gust, swellPhase, drifts, select(isWheat, thick, dryPatch)));
                trample.record(uint(info.x).add(k), px, pz, h6);
              });
            });
          });
        });
      });
    });
  })().compute(RINGS[r].grid * RINGS[r].grid);

  // ------------------------------------------------------------------ materials
  const offsetU = uniform(0, 'uint').onObjectUpdate(({ object }) => object.userData.offset ?? 0);
  const pixelK = ctx.g(0.0009);
  const vColor = varyingProperty('vec3', 'vGrassColor');
  const vNormal = varyingProperty('vec3', 'vGrassNormal');
  const vInfo = varyingProperty('vec4', 'vGrassInfo');   // horizon, height fraction, part, petal blend
  const vPetal = varyingProperty('vec3', 'vGrassPetal');
  const vUv = varyingProperty('vec2', 'vGrassUv');
  const vMelt = varyingProperty('float', 'vGrassMelt');
  const vDeep = varyingProperty('float', 'vGrassDeep');   // share of the low sun that gets down to this height
  const sunFlat = vec3(Math.sin(SUN_AZIMUTH), 0, Math.cos(SUN_AZIMUTH));

  const lin = (r, g, b) => vec3(r, g, b);

  const vertex = (type, ringIndex) => Fn(() => {
    const at = offsetU.add(instanceIndex).mul(uint(4)).toVar();
    const D = records.element(at.add(uint(3))).toVar();
    const A = records.element(at).toVar();
    const Bi = records.element(at.add(uint(1))).toVar();
    const C = records.element(at.add(uint(2))).toVar();
    const base = A.xyz;
    const H = A.w;
    const rnd = Bi.x;
    const horizon = Bi.y;
    const kind = Bi.z;
    const verge = Bi.w;
    const groundColor = C.xyz;
    const fieldTint = C.w;
    const blade = attribute('aBlade', 'vec4').toVar();
    const t = blade.y.toVar();
    const part = blade.z.toVar();
    const bladeRnd = fract(blade.w.mul(7.13).add(rnd.mul(3.7))).toVar();

    const yaw = fract(rnd.mul(17.31)).mul(6.2832);
    const cs = cos(yaw).toVar(), sn = sin(yaw).toVar();
    const turn = (v) => vec3(v.x.mul(cs).add(v.z.mul(sn)), v.y, v.z.mul(cs).sub(v.x.mul(sn)));
    const spread = fract(rnd.mul(5.77)).mul(0.28).add(0.88);
    const local = positionGeometry.mul(vec3(spread, H, spread));
    const tangent = attribute('aTan', 'vec3');
    const world = turn(local).add(base).toVar();
    // Grass clumps lean and splay each its own way; standing wheat stays upright.
    if (type === GRASS) {
      const heel = fract(rnd.mul(29.17)).mul(6.2832);
      const slump = fract(rnd.mul(43.7)).pow(2).mul(0.55).mul(H).mul(t.mul(t));
      world.x.addAssign(cos(heel).mul(slump));
      world.z.addAssign(sin(heel).mul(slump));
    }

    // Wind: gusts roll across the crop in waves; each stalk adds its own quick flutter.
    const gust = D.x;
    const wave = wind.swell(base.xz, D.y).mul(0.5).add(0.5).toVar();
    const time = wind.uniforms.time;
    const press = gust.mul(wave.mul(0.7).add(0.5));
    const bend = press.mul(0.26).add(0.035).mul(H).mul(wind.uniforms.strength).mul(t.mul(t));
    const flutter = sin(time.mul(4.4).add(bladeRnd.mul(31)).add(t.mul(2.2))).mul(0.016).mul(gust.add(0.35)).mul(t.mul(t));
    world.x.addAssign(wind.uniforms.dir.x.mul(bend).sub(wind.uniforms.dir.y.mul(flutter)));
    world.z.addAssign(wind.uniforms.dir.y.mul(bend).add(wind.uniforms.dir.x.mul(flutter)));
    world.y.subAssign(bend.mul(bend).mul(0.55).div(max(H, 0.12)));
    const pressed = trample.bend(world, base, turn(local), offsetU.add(instanceIndex), t);

    // Turn ribbons and cards to the camera, never letting a blade fall below about one pixel.
    const toCam = cameraPosition.sub(world).toVar();
    const camDist = max(length(toCam), 0.05).toVar();
    const view = toCam.div(camDist);
    const minHalf = camDist.mul(pixelK).toVar();
    const isHead = part.equal(2);
    const along = turn(tangent).add(vec3(0, 1e-4, 0));
    const sideRaw = cross(normalize(along), view);
    const side = sideRaw.div(max(length(sideRaw), 0.05));
    const sign = select(blade.x.greaterThan(0), float(1), select(blade.x.lessThan(0), float(-1), float(0)));
    const halfWidth = abs(blade.x);
    const widened = select(part.equal(0), max(halfWidth, minHalf), halfWidth.mul(max(float(1), minHalf.div(0.016))));
    const own3 = fract(bladeRnd.mul(23.7)).mul(6.2832);
    const cardSide = normalize(mix(side, vec3(cos(own3), 0, sin(own3)).mul(select(dot(vec3(cos(own3), 0, sin(own3)), side).lessThan(0), float(-1), float(1))), 0.55));
    const ribbonOffset = select(part.equal(3), cardSide, side).mul(sign).mul(widened);
    // Flower heads: a billboard tipped to face the sky.
    const facing = normalize(view.add(vec3(0, 1.25, 0)));
    const hx = normalize(cross(vec3(0, 1, 0), facing).add(vec3(1e-4, 0, 0)));
    const hy = cross(facing, hx);
    const grow = max(float(1), minHalf.div(0.012));
    const headOffset = hx.mul(tangent.x).add(hy.mul(tangent.y)).mul(grow);
    world.addAssign(select(isHead, headOffset, ribbonOffset));

    // ---- colour, root dark to tip bright ----
    const tone = bladeRnd.mul(0.42).add(0.8).mul(fract(rnd.mul(11.3)).mul(type === WHEAT ? 0.46 : 0.24).add(type === WHEAT ? 0.74 : 0.88)).toVar();
    // The terrain's own broad drifts of tone, so the crop and the bare ground agree.
    const drifts = D.z;
    const colour = vec3(0).toVar();
    const petalMix = float(0).toVar();
    if (type === WHEAT) {
      const pale = smoothstep(0.4, 0.95, fieldTint);
      const root = lin(0.016, 0.01, 0.0025);
      const straw = mix(lin(0.092, 0.052, 0.009), lin(0.125, 0.074, 0.015), pale);
      const upper = mix(lin(0.235, 0.128, 0.021), lin(0.31, 0.188, 0.04), pale);
      const ear = mix(lin(0.39, 0.212, 0.033), lin(0.49, 0.305, 0.07), pale);
      // Ripeness differs across a field: a few greener stalks among the gold.
      const unripe = smoothstep(0.84, 1.0, bladeRnd);
      colour.assign(mix(root, straw, smoothstep(0.04, 0.46, t)));
      colour.assign(mix(colour, upper, smoothstep(0.46, 0.92, t)));
      if (ringIndex < 2) {
        colour.assign(select(part.equal(1), ear.mul(smoothstep(0.66, 1.12, t).mul(0.46).add(0.66)).mul(sunU.lamps.mul(0.42).oneMinus()), colour));
      } else {
        colour.assign(mix(colour, ear, smoothstep(0.6, 0.86, t)));
      }
      colour.assign(mix(colour, colour.mul(lin(0.72, 0.9, 0.6)), unripe));
      colour.mulAssign(tone.mul(wave.sub(0.5).mul(gust).mul(smoothstep(0.4, 1.0, t)).mul(0.55).add(1)));
      colour.mulAssign(smoothstep(0.3, 0.72, D.w).mul(0.5).add(0.74));
    } else {
      const patchA = D.w;
      const dryness = patchA.sub(0.5).mul(3.3).add(verge.mul(0.42)).add(select(kind.equal(4), float(0.5), float(0)))
        .add(select(kind.equal(1), float(-0.12), float(0.22))).add(bladeRnd.sub(0.5).mul(1.15))
        .sub(select(kind.equal(5), float(1.0), float(0))).saturate();
      const green = mix(lin(0.016, 0.028, 0.0042), lin(0.125, 0.19, 0.03), smoothstep(0.02, 0.9, t));
      const olive = mix(lin(0.034, 0.031, 0.006), lin(0.29, 0.245, 0.048), smoothstep(0.02, 0.9, t));
      const dry = mix(lin(0.075, 0.046, 0.012), lin(0.58, 0.41, 0.135), smoothstep(0.0, 0.86, t));
      colour.assign(mix(green, olive, smoothstep(0.1, 0.52, dryness)));
      colour.assign(mix(colour, dry, smoothstep(0.52, 0.9, dryness)));
      // Take the hue of the land underneath: heath stays brown, meadow stays olive.
      colour.assign(mix(colour, groundColor.mul(smoothstep(0.0, 0.9, t).mul(1.5).add(0.25)), select(kind.equal(1), float(0.42), float(0.24))));
      const headColour = mix(lin(0.52, 0.36, 0.13), lin(0.24, 0.11, 0.05), step(0.72, bladeRnd));
      colour.assign(select(part.equal(1), headColour, colour));
      colour.mulAssign(select(part.equal(1), sunU.lamps.mul(0.58).oneMinus(), float(1)));
      colour.mulAssign(tone);
      if (type === FLOWER) {
        const leafGreen = mix(lin(0.02, 0.035, 0.005), lin(0.11, 0.165, 0.028), t);
        colour.assign(leafGreen.mul(tone));
        // 0 oxeye daisy, 1 hawkbit, 2 poppy, 3 scabious, 4 ragwort
        const petals = select(kind.equal(0), lin(0.54, 0.52, 0.44), select(kind.equal(1), lin(0.6, 0.38, 0.03),
          select(kind.equal(2), lin(0.3, 0.03, 0.012), select(kind.equal(3), lin(0.17, 0.11, 0.3), lin(0.54, 0.33, 0.022)))));
        // As the light goes, colour goes out of the petals first: by dusk they are dim grey-mauve shapes.
        const grey = vec3(dot(petals, vec3(0.3, 0.55, 0.15)));
        vPetal.assign(mix(petals, grey.mul(vec3(0.92, 0.9, 1.05)), sunU.lamps.mul(0.72)).mul(bladeRnd.mul(0.3).add(0.82)).mul(sunU.lamps.mul(0.62).oneMinus()));
        petalMix.assign(select(isHead, float(1), float(0)));
      }
    }
    colour.mulAssign(drifts.mul(0.65).add(0.35));
    if (ringIndex === 2) colour.mulAssign(0.86);
    // Cut stubble is nearly the colour of its field, with only a little relief of its own.
    colour.assign(mix(colour, groundColor.mul(drifts).mul(t.mul(0.75).add(0.5)), select(kind.equal(2).and(float(type).lessThan(1.5)), float(0.6), float(0))));
    // Far away the blades melt into the colour of the ground they stand on, so no ring edge shows.
    const melt = smoothstep(34, 122, camDist).toVar();
    // Looking down on turf, each blade is a thin stroke over the soil: blend those into it much sooner.
    if (type === GRASS) {
      const lookDown = smoothstep(0.1, 0.45, view.y).mul(smoothstep(14, 34, camDist));
      melt.assign(max(melt, lookDown.mul(0.82)));
    }
    colour.assign(mix(colour, groundColor.mul(drifts).mul(t.mul(0.46).add(type === GRASS ? 0.74 : 0.62)), melt.mul(0.92)));
    // Looking toward the sun the lens sees the shaded sides and the dark foot of the crop; with the sun
    // behind, every stalk shows its lit face, so the shade all but goes and the ears are a paler gold.
    const against = smoothstep(-0.35, 0.55, dot(normalize(toCam.xz.negate().add(vec2(1e-4, 0))), sunFlat.xz));
    if (type === WHEAT) colour.mulAssign(against.oneMinus().mul(0.26).add(1));
    // Nothing is lost once the blades melt into the bare ground far off, or once the lamps are lit.
    const up01 = t.saturate();
    const inCrop = type === WHEAT ? mix(smoothstep(0.3, 0.92, up01).mul(0.84).add(0.16), float(0.86), melt)
      : mix(smoothstep(0.05, 0.7, up01).mul(0.62).add(0.38), float(1), melt);
    vDeep.assign(mix(mix(inCrop.mul(0.4).add(0.66), inCrop, against), float(1), sunU.lamps));
    vColor.assign(trample.shade(colour, pressed));
    vMelt.assign(melt);

    // Light like a standing crop: mostly from above, leaning to catch the low sun.
    const jitter = vec3(bladeRnd.sub(0.5), 0, fract(bladeRnd.mul(13.7)).sub(0.5)).mul(0.55);
    const flatView = vec3(view.x, 0, view.z);
    vNormal.assign(normalize(vec3(0, 0.9, 0).add(sunFlat.mul(0.55)).add(flatView.mul(0.22)).add(jitter)));
    const cell = select(isHead, vec2(kind.equal(4).select(float(1), kind).mul(128 / 1024), 0), vec2(0));
    vUv.assign(uv().add(cell));
    vInfo.assign(vec4(horizon, t, part, petalMix));
    return world;
  })();

  const horizonOf = () => ctx.horizonVisibility(vInfo.x, atmosphere);

  function material(type, ringIndex, alpha) {
    const m = new BladeMaterial({ side: THREE.DoubleSide, roughness: 0.92, metalness: 0 });
    m.positionNode = vertex(type, ringIndex);
    let surface = vColor;
    if (alpha) {
      const sample = texture(atlas, vUv);
      surface = Fn(() => {
        const tx = sample.toVar();
        const shade = tx.r.mul(0.95).add(0.34);
        const col = vColor.mul(shade).toVar();
        if (type === WHEAT) {
          // Plump grain reads darker and browner; the fine awns (mask 0.8) stay pale straw.
          const grain = smoothstep(0.86, 0.98, tx.g);
          col.mulAssign(mix(vec3(1), vec3(0.84, 0.76, 0.66), grain));
        }
        if (type === FLOWER) {
          const petal = vPetal.mul(tx.r.mul(0.75).add(0.35));
          const heart = lin(0.62, 0.36, 0.015).mul(tx.r.add(0.2));
          col.assign(mix(col, mix(petal, heart, tx.b), vInfo.w));
        }
        return col;
      })();
      const sharp = sample.a.sub(0.4).div(max(fwidth(sample.a), 0.03)).add(0.5).saturate();
      m.colorNode = vec4(surface, sharp);
      m.alphaTest = 0.5;
      m.alphaToCoverage = true;
    } else {
      m.colorNode = surface;
    }
    m.normalNode = transformNormalToView(normalize(vNormal));
    const lift = vInfo.y.saturate();
    // The crop shades its own feet.
    const floorAo = type === WHEAT ? 0.28 : 0.46;
    m.aoNode = mix(smoothstep(0.0, 0.75, lift).mul(1 - floorAo).add(floorAo), float(1), vMelt);
    let glow = pow(lift, 2.0).mul(type === WHEAT ? 0.4 : 0.5);
    if (type === WHEAT && alpha) {
      const mask = texture(atlas, vUv).g;
      const awn = smoothstep(0.62, 0.74, mask).mul(smoothstep(0.86, 0.96, mask).oneMinus());
      // The whiskers carry the light; the plump grain between them lets far less through, so a sunlit
      // field keeps its grain instead of burning out into one pale sheet.
      glow = glow.mul(awn.mul(2.3).add(0.46));
    }
    // Translucency, rim and sky fill fade out with the melt: the bare terrain has none of them.
    const own = vMelt.mul(0.86).oneMinus();
    // The sky over the crop, warmed by the light the sunlit crop all round throws back: a shaded patch
    // stays the same golden wheat, only dimmer.
    const sky = mix(sunU.mid, sunU.zenith, 0.2).mul(0.5).add(sunU.horizonSun.mul(sunU.sunVisible.mul(0.1).add(0.1))).add(sunU.bounce.mul(1.4))
      .mul(sunU.groundFill);
    // The light that shines through a blade is the low sun's. After dark the only lamp ahead is the
    // headlight, which would light every near seed head up like a paper cut-out.
    const into = pow(dot(normalize(positionWorld.sub(cameraPosition)), sunU.sunDir).saturate(), 4);
    const bloomDim = type === FLOWER ? vInfo.w.mul(0.75).oneMinus() : float(1);
    const rim = surface.mul(vec3(1.7, 1.28, 0.46)).mul(sunU.sunVisible.mul(0.2))
      .mul(into).mul(pow(lift, 2.6)).mul(ringIndex === 2 ? 0.16 : 0.4)
      .mul(smoothstep(0.2, 0.03, sunU.sunDir.y).mul(1.5).add(1))      // the lower the sun, the hotter the tips
      .mul(own).mul(bloomDim);
    m.thin = { transmit: surface.mul(vec3(1.35, 1.12, 0.5)).mul(glow).mul(own).mul(sunU.lamps.mul(0.78).oneMinus()), wrap: 0.24, sky, rim, depth: vDeep, fill: sunU.groundFill.mul(0.5).add(0.5) };
    m.emissiveNode = surface.mul(mix(sunU.mid, sunU.horizonSun, sunU.sunVisible.mul(0.45))).mul(0.2).mul(lift.mul(0.8).add(0.2))
      .mul(bloomDim).mul(own).mul(sunU.groundFill);
    m.receivedShadowPositionNode = positionWorld.add(vec3(0, 0.07, 0));
    m.userData.horizonNode = horizonOf();
    return m;
  }

  // ------------------------------------------------------------------ meshes
  const wn = shapes.wheatNear(), gn = shapes.grassNear();
  const draws = [
    { bucket: 0, geometry: wn.stems, material: material(WHEAT, 0, false), order: 1 },
    { bucket: 0, geometry: wn.heads, material: material(WHEAT, 0, true), order: 2 },
    { bucket: 1, geometry: gn.stems, material: null, order: 1, from: [GRASS, 0, false] },
    { bucket: 1, geometry: gn.heads, material: null, order: 2, from: [GRASS, 0, true] },
    { bucket: 2, geometry: shapes.flowers(53, { count: 9, radius: 0.22, head: 0.027, leaves: 8 }), material: material(FLOWER, 0, true), order: 2 },
    { bucket: 3, geometry: shapes.wheatMid(), material: material(WHEAT, 1, true), order: 3 },
    { bucket: 4, geometry: shapes.grassMid(), material: material(GRASS, 1, true), order: 3 },
    { bucket: 5, geometry: shapes.flowers(59, { count: 8, radius: 0.34, head: 0.038, leaves: 4 }), material: material(FLOWER, 1, true), order: 3 },
    { bucket: 6, geometry: shapes.wheatFar(), material: material(WHEAT, 2, true), order: 4 },
    { bucket: 7, geometry: shapes.grassFar(), material: material(GRASS, 2, true), order: 4 },
  ];
  for (const d of draws) if (!d.material) d.material = material(...d.from);

  const args = new Uint32Array(draws.length * 5);
  draws.forEach((d, i) => { args[i * 5] = d.geometry.index.count; });
  const indirect = new THREE.IndirectStorageBufferAttribute(args, 5);
  const argsNode = storage(indirect, 'uint', draws.length * 5);
  const drawInfo = uniformArray(draws.map((d) => new THREE.Vector4(d.bucket, BUCKETS[d.bucket].cap, 0, 0)), 'vec4');
  const finalize = Fn(() => {
    const info = drawInfo.element(instanceIndex);
    const count = atomicLoad(counters.element(uint(info.x))).toVar();
    argsNode.element(instanceIndex.mul(5).add(1)).assign(min(count, uint(info.y)));
  })().compute(draws.length);

  draws.forEach((d, i) => {
    const geometry = d.geometry;
    geometry.setIndirect(indirect, i * 20);
    const mesh = new THREE.Mesh(geometry, d.material);
    mesh.name = `veg-grass-${BUCKETS[d.bucket].key}`;
    mesh.userData.offset = offsets[d.bucket];
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.layers.set(LAYER.NO_REFLECT);
    mesh.renderOrder = d.order;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    scene.add(mesh);
  });

  const passes = [trample.stamp, reset, ringPass(0), ringPass(1), ringPass(2), finalize];

  // ------------------------------------------------------------------ per frame
  const matrix = new THREE.Matrix4();
  const frustum = new THREE.Frustum();
  const size = new THREE.Vector2();
  let first = true;

  function update(frame) {
    slide(frame.cameraTrue.z, first || frame.jumped ? WINDOW : 1);
    first = false;
    camera.updateMatrixWorld();
    matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(matrix, camera.coordinateSystem, camera.reversedDepth);
    frustum.planes.forEach((p, i) => planes.array[i].set(p.normal.x, p.normal.y, p.normal.z, p.constant));
    camPosC.value.copy(camera.position);
    trample.sync(frame);
    const cz = frame.cameraTrue.z;
    camGroundC.value = world.terrain.height(frame.cameraTrue.x, cz, false);
    zShift.value = ((frame.originZ % CHUNK_LEN) + CHUNK_LEN) % CHUNK_LEN;
    chunkBase.value = Math.floor(frame.originZ / CHUNK_LEN);
    RINGS.forEach((ring, i) => {
      snaps[i].value.set(Math.floor(camera.position.x / ring.spacing), Math.floor(camera.position.z / ring.spacing));
      originCells[i].value = Math.round(frame.originZ / ring.spacing);
    });
    renderer.getDrawingBufferSize(size);
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    // Blades are kept about a pixel wide as the viewer sees it: a supersampled film frame (renderer.captureScale)
    // would otherwise halve that floor and thin the distant crop compared with the live ride.
    pixelK.value = (tanHalf * 2 * 0.52) / Math.max(1, size.y / (renderer.captureScale ?? 1));
    renderer.compute(passes);
  }

  return {
    update, addChunk, removeChunk,
    density,
    jumped() { first = true; },
    async readCounts() {
      const u = new Uint32Array(await renderer.getArrayBufferAsync(indirect));
      const out = { triangles: 0, instances: {} };
      draws.forEach((d, i) => {
        const n = u[i * 5 + 1];
        out.triangles += (n * d.geometry.index.count) / 3;
        out.instances[`${BUCKETS[d.bucket].key}-${i}`] = n;
      });
      return out;
    },
  };
}
