// Shared masonry grammar for the viaducts and bridges: everything is authored along the curving line in
// (arc length, lateral d, height above rail) and bent onto the track as it is written.
import { Writer } from './writer.js';

export const DECK = -0.80;
export const STRING_BOTTOM = -1.12;

export function createBridgeContext(helpers, zRef, warmth, s0, s1) {
  const { track, terrain } = helpers;
  const frames = new Map();
  /** Frame of the line at arc length s (cached: thousands of vertices share a few hundred stations). */
  function frame(s) {
    const key = Math.round(s * 200);
    let f = frames.get(key);
    if (!f) {
      const z = track.zOfS(s);
      f = helpers.lineAt(z, {});
      frames.set(key, f);
    }
    return f;
  }
  /** Local mesh coordinates of (s, d, y). */
  function P(s, d, y) {
    const f = frame(s);
    return [f.x + f.sx * d, f.y + y, f.z - zRef + f.sz * d];
  }
  /** Outward unit normals in the local frame at s. */
  const side = (s, sign, up = 0) => { const f = frame(s); const l = Math.hypot(1, up); return [(f.sx * sign) / l, up / l, (f.sz * sign) / l]; };
  const along = (s, sign, up = 0) => { const f = frame(s); const l = Math.hypot(1, up); return [(-f.sz * sign) / l, up / l, (f.sx * sign) / l]; };
  /** Ground height relative to the rail at (s, d). */
  function ground(s, d) {
    const f = frame(s);
    return terrain.height(f.x + f.sx * d, f.z + f.sz * d) - f.y;
  }

  // skyline toward the sun at deck level and in the valley floor below, sampled along the bridge
  const KEYS = 12;
  const deckH = [], lowH = [], lowY = [];
  for (let k = 0; k <= KEYS; k++) {
    const s = s0 + ((s1 - s0) * k) / KEYS;
    const f = frame(s);
    const g = Math.min(ground(s, 0), -6);
    deckH.push(helpers.horizonTan(f.x, f.y, f.z));
    lowH.push(helpers.horizonTan(f.x, f.y + g, f.z));
    lowY.push(g);
  }
  function horizon(s, y) {
    const u = Math.min(KEYS - 0.001, Math.max(0, ((s - s0) / (s1 - s0)) * KEYS));
    const k = Math.floor(u), t = u - k;
    const top = deckH[k] + (deckH[k + 1] - deckH[k]) * t;
    const bot = lowH[k] + (lowH[k + 1] - lowH[k]) * t;
    const floor = lowY[k] + (lowY[k + 1] - lowY[k]) * t;
    const h = Math.min(1, Math.max(0, y / floor));
    return top + (bot - top) * h;
  }

  const makeWriter = () => new Writer({ aStone: 4, aWall: 3 });

  /** Per-vertex data: ledge = y of the ledge above, base = ground height below (for damp and moss). */
  function data(s, y, { ledge = STRING_BOTTOM, base = -200, ao = 1, soot = 0, part = 0 } = {}) {
    return { aStone: [Math.max(0, ledge - y), Math.max(0, y - base), ao, soot], aWall: [warmth, horizon(s, y), part] };
  }

  /**
   * Quad from four (s, d, y) corners. `normal` is a local vector. opts feed data(); uv defaults to
   * (distance along the bridge or across it, height).
   */
  function face(w, c, normal, opts = {}, uvs = null) {
    const points = c.map(([s, d, y]) => P(s, d, y));
    const vals = c.map(([s, , y], i) => data(s, y, Array.isArray(opts) ? opts[i] : opts));
    const uv = uvs ?? c.map(([s, d, y], i) => {
      const n = Array.isArray(normal[0]) ? normal[i] : normal;
      if (Math.abs(n[1]) > 0.72) return [s - s0, d];
      const f = frame(s);
      const lateral = Math.abs(n[0] * f.sx + n[2] * f.sz);
      return [lateral > 0.7 ? s - s0 : d + (s - s0) * 0.001, y];
    });
    w.quad(points[0], points[1], points[2], points[3], normal, uv, vals);
  }

  /**
   * Sweep a (d, y) profile along s on one side (sign). profile: [[d, y], ...] going from the inner foot
   * round to the outer foot; each segment is flat shaded. part may vary per segment.
   */
  function sweep(w, sFrom, sTo, step, sign, profile, opts = {}, parts = null) {
    const n = Math.max(1, Math.ceil((sTo - sFrom) / step));
    const cd = profile.reduce((a, p) => a + p[0], 0) / profile.length;
    const cy = profile.reduce((a, p) => a + p[1], 0) / profile.length;
    let vAcc = 0;
    for (let i = 0; i < profile.length - 1; i++) {
      const [d0, y0] = profile[i], [d1, y1] = profile[i + 1];
      const len = Math.hypot(d1 - d0, y1 - y0);
      let nd = y1 - y0, ny = -(d1 - d0);
      const l = Math.hypot(nd, ny) || 1;
      nd /= l; ny /= l;
      if (nd * ((d0 + d1) / 2 - cd) + ny * ((y0 + y1) / 2 - cy) < 0) { nd = -nd; ny = -ny; }
      const o = { ...opts, part: parts ? parts[i] : opts.part };
      for (let k = 0; k < n; k++) {
        const a = sFrom + ((sTo - sFrom) * k) / n, b = sFrom + ((sTo - sFrom) * (k + 1)) / n;
        const fa = frame(a), fb = frame(b);
        const na = [fa.sx * nd * sign, ny, fa.sz * nd * sign], nb = [fb.sx * nd * sign, ny, fb.sz * nd * sign];
        const flat = Math.abs(ny) > 0.72;
        const v0 = flat ? d0 * sign : y0, v1 = flat ? d1 * sign : y1;
        face(w, [[a, d0 * sign, y0], [b, d0 * sign, y0], [b, d1 * sign, y1], [a, d1 * sign, y1]], [na, nb, nb, na], o,
          [[a - s0, v0], [b - s0, v0], [b - s0, v1], [a - s0, v1]]);
      }
      vAcc += len;
    }
    return vAcc;
  }

  /** End cap of a swept profile at s, facing along the line. */
  function cap(w, s, sign, profile, dir, opts = {}) {
    const pts = profile.map(([d, y]) => P(s, d * sign, y));
    const vals = profile.map(([, y]) => data(s, y, opts));
    w.poly(pts, along(s, dir), profile.map(([d, y]) => [d, y]), vals);
  }

  /**
   * A block between stations sa..sb whose faces may batter. Each of bottom/top gives { d0, d1, y }.
   * `ends` shifts s for the bottom (for battered pier faces): bottom spans saB..sbB.
   */
  function block(w, top, bottom, opts = {}, skip = {}) {
    const t = top, b = bottom;
    const T = [[t.s0, t.d0, t.y], [t.s1, t.d0, t.y], [t.s1, t.d1, t.y], [t.s0, t.d1, t.y]];
    const B = [[b.s0, b.d0, b.y], [b.s1, b.d0, b.y], [b.s1, b.d1, b.y], [b.s0, b.d1, b.y]];
    const sm = (t.s0 + t.s1) / 2;
    const dSign = Math.sign(t.d1 - t.d0) || 1;
    const h = Math.max(0.01, t.y - b.y);
    if (!skip.top) face(w, [T[0], T[1], T[2], T[3]], [0, 1, 0], { ...opts, part: skip.topPart ?? opts.part });
    if (!skip.bottom) face(w, [B[0], B[1], B[2], B[3]], [0, -1, 0], { ...opts, ao: (opts.ao ?? 1) * 0.6 });
    // faces looking sideways
    if (!skip.d0) face(w, [B[0], B[1], T[1], T[0]], side(sm, -dSign, Math.abs(b.d0 - t.d0) / h), opts);
    if (!skip.d1) face(w, [B[3], B[2], T[2], T[3]], side(sm, dSign, Math.abs(b.d1 - t.d1) / h), opts);
    // faces looking along the line
    if (!skip.s0) face(w, [B[0], B[3], T[3], T[0]], along(t.s0, -1, Math.abs(b.s0 - t.s0) / h), skip.sOpts ?? opts);
    if (!skip.s1) face(w, [B[1], B[2], T[2], T[1]], along(t.s1, 1, Math.abs(b.s1 - t.s1) / h), skip.sOpts ?? opts);
  }

  return { frame, P, side, along, ground, horizon, makeWriter, data, face, sweep, cap, block, s0, s1, zRef, warmth };
}

