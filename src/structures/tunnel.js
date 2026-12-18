// Tunnels: cut-stone portals set exactly into the cut in the terrain mesh, battered wing walls that face
// the sides of the approach cutting, ivy, and a brick-lined bore that follows the curve between them.
import * as THREE from 'three/webgpu';
import { Writer } from './writer.js';
import { hashFloat } from '../core/rng.js';
import { lin } from '../core/math.js';
import { TUNNEL_HALF_W, TUNNEL_SPRING } from '../world/config.js';
import { COLUMNS } from '../world/chunk.js';

const R = TUNNEL_HALF_W;
const SPRING = TUNNEL_SPRING;
const FRONT = 0.55;           // facade front, metres out from the cut
const BACK = -1.05;           // facade back, buried in the hill
const EDGE = 9.95;            // half width; the terrain mesh is cut within 9 m of the line
const LINING_R = R + 0.035;
export const LAMP_FREE = 100;  // metres short of the way out with no oil lamp on the shadow-side wall
const PORTAL_WALL = 0.3;   // a wall like any other to the masonry shader, with fainter lime runs
const OPEN_BAYS = 2;       // bays inside each mouth with no raised walk
const RIB_FREE = 34;          // metres short of the way out where the ribs stop and smooth brick runs to the arch
// the lateral stations of the terrain mesh near the line (see world/chunk.js)
const TERRAIN_COLS = [3.1, 3.8, 4.6, 5.5, 6.6, 7.8, 9.0, 10.15];

export function* buildTunnel({ helpers, materials }, seg, emit) {
  const { track, terrain } = helpers;
  const [a, b] = terrain.tunnelSpan(seg);
  const zRef = Math.round((a + b) / 2);

  // the way out first: it is what the exit shot looks at, should a cut arrive before the whole is built
  yield* buildPortal({ helpers, materials }, seg, emit, a, -1, zRef);
  yield;
  yield* buildLining(materials, track, a, b, zRef, emit);
  yield;
  yield* buildPortal({ helpers, materials }, seg, emit, b, 1, zRef);
}

