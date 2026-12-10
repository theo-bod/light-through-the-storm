// The vocabulary every building is made from: walls and gables, sash and casement windows with stone
// dressings, doors, slate and tile roofs with eaves, ridges and bargeboards, chimneys and pots.
import * as THREE from 'three/webgpu';
import { Writer } from './writer.js';
import { KIND, rgb } from './materials.js';

export const builtWriter = () => new Writer({ aColor: 3, aInfo: 4 });

/** Select surface kind and colour for what follows. mode: instance palette (1 render 2 brick 3 roof 4 paint). */
export function paint(w, kind, hex, { id = 0, mode = 0 } = {}) {
  const c = rgb(hex);
  w.cur.aColor[0] = c[0]; w.cur.aColor[1] = c[1]; w.cur.aColor[2] = c[2];
  w.cur.aInfo[0] = kind; w.cur.aInfo[1] = id; w.cur.aInfo[2] = mode;
  return w;
}
/** Baked skyline tangent for merged (non instanced) buildings. */
export function setHorizon(w, h) { w.cur.aInfo[3] = h; return w; }

/**
 * A wall face: origin at the middle of its foot, `yaw` turns its outward normal from +Z.
 * Returns P(u, v, n): u along the wall (to the right seen from outside), v up, n out.
 */
export function wallFrame(ox, oy, oz, yaw) {
  const s = Math.sin(yaw), c = Math.cos(yaw);
  const nx = s, nz = c, rx = c, rz = -s;
  const P = (u, v, n = 0) => [ox + rx * u + nx * n, oy + v, oz + rz * u + nz * n];
  P.normal = [nx, 0, nz];
  P.right = [rx, 0, rz];
  P.yaw = yaw;
  return P;
}

/** A flat panel on a wall face. */
export function panel(w, F, u0, v0, u1, v1, n) {
  w.quad(F(u0, v0, n), F(u1, v0, n), F(u1, v1, n), F(u0, v1, n), F.normal, [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]);
}

/** A block standing proud of a wall face from n0 to n1. */
export function relief(w, F, u0, v0, u1, v1, n0, n1) {
  w.hexa(
    [F(u0, v0, n0), F(u1, v0, n0), F(u1, v0, n1), F(u0, v0, n1)],
    [F(u0, v1, n0), F(u1, v1, n0), F(u1, v1, n1), F(u0, v1, n1)],
    { side0: true },
  );
}

/**
 * A window. style 'sash' (two sliding lights with glazing bars), 'casement' (three side-hung lights),
 * 'small', 'shop'. The glass sits just proud of the wall, deep-set between jambs, lintel and sill.
 */
export function window_(w, F, u, v, width, height, { style = 'sash', id = 1, stone = 0xcfc3a6, frame = 0xe6e0cf, surround = true, frameMode = 0 } = {}) {
  const u0 = u - width / 2, u1 = u + width / 2, v0 = v, v1 = v + height;
  paint(w, KIND.GLASS, 0x2a333c, { id });
  panel(w, F, u0, v0, u1, v1, 0.045);
  paint(w, KIND.PAINT, frame, { mode: frameMode });
  // bar depths are measured in front of the glass
  const bar = (a, b, c, d, n = 0.042) => relief(w, F, a, b, c, d, 0.03, n + 0.045);
  const t = 0.062;
  bar(u0, v0, u0 + t, v1, 0.055); bar(u1 - t, v0, u1, v1, 0.055);
  bar(u0 + t, v0, u1 - t, v0 + t, 0.055); bar(u0 + t, v1 - t, u1 - t, v1, 0.055);
  const thin = 0.028;
  if (style === 'sash') {
    bar(u0 + t, v + height * 0.5 - 0.035, u1 - t, v + height * 0.5 + 0.035, 0.05);
    bar(u - thin / 2, v0 + t, u + thin / 2, v1 - t, 0.034);
    for (const f of [0.25, 0.75]) bar(u0 + t, v + height * f - thin / 2, u1 - t, v + height * f + thin / 2, 0.032);
  } else if (style === 'casement') {
    for (const f of [-0.17, 0.17]) bar(u + width * f - 0.028, v0 + t, u + width * f + 0.028, v1 - t, 0.046);
    bar(u0 + t, v + height * 0.66 - thin / 2, u1 - t, v + height * 0.66 + thin / 2, 0.032);
  } else if (style === 'small') {
    bar(u - thin / 2, v0 + t, u + thin / 2, v1 - t);
    bar(u0 + t, v + height / 2 - thin / 2, u1 - t, v + height / 2 + thin / 2);
  } else if (style === 'shop') {
    for (const f of [-0.25, 0, 0.25]) bar(u + width * f - thin / 2, v0 + t, u + width * f + thin / 2, v1 - t);
    bar(u0 + t, v + height * 0.72, u1 - t, v + height * 0.72 + 0.05);
  }
  if (surround) {
    paint(w, KIND.COPING, stone);
    relief(w, F, u0 - 0.13, v1, u1 + 0.13, v1 + 0.2, 0, 0.135);               // lintel
    relief(w, F, u0 - 0.11, v0 - 0.11, u1 + 0.11, v0, 0, 0.175);             // sill
    relief(w, F, u0 - 0.075, v0, u0, v1, 0, 0.115);                          // jambs
    relief(w, F, u1, v0, u1 + 0.075, v1, 0, 0.115);
  }
}