/** Parapet and string course on both sides from sFrom to sTo. */
export function writeCornice(kit, w, sFrom, sTo, halfWidth, step) {
  const out = halfWidth + 0.07;
  const string = [
    [halfWidth - 0.05, STRING_BOTTOM], [halfWidth + 0.2, STRING_BOTTOM + 0.06], [halfWidth + 0.28, STRING_BOTTOM + 0.15],
    [halfWidth + 0.28, DECK - 0.02], [halfWidth + 0.06, DECK + 0.02],
  ];
  const parapet = [
    [halfWidth - 0.28, DECK - 0.01], [halfWidth - 0.28, 0.18], [halfWidth - 0.36, 0.18], [halfWidth - 0.36, 0.27],
    [halfWidth - 0.14, 0.37], [halfWidth + 0.14, 0.27], [halfWidth + 0.14, 0.18], [out, 0.18], [out, DECK - 0.01],
  ];
  for (const sign of [-1, 1]) {
    kit.sweep(w, sFrom, sTo, step, sign, string, { ledge: DECK, part: 2 });
    kit.sweep(w, sFrom, sTo, step, sign, parapet, { ledge: 0.18 }, [0, 2, 2, 2, 2, 2, 2, 0]);
    for (const [s, dir] of [[sFrom, -1], [sTo, 1]]) {
      kit.cap(w, s, sign, parapet, dir, { ledge: 0.18, part: 0 });
      kit.cap(w, s, sign, string, dir, { ledge: DECK, part: 2 });
    }
  }
}