function* buildPortal({ helpers, materials }, seg, emit, zp, out, zRef) {
  const { track, terrain } = helpers;
  const w = new Writer({ aStone: 4, aWall: 3 });
  const rand = (i, k = 0) => hashFloat(i, k + (out > 0 ? 500 : 0), seg.seed & 0xffff);
  const warmth = 0.78;
  const f0 = helpers.lineAt(zp + out * 2, {});
  const horizonLow = helpers.horizonTan(f0.x, f0.y + 5, zp + out * 3);
  const horizonHigh = helpers.horizonTan(f0.x, f0.y + 12.5, zp + out * 2);

  /** (lateral u, height v, distance w out of the face) -> local mesh coordinates, bent with the line. */
  const P = (u, v, ww) => {
    const z = zp + out * ww;
    return [track.X(z) + u, track.Y(z) + v, z - zRef];
  };
  const front = [0, 0, out];
  const sootAt = (u, v) => {
    const du = u / 3.4, dv = (v - 9.1) / 2.6;
    return Math.min(1, Math.exp(-(du * du + dv * dv)) * 1.25);
  };
  const data = (u, v, o) => ({
    aStone: [Math.max(0, (o.ledge ?? 10.4) - v), Math.max(0, v + 0.9), o.ao ?? 1, o.soot ?? sootAt(u, v)],
    aWall: [o.warm ?? warmth, o.sky ?? horizonLow + (horizonHigh - horizonLow) * Math.min(1, Math.max(0, (v - 5) / 7.5)), o.part ?? 0],
  });
  /** quad from (u, v, w) corners */
  const quad = (c, normal, o = {}, uvs = null) => {
    const pts = c.map(([u, v, ww]) => P(u, v, ww));
    const vals = c.map(([u, v]) => data(u, v, o));
    const uv = uvs ?? c.map(([u, v, ww]) => {
      const n = Array.isArray(normal[0]) ? normal[0] : normal;
      if (Math.abs(n[1]) > 0.72) return [u, ww];
      return [Math.abs(n[2]) > 0.7 ? u : ww, v];
    });
    w.quad(pts[0], pts[1], pts[2], pts[3], normal, uv, vals);
  };
  /** A dressed block spanning u0..u1, v0..v1, standing out to w1 from w0. Each gets its own patch of stone. */
  const stone = (u0, u1, v0, v1, w0, w1, o = {}, bevel = 0.035) => {
    const k = Math.floor(rand(Math.round(u0 * 91 + v0 * 7), Math.round(w1 * 13)) * 997);
    const shift = [(k % 31) * 1.37, (k % 17) * 0.91];
    const opts = { part: 1, ao: 0.9 + ((k % 11) / 11) * 0.18, ...o };
    const uvOf = (list) => list.map(([x, y]) => [x + shift[0], y + shift[1]]);
    const fu0 = u0 + bevel, fu1 = u1 - bevel, fv0 = v0 + bevel, fv1 = v1 - bevel, wf = w1, wb = w1 - bevel;
    quad([[fu0, fv0, wf], [fu1, fv0, wf], [fu1, fv1, wf], [fu0, fv1, wf]], front, opts, uvOf([[fu0, fv0], [fu1, fv0], [fu1, fv1], [fu0, fv1]]));
    // chamfered margins catch the low sun and cast the thin shadow lines of real ashlar
    const ch = (c, n) => quad(c, n, opts, uvOf(c.map(([x, y]) => [x, y])));
    ch([[u0, v0, wb], [u1, v0, wb], [fu1, fv0, wf], [fu0, fv0, wf]], [0, -0.7, out * 0.7]);
    ch([[fu0, fv1, wf], [fu1, fv1, wf], [u1, v1, wb], [u0, v1, wb]], [0, 0.7, out * 0.7]);
    ch([[u0, v0, wb], [fu0, fv0, wf], [fu0, fv1, wf], [u0, v1, wb]], [-0.7, 0, out * 0.7]);
    ch([[fu1, fv0, wf], [u1, v0, wb], [u1, v1, wb], [fu1, fv1, wf]], [0.7, 0, out * 0.7]);
    if (wb - w0 > 0.005) {
      quad([[u0, v0, w0], [u1, v0, w0], [u1, v0, wb], [u0, v0, wb]], [0, -1, 0], opts);
      quad([[u0, v1, w0], [u1, v1, w0], [u1, v1, wb], [u0, v1, wb]], [0, 1, 0], { ...opts, part: o.part ?? 2 });
      quad([[u0, v0, w0], [u0, v0, wb], [u0, v1, wb], [u0, v1, w0]], [-1, 0, 0], opts);
      quad([[u1, v0, w0], [u1, v0, wb], [u1, v1, wb], [u1, v1, w0]], [1, 0, 0], opts);
    }
  };

  // ---- the wall with its arched mouth ----
  const columns = [[-EDGE, -1.6]];
  const SEG = 30;
  for (let i = 0; i <= SEG; i++) {
    const t = Math.PI - (i / SEG) * Math.PI;
    columns.push([R * Math.cos(t), SPRING + R * Math.sin(t)]);
  }
  const rows = [0, 0.34, 0.68, 1];
  const WALL_TOP = 10.5;
  const wallStrip = (u0, v0, u1, v1) => {
    for (let r = 0; r < rows.length - 1; r++) {
      const y = (base, k) => base + (WALL_TOP - base) * rows[k];
      quad([[u0, y(v0, r), FRONT], [u1, y(v1, r), FRONT], [u1, y(v1, r + 1), FRONT], [u0, y(v0, r + 1), FRONT]], front, { ledge: 10.4, part: PORTAL_WALL });
    }
  };
  wallStrip(-EDGE, -1.6, -7.4, -1.6);
  wallStrip(-7.4, -1.6, -R, -1.6);
  for (let i = 1; i < columns.length - 1; i++) wallStrip(columns[i][0], columns[i][1], columns[i + 1][0], columns[i + 1][1]);
  wallStrip(R, -1.6, 7.4, -1.6);
  wallStrip(7.4, -1.6, EDGE, -1.6);

  // reveal through the thickness of the wall, soot-black inside
  const opening = [[-R, -1.6], ...columns.slice(1), [R, -1.6]];
  let arc = 0;
  for (let i = 0; i < opening.length - 1; i++) {
    const [u0, v0] = opening[i], [u1, v1] = opening[i + 1];
    const len = Math.hypot(u1 - u0, v1 - v0);
    if (len < 1e-4) continue;
    let nu = v1 - v0, nv = -(u1 - u0);
    if (nu * -((u0 + u1) / 2) + nv * (2.2 - (v0 + v1) / 2) < 0) { nu = -nu; nv = -nv; }
    const l = Math.hypot(nu, nv);
    for (const [wa, wb, ao, soot] of [[BACK, -0.3, 0.45, 0.75], [-0.3, FRONT, 0.8, 0.32]]) {
      quad([[u0, v0, wa], [u1, v1, wa], [u1, v1, wb], [u0, v0, wb]], [nu / l, nv / l, 0], { ao, soot, part: 5 },
        [[wa, arc], [wa, arc + len], [wb, arc + len], [wb, arc]]);
    }
    arc += len;
  }
  yield;

  // ---- voussoirs, keystone and hood mould ----
  const COUNT = 29;
  for (let i = 0; i < COUNT; i++) {
    const key = i === (COUNT - 1) / 2;
    const gap = 0.0035;
    const t0 = Math.PI - (i / COUNT) * Math.PI - gap, t1 = Math.PI - ((i + 1) / COUNT) * Math.PI + gap;
    // every stone springs from the same intrados: one hanging below it shows as a loose tab against the sky
    const r0 = R - 0.005;
    const r1 = key ? R + 1.5 : R + (i % 2 ? 0.98 : 1.14);
    // The keystone stands barely proud of its neighbours: seen from inside the bore, any extra depth shows
    // its lit underside as a pale loose tab at the crown. It still clears the hood mould (FRONT + 0.3).
    const proud = FRONT + (key ? 0.33 : 0.26 + rand(i, 3) * 0.05);
    const at = (t, r) => [r * Math.cos(t), SPRING + r * Math.sin(t)];
    const A = at(t0, r0), B = at(t1, r0), C = at(t1, r1), D = at(t0, r1);
    const shift = rand(i, 9) * 30;
    const o = { part: 1, ao: 0.9 + rand(i, 5) * 0.2, soot: sootAt(0, 7.5 + Math.sin((t0 + t1) / 2) * 1.4) * 0.7 * Math.sin((t0 + t1) / 2) };
    const uvs = (list) => list.map(([x, y]) => [x + shift, y + shift * 0.31]);
    // chamfered face
    const mid = [(A[0] + B[0] + C[0] + D[0]) / 4, (A[1] + B[1] + C[1] + D[1]) / 4];
    const inset = ([x, y]) => { const dx = mid[0] - x, dy = mid[1] - y, l = Math.hypot(dx, dy); return [x + (dx / l) * 0.065, y + (dy / l) * 0.065]; };
    const ring = [A, B, C, D], faceRing = ring.map(inset);
    quad(faceRing.map(([x, y]) => [x, y, proud]), front, o, uvs(faceRing));
    for (let k = 0; k < 4; k++) {
      const p0 = ring[k], p1 = ring[(k + 1) % 4], q0 = faceRing[k], q1 = faceRing[(k + 1) % 4];
      let nx = (p0[0] + p1[0]) / 2 - mid[0], ny = (p0[1] + p1[1]) / 2 - mid[1];
      const l = Math.hypot(nx, ny); nx /= l; ny /= l;
      quad([[p0[0], p0[1], proud - 0.05], [p1[0], p1[1], proud - 0.05], [q1[0], q1[1], proud], [q0[0], q0[1], proud]], [nx * 0.7, ny * 0.7, out * 0.7], o, uvs([p0, p1, q1, q0]));
      quad([[p0[0], p0[1], FRONT - 0.03], [p1[0], p1[1], FRONT - 0.03], [p1[0], p1[1], proud - 0.05], [p0[0], p0[1], proud - 0.05]], [nx, ny, 0], o, uvs([p0, p1, p1, p0]));
    }
  }
  // hood mould: a slim projecting rib that throws a crisp curved shadow over the ring
  const HOOD = 36;
  for (let i = 0; i < HOOD; i++) {
    const t0 = Math.PI - (i / HOOD) * Math.PI, t1 = Math.PI - ((i + 1) / HOOD) * Math.PI;
    const at = (t, r) => [r * Math.cos(t), SPRING + r * Math.sin(t)];
    const A = at(t0, R + 1.22), B = at(t1, R + 1.22), C = at(t1, R + 1.44), D = at(t0, R + 1.44);
    const proud = FRONT + 0.3;
    const o = { part: 2, soot: sootAt(0, 8.5) * Math.max(0, Math.sin(t0)) * 0.5 };
    quad([[A[0], A[1], proud], [B[0], B[1], proud], [C[0], C[1], proud - 0.04], [D[0], D[1], proud - 0.04]], front, o);
    const tm = (t0 + t1) / 2;
    quad([[D[0], D[1], proud - 0.04], [C[0], C[1], proud - 0.04], [C[0], C[1], FRONT], [D[0], D[1], FRONT]], [Math.cos(tm), Math.sin(tm), 0], o);
    quad([[A[0], A[1], FRONT], [B[0], B[1], FRONT], [B[0], B[1], proud], [A[0], A[1], proud]], [-Math.cos(tm), -Math.sin(tm), 0], { ...o, ao: 0.7 });
  }
  yield;

  // ---- jamb quoins and impost blocks ----
  for (const s of [-1, 1]) {
    const span = (x0, x1) => (s > 0 ? [x0, x1] : [-x1, -x0]);
    let v = -1.6;
    for (let k = 0; v < SPRING - 0.4; k++) {
      const h = Math.min(0.56, SPRING - 0.36 - v);
      const [u0, u1] = span(R + 0.004, R + (k % 2 ? 0.86 : 1.28));
      stone(u0, u1, v, v + h - 0.016, FRONT - 0.03, FRONT + 0.24 + rand(k, 21) * 0.04);
      v += h;
    }
    const [i0, i1] = span(R + 0.03, R + 1.46);
    stone(i0, i1, SPRING - 0.36, SPRING + 0.04, FRONT - 0.03, FRONT + 0.34, { part: 2, ledge: SPRING, ao: 0.72 }, 0.07);
  }

  // ---- flanking pilasters with rusticated courses, caps and pyramids ----
  for (const s of [-1, 1]) {
    const span = (x0, x1) => (s > 0 ? [x0, x1] : [-x1, -x0]);
    const P0 = 6.62, P1 = 8.42;
    let v = -1.6;
    for (let k = 0; v < 10.2; k++) {
      const h = Math.min(0.62, 10.22 - v);
      if (h < 0.15) break;
      const grow = k % 2 ? 0 : 0.09;
      const [u0, u1] = span(P0 - grow, P1 + grow);
      stone(u0, u1, v, v + h - 0.03, FRONT - 0.03, FRONT + 0.62 + grow, { ledge: 10.2 }, 0.05);
      const [c0, c1] = span(P0 + 0.05, P1 - 0.05);
      quad([[c0, v + h - 0.03, FRONT + 0.52], [c1, v + h - 0.03, FRONT + 0.52], [c1, v + h, FRONT + 0.52], [c0, v + h, FRONT + 0.52]], front, { ao: 0.62, part: 1 });
      v += h;
    }
    const [k0, k1] = span(P0 - 0.2, P1 + 0.2);
    stone(k0, k1, 10.2, 10.5, BACK, FRONT + 0.86, { part: 2, ledge: 10.5 });
    const [d0, d1] = span(P0 - 0.05, P1 + 0.05);
    stone(d0, d1, 11.0, 13.62, BACK - 0.1, FRONT + 0.58, { part: 0, ledge: 13.6, warm: warmth }, 0.04);
    const [e0, e1] = span(P0 + 0.3, P1 - 0.3);
    stone(e0, e1, 11.35, 13.2, FRONT + 0.5, FRONT + 0.66, { ledge: 13.6 });
    const [c0, c1] = span(P0 - 0.24, P1 + 0.24);
    stone(c0, c1, 13.62, 13.9, BACK - 0.28, FRONT + 0.84, { part: 2, ledge: 13.9 });
    // pyramid cap stone
    const cu = (c0 + c1) / 2, hu = (c1 - c0) / 2 - 0.2, wm = (BACK - 0.28 + FRONT + 0.84) / 2, hw = (FRONT + 0.84 - BACK + 0.28) / 2 - 0.2;
    const apex = [cu, 14.55, wm];
    const corners = [[cu - hu, 13.9, wm - hw], [cu + hu, 13.9, wm - hw], [cu + hu, 13.9, wm + hw], [cu - hu, 13.9, wm + hw]];
    for (let k = 0; k < 4; k++) {
      const p0 = corners[k], p1 = corners[(k + 1) % 4];
      const nu = [(p0[0] + p1[0]) / 2 - cu, 0.8, ((p0[2] + p1[2]) / 2 - wm) * out];
      const l = Math.hypot(...nu);
      quad([p0, p1, apex, apex], [nu[0] / l, nu[1] / l, nu[2] / l], { part: 2, soot: 0.15 }, [[0, 0], [1.4, 0], [0.7, 0.9], [0.7, 0.9]]);
    }
  }
  yield;

  // ---- dentils and cornice ----
  for (let u = -6.2; u <= 6.2; u += 0.42) stone(u - 0.11, u + 0.11, 10.22, 10.46, FRONT - 0.02, FRONT + 0.3, { part: 1, soot: sootAt(u, 10.3) }, 0.02);
  const cornice = [[10.46, 10.62, 0.3], [10.62, 10.84, 0.56], [10.84, 11.0, 0.74]];
  for (const [v0, v1, proud] of cornice) {
    for (let k = 0; k < 11; k++) {
      const u0 = -EDGE - 0.1 + (k * (EDGE * 2 + 0.2)) / 11, u1 = u0 + (EDGE * 2 + 0.2) / 11 - 0.018;
      stone(u0, u1, v0, v1, BACK + 0.3, FRONT + proud, { part: 2, ledge: v1, soot: sootAt((u0 + u1) / 2, v0) * 0.8 }, 0.025);
    }
  }
  // parapet wall (front, back and top), coping, and the stepped centrepiece with its date stone
  for (let k = 0; k < 8; k++) {
    const u0 = -EDGE + (k * EDGE * 2) / 8, u1 = u0 + (EDGE * 2) / 8;
    quad([[u0, 11.0, FRONT - 0.04], [u1, 11.0, FRONT - 0.04], [u1, 12.9, FRONT - 0.04], [u0, 12.9, FRONT - 0.04]], front, { ledge: 12.9 });
    quad([[u0, 9.8, BACK], [u1, 9.8, BACK], [u1, 12.9, BACK], [u0, 12.9, BACK]], [0, 0, -out], { ledge: 12.9, soot: 0 });
    stone(u0 + 0.01, u1 - 0.01, 12.9, 13.2, BACK - 0.24, FRONT + 0.2, { part: 2, ledge: 13.2, soot: 0.1 }, 0.04);
  }
  stone(-2.5, 2.5, 13.2, 13.56, BACK - 0.1, FRONT + 0.14, { part: 2, ledge: 13.56 });
  stone(-1.3, 1.3, 13.56, 13.92, BACK + 0.1, FRONT + 0.08, { part: 2, ledge: 13.92 });
  stone(-1.9, 1.9, 11.28, 12.62, FRONT - 0.05, FRONT + 0.16, { part: 1, ledge: 12.9 }, 0.09);
  stone(-1.58, 1.58, 11.46, 12.44, FRONT + 0.1, FRONT + 0.2, { part: 1, ao: 0.82 }, 0.03);
  // side walls and ends
  for (const s of [-1, 1]) {
    const u = s * EDGE;
    quad([[u, -1.6, BACK], [u, -1.6, FRONT], [u, 12.9, FRONT], [u, 12.9, BACK]], [s, 0, 0], { ledge: 12.9, soot: 0 });
  }
  quad([[-EDGE, 10.4, BACK], [EDGE, 10.4, BACK], [EDGE, 10.4, FRONT], [-EDGE, 10.4, FRONT]], [0, 1, 0], { part: 2 });
  yield;

  // ---- wing walls: stone-faced batters lying exactly on the sides of the cutting ----
  const stations = [zp + out * 0.02];
  const first = out > 0 ? Math.ceil((zp + 0.45) / 2.5) * 2.5 : Math.floor((zp - 0.45) / 2.5) * 2.5;
  for (let z = first; Math.abs(z - zp) < 19.5; z += out * 2.5) stations.push(z);
  const LIFT = 0.24;
  const liftAt = (ww) => LIFT * Math.min(1, (19.5 - ww) / 4);
  const wings = {};
  for (const s of [-1, 1]) {
    const rowsOut = wings[s] = stations.map((z) => {
      const ww = (z - zp) * out;
      const sample = ww < 0.1 ? zp + out * 0.3 : z;   // the terrain's own portal row samples just clear of the face
      const x = track.X(z), y = track.Y(z);
      const limit = 11.3 - 10.2 * Math.min(1, Math.max(0, ww / 18.5)) ** 0.9;
      const pts = [];
      let prevU = 3.38, prevV = terrain.height(x + s * 3.1, sample) - y;
      // the last station lies between two mesh columns: take the mesh's straight line there, not the curve
      const meshAt = (c) => terrain.height(x + s * c, sample) - y;
      const colV = TERRAIN_COLS.map((c, i) => (i < TERRAIN_COLS.length - 1 ? meshAt(c) : meshAt(9.0) + (meshAt(10.4) - meshAt(9.0)) * ((c - 9.0) / 1.4)));
      // follow the terrain mesh column by column until it rises past the coping line
      const meshV = (u) => {
        let i = 0;
        while (i < TERRAIN_COLS.length - 2 && TERRAIN_COLS[i + 1] < u) i++;
        const t = (u - TERRAIN_COLS[i]) / (TERRAIN_COLS[i + 1] - TERRAIN_COLS[i]);
        return colV[i] + (colV[i + 1] - colV[i]) * t;
      };
      prevV = meshV(3.38);
      pts.push([3.38, prevV]);
      let stopped = false;
      for (const c of TERRAIN_COLS.slice(1)) {
        if (stopped) { pts.push(pts[pts.length - 1]); continue; }
        const v = meshV(c);
        if (v > limit) {
          const t = Math.min(1, Math.max(0, (limit - prevV) / Math.max(0.01, v - prevV)));
          pts.push([prevU + (c - prevU) * t, prevV + (v - prevV) * t]);
          stopped = true;
        } else { pts.push([c, v]); prevU = c; prevV = v; }
      }
      return { ww, pts };
    });
    yield;
    for (let j = 0; j < rowsOut.length - 1; j++) {
      const A = rowsOut[j], Bn = rowsOut[j + 1];
      const lift = (row) => liftAt(row.ww);
      for (let i = 0; i < A.pts.length - 1; i++) {
        const c = [[s * A.pts[i][0], A.pts[i][1] + lift(A), A.ww], [s * A.pts[i + 1][0], A.pts[i + 1][1] + lift(A), A.ww],
          [s * Bn.pts[i + 1][0], Bn.pts[i + 1][1] + lift(Bn), Bn.ww], [s * Bn.pts[i][0], Bn.pts[i][1] + lift(Bn), Bn.ww]];
        if (Math.abs(c[1][0] - c[0][0]) < 0.01 && Math.abs(c[2][0] - c[3][0]) < 0.01) continue;
        const du = A.pts[i + 1][0] - A.pts[i][0] || 1, dv = A.pts[i + 1][1] - A.pts[i][1];
        const l = Math.hypot(du, dv);
        const n = [(-s * dv) / l, du / l, 0];
        const slant = (u, v) => Math.hypot(u - 3.38, v + 0.7);
        quad(c, n, { part: 4, ledge: 90, soot: 0, warm: 0.42, ao: 0.92 },
          c.map(([u, v, ww]) => [ww, slant(Math.abs(u), v)]));
      }
      // toe kerb and coping stones along the two edges
      const kerb = (row) => [s * row.pts[0][0], row.pts[0][1] + lift(row), row.ww];
      const t0 = kerb(A), t1 = kerb(Bn);
      // (dark rough footing: dressed pale, it ran along the foot of the wall like a plank)
      quad([[t0[0], t0[1] - 0.9, t0[2]], [t1[0], t1[1] - 0.9, t1[2]], t1, t0], [-s, 0, 0], { part: 7, ledge: 90, warm: 0.3, ao: 0.42, soot: 0.25 });
      const topA = A.pts[A.pts.length - 1], topB = Bn.pts[Bn.pts.length - 1];
      const q0 = [s * topA[0], topA[1] + lift(A), A.ww], q1 = [s * topB[0], topB[1] + lift(Bn), Bn.ww];
      const H = 0.3, WD = 0.58;
      const STONES = Math.max(1, Math.round(Math.abs(Bn.ww - A.ww) / 0.72));
      for (let n = 0; n < STONES; n++) {
        const key = j * 53 + n + (s > 0 ? 900 : 0);
        const f0 = n / STONES + 0.012, f1 = (n + 1) / STONES - 0.012;
        const at = (f) => [q0[0] + (q1[0] - q0[0]) * f, q0[1] + (q1[1] - q0[1]) * f, q0[2] + (q1[2] - q0[2]) * f];
        const a = at(f0), b = at(f1);
        const sit = (rand(key, 81) - 0.5) * 0.09, proud = (rand(key, 82) - 0.5) * 0.08;
        const o = { part: 7, ledge: 90, soot: 0, ao: 0.75 + rand(key, 83) * 0.45 };
        const lowA = [a[0] - s * (WD * 0.32 + proud), a[1] - 0.1, a[2]], lowB = [b[0] - s * (WD * 0.32 + proud), b[1] - 0.1, b[2]];
        const hiA = [lowA[0] + s * 0.06, a[1] + H + sit, a[2]], hiB = [lowB[0] + s * 0.06, b[1] + H + sit, b[2]];
        const backA = [a[0] + s * WD, a[1] + H + sit - 0.05, a[2]], backB = [b[0] + s * WD, b[1] + H + sit - 0.05, b[2]];
        quad([lowA, lowB, hiB, hiA], [-s, 0.25, 0], o);
        quad([hiA, hiB, backB, backA], [0, 1, 0], o);
        quad([backA, backB, [backB[0], backB[1] - 1.3, backB[2]], [backA[0], backA[1] - 1.3, backA[2]]], [s, 0, 0], o);
        for (const [lo, hi, bk, dir] of [[lowA, hiA, backA, -out], [lowB, hiB, backB, out]]) quad([lo, hi, bk, [bk[0], lo[1], bk[2]]], [0, 0, dir], o);
      }
    }
  }
  yield;

  // ---- relief: rock-faced courses and buttresses standing proud of the batters ----
  for (const s of [-1, 1]) {
    const face = batter(wings[s], s, liftAt);
    for (let j = 0; j < wings[s].length - 1; j++) {
      const from = wings[s][j].ww, to = wings[s][j + 1].ww;
      const slope = face.length((from + to) / 2);
      if (slope < 0.5) continue;
      const courses = Math.max(1, Math.round(slope / 0.36));
      for (let k = 0; k < courses; k++) {
        let a0 = from;
        for (let n = 0; a0 < to - 0.02; n++) {
          const key = j * 977 + k * 31 + n + (s > 0 ? 5000 : 0);
          let a1 = Math.min(to, a0 + 0.3 + rand(key, 41) * rand(key, 45) * 1.05);
          if (to - a1 < 0.22) a1 = to;
          // most stones sit nearly flush; here and there a through-stone stands well out and throws a shadow
          const depth = 0.02 + rand(key, 42) ** 3 * 0.095;
          const rise = (rand(key, 46) - 0.5) * 0.28;       // beds wander: rubble is never ruled
          roughStone(w, P, data, face, a0 + 0.012, a1 - 0.012, (k + 0.04 + rise) / courses, (k + 0.96 + rise * 0.6) / courses, depth,
            (n2) => rand(key, 50 + n2), { part: 7, ao: 0.66 + rand(key, 43) * 0.5, warm: 0.28 + rand(key, 44) * 0.5, ledge: 90, soot: 0 });
          a0 = a1;
        }
      }
      yield;
    }
    // two raking buttresses of big dressed blocks hold each batter
    for (const [at, half] of [[6.4, 0.46], [13.2, 0.38]]) {
      const slope = face.length(at);
      if (slope < 0.9) continue;
      const courses = Math.max(2, Math.round(slope / 0.46));
      for (let k = 0; k < courses; k++) {
        const key = Math.round(at * 10) * 100 + k + (s > 0 ? 7000 : 0);
        // uneven lengths, bedded off centre, in the same weathered stone as the wall: matched pale blocks
        // in a ruled diagonal read as a stair, or as a seam in the texture
        const wide = half * (k % 2 ? 0.62 : 0.9) * (0.75 + rand(key, 62) * 0.6);
        const off = (rand(key, 63) - 0.5) * 0.3;
        const depth = 0.16 - 0.08 * (k / courses);
        roughStone(w, P, data, face, at + off - wide, at + off + wide, (k + 0.04) / courses, (k + 0.96) / courses, depth,
          (n2) => 0.5 + (rand(key, 60 + n2) - 0.5) * 0.8, { part: 7, ao: 0.72 + rand(key, 61) * 0.5, warm: 0.45, ledge: 90, soot: 0 });
      }
    }
    yield;
  }

  // ---- rock breaking out of the cutting beyond the ends of the wing walls ----
  const openSky = skyline(helpers, zp, out);
  const bedded = drawnGround(helpers);
  yield;
  for (const s of [-1, 1]) {
    // none on the side of the way out that the exit shot stands on: close to, they read as lumps
    for (let i = 0; i < (out > 0 ? (s > 0 ? 0 : 22) : 9); i++) {
      const key = i + (s > 0 ? 300 : 0);
      const ww = 18.4 + rand(key, 71) ** 1.2 * 22;
      const z = zp + out * ww;
      const u = 3.75 + rand(key, 72) * 4.2;
      // (smaller and fewer at the way out, which the exit shot looks at: big ones read as set-down lumps)
      if (out > 0 && i % 2) continue;
      const radius = (0.28 + rand(key, 73) ** 2 * 0.85) * (out > 0 ? 0.7 : 1);
      const ground = bedded(s * u, z);
      if (ground < 0.25) continue;                        // only where there is still a slope to break out of
      rock(w, P, data, s * u, ground - radius * 0.56, ww, radius, (n) => rand(key * 97 + n, 74), openSky(ww));
      if (i % 7 === 6) yield;
    }
    yield;
  }

  // ---- where the slopes of the cutting run into the mouth they are walled in coursed stone ----
  for (const s of [-1, 1]) {
    const z = zp + out * 0.3;
    const x = track.X(zp + out * 0.02), y = track.Y(zp + out * 0.02);
    const sx = track.X(z);
    const meshAt = (c) => terrain.height(sx + s * c, z) - track.Y(z);
    const stationsU = [3.1, 3.8, 4.6, 5.5];
    const profile = stationsU.map((c) => [c, meshAt(c) + 0.2]);
    for (let i = 0; i < profile.length - 1; i++) {
      const [u0, v0] = profile[i], [u1, v1] = profile[i + 1];
      const corners = [[u0, -1.7], [u1, -1.7], [u1, v1], [u0, Math.max(-1.6, v0)]];
      const pts = corners.map(([u, v]) => [x + s * u, y + v, zp + out * 0.015 - zRef]);
      w.quad(pts[0], pts[1], pts[2], pts[3], [0, 0, -out], corners, corners.map(([u, v]) => data(u, v, { part: 0, ledge: Math.max(v0, v1), soot: 0.55, ao: 0.4 })));
      // courses of rough stone stand out from it, each stopping short of the slope above
      for (let c = 0, base = -1.1; base < Math.max(v0, v1) - 0.1; c++, base += 0.3) {
        for (let cu = u0 + (c % 2) * 0.16; cu < u1 - 0.1; cu += 0.34) {
          const key = c * 71 + Math.round(cu * 53) + (s > 0 ? 4000 : 0);
          const cw = Math.min(u1 - cu, 0.24 + rand(key, 91) * 0.14);
          const roof = v0 + (v1 - v0) * ((cu + cw / 2 - u0) / (u1 - u0)) - 0.06;
          const top = Math.min(base + 0.27, roof);
          if (top - base < 0.08) continue;
          const stand = 0.02 + rand(key, 92) * 0.09;
          const at = (uu, vv, depth) => [x + s * uu, y + vv, zp + out * (0.012 - depth) - zRef];
          const o = data(cu, top, { part: 7, ledge: 90, soot: 0.15, ao: 0.5 + rand(key, 93) * 0.4 });
          const vals = [o, o, o, o];
          const face = [[cu + 0.03, base + 0.03], [cu + cw - 0.03, base + 0.03], [cu + cw - 0.03, top - 0.03], [cu + 0.03, top - 0.03]];
          const foot = [[cu + 0.008, base + 0.008], [cu + cw - 0.008, base + 0.008], [cu + cw - 0.008, top - 0.008], [cu + 0.008, top - 0.008]];
          w.quad(at(...face[0], stand), at(...face[1], stand), at(...face[2], stand), at(...face[3], stand), [0, 0, -out], face, vals);
          for (let e = 0; e < 4; e++) {
            const n2 = [[0, -1], [1, 0], [0, 1], [-1, 0]][e];
            const p0 = foot[e], p1 = foot[(e + 1) % 4], f0 = face[e], f1 = face[(e + 1) % 4];
            w.quad(at(...p0, 0), at(...p1, 0), at(...f1, stand), at(...f0, stand), [s * n2[0] * 0.7, n2[1] * 0.7, -out * 0.7], [p0, p1, f1, f0], vals);
          }
        }
      }
      // a weathered coping rides the top of the wedge, down into the toe of the slope
      const top = [Math.max(-1.6, v0), v1];
      const lip = (u, v, ww) => [x + s * u, y + v, zp + out * ww - zRef];
      const along = Math.hypot(u1 - u0, top[1] - top[0]) || 1;
      const nu = -(top[1] - top[0]) / along, nv = (u1 - u0) / along;
      const STONES = Math.max(1, Math.round(along / 0.42));
      for (let n = 0; n < STONES; n++) {
        const key = i * 31 + n + (s > 0 ? 6000 : 5500);
        const f0 = n / STONES + 0.02, f1 = (n + 1) / STONES - 0.02;
        const ua = u0 + (u1 - u0) * f0, ub = u0 + (u1 - u0) * f1;
        const va = top[0] + (top[1] - top[0]) * f0, vb = top[0] + (top[1] - top[0]) * f1;
        const high = 0.07 + rand(key, 99) * 0.1, deep = -0.4 - rand(key, 100) * 0.07;
        const o = data(ua, va, { part: 7, ledge: 90, soot: 0.12, ao: 0.62 + rand(key, 101) * 0.5 });
        const vals = [o, o, o, o];
        const shift = rand(key, 102) * 9;
        w.quad(lip(ua, va + high, deep), lip(ub, vb + high * 0.8, deep), lip(ub, vb + high * 0.8, 0.12), lip(ua, va + high, 0.12), [s * nu, nv, 0],
          [[shift, 0], [shift + 0.42, 0], [shift + 0.42, 0.5], [shift, 0.5]], vals);
        w.quad(lip(ua, va - 0.12, deep), lip(ub, vb - 0.12, deep), lip(ub, vb + high * 0.8, deep), lip(ua, va + high, deep), [0, 0, -out],
          [[shift, 0], [shift + 0.42, 0], [shift + 0.42, 0.24], [shift, 0.24]], vals);
        for (const [uu, vv, h] of [[ua, va, high], [ub, vb, high * 0.8]]) {
          w.quad(lip(uu, vv - 0.12, deep), lip(uu, vv - 0.12, 0.12), lip(uu, vv + h, 0.12), lip(uu, vv + h, deep), [s * (uu === ua ? -1 : 1), 0, 0],
            [[shift, 0], [shift + 0.5, 0], [shift + 0.5, 0.2], [shift, 0.2]], vals);
        }
      }
    }
  }
  yield;
  for (const s of [-1, 1]) {
    for (let i = 0; i < 17; i++) {
      const key = i + (s > 0 ? 800 : 700);
      const ww = 0.62 + rand(key, 95) ** 1.6 * 1.9;
      const u = 2.95 + rand(key, 96) * 1.75;
      const radius = 0.06 + rand(key, 97) ** 2 * 0.17;
      const toe = bedded(s * u, zp + out * ww);
      if (ww >= 0.95 && toe > -0.25) continue;            // that is up the batter: fallen stone lies at its foot
      const rest = ww < 0.95 ? -0.6 : Math.max(toe, -0.78);
      rock(w, P, data, s * u, rest + radius * 0.14, ww, radius, (n) => rand(key * 83 + n, 98), openSky(ww));
      if (i % 7 === 6) yield;
    }
    // fallen stone banked against the footing of the wing wall, all the way along it
    for (let i = 0; i < (out > 0 ? 66 : 30); i++) {
      const key = i + (s > 0 ? 1800 : 1600);
      const ww = 1.1 + ((i + rand(key, 121)) / (out > 0 ? 66 : 30)) * 17.5;
      const u = 3.14 + rand(key, 122) * 0.3;
      const radius = 0.06 + rand(key, 123) ** 2 * 0.14;
      rock(w, P, data, s * u, bedded(s * u, zp + out * ww) + radius * 0.12, ww, radius, (n) => rand(key * 91 + n, 124), openSky(ww));
      if (i % 7 === 6) yield;
    }
    // and along the foot of the open cutting beyond them, where the slope sheds its stones into the drain
    for (let i = 0; i < (out > 0 ? 64 : 22); i++) {
      const key = i + (s > 0 ? 1400 : 1200);
      const ww = 17.5 + rand(key, 111) * 29;
      const u = 3.4 + rand(key, 112) ** 1.7 * 1.5;
      const radius = 0.05 + rand(key, 113) ** 3 * 0.2;
      const foot = bedded(s * u, zp + out * ww);
      if (foot < -0.85) continue;
      rock(w, P, data, s * u, foot + radius * 0.1, ww, radius, (n) => rand(key * 89 + n, 114), openSky(ww));
      if (i % 7 === 6) yield;
    }
  }
  yield;
  emit(w.geometry(), materials.masonry, zRef, { cast: true, name: out < 0 ? 'portal-in' : 'portal-out' });
  yield;
  const faces = { [-1]: batter(wings[-1], -1, liftAt), [1]: batter(wings[1], 1, liftAt) };
  // which way this face looks, and where it stands: its planting is drawn only for cameras on that side
  const face = (mesh) => { if (mesh) mesh.userData.face = [zp, out]; };
  const ivy = yield* buildIvy(helpers, seg, zp, out, zRef, P, horizonHigh, faces);
  yield;
  emit(ivy, materials.ivy, zRef, { cast: true, name: 'portal-ivy' });
  const turf = yield* buildTurf(helpers, zp, out, zRef);
  face(emit(turf, materials.turf, zRef, { cast: false, name: 'portal-turf', renderOrder: -1 }));
  yield;
  // (no shadows from the scrub: on the sun side it would hold the engine in shade as it comes out)
  const scrub = yield* buildScrub(helpers, seg, zp, out, zRef, P);
  yield;
  face(emit(scrub, materials.ivy, zRef, { cast: false, name: 'portal-scrub', renderOrder: -1 }));
  // one mesh to each bank: either is small enough to compile without a hitch
  for (const s of [-1, 1]) {
    const straw = yield* buildBanks(helpers, seg, zp, out, zRef, P, s);
    yield;
    face(emit(straw, materials.straw, zRef, { cast: false, name: 'portal-grass', renderOrder: -1 }));
    yield;
  }
}