/** A panelled door with a stone surround and an optional fanlight. */
export function door(w, F, u, v, width, height, { id = 40, colour = 0x2c4a38, mode = 4, stone = 0xcfc3a6, fanlight = true, hood = false } = {}) {
  const u0 = u - width / 2, u1 = u + width / 2;
  paint(w, KIND.PAINT, colour, { mode });
  panel(w, F, u0, v, u1, v + height, 0.045);
  for (const side of [-1, 1]) {
    const c = u + side * width * 0.23;
    relief(w, F, c - width * 0.15, v + 0.18, c + width * 0.15, v + height * 0.42, 0.03, 0.075);
    relief(w, F, c - width * 0.15, v + height * 0.5, c + width * 0.15, v + height - 0.18, 0.03, 0.075);
  }
  paint(w, KIND.IRON, 0x8a6a30);
  relief(w, F, u + width * 0.05, v + height * 0.45, u + width * 0.11, v + height * 0.47, 0.03, 0.11);
  let top = v + height;
  if (fanlight) {
    paint(w, KIND.GLASS, 0x2a333c, { id: id + 1 });
    panel(w, F, u0, top, u1, top + 0.45, 0.045);
    paint(w, KIND.PAINT, 0xe6e0cf);
    relief(w, F, u0, top - 0.04, u1, top + 0.05, 0.03, 0.1);
    for (const f of [-0.25, 0, 0.25]) relief(w, F, u + width * f - 0.015, top, u + width * f + 0.015, top + 0.45, 0.03, 0.082);
    top += 0.45;
  }
  paint(w, KIND.COPING, stone);
  relief(w, F, u0 - 0.17, top, u1 + 0.17, top + 0.22, 0, 0.12);
  relief(w, F, u0 - 0.13, v - 0.02, u0, top, 0, 0.13);
  relief(w, F, u1, v - 0.02, u1 + 0.13, top, 0, 0.13);
  relief(w, F, u0 - 0.2, v - 0.22, u1 + 0.2, v - 0.02, 0, 0.34);             // step
  if (hood) {
    paint(w, KIND.SLATE, 0x565c66, { mode: 3 });
    const a = F(u0 - 0.35, top + 0.28, 0), b = F(u1 + 0.35, top + 0.28, 0), c = F(u1 + 0.35, top + 0.14, 0.72), d = F(u0 - 0.35, top + 0.14, 0.72);
    w.quad(a, b, c, d, [F.normal[0] * 0.2, 0.98, F.normal[2] * 0.2]);
    w.quad(a, b, c, d, [-F.normal[0] * 0.2, -0.98, -F.normal[2] * 0.2]);
    paint(w, KIND.PAINT, 0xddd6c4);
    for (const s of [u0 - 0.28, u1 + 0.28]) w.beam(F(s, top - 0.25, 0.02), F(s, top + 0.12, 0.62), 0.06);
  }
}

/** Plain rectangular walls of a block centred at (cx, cz). */
export function walls(w, cx, cz, sx, sz, y0, y1) {
  const x0 = cx - sx / 2, x1 = cx + sx / 2, z0 = cz - sz / 2, z1 = cz + sz / 2;
  w.box(x0, y0, z0, x1, y1, z1, { top: true, bottom: true });
}

/** Stone quoins up the four corners of a block. */
export function quoins(w, cx, cz, sx, sz, y0, y1, hex = 0xc6b694) {
  paint(w, KIND.COPING, hex);
  for (const i of [-1, 1]) {
    for (const j of [-1, 1]) {
      let y = y0;
      for (let k = 0; y < y1 - 0.2; k++) {
        const h = Math.min(0.3, y1 - y);
        const a = k % 2 ? 0.46 : 0.28, b = k % 2 ? 0.28 : 0.46;
        const x = cx + (i * sx) / 2, z = cz + (j * sz) / 2;
        w.box(Math.min(x + i * 0.035, x - i * a), y, Math.min(z + j * 0.035, z - j * b), Math.max(x + i * 0.035, x - i * a), y + h - 0.02, Math.max(z + j * 0.035, z - j * b));
        y += h;
      }
    }
  }
}

