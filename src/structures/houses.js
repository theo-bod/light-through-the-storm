// Six cottage, house and barn prefabs (built once at load and instanced, each instance taking its own
// render colour, brick batch, roof and paintwork), and the parish church with its spire.
// Local frame: front of the building toward +Z, ground at y = 0, foundations run down to -1.1.
import { KIND } from './materials.js';
import {
  builtWriter, paint, wallFrame, panel, relief, window_, door, walls, quoins, gableRoof, chimney, leanTo,
} from './buildkit.js';

export const HOUSE_COUNT = 6;
const DEG = Math.PI / 180;

function plinth(w, cx, cz, sx, sz, hex = 0x857c6d) {
  paint(w, KIND.ASHLAR, hex);
  w.box(cx - sx / 2 - 0.06, -1.15, cz - sz / 2 - 0.06, cx + sx / 2 + 0.06, 0.3, cz + sz / 2 + 0.06, { bottom: true });
}

const faces = (cx, cz, sx, sz) => ({
  front: wallFrame(cx, 0, cz + sz / 2, 0),
  back: wallFrame(cx, 0, cz - sz / 2, Math.PI),
  right: wallFrame(cx + sx / 2, 0, cz, Math.PI / 2),
  left: wallFrame(cx - sx / 2, 0, cz, -Math.PI / 2),
});

/** Brick two-storey cottage, slate roof, a chimney on each gable. */
function brickCottage(w) {
  const sx = 8, sz = 5.6, eaves = 4.9;
  paint(w, KIND.BRICK, 0x93503a, { mode: 2 });
  walls(w, 0, 0, sx, sz, 0, eaves);
  plinth(w, 0, 0, sx, sz);
  const F = faces(0, 0, sx, sz);
  door(w, F.front, 0, 0.12, 1.05, 2.1, { hood: true, id: 1 });
  let id = 3;
  for (const u of [-2.55, 2.55]) window_(w, F.front, u, 0.85, 1.15, 1.45, { id: id++ });
  for (const u of [-2.55, 0, 2.55]) window_(w, F.front, u, 3.15, 1.05, 1.32, { id: id++ });
  for (const u of [-2.2, 2.2]) { window_(w, F.back, u, 0.9, 1.0, 1.25, { id: id++, style: 'casement' }); window_(w, F.back, u, 3.15, 0.95, 1.2, { id: id++ }); }
  window_(w, F.right, 0.9, 3.2, 0.78, 1.05, { id: id++, style: 'small' });
  window_(w, F.left, -0.9, 1.0, 0.78, 1.05, { id: id++, style: 'small' });
  paint(w, KIND.COPING, 0xbfae8c);
  for (const f of [F.front, F.back]) relief(w, f, -sx / 2, 2.72, sx / 2, 2.86, 0, 0.05);
  const ridge = gableRoof(w, { cx: 0, cz: 0, sx, sz, eaves, pitch: 40 * DEG, gable: { kind: KIND.BRICK, colour: 0x93503a, mode: 2 } });
  for (const x of [-3.55, 3.55]) chimney(w, x, ridge, 0, { along: 'z', width: 0.95, height: 1.25, pots: 3 });
}

