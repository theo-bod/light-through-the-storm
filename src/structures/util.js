// Small shared helpers: points on and beside the line, baked skyline for long shadows, ground lookups.
import { SUN_DIR_XZ, GROUND_COLS, GROUND_ROWS, GROUND_HALF_D, GROUND_ROW_STEP } from '../world/config.js';
import { smoothstep } from '../core/math.js';

export function createHelpers(world) {
  const { track, terrain } = world;

  /** Frame of the line at depth z: centre, rail height, unit lateral (toward +x) and the slope. */
  function lineAt(z, out = {}) {
    const dx = track.slopeX(z);
    const hl = Math.hypot(dx, 1);
    out.z = z; out.x = track.X(z); out.y = track.Y(z);
    out.sx = 1 / hl; out.sz = -dx / hl;
    out.heading = Math.atan2(dx, 1);
    out.slopeY = track.slopeY(z);
    return out;
  }

  /** True world position `d` metres to the side (perpendicular) and `h` above the rail at z. */
  function side(f, d, h) {
    return [f.x + f.sx * d, f.y + h, f.z + f.sz * d];
  }

  const HORIZON = [10, 24, 44, 72, 110, 170, 260, 380, 560, 740];
  /** Tangent of the highest skyline toward the sun, as the terrain bakes it. */
  function horizonTan(x, y, z) {
    let best = -0.2;
    for (const t of HORIZON) {
      const h = terrain.naturalRaw(x + SUN_DIR_XZ[0] * t, z + SUN_DIR_XZ[1] * t, false);
      const s = (h - y - 2.2) / t;
      if (s > best) best = s;
    }
    return best;
  }

  /** 0 outside, rising to 1 a few metres inside a tunnel. */
  function tunnelDepth(z) {
    for (const seg of terrain.near(z)) {
      if (seg.type !== 'tunnel') continue;
      const [a, b] = terrain.tunnelSpan(seg);
      if (z > a && z < b) return smoothstep(0, 13, Math.min(z - a, b - z));
    }
    return 0;
  }

  /** Bilinear lookups in a chunk's ground strip (|d| <= 128). channel 'height' or 'horizon'. */
  function groundSampler(data) {
    const heights = data.ground.data, albedo = data.ground.albedo, z0 = data.z0;
    const read = (arr, comp, d, z) => {
      const u = Math.min(GROUND_COLS - 1.001, Math.max(0, d + GROUND_HALF_D));
      const v = Math.min(GROUND_ROWS - 1.001, Math.max(0, (z - z0) / GROUND_ROW_STEP));
      const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
      const at = (a, b) => arr[(b * GROUND_COLS + a) * 4 + comp];
      const top = at(i, j) + (at(i + 1, j) - at(i, j)) * fu;
      const bot = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * fu;
      return top + (bot - top) * fv;
    };
    return {
      height: (d, z) => read(heights, 0, d, z),
      horizon: (d, z) => read(albedo, 3, d, z),
    };
  }

  return { lineAt, side, horizonTan, tunnelDepth, groundSampler, track, terrain, world };
}