/** Walking surface under the ballast. */
export function writeDeck(kit, w, sFrom, sTo, halfWidth, step) {
  const n = Math.max(1, Math.ceil((sTo - sFrom) / step));
  const e = halfWidth - 0.26;
  for (let k = 0; k < n; k++) {
    const a = sFrom + ((sTo - sFrom) * k) / n, b = sFrom + ((sTo - sFrom) * (k + 1)) / n;
    kit.face(w, [[a, -e, DECK], [b, -e, DECK], [b, e, DECK], [a, e, DECK]], [0, 1, 0], { part: 3, ledge: 0, ao: 0.85 });
  }
}

/** Square pier of the parapet with a pyramid cap, closing off each end of a bridge. */
export function writePillar(kit, w, s, d, size = 1.0, top = 0.82) {
  const h = size / 2;
  const rect = (grow, y) => ({ s0: s - h - grow, s1: s + h + grow, d0: d - h - grow, d1: d + h + grow, y });
  kit.block(w, rect(0, top), rect(0, DECK - 0.9), { ledge: top, part: 0 });
  kit.block(w, rect(0.11, top + 0.18), rect(0.11, top), { ledge: top + 0.2, part: 2 });
  kit.block(w, rect(-h + 0.06, top + 0.52), rect(0.06, top + 0.18), { ledge: top + 0.5, part: 2 }, { bottom: true });
}

/**
 * Spandrel walls with an arch cut through, the voussoir ring on each face and the barrel soffit.
 * rise < radius gives a segmental arch. halfSpan is half the clear opening.
 */