/** Low rendered cottage with a steep tiled roof and two dormers. */
function renderCottage(w) {
  const sx = 7.2, sz = 5.4, eaves = 3.05, pitch = 50 * DEG;
  paint(w, KIND.PLASTER, 0xe4dccb, { mode: 1 });
  walls(w, 0, 0, sx, sz, 0, eaves);
  plinth(w, 0, 0, sx, sz, 0x6f675b);
  const F = faces(0, 0, sx, sz);
  door(w, F.front, -0.8, 0.12, 1.0, 1.95, { fanlight: false, hood: true, id: 1 });
  window_(w, F.front, 1.65, 0.95, 1.5, 1.15, { style: 'casement', id: 2, surround: false, frame: 0x2f4a3a });
  window_(w, F.front, -2.65, 0.95, 0.95, 1.1, { style: 'casement', id: 3, surround: false, frame: 0x2f4a3a });
  paint(w, KIND.TIMBER, 0x4a3b2e);
  for (const [u, half] of [[1.65, 0.85], [-2.65, 0.58]]) { relief(w, F.front, u - half, 2.12, u + half, 2.28, 0, 0.1); relief(w, F.front, u - half, 0.8, u + half, 0.93, 0, 0.13); }
  window_(w, F.back, 1.5, 0.95, 1.3, 1.1, { style: 'casement', id: 4 });
  window_(w, F.back, -1.7, 0.95, 1.0, 1.1, { style: 'casement', id: 5 });
  window_(w, F.right, 0, 3.3, 0.8, 0.95, { style: 'small', id: 6 });
  window_(w, F.left, 0.7, 1.0, 0.8, 0.95, { style: 'small', id: 7 });
  const ridge = gableRoof(w, { cx: 0, cz: 0, sx, sz, eaves, pitch, kind: KIND.TILE, colour: 0xa0553a, gable: { kind: KIND.PLASTER, colour: 0xe4dccb, mode: 1 } });
  let id = 8;
  for (const x of [-1.75, 1.75]) {
    const zf = 1.95;
    const y0 = eaves + (sz / 2 - zf) * Math.tan(pitch) - 0.1, y1 = y0 + 1.15;
    paint(w, KIND.PLASTER, 0xe4dccb, { mode: 1 });
    w.box(x - 0.65, y0, zf - 1.25, x + 0.65, y1, zf, { bottom: true, top: true });
    window_(w, wallFrame(x, 0, zf, 0), 0, y0 + 0.2, 0.85, 0.8, { style: 'casement', id: id++, surround: false });
    gableRoof(w, { cx: x, cz: zf - 0.62, sx: 1.3, sz: 1.25, eaves: y1, pitch: 46 * DEG, axis: 'z', over: 0.18, verge: 0.2, kind: KIND.TILE, colour: 0xa0553a, gable: { kind: KIND.PLASTER, colour: 0xe4dccb, mode: 1 }, gutter: false });
  }
  chimney(w, 2.9, ridge, 0, { along: 'z', width: 0.8, height: 0.95, pots: 2, brick: 0x8a4a35 });
}

/** Stone cottage with quoins and a gabled porch. */
function stoneCottage(w) {
  const sx = 7.6, sz = 5.6, eaves = 4.5;
  paint(w, KIND.ASHLAR, 0x9b8f7a);
  walls(w, 0, 0, sx, sz, 0, eaves);
  plinth(w, 0, 0, sx, sz);
  quoins(w, 0, 0, sx, sz, 0.3, eaves - 0.05, 0xc0b296);
  const F = faces(0, 0, sx, sz);
  let id = 3;
  for (const u of [-2.3, 2.3]) window_(w, F.front, u, 0.9, 1.1, 1.4, { id: id++ });
  for (const u of [-2.3, 0, 2.3]) window_(w, F.front, u, 2.95, 1.0, 1.15, { id: id++ });
  for (const u of [-2.0, 2.0]) window_(w, F.back, u, 2.95, 0.95, 1.15, { id: id++ });
  window_(w, F.back, 1.6, 0.9, 1.2, 1.3, { id: id++ });
  window_(w, F.right, 0, 3.0, 0.75, 1.0, { id: id++, style: 'small' });
  // porch
  door(w, F.front, 0, 0.12, 1.0, 2.0, { fanlight: false, id: 1, colour: 0x6d2621 });
  paint(w, KIND.TIMBER, 0x57432f);
  for (const x of [-0.82, 0.82]) w.box(x - 0.07, -0.3, sz / 2 + 1.0, x + 0.07, 2.35, sz / 2 + 1.14);
  paint(w, KIND.ASHLAR, 0x8f8573);
  for (const x of [-0.9, 0.78]) w.box(x, -0.5, sz / 2, x + 0.12, 0.85, sz / 2 + 1.08);
  gableRoof(w, { cx: 0, cz: sz / 2 + 0.6, sx: 1.75, sz: 1.2, eaves: 2.35, pitch: 42 * DEG, axis: 'z', over: 0.16, verge: 0.2, gable: { kind: KIND.PAINT, colour: 0xdcd3bf }, finial: true, gutter: false });
  const ridge = gableRoof(w, { cx: 0, cz: 0, sx, sz, eaves, pitch: 38 * DEG, gable: { kind: KIND.ASHLAR, colour: 0x9b8f7a } });
  for (const x of [-3.3, 3.3]) chimney(w, x, ridge, 0, { along: 'z', width: 0.9, height: 1.05, pots: 2, brick: 0x877d6c });
}