/**
 * Gable roof over a block. axis 'x': ridge runs along x. Writes the two slopes with thickness at the
 * verges and eaves, the gable triangles (in the wall's current paint, given by `gable`), ridge tiles,
 * bargeboards and gutters.
 */
export function gableRoof(w, { cx, cz, sx, sz, eaves, pitch, axis = 'x', over = 0.32, verge = 0.28, kind = KIND.SLATE, colour = 0x545a64, mode = 3, gable = null, barge = 0xe3ddcc, finial = false, ridge = 0x7a4a38, gutter = true }) {
  const alongX = axis === 'x';
  const length = alongX ? sx : sz, span = alongX ? sz : sx;
  const half = span / 2;
  const rise = half * Math.tan(pitch);
  const ridgeY = eaves + rise;
  /** (a along ridge, b across, y) -> local */
  const Q = (a, b, y) => (alongX ? [cx + a, y, cz + b] : [cx + b, y, cz + a]);
  const N = (a, b, y) => (alongX ? [a, y, b] : [b, y, a]);
  if (gable) {
    paint(w, gable.kind, gable.colour, { mode: gable.mode ?? 0 });
    for (const e of [-1, 1]) {
      const a = (e * length) / 2;
      w.poly([Q(a, -half, eaves), Q(a, half, eaves), Q(a, 0, ridgeY)], N(e, 0, 0), [[-half, eaves], [half, eaves], [0, ridgeY]]);
    }
  }
  const eb = half + over, ey = eaves - over * Math.tan(pitch);
  const la = length / 2 + verge;
  const slopeLen = Math.hypot(eb, ridgeY - ey);
  const ny = Math.cos(pitch), nb = Math.sin(pitch);
  const TH = 0.13;
  for (const s of [-1, 1]) {
    paint(w, kind, colour, { mode });
    w.quad(Q(-la, s * eb, ey + TH), Q(la, s * eb, ey + TH), Q(la, 0, ridgeY + TH), Q(-la, 0, ridgeY + TH), N(0, s * nb, ny),
      [[-la * s, 0], [la * s, 0], [la * s, slopeLen], [-la * s, slopeLen]]);
    // underside, eaves edge and verges
    paint(w, KIND.TIMBER, 0x6a5a48);
    w.quad(Q(-la, s * eb, ey), Q(la, s * eb, ey), Q(la, 0, ridgeY), Q(-la, 0, ridgeY), N(0, -s * nb, -ny));
    paint(w, KIND.PAINT, barge);
    w.quad(Q(-la, s * eb, ey), Q(la, s * eb, ey), Q(la, s * eb, ey + TH), Q(-la, s * eb, ey + TH), N(0, s, 0));
    for (const e of [-1, 1]) {
      const a = e * la;
      w.quad(Q(a, s * eb, ey - 0.07), Q(a, 0, ridgeY - 0.07), Q(a, 0, ridgeY + TH), Q(a, s * eb, ey + TH), N(e, 0, 0));
    }
    if (gutter) {
      paint(w, KIND.IRON, 0x23262a);
      w.beam(Q(-la, s * (eb + 0.04), ey + 0.01), Q(la, s * (eb + 0.04), ey + 0.01), 0.11, 0.09);
      w.beam(Q(length / 2 - 0.1, s * (half + 0.07), ey), Q(length / 2 - 0.1, s * (half + 0.07), 0.1), 0.075);
    }
  }
  paint(w, KIND.TILE, ridge);
  w.beam(Q(-la, 0, ridgeY + TH + 0.02), Q(la, 0, ridgeY + TH + 0.02), 0.24, 0.15);
  if (finial) {
    paint(w, KIND.PAINT, barge);
    for (const e of [-1, 1]) {
      const a = e * (la - 0.04);
      w.beam(Q(a, 0, ridgeY - 0.35), Q(a, 0, ridgeY + 0.75), 0.085);
      w.beam(Q(a, 0, ridgeY + 0.75), Q(a, 0, ridgeY + 0.98), 0.04);
    }
  }
  return ridgeY;
}