export function writeArchBay(kit, w, { sa, sb, halfWidth, crown, rise, halfSpan, ring, base, segments = 28, voussoir = 0.56, seed = 1, rand }) {
  const sc = (sa + sb) / 2;
  const radius = (halfSpan * halfSpan + rise * rise) / (2 * rise);
  const centreY = crown - radius;
  const spring = crown - rise;
  const a0 = Math.asin(Math.min(1, halfSpan / radius));   // half angle from the vertical
  const arcPoint = (t, r = radius) => [sc + r * Math.sin(t), centreY + r * Math.cos(t)];
  const curve = [];
  for (let i = 0; i <= segments; i++) curve.push(arcPoint(-a0 + (2 * a0 * i) / segments));

  // wall columns from pier centre to pier centre
  const columns = [[sa, spring], ...curve.map(([s, y]) => [s, y]), [sb, spring]];
  for (const sign of [-1, 1]) {
    const d = halfWidth * sign;
    for (let i = 0; i < columns.length - 1; i++) {
      const [s0, y0] = columns[i], [s1, y1] = columns[i + 1];
      if (s1 - s0 < 1e-4) continue;
      kit.face(w, [[s0, d, y0], [s1, d, y1], [s1, d, STRING_BOTTOM], [s0, d, STRING_BOTTOM]],
        [kit.side(s0, sign), kit.side(s1, sign), kit.side(s1, sign), kit.side(s0, sign)], { base: base(s0), ledge: STRING_BOTTOM });
    }
  }

  // barrel
  let arc = 0;
  for (let i = 0; i < segments; i++) {
    const t0 = -a0 + (2 * a0 * i) / segments, t1 = -a0 + (2 * a0 * (i + 1)) / segments;
    const [s0, y0] = arcPoint(t0), [s1, y1] = arcPoint(t1);
    const len = radius * (t1 - t0);
    const nAt = (t, s) => { const f = kit.frame(s); const sn = -Math.sin(t); return [-f.sz * sn, -Math.cos(t), f.sx * sn]; };
    const bands = [-halfWidth, -halfWidth * 0.62, halfWidth * 0.62, halfWidth];
    for (let k = 0; k < 3; k++) {
      const shade = (d) => (Math.abs(d) >= halfWidth - 0.01 ? 0.84 : 0.6);
      const opts = (d, y, s) => ({ base: base(s), ledge: crown - 0.4, ao: shade(d) });
      kit.face(w, [[s0, bands[k], y0], [s1, bands[k], y1], [s1, bands[k + 1], y1], [s0, bands[k + 1], y0]],
        [nAt(t0, s0), nAt(t1, s1), nAt(t1, s1), nAt(t0, s0)],
        [opts(bands[k], y0, s0), opts(bands[k], y1, s1), opts(bands[k + 1], y1, s1), opts(bands[k + 1], y0, s0)],
        [[bands[k], arc], [bands[k], arc + len], [bands[k + 1], arc + len], [bands[k + 1], arc]]);
    }
    arc += len;
  }

  // voussoirs: individual wedge stones standing a little proud of the wall, with a taller keystone
  let count = Math.max(7, Math.round((2 * a0 * (radius + ring * 0.5)) / voussoir));
  if (count % 2 === 0) count++;
  for (const sign of [-1, 1]) {
    for (let i = 0; i < count; i++) {
      const key = i === (count - 1) / 2;
      const gap = 0.012 / radius;
      const t0 = -a0 + (2 * a0 * i) / count + gap, t1 = -a0 + (2 * a0 * (i + 1)) / count - gap;
      const r0 = radius - (key ? 0.05 : 0), r1 = radius + ring + (key ? 0.2 : (rand(i, seed) - 0.5) * 0.045);
      const proud = (key ? 0.19 : 0.1) + rand(i, seed + 3) * 0.03;
      const A = arcPoint(t0, r0), B = arcPoint(t1, r0), C = arcPoint(t1, r1), D = arcPoint(t0, r1);
      const front = (halfWidth + proud) * sign, back = (halfWidth - 0.02) * sign;
      const ao = 0.9 + rand(i, seed + 7) * 0.2;
      const o = { base: base(sc), ledge: STRING_BOTTOM, part: 1, ao };
      const uvShift = rand(i, seed + 11) * 40;
      const q = (pts) => pts.map(([s, y]) => [s - kit.s0 + uvShift, y + uvShift * 0.37]);
      kit.face(w, [[A[0], front, A[1]], [B[0], front, B[1]], [C[0], front, C[1]], [D[0], front, D[1]]], kit.side(sc, sign), o, q([A, B, C, D]));
      const sides = [
        [D, C, [Math.sin((t0 + t1) / 2), Math.cos((t0 + t1) / 2)]],        // extrados
        [A, D, [-Math.cos(t0), Math.sin(t0)]],
        [B, C, [Math.cos(t1), -Math.sin(t1)]],
        [A, B, [-Math.sin((t0 + t1) / 2), -Math.cos((t0 + t1) / 2)]],      // intrados return
      ];
      for (const [P0, P1, [ns, ny]] of sides) {
        const f = kit.frame(sc);
        kit.face(w, [[P0[0], back, P0[1]], [P1[0], back, P1[1]], [P1[0], front, P1[1]], [P0[0], front, P0[1]]],
          [-f.sz * ns, ny, f.sx * ns], o, [[0, uvShift], [0.5, uvShift], [0.5, uvShift + 0.1], [0, uvShift + 0.1]]);
      }
    }
  }
  return { spring, radius };
}