// the colours of late-summer grass, root and tip, as linear triples
const STRAWS = [
  [[0x4a3b16, 0xd9b766], [0x55461a, 0xc9a04a], [0x453513, 0xe4c880]],   // straw
  [[0x33230d, 0x9c6a2c], [0x2e200c, 0x835523]],                        // rust-brown bracken
  [[0x222a0c, 0x7d7e30], [0x1d240b, 0x66702a]],                        // what is still green
  [[0x152008, 0x4f6a22], [0x101a07, 0x3f5a1e]],                        // rank grass in the damp
].map((set) => set.map((pair) => pair.map(lin)));

/** The skyline toward the sun opens quickly as the cutting leaves the hill, so it is sampled along the way. */
function skyline(helpers, zp, out) {
  const SKY = [14, 22, 30, 39, 48];
  const sky = SKY.map((ww) => {
    const z = zp + out * ww;
    return helpers.horizonTan(helpers.track.X(z), helpers.track.Y(z) + 3, z);
  });
  return (ww) => {
    let k = 0;
    while (k < SKY.length - 2 && ww > SKY[k + 1]) k++;
    return sky[k] + (sky[k + 1] - sky[k]) * Math.min(1, Math.max(0, (ww - SKY[k]) / (SKY[k + 1] - SKY[k])));
  };
}