/** L-shaped house: a gabled wing stepping forward, render under tiles. */
function wingHouse(w) {
  const main = { cx: 0, cz: -0.9, sx: 8.2, sz: 5.0, eaves: 4.7 };
  const wing = { cx: -2.15, cz: 2.45, sx: 3.8, sz: 2.4, eaves: 4.7 };
  paint(w, KIND.PLASTER, 0xd9c7a0, { mode: 1 });
  walls(w, main.cx, main.cz, main.sx, main.sz, 0, main.eaves);
  walls(w, wing.cx, wing.cz - 0.4, wing.sx, wing.sz + 0.8, 0, wing.eaves);
  plinth(w, main.cx, main.cz, main.sx, main.sz);
  plinth(w, wing.cx, wing.cz, wing.sx, wing.sz);
  const wf = wallFrame(wing.cx, 0, wing.cz + wing.sz / 2, 0);
  window_(w, wf, 0, 0.85, 1.7, 1.5, { id: 2, style: 'casement' });
  window_(w, wf, 0, 3.0, 1.35, 1.25, { id: 3 });
  const mf = wallFrame(main.cx, 0, main.cz + main.sz / 2, 0);
  door(w, mf, 0.75, 0.12, 1.05, 2.1, { id: 4, hood: true });
  window_(w, mf, 2.85, 0.9, 1.1, 1.4, { id: 6 });
  window_(w, mf, 0.75, 3.1, 0.9, 1.15, { id: 7 });
  window_(w, mf, 2.85, 3.1, 1.05, 1.25, { id: 8 });
  const F = faces(main.cx, main.cz, main.sx, main.sz);
  let id = 9;
  for (const u of [-2.4, 0.2, 2.4]) { window_(w, F.back, u, 3.1, 0.95, 1.2, { id: id++ }); window_(w, F.back, u, 0.9, 0.95, 1.2, { id: id++ }); }
  window_(w, F.right, 0.5, 1.0, 0.85, 1.15, { id: id++, style: 'small' });
  const gable = { kind: KIND.PLASTER, colour: 0xd9c7a0, mode: 1 };
  const ridge = gableRoof(w, { ...main, pitch: 40 * DEG, kind: KIND.TILE, colour: 0x9a5038, gable });
  gableRoof(w, { cx: wing.cx, cz: wing.cz - 1.1, sx: wing.sx, sz: wing.sz + 2.2, eaves: wing.eaves, pitch: 44 * DEG, axis: 'z', over: 0.28, kind: KIND.TILE, colour: 0x9a5038, gable, finial: true });
  chimney(w, 3.4, ridge, main.cz, { along: 'z', width: 0.95, height: 1.2, pots: 3 });
  chimney(w, -0.2, ridge, main.cz, { along: 'x', width: 0.85, height: 1.0, pots: 2 });
}

