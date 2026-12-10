// River crossings, one of two kinds chosen by the segment's seed: a low stone bridge of segmental arches
// with pointed cutwaters, or a riveted plate-girder bridge with hog-backed girders on stone piers.
import { hashFloat } from '../core/rng.js';
import { KIND } from './materials.js';
import { builtWriter, paint, setHorizon } from './buildkit.js';
import { createBridgeContext, writeArchBay, writeCornice, writeDeck, writePillar, DECK, STRING_BOTTOM } from './bridgekit.js';

export function* buildRiverBridge({ helpers, materials }, seg, emit) {
  const { track, terrain } = helpers;
  const [a, b] = terrain.bridgeSpan(seg);
  const features = terrain.features(seg);
  const sA = track.sOfZ(a) - 0.6, sB = track.sOfZ(b) + 0.6;
  const zRef = Math.round((a + b) / 2);
  const stone = hashFloat(seg.index, 77) < 0.55;
  const kit = createBridgeContext(helpers, zRef, stone ? 0.55 + hashFloat(seg.seed, 5) * 0.4 : 0.3, sA - 4, sB + 4);
  const rand = (i, k) => hashFloat(i, k, seg.seed & 0xffff);
  const waterAt = (s) => features.level - kit.frame(s).y;
  const w = kit.makeWriter();
  yield;

  /** A pier standing in the stream with pointed noses to part the current, upstream and down. */
  function pier(s, thickness, halfWidth, top, { noses = true } = {}) {
    const bed = Math.min(kit.ground(s, -halfWidth), kit.ground(s, halfWidth), kit.ground(s, 0)) - 1.2;
    const bottom = Math.min(bed, waterAt(s) - 2.2);
    const water = waterAt(s);
    const ring = (y, grow) => ({ s0: s - thickness / 2 - grow, s1: s + thickness / 2 + grow, d0: -halfWidth - grow * 0.4, d1: halfWidth + grow * 0.4, y });
    kit.block(w, ring(top, 0), ring(bottom, 0.28), { ledge: top, base: water - 0.2 }, { bottom: true, top: true });
    kit.block(w, ring(top + 0.08, 0.16), ring(top - 0.24, 0.16), { ledge: top + 0.1, base: water - 0.2, part: 2 });
    if (!noses) return;
    const capY = Math.min(top - 0.35, water + 1.35);
    for (const sign of [-1, 1]) {
      const nose = (y, grow) => [s, sign * (halfWidth + 2.1 + grow), y];
      for (const dir of [-1, 1]) {
        const t = thickness / 2 + 0.06;
        const c = [[s + dir * (t + 0.24), sign * halfWidth, bottom], nose(bottom, 0.35), nose(capY, 0), [s + dir * t, sign * halfWidth, capY]];
        const n0 = kit.along(s, dir), n1 = kit.side(s, sign);
        const n = [n0[0] * 0.8 + n1[0] * 0.6, 0, n0[2] * 0.8 + n1[2] * 0.6];
        kit.face(w, c, n, { ledge: capY, base: water - 0.25 });
        kit.face(w, [[s + dir * t, sign * halfWidth, capY], nose(capY, 0), [s, sign * halfWidth, capY + 0.95], [s + dir * 0.04, sign * halfWidth, capY + 0.95]],
          [n[0] * 0.65, 0.76, n[2] * 0.65], { ledge: capY + 1, base: water - 0.25, part: 2 });
      }
    }
  }

  /** Bank seat with splayed wing walls where the bridge meets the embankment. */
  function abutment(end, dir, halfWidth) {
    const s0 = end - dir * 1.2, s1 = end + dir * 2.6;
    const lo = Math.min(kit.ground(s0, 0), kit.ground(s0, -9), kit.ground(s0, 9), waterAt(end)) - 1.6;
    kit.block(w, { s0: Math.min(s0, s1), s1: Math.max(s0, s1), d0: -halfWidth - 0.15, d1: halfWidth + 0.15, y: STRING_BOTTOM - 0.02 },
      { s0: Math.min(s0, s1), s1: Math.max(s0, s1), d0: -halfWidth - 0.45, d1: halfWidth + 0.45, y: lo }, { ledge: STRING_BOTTOM, base: waterAt(end) - 0.2 }, { bottom: true, top: true });
    for (const sign of [-1, 1]) {
      const reach = 6.5;
      const from = [s1 - dir * 1.4, sign * (halfWidth + 0.1)], to = [s1 - dir * 4.4, sign * (halfWidth + reach)];
      const yFrom = STRING_BOTTOM + 0.05, yTo = Math.max(waterAt(end) + 0.8, kit.ground(to[0], to[1]) + 0.35);
      const t = 0.7;
      const quad = (c, n, opts) => kit.face(w, c, n, opts);
      const n = kit.along(from[0], -dir);
      quad([[from[0], from[1], lo], [to[0], to[1], lo], [to[0], to[1], yTo], [from[0], from[1], yFrom]], n, { ledge: yFrom, base: waterAt(end) - 0.2 });
      quad([[from[0] + dir * t, from[1], lo], [to[0] + dir * t, to[1], lo], [to[0] + dir * t, to[1], yTo], [from[0] + dir * t, from[1], yFrom]], kit.along(from[0], dir), { ledge: yFrom });
      quad([[from[0] - dir * 0.12, from[1], yFrom + 0.2], [to[0] - dir * 0.12, to[1], yTo + 0.2], [to[0] + dir * (t + 0.12), to[1], yTo + 0.2], [from[0] + dir * (t + 0.12), from[1], yFrom + 0.2]], [0, 1, 0], { part: 2, ledge: yFrom + 0.2 });
      quad([[from[0] - dir * 0.12, from[1], yFrom - 0.1], [to[0] - dir * 0.12, to[1], yTo - 0.1], [to[0] - dir * 0.12, to[1], yTo + 0.2], [from[0] - dir * 0.12, from[1], yFrom + 0.2]], n, { part: 2, ledge: yFrom + 0.3 });
      quad([[to[0], to[1], lo], [to[0] + dir * t, to[1], lo], [to[0] + dir * t, to[1], yTo + 0.2], [to[0], to[1], yTo + 0.2]], kit.side(to[0], sign), { ledge: yTo });
    }
  }

  const length = sB - sA;
  if (stone) {
    const HALF = 3.55;
    const spans = Math.max(2, Math.round(length / 15.5));
    const bay = length / spans;
    const PIER = 2.0;
    const halfSpan = (bay - PIER) / 2;
    const crown = -1.68;
    let rise = 0;
    for (let i = 0; i < spans; i++) rise = Math.max(rise, Math.min(halfSpan * 0.55, crown - waterAt(sA + (i + 0.5) * bay) - 0.45));
    rise = Math.max(1.4, rise);
    for (let i = 0; i < spans; i++) {
      writeArchBay(kit, w, {
        sa: sA + i * bay, sb: sA + (i + 1) * bay, halfWidth: HALF, crown, rise, halfSpan, ring: 0.55,
        base: (s) => waterAt(s) - 0.2, segments: 18, voussoir: 0.44, seed: i * 13 + 2, rand,
      });
      yield;
    }
    for (let i = 1; i < spans; i++) {
      pier(sA + i * bay, PIER, HALF, crown - rise);
      // pilaster and parapet refuge over each pier
      for (const sign of [-1, 1]) {
        const s = sA + i * bay;
        const rect = (grow, y) => ({ s0: s - 0.75 - grow, s1: s + 0.75 + grow, d0: sign * (HALF - 0.05), d1: sign * (HALF + 0.3 + grow), y });
        kit.block(w, rect(0, 0.3), rect(0, crown - rise), { ledge: STRING_BOTTOM, base: waterAt(s) - 0.2 }, { bottom: true });
        kit.block(w, rect(0.12, 0.5), rect(0.12, 0.3), { ledge: 0.5, part: 2 });
      }
    }
    writeCornice(kit, w, sA - 2.6, sB + 2.6, HALF, 2.6);
    writeDeck(kit, w, sA - 2.6, sB + 2.6, HALF, 5);
    abutment(sA, -1, HALF);
    abutment(sB, 1, HALF);
    for (const [s, dir] of [[sA, -1], [sB, 1]]) for (const sign of [-1, 1]) writePillar(kit, w, s + dir * 3.1, sign * (HALF - 0.1), 0.95, 0.75);
    yield;
    emit(w.geometry(), materials.masonry, zRef, { cast: true, name: 'stone-river-bridge' });
    return;
  }

  // ---------------------------------------------------------------- riveted plate girders
  const spans = Math.max(2, Math.round(length / 19));
  const bay = length / spans;
  const HALF = 3.62;
  const seat = -2.35;
  for (let i = 1; i < spans; i++) pier(sA + i * bay, 2.4, 3.95, seat - 0.12);
  abutment(sA, -1, 3.8);
  abutment(sB, 1, 3.8);
  for (const [s, dir] of [[sA, -1], [sB, 1]]) for (const sign of [-1, 1]) writePillar(kit, w, s + dir * 1.9, sign * 4.05, 1.05, 1.05);
  writeDeck(kit, w, sA - 2.4, sA, 3.55, 3);
  writeDeck(kit, w, sB, sB + 2.4, 3.55, 3);
  yield;
  emit(w.geometry(), materials.masonry, zRef, { cast: true, name: 'girder-piers' });

  const iron = builtWriter();
  const mid = kit.frame((sA + sB) / 2);
  setHorizon(iron, helpers.horizonTan(mid.x, mid.y, mid.z));
  const paintHex = hashFloat(seg.seed, 9) < 0.5 ? 0x6e3a2c : 0x3f4d4a;
  /** hexahedron from two cross sections [(d, y) x4] at stations s0 and s1 */
  const bar = (s0, s1, d0, d1, y0, y1, y0b = y0, y1b = y1) => iron.hexa(
    [kit.P(s0, d0, y0), kit.P(s1, d0, y0b), kit.P(s1, d1, y0b), kit.P(s0, d1, y0)],
    [kit.P(s0, d0, y1), kit.P(s1, d0, y1b), kit.P(s1, d1, y1b), kit.P(s0, d1, y1)],
  );
  const BOTTOM = -2.28;
  for (let i = 0; i < spans; i++) {
    const s0 = sA + i * bay + 0.18, s1 = sA + (i + 1) * bay - 0.18;
    const top = (t) => 0.36 + 0.62 * Math.sin(Math.PI * Math.min(1, Math.max(0, t * 1.15 - 0.075)));
    const N = 16;
    for (const sign of [-1, 1]) {
      const d = sign * HALF;
      for (let k = 0; k < N; k++) {
        const t0 = k / N, t1 = (k + 1) / N;
        const p = s0 + (s1 - s0) * t0, q = s0 + (s1 - s0) * t1;
        paint(iron, KIND.IRON, paintHex);
        bar(p, q, d - 0.035, d + 0.035, BOTTOM, top(t0), BOTTOM, top(t1));                                  // web
        bar(p, q, d - 0.24, d + 0.24, top(t0) - 0.03, top(t0) + 0.07, top(t1) - 0.03, top(t1) + 0.07);      // top flange
        bar(p, q, d - 0.24, d + 0.24, BOTTOM - 0.1, BOTTOM + 0.02);                                         // bottom flange
        // rivet rows along both flanges, outer face
        paint(iron, KIND.RUST, 0x5a3426);
        for (let r = 0; r < 7; r++) {
          const u = (r + 0.5) / 7, s = p + (q - p) * u;
          const y = top(t0 + (t1 - t0) * u);
          for (const yy of [y - 0.13, BOTTOM + 0.13]) {
            iron.cube(...kit.P(s, d + sign * 0.048, yy), 0.05, 0.05, 0.05, { side0: true });
          }
        }
      }
      for (let k = 0; k <= N; k++) {
        const t = k / N, s = s0 + (s1 - s0) * t;
        paint(iron, KIND.IRON, paintHex);
        bar(s - 0.045, s + 0.045, d + sign * 0.03, d + sign * 0.21, BOTTOM, top(t) - 0.02);                // stiffener
        bar(s - 0.045, s + 0.045, d - sign * 0.2, d - sign * 0.03, BOTTOM, top(t) - 0.02);
        paint(iron, KIND.RUST, 0x5a3426);
        for (let y = BOTTOM + 0.35; y < top(t) - 0.25; y += 0.21) iron.cube(...kit.P(s, d + sign * 0.222, y), 0.04, 0.045, 0.045);
      }
      paint(iron, KIND.IRON, 0x23231f);
      for (const s of [s0 + 0.25, s1 - 0.25]) bar(s - 0.3, s + 0.3, d - 0.3, d + 0.3, seat - 0.02, BOTTOM - 0.1);   // bearings
      yield;
    }
    // cross girders, rail bearers and the diagonal bracing seen from below
    for (let s = s0 + 0.4; s < s1; s += 2.4) {
      paint(iron, KIND.IRON, 0x2d2c28);
      bar(s - 0.09, s + 0.09, -HALF, HALF, -1.75, DECK - 0.06);
      const e = Math.min(s1 - 0.4, s + 2.4);
      iron.beam(kit.P(s, -HALF + 0.1, -2.1), kit.P(e, HALF - 0.1, -2.1), 0.1, 0.05);
      iron.beam(kit.P(s, HALF - 0.1, -2.1), kit.P(e, -HALF + 0.1, -2.1), 0.1, 0.05);
    }
    for (const d of [-0.75, 0.75]) { paint(iron, KIND.IRON, 0x2d2c28); bar(s0, s1, d - 0.08, d + 0.08, -1.5, DECK - 0.06); }
    paint(iron, KIND.TIMBER, 0x40362a);
    bar(s0 - 0.18, s1 + 0.18, -HALF + 0.05, HALF - 0.05, DECK - 0.07, DECK);
    yield;
  }
  emit(iron.geometry(), materials.built, zRef, { cast: true, name: 'plate-girders' });
}