/**
 * The banks of the cutting beyond the wing walls: they are too steep for the planter, and bare turf there
 * looked like poured sand. Tufts of long dead grass, bracken and a little green hang down them, over the
 * skin of rough turf (buildTurf).
 */
function* buildBanks(helpers, seg, zp, out, zRef, P, s) {
  const w = new Writer({ aStraw: 4 });
  const { track } = helpers;
  const ground0 = drawnGround(helpers);
  const skyAt = skyline(helpers, zp, out);
  yield;
  let n = 0;
  const rand = () => hashFloat(++n, (out > 0 ? 17 : 13) + (s > 0 ? 40 : 0), seg.seed & 0xffff);
  const heightAt = (u, ww) => ground0(u, zp + out * ww);
  const root = [0, 0, 0, 0], mid = [0, 0, 0, 0], tip = [0, 0, 0, 0];
  const atRoot = { aStraw: root }, atMid = { aStraw: mid }, atTip = { aStraw: tip };
  // The exit shot looks straight down this cutting from a few yards off, so at the way out it is thickly grown.
  const BANK = out > 0 ? 1550 : 450;
  const TOE = out > 0 ? 500 : 150;      // short stuff down to the cinders, where bare slope showed as sand
  for (let i = 0; i < BANK + TOE; i++) {
    if (i % 12 === 11) yield;
    const toe = i >= BANK;
    const ww = toe ? 15 + rand() * 33 : 8 + rand() * 39;
    const u = toe ? 3.35 + rand() * rand() * 2.8 : 3.7 + rand() * rand() * 3 + rand() * 4.6;
    const ground = heightAt(s * u, ww);
    if (ground < (toe ? -0.8 : -0.55) || ground < copingAt(ww) + 0.12) continue;   // under a coping the face is stone
    const slope = (heightAt(s * (u + 0.4), ww) - heightAt(s * (u - 0.4), ww)) / 0.8;
    if (slope < (toe ? 0.04 : 0.16)) continue;           // the banks only, not the open ground past them
    // species keep together in drifts
    const drift = Math.sin(ww * 0.71 + s * 2) + Math.sin(u * 1.9 + ww * 0.23) + (rand() - 0.5) * 0.9;
    const set = STRAWS[drift > 0.95 ? 1 : drift < -0.6 ? (rand() < 0.5 ? 2 : 3) : 0];
    const colours = set[Math.floor(rand() * set.length)];
    // here and there a big tussock; and nothing tall where the exit shot passes close by
    const big = rand() < 0.14 ? 1.55 : 1;
    const long = toe ? 0.14 + rand() * 0.2 : (0.24 + rand() * 0.34) * (s > 0 && ww > 32 && u < 7 ? 0.75 : big);
    const blades = 7 + Math.floor(rand() * 4);
    const horizon = skyAt(ww);
    const shade = 0.74 + rand() * 0.5;
    for (let c = 0; c < 3; c++) {
      root[c] = colours[0][c] * shade * 0.7;
      tip[c] = colours[1][c] * shade;
      mid[c] = colours[0][c] * shade + (colours[1][c] - colours[0][c]) * shade * 0.55;
    }
    root[3] = mid[3] = tip[3] = horizon;
    for (let k = 0; k < blades; k++) {
      const du = (rand() - 0.5) * 0.3, dw = (rand() - 0.5) * 0.4;
      const rootU = s * (u + du), rootV = ground + du * slope - 0.03, rootW = ww + dw;
      const length = long * (0.6 + rand() * 0.75);
      // each blade springs up and then arches over down the slope, toward the line
      const spread = (rand() - 0.5) * 1.3, fall = 0.1 + rand() * 0.7;
      const midU = rootU - s * length * 0.24 * fall, midW = rootW + spread * length * 0.42, midV = rootV + length * 0.58;
      const tipU = rootU - s * length * 0.6 * fall, tipW = rootW + spread * length * 0.9, tipV = rootV + length * (1.0 - fall * 0.72);
      const wide = 0.022 + rand() * 0.024;
      const normal = [-s * 0.45, 0.85, 0.28 * Math.sign(spread || 1)];
      const first = w.vert(P(rootU, rootV, rootW - wide), normal, 0, 0, atRoot);
      w.vert(P(rootU, rootV, rootW + wide), normal, 1, 0, atRoot);
      w.vert(P(midU, midV, midW + wide * 0.62), normal, 1, 0.55, atMid);
      w.vert(P(midU, midV, midW - wide * 0.62), normal, 0, 0.55, atMid);
      w.vert(P(tipU, tipV, tipW), normal, 0.5, 1, atTip);
      w.orientedQuad(first, first + 1, first + 2, first + 3);
      w.orientedTri(first + 3, first + 2, first + 4);
    }
  }
  return w.geometry();
}

