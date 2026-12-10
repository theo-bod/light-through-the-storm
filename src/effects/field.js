// What the whole plume looks like from the camera, at low resolution: how much steam lies along each
// sight line, and the sunlight on the steam you can actually see there. A single sprite cannot know
// either, so without this every card lights its own rim and the plume reads as a heap of cotton balls.
// With it, only the true outer silhouette glows, the thick heart goes dark against the sun and the
// light flows across card boundaries as it would across one body.
//
// Splatted on the CPU on purpose: a few hundred soft discs on a 128 x 72 grid cost about 0.2 ms, need
// no extra render pass and give the same result on every machine.
import * as THREE from 'three/webgpu';

const W = 128, H = 72;
export const FIELD_RANGE = 6;        // optical depth stored as 1.0
const UNLIT = 0.7;                   // light assumed beside the plume, so filtered edges stay neutral

export function createField() {
  const thick = new Float32Array(W * H), lit = new Float32Array(W * H), belly = new Float32Array(W * H);
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) { data[i * 4 + 1] = 178; data[i * 4 + 2] = 200; data[i * 4 + 3] = 255; }
  const texture = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;

  let wasEmpty = false;

  /** `list` is the draw list, sorted back to front, each puff already carrying drawAlpha, sun and belly. */
  function splat(list, camera, frame) {
    if (!list.length && wasEmpty) return;
    wasEmpty = !list.length;
    thick.fill(0);
    lit.fill(UNLIT);
    belly.fill(0.78);
    const cam = frame.cameraTrue;
    const e = camera.matrixWorld.elements;
    const rx = e[0], ry = e[1], rz = e[2], ux = e[4], uy = e[5], uz = e[6];
    const fx = -e[8], fy = -e[9], fz = -e[10];
    const tanY = Math.tan((camera.fov * Math.PI) / 360) / camera.zoom;
    const tanX = tanY * camera.aspect;
    for (let n = 0; n < list.length; n++) {
      const p = list[n];
      const dx = p.px - cam.x, dy = p.py - cam.y, dz = p.pz - cam.z;
      const z = dx * fx + dy * fy + dz * fz;
      if (z < p.r * 0.3 + 0.4) continue;
      const gx = (((dx * rx + dy * ry + dz * rz) / z / tanX) * 0.5 + 0.5) * W - 0.5;
      const gy = (0.5 - ((dx * ux + dy * uy + dz * uz) / z / tanY) * 0.5) * H - 0.5;
      let rad = ((p.r * 0.94) / z / tanY) * H * 0.5;
      if (gx + rad < 0 || gx - rad > W - 1 || gy + rad < 0 || gy - rad > H - 1) continue;
      // A puff smaller than a cell keeps its total cover, spread over that cell.
      let energy = 1;
      if (rad < 1.1) { energy = (rad * rad) / 1.21; rad = 1.1; }
      rad = Math.min(rad, 36);
      // Torn steam is mostly holes, so it counts for much less than its card suggests.
      const depth = p.mass * (1 - 0.55 * p.drawEro) * (1 - 0.62 * p.brk) * 0.8 * energy;
      const x0 = Math.max(0, Math.ceil(gx - rad)), x1 = Math.min(W - 1, Math.floor(gx + rad));
      const y0 = Math.max(0, Math.ceil(gy - rad)), y1 = Math.min(H - 1, Math.floor(gy + rad));
      const inv = 1 / (rad * rad);
      const sun = p.sun, low = p.belly;
      for (let y = y0; y <= y1; y++) {
        const qy = (y - gy) * (y - gy) * inv;
        const row = y * W;
        for (let x = x0; x <= x1; x++) {
          const q = (x - gx) * (x - gx) * inv + qy;
          if (q >= 1) continue;
          const t = depth * (1 - q);
          const k = row + x;
          thick[k] += t;
          // Back-to-front "over", so the front of the plume decides what light is seen.
          const over = t / (1 + t);
          lit[k] += (sun - lit[k]) * over;
          belly[k] += (low - belly[k]) * over;
        }
      }
    }
    const scale = 255 / FIELD_RANGE;
    for (let k = 0, o = 0; k < W * H; k++, o += 4) {
      const t = thick[k] * scale;
      data[o] = t > 255 ? 255 : t;
      data[o + 1] = lit[k] * 255;
      data[o + 2] = belly[k] * 255;
    }
    texture.needsUpdate = true;
  }

  return { texture, splat };
}
