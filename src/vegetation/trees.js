import {knobs} from '../look.js';
import {laneLight,plantLight,laneOrigin} from '../render/lane.js';
// Every loaded tree lives in one storage buffer (one fixed slot per chunk). A compute pass culls them each
// frame into per-prototype, per-LOD lists drawn indirectly: detailed near, merged mid, impostors to the
// horizon, plus separate caster lists for each shadow cascade, so trees outside the view that throw long
// shadows into it are still drawn into the shadow maps. Instantly right after a camera cut.
import * as THREE from 'three/webgpu';
import {
  Fn, If, uniform, uniformArray, storage, attributeArray, instanceIndex, atomicAdd, atomicStore, atomicLoad,
  uint, float, vec2, vec3, vec4, positionGeometry, normalGeometry, uv, attribute, varyingProperty,
  transformNormalToView, cameraPosition, positionWorld, positionView, normalWorld, normalize, dot, length, min, max,
  mix, smoothstep, fract, floor, sin, cos, atan, select, clamp, pow, step, fwidth, texture, abs,
} from 'three/tsl';
import {woodScan,woodNR} from '../render/finish.js';
import { cross as barkCross } from 'three/tsl';
import { ThinMaterial } from './shading.js';
import { PALETTES, SPECIES_PROTOS } from './palette.js';
import { VIEWS } from './impostor.js';
import { SUN_AZIMUTH } from '../world/config.js';
import { terrainSampler } from './ground.js';

export const SLOTS = 48;
export const SLOT_CAP = 6144;
const NEAR_FADE = (globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true)?[17,26]:[47,58];
const MID_SWITCH = (globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true)?[58,88]:[186,239];
const MID_SPLIT = (globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true)?45:96;
const FAR_SPLITS = [430, 1050];
const FAR_MAX = (globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true)?1450:2900;
// Past this range (metres) a third of the impostors are dropped and the rest drawn wider: same canopy,
// less overdraw, and the haze hides the difference.
const THIN_FROM = (globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true)?460:1470;
const LATERAL_BIAS = 2600;
const SHADOW_LAYER = 10;
// Camera rigs only test the terrain for a clear view, so crowns that would wall off a shot are grown
// lower. The rule is fixed at the moment of the cut: no tree ever changes height while on screen.
//   radial (static cameras): crown tops stay below a line dropping `below` fields of view under the axis.
//   chase (the drone): between the line and the camera's side offset, tops stay under the sight plane to
//   the train. It depends only on how far a tree stands from the track, so forward flight changes nothing.
const CLEARANCE = {
  bridge: { mode: 1, reach: 190, below: 0.22, lift: 0 },
  trackside: { mode: 1, reach: 8.5, below: -0.1, lift: 0.6 },
  drone: { mode: 2, reach: 520 },
};
// View-depth slices covered by the four shadow cascades, widened by the cross-fade margins.
const SLICES = [[0, 19], [15, 68], [56, 218], [180, 660]];