/** A broad stone farmhouse with a lean-to dairy. */
function farmhouse(w) {
  const sx = 9.6, sz = 6.2, eaves = 5.15;
  paint(w, KIND.ASHLAR, 0xa3967e);
  walls(w, -0.8, 0, sx, sz, 0, eaves);
  plinth(w, -0.8, 0, sx, sz);
  quoins(w, -0.8, 0, sx, sz, 0.3, eaves - 0.05);
  const F = faces(-0.8, 0, sx, sz);
  let id = 3;
  door(w, F.front, 0, 0.14, 1.15, 2.2, { id: 1, colour: 0x233a5e });
  for (const u of [-3.35, -1.75, 1.75, 3.35]) window_(w, F.front, u, 0.9, 1.0, 1.55, { id: id++ });
  for (const u of [-3.35, -1.75, 0, 1.75, 3.35]) window_(w, F.front, u, 3.3, 0.95, 1.35, { id: id++ });
  for (const u of [-3, 0, 3]) { window_(w, F.back, u, 3.3, 0.9, 1.25, { id: id++ }); window_(w, F.back, u, 0.95, 0.9, 1.25, { id: id++ }); }
  window_(w, F.left, 0.9, 3.35, 0.8, 1.15, { id: id++ });
  window_(w, F.left, -0.9, 1.0, 0.8, 1.15, { id: id++ });
  const ridge = gableRoof(w, { cx: -0.8, cz: 0, sx, sz, eaves, pitch: 36 * DEG, gable: { kind: KIND.ASHLAR, colour: 0xa3967e } });
  for (const x of [-5.1, -0.8, 3.5]) chimney(w, x, ridge, 0, { along: 'z', width: 1.0, height: 1.15, pots: 3, brick: 0x8b8070 });
  // dairy
  const x0 = 4.0, x1 = 6.9;
  paint(w, KIND.ASHLAR, 0x948874);
  w.box(x0, -1.1, -2.9, x1, 2.35, 2.2, { bottom: true, top: true });
  for (const z of [-2.9, 2.2]) w.poly([[x0, 2.35, z], [x1, 2.35, z], [x0, 3.45, z]], [0, 0, z > 0 ? 1 : -1]);
  leanTo(w, [x0, 3.5, -3.1], [x0, 3.5, 2.4], [x1 + 0.35, 2.28, 2.4], [x1 + 0.35, 2.28, -3.1]);
  const df = wallFrame(5.45, 0, 2.2, 0);
  door(w, df, -0.55, 0.05, 0.95, 1.9, { id: 30, fanlight: false, colour: 0x3b3028, mode: 0 });
  window_(w, df, 0.75, 1.0, 0.75, 0.75, { id: 31, style: 'small' });
}

/** A weatherboarded barn with tall double doors. */
function barn(w) {
  const sx = 11.4, sz = 6.2, eaves = 3.75;
  paint(w, KIND.TIMBER, 0x5c4331);
  walls(w, 0, 0, sx, sz, 0.75, eaves);
  paint(w, KIND.ASHLAR, 0x8a7f6c);
  w.box(-sx / 2 - 0.1, -1.15, -sz / 2 - 0.1, sx / 2 + 0.1, 0.8, sz / 2 + 0.1, { bottom: true });
  const F = faces(0, 0, sx, sz);
  paint(w, KIND.TIMBER, 0x2f241b);
  panel(w, F.front, -0.35, 0.05, 3.05, 3.25, 0.13);
  paint(w, KIND.PAINT, 0xcfc4ac);
  for (const [a, b, c, d] of [[-0.45, 3.25, 3.15, 3.4], [-0.45, 0.05, -0.33, 3.25], [3.03, 0.05, 3.15, 3.25], [1.31, 0.05, 1.39, 3.25]]) relief(w, F.front, a, b, c, d, 0.1, 0.18);
  paint(w, KIND.IRON, 0x1d1c1b);
  for (const v of [0.55, 2.6]) for (const [a, b] of [[-0.35, 0.85], [1.85, 3.05]]) relief(w, F.front, a, v, b, v + 0.08, 0.13, 0.17);
  paint(w, KIND.TIMBER, 0x33271d);
  relief(w, F.front, -3.75, 0.8, -2.65, 2.65, 0.01, 0.07);
  window_(w, F.front, -4.75, 1.7, 0.7, 0.6, { style: 'small', id: 2, surround: false });
  window_(w, F.front, 4.4, 1.7, 0.7, 0.6, { style: 'small', id: 3, surround: false });
  for (const u of [-3.2, 0, 3.2]) { paint(w, KIND.IRON, 0x15130f); relief(w, F.back, u - 0.09, 1.7, u + 0.09, 2.8, 0, 0.03); }
  gableRoof(w, { cx: 0, cz: 0, sx, sz, eaves, pitch: 40 * DEG, kind: KIND.TILE, colour: 0x8b4a35, over: 0.45, verge: 0.35, barge: 0x4a3a2c, gable: { kind: KIND.TIMBER, colour: 0x5c4331 } });
  paint(w, KIND.TIMBER, 0x31261c);
  relief(w, F.right, -0.65, 3.9, 0.65, 5.05, 0, 0.05);
  // a cart shed along one end
  leanTo(w, [-sx / 2, 3.2, -3.0], [-sx / 2, 3.2, 3.0], [-sx / 2 - 2.6, 2.25, 3.0], [-sx / 2 - 2.6, 2.25, -3.0], { kind: KIND.RUST, colour: 0x7a4a34, mode: 0 });
  paint(w, KIND.TIMBER, 0x4a3827);
  for (const z of [-2.8, 0, 2.8]) w.box(-sx / 2 - 2.45, -0.6, z - 0.07, -sx / 2 - 2.31, 2.3, z + 0.07);
}