/**
 * A skin of rough turf laid exactly on the slopes of the cutting. The terrain's own texture is laid from
 * above, so on faces as steep as these it is dragged into streaks that read as poured sand. The skin takes
 * the terrain mesh's own rows, columns and diagonals (world/chunk.js), a finger's width above it, with its
 * texture measured down the slope; where the ground flattens out it breaks up and gives way to the field.
 */
function* buildTurf(helpers, zp, out, zRef) {
  const { track, terrain } = helpers;
  const w = new Writer({ aTurf: 2 });
  const skyAt = skyline(helpers, zp, out);
  yield;
  const rows = [{ z: zp + out * 0.02, sample: zp + out * 0.3 }];
  const first = out > 0 ? Math.ceil((zp + 0.45) / 2.5) * 2.5 : Math.floor((zp - 0.45) / 2.5) * 2.5;
  for (let z = first; Math.abs(z - zp) < 52; z += out * 2.5) rows.push({ z, sample: z });
  const columns = COLUMNS.filter((c) => c >= 3.05 && c <= 14);
  for (const s of [-1, 1]) {
    const grid = [];
    for (const row of rows) {
      const x = track.X(row.z);
      grid.push(columns.map((c) => [x + s * c, terrain.height(x + s * c, row.sample), row.z]));
      yield;
    }
    const verts = grid.map((line, r) => {
      let slant = 0;
      const ww = Math.abs(rows[r].z - zp);
      return line.map((p, c) => {
        if (c) slant += Math.hypot(p[0] - line[c - 1][0], p[1] - line[c - 1][1]);
        const a = line[Math.max(0, c - 1)], b = line[Math.min(line.length - 1, c + 1)];
        const near = grid[Math.max(0, r - 1)][c], far = grid[Math.min(grid.length - 1, r + 1)][c];
        const rise = Math.abs(b[1] - a[1]) / Math.max(0.1, Math.abs(b[0] - a[0]));
        // across the line crossed with along it, turned to face up
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = far[0] - near[0], vy = far[1] - near[1], vz = far[2] - near[2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const l = (Math.hypot(nx, ny, nz) || 1) * (ny < 0 ? -1 : 1);
        nx /= l; ny /= l; nz /= l;
        // (ragged along the foot too, where it meets the cinders)
        const cover = Math.min(c ? 1 : 0.22, Math.max(0, (rise - 0.07) / 0.28)) * Math.min(1, Math.max(0, (50 - ww) / 8));
        return { p: [p[0], p[1] + 0.025, p[2] - zRef], n: [nx, ny, nz], uv: [rows[r].z - zp, slant], vals: { aTurf: [cover, skyAt(ww)] } };
      });
    });
    yield;
    for (let r = 0; r < verts.length - 1; r++) {
      for (let c = 0; c < columns.length - 1; c++) {
        const corners = [verts[r][c], verts[r + 1][c], verts[r + 1][c + 1], verts[r][c + 1]];
        if (corners.every((q) => q.vals.aTurf[0] <= 0.02)) continue;
        const ids = corners.map((q) => w.vert(q.p, q.n, q.uv[0], q.uv[1], q.vals));
        // the same diagonal as the terrain's: from the next row to the next column outward on the +x side
        if (s * out > 0) { w.orientedTri(ids[0], ids[1], ids[3]); w.orientedTri(ids[3], ids[1], ids[2]); }
        else { w.orientedTri(ids[0], ids[1], ids[2]); w.orientedTri(ids[0], ids[2], ids[3]); }
      }
    }
    yield;
  }
  return w.geometry();
}

/** Height of the wing-wall coping `ww` metres out from a portal; past the walls' end there is none. */
const copingAt = (ww) => (ww < 19.6 ? 11.3 - 10.2 * Math.min(1, Math.max(0, ww / 18.5)) ** 0.9 : -9);

/**
 * Brambles, hazel and birch scrub heaped over the cutting: lumpy mounds of small leaf sprays, green, going
 * to gold and rust. None stands close by where the exit shot swings out on the sun side.
 */
function* buildScrub(helpers, seg, zp, out, zRef, P) {
  const w = new Writer({ aLeaf: 2 });
  const ground = drawnGround(helpers);
  const skyAt = skyline(helpers, zp, out);
  yield;
  let n = 0;
  const rand = () => hashFloat(++n, out > 0 ? 61 : 53, seg.seed & 0xffff);
  const normal = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3(), world = new THREE.Vector3(0, 1, 0);
  const leaf = [0, 0];
  const vals = { aLeaf: leaf };
  /** A card of leaves at (u, v, ww) facing (nu, nv, nw) in (lateral, height, out) terms. */
  const card = (u, v, ww, size, nu, nv, nw, roll) => {
    normal.set(nu, nv, nw).normalize();
    right.crossVectors(world, normal);
    if (right.lengthSq() < 1e-4) right.set(1, 0, 0);
    right.normalize();
    up.crossVectors(normal, right);
    const c = Math.cos(roll) * size * 0.5, s = Math.sin(roll) * size * 0.5;
    const ax = right.x * c + up.x * s, ay = right.y * c + up.y * s, aw = right.z * c + up.z * s;
    const bx = up.x * c - right.x * s, by = up.y * c - right.y * s, bw = up.z * c - right.z * s;
    const nn = [normal.x, normal.y, normal.z * out];
    w.quad(P(u - ax - bx, v - ay - by, ww - aw - bw), P(u + ax - bx, v + ay - by, ww + aw - bw), P(u + ax + bx, v + ay + by, ww + aw + bw),
      P(u - ax + bx, v - ay + by, ww - aw + bw), nn, [[0, 0], [1, 0], [1, 1], [0, 1]], vals);
  };
  const COUNT = out > 0 ? 110 : 30;
  for (let i = 0; i < COUNT; i++) {
    if (i % 2) yield;
    const s = rand() < 0.5 ? -1 : 1;
    const ww = 9 + rand() * 40, u = 4.4 + rand() * 7;
    if (out > 0 && s > 0 && ww > 31 && u < 9) continue;
    const base = ground(s * u, zp + out * ww);
    if (base < -0.4 || base < copingAt(ww) + 0.25) continue;
    const slope = (ground(s * (u + 0.5), zp + out * ww) - ground(s * (u - 0.5), zp + out * ww));
    const radius = 0.3 + rand() * rand() * 0.8;
    // green, with drifts already turning
    const turn = Math.sin(ww * 0.43 + s * 1.7) + (rand() - 0.5) * 1.1;
    const tone = turn > 0.95 ? 1.25 + rand() * 0.5 : turn > 0.35 ? 0.75 + rand() * 0.3 : 0.05 + rand() * 0.4;
    leaf[1] = skyAt(ww);
    const lobes = 3 + Math.floor(rand() * 3);
    for (let lobe = 0; lobe < lobes; lobe++) {
      const lu = s * u + (rand() - 0.5) * radius * 1.7, lw = ww + (rand() - 0.5) * radius * 2.2;
      const r = radius * (0.45 + rand() * 0.45);
      const lv = base + (lu - s * u) * s * slope + r * (0.35 + rand() * 0.55);
      const leaves = Math.round(14 + r * 34);
      for (let k = 0; k < leaves; k++) {
        const a = rand() * Math.PI * 2, y = rand() * 1.7 - 0.7;
        const ring = Math.sqrt(Math.max(0, 1 - Math.min(1, y * y)));
        const du = Math.cos(a) * ring, dw = Math.sin(a) * ring;
        const shell = 0.62 + rand() * 0.55;                      // ragged: some sprays stand well proud
        leaf[0] = tone + (rand() - 0.5) * 0.3 + Math.max(0, y) * 0.12;
        card(lu + du * r * shell, lv + y * r * shell * 0.85, lw + dw * r * shell, 0.17 + rand() * 0.17,
          du + (rand() - 0.5) * 0.9, y * 0.7 + 0.45 + (rand() - 0.5) * 0.7, dw + (rand() - 0.5) * 0.9, (rand() - 0.5) * 3);
      }
    }
  }
  return w.geometry();
}

/**
 * Height (above the rail beside it) of the terrain as it is actually drawn, `d` metres from the line at
 * depth z. The mesh runs flat between rows 2.5 m apart and columns up to 1.4 m apart, so on a curving bank
 * it can stand a good hand above the analytic ground: anything bedded on that would be buried.
 */
function drawnGround({ track, terrain }) {
  const cache = new Map();
  const corner = (row, i) => {
    const key = row * 4096 + i;
    let h = cache.get(key);
    if (h === undefined) {
      const z = row * 2.5;
      h = terrain.height(track.X(z) + COLUMNS[i], z);
      cache.set(key, h);
    }
    return h;
  };
  return (d, z) => {
    let i = 0;
    while (i < COLUMNS.length - 2 && COLUMNS[i + 1] < d) i++;
    const u = Math.min(1, Math.max(0, (d - COLUMNS[i]) / (COLUMNS[i + 1] - COLUMNS[i])));
    const row = Math.floor(z / 2.5), v = z / 2.5 - row;
    const near = corner(row, i) + (corner(row, i + 1) - corner(row, i)) * u;
    const far = corner(row + 1, i) + (corner(row + 1, i + 1) - corner(row + 1, i)) * u;
    return near + (far - near) * v - track.Y(z);
  };
}

/**
 * The face of a wing wall as a surface: `at(ww, q)` is the point `ww` metres out from the portal and a
 * fraction q of the way up the slope, with the outward normal there, in (lateral, height, out) terms.
 */
function batter(rows, s, liftAt) {
  const profile = (ww) => {
    let j = 0;
    while (j < rows.length - 2 && rows[j + 1].ww < ww) j++;
    const A = rows[j], B = rows[j + 1];
    const t = Math.min(1, Math.max(0, (ww - A.ww) / (B.ww - A.ww || 1)));
    return A.pts.map(([u, v], i) => [u + (B.pts[i][0] - u) * t, v + (B.pts[i][1] - v) * t + liftAt(ww)]);
  };
  const measure = (pts) => pts.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);
  return {
    side: s,
    first: rows[0].ww,
    last: rows[rows.length - 1].ww,
    length: (ww) => measure(profile(ww)),
    at(ww, q) {
      const pts = profile(ww);
      let left = measure(pts) * Math.min(1, Math.max(0, q));
      let i = 1;
      let seg = 0;
      for (; i < pts.length - 1; i++) {
        seg = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
        if (left <= seg) break;
        left -= seg;
      }
      const p0 = pts[i - 1], p1 = pts[i];
      seg = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1e-6;
      const t = Math.min(1, left / seg);
      const du = p1[0] - p0[0] || 1e-6, dv = p1[1] - p0[1];
      const l = Math.hypot(du, dv);
      return { u: s * (p0[0] + du * t), v: p0[1] + dv * t, ww, nu: (-s * dv) / l, nv: du / l };
    },
  };
}

