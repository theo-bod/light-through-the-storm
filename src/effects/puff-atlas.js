// Bakes the steam puff atlas on the GPU at load. Each tile is a real 3D cauliflower volume (a cluster of
// billows eroded by turbulence), ray-marched toward the viewer and lit from six directions ("six-way
// lighting"), so a flat sprite shades like a solid mass: bright toward the sun, grey in the creases, and
// translucent with glowing edges when the sun is behind it.
//
//   atlas A  = light from +X (right), +Y (top), -X (left), -Y (bottom)     premultiplied by coverage
//   atlas B  = light from +Z (front), -Z (behind), coverage, thickness
import * as THREE from 'three/webgpu';
import {
  Fn, If, Loop, Break, float, int, uint, vec2, vec3, vec4, uvec3, uniform, uniformArray, instancedArray, instanceIndex,
  textureStore, texture3D, abs, max, min, exp, smoothstep, saturate, length, mix,
} from 'three/tsl';
import { Rng } from '../core/rng.js';
import { createPerlinVolume, PERLIN_PERIOD } from './noise3d.js';

export const ATLAS_COLS = 4;
export const ATLAS_VARIANTS = 16;
export const WISPY_FIRST = 12;       // variants 12..15 are torn shreds, used for the thinning tail
const TILE = 256;
const GRID = 128;
const SPHERES = 40;

/** Random lobe cluster for one variant: a few big billows, a ring of medium ones, many small knuckles. */
function lobes(rng, wispy) {
  const out = [];
  const randomDir = () => {
    const z = rng.range(-1, 1), a = rng.range(0, Math.PI * 2), s = Math.sqrt(1 - z * z);
    return [Math.cos(a) * s, Math.sin(a) * s, z];
  };
  const push = (c, r) => {
    const len = Math.hypot(...c);
    const limit = 0.8 - r;
    if (len > limit) c = c.map((v) => (v * limit) / len);
    out.push(new THREE.Vector4(c[0], c[1], c[2], r));
  };
  push([rng.range(-0.08, 0.08), rng.range(-0.1, 0.06), 0], wispy ? 0.3 : rng.range(0.38, 0.43));
  for (let i = 0; i < 2; i++) push(randomDir().map((v) => v * rng.range(0.16, 0.26)), rng.range(0.27, 0.34));
  const mids = [];
  for (let i = 0; i < 11; i++) {
    const d = randomDir();
    const dist = rng.range(wispy ? 0.36 : 0.34, wispy ? 0.62 : 0.52);
    push([d[0] * dist, d[1] * dist * 0.92, d[2] * dist * 0.8], rng.range(wispy ? 0.1 : 0.17, wispy ? 0.2 : 0.27));
    mids.push(out[out.length - 1]);
  }
  while (out.length < SPHERES) {
    const m = rng.pick(mids);
    const d = randomDir();
    const centre = new THREE.Vector3(m.x, m.y, m.z);
    const outward = centre.clone().normalize().multiplyScalar(0.55);
    const dir = new THREE.Vector3(...d).add(outward).normalize();
    const p = centre.addScaledVector(dir, m.w * rng.range(0.78, 1.02));
    push([p.x, p.y, p.z], rng.range(0.065, 0.13));
  }
  return out;
}