/** Hipped roof (all four sides slope), for signal boxes and the odd house. */
export function hipRoof(w, { cx, cz, sx, sz, eaves, pitch, over = 0.4, kind = KIND.SLATE, colour = 0x4e545e, mode = 0 }) {
  const hx = sx / 2 + over, hz = sz / 2 + over;
  const alongZ = hz > hx;
  const short = Math.min(hx, hz), long = Math.max(hx, hz);
  const rise = short * Math.tan(pitch);
  const r = long - short;
  const e = eaves - over * Math.tan(pitch) * 0.4;
  const top = e + rise;
  const c = [[cx - hx, e, cz - hz], [cx + hx, e, cz - hz], [cx + hx, e, cz + hz], [cx - hx, e, cz + hz]];
  const p = alongZ ? [[cx, top, cz - r], [cx, top, cz + r]] : [[cx - r, top, cz], [cx + r, top, cz]];
  paint(w, kind, colour, { mode });
  const face = (pts, n) => {
    const l = Math.hypot(...n);
    const nn = [n[0] / l, n[1] / l, n[2] / l];
    const along = Math.abs(nn[0]) > Math.abs(nn[2]) ? 2 : 0;
    w.poly(pts, nn, pts.map((q) => [q[along], (q[1] - e) / Math.sin(pitch)]));
  };
  const ny = Math.cos(pitch), nh = Math.sin(pitch);
  if (alongZ) {
    face([c[0], c[1], p[0]], [0, ny, -nh]); face([c[2], c[3], p[1]], [0, ny, nh]);
    face([c[1], c[2], p[1], p[0]], [nh, ny, 0]); face([c[3], c[0], p[0], p[1]], [-nh, ny, 0]);
  } else {
    face([c[0], c[1], p[1], p[0]], [0, ny, -nh]); face([c[2], c[3], p[0], p[1]], [0, ny, nh]);
    face([c[1], c[2], p[1]], [nh, ny, 0]); face([c[3], c[0], p[0]], [-nh, ny, 0]);
  }
  paint(w, KIND.TIMBER, 0x5e5142);
  w.poly([c[0], c[1], c[2], c[3]], [0, -1, 0]);
  paint(w, KIND.PAINT, 0xe3ddcc);
  for (let i = 0; i < 4; i++) w.beam(c[i], c[(i + 1) % 4], 0.09, 0.15);
  paint(w, KIND.LEAD, 0x3c4046);
  w.beam(p[0], p[1], 0.18, 0.12);
  return top;
}

/** A brick stack with a stone oversail and terracotta pots. */
export function chimney(w, x, y0, z, { width = 0.85, depth = 0.5, height = 1.6, pots = 2, brick = 0x8c4a33, along = 'x' } = {}) {
  const sx = along === 'x' ? width : depth, sz = along === 'x' ? depth : width;
  paint(w, KIND.BRICK, brick);
  w.box(x - sx / 2, y0 - 1.1, z - sz / 2, x + sx / 2, y0 + height, z + sz / 2, { bottom: true });
  paint(w, KIND.COPING, 0xb8ab90);
  w.box(x - sx / 2 - 0.07, y0 + height - 0.24, z - sz / 2 - 0.07, x + sx / 2 + 0.07, y0 + height - 0.12, z + sz / 2 + 0.07);
  w.box(x - sx / 2 - 0.05, y0 + height, z - sz / 2 - 0.05, x + sx / 2 + 0.05, y0 + height + 0.09, z + sz / 2 + 0.05);
  paint(w, KIND.TILE, 0xb0603c);
  for (let i = 0; i < pots; i++) {
    const o = (i - (pots - 1) / 2) * (width / (pots + 0.3));
    const px = along === 'x' ? x + o : x, pz = along === 'x' ? z : z + o;
    w.cylinder(px, y0 + height + 0.09, pz, 0.12, 0.095, 0.36, 7, { cap: true });
  }
}

/** A lean-to roof plane from a high edge to a low edge, with underside and fascia. */
export function leanTo(w, hiA, hiB, loB, loA, { kind = KIND.SLATE, colour = 0x545a64, mode = 3 } = {}) {
  const ax = hiB[0] - hiA[0], ay = hiB[1] - hiA[1], az = hiB[2] - hiA[2];
  const bx = loA[0] - hiA[0], by = loA[1] - hiA[1], bz = loA[2] - hiA[2];
  const n = new THREE.Vector3(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx).normalize();
  if (n.y < 0) n.negate();
  const len = Math.hypot(ax, ay, az), drop = Math.hypot(bx, by, bz);
  const lift = (p) => [p[0], p[1] + 0.11, p[2]];
  paint(w, kind, colour, { mode });
  w.quad(lift(loA), lift(loB), lift(hiB), lift(hiA), [n.x, n.y, n.z], [[0, 0], [len, 0], [len, drop], [0, drop]]);
  paint(w, KIND.TIMBER, 0x6a5a48);
  w.quad(loA, loB, hiB, hiA, [-n.x, -n.y, -n.z], [[0, 0], [len, 0], [len, drop], [0, drop]]);
  // fascia board along the low edge, facing away from the wall the roof leans on
  paint(w, KIND.PAINT, 0xe3ddcc);
  const ox = loA[0] - hiA[0], oz = loA[2] - hiA[2], ol = Math.hypot(ox, oz) || 1;
  w.quad(loA, loB, lift(loB), lift(loA), [ox / ol, 0, oz / ol]);
}