export function createHousePrefabs() {
  return [brickCottage, renderCottage, stoneCottage, wingHouse, farmhouse, barn].map((make) => {
    const w = builtWriter();
    make(w);
    return w.geometry();
  });
}

// ---------------------------------------------------------------------------------------- church
/** A pointed window with tracery and a stone hood. */
function lancet(w, F, u, v, width, height, { id, depth = 0.05, glazed = true }) {
  const half = width / 2;
  const spring = v + height - width * 0.866;
  const pts = [[-half, v], [half, v], [half, spring]];
  for (let i = 1; i <= 5; i++) { const a = (i / 5) * (Math.PI / 3); pts.push([-half + width * Math.cos(a), spring + width * Math.sin(a)]); }
  for (let i = 4; i >= 0; i--) { const a = (i / 5) * (Math.PI / 3); pts.push([half - width * Math.cos(a), spring + width * Math.sin(a)]); }
  if (glazed) paint(w, KIND.GLASS, 0x2c3138, { id });
  else paint(w, KIND.IRON, 0x15130f);            // the dark of the bell chamber
  w.poly(pts.map(([x, y]) => F(u + x, y, depth)), F.normal, pts.map(([x, y]) => [u + x, y]));
  paint(w, KIND.COPING, 0xcbbd9c);
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.01) continue;
    w.beam(F(u + p[0], p[1], 0.09), F(u + q[0], q[1], 0.09), 0.17, 0.14);
  }
  w.beam(F(u, v, 0.085), F(u, spring + width * 0.42, 0.085), 0.075, 0.07);
  w.beam(F(u - half, spring, 0.085), F(u + half, spring, 0.085), 0.07, 0.06);
  w.beam(F(u, spring + width * 0.42, 0.085), F(u - half * 0.62, spring + width * 0.62, 0.085), 0.06, 0.06);
  w.beam(F(u, spring + width * 0.42, 0.085), F(u + half * 0.62, spring + width * 0.62, 0.085), 0.06, 0.06);
}

