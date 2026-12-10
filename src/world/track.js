// The railway centreline. Z is the direction of travel, so the line is a function x = X(z), y = Y(z),
// where Y is the rail head height. Arc length is tabulated so bogies can be placed exactly.
import { smoothstep, lerp } from '../core/math.js';
import { LAYOUT_BEGIN_Z } from './config.js';

const ARC_STEP = 1;
const X_STEP = 2;

export function createTrack(layout, noise) {
  const rawX = (z) => 66 * noise.noise1(z / 1280, 3) + 15 * noise.noise1(z / 540, 8);
  const rawY = (z) => 3.0 * noise.noise1(z / 1750, 12) + 0.9 * noise.noise1(z / 690, 19);

  // Stations are straight and level; viaducts and river bridges are level.
  const flatCache = new Map();
  const binCache = new Map();
  function flatteners(z) {
    const bin = Math.floor(z / 128);
    let list = binCache.get(bin);
    if (!list) {
      list = layout.inRange(bin * 128 - 440, bin * 128 + 570)
        .filter((s) => s.type === 'town' || s.type === 'viaduct' || s.type === 'river');
      binCache.set(bin, list);
    }
    return list;
  }
  function anchor(seg) {
    let a = flatCache.get(seg.index);
    if (!a) {
      const zc = seg.type === 'viaduct' ? seg.valley.z : seg.type === 'river' ? seg.river.z : seg.town.z;
      a = { zc, dx: (rawX(zc + 5) - rawX(zc - 5)) / 10, y: rawY(zc) };
      flatCache.set(seg.index, a);
    }
    return a;
  }

  // Stations straighten the line by blending the SLOPE and integrating it, so curvature stays gentle.
  function blendedSlope(z) {
    let slope = (rawX(z + 2) - rawX(z - 2)) / 4;
    for (const s of flatteners(z)) {
      if (s.type !== 'town') continue;
      const a = anchor(s);
      const w = smoothstep(430, 165, Math.abs(z - a.zc));
      if (w > 0) slope = lerp(slope, a.dx, w);
    }
    return slope;
  }
  const xs = [rawX(LAYOUT_BEGIN_Z)];
  function ensureX(i) {
    while (xs.length <= i) {
      const z = LAYOUT_BEGIN_Z + (xs.length - 1) * X_STEP;
      xs.push(xs[xs.length - 1] + blendedSlope(z + X_STEP / 2) * X_STEP);
    }
  }
  /** Catmull-Rom through the integrated table: smooth position and slope, O(1) lookup. */
  function X(z) {
    const f = Math.max(1, (z - LAYOUT_BEGIN_Z) / X_STEP);
    const i = Math.floor(f);
    ensureX(i + 2);
    const t = f - i;
    const p0 = xs[i - 1], p1 = xs[i], p2 = xs[i + 1], p3 = xs[i + 2];
    return p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
  }

  function Y(z) {
    let y = rawY(z);
    for (const s of flatteners(z)) {
      const a = anchor(s);
      const reach = s.type === 'viaduct' ? 420 : 320;
      const w = smoothstep(reach, reach - 170, Math.abs(z - a.zc));
      if (w > 0) y = lerp(y, a.y, w);
    }
    return y;
  }

  const slopeX = (z) => (X(z + 1) - X(z - 1)) / 2;
  const slopeY = (z) => (Y(z + 1) - Y(z - 1)) / 2;

  // arc[i] is the distance along the line at z = LAYOUT_BEGIN_Z + i * ARC_STEP
  const arc = [0];
  let lastX = X(LAYOUT_BEGIN_Z), lastY = Y(LAYOUT_BEGIN_Z);
  function extendArc() {
    const z = LAYOUT_BEGIN_Z + arc.length * ARC_STEP;
    const x = X(z), y = Y(z);
    arc.push(arc[arc.length - 1] + Math.hypot(x - lastX, y - lastY, ARC_STEP));
    lastX = x; lastY = y;
  }

  function sOfZ(z) {
    const f = Math.max(0, (z - LAYOUT_BEGIN_Z) / ARC_STEP);
    const i = Math.floor(f);
    while (arc.length <= i + 1) extendArc();
    return arc[i] + (arc[i + 1] - arc[i]) * (f - i);
  }

  function zOfS(s) {
    while (arc[arc.length - 1] <= s) extendArc();
    let lo = 0, hi = arc.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (arc[mid] <= s) lo = mid; else hi = mid;
    }
    const span = arc[hi] - arc[lo] || 1;
    return LAYOUT_BEGIN_Z + (lo + (s - arc[lo]) / span) * ARC_STEP;
  }

  /** Full frame at arc length s, in true (un-shifted) world coordinates. */
  function frameAt(s, out = {}) {
    const z = zOfS(s);
    const dx = slopeX(z), dy = slopeY(z);
    const len = Math.hypot(dx, dy, 1);
    out.s = s;
    out.x = X(z); out.y = Y(z); out.z = z;
    out.tx = dx / len; out.ty = dy / len; out.tz = 1 / len;   // unit tangent, forward
    const hl = Math.hypot(dx, 1);
    out.sx = 1 / hl; out.sz = -dx / hl;                        // unit horizontal vector toward +x side
    out.heading = Math.atan2(dx, 1);
    const k = (slopeX(z + 6) - slopeX(z - 6)) / 12;
    out.curvature = k / Math.pow(1 + dx * dx, 1.5);
    return out;
  }

  return { X, Y, slopeX, slopeY, sOfZ, zOfS, frameAt };
}