export async function bakePuffAtlas(renderer, seed = 51) {
  const spheres = uniformArray(Array.from({ length: SPHERES }, () => new THREE.Vector4()), 'vec4');
  const uSeed = uniform(new THREE.Vector3());
  const uWispy = uniform(0);
  const uTile = uniform(0, 'uint');

  const volume = new THREE.Storage3DTexture(GRID, GRID, GRID);
  volume.format = THREE.RGBAFormat;
  volume.type = THREE.UnsignedByteType;
  volume.generateMipmaps = false;
  volume.wrapS = volume.wrapT = volume.wrapR = THREE.ClampToEdgeWrapping;

  // Gradient noise read from a small volume: nine inlined analytic copies took a second to compile.
  const perlin = createPerlinVolume();
  const gradientNoise = (x) => texture3D(perlin, x.mul(1 / PERLIN_PERIOD)).level(float(0)).r.mul(2).sub(1);

  // ---------------------------------------------------------------- 3D density
  const density = Fn(() => {
    const x = instanceIndex.mod(uint(GRID));
    const y = instanceIndex.div(uint(GRID)).mod(uint(GRID));
    const z = instanceIndex.div(uint(GRID * GRID));
    const p = vec3(float(x), float(y), float(z)).add(0.5).div(GRID).mul(2).sub(1).toVar();

    // Gentle domain warp so no lobe stays a perfect sphere (torn variants warp much harder).
    const warpAmount = mix(float(0.07), float(0.24), uWispy);
    const warp = vec3(
      gradientNoise(p.mul(2.1).add(uSeed)),
      gradientNoise(p.mul(2.1).add(uSeed.add(vec3(19.1, 7.3, 3.9)))),
      gradientNoise(p.mul(2.1).add(uSeed.add(vec3(5.7, 31.2, 13.4)))),
    );
    const q = p.add(warp.mul(warpAmount)).toVar();

    const sdf = float(10).toVar();
    Loop({ start: int(0), end: int(SPHERES), type: 'int' }, ({ i }) => {
      const s = spheres.element(i);
      const d = length(q.sub(s.xyz)).sub(s.w);
      const k = float(0.055);
      const h = max(k.sub(abs(sdf.sub(d))), 0).div(k);
      sdf.assign(min(sdf, d).sub(h.mul(h).mul(k).mul(0.25)));
    });

    // Turbulence billows: |noise| makes round bumps separated by sharp creases, the cauliflower look.
    const b1 = abs(gradientNoise(q.mul(4.6).add(uSeed.mul(1.7))));
    const b2 = abs(gradientNoise(q.zxy.mul(9.7).add(uSeed.mul(2.3))));
    const b3 = abs(gradientNoise(q.yzx.mul(20.5).add(uSeed.mul(3.1))));
    sdf.addAssign(float(0.07).sub(b1.mul(0.19).add(b2.mul(0.112)).add(b3.mul(0.056))));

    // A firm but soft skin, with uneven interior density.
    const body = smoothstep(0.035, -0.05, sdf);
    const grain = gradientNoise(q.mul(7.3).add(uSeed.mul(0.61))).mul(0.55).add(0.78).clamp(0.3, 1.0);
    const rho = body.mul(grain).toVar();

    // Ragged wisps trailing just outside the skin.
    const wn = gradientNoise(q.mul(3.4).add(uSeed.mul(4.2))).add(gradientNoise(q.mul(7.9).add(uSeed.mul(5.9))).mul(0.55));
    const halo = smoothstep(0.2, 0.0, sdf).mul(smoothstep(0.08, 0.75, wn)).mul(0.16);
    rho.assign(max(rho, halo));

    // Torn variants are eaten into by large holes and stretched shreds.
    const tear = gradientNoise(q.mul(vec3(2.6, 3.9, 3.0)).add(uSeed.mul(7.7)))
      .add(gradientNoise(q.mul(vec3(5.8, 8.1, 6.4)).add(uSeed.mul(9.1))).mul(0.6));
    const shred = smoothstep(-0.12, 0.62, tear);
    rho.mulAssign(mix(float(1), shred.mul(0.72), uWispy));

    rho.mulAssign(smoothstep(0.97, 0.84, length(p)));
    textureStore(volume, uvec3(x, y, z), vec4(saturate(rho), 0, 0, 1)).toWriteOnly();
  })().compute(GRID * GRID * GRID);

  // ---------------------------------------------------------------- view march with six-way light
  // Every tile writes into its own slice of one buffer, so the GPU is only waited on once.
  const out = instancedArray(TILE * TILE * 2 * ATLAS_VARIANTS, 'vec4');
  const sampleRho = (p) => texture3D(volume, p.mul(0.5).add(0.5)).level(float(0)).r;
  // Short, growing steps toward the light: contact creases first, then the broad body of the puff.
  // (x = distance to the middle of the step, y = its length.) Loops, not unrolled code: it compiles fast.
  let travelled = 0;
  const steps = uniformArray([0.028, 0.04, 0.056, 0.078, 0.108, 0.15, 0.2, 0.27].map((len) => {
    const v = new THREE.Vector2(travelled + len * 0.5, len);
    travelled += len;
    return v;
  }), 'vec2');
  // Direction xyz and extinction w for: +X, +Y, -X, -Y, front, behind.
  const lights = uniformArray([
    [1, 0, 0, 8.5], [0, 1, 0, 8.5], [-1, 0, 0, 8.5], [0, -1, 0, 8.5], [0, 0, 1, 7.5], [0, 0, -1, 6.0],
  ].map((v) => new THREE.Vector4(...v)), 'vec4');

  const march = Fn(() => {
    const px = instanceIndex.mod(uint(TILE));
    const py = instanceIndex.div(uint(TILE));
    const xy = vec3(float(px).add(0.5).div(TILE).mul(2).sub(1), float(py).add(0.5).div(TILE).mul(2).sub(1), 0).toVar();

    const T = float(1).toVar();
    const sideA = vec4(0).toVar();
    const sideB = vec4(0).toVar();      // front, back, -, thickness
    const thick = float(0).toVar();
    const dz = float(2 / GRID);

    Loop({ start: int(0), end: int(GRID), type: 'int' }, ({ i }) => {
      const z = float(1).sub(float(i).add(0.5).mul(dz));          // front (+Z) to back
      const p = vec3(xy.x, xy.y, z).toVar();
      const rho = sampleRho(p);
      If(rho.greaterThan(0.006), () => {
        const a = float(1).sub(exp(rho.mul(dz).mul(-15.0)));
        const w = T.mul(a);
        const sideLight = vec4(0).toVar();
        const depthLight = vec2(0).toVar();
        Loop({ start: int(0), end: int(6), type: 'int', name: 'l' }, ({ l }) => {
          const light = lights.element(l);
          const tau = float(0).toVar();
          Loop({ start: int(0), end: int(8), type: 'int', name: 'k' }, ({ k }) => {
            const step = steps.element(k);
            tau.addAssign(sampleRho(p.add(light.xyz.mul(step.x))).mul(step.y));
          });
          // Two exponentials stand in for multiple scattering: crisp creases that never fall to black.
          const t = tau.mul(light.w);
          const through = exp(t.negate()).mul(0.68).add(exp(t.mul(-0.22)).mul(0.32));
          If(l.equal(int(0)), () => { sideLight.x.assign(through); });
          If(l.equal(int(1)), () => { sideLight.y.assign(through); });
          If(l.equal(int(2)), () => { sideLight.z.assign(through); });
          If(l.equal(int(3)), () => { sideLight.w.assign(through); });
          If(l.equal(int(4)), () => { depthLight.x.assign(through); });
          If(l.equal(int(5)), () => { depthLight.y.assign(through); });
        });
        sideA.addAssign(sideLight.mul(w));
        sideB.addAssign(vec4(depthLight.x, depthLight.y, 0, 0).mul(w));
        thick.addAssign(rho.mul(dz));
        T.mulAssign(float(1).sub(a));
      });
      If(T.lessThan(0.004), () => { Break(); });
    });

    const alpha = float(1).sub(T);
    const slot = instanceIndex.add(uTile.mul(uint(TILE * TILE))).mul(uint(2));
    out.element(slot).assign(sideA);
    out.element(slot.add(uint(1))).assign(vec4(sideB.x, sideB.y, alpha, saturate(thick.mul(1.4))));
  })().compute(TILE * TILE);

  const size = TILE * ATLAS_COLS;
  const dataA = new Uint8Array(size * size * 4);
  const dataB = new Uint8Array(size * size * 4);
  const rng = new Rng(seed);

  for (let v = 0; v < ATLAS_VARIANTS; v++) {
    const wispy = v >= WISPY_FIRST;
    const list = lobes(rng, wispy);
    for (let i = 0; i < SPHERES; i++) spheres.array[i].copy(list[i]);
    uSeed.value.set(rng.range(0, 40), rng.range(0, 40), rng.range(0, 40));
    uWispy.value = wispy ? 1 : 0;
    uTile.value = v;
    renderer.compute(density);
    renderer.compute(march);
  }
  const pixels = new Float32Array(await renderer.getArrayBufferAsync(out.value));
  for (let v = 0; v < ATLAS_VARIANTS; v++) {
    const ox = (v % ATLAS_COLS) * TILE, oy = Math.floor(v / ATLAS_COLS) * TILE;
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        const src = ((v * TILE + y) * TILE + x) * 8;
        const dst = ((oy + y) * size + ox + x) * 4;
        for (let c = 0; c < 4; c++) {
          dataA[dst + c] = Math.round(Math.min(1, Math.max(0, pixels[src + c])) * 255);
          dataB[dst + c] = Math.round(Math.min(1, Math.max(0, pixels[src + 4 + c])) * 255);
        }
      }
    }
  }

  volume.dispose();
  perlin.dispose();
  density.dispose();
  march.dispose();
  out.value.dispose?.();

  const make = (data) => {
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  };
  return { a: make(dataA), b: make(dataB), dataA, dataB, size };
}