/** One rock-faced stone bedded on a batter: a tilted, bevelled face `depth` metres proud, with its sides. */
function roughStone(w, P, data, face, w0, w1, q0, q1, depth, rand, o) {
  const base = [face.at(w0, q0), face.at(w1, q0), face.at(w1, q1), face.at(w0, q1)];
  const tiltA = (rand(0) - 0.5) * 0.028, tiltB = (rand(1) - 0.5) * 0.028;
  const lift = [depth + tiltA, depth - tiltB, depth - tiltA, depth + tiltB].map((d) => Math.max(0.015, d));
  const mid = [0, 1, 2].map((k) => (k === 0 ? base.reduce((a, p) => a + p.u, 0) : k === 1 ? base.reduce((a, p) => a + p.v, 0) : base.reduce((a, p) => a + p.ww, 0)) / 4);
  const top = base.map((p, i) => {
    const pull = 0.08 + rand(2 + i) * 0.16;
    return [p.u + p.nu * lift[i] + (mid[0] - p.u) * pull, p.v + p.nv * lift[i] + (mid[1] - p.v) * pull, p.ww + (mid[2] - p.ww) * pull * 0.6];
  });
  const foot = base.map((p) => [p.u, p.v, p.ww]);
  const shift = [rand(8) * 17, rand(9) * 11];
  /** Coordinates in the plane of one face, so that no side of a stone ever smears its texture. */
  const flatten = (world, nx, ny, nz) => {
    let tx = world[1][0] - world[0][0], ty = world[1][1] - world[0][1], tz = world[1][2] - world[0][2];
    const tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl; ty /= tl; tz /= tl;
    const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx;
    return world.map((p) => {
      const dx = p[0] - world[0][0], dy = p[1] - world[0][1], dz = p[2] - world[0][2];
      return [dx * tx + dy * ty + dz * tz + shift[0], dx * bx + dy * by + dz * bz + shift[1]];
    });
  };
  const emitQuad = (pts) => {
    const world = pts.map(([u, v, ww]) => P(u, v, ww));
    // the true normal of the stone's own face, turned to look away from the batter
    const ax = world[2][0] - world[0][0], ay = world[2][1] - world[0][1], az = world[2][2] - world[0][2];
    const bx = world[3][0] - world[1][0], by = world[3][1] - world[1][1], bz = world[3][2] - world[1][2];
    let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    const centre = P(mid[0] - base[0].nu * 0.25, mid[1] - base[0].nv * 0.25, mid[2]);
    const ox = world.reduce((a, p) => a + p[0], 0) / 4 - centre[0], oy = world.reduce((a, p) => a + p[1], 0) / 4 - centre[1], oz = world.reduce((a, p) => a + p[2], 0) / 4 - centre[2];
    const l = Math.hypot(nx, ny, nz) || 1;
    const flip = nx * ox + ny * oy + nz * oz < 0 ? -1 : 1;
    nx *= flip / l; ny *= flip / l; nz *= flip / l;
    w.quad(world[0], world[1], world[2], world[3], [nx, ny, nz], flatten(world, nx, ny, nz), pts.map(([u, v]) => data(u, v, o)));
  };
  emitQuad(top);
  for (let k = 0; k < 4; k++) emitQuad([foot[k], foot[(k + 1) % 4], top[(k + 1) % 4], top[k]]);
}

// an icosahedron, subdivided once, as unit triangles
const ROCK_FACES = (() => {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.getAttribute('position');
  const out = [];
  for (let i = 0; i < p.count; i += 3) out.push([0, 1, 2].map((k) => [p.getX(i + k), p.getY(i + k), p.getZ(i + k)]));
  g.dispose();
  return out;
})();

/** A weathered lump of the local stone, split along flat faces, mossy in its crevices. */
function rock(w, P, data, cu, cv, cww, radius, rand, sky) {
  const sx = 0.8 + rand(1) * 0.55, sy = 0.55 + rand(2) * 0.4, sw = 0.9 + rand(3) * 0.9;
  const lean = (rand(4) - 0.5) * 0.8;
  const warp = ([x, y, z]) => {
    // the same corner must move the same way in every triangle that shares it
    const key = Math.round((x * 31 + 53) * 7) * 131 + Math.round((y * 29 + 47) * 5) * 17 + Math.round((z * 37 + 41) * 3);
    const broad = Math.sin(x * 3.1 + rand(5) * 6.28) * Math.sin(y * 2.7 + rand(6) * 6.28) * Math.sin(z * 3.5 + rand(7) * 6.28);
    const k = 0.86 + broad * 0.34 + rand(10 + (key % 977)) * 0.24;
    return [cu + x * radius * sx * k, cv + (y * sy + x * lean * 0.35) * radius * k, cww + z * radius * sw * k];
  };
  for (const tri of ROCK_FACES) {
    const pts = tri.map(warp);
    const world = pts.map(([u, v, ww]) => P(u, v, ww));
    const ax = world[1][0] - world[0][0], ay = world[1][1] - world[0][1], az = world[1][2] - world[0][2];
    const bx = world[2][0] - world[0][0], by = world[2][1] - world[0][1], bz = world[2][2] - world[0][2];
    let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    const mid = P(cu, cv, cww);
    const flip = nx * (world[0][0] - mid[0]) + ny * (world[0][1] - mid[1]) + nz * (world[0][2] - mid[2]) < 0 ? -1 : 1;
    const l = (Math.hypot(nx, ny, nz) || 1) * flip;
    nx /= l; ny /= l; nz /= l;
    const flat = Math.abs(ny) > 0.72;
    w.poly(world, [nx, ny, nz], pts.map(([u, v, ww]) => (flat ? [ww, u] : [Math.abs(nx) > 0.6 ? ww : u, v])),
      pts.map(([u, v]) => data(u, v, { part: 7, ledge: 90, soot: 0, warm: 0.5, ao: 0.82, sky })));
  }
}

