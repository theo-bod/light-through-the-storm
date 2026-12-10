// Wheels and wheelsets. A wheelset is built around its axle (the x axis) and spins about it.
// Crank convention: at angle a a pin sits at y = -r sin a, z = r cos a, which is exactly rotation.x = a
// applied to a pin that started straight ahead. Forward rolling increases the angle.
import { lathe, toAxis, cyl, extrudeSide } from './geo.js';
import { PAINT } from './livery.js';

const RAIL_X = 0.752;

const ring = (profile, seg) => toAxis(lathe(profile, seg, { crease: 0.55 }), 'x');

function tyre(bucket, R, seg, side) {
  const put = (part, style) => bucket.add(side < 0 ? part.mirrorX() : part, style);
  // flange and tread (the flange runs just inside the rail head)
  put(ring([[R - 0.085, 0.682], [R + 0.03, 0.688], [R + 0.032, 0.7], [R + 0.006, 0.714]], seg), PAINT.tyre);
  put(ring([[R + 0.006, 0.714], [R, 0.724], [R - 0.004, 0.822]], seg), PAINT.tread);
  put(ring([[R - 0.004, 0.822], [R - 0.016, 0.838]], seg), PAINT.rail);    // the worn chamfer
  put(ring([[R - 0.016, 0.838], [R - 0.02, 0.841]], seg), PAINT.black);
  put(ring([[R - 0.02, 0.841], [R - 0.07, 0.842], [R - 0.092, 0.826], [R - 0.098, 0.7], [R - 0.085, 0.682]], seg), PAINT.black);
}

/** A flat shape drawn in the wheel plane, [z, y], between two axial positions. */
const plateX = (bucket, pts, x0, x1, angle, side, style, bevel = 0.008) => {
  const part = extrudeSide(pts, x0, x1, { bevel, bevelSeg: 1 });
  part.rx(angle);
  bucket.add(side < 0 ? part.mirrorX() : part, style);
};

/**
 * One spoked wheel on the +x side (side = 1) or -x side.
 * crank: { angle, r, pinTo }; balance: half angle of the crescent weight opposite the crank.
 */
export function spokedWheel(bucket, { R, side, spokes, crank = null, balance = 0, seg = 48, paint = PAINT.gear }) {
  const put = (part, style) => bucket.add(side < 0 ? part.mirrorX() : part, style);
  tyre(bucket, R, seg, side);
  const rim = R - 0.092;
  put(ring([[rim + 0.006, 0.822], [rim - 0.028, 0.805], [rim - 0.035, 0.74], [rim + 0.006, 0.725]], seg), paint);
  const r0 = R * 0.14, r1 = rim - 0.015;
  const w0 = R > 0.8 ? 0.085 : 0.07, w1 = R > 0.8 ? 0.058 : 0.048;
  const phase = crank ? crank.angle : 0;
  for (let k = 0; k < spokes; k++) {
    const a = phase + ((k + 0.5) / spokes) * Math.PI * 2;
    plateX(bucket, [[-w0 / 2, r0], [w0 / 2, r0], [w1 / 2, r1], [-w1 / 2, r1]], 0.742, 0.806, a, side, paint, 0.012);
  }
  const hub = R > 0.8 ? 0.19 : R * 0.27;
  put(ring([[0, 0.7], [hub, 0.7], [hub, 0.81], [hub * 0.82, 0.85], [hub * 0.56, 0.857], [0, 0.857]], 24), paint);
  put(ring([[0.062, 0.857], [0.056, 0.878], [0.03, 0.884], [0, 0.884]], 14), PAINT.iron);
  if (crank) {
    // teardrop web from the hub out to the crank pin
    const pts = [];
    const rh = hub * 0.92, rp = 0.1;
    const beta = Math.acos((rh - rp) / crank.r);
    for (let k = 0; k <= 8; k++) { const a = -beta + (2 * beta * k) / 8; pts.push([crank.r + Math.cos(a) * rp, Math.sin(a) * rp]); }
    for (let k = 0; k <= 14; k++) { const a = beta + ((Math.PI * 2 - 2 * beta) * k) / 14; pts.push([Math.cos(a) * rh, Math.sin(a) * rh]); }
    plateX(bucket, pts, 0.78, 0.882, crank.angle, side, paint, 0.012);
    const pin = (part, style) => { part.at(0, 0, crank.r).rx(crank.angle); put(part, style); };
    pin(cyl(0.05, crank.pinTo - 0.86, 14, 'x').at((crank.pinTo + 0.86) / 2, 0, 0), PAINT.steel);
    pin(ring([[0, crank.pinTo], [0.068, crank.pinTo], [0.062, crank.pinTo + 0.025], [0.02, crank.pinTo + 0.032], [0, crank.pinTo + 0.032]], 6), PAINT.steel);
  }
  if (balance) {
    const pts = [];
    const ro = rim - 0.004;
    const at = (a, r) => [Math.cos(a) * r, -Math.sin(a) * r];
    for (let k = 0; k <= 14; k++) pts.push(at(Math.PI - balance + (2 * balance * k) / 14, ro));
    const a = pts[0], b = pts[pts.length - 1];
    for (let k = 13; k >= 1; k--) {
      const t = k / 14, bow = 1 - 4 * (t - 0.5) ** 2;
      pts.push([a[0] + (b[0] - a[0]) * t + 0.075 * bow * R, a[1] + (b[1] - a[1]) * t]);
    }
    plateX(bucket, pts, 0.762, 0.836, crank ? crank.angle : 0, side, paint, 0.007);
  }
}

/** Dished disc wheel with a bolted boss, as used under the coaches. */
export function discWheel(bucket, { R, side, seg = 32 }) {
  const put = (part, style) => bucket.add(side < 0 ? part.mirrorX() : part, style);
  tyre(bucket, R, seg, side);
  put(ring([[R - 0.094, 0.822], [R - 0.115, 0.79], [R - 0.2, 0.772], [0.16, 0.8], [0.13, 0.812]], seg), PAINT.gear);
  put(ring([[R - 0.094, 0.71], [0.12, 0.73]].reverse(), seg), PAINT.matte);
  put(ring([[0.13, 0.812], [0.105, 0.852], [0.07, 0.862], [0.06, 0.895], [0, 0.9]], 16), PAINT.gear);
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    put(cyl(0.021, 0.03, 6, 'x').at(0.8, Math.sin(a) * 0.215, Math.cos(a) * 0.215), PAINT.iron);
  }
  // two pale balance dabs so the spin can be seen
  put(cyl(0.032, 0.012, 8, 'x').at(0.792, 0.29, 0), PAINT.iron);
}

export function axle(bucket) {
  bucket.add(cyl(0.068, 1.42, 10, 'x'), PAINT.iron);
}

export { RAIL_X };
