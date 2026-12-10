// A tileable field of small wind ripples, baked once. Every wave has a whole number of cycles per tile, so it
// repeats without seams. Each texel stores the slope AND the squared slope: when the mip chain averages the
// slopes away at a distance, (mean of squares - square of mean) still says how rough the water was there,
// which widens the sun's glitter path and softens the reflection instead of aliasing.
import * as THREE from 'three/webgpu';
import { mulberry32 } from '../core/rng.js';

const SIZE = 256;
const WAVES = 96;

export function createRippleTexture() {
  const rand = mulberry32(90210);
  const su = new Float64Array(SIZE * SIZE);
  const sv = new Float64Array(SIZE * SIZE);

  for (let w = 0; w < WAVES; w++) {
    // Log-uniform wavelengths from a third of the tile down to about seven texels.
    const mag = 3 * Math.pow(12, rand());
    // Mostly running with the wind (+u), some crossing it, so the pattern never reads as stripes.
    const spread = rand() < 0.25 ? (rand() - 0.5) * Math.PI * 2 : (rand() + rand() - 1) * 1.15;
    const m = Math.round(Math.cos(spread) * mag);
    const n = Math.round(Math.sin(spread) * mag);
    if (m === 0 && n === 0) continue;
    const k = Math.hypot(m, n);
    const amp = Math.pow(k, -1.5) * (0.55 + rand() * 0.9);
    const phase = rand() * Math.PI * 2;
    const ax = amp * m, ay = amp * n;
    // Step a unit phasor along each row instead of calling cos() per texel.
    const stepRe = Math.cos((Math.PI * 2 * m) / SIZE), stepIm = Math.sin((Math.PI * 2 * m) / SIZE);
    for (let y = 0; y < SIZE; y++) {
      const start = phase + (Math.PI * 2 * n * y) / SIZE;
      let re = Math.cos(start), im = Math.sin(start);
      for (let x = 0; x < SIZE; x++) {
        const i = y * SIZE + x;
        su[i] += ax * re;
        sv[i] += ay * re;
        const next = re * stepRe - im * stepIm;
        im = re * stepIm + im * stepRe;
        re = next;
      }
    }
  }

  // Normalise to unit RMS slope: the material sets the real steepness per layer.
  let energy = 0;
  for (let i = 0; i < su.length; i++) energy += su[i] * su[i] + sv[i] * sv[i];
  const scale = 1 / Math.sqrt(energy / su.length);

  const data = new Uint16Array(SIZE * SIZE * 4);
  const half = THREE.DataUtils.toHalfFloat;
  for (let i = 0; i < su.length; i++) {
    const a = su[i] * scale, b = sv[i] * scale;
    data[i * 4] = half(a);
    data[i * 4 + 1] = half(b);
    data[i * 4 + 2] = half(a * a);
    data[i * 4 + 3] = half(b * b);
  }
  const texture = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 16;
  texture.needsUpdate = true;
  return texture;
}