export function createTreeSystem(ctx, { protos, foliage, bark, impostors, wind }) {
  const { renderer, scene, camera, atmosphere, world, LAYER } = ctx;
  const sunU = atmosphere.uniforms;
  const nP = protos.length;

  // ------------------------------------------------------------------ buffers
  const treeArray = new Float32Array(SLOTS * SLOT_CAP * 8);
  const treeAttr = new THREE.StorageBufferAttribute(treeArray, 4);
  const trees = storage(treeAttr, 'vec4', SLOTS * SLOT_CAP * 2).toReadOnly();
  const slotArray = new Float32Array(SLOTS * 4);
  const slotAttr = new THREE.StorageBufferAttribute(slotArray, 4);
  const slots = storage(slotAttr, 'vec4', SLOTS).toReadOnly();

  // buckets: near[nP], mid[2][nP], far[3], shadow cascades c0..c3 [nP each]
  const caps = [];
  for (let p = 0; p < nP; p++) caps.push(420);
  for (let p = 0; p < nP; p++) caps.push(900);
  for (let p = 0; p < nP; p++) caps.push(1400);
  caps.push(14000, 22000, 30000);
  for (let p = 0; p < nP; p++) caps.push(220);
  for (let p = 0; p < nP; p++) caps.push(520);
  for (let p = 0; p < nP; p++) caps.push(1200);
  for (let p = 0; p < nP; p++) caps.push(3600);
  const NB = caps.length;
  const offsets = [];
  let total = 0;
  for (const c of caps) { offsets.push(total); total += c; }
  const B_NEAR = 0, B_MID = nP, B_FAR = 3 * nP, B_SHADOW = 3 * nP + 3;

  const bucketInfo = uniformArray(caps.map((c, i) => new THREE.Vector4(offsets[i], c, 0, 0)), 'vec4');
  const visible = attributeArray(total, 'uint');
  const counters = attributeArray(NB, 'uint').toAtomic();

  const dims = uniformArray(protos.map((p, i) => new THREE.Vector4(p.height, p.radius, 0, PALETTES[i].autumn)), 'vec4');
  const frames = uniformArray(impostors.frames.map((f) => new THREE.Vector4(f.halfW, f.halfH, f.centreY, 0)), 'vec4');
  const paletteValues = [];
  for (const p of PALETTES) {
    for (const c of p.pairs) paletteValues.push(new THREE.Vector4(c[0], c[1], c[2], 0));
    paletteValues.push(new THREE.Vector4(p.bark[0], p.bark[1], p.bark[2], 0));
  }
  const palette = uniformArray(paletteValues, 'vec4');

  // ------------------------------------------------------------------ culling compute
  const planes = uniformArray(Array.from({ length: 6 }, () => new THREE.Vector4()), 'vec4');
  const cascades = uniformArray(Array.from({ length: 4 }, () => new THREE.Vector4()), 'vec4');
  const camPosC = uniform(new THREE.Vector3());
  const lodScaleC = uniform(1);
  const sunDirC = uniform(new THREE.Vector3(0, 1, 0));
  const sunSlopeC = uniform(0.2);
  // The rule that keeps a viewpoint open (see CLEARANCE). A: camera x, render z, sight slope, eye height.
  // B: mode, reach in metres, camera's offset from the line, rail height.
  const clearA = ctx.g(new THREE.Vector4(0, 0, 0, 0));
  const clearB = ctx.g(new THREE.Vector4(0, 0, 1, 0));

  const append = (bucket, id) => {
    const info = bucketInfo.element(bucket);
    const k = atomicAdd(counters.element(bucket), uint(1)).toVar();
    If(k.lessThan(uint(info.y)), () => {
      visible.element(uint(info.x).add(k)).assign(id);
    });
  };

  const reset = Fn(() => { atomicStore(counters.element(instanceIndex), uint(0)); })().compute(NB);

  const cull = Fn(() => {
    const id = instanceIndex;
    const slot = slots.element(id.div(uint(SLOT_CAP)));
    If(id.mod(uint(SLOT_CAP)).lessThan(uint(slot.y)), () => {
      const a = trees.element(id.mul(2)).toVar();
      const b = trees.element(id.mul(2).add(1)).toVar();
      const proto = uint(floor(b.z)).toVar();
      const dim = dims.element(proto);
      const H = dim.x.mul(a.w).toVar();
      const R = dim.y.mul(a.w);
      const centre = vec3(a.x, a.y.add(H.mul(0.5)), a.z.add(slot.x)).toVar();
      const radius = length(vec2(H.mul(0.5), R)).add(0.5).toVar();
      const dist = length(centre.sub(camPosC)).toVar();
      const hero=abs(centre.z.add(laneOrigin).sub(1787)).lessThan(.05);
      const lodDist=dist.mul(lodScaleC).mul(select(hero,float(.36),float(1))).toVar();
      let inside = dist.lessThan(FAR_MAX);
      for (let k = 0; k < 6; k++) {
        const pl = planes.element(k);
        inside = inside.and(dot(pl.xyz, centre).add(pl.w).greaterThan(radius.negate()));
      }
      If(inside, () => {
        If(lodDist.lessThan(NEAR_FADE[1]), () => { append(uint(B_NEAR).add(proto), id); });
        // The step down to impostors happens at a different distance for every tree.
        const swap = fract(fract(b.z).mul(41.7)).mul(MID_SWITCH[1] - MID_SWITCH[0]).add(MID_SWITCH[0]);
        If(lodDist.greaterThan(NEAR_FADE[0]).and(lodDist.lessThan(swap)), () => {
          const band = select(lodDist.lessThan(MID_SPLIT), uint(0), uint(1));
          append(uint(B_MID).add(band.mul(uint(nP))).add(proto), id);
        });
        const kept = lodDist.lessThan(fract(fract(b.z).mul(17.9)).mul(500).add(THIN_FROM)).or(fract(fract(b.z).mul(63.3)).greaterThan(0.34));
        If(lodDist.greaterThanEqual(swap).and(kept), () => {
          const band = select(lodDist.lessThan(FAR_SPLITS[0]), uint(0), select(lodDist.lessThan(FAR_SPLITS[1]), uint(1), uint(2)));
          append(uint(B_FAR).add(band), id);
        });
      });
      // Casters: sweep the crown away from the sun and keep it if that streak touches the cascade.
      if(!(globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true))If(dist.lessThan(960), () => {
        const away = sunDirC.negate();
        const streak = min(H.div(sunSlopeC), 520).toVar();
        for (let c = 0; c < 4; c++) {
          const sphere = cascades.element(c);
          const t = clamp(dot(sphere.xyz.sub(centre), away), 0, streak);
          const gap = length(sphere.xyz.sub(centre.add(away.mul(t))));
          If(gap.lessThan(sphere.w.add(radius)), () => {
            append(uint(B_SHADOW + c * nP).add(proto), id);
          });
        }
      });
    });
  })().compute(SLOTS * SLOT_CAP);

  // ------------------------------------------------------------------ vertex helpers
  const offsetU = uniform(0, 'uint').onObjectUpdate(({ object }) => object.userData.offset ?? 0);
  const lodScaleV = ctx.g(1);
  const noise = texture(ctx.textures.noise);

  const vN = varyingProperty('vec3', 'vTreeN');
  const vColA = varyingProperty('vec3', 'vTreeColA');
  const vColB = varyingProperty('vec3', 'vTreeColB');
  const vBark = varyingProperty('vec3', 'vTreeBark');
  const vData = varyingProperty('vec4', 'vTreeData');
  const vAux = varyingProperty('vec2', 'vTreeAux');     // horizon tangent, mirrored (impostors)
  const vHue = varyingProperty('vec2', 'vTreeHue');
  const vUvA = varyingProperty('vec2', 'vTreeUvA');
  const vYaw = varyingProperty('vec2', 'vTreeYaw');
  const vCrown = varyingProperty('vec4', 'vTreeCrown'); // far crown: across (-1..1), height share, species group, how far

  /** 1 for trees in the foreground of a wide static view (the viaduct shot), which holds reach 190. */
  const wideView = (base) => step(0.5, clearB.x).mul(step(clearB.x, 1.5)).mul(step(100, clearB.y))
    .mul(smoothstep(230, 170, length(base.xz.sub(clearA.xy))));

  const readInstance = () => {
    const idx = visible.element(offsetU.add(instanceIndex)).toVar();
    const a = trees.element(idx.mul(2)).toVar();
    const b = trees.element(idx.mul(2).add(1)).toVar();
    const slot = slots.element(idx.div(uint(SLOT_CAP)));
    const base = vec3(a.x, a.y, a.z.add(slot.x)).toVar();
    const proto = uint(floor(b.z)).toVar();
    const rnd = fract(b.z).div(0.99).toVar();
    const widthJitter = fract(rnd.mul(7.31)).mul(0.24).add(0.88).toVar();
    // b.x packs the offset from the line (half metres) with the yaw.
    const packed = floor(b.x.div(8)).toVar();
    const yaw = b.x.sub(packed.mul(8));
    const lateral = packed.mul(0.5).sub(LATERAL_BIAS);
    // A tree that would wall off the view grows only as high as the sight line allows, so the ground in
    // front of a viewpoint stays wooded with young growth. The shadow casters follow the same rule.
    const H = dims.element(proto).x.mul(a.w);
    const level = length(base.xz.sub(clearA.xy));
    const radialTop = clearA.w.add(level.mul(clearA.z));
    const across = lateral.div(clearB.z);                      // 0 on the line, 1 level with the camera
    // (kept well under the lens's line to the wheels, so no crown ever stands across the running gear)
    const planeTop = clearB.w.add(1.2).add(clearA.w.sub(clearB.w).sub(1.5).mul(across.saturate()).mul(0.72));
    const inBand = smoothstep(-0.25, 0.0, across).mul(smoothstep(abs(clearB.z).add(10), abs(clearB.z).add(16), abs(lateral)).oneMinus());
    const chase = clearB.x.greaterThan(1.5);
    // The camera looks down, so a crown just under the drone's own flight line still fills the bottom of
    // the frame. In that strip (again by distance from the track only) tops stay well below the lens.
    const underLens = smoothstep(abs(clearB.z).sub(26), abs(clearB.z).sub(17), abs(lateral));
    const chaseTop = mix(planeTop, planeTop.min(clearB.w.add(clearA.w.sub(clearB.w).mul(0.34).max(2.8))), underLens);
    const allowed = select(chase, chaseTop, radialTop).sub(base.y);
    const weight = clearB.y.sub(level).div(select(chase, float(90), float(24))).saturate()
      .mul(select(chase, inBand, float(1))).mul(step(0.5, clearB.x));
    const shrink = mix(float(1), allowed.div(max(H, 0.1)).clamp(0.16, 1), weight);
    // The trees right under a long viewpoint are seen as a row of crowns: give them very unlike heights.
    const uneven = fract(rnd.mul(23.17)).mul(0.58).add(0.64);
    const scale = a.w.mul(shrink).mul(mix(float(1), uneven, wideView(base).mul(weight.greaterThan(0.01).select(float(0.45), float(1))))).toVar();
    return { a, b, base, proto, rnd, widthJitter: widthJitter.mul(shrink.oneMinus().mul(1.3).add(1)), scale, yaw, tint: b.y, horizon: b.w };
  };

  /** 0 while a tree is drawn in full detail, rising to 1 across the hand-over to the merged mid mesh. */
  const handOver = (inst) => {
    const dim = dims.element(inst.proto);
    const centre = inst.base.add(vec3(0, dim.x.mul(inst.scale).mul(0.5), 0));
    return smoothstep(NEAR_FADE[0], NEAR_FADE[1], length(centre.sub(cameraPosition)).mul(lodScaleV).mul(select(abs(centre.z.add(laneOrigin).sub(1787)).lessThan(.05),float(.36),float(1))));
  };

  const instanceColours = (inst) => {
    const first = inst.proto.mul(uint(9));
    const pick = (k) => palette.element(first.add(uint(k))).xyz;
    // (the same goes for the yellowest tints of birch and poplar there)
    const tone = inst.tint.mul(wideView(inst.base).mul(0.62).oneMinus());
    const t1 = smoothstep(0.0, 0.55, tone);
    const t2 = smoothstep(0.55, 1.0, tone);
    const A = mix(mix(pick(0), pick(2), t1), pick(4), t2);
    const Bc = mix(mix(pick(1), pick(3), t1), pick(5), t2);
    // No blazing autumn crown in the foreground of a wide view: at the edge of the frame it reads as a card.
    const autumn = fract(inst.rnd.mul(13.71)).lessThan(dims.element(inst.proto).w.mul(wideView(inst.base).oneMinus()));
    // Broad drifts of tone across whole stands, so distant woodland reads as many trees, not one paint.
    const drift = noise.sample(inst.base.xz.add(vec2(0,laneOrigin)).div(211)).level(0);
    const drift2 = noise.sample(inst.base.xz.add(vec2(0,laneOrigin)).div(49).add(vec2(0.31, 0.12))).level(0);
    const bright = fract(inst.rnd.mul(29.37)).mul(0.34).add(0.82).mul(drift.g.sub(0.5).mul(0.7).add(drift2.r.sub(0.5).mul(0.45)).add(1));
    const warm = vec3(1).add(vec3(0.3, 0.1, -0.12).mul(drift.r.sub(0.5)));
    // Under the wide view the leaves are turned toward olive: a yellow crown cut by the frame reads as a card.
    const olive = wideView(inst.base);
    const lighter = mix(Bc, vec3(Bc.y.mul(0.55), Bc.y.mul(0.7), Bc.z), olive);
    const fieldZ=inst.base.z.add(laneOrigin);
    const summer=smoothstep(1545,1555,fieldZ).mul(smoothstep(2100,2110,fieldZ).oneMinus());
    const oakShade=smoothstep(.03,.41,abs(fieldZ.sub(1787))).mul(.51).add(.49);
    const deep=mix(vec3(.016,.043,.007),vec3(.058,.093,.017),tone);
    const fresh=mix(vec3(.069,.114,.019),vec3(.153,.192,.041),tone);
    vColA.assign(mix(select(autumn,pick(6),A),deep,summer.mul(.81)).mul(oakShade).mul(bright).mul(warm));
    vColB.assign(mix(select(autumn,pick(7),lighter),fresh,summer.mul(.86)).mul(oakShade).mul(bright).mul(warm));
  };

  /** Slow whole-tree lean growing with height, plus leaf flutter, both pushed harder inside a gust. */
  const windOffset = (inst, world, localY, flutter) => {
    const dim = dims.element(inst.proto);
    const H = dim.x.mul(inst.scale);
    const t = wind.uniforms.time;
    const phase = inst.rnd.mul(40).add(inst.base.x.mul(0.13)).add(inst.base.z.mul(0.17));
    const gust=wind.gustAt(inst.base.xz.add(vec2(0,laneOrigin)));
    const lean = sin(t.mul(1.12).add(phase)).mul(0.5).add(sin(t.mul(2.37).add(phase.mul(1.7))).mul(0.2)).add(gust.mul(0.9))
      .mul(.019).mul(wind.uniforms.strength);
    const h01 = localY.mul(inst.scale).div(max(H, 0.1)).saturate();
    const push = lean.mul(H).mul(h01.mul(h01));
    const shiver = sin(t.mul(5.1).add(phase).add(dot(world, vec3(2.7, 1.9, 3.1)))).mul(flutter).mul(gust.mul(.091).add(.014)).mul(wind.uniforms.strength);
    return vec3(wind.uniforms.dir.x.mul(push).add(shiver.mul(0.6)), shiver, wind.uniforms.dir.y.mul(push).add(shiver.mul(0.5)));
  };

  const meshVertex = ({ foliageData, shading, level }) => Fn(() => {
    const inst = readInstance();
    const c = cos(inst.yaw).toVar(), s = sin(inst.yaw).toVar();
    const local = positionGeometry.mul(vec3(inst.scale.mul(inst.widthJitter), inst.scale, inst.scale.mul(inst.widthJitter))).toVar();
    const turned = vec3(local.x.mul(c).add(local.z.mul(s)), local.y, local.z.mul(c).sub(local.x.mul(s)));
    const wp=turned.add(inst.base).toVar();
    const inRow=smoothstep(1545,1555,inst.base.z.add(laneOrigin)).mul(smoothstep(2100,2110,inst.base.z.add(laneOrigin)).oneMinus());
    const sway=inRow.mul(smoothstep(0,7,positionGeometry.y));
    const landmark=smoothstep(0,.35,abs(inst.base.z.add(laneOrigin).sub(1787))).oneMinus();
    wp.x.addAssign(turned.x.mul(.064).add(sway.mul(.34)).mul(landmark));
    wp.y.subAssign(smoothstep(4,13,positionGeometry.y).mul(1.02).mul(landmark));
    wp.x.addAssign(sway.mul(inst.rnd.sub(.5)).mul(1.63));
    wp.z.addAssign(sway.mul(fract(inst.rnd.mul(13.71)).sub(.5)).mul(1.28));
    wp.y.addAssign(sway.mul(fract(inst.rnd.mul(4.53)).sub(.5)).mul(1.43));
    const data = attribute('aData', 'vec4');
    wp.addAssign(windOffset(inst, wp, positionGeometry.y, foliageData ? data.y.mul(data.w.oneMinus()) : float(0)));
    if (level) {
      // Near and mid hand over card by card (the trunk at the halfway point), so nothing turns see-through.
      const s = handOver(inst);
      const order = select(data.w.greaterThan(0.5), float(0.5), attribute('aColor', 'vec3').z);
      const here = level === 'near' ? order.greaterThanEqual(s) : order.lessThan(s);
      wp.assign(select(here, wp, inst.base));
    }
    if (shading) {
      const n = normalGeometry;
      vN.assign(vec3(n.x.mul(c).add(n.z.mul(s)), n.y, n.z.mul(c).sub(n.x.mul(s))));
      instanceColours(inst);
      const colour = attribute('aColor', 'vec3');
      // Foliage uses aColor as per-clump jitter; bark uses it as its own colour.
      vHue.assign(colour.xy);
      vBark.assign(colour);
      vData.assign(data);
      vAux.assign(vec2(inst.horizon, 0));
    }
    return wp;
  })();

  // ------------------------------------------------------------------ materials
  const horizonOf = () => ctx.horizonVisibility(vAux.x, atmosphere);
  const sharpAlpha = (a, cut = 0.45) => a.sub(cut).div(max(fwidth(a), 0.02)).add(0.5).saturate();
  const intoSun = () => pow(dot(normalize(positionWorld.sub(cameraPosition)), sunU.sunDir).saturate(), 5);
  const rimGlow = (albedo, amount) => albedo.mul(vec3(2.1, 1.45, 0.42)).mul(sunU.sunColor).mul(sunU.sunIntensity.mul(0.2))
    .mul(sunU.sunVisible).mul(horizonOf()).mul(intoSun()).mul(amount);
  // Leaves in shade are still lit by the open sky and by light bouncing between them.
  const skyFill = (albedo, ao) => albedo.mul(sunU.mid.add(sunU.groundBounce.mul(0.5))).mul(ao.mul(0.7).add(0.3)).mul(0.42);
  const shadowReceiver = (toSun) => positionWorld.add(normalWorld.mul(max(float(0.1), positionView.z.negate().mul(0.003)))).add(sunU.lightDir.mul(toSun));

  function foliageMaterial(kind) {
    const m = new ThinMaterial({ side: THREE.DoubleSide, roughness: 0.88, metalness: 0 });
    m.positionNode = meshVertex({ foliageData: true, shading: true, level: kind });
    const sample = texture(foliage, uv());
    const albedo = Fn(() => {
      const t = sample.toVar();
      const yellow = t.g.add(vHue.x.mul(0.2)).saturate();
      const leaf=mix(vColA,vColB,yellow).mul(t.r.mul(1.52).add(.168).add(vHue.y.mul(.082)))
        .mul(mix(vec3(.74,1.09,1.29),vec3(.98,1.11,.94),vData.z));
      const twig = vec3(0.075, 0.05, 0.03).mul(t.r.mul(1.4).add(0.2));
      const col = mix(leaf, twig, step(0.5, t.b)).toVar();
      col.assign(mix(col, vBark.mul(t.r.mul(0.9).add(0.45)), vData.w));
      return col.mul(mix(float(0.5), float(1), vData.x));
    })();
    m.colorNode = vec4(albedo, sharpAlpha(sample.a));
    m.alphaTest = 0.5;
    m.alphaToCoverage = true;
    m.aoNode=vData.x.mul(.51).add(.49).mul(laneLight().sky.mul(.6).add(.4));
    m.normalNode = transformNormalToView(normalize(vN));
    m.receivedShadowPositionNode = shadowReceiver(0.5);
    m.thin = { transmit: albedo.mul(plantLight).mul(knobs.woods).mul((globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true)?.38:1).mul(vec3(1.58,1.52,.62)).mul(vData.z.mul(0.65).add(0.35)).mul(vData.w.oneMinus()).mul(.88).mul(sample.g.mul(.42).add(.76)).mul(sample.b.oneMinus()), wrap: .42 };
    m.emissiveNode = rimGlow(albedo,plantLight.mul(knobs.woods).mul(vData.z).mul(vData.w.oneMinus()).mul(sample.b.oneMinus()).mul(.45))
      .add(skyFill(albedo,vData.x).mul(laneLight().sky)).add(albedo.mul(laneLight().bounced).mul(.96));
    m.userData.horizonNode = horizonOf();
    return m;
  }

  function barkMaterial() {
    const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0 });
    m.positionNode = meshVertex({ foliageData: false, shading: true, level: 'near' });
    const sample = texture(bark, uv());
    const useBark=step(1,vData.y);
    const coords=vData.yz;
    const ridges=texture(woodNR,coords);
    const tallGrain=texture(woodScan,coords).rgb;
    const fine=texture(woodScan,coords.mul(2.83).add(.31)).rgb;
    const barkN=normalize(vN);
    const moss=smoothstep(.57,.84,texture(woodNR,coords.mul(.33)).b).mul(smoothstep(.2,2.4,vData.z).oneMinus());
    const fibre=mix(tallGrain,fine,.19).mul(vec3(1.12,1.08,1.02));
    const flake=mix(fibre,fibre.mul(vec3(.58,.93,.42)),moss);
    const barkAlbedo=mix(vBark.mul(sample.r.mul(1.25).add(.22)),flake,useBark)
      .mul(mix(float(.49),float(1),vData.x)).mul(smoothstep(.06,.68,vData.z).mul(.38).add(.62));
    m.roughnessNode=mix(float(.94),ridges.b.mul(.53).add(.44),useBark);
    const oldOak=smoothstep(.15,1.45,abs(positionWorld.z.add(laneOrigin).sub(1787))).oneMinus();
    m.colorNode=barkAlbedo.mul(oldOak.mul(.41).oneMinus());
    m.aoNode=laneLight().sky; m.emissiveNode=skyFill(barkAlbedo,vData.x).mul(laneLight().sky).add(barkAlbedo.mul(laneLight().bounced));
    const tangent=normalize(barkCross(vec3(.0001,1,.0002),barkN));
    const along=barkCross(barkN,tangent);
    const relief=tangent.mul(ridges.r.sub(.5)).add(along.mul(ridges.g.sub(.5))).mul(1.38).mul(useBark);
    m.normalNode=transformNormalToView(normalize(barkN.add(relief)));
    m.receivedShadowPositionNode = positionWorld.add(sunU.lightDir.mul(.085));
    m.userData.horizonNode = horizonOf();
    return m;
  }

  // Impostors: a quad turned to the camera, showing the photograph taken nearest to this heading.
  const impostorFrame = (inst, dirXZ) => {
    const c = cos(inst.yaw).toVar(), s = sin(inst.yaw).toVar();
    const mirrored = fract(inst.rnd.mul(3.17)).lessThan(0.5);
    const lx = dirXZ.x.mul(c).sub(dirXZ.y.mul(s));
    const lz = dirXZ.x.mul(s).add(dirXZ.y.mul(c));
    const heading = atan(lx, lz).mul(select(mirrored, float(-1), float(1)));
    const f = fract(heading.div(Math.PI * 2).add(1)).mul(VIEWS);
    const view = floor(f.add(fract(inst.rnd.mul(5.71)))).mod(VIEWS);
    return { c, s, mirrored, view };
  };
  const atlasUv = (inst, fr, quadUv) => {
    const u = select(fr.mirrored, quadUv.x.oneMinus(), quadUv.x).clamp(0.006, 0.994);
    const v = quadUv.y.oneMinus().clamp(0.004, 0.996);
    return vec2(fr.view.add(u).div(VIEWS), float(inst.proto).add(v).div(impostors.rows));
  };

  const impostorVertex = Fn(() => {
    const inst = readInstance();
    const frame = frames.element(inst.proto);
    const toCam = cameraPosition.xz.sub(inst.base.xz);
    const dir = toCam.div(max(length(toCam), 0.001)).toVar();
    const right = vec3(dir.y, 0, dir.x.negate());
    const q = uv();
    const wp = inst.base
      .add(right.mul(q.x.sub(0.5).mul(2).mul(frame.x).mul(inst.scale).mul(inst.widthJitter)
        // Broader with distance, so far crowns run together into a canopy instead of standing as separate pegs.
        .mul(smoothstep(840, 1780, length(toCam)).mul(.21).add(1))))
      .add(vec3(0, frame.z.add(q.y.sub(0.5).mul(2).mul(frame.y)).mul(inst.scale), 0))
      .toVar();
    const lean = wind.gustAt(inst.base.xz.add(vec2(0,laneOrigin))).mul(.015).mul(wind.uniforms.strength).mul(q.y.mul(q.y)).mul(frame.y.mul(2).mul(inst.scale));
    wp.x.addAssign(wind.uniforms.dir.x.mul(lean));
    wp.z.addAssign(wind.uniforms.dir.y.mul(lean));
    const fr = impostorFrame(inst, dir);
    vUvA.assign(atlasUv(inst, fr, q));
    vYaw.assign(vec2(fr.c, fr.s));
    vN.assign(vec3(dir.x, 0, dir.y));
    const tall = dims.element(inst.proto).x;
    const share = frame.z.add(q.y.sub(0.5).mul(2).mul(frame.y)).div(tall);
    // 0 spire (spruce), 1 round-topped (pine, oak, beech), 2 spindle (poplar, birch), 3 low mound (bush)
    const group = select(inst.proto.lessThan(uint(2)), float(0), select(inst.proto.lessThan(uint(6)), float(1),
      select(inst.proto.lessThan(uint(8)), float(2), float(3))));
    vCrown.assign(vec4(q.x.sub(0.5).mul(2), share, group.add(inst.rnd.mul(0.9)), smoothstep(740, 1350, length(toCam).mul(lodScaleV))));
    instanceColours(inst);
    vBark.assign(palette.element(inst.proto.mul(uint(9)).add(uint(8))).xyz);
    vAux.assign(vec2(inst.horizon, select(fr.mirrored, float(-1), float(1))));
    return wp;
  })();

  function impostorMaterial() {
    const m = new ThinMaterial({ side: THREE.DoubleSide, roughness: 0.9, metalness: 0 });
    m.positionNode = impostorVertex;
    const sample = texture(impostors.albedo, vUvA);
    const normals = texture(impostors.normal, vUvA);
    const albedo = Fn(() => {
      const t = sample.toVar();
      // Where the far crown fills in beyond the photograph there is no photographed colour: use plain leaf.
      const lum = mix(t.r.mul(2), max(t.r.mul(2), float(0.52)), vCrown.w.mul(t.a.oneMinus()));
      return mix(mix(vColA, vColB, mix(float(0.35), t.g, t.a.max(vCrown.w.oneMinus()))), vBark, t.b.mul(vCrown.w.oneMinus())).mul(lum);
    })();
    // Far off, the atlas's small mips square the crowns off and lose the thin trunks, which left flat-topped
    // blocks and crowns floating clear of the hill. There each tree takes a true outline of its kind: pointed
    // or rounded at the top, ragged at the edge, and solid down to the ground.
    const outline = Fn(([cover]) => {
      const group = floor(vCrown.z);
      const rnd = fract(vCrown.z);
      const h = vCrown.y.toVar();
      const x = abs(vCrown.x).toVar();
      const spire = h.oneMinus().max(0).pow(0.85).mul(0.9).mul(smoothstep(0.02, 0.16, h));
      const round = h.sub(0.62).div(0.4).pow(2).oneMinus().max(0).sqrt().mul(0.86);
      const spindle = sin(h.max(0).min(1).pow(0.78).mul(Math.PI)).max(0).pow(0.8).mul(0.74);
      const mound = h.sub(0.34).div(0.66).pow(2).oneMinus().max(0).sqrt().mul(0.9);
      const wide = select(group.lessThan(0.5), spire, select(group.lessThan(1.5), round, select(group.lessThan(2.5), spindle, mound)));
      const teeth = sin(h.mul(37).add(rnd.mul(40)).add(vCrown.x.mul(3))).mul(0.07).add(sin(h.mul(83).add(rnd.mul(90))).mul(0.045));
      const edge = wide.mul(teeth.add(1)).toVar();
      // the photograph, cut back to the outline, over a solid core that reaches the ground
      const crown = smoothstep(edge.add(0.07), edge.sub(0.05), x);
      const core = smoothstep(edge.mul(0.78).add(0.04), edge.mul(0.62), x);
      const foot = smoothstep(0.34, 0.22, x).mul(step(h, 0.55)).mul(step(-0.08, h));
      return max(max(core, foot), min(crown, cover.mul(2.4).saturate()));
    });
    // The derivative and the texture are read first; only far crowns then pay for the outline.
    const alpha = Fn(() => {
      const photo = sharpAlpha(sample.a, 0.42).toVar();
      const raw = sample.a.toVar();
      If(vCrown.w.greaterThan(0.001), () => {
        photo.assign(mix(photo, outline(raw), vCrown.w));
      });
      return photo;
    })();
    m.colorNode = vec4(albedo, alpha);
    m.alphaTest = 0.5;
    m.alphaToCoverage = true;
    m.normalNode = Fn(() => {
      const n = normals.xyz.mul(2).sub(1).toVar();
      n.x.mulAssign(vAux.y);
      const turned = vec3(n.x.mul(vYaw.x).add(n.z.mul(vYaw.y)), n.y, n.z.mul(vYaw.x).sub(n.x.mul(vYaw.y)));
      return transformNormalToView(normalize(turned.add(vN.mul(0.12)).add(vec3(0, 0.08, 0))));
    })();
    m.aoNode = sample.r.mul(1.1).add(0.3).saturate();
    m.receivedShadowPositionNode = positionWorld.add(sunU.lightDir.mul(14));
    m.thin = { transmit: albedo.mul(plantLight).mul(knobs.woods).mul((globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true)?.32:1).mul(vec3(1.48,1.36,.55)).mul(.85).mul(sample.r.mul(.8).add(.56))
      .mul(sample.b.oneMinus().saturate()).mul(smoothstep(.08,.51,vCrown.y)), wrap: .45 };
    m.emissiveNode = rimGlow(albedo,plantLight.mul(knobs.woods).mul(sample.b.oneMinus()).mul(smoothstep(.18,.81,vCrown.y))
      .mul(sample.a.oneMinus().mul(.48).add(.22))).add(skyFill(albedo,sample.r.saturate()).mul(laneLight().sky)).add(albedo.mul(laneLight().bounced).mul(.8));
    m.userData.horizonNode = horizonOf();
    return m;
  }

  function casterMaterial() {
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    m.positionNode = meshVertex({ foliageData: true, shading: false });
    return m;
  }

  // Far casters: one outline per tree, turned square to the sun, whose heading never changes.
  const farCasterVertex = Fn(() => {
    const inst = readInstance();
    const across = positionGeometry.x.mul(inst.scale).mul(inst.widthJitter);
    return inst.base.add(vec3(across.mul(Math.cos(SUN_AZIMUTH)), positionGeometry.y.mul(inst.scale), across.mul(-Math.sin(SUN_AZIMUTH))));
  })();

  function farCasterMaterial() {
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    m.positionNode = farCasterVertex;
    return m;
  }

  const quad = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);

  const matBark = barkMaterial();
  const matLeaf = foliageMaterial('near');
  const matMid = foliageMaterial('mid');
  const matFar = impostorMaterial();
  const matCaster = casterMaterial();
  const leafShadow=casterMaterial();
  leafShadow.map=foliage;
  leafShadow.alphaTest=.48;
  leafShadow.shadowSide=THREE.DoubleSide;
  const matFarCaster = farCasterMaterial();

  // ------------------------------------------------------------------ indirect draws
  const specs = [];
  const draw = (geometry, material, bucket, layer, order, caster, name) => specs.push({ geometry, material, bucket, layer, order, caster, name });
  protos.forEach((p, i) => {
    draw(p.geometries.wood, matBark, B_NEAR + i, LAYER.NO_REFLECT, 1, false, `veg-near-wood-${p.name}`);
    draw(p.geometries.leaf, matLeaf, B_NEAR + i, LAYER.NO_REFLECT, 2, false, `veg-near-leaf-${p.name}`);
    draw(p.geometries.mid, matMid, B_MID + i, 0, 3, false, `veg-mid0-${p.name}`);
    draw(p.geometries.mid, matMid, B_MID + nP + i, 0, 4, false, `veg-mid1-${p.name}`);
    if(i>=4 && i<=7){
      for(let band=0;band<2;band++){
        const bucket=B_SHADOW+band*nP+i;
        draw(p.geometries.wood,matCaster,bucket,SHADOW_LAYER+band,0,true,'branch-cast-'+band+'-'+p.name);
        draw(p.geometries.leaf,leafShadow,bucket,SHADOW_LAYER+band,0,true,'leaf-cast-'+band+'-'+p.name);
      }
    }else{
    draw(p.geometries.caster, matCaster, B_SHADOW + i, SHADOW_LAYER, 0, true, `veg-cast0-${p.name}`);
    draw(p.geometries.casterFar, matCaster, B_SHADOW + nP + i, SHADOW_LAYER + 1, 0, true, `veg-cast1-${p.name}`);
    }
    draw(p.geometries.casterCoarse, matCaster, B_SHADOW + 2 * nP + i, SHADOW_LAYER + 2, 0, true, `veg-cast2-${p.name}`);
    draw(p.geometries.silhouette, matFarCaster, B_SHADOW + 3 * nP + i, SHADOW_LAYER + 3, 0, true, `veg-cast3-${p.name}`);
  });
  for (let band = 0; band < 3; band++) draw(quad, matFar, B_FAR + band, 0, 5 + band, false, `veg-far${band}`);

  const args = new Uint32Array(specs.length * 5);
  specs.forEach((s, d) => { args[d * 5] = s.geometry.index.count; });
  const indirect = new THREE.IndirectStorageBufferAttribute(args, 5);
  const argsNode = storage(indirect, 'uint', specs.length * 5);
  const drawInfo = uniformArray(specs.map((s) => new THREE.Vector4(s.bucket, caps[s.bucket], 0, 0)), 'vec4');
  const finalize = Fn(() => {
    const info = drawInfo.element(instanceIndex);
    const count = atomicLoad(counters.element(uint(info.x))).toVar();
    argsNode.element(instanceIndex.mul(5).add(1)).assign(min(count, uint(info.y)));
  })().compute(specs.length);

  const group = new THREE.Group();
  group.name = 'vegetation-trees';
  specs.forEach((s, d) => {
    const geometry = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(s.geometry.attributes)) geometry.setAttribute(name, attr);
    geometry.setIndex(s.geometry.index);
    geometry.setIndirect(indirect, d * 20);
    const mesh = new THREE.Mesh(geometry, s.material);
    mesh.name = s.name;
    mesh.userData.offset = offsets[s.bucket];
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.layers.set(s.layer);
    mesh.renderOrder = s.order;
    mesh.castShadow = s.caster;
    mesh.receiveShadow = !s.caster;
    group.add(mesh);
  });
  scene.add(group);
  ctx.lighting.csm.lights.forEach((light, i) => light.shadow.camera.layers.enable(SHADOW_LAYER + i));

  // ------------------------------------------------------------------ streaming
  const chunkSlots = new Map();     // chunk index -> slot
  const slotChunkZ = new Float64Array(SLOTS);
  const free = Array.from({ length: SLOTS }, (_, i) => SLOTS - 1 - i);
  let originZ = null;
  let warned = false;

  function writeSlotInfo(slot) {
    slotArray[slot * 4] = slotChunkZ[slot] - (originZ ?? 0);
    slotAttr.needsUpdate = true;
  }

  function addChunk(data) {
    if (chunkSlots.has(data.index)) removeChunk(data.index);
    const slot = free.pop();
    if (slot === undefined) {
      if (!warned) console.warn('[vegetation] no free tree slot');
      warned = true;
      return;
    }
    const source = data.trees.data;
    const meshHeight = terrainSampler(data);
    const base = slot * SLOT_CAP * 8;
    let count = 0;
    for (const cell of data.trees.cells) {
      for (let species = 0; species < 5; species++) {
        const start = cell.ranges[species * 2], n = cell.ranges[species * 2 + 1];
        const [first, share] = SPECIES_PROTOS[species];
        for (let i = start; i < start + n && count < SLOT_CAP; i++) {
          const o = i * 8;
          const x = source[o], zl = source[o + 2];
          let scale = source[o + 3];
          const seed = source[o + 6];
          const proto = first + ((seed * 91.73) % 1 < share ? 1 : 0);
          const z = data.z0 + zl;
          const offset = x - world.track.X(z);
          const d = Math.abs(offset);
          // Plant on the triangles that are actually drawn: far out they sit well below the planting heights.
          const y = Math.min(source[o + 1] + 0.1, meshHeight(offset, zl)) - 0.12 - (d > 300 ? 0.35 * scale : 0);
          // Crowns of trees beside the line must stay clear of the carriages.
          if (d < 16 && y + protos[proto].height * scale > world.track.Y(z) - 1) {
            scale = Math.min(scale, Math.max(0.34, (d - 3.4) / (protos[proto].radius * 1.08)));
          }
          const w = base + count * 8;
          treeArray[w] = x;
          treeArray[w + 1] = y;
          treeArray[w + 2] = zl;
          treeArray[w + 3] = scale;
          const packed = Math.floor((Math.max(-2599, Math.min(2599, offset)) + LATERAL_BIAS) * 2);
          treeArray[w + 4] = packed * 8 + (source[o + 4] % (Math.PI * 2));
          treeArray[w + 5] = source[o + 5];
          treeArray[w + 6] = proto + ((seed * 17.31) % 1) * 0.985;
          treeArray[w + 7] = source[o + 7];
          count++;
        }
      }
    }
    if (count) treeAttr.addUpdateRange(base, count * 8);
    treeAttr.needsUpdate = true;
    chunkSlots.set(data.index, slot);
    slotChunkZ[slot] = data.z0;
    slotArray[slot * 4 + 1] = count;
    writeSlotInfo(slot);
  }

  function removeChunk(index) {
    const slot = chunkSlots.get(index);
    if (slot === undefined) return;
    chunkSlots.delete(index);
    slotArray[slot * 4 + 1] = 0;
    slotAttr.needsUpdate = true;
    free.push(slot);
  }

  // ------------------------------------------------------------------ per frame
  const matrix = new THREE.Matrix4();
  const frustum = new THREE.Frustum();
  const forward = new THREE.Vector3();
  const passes = [reset, cull, finalize];

  const latch = { cut: -1, x: 0, y: 0, z: 0, slope: 0, offset: 1, height: 0 };

  function keepViewOpen(frame) {
    const rule = frame.jeepActive ? null : CLEARANCE[frame.shotId];
    if (!rule) {
      clearB.value.set(0, 0, 1, 0);
      latch.cut = -1;
      return;
    }
    const eye = frame.cameraTrue;
    const rail = world.track.Y(eye.z);
    // A new shot, or a trackside camera that has set itself up again further down the line.
    const moved = rule.mode === 1 && Math.hypot(eye.x - latch.x, eye.z - latch.z) > 60;
    if (latch.cut !== frame.cut || frame.jumped || moved) {
      latch.cut = frame.cut;
      latch.x = eye.x; latch.z = eye.z; latch.y = eye.y + (rule.lift ?? 0);
      if (rule.mode === 1) {
        const pitch = Math.asin(THREE.MathUtils.clamp(forward.y, -1, 1));
        latch.slope = Math.tan(pitch - THREE.MathUtils.degToRad(camera.fov) * rule.below);
      }
      const offset = eye.x - world.track.X(eye.z);
      latch.offset = Math.abs(offset) < 8 ? (offset < 0 ? -8 : 8) : offset;
      latch.height = eye.y - rail;
    }
    if (rule.mode === 1) {
      clearA.value.set(latch.x, latch.z - frame.originZ, latch.slope, latch.y);
      clearB.value.set(1, rule.reach, 1, 0);
    } else {
      // Distance is measured from the flying camera, but only far out, where it cannot be seen to matter.
      clearA.value.set(camera.position.x, camera.position.z, 0, rail + latch.height);
      clearB.value.set(2, rule.reach, latch.offset, rail);
    }
  }

  function update(frame) {
    if (frame.originZ !== originZ) {
      originZ = frame.originZ;
      for (const slot of chunkSlots.values()) writeSlotInfo(slot);
    }
    if (camera.coordinateSystem !== renderer.coordinateSystem) {
      camera.coordinateSystem = renderer.coordinateSystem;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
    matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(matrix, camera.coordinateSystem, camera.reversedDepth);
    frustum.planes.forEach((p, i) => planes.array[i].set(p.normal.x, p.normal.y, p.normal.z, p.constant));
    camPosC.value.copy(camera.position);
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    // Narrow lenses magnify distant trees, so they keep detail further out.
    const lodScale = THREE.MathUtils.clamp(tanHalf / Math.tan(THREE.MathUtils.degToRad(21)), 0.68, 1.3);
    lodScaleC.value = lodScale;
    lodScaleV.value = lodScale;

    camera.getWorldDirection(forward);
    const k2 = tanHalf * tanHalf * (1 + camera.aspect * camera.aspect);
    SLICES.forEach(([d0, d1], i) => {
      const cz = Math.min(d1, ((d0 + d1) * (1 + k2)) / 2);
      const r = Math.hypot(d1 - cz, d1 * Math.sqrt(k2)) + 3;
      cascades.array[i].set(camera.position.x + forward.x * cz, camera.position.y + forward.y * cz, camera.position.z + forward.z * cz, r);
    });
    const L = sunU.lightDir.value;
    sunDirC.value.copy(L);
    sunSlopeC.value = Math.max(0.035, L.y / Math.max(0.05, Math.hypot(L.x, L.z)));
    keepViewOpen(frame);
    renderer.compute(passes);
  }

  return {
    update, addChunk, removeChunk, group,
    exportData: () => ({ treeArray, slotArray, slotChunkZ, chunkSlots, slotCap: SLOT_CAP, palettes: PALETTES }),
    /** The view-clearance rule in force (for tests). */
    clearance: () => ({ mode: clearB.value.x, offset: clearB.value.z, slope: clearA.value.z, height: clearA.value.w - clearB.value.w, x: clearA.value.x }),
    async readCounts() {
      const u = new Uint32Array(await renderer.getArrayBufferAsync(indirect));
      const out = { near: 0, mid: 0, far: 0, casters: [0, 0, 0, 0], triangles: { main: 0, shadow: 0 }, trees: 0 };
      specs.forEach((s, d) => {
        const n = u[d * 5 + 1];
        const tris = (n * s.geometry.index.count) / 3;
        if (s.caster) {
          out.triangles.shadow += tris;
          out.casters[s.layer - SHADOW_LAYER] += n;
        } else {
          out.triangles.main += tris;
          if (s.name.startsWith('veg-near-leaf')) out.near += n;
          else if (s.name.startsWith('veg-mid')) out.mid += n;
          else if (s.name.startsWith('veg-far')) out.far += n;
        }
      });
      for (const slot of chunkSlots.values()) out.trees += slotArray[slot * 4 + 1];
      return out;
    },
  };
}
