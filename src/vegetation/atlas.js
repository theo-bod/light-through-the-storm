// Shared helpers for the procedural alpha atlases: coverage-preserving mipmaps with colour dilation.
// Plain box-filtered alpha makes alpha-tested foliage thin out and vanish with distance, so every
// level is re-scaled per cell until it keeps the same share of opaque texels as the full-size art.
import * as THREE from 'three/webgpu';

/** cells: [{x,y,w,h}] in level-0 texels. Returns a three DataTexture with a hand-built mip chain. */
export function makeCoverageTexture(rgba, width, height, cells, { levels = 7, cutoff = 0.5, anisotropy = 4, colorSpace = THREE.NoColorSpace, wrap = false } = {}) {
  const chain = [{ data: rgba, width, height }];
  // Level 0 coverage per cell is the target every smaller level tries to keep.
  const cut = cutoff * 255;
  const target = cells.map((c) => {
    let n = 0;
    for (let y = c.y; y < c.y + c.h; y++) for (let x = c.x; x < c.x + c.w; x++) if (rgba[(y * width + x) * 4 + 3] > cut) n++;
    return n / (c.w * c.h);
  });
  // Colour is averaged weighted by alpha so transparent texels never darken the edges.
  let prev = { data: rgba, width, height };
  for (let l = 1; l < levels; l++) {
    const w = Math.max(1, prev.width >> 1), h = Math.max(1, prev.height >> 1);
    const out = new Uint8Array(w * h * 4);
    const src = prev.data, sw = prev.width;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r = 0, g = 0, b = 0, a = 0, wsum = 0, pr = 0, pg = 0, pb = 0;
        for (let k = 0; k < 4; k++) {
          const sx = Math.min(prev.width - 1, x * 2 + (k & 1)), sy = Math.min(prev.height - 1, y * 2 + (k >> 1));
          const o = (sy * sw + sx) * 4;
          const al = src[o + 3];
          r += src[o] * al; g += src[o + 1] * al; b += src[o + 2] * al; wsum += al; a += al;
          pr += src[o]; pg += src[o + 1]; pb += src[o + 2];
        }
        const o = (y * w + x) * 4;
        if (wsum > 0) { out[o] = r / wsum; out[o + 1] = g / wsum; out[o + 2] = b / wsum; }
        else { out[o] = pr / 4; out[o + 1] = pg / 4; out[o + 2] = pb / 4; }
        out[o + 3] = a / 4;
      }
    }
    const level = { data: out, width: w, height: h };
    chain.push(level);
    prev = level;
  }
  // Dilate colour into fully transparent texels from the next coarser level.
  for (let l = chain.length - 2; l >= 0; l--) {
    const lv = chain[l], co = chain[l + 1];
    const d = lv.data;
    for (let y = 0; y < lv.height; y++) {
      for (let x = 0; x < lv.width; x++) {
        const o = (y * lv.width + x) * 4;
        if (d[o + 3] > 8) continue;
        const cx = Math.min(co.width - 1, x >> 1), cy = Math.min(co.height - 1, y >> 1);
        const p = (cy * co.width + cx) * 4;
        d[o] = co.data[p]; d[o + 1] = co.data[p + 1]; d[o + 2] = co.data[p + 2];
      }
    }
  }
  // Rescale alpha per cell so coverage survives.
  for (let l = 1; l < chain.length; l++) {
    const lv = chain[l];
    for (let ci = 0; ci < cells.length; ci++) {
      const c = cells[ci];
      const x0 = c.x >> l, y0 = c.y >> l, x1 = Math.max(x0 + 1, (c.x + c.w) >> l), y1 = Math.max(y0 + 1, (c.y + c.h) >> l);
      const alphas = [];
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) alphas.push(lv.data[(y * lv.width + x) * 4 + 3]);
      if (!alphas.length || target[ci] <= 0) continue;
      alphas.sort((a, b) => b - a);
      const keep = Math.min(alphas.length - 1, Math.max(0, Math.round(target[ci] * alphas.length) - 1));
      const threshold = Math.max(1, alphas[keep]);
      const scale = Math.min(3.2, Math.max(1, (cut + 1) / threshold));
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const o = (y * lv.width + x) * 4 + 3;
          lv.data[o] = Math.min(255, lv.data[o] * scale);
        }
      }
    }
  }
  const tex = new THREE.DataTexture(chain[0].data, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.mipmaps = chain;
  tex.generateMipmaps = false;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = anisotropy;
  tex.colorSpace = colorSpace;
  tex.wrapS = tex.wrapT = wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

export function canvasOf(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  return { canvas, ctx };
}

/** Encodes the data channels as a CSS colour: r = luminance, g and b are free data channels. */
export const enc = (r, g = 0, b = 0, a = 1) =>
  `rgba(${Math.max(0, Math.min(255, r * 255)) | 0},${Math.max(0, Math.min(255, g * 255)) | 0},${Math.max(0, Math.min(255, b * 255)) | 0},${a})`;

export function readRGBA(ctx, width, height) {
  const img = ctx.getImageData(0, 0, width, height);
  return new Uint8Array(img.data.buffer.slice(0));
}