/** Creepers spilling over the parapet and down the pilasters, and scrub crowding the top of the face. */
function* buildIvy(helpers, seg, zp, out, zRef, P, horizon, faces) {
  const w = new Writer({ aLeaf: 2 });
  let n = 0;
  const rand = () => hashFloat(++n, out > 0 ? 7 : 3, seg.seed & 0xffff);
  const gauss = () => rand() + rand() + rand() - 1.5;
  const card = (u, v, ww, size, tint, tiltU, tiltV, roll) => {
    const normal = new THREE.Vector3(tiltU, tiltV, 1).normalize();
    const right = new THREE.Vector3(1, 0, 0).addScaledVector(normal, -normal.x).normalize();
    const up = new THREE.Vector3().crossVectors(normal, right);
    const c = Math.cos(roll), s = Math.sin(roll);
    const ax = right.clone().multiplyScalar(c).addScaledVector(up, s).multiplyScalar(size / 2);
    const ay = up.clone().multiplyScalar(c).addScaledVector(right, -s).multiplyScalar(size / 2);
    const corner = (i, j) => P(u + ax.x * i + ay.x * j, v + ax.y * i + ay.y * j, ww + ax.z * i + ay.z * j);
    const nn = [normal.x, normal.y, normal.z * out];
    w.quad(corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1), nn, [[0, 0], [1, 0], [1, 1], [0, 1]], { aLeaf: [tint, horizon] });
  };
  const clump = (u, v, ww, ru, rv, count, tint) => {
    for (let i = 0; i < count; i++) {
      const du = gauss() * ru, dv = gauss() * rv;
      const depth = Math.max(0, 1 - Math.hypot(du / (ru * 1.4), dv / (rv * 1.4)));
      card(u + du, v + dv, ww + depth * 0.34 + rand() * 0.14, 0.36 + rand() * 0.42, tint + (rand() - 0.5) * 0.5,
        (rand() - 0.5) * 1.3, (rand() - 0.28) * 1.1, (rand() - 0.5) * 1.8);
    }
  };
  /** A loose spray of small leaves: for growth the exit shot passes close by, where `clump` reads as a ball. */
  const spray = (u, v, ww, ru, rv, count, tint) => {
    for (let i = 0; i < count; i++) {
      card(u + gauss() * ru, v + gauss() * rv, ww + gauss() * ru * 1.8 + rand() * 0.1, 0.13 + rand() * 0.17, tint + (rand() - 0.5) * 0.5,
        (rand() - 0.5) * 1.9, (rand() - 0.3) * 1.6, (rand() - 0.5) * 3);
    }
  };
  const heavy = rand() < 0.5 ? -1 : 1;
  // a curtain of ivy climbing one pilaster, thinner growth on the other
  for (let k = 0; k < 16; k++) {
    const v = 5.5 + k * 0.55;
    clump(heavy * (8.5 + gauss() * 0.5 + Math.sin(k * 0.9) * 0.35), v, FRONT + 0.66, 0.5 + 0.25 * Math.sin(k * 1.7), 0.4, 24, 0.35 + rand() * 0.3);
  }
  clump(heavy * 7.5, 13.7, FRONT + 0.8, 0.8, 0.35, 50, 0.55);
  clump(heavy * 9.3, 12.8, FRONT + 0.3, 0.7, 0.9, 60, 0.4);
  clump(-heavy * 9.2, 10.6, FRONT + 0.35, 0.65, 1.0, 55, 0.3);
  yield;
  // trails hanging over the coping
  for (let t = 0; t < 11; t++) {
    const u = (rand() - 0.5) * 19;
    if (Math.abs(u) < 2.4) continue;
    const len = 0.7 + rand() * 2.1;
    for (let v = 13.28; v > 13.28 - len; v -= 0.24) {
      clump(u + gauss() * 0.14 + Math.sin(v * 2.1 + t) * 0.12, v, FRONT + (v > 12.9 ? 0.24 : v > 11 ? 0.04 : 0.62), 0.17, 0.1, 4, 0.5);
    }
  }
  // scrub and bramble standing along the top of the wall, hiding the edge where the hill begins
  for (let u = -11.5; u <= 11.5; u += 0.75) {
    const size = 0.45 + rand() * 0.75;
    if (Math.abs(u) < 2.2) continue;
    clump(u + gauss() * 0.2, 12.7 + rand() * 0.55 + size * 0.3, BACK - 0.55 - rand() * 0.5, size * 0.62, size * 0.42, Math.round(12 + size * 12), 0.15 + rand() * 0.6);
  }
  yield;
  // small ferns rooted in a few joints of the pitching, lying close against the slope
  for (const s of [-1, 1]) {
    for (let i = 0; i < 20; i++) {
      const ww = 0.8 + rand() * 14, u = 3.8 + rand() * 5.4;
      const z = zp + out * ww;
      const limit = 11.3 - 10.2 * Math.min(1, Math.max(0, ww / 18.5)) ** 0.9;
      const height = (uu) => helpers.terrain.height(helpers.track.X(z) + s * uu, z) - helpers.track.Y(z);
      const v = height(u) + 0.25;
      if (v > limit - 0.4) continue;
      const slope = (height(u + 0.4) - height(u - 0.4)) / 0.8;
      const sprigs = 3 + Math.floor(rand() * 6);
      for (let k = 0; k < sprigs; k++) {
        const du = gauss() * 0.22;
        card(s * (u + du), v + du * slope + 0.05 + rand() * 0.08, ww + gauss() * 0.3, 0.16 + rand() * 0.2,
          0.45 + rand() * 0.6, -s * (0.8 + rand() * 0.8), 0.9 + rand() * 0.6, (rand() - 0.5) * 3);
      }
    }
  }
  // along the copings of the wing walls
  for (const s of [-1, 1]) {
    for (let ww = 1.5; ww < 15; ww += 1.6) {
      if (rand() < 0.35) continue;
      const z = zp + out * ww;
      const limit = 11.3 - 10.2 * Math.min(1, Math.max(0, ww / 18.5)) ** 0.9;
      let u = 3.6;
      while (u < 10.2 && helpers.terrain.height(helpers.track.X(z) + s * u, z, false) - helpers.track.Y(z) < limit) u += 0.5;
      const tone = 0.15 + rand() * 0.5;
      for (let k = 0; k < 3; k++) {
        spray(s * (u + 0.5) + gauss() * 0.3, limit + 0.2 + rand() * 0.16, ww + gauss() * 0.9,
          0.14 + rand() * 0.18, 0.06 + rand() * 0.08, 5 + Math.floor(rand() * 8), tone);
      }
    }
  }
  // curtains of ivy slumping over those copings and creeping down the stonework, broad at the head and
  // tailing away, with brambles heaped on top that overhang the cutting
  for (const s of [-1, 1]) {
    yield;
    const face = faces[s];
    for (let ww = 1.1 + rand(); ww < Math.min(17, face.last - 1); ww += 1.5 + rand() * 2.1) {
      if (face.length(ww) < 1.4) continue;
      const slope = face.length(ww);
      const drop = Math.min(slope * 0.72, 0.9 + rand() * rand() * 4.6);
      const tint = 0.2 + rand() * 0.65;
      for (let down = 0; down < drop; down += 0.26) {
        const t = down / drop;
        const p = face.at(ww + Math.sin(down * 2.3 + ww) * 0.22 + gauss() * 0.1, 1 - down / slope);
        const spread = (1 - t * 0.75) * (0.46 + 0.26 * Math.sin(down * 3.1 + ww * 2));
        // thin and ragged at the head, where too many leaves in one place bunch into a ball
        const leaves = Math.round(8 * (1 - t * 0.55) * Math.min(1, 0.25 + down * 0.7));
        for (let k = 0; k < leaves; k++) {
          const across = gauss() * spread, out2 = 0.08 + rand() * 0.14;
          card(p.u + p.nu * out2, p.v + p.nv * out2 + gauss() * 0.1, p.ww + across, 0.15 + rand() * 0.22 * (1 - t * 0.4),
            tint + (rand() - 0.5) * 0.4, p.nu * (1.6 + rand()), p.nv * (1.2 + rand()), (rand() - 0.5) * 2.4);
        }
      }
      if (rand() < 0.62) {
        // a few loose sprays along the lip, each trailing over the edge: never one round bush
        const lip = face.at(ww, 1);
        for (let k = 0; k < 3; k++) {
          const along = ww + gauss() * 1.3, hang = rand() * 0.45;
          spray(lip.u - s * (0.02 + hang * 0.2), lip.v + 0.1 + rand() * 0.12 - hang * 0.3, along,
            0.1 + rand() * 0.14, 0.05 + rand() * 0.07, 4 + Math.floor(rand() * 7), tint * 0.6);
        }
      }
    }
  }
  yield;
  return w.geometry();
}

/**
 * The bore: one closed brick-and-stone section (drain ledge, walls, vault and floor) swept along the curve at
 * shared stations so that it is watertight, shallow stone ribs, refuges, cable runs and oil lamps.
 */