function clockFace(w, F, u, v, r) {
  const disc = (radius, n) => {
    const pts = [];
    for (let i = 0; i < 24; i++) { const a = (i / 24) * Math.PI * 2; pts.push([u + Math.cos(a) * radius, v + Math.sin(a) * radius]); }
    w.poly(pts.map(([x, y]) => F(x, y, n)), F.normal, pts);
  };
  paint(w, KIND.IRON, 0x1c1e22); disc(r * 1.14, 0.05);
  paint(w, KIND.WHITE, 0xeee7d2); disc(r, 0.065);
  paint(w, KIND.IRON, 0x15161a);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    w.beam(F(u + Math.sin(a) * r * 0.74, v + Math.cos(a) * r * 0.74, 0.08), F(u + Math.sin(a) * r * 0.92, v + Math.cos(a) * r * 0.92, 0.08), r * 0.07, 0.02);
  }
  w.beam(F(u, v, 0.09), F(u - r * 0.52, v + r * 0.28, 0.09), r * 0.1, 0.02);
  w.beam(F(u, v, 0.1), F(u + r * 0.12, v - r * 0.76, 0.1), r * 0.065, 0.02);
}
export { clockFace };

/** Written into a merged writer; origin at the centre of the nave floor, tower at the -X end. Yields once. */
export function* writeChurch(w) {
  const stone = 0xa89c85;
  // nave
  paint(w, KIND.ASHLAR, stone);
  walls(w, 2.2, 0, 15.2, 8.6, 0, 5.8);
  plinth(w, 2.2, 0, 15.2, 8.6);
  gableRoof(w, { cx: 2.2, cz: 0, sx: 15.2, sz: 8.6, eaves: 5.8, pitch: 49 * DEG, kind: KIND.TILE, colour: 0x8e4b34, mode: 0, over: 0.4, verge: 0.18, barge: 0xbcae90, gable: { kind: KIND.ASHLAR, colour: stone }, ridge: 0x5c3426 });
  // chancel
  paint(w, KIND.ASHLAR, stone);
  walls(w, 12.4, 0, 5.2, 6.2, 0, 4.7);
  plinth(w, 12.4, 0, 5.2, 6.2);
  gableRoof(w, { cx: 12.4, cz: 0, sx: 5.2, sz: 6.2, eaves: 4.7, pitch: 49 * DEG, kind: KIND.TILE, colour: 0x8e4b34, mode: 0, over: 0.35, verge: 0.2, barge: 0xbcae90, gable: { kind: KIND.ASHLAR, colour: stone }, ridge: 0x5c3426 });
  const east = wallFrame(15.0, 0, 0, Math.PI / 2);
  lancet(w, east, 0, 1.5, 2.1, 4.4, { id: 1 });
  let id = 2;
  for (const s of [1, -1]) {
    const F = wallFrame(2.2, 0, s * 4.3, s > 0 ? 0 : Math.PI);
    for (const x of [-1.2, 1.9, 5.0]) lancet(w, F, (x - 0) * s - (s > 0 ? 0 : 0), 1.5, 1.15, 3.35, { id: id++ });
    // stepped buttresses between the windows
    paint(w, KIND.ASHLAR, 0x9b907b);
    for (const x of [-2.75, 0.35, 3.45, 6.55, 9.6]) {
      const z = s * 4.3;
      w.box(x - 0.32, -0.8, Math.min(z, z + s * 0.85), x + 0.32, 2.9, Math.max(z, z + s * 0.85), { bottom: true });
      w.hexa(
        [[x - 0.32, 2.9, z], [x + 0.32, 2.9, z], [x + 0.32, 2.9, z + s * 0.6], [x - 0.32, 2.9, z + s * 0.6]],
        [[x - 0.32, 5.0, z], [x + 0.32, 5.0, z], [x + 0.32, 4.45, z + s * 0.42], [x - 0.32, 4.45, z + s * 0.42]],
      );
    }
    const C = wallFrame(12.4, 0, s * 3.1, s > 0 ? 0 : Math.PI);
    lancet(w, C, 0, 1.5, 0.9, 2.5, { id: id++ });
  }
  // south porch
  paint(w, KIND.ASHLAR, stone);
  w.box(-4.55, -1.0, 4.3, -1.95, 2.8, 6.5, { bottom: true, top: true });
  gableRoof(w, { cx: -3.25, cz: 5.35, sx: 2.6, sz: 2.35, eaves: 2.8, pitch: 48 * DEG, axis: 'z', over: 0.2, verge: 0.2, kind: KIND.TILE, colour: 0x8e4b34, mode: 0, gable: { kind: KIND.ASHLAR, colour: stone }, gutter: false });
  const porch = wallFrame(-3.25, 0, 6.5, 0);
  paint(w, KIND.TIMBER, 0x3a2a1c);
  w.poly([[-0.75, 0], [0.75, 0], [0.75, 1.65], [0.45, 2.2], [0, 2.45], [-0.45, 2.2], [-0.75, 1.65]].map(([x, y]) => porch(x, y, 0.05)), porch.normal);

  yield;
  // tower: three stages, limewashed, with a clock, louvred belfry, pinnacles and a slated broach spire
  const tx = -8.0, half = 2.75;
  const limewash = 0xdfd6c0;
  paint(w, KIND.PLASTER, limewash);
  walls(w, tx, 0, half * 2, half * 2, 0, 19.4);
  plinth(w, tx, 0, half * 2 + 0.3, half * 2 + 0.3);
  quoins(w, tx, 0, half * 2, half * 2, 0.3, 19.2, 0xbfb092);
  paint(w, KIND.COPING, 0xbdb095);
  for (const y of [7.3, 13.0, 19.2]) {
    w.box(tx - half - 0.2, y, -half - 0.2, tx + half + 0.2, y + 0.24, half + 0.2);
  }
  const towerFaces = faces(tx, 0, half * 2, half * 2);
  for (const [name, F] of Object.entries(towerFaces)) {
    lancet(w, F, 0, 14.0, 1.9, 4.0, { id: 60, glazed: false });
    paint(w, KIND.TIMBER, 0x39322a);
    for (let y = 14.15; y < 16.9; y += 0.34) {
      w.beam(F(-0.88, y, 0.06), F(0.88, y, 0.06), 0.1, 0.17);
    }
    if (name !== 'right') clockFace(w, F, 0, 10.9, 1.02);
    if (name === 'left' || name === 'front') lancet(w, F, 0, name === 'left' ? 2.6 : 3.4, 0.9, 2.7, { id: id++ });
  }
  // parapet and pinnacles
  paint(w, KIND.PLASTER, limewash);
  for (const F of Object.values(faces(tx, 0, half * 2 + 0.1, half * 2 + 0.1))) {
    relief(w, F, -half, 19.44, half, 19.95, -0.3, 0);
    for (const u of [-1.65, 0, 1.65]) relief(w, F, u - 0.42, 19.95, u + 0.42, 20.4, -0.3, 0);
  }
  for (const i of [-1, 1]) {
    for (const j of [-1, 1]) {
      const x = tx + i * (half - 0.1), z = j * (half - 0.1);
      paint(w, KIND.COPING, 0xc8bb9d);
      w.box(x - 0.28, 19.4, z - 0.28, x + 0.28, 20.8, z + 0.28);
      w.frustum(x, 20.8, z, 0.7, 0.7, 0.02, 0.02, 1.5);
    }
  }
  // spire
  paint(w, KIND.SLATE, 0x474b55);
  w.cylinder(tx, 19.9, 0, 2.55, 0.07, 15.4, 8, { smooth: false, phase: Math.PI / 8, cap: false });
  paint(w, KIND.LEAD, 0x5a5e66);
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
    w.beam([tx + Math.cos(a) * 2.58, 19.9, Math.sin(a) * 2.58], [tx + Math.cos(a) * 0.08, 35.3, Math.sin(a) * 0.08], 0.1);
  }
  paint(w, KIND.IRON, 0x1c1c1c);
  w.beam([tx, 35.2, 0], [tx, 37.2, 0], 0.07);
  w.beam([tx - 0.55, 36.55, 0], [tx + 0.55, 36.55, 0], 0.06);
  paint(w, KIND.RUST, 0xb38a36);
  w.cylinder(tx, 35.35, 0, 0.2, 0.2, 0.3, 8);
}
