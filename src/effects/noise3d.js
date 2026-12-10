// A small tiling 3D noise volume used to tear and churn the steam in world space.
//   R: soft fbm (4 cells per tile and up), G: billow (inverted cellular, round lumps), B: fine fbm.
// 64^3 on the CPU takes about 0.15 s once at load; it is a decision, not an accident.
import * as THREE from 'three/webgpu';
import { mulberry32 } from '../core/rng.js';

const N = 64;

function valueOctave(period, seed) {
  const rand = mulberry32(seed);
  const t = new Float32Array(period * period * period);
  for (let i = 0; i < t.length; i++) t[i] = rand();
  const out = new Float32Array(N * N * N);
  const idx = new Int32Array(N), idx1 = new Int32Array(N), w = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const f = (i / N) * period;
    const k = Math.floor(f);
    idx[i] = k % period; idx1[i] = (k + 1) % period;
    const u = f - k;
    w[i] = u * u * (3 - 2 * u);
  }
  let o = 0;
  for (let z = 0; z < N; z++) {
    const z0 = idx[z] * period * period, z1 = idx1[z] * period * period, wz = w[z];
    for (let y = 0; y < N; y++) {
      const y0 = idx[y] * period, y1 = idx1[y] * period, wy = w[y];
      for (let x = 0; x < N; x++) {
        const x0 = idx[x], x1 = idx1[x], wx = w[x];
        const a = t[z0 + y0 + x0] + (t[z0 + y0 + x1] - t[z0 + y0 + x0]) * wx;
        const b = t[z0 + y1 + x0] + (t[z0 + y1 + x1] - t[z0 + y1 + x0]) * wx;
        const c = t[z1 + y0 + x0] + (t[z1 + y0 + x1] - t[z1 + y0 + x0]) * wx;
        const d = t[z1 + y1 + x0] + (t[z1 + y1 + x1] - t[z1 + y1 + x0]) * wx;
        const ab = a + (b - a) * wy, cd = c + (d - c) * wy;
        out[o++] = ab + (cd - ab) * wz;
      }
    }
  }
  return out;
}

function cellular(cells, seed) {
  const rand = mulberry32(seed);
  const pts = new Float32Array(cells * cells * cells * 3);
  for (let i = 0; i < pts.length; i++) pts[i] = rand();
  const out = new Float32Array(N * N * N);
  let o = 0;
  for (let z = 0; z < N; z++) {
    const pz = (z / N) * cells, iz = Math.floor(pz);
    for (let y = 0; y < N; y++) {
      const py = (y / N) * cells, iy = Math.floor(py);
      for (let x = 0; x < N; x++) {
        const px = (x / N) * cells, ix = Math.floor(px);
        let best = 9;
        for (let dz = -1; dz <= 1; dz++) {
          const cz = (iz + dz + cells) % cells;
          for (let dy = -1; dy <= 1; dy++) {
            const cy = (iy + dy + cells) % cells;
            for (let dx = -1; dx <= 1; dx++) {
              const cx = (ix + dx + cells) % cells;
              const k = (cz * cells * cells + cy * cells + cx) * 3;
              const ex = ix + dx + pts[k] - px, ey = iy + dy + pts[k + 1] - py, ez = iz + dz + pts[k + 2] - pz;
              const d = ex * ex + ey * ey + ez * ez;
              if (d < best) best = d;
            }
          }
        }
        out[o++] = 1 - Math.min(1, Math.sqrt(best));
      }
    }
  }
  return out;
}

function stretch(field) {
  let lo = 1e9, hi = -1e9;
  for (const v of field) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const k = 255 / (hi - lo || 1);
  return (i) => Math.round((field[i] - lo) * k);
}

export function createNoise3D() {
  const total = N * N * N;
  const o4 = valueOctave(4, 301), o8 = valueOctave(8, 302), o16 = valueOctave(16, 303), o32 = valueOctave(32, 304);
  const w5 = cellular(5, 401), w10 = cellular(10, 402);
  const soft = new Float32Array(total), billow = new Float32Array(total), fine = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    soft[i] = o4[i] * 0.55 + o8[i] * 0.3 + o16[i] * 0.15;
    billow[i] = w5[i] * 0.66 + w10[i] * 0.34;
    fine[i] = o16[i] * 0.62 + o32[i] * 0.38;
  }
  const r = stretch(soft), g = stretch(billow), b = stretch(fine);
  const data = new Uint8Array(total * 4);
  for (let i = 0; i < total; i++) {
    data[i * 4] = r(i); data[i * 4 + 1] = g(i); data[i * 4 + 2] = b(i); data[i * 4 + 3] = 255;
  }
  const tex = new THREE.Data3DTexture(data, N, N, N);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

export const PERLIN_PERIOD = 16;      // lattice cells across the gradient-noise volume

/** Tiling Perlin noise (about -1..1, stored 0..1) for the puff bake: 4 texels per lattice cell. */
export function createPerlinVolume() {
  const rand = mulberry32(777);
  const P = PERLIN_PERIOD;
  const EDGES = [[1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1], [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1]];
  const grads = Array.from({ length: P * P * P }, () => EDGES[Math.floor(rand() * 12)]);
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const data = new Uint8Array(N * N * N * 4);
  let o = 0;
  for (let z = 0; z < N; z++) {
    const pz = (z * P) / N, iz = Math.floor(pz), fz = pz - iz, wz = fade(fz);
    for (let y = 0; y < N; y++) {
      const py = (y * P) / N, iy = Math.floor(py), fy = py - iy, wy = fade(fy);
      for (let x = 0; x < N; x++) {
        const px = (x * P) / N, ix = Math.floor(px), fx = px - ix, wx = fade(fx);
        let sum = 0;
        for (let c = 0; c < 8; c++) {
          const cx = c & 1, cy = (c >> 1) & 1, cz = c >> 2;
          const g = grads[((iz + cz) % P) * P * P + ((iy + cy) % P) * P + ((ix + cx) % P)];
          const dot = g[0] * (fx - cx) + g[1] * (fy - cy) + g[2] * (fz - cz);
          sum += dot * (cx ? wx : 1 - wx) * (cy ? wy : 1 - wy) * (cz ? wz : 1 - wz);
        }
        data[o] = Math.round(Math.min(1, Math.max(0, sum * 0.5 + 0.5)) * 255);
        data[o + 3] = 255;
        o += 4;
      }
    }
  }
  const tex = new THREE.Data3DTexture(data, N, N, N);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}
