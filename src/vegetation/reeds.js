// Reed beds along lake and river margins. Placed from the water mesh the world hands over with each
// segment (its depth values show exactly where the shore is); the clumps near the camera are copied
// into one pooled InstancedMesh, refreshed only after the camera has moved a few metres.
import * as THREE from 'three/webgpu';
import {
  Fn, uint, float, vec2, vec3, vec4, positionLocal, attribute, uv, instanceIndex, hash, texture, varyingProperty,
  transformNormalToView, cameraPosition, positionWorld, normalize, dot, length, max, mix, smoothstep, sin, cross,
  select, pow, abs, fwidth,
} from 'three/tsl';
import { BladeMaterial } from './shading.js';
import { reedClump } from './grass-geometry.js';
import { mulberry32 } from '../core/rng.js';
import { SUN_AZIMUTH } from '../world/config.js';

const CAPACITY = 2500;
const REACH = 340;
const PER_SEGMENT = 5200;

export function createReeds(ctx, { atlas, wind }) {
  const { scene, atmosphere, world, LAYER } = ctx;
  const sunU = atmosphere.uniforms;
  const beds = new Map();          // segment index -> Float32Array [x, y, z (true), scale, yaw]
  const anchorZ = ctx.g(0);        // render-space z of the mesh origin
  const geometry = reedClump();

  const vColor = varyingProperty('vec3', 'vReedColor');
  const vHeight = varyingProperty('float', 'vReedHeight');
  const material = new BladeMaterial({ side: THREE.DoubleSide, roughness: 0.9, metalness: 0 });
  material.positionNode = Fn(() => {
    const blade = attribute('aBlade', 'vec4');
    const t = blade.y.div(1.9).saturate();                      // reed heights are in metres
    const world3 = positionLocal.toVar();                       // instance transform already applied
    const rnd = hash(instanceIndex.add(uint(7)));
    const flat = world3.xz.add(vec2(0, anchorZ));
    const gust = wind.gustAt(flat);
    const bend = gust.mul(0.2).add(0.04).mul(wind.uniforms.strength).mul(t.mul(t));
    const flutter = sin(wind.uniforms.time.mul(3.1).add(blade.w.mul(31)).add(world3.x.mul(1.7))).mul(0.03).mul(t.mul(t));
    world3.x.addAssign(wind.uniforms.dir.x.mul(bend).add(flutter));
    world3.z.addAssign(wind.uniforms.dir.y.mul(bend).sub(flutter.mul(0.6)));
    const toCam = cameraPosition.sub(world3.add(vec3(0, 0, anchorZ)));
    const dist = max(length(toCam), 0.1);
    const sideRaw = cross(vec3(0, 1, 0), toCam.div(dist));
    const side = sideRaw.div(max(length(sideRaw), 0.05));
    const sign = select(blade.x.greaterThan(0), float(1), select(blade.x.lessThan(0), float(-1), float(0)));
    const half = select(blade.z.equal(0), max(abs(blade.x), dist.mul(0.00048)), abs(blade.x));
    world3.addAssign(side.mul(sign).mul(half));
    const tone = blade.w.mul(0.5).add(0.75).mul(rnd.mul(0.3).add(0.85));
    const leaf = mix(vec3(0.022, 0.028, 0.006), mix(vec3(0.17, 0.19, 0.036), vec3(0.46, 0.32, 0.09), smoothstep(0.35, 0.8, blade.w)), smoothstep(0.0, 0.85, t));
    const plume = mix(vec3(0.5, 0.34, 0.17), vec3(0.2, 0.09, 0.045), smoothstep(0.72, 0.8, blade.w));
    vColor.assign(select(blade.z.equal(1), plume, leaf).mul(tone));
    vHeight.assign(t);
    return world3;
  })();

  const sample = texture(atlas, uv());
  const albedo = vColor.mul(sample.r.mul(0.9).add(0.36));
  material.colorNode = vec4(albedo, sample.a.sub(0.4).div(max(fwidth(sample.a), 0.03)).add(0.5).saturate());
  material.alphaTest = 0.5;
  material.alphaToCoverage = true;
  const sunFlat = vec3(Math.sin(SUN_AZIMUTH), 0, Math.cos(SUN_AZIMUTH));
  material.normalNode = transformNormalToView(normalize(vec3(0, 0.85, 0).add(sunFlat.mul(0.5))));
  material.aoNode = smoothstep(0.0, 0.7, vHeight).mul(0.65).add(0.35);
  material.thin = {
    transmit: albedo.mul(vec3(1.4, 1.15, 0.5)).mul(pow(vHeight, 1.6)).mul(0.7), wrap: 0.25,
    sky: mix(sunU.mid, sunU.zenith, 0.3).mul(0.72),
  };
  material.emissiveNode = albedo.mul(vec3(1.7, 1.28, 0.46)).mul(sunU.sunColor).mul(sunU.sunIntensity.mul(0.2)).mul(sunU.sunVisible)
    .mul(pow(dot(normalize(positionWorld.sub(cameraPosition)), sunU.sunDir).saturate(), 4)).mul(pow(vHeight, 2.4)).mul(0.35);
  material.receivedShadowPositionNode = positionWorld.add(vec3(0, 0.15, 0));

  const mesh = new THREE.InstancedMesh(geometry, material, CAPACITY);
  mesh.name = 'veg-reeds';
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.layers.set(LAYER.NO_REFLECT);
  mesh.visible = false;
  scene.add(mesh);

  function addSegment(seg, water) {
    if (!water || !water.indices?.length) return;
    const rand = mulberry32(seg.seed ^ 0x5eed);
    const { position, depth, indices, zRef } = water;
    const out = [];
    // Walk the water grid's quads that straddle the shore and drop clumps in the shallows.
    for (let k = 0; k + 5 < indices.length && out.length < PER_SEGMENT * 5; k += 6) {
      const a = indices[k], b = indices[k + 1], c = indices[k + 2], d = indices[k + 5];
      const lo = Math.min(depth[a], depth[b], depth[c], depth[d]);
      const hi = Math.max(depth[a], depth[b], depth[c], depth[d]);
      if (lo > 0.45 || hi < -0.2) continue;
      const cx = position[a * 3], cz = position[a * 3 + 2] + zRef;
      const bed = world.noise.noise2(cx / 31 + 3.3, cz / 31);
      if (bed < -0.3) continue;
      const tries = Math.max(1, Math.round(10 + bed * 22));
      for (let n = 0; n < tries; n++) {
        const u = rand(), v = rand();
        const mixAt = (arr, stride, off) => {
          const p = arr[a * stride + off] * (1 - u) + arr[c * stride + off] * u;
          const q = arr[b * stride + off] * (1 - u) + arr[d * stride + off] * u;
          return p * (1 - v) + q * v;
        };
        const deep = mixAt(depth, 1, 0);
        if (deep < -0.22 || deep > 0.5) continue;
        const x = mixAt(position, 3, 0), z = mixAt(position, 3, 2) + zRef;
        if (Math.abs(x - world.track.X(z)) < 9) continue;
        const y = position[a * 3 + 1] - Math.max(deep, -0.05) - 0.08;
        out.push(x, y, z, 0.7 + rand() * 0.6 + Math.max(0, bed) * 0.45, rand() * 6.283);
      }
    }
    if (out.length) beds.set(seg.index, new Float32Array(out));
    last.z = Infinity;
  }
  function removeSegment(seg) {
    if (beds.delete(seg.index)) last.z = Infinity;
  }

  const last = { x: 0, z: Infinity };
  const matrix = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const p = new THREE.Vector3(), s = new THREE.Vector3();
  let baseZ = 0;

  function update(frame) {
    const cam = frame.cameraTrue;
    if (Math.hypot(cam.x - last.x, cam.z - last.z) > 7 || frame.jumped) {
      last.x = cam.x; last.z = cam.z;
      baseZ = Math.round(cam.z / 256) * 256;
      let count = 0;
      // Two passes, near first, so a full pool never drops the clumps closest to the camera.
      for (const [min, max2, stride] of [[0, 90, 1], [90, 190, 1], [190, REACH, 3]]) {
        for (const bed of beds.values()) {
          // far off, one clump in three, drawn broader: enough to rim the farther shore
          for (let o = 0; o < bed.length && count < CAPACITY; o += 5 * stride) {
            const dx = bed[o] - cam.x, dz = bed[o + 2] - cam.z;
            const dist = Math.hypot(dx, dz);
            if (dist < min || dist >= max2) continue;
            const thin = stride > 1 ? 2.1 : dist > 120 ? 1.18 : 1;
            q.setFromAxisAngle(up, bed[o + 4]);
            matrix.compose(p.set(bed[o], bed[o + 1], bed[o + 2] - baseZ), q, s.set(bed[o + 3] * thin, bed[o + 3], bed[o + 3] * thin));
            mesh.setMatrixAt(count++, matrix);
          }
        }
      }
      mesh.count = count;
      mesh.visible = count > 0;
      mesh.instanceMatrix.needsUpdate = true;
    }
    anchorZ.value = baseZ - frame.originZ;
    mesh.position.z = anchorZ.value;
    mesh.updateMatrix();
    mesh.matrixWorldNeedsUpdate = true;
  }

  return {
    update, addSegment, removeSegment,
    warmup(on) {
      if (on) { mesh.userData.saved = mesh.count; mesh.count = Math.max(1, mesh.count); } else mesh.count = mesh.userData.saved ?? mesh.count;
    },
    get count() { return mesh.count; },
  };
}