function* buildLining(materials, track, a, b, zRef, emit) {
  const w = new Writer({ aLine: 4, aPart: 1 });
  const P = (u, v, z) => [track.X(z) + u, track.Y(z) + v, z - zRef];
  const vals = (u, v, z) => ({ aLine: [z - a, b - z, u, v] });
  const quad = (c, normal, part, uvs) => {
    w.set('aPart', part);
    const pts = c.map(([u, v, z]) => P(u, v, z));
    const values = c.map(([u, v, z]) => ({ ...vals(u, v, z), aPart: [part] }));
    const uv = uvs ?? c.map(([u, v, z]) => [z - a, v]);
    w.quad(pts[0], pts[1], pts[2], pts[3], normal, uv, values);
  };

  const FLOOR = -0.97;        // under the toe of the ballast, so its ragged shoulder never meets the floor
  const LEDGE = -0.6;         // the platelayers' walk over the drain, along the foot of each wall
  const KERB = 2.84;          // its kerb stands just over the toe of the ballast and hides that edge
  const OVER = 0.06;          // how far the floor runs past the cut, to close the seam with the ground
  /** The walls and vault from one ledge over to the other, at radius r. */
  const profile = (r) => {
    const pts = [[r, LEDGE], [r, 0.6], [r, 1.8], [r, SPRING]];
    const N = 24;
    for (let i = 1; i <= N; i++) { const t = (i / N) * Math.PI; pts.push([r * Math.cos(t), SPRING + r * Math.sin(t)]); }
    pts.push([-r, 1.8], [-r, 0.6], [-r, LEDGE]);
    return pts;
  };
  const inward = (u, v) => {
    if (v <= SPRING + 1e-3) return [u > 0 ? -1 : 1, 0, 0];
    const l = Math.hypot(u, v - SPRING) || 1;
    return [-u / l, -(v - SPRING) / l, 0];
  };

  const sweepRing = (r, z0, z1, part) => {
    const pts = profile(r);
    let arc = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const [u0, v0] = pts[i], [u1, v1] = pts[i + 1];
      const len = Math.hypot(u1 - u0, v1 - v0);
      const n0 = inward(u0, v0), n1 = inward(u1, v1);
      const wall = Math.abs(u1 - u0) < 1e-4;
      const na = wall ? [u0 > 0 ? -1 : 1, 0, 0] : n0, nb = wall ? na : n1;
      quad([[u0, v0, z0], [u1, v1, z0], [u1, v1, z1], [u0, v0, z1]], [na, nb, nb, na], part,
        [[z0 - a, arc], [z0 - a, arc + len], [z1 - a, arc + len], [z1 - a, arc]]);
      arc += len;
    }
  };
  /**
   * Floor, kerbs and ledges between two stations. `open` marks the two bays inside each mouth: no ledge there, only the
   * drain floor running out to the foot of the wall. Seen from outside in the sun, a raised walk and its end
   * stood in the threshold like a plank deck.
   */
  const sweepInvert = (z0, z1, open = false) => {
    const flat = (p0, p1, normal, part, v0, v1) => quad([[p0[0], p0[1], z0], [p1[0], p1[1], z0], [p1[0], p1[1], z1], [p0[0], p0[1], z1]],
      normal, part, [[z0 - a, v0], [z0 - a, v1], [z1 - a, v1], [z1 - a, v0]]);
    if (open) {
      flat([-LINING_R, FLOOR], [LINING_R, FLOOR], [0, 1, 0], 2, -LINING_R, LINING_R);
      for (const s of [-1, 1]) flat([s * LINING_R, FLOOR], [s * LINING_R, LEDGE], [-s, 0, 0], 0, 0, LEDGE - FLOOR);
      return;
    }
    flat([-KERB, FLOOR], [KERB, FLOOR], [0, 1, 0], 2, -KERB, KERB);
    for (const s of [-1, 1]) {
      flat([s * KERB, FLOOR], [s * KERB, LEDGE - 0.07], [-s, 0, 0], 7, 0, 0.3);
      flat([s * KERB, LEDGE - 0.07], [s * (KERB + 0.07), LEDGE], [-s * 0.7, 0.7, 0], 7, 0.3, 0.4);
      flat([s * (KERB + 0.07), LEDGE], [s * LINING_R, LEDGE], [0, 1, 0], 2, 0.4, 0.4 + LINING_R - KERB - 0.07);
    }
  };

  // the section, stationed closely enough to follow the curve; walls and invert share every station inside
  const z0 = a + 0.6, z1 = b - 0.6;
  const steps = Math.ceil((z1 - z0) / 2.5);
  const station = (i) => z0 + ((z1 - z0) * i) / steps;
  for (let i = 0; i < steps; i++) {
    sweepRing(LINING_R, station(i), station(i + 1), 0);
    sweepInvert(station(i), station(i + 1), i < OPEN_BAYS || i >= steps - OPEN_BAYS);
    if (i % 11 === 10) yield;
    if (i === steps >> 1) {
      emit(w.geometry(), materials.lining, zRef, { cast: true, name: 'tunnel-lining' });
      w.reset();
      yield;
    }
  }
  let slab = 0;
  const lay = () => hashFloat(++slab, 29, zRef & 0xffff);
  for (const s of [-1, 1]) {
    // (they stop short of each mouth: seen from outside in the sun, flags at the threshold read as a plank deck)
    for (let z = station(OPEN_BAYS) + 0.05, n = 0; z < station(steps - OPEN_BAYS) - 0.4; n++) {
      const length = 0.55 + lay() * 0.75, end = Math.min(station(steps - OPEN_BAYS) - 0.03, z + length);
      const inner = KERB + 0.09 + lay() * 0.07, outer = LINING_R - 0.12 - lay() * lay() * 0.5;
      const rise = 0.018 + lay() * 0.045, tip = (lay() - 0.5) * 0.024;
      // v carries which flag this is, so each takes its own tone
      const id = (n * 2 + (s > 0 ? 1 : 0)) * 10 + 1;
      const top = (u, zz, extra) => [s * u, LEDGE + rise + extra, zz];
      const z0f = z + 0.016, z1f = end - 0.016;
      quad([top(inner, z0f, tip), top(outer, z0f, -tip), top(outer, z1f, -tip * 0.4), top(inner, z1f, tip * 0.6)], [0, 1, 0], 7,
        [[z0f - a, id], [z0f - a, id + 1.6], [z1f - a, id + 1.6], [z1f - a, id]]);
      for (const [p, q, normal] of [
        [[inner, z0f, tip], [inner, z1f, tip * 0.6], [-s, 0.4, 0]],
        [[outer, z1f, -tip * 0.4], [outer, z0f, -tip], [s, 0.4, 0]],
        [[outer, z0f, -tip], [inner, z0f, tip], [0, 0.4, -1]],
        [[inner, z1f, tip * 0.6], [outer, z1f, -tip * 0.4], [0, 0.4, 1]],
      ]) {
        quad([[s * p[0], LEDGE, p[1]], [s * q[0], LEDGE, q[1]], [s * q[0], LEDGE + rise + q[2], q[1]], [s * p[0], LEDGE + rise + p[2], p[1]]], normal, 7,
          [[p[1] - a, id], [q[1] - a, id], [q[1] - a, id + 0.1], [p[1] - a, id + 0.1]]);
      }
      z = end;
      if (n % 90 === 89) yield;
    }
    yield;
  }

  // the invert ends flush with the cut at both portals, where the open ground takes over, and is closed off
  for (const [from, to] of [[a - OVER, z0], [z1, b + OVER]]) sweepInvert(from, to, true);
  // where the walk begins its end is closed, in the dark of a recess
  for (const [z, dir] of [[station(OPEN_BAYS), -1], [station(steps - OPEN_BAYS), 1]]) {
    for (const s of [-1, 1]) {
      // two pieces that follow the kerb's chamfer exactly: one that cut the corner left a pinhole of sky
      quad([[s * KERB, FLOOR, z], [s * LINING_R, FLOOR, z], [s * LINING_R, LEDGE - 0.07, z], [s * KERB, LEDGE - 0.07, z]], [0, 0, dir], 4,
        [[KERB, 0], [LINING_R, 0], [LINING_R, 0.3], [KERB, 0.3]]);
      quad([[s * KERB, LEDGE - 0.07, z], [s * LINING_R, LEDGE - 0.07, z], [s * LINING_R, LEDGE, z], [s * (KERB + 0.07), LEDGE, z]], [0, 0, dir], 4,
        [[KERB, 0.3], [LINING_R, 0.3], [LINING_R, 0.37], [KERB, 0.37]]);
    }
  }
  yield;

  // shallow stone ribs every 12 m, chamfered front and back so that no face is flat to the eye: they catch
  // the light from the mouths and march off toward the exit
  const RIB = LINING_R - 0.15, HALF = 0.36, CHAMFER = 0.17;
  for (let z = a + 7, rib = 0; z < b - RIB_FREE; z += 12, rib++) {
    if (rib % 4 === 3) yield;
    const outer = profile(LINING_R), inner = profile(RIB);
    let arc = 0;
    for (let i = 0; i < inner.length - 1; i++) {
      const len = Math.hypot(inner[i + 1][0] - inner[i][0], inner[i + 1][1] - inner[i][1]);
      const strip = (from, zf, to, zt, tilt) => {
        const n = [i, i + 1].map((k) => {
          const [nu, nv] = inward(inner[k][0], inner[k][1]);
          const l = Math.hypot(CHAMFER, tilt);
          return tilt ? [(nu * CHAMFER) / l, (nv * CHAMFER) / l, tilt / l] : [nu, nv, 0];
        });
        quad([[from[i][0], from[i][1], zf], [from[i + 1][0], from[i + 1][1], zf], [to[i + 1][0], to[i + 1][1], zt], [to[i][0], to[i][1], zt]],
          [n[0], n[1], n[1], n[0]], 1, [[zf - a, arc], [zf - a, arc + len], [zt - a, arc + len], [zt - a, arc]]);
      };
      strip(outer, z - HALF, inner, z - HALF + CHAMFER, -(LINING_R - RIB));
      strip(inner, z - HALF + CHAMFER, inner, z + HALF - CHAMFER, 0);
      strip(inner, z + HALF - CHAMFER, outer, z + HALF, LINING_R - RIB);
      arc += len;
    }
  }
  yield;

  // refuges (manholes) for the platelayers
  let side = 1;
  for (let z = a + 13; z < b - 9; z += 18) {
    side = -side;
    const u = side * (LINING_R - 0.012);
    const n = [-side, 0, 0];
    const pts = [[-0.8, LEDGE], [-0.8, 1.35], [-0.62, 1.75], [-0.32, 2.0], [0, 2.1], [0.32, 2.0], [0.62, 1.75], [0.8, 1.35], [0.8, LEDGE]];
    w.set('aPart', 4);
    w.poly(pts.map(([dz, v]) => P(u, v, z + dz)), n, pts.map(([dz, v]) => [z + dz - a, v]), pts.map(([dz, v]) => ({ ...vals(u, v, z + dz), aPart: [4] })));
    for (let i = 0; i < pts.length - 1; i++) {
      const [za, va] = pts[i], [zb, vb] = pts[i + 1];
      const grow = 1.22, lift = (v) => (v > 0 ? v * 1.0 + (v > 1.2 ? 0.2 : 0) : v);
      const face = side * (LINING_R - 0.07);
      quad([[face, va, z + za], [face, vb, z + zb], [face, lift(vb), z + zb * grow], [face, lift(va), z + za * grow]], n, 6);
      quad([[face, va, z + za], [face, vb, z + zb], [u, vb, z + zb], [u, va, z + za]], [0, -1, 0], 6);
    }
  }

  yield;

  // cable runs along both walls: long lines of reflected light that give the ride its speed
  const runs = [[-1, 1.02, 0.05], [-1, 1.26, 0.035], [1, 0.86, 0.06], [1, 3.85, 0.03]];
  for (const [s, v, r] of runs) {
    const uu = s * (LINING_R - 0.22);                 // carried clear of the ribs, so the runs never break
    for (let z = a + 1.2; z < b - 1.2; z += 3) {
      const zn = Math.min(b - 1.2, z + 3);
      quad([[uu - s * r, v - r, z], [uu - s * r, v + r, z], [uu - s * r, v + r, zn], [uu - s * r, v - r, zn]], [-s, 0, 0], 3);
      quad([[uu - s * r, v + r, z], [uu + s * r, v + r, z], [uu + s * r, v + r, zn], [uu - s * r, v + r, zn]], [0, 1, 0], 3);
      quad([[uu - s * r, v - r, z], [uu + s * r, v - r, z], [uu + s * r, v - r, zn], [uu - s * r, v - r, zn]], [0, -1, 0], 3);
      quad([[s * LINING_R, v - 0.03, z], [uu - s * r, v - 0.03, z], [uu - s * r, v + 0.03, z], [s * LINING_R, v + 0.03, z]], [0, 0, 1], 3);
    }
  }
  yield;

  // oil lamps, placed where the lining shader puts their light
  for (let k = 0; ; k++) {
    const z = a + 18 + 36 * k;
    if (z > b - 5) break;
    const s = k % 2 ? 1 : -1;
    if (s < 0 && b - z < LAMP_FREE) continue;         // one lamp near the mouth is plenty from outside
    const u = s * 4.72;
    const box = (u0, u1, v0, v1, za, zb, part) => {
      for (const [zz, dir] of [[za, -1], [zb, 1]]) quad([[u0, v0, zz], [u1, v0, zz], [u1, v1, zz], [u0, v1, zz]], [0, 0, dir], part);
      quad([[u0, v0, za], [u0, v0, zb], [u0, v1, zb], [u0, v1, za]], [-1, 0, 0], part);
      quad([[u1, v0, za], [u1, v0, zb], [u1, v1, zb], [u1, v1, za]], [1, 0, 0], part);
      quad([[u0, v1, za], [u1, v1, za], [u1, v1, zb], [u0, v1, zb]], [0, 1, 0], 3);
      quad([[u0, v0, za], [u1, v0, za], [u1, v0, zb], [u0, v0, zb]], [0, -1, 0], 3);
    };
    box(u - 0.052, u + 0.052, 2.47, 2.65, z - 0.052, z + 0.052, 5);
    box(u - 0.1, u + 0.1, 2.65, 2.72, z - 0.1, z + 0.1, 3);
    box(u - 0.075, u + 0.075, 2.41, 2.47, z - 0.075, z + 0.075, 3);
    for (const du of [-0.062, 0.062]) for (const dz of [-0.062, 0.062]) box(u + du - 0.007, u + du + 0.007, 2.47, 2.65, z + dz - 0.007, z + dz + 0.007, 3);
    box(u - 0.064, u + 0.064, 2.555, 2.568, z - 0.064, z + 0.064, 3);
    box(Math.min(u, s * LINING_R), Math.max(u, s * LINING_R), 2.74, 2.79, z - 0.02, z + 0.02, 3);
  }
  yield;
  emit(w.geometry(), materials.lining, zRef, { cast: true, name: 'tunnel-lining' });

  // A dark end to the bore, shown only to a viewer outside beyond the way out (index.js): without it the far
  // entrance stood as a pale sliver in what should be a black mouth. It takes the lining's own far dark.
  const end = new Writer({ aLine: 4, aPart: 1 });
  const section = [[LINING_R, FLOOR], ...profile(LINING_R).slice(3, -3), [-LINING_R, FLOOR]];
  const z = a + 9;
  end.poly(section.map(([u, v]) => P(u, v, z)), [0, 0, 1], section, section.map(([u, v]) => ({ aLine: [120, 120, u, v], aPart: [2] })));
  emit(end.geometry(), materials.lining, zRef, { cast: false, receive: false, name: 'tunnel-end' });
}
