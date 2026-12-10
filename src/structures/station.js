// The country station: stone-edged platform, a brick station house with a canopy on cast-iron columns and
// its saw-tooth valance, running-in boards, benches and luggage, gas lamps, water tower, signal box,
// semaphore signals and the gated level crossing. Heights are measured from the rail.
import { Writer } from './writer.js';
import { KIND } from './materials.js';
import {
  builtWriter, paint, setHorizon, wallFrame, panel, relief, window_, door, walls, quoins, gableRoof, hipRoof, chimney, leanTo,
} from './buildkit.js';
import { clockFace } from './houses.js';

export const PLATFORM_Y = 0.92;
const DEG = Math.PI / 180;
const IRON_GREEN = 0x24402f;
const CREAM = 0xdfd3b2;

/** A cast-iron gas lamp. Returns nothing; the caller adds its pool of light. */
export function writeLamp(w, x, y, z, height = 3.1) {
  paint(w, KIND.IRON, 0x1d2b22);
  w.cylinder(x, y - 0.3, z, 0.16, 0.12, 0.75, 8);
  w.cylinder(x, y + 0.45, z, 0.065, 0.045, height - 0.45, 8, { cap: false });
  w.cylinder(x, y + height * 0.62, z, 0.075, 0.075, 0.09, 8);
  w.beam([x - 0.32, y + height - 0.22, z], [x + 0.32, y + height - 0.22, z], 0.035);
  w.cylinder(x, y + height, z, 0.09, 0.13, 0.07, 6);
  paint(w, KIND.LAMP, 0xcdbf9a);
  w.cylinder(x, y + height + 0.07, z, 0.12, 0.215, 0.36, 4, { smooth: false, phase: Math.PI / 4, cap: false });
  paint(w, KIND.IRON, 0x1d2b22);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    w.beam([x + Math.cos(a) * 0.12, y + height + 0.07, z + Math.sin(a) * 0.12], [x + Math.cos(a) * 0.215, y + height + 0.43, z + Math.sin(a) * 0.215], 0.022);
  }
  w.cylinder(x, y + height + 0.43, z, 0.29, 0.07, 0.17, 4, { smooth: false, phase: Math.PI / 4 });
  w.cylinder(x, y + height + 0.6, z, 0.045, 0.012, 0.18, 6);
}

function bench(w) {
  // local: seat faces +X, length along Z
  paint(w, KIND.IRON, 0x1c2a22);
  for (const z of [-0.82, 0.82]) {
    w.beam([-0.22, 0, z], [-0.26, 0.92, z], 0.07, 0.05);
    w.beam([0.27, 0, z], [0.23, 0.62, z], 0.06, 0.05);
    w.beam([-0.24, 0.42, z], [0.27, 0.42, z], 0.06, 0.05);
    w.beam([-0.22, 0.64, z], [0.25, 0.62, z], 0.075, 0.06);
  }
  paint(w, KIND.TIMBER, 0x8a5a34);
  for (const x of [-0.14, 0.03, 0.2]) w.cube(x, 0.455, 0, 0.14, 0.035, 1.82);
  for (const [x, y] of [[-0.245, 0.66], [-0.262, 0.8]]) w.cube(x, y, 0, 0.032, 0.115, 1.82);
}

function trolley(w) {
  paint(w, KIND.TIMBER, 0x6a4a30);
  w.cube(0, 0.52, 0, 0.85, 0.07, 1.9);
  for (const z of [-0.95, 0.95]) {
    for (const x of [-0.36, 0.36]) w.beam([x, 0.52, z], [x, 1.02, z], 0.05);
    w.beam([-0.4, 1.0, z], [0.4, 1.0, z], 0.05);
  }
  paint(w, KIND.IRON, 0x17181a);
  for (const x of [-0.45, 0.45]) {
    for (const z of [-0.65, 0.65]) {
      w.at(x, 0.22, z);
      const pts = [];
      for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; pts.push([0, Math.sin(a) * 0.22, Math.cos(a) * 0.22]); }
      w.poly(pts, [x > 0 ? 1 : -1, 0, 0]);
      w.pop();
    }
  }
  w.beam([0, 0.52, 0.95], [0, 0.85, 1.65], 0.045);
  const trunk = (x, y, z, sx, sy, sz, hex) => {
    paint(w, KIND.PAINT, hex);
    w.cube(x, y + sy / 2, z, sx, sy, sz);
    paint(w, KIND.TIMBER, 0x2a1c12);
    for (const dz of [-sz * 0.3, sz * 0.3]) w.cube(x, y + sy / 2, z + dz, sx + 0.012, sy + 0.012, 0.045);
    paint(w, KIND.IRON, 0x9a7a3a);
    for (const dz of [-sz * 0.48, sz * 0.48]) w.cube(x, y + sy, z + dz, sx + 0.016, 0.03, 0.05);
  };
  trunk(0, 0.56, -0.45, 0.62, 0.4, 0.82, 0x4d2a1a);
  trunk(0.02, 0.56, 0.45, 0.58, 0.34, 0.72, 0x25382c);
  trunk(-0.03, 0.96, -0.42, 0.48, 0.22, 0.6, 0x7a5a34);
}

function churn(w, x, y, z) {
  paint(w, KIND.IRON, 0x8e908c);
  w.cylinder(x, y, z, 0.2, 0.2, 0.48, 10, { cap: false });
  w.cylinder(x, y + 0.48, z, 0.2, 0.11, 0.16, 10, { cap: false });
  w.cylinder(x, y + 0.64, z, 0.11, 0.13, 0.09, 10);
  w.cylinder(x, y + 0.16, z, 0.212, 0.212, 0.035, 10, { cap: false });
}

/** A saw-tooth valance of pointed boards hanging below an eaves line from a to b. */
function valance(w, a, b, normal, depth = 0.46) {
  const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
  const count = Math.max(1, Math.round(len / 0.2));
  paint(w, KIND.WHITE, 0xe9e3cf);
  const at = (t, dy, push = 0) => [a[0] + (b[0] - a[0]) * t + normal[0] * push, a[1] + (b[1] - a[1]) * t - dy, a[2] + (b[2] - a[2]) * t + normal[2] * push];
  for (let i = 0; i < count; i++) {
    const t0 = (i + 0.04) / count, t1 = (i + 0.96) / count, tm = (i + 0.5) / count;
    for (const [push, n] of [[0.012, normal], [-0.012, [-normal[0], 0, -normal[2]]]]) {
      w.poly([at(t0, 0, push), at(t1, 0, push), at(t1, depth * 0.7, push), at(tm, depth, push), at(t0, depth * 0.7, push)], n,
        [[t0 * len, 0], [t1 * len, 0], [t1 * len, -depth * 0.7], [tm * len, -depth], [t0 * len, -depth * 0.7]]);
    }
  }
  paint(w, KIND.PAINT, IRON_GREEN);
  w.beam([a[0], a[1] + 0.07, a[2]], [b[0], b[1] + 0.07, b[2]], 0.07, 0.2);
}

/**
 * The station house, written in its own frame: +X away from the line, +Z along it, y = 0 at platform level.
 * Returns the positions (local) of the lanterns under the canopy.
 */
function* writeStationHouse(w) {
  const brick = 0x9c543b, stone = 0xcdbf9d;
  const halfD = 3.75;
  const DOWN = -2.1;
  // main range
  paint(w, KIND.BRICK, brick);
  walls(w, 0, -3.5, halfD * 2, 17, 0, 4.25);
  paint(w, KIND.ASHLAR, 0x8f8574);
  w.box(-halfD - 0.08, DOWN, -12.08, halfD + 0.08, 0.34, 5.0, { bottom: true });
  quoins(w, 0, -3.5, halfD * 2, 17, 0.36, 4.2, stone);
  gableRoof(w, { cx: 0, cz: -3.5, sx: halfD * 2, sz: 17, eaves: 4.25, pitch: 39 * DEG, axis: 'z', over: 0.35, verge: 0.3, colour: 0x4d545f, mode: 0, gable: { kind: KIND.BRICK, colour: brick }, finial: true, barge: CREAM });
  // the station master's cross wing, two storeys, gable to the line
  paint(w, KIND.BRICK, brick);
  w.box(-4.1, 0, 5.0, halfD, 6.0, 12.0, { top: true, bottom: true });
  paint(w, KIND.ASHLAR, 0x8f8574);
  w.box(-4.18, DOWN, 4.92, halfD + 0.08, 0.34, 12.08, { bottom: true });
  quoins(w, -0.175, 8.5, 7.85, 7, 0.36, 5.95, stone);
  paint(w, KIND.COPING, stone);
  w.box(-4.17, 3.3, 4.93, halfD + 0.07, 3.47, 12.07);
  const wingRidge = gableRoof(w, { cx: -0.175, cz: 8.5, sx: 7.85, sz: 7, eaves: 6.0, pitch: 43 * DEG, axis: 'x', over: 0.35, verge: 0.42, colour: 0x4d545f, mode: 0, gable: { kind: KIND.BRICK, colour: brick }, finial: true, barge: CREAM });

  yield;
  // platform front of the main range
  const front = wallFrame(-halfD, 0, -3.5, -Math.PI / 2);     // u runs toward +Z
  let id = 1;
  for (const z of [-10.2, -7.6, -2.2, 3.0]) window_(w, front, z + 3.5, 0.95, 1.15, 1.9, { id: id++, stone });
  for (const [z, width] of [[-5.0, 1.15], [0.4, 1.7]]) door(w, front, z + 3.5, 0.02, width, 2.45, { id: (id += 2), colour: 0x5a1f22, mode: 0, stone });
  // cross wing front
  const wing = wallFrame(-4.1, 0, 8.5, -Math.PI / 2);
  window_(w, wing, -1.55, 0.95, 1.2, 1.9, { id: 12, stone });
  window_(w, wing, 1.55, 0.95, 1.2, 1.9, { id: 13, stone });
  window_(w, wing, -1.55, 3.95, 1.05, 1.5, { id: 14, stone });
  window_(w, wing, 1.55, 3.95, 1.05, 1.5, { id: 15, stone });
  clockFace(w, wing, 0, 7.0, 0.46);
  yield;
  // back of the house, facing the town
  const back = wallFrame(halfD, 0, 0, Math.PI / 2);           // u runs toward -Z
  for (const z of [-10, -6.8, -0.6, 2.6, 7, 10]) window_(w, back, -z, 1.0, 1.05, 1.7, { id: id++, stone });
  for (const z of [7, 10]) window_(w, back, -z, 3.95, 1.0, 1.45, { id: id++, stone });
  door(w, back, 3.7, 0.02, 1.4, 2.4, { id: 30, colour: 0x233a2e, mode: 0, stone, hood: true });
  paint(w, KIND.COPING, 0xa79d88);
  for (let k = 0; k < 7; k++) w.box(halfD + 0.1 + k * 0.29, DOWN, -4.7, halfD + 0.39 + k * 0.29, -0.03 - k * 0.22, -2.7, { bottom: true });
  // ends
  const south = wallFrame(0, 0, -12, Math.PI);
  window_(w, south, -1.7, 1.0, 1.05, 1.75, { id: 40, stone });
  window_(w, south, 1.7, 1.0, 1.05, 1.75, { id: 41, stone });
  window_(w, south, 0, 4.6, 0.8, 1.0, { id: 42, stone, style: 'small' });
  const north = wallFrame(-0.175, 0, 12, 0);
  window_(w, north, -1.8, 1.0, 1.05, 1.75, { id: 43, stone });
  window_(w, north, 1.8, 3.95, 1.0, 1.45, { id: 44, stone });
  // chimneys
  for (const z of [-9.4, -1.4]) chimney(w, 0, 4.25 + halfD * Math.tan(39 * DEG) - 0.35, z, { along: 'x', width: 1.35, depth: 0.6, height: 1.55, pots: 4, brick: 0x8d4a34 });
  chimney(w, 1.9, wingRidge - 0.3, 8.5, { along: 'z', width: 1.25, depth: 0.6, height: 1.5, pots: 3, brick: 0x8d4a34 });

  yield;
  // ---- the platform canopy ----
  const edgeX = -8.15, high = 3.78, low = 3.22, z0 = -12.7, z1 = 4.75;
  leanTo(w, [-halfD, high, z0], [-halfD, high, z1], [edgeX, low, z1], [edgeX, low, z0], { kind: KIND.LEAD, colour: 0x555c64, mode: 0 });
  valance(w, [edgeX, low - 0.02, z0], [edgeX, low - 0.02, z1], [-1, 0, 0]);
  for (const [z, s] of [[z0, -1], [z1, 1]]) valance(w, [edgeX, low - 0.02, z], [-halfD - 0.05, high - 0.02, z], [0, 0, s]);
  const lanterns = [];
  const colX = -7.55;
  const roofAt = (x) => low + ((x - edgeX) / (-halfD - edgeX)) * (high - low);
  const columns = [-11.6, -7.55, -3.5, 0.55, 4.2];
  for (const z of columns) {
    const top = roofAt(colX) - 0.2;
    paint(w, KIND.IRON, IRON_GREEN);
    w.cylinder(colX, 0, z, 0.15, 0.12, 0.5, 8);
    w.cylinder(colX, 0.5, z, 0.075, 0.058, top - 0.7, 10, { cap: false });
    w.cylinder(colX, top - 0.32, z, 0.1, 0.13, 0.14, 8);
    w.cylinder(colX, 1.15, z, 0.092, 0.092, 0.07, 8);
    paint(w, KIND.PAINT, CREAM);
    w.cylinder(colX, top - 0.18, z, 0.085, 0.085, 0.06, 8);
    // timber cross beam back to the wall and the pierced spandrel brackets
    paint(w, KIND.PAINT, IRON_GREEN);
    w.beam([edgeX + 0.15, roofAt(edgeX + 0.15) - 0.1, z], [-halfD, high - 0.1, z], 0.11, 0.16);
    const arc = (dx, dz, reach) => {
      let prev = null;
      for (let k = 0; k <= 6; k++) {
        const a = (k / 6) * (Math.PI / 2);
        const r = reach * (1 - Math.cos(a));
        const p = [colX + dx * r, top - 0.95 + Math.sin(a) * 0.8 + (dx * r * (high - low)) / (-halfD - edgeX), z + dz * r];
        if (prev) w.beam(prev, p, 0.045, 0.06);
        prev = p;
      }
      w.beam([colX + dx * 0.05, top - 0.5, z + dz * 0.05], [colX + dx * reach * 0.5, top - 0.18, z + dz * reach * 0.5], 0.03);
      w.beam([colX + dx * reach * 0.28, top - 0.52, z + dz * reach * 0.28], [colX + dx * reach * 0.28, top - 0.14, z + dz * reach * 0.28], 0.025);
    };
    arc(1, 0, 1.05); arc(0, 1, 0.9); arc(0, -1, 0.9);
  }
  paint(w, KIND.PAINT, IRON_GREEN);
  w.beam([colX, roofAt(colX) - 0.2, z0 + 0.1], [colX, roofAt(colX) - 0.2, z1 - 0.1], 0.13, 0.18);
  for (const z of [-9.6, -1.45]) {
    paint(w, KIND.IRON, 0x1d1d1d);
    w.beam([-5.9, roofAt(-5.9) - 0.1, z], [-5.9, 2.92, z], 0.02);
    paint(w, KIND.LAMP, 0xd8c9a0);
    w.frustum(-5.9, 2.58, z, 0.22, 0.22, 0.34, 0.34, 0.3);
    paint(w, KIND.IRON, 0x1d2b22);
    w.frustum(-5.9, 2.88, z, 0.46, 0.46, 0.1, 0.1, 0.13);
    lanterns.push([-5.9, 2.7, z]);
  }
  // double-faced platform clock hanging at the end of the canopy
  paint(w, KIND.IRON, 0x1d1d1d);
  w.beam([-6.4, roofAt(-6.4) - 0.1, 2.35], [-6.4, 2.95, 2.35], 0.035);
  w.cube(-6.4, 2.68, 2.35, 0.16, 0.6, 0.6);
  clockFace(w, wallFrame(-6.48, 0, 2.35, -Math.PI / 2), 0, 2.68, 0.25);
  clockFace(w, wallFrame(-6.32, 0, 2.35, Math.PI / 2), 0, 2.68, 0.25);
  // benches and fire buckets against the wall
  for (const z of [-8.9, -1.0]) { w.at(-halfD - 0.42, 0, z, Math.PI); bench(w); w.pop(); }
  paint(w, KIND.TIMBER, 0x33271c);
  relief(w, front, 5.2 + 0.2, 1.35, 5.2 + 1.5, 1.45, 0, 0.12);
  paint(w, KIND.PAINT, 0xa32a1e);
  for (let i = 0; i < 3; i++) {
    const p = front(5.65 + i * 0.4, 0, 0.18);
    w.cylinder(p[0], 1.0, p[2], 0.11, 0.15, 0.3, 9);
  }
  // enamel advertisement panels
  for (const [u, hex] of [[-3.95 + 0, 0x1e3a6a], [-1.15 + 3.5 - 0.1, 0x8a2a20]]) {
    paint(w, KIND.PAINT, 0xe5dcc0);
    relief(w, front, u - 0.36, 1.2, u + 0.36, 2.35, 0, 0.03);
    paint(w, KIND.PAINT, hex);
    panel(w, front, u - 0.31, 1.25, u + 0.31, 2.3, 0.06);
    paint(w, KIND.PAINT, 0xe8d9a8);
    panel(w, front, u - 0.22, 1.9, u + 0.22, 2.08, 0.085);
    panel(w, front, u - 0.24, 1.45, u + 0.24, 1.53, 0.085);
  }
  return lanterns;
}

function writeWaterTower(w) {
  // local: y = 0 on the ground, the track lies toward -X
  paint(w, KIND.BRICK, 0x8e4c36);
  w.frustum(0, -1.0, 0, 4.3, 4.3, 3.9, 3.9, 5.2);
  paint(w, KIND.COPING, 0xbcae8e);
  w.cube(0, 4.32, 0, 4.3, 0.24, 4.3);
  w.cube(0, 0.1, 0, 4.42, 0.3, 4.42);
  const F = wallFrame(-2.0, 0, 0, -Math.PI / 2);
  door(w, F, 0, 0.0, 1.0, 2.0, { id: 70, colour: 0x2c4a38, mode: 0, fanlight: false });
  for (const [yaw, ox, oz] of [[0, 0, 2.02], [Math.PI, 0, -2.02], [Math.PI / 2, 2.02, 0]]) window_(w, wallFrame(ox, 0, oz, yaw), 0, 1.9, 0.8, 1.15, { id: 71, style: 'small' });
  // the riveted tank
  paint(w, KIND.IRON, 0x39443e);
  w.cube(0, 5.62, 0, 4.7, 2.35, 4.7);
  paint(w, KIND.IRON, 0x2a322e);
  for (const y of [4.5, 5.62, 6.75]) w.cube(0, y, 0, 4.86, 0.11, 4.86);
  for (let k = -2; k <= 2; k++) {
    const t = k * 1.17;
    for (const s of [-2.38, 2.38]) { w.cube(t, 5.62, s, 0.09, 2.35, 0.09); w.cube(s, 5.62, t, 0.09, 2.35, 0.09); }
  }
  paint(w, KIND.RUST, 0x6a432c);
  w.cube(0, 6.83, 0, 4.6, 0.06, 4.6);
  paint(w, KIND.IRON, 0x2a322e);
  for (const y of [6.9, 7.25]) {
    for (const s of [-2.3, 2.3]) { w.beam([-2.3, y + 0.2, s], [2.3, y + 0.2, s], 0.035); w.beam([s, y + 0.2, -2.3], [s, y + 0.2, 2.3], 0.035); }
  }
}

/** The water crane beside the line: column, swinging arm and leather hose. The track lies toward -X. */
function writeWaterCrane(w) {
  paint(w, KIND.IRON, 0x23282a);
  w.cylinder(0, -0.8, 0, 0.3, 0.2, 1.4, 10);
  w.cylinder(0, 0.6, 0, 0.17, 0.14, 3.45, 10);
  w.cylinder(0, 4.05, 0, 0.21, 0.21, 0.18, 10);
  w.beam([0, 4.14, 0], [0.05, 4.14, 1.7], 0.18);
  w.beam([0, 4.9, 0], [0.03, 4.2, 1.35], 0.04);
  w.cylinder(0, 4.2, 0, 0.06, 0.03, 0.75, 8);
  paint(w, KIND.RUST, 0x4a3222);
  w.beam([0.05, 4.1, 1.62], [0.0, 2.75, 1.72], 0.2);
  w.cylinder(0.0, 2.55, 1.72, 0.13, 0.11, 0.22, 9);
  paint(w, KIND.PAINT, 0xb8301f);
  w.cube(-0.18, 1.35, 0, 0.06, 0.42, 0.42);
}

function writeSignalBox(w) {
  // local: length along Z, the railway toward +X, y = 0 on the ground
  paint(w, KIND.BRICK, 0x8f4d37);
  walls(w, 0, 0, 3.8, 6.8, -1.0, 2.75);
  paint(w, KIND.COPING, 0xbcae8e);
  w.cube(0, 2.82, 0, 4.0, 0.16, 7.0);
  const F = wallFrame(1.9, 0, 0, Math.PI / 2);
  for (const u of [-2.0, 0, 2.0]) window_(w, F, u, 0.75, 0.85, 1.05, { id: 80 + u, style: 'small' });
  door(w, wallFrame(0, 0, 3.4, 0), -0.7, 0.0, 0.9, 1.95, { id: 85, colour: IRON_GREEN, mode: 0, fanlight: false });
  // operating floor: a timber dado and a band of glass the whole way round
  paint(w, KIND.PAINT, CREAM);
  walls(w, 0, 0, 3.9, 6.9, 2.9, 3.78);
  const upper = [
    [wallFrame(1.95, 0, 0, Math.PI / 2), 6.9, 8], [wallFrame(-1.95, 0, 0, -Math.PI / 2), 6.9, 8],
    [wallFrame(0, 0, 3.45, 0), 3.9, 4], [wallFrame(0, 0, -3.45, Math.PI), 3.9, 4],
  ];
  let id = 90;
  for (const [W, width, panes] of upper) {
    paint(w, KIND.PAINT, IRON_GREEN);
    for (let u = -width / 2 + 0.2; u < width / 2; u += 0.42) relief(w, W, u, 2.95, u + 0.05, 3.72, 0, 0.025);
    relief(w, W, -width / 2 - 0.04, 3.74, width / 2 + 0.04, 3.88, 0, 0.1);
    const pw = width / panes;
    for (let i = 0; i < panes; i++) {
      const u = -width / 2 + (i + 0.5) * pw;
      paint(w, KIND.GLASS, 0x2c363e, { id: id });
      panel(w, W, u - pw / 2, 3.88, u + pw / 2, 5.2, -0.02);
      paint(w, KIND.PAINT, 0xe9e2cc);
      relief(w, W, u - pw / 2, 3.88, u - pw / 2 + 0.055, 5.2, -0.03, 0.04);
      relief(w, W, u - 0.016, 3.88, u + 0.016, 5.2, -0.03, 0.012);
      relief(w, W, u - pw / 2, 4.72, u + pw / 2, 4.765, -0.03, 0.02);
    }
    paint(w, KIND.PAINT, CREAM);
    relief(w, W, -width / 2 - 0.05, 5.2, width / 2 + 0.05, 5.42, -0.1, 0.06);
    // the signalman's lever frame, glimpsed through the glass
  }
  id++;
  paint(w, KIND.PAINT, 0x3a332a);
  w.cube(0, 3.45, 0, 3.6, 0.1, 6.6);
  hipRoof(w, { cx: 0, cz: 0, sx: 4.0, sz: 7.0, eaves: 5.42, pitch: 31 * DEG, over: 0.55 });
  paint(w, KIND.PAINT, CREAM);
  for (const z of [-1.5, 1.5]) w.beam([0, 6.4, z], [0, 7.45, z], 0.07);
  // walkway with a handrail, and the outside stair
  paint(w, KIND.TIMBER, 0x6a5a46);
  w.box(1.95, 3.02, -3.9, 2.6, 3.14, 3.9);
  paint(w, KIND.PAINT, 0xe9e2cc);
  for (let z = -3.8; z <= 3.81; z += 0.95) w.beam([2.55, 3.1, z], [2.55, 4.02, z], 0.045);
  w.beam([2.55, 4.0, -3.85], [2.55, 4.0, 3.85], 0.05);
  for (let k = 0; k < 14; k++) {
    paint(w, KIND.TIMBER, 0x5c4c39);
    w.cube(-0.2, 3.0 - k * 0.215, -3.95 - k * 0.25, 1.0, 0.06, 0.3);
  }
  paint(w, KIND.PAINT, 0xe9e2cc);
  for (const x of [-0.72, 0.32]) {
    w.beam([x, 4.0, -3.9], [x, 1.1, -7.3], 0.05);
    w.beam([x, 3.05, -3.9], [x, 0.05, -7.4], 0.09, 0.16);
    for (let k = 0; k < 4; k++) w.beam([x, 3.0 - k * 0.75, -3.95 - k * 0.88], [x, 3.95 - k * 0.75, -3.95 - k * 0.88], 0.04);
  }
}

/** An upper-quadrant semaphore. The arm is raised when `clear`. Faces -Z (toward oncoming trains). */
export function writeSignal(w, x, y, z, { clear = true, height = 7.2, side = 1 } = {}) {
  paint(w, KIND.IRON, 0x1b1b1b);
  w.frustum(x, y - 0.6, z, 0.42, 0.42, 0.3, 0.3, 1.9);
  paint(w, KIND.WHITE, 0xe4ddc8);
  w.frustum(x, y + 1.3, z, 0.28, 0.28, 0.16, 0.16, height - 1.3);
  paint(w, KIND.IRON, 0x202020);
  w.cylinder(x, y + height, z, 0.13, 0.02, 0.42, 8);
  w.cylinder(x, y + height + 0.42, z, 0.07, 0.07, 0.14, 8);
  // arm, pivoting near the top, reaching away from the track
  const pivot = [x, y + height - 0.55, z - 0.13];
  const a = clear ? 43 * DEG : 0;
  const dir = [side * Math.cos(a), Math.sin(a)];
  const upv = [-side * Math.sin(a), Math.cos(a)];
  const at = (r, h, dz = 0) => [pivot[0] + dir[0] * r + upv[0] * h, pivot[1] + dir[1] * r + upv[1] * h, pivot[2] + dz];
  const strip = (r0, r1, hex, dz) => {
    paint(w, KIND.PAINT, hex);
    for (const [push, n] of [[-0.02 - dz, -1], [0.02 + dz, 1]]) {
      w.poly([at(r0, -0.15, push), at(r1, -0.15, push), at(r1, 0.15, push), at(r0, 0.15, push)], [0, 0, n]);
    }
  };
  strip(0.18, 1.72, 0xb4271c, 0);
  strip(1.28, 1.5, 0xe8e2cd, 0.004);
  paint(w, KIND.IRON, 0x1c1c1c);
  w.beam(at(-0.34, -0.06), at(0.2, 0), 0.09, 0.16);
  paint(w, KIND.SIGNAL, clear ? 0x23c46a : 0xe02818);
  w.cube(x - side * 0.02, y + height - 0.55, z - 0.19, 0.17, 0.19, 0.03);
  paint(w, KIND.WHITE, 0xd9d2bd);
  w.cube(x - side * 0.25, y + height - 0.55, z, 0.24, 0.3, 0.24);
  // ladder, finial lamp stage and operating wire pulley
  paint(w, KIND.IRON, 0x262626);
  for (const o of [-0.16, 0.16]) w.beam([x + o, y, z + 0.95], [x + o, y + height - 0.9, z + 0.16], 0.03);
  for (let h = 0.3; h < height - 1.0; h += 0.3) {
    const t = h / (height - 0.9);
    w.beam([x - 0.16, y + h, z + 0.95 - t * 0.79], [x + 0.16, y + h, z + 0.95 - t * 0.79], 0.022);
  }
  w.cube(x, y + height - 1.05, z + 0.2, 0.62, 0.04, 0.46);
}

/** A white five-bar crossing gate spanning z0..z1 at lateral position x. */
function writeGate(w, x, y, z0, z1) {
  paint(w, KIND.WHITE, 0xe8e2ce);
  for (const z of [z0 - 0.16, z1 + 0.16]) {
    w.cube(x, y + 0.6, z, 0.2, 1.75, 0.2);
    w.frustum(x, y + 1.47, z, 0.24, 0.24, 0.02, 0.02, 0.17);
  }
  const mid = (z0 + z1) / 2;
  for (const [a, b] of [[z0, mid - 0.04], [mid + 0.04, z1]]) {
    for (const h of [0.22, 0.45, 0.68, 0.92, 1.18]) w.cube(x, y + h, (a + b) / 2, 0.06, 0.09, b - a);
    for (const z of [a + 0.05, (a + b) / 2, b - 0.05]) w.cube(x, y + 0.7, z, 0.09, 1.06, 0.09);
    w.beam([x, y + 0.24, a + 0.1], [x, y + 1.14, b - 0.1], 0.04, 0.07);
  }
  // red target and lamp
  paint(w, KIND.PAINT, 0xb4271c);
  for (const n of [-0.075, 0.075]) {
    const pts = [];
    for (let i = 0; i < 18; i++) { const a = (i / 18) * Math.PI * 2; pts.push([x + n, y + 0.74 + Math.sin(a) * 0.36, mid + Math.cos(a) * 0.36]); }
    w.poly(pts, [Math.sign(n), 0, 0]);
  }
  paint(w, KIND.IRON, 0x1b1b1b);
  w.cube(x, y + 1.36, mid, 0.18, 0.2, 0.18);
  paint(w, KIND.SIGNAL, 0xe02818);
  for (const n of [-0.1, 0.1]) w.cube(x + n, y + 1.37, mid, 0.02, 0.11, 0.11);
}

/**
 * Builds the whole station. Yields between parts. Calls back with finished geometry.
 * pools: array that receives [x, y, z, radius] (mesh coords) of lamp light.
 */
export function* buildStation({ helpers, materials, signs }, plan, zRef, emit, pools, signSlot) {
  const { track, terrain } = helpers;
  const st = plan.station;
  const S = st.side;
  const zc = st.zc;
  const baseY = track.Y(zc);
  const X = (z) => track.X(z);
  /** mesh coords from (d, height above rail, true z) */
  const P = (d, y, z) => [X(z) + d, track.Y(z) + y, z - zRef];
  const groundRel = (d, z) => terrain.height(X(z) + d, z) - track.Y(z);
  const horizon = helpers.horizonTan(X(zc), baseY + 4, zc);

  let w = builtWriter();
  setHorizon(w, horizon);
  const bz = st.building.z;
  const half = st.platformLen / 2;
  const z0 = zc - half, z1 = zc + half;
  const inner = st.platformInner, outer = st.platformOuter;
  const Y = PLATFORM_Y;

  const strip = (za, zb, d0, d1, y0, y1, normal, uvScale = 1) => {
    const n = Math.max(1, Math.ceil((zb - za) / 4));
    for (let i = 0; i < n; i++) {
      const a = za + ((zb - za) * i) / n, b = za + ((zb - za) * (i + 1)) / n;
      const q = [P(S * d0, y0, a), P(S * d0, y0, b), P(S * d1, y1, b), P(S * d1, y1, a)];
      const uvs = Math.abs(normal[1]) > 0.7
        ? [[a * uvScale, d0], [b * uvScale, d0], [b * uvScale, d1], [a * uvScale, d1]]
        : [[a, y0], [b, y0], [b, y1], [a, y1]];
      w.quad(q[0], q[1], q[2], q[3], normal, uvs);
    }
  };
  // coping stones along the edge, each a separate slab, with the painted white line
  for (let z = z0; z < z1 - 0.05; z += 1.22) {
    const zb = Math.min(z1, z + 1.2);
    paint(w, KIND.COPING, 0xaca492);
    const q = (d, y, zz) => P(S * d, y, zz);
    w.hexa(
      [q(inner - 0.09, Y - 0.15, z), q(inner + 0.52, Y - 0.15, z), q(inner + 0.52, Y - 0.15, zb), q(inner - 0.09, Y - 0.15, zb)],
      [q(inner - 0.09, Y, z), q(inner + 0.52, Y, z), q(inner + 0.52, Y, zb), q(inner - 0.09, Y, zb)],
    );
  }
  paint(w, KIND.WHITE, 0xe9e4d4);
  strip(z0, z1, inner - 0.05, inner + 0.08, Y + 0.018, Y + 0.018, [0, 1, 0]);
  paint(w, KIND.BRICK, 0x5e3a2c);
  strip(z0, z1, inner + 0.07, inner + 0.07, -0.95, Y - 0.14, [-S, 0, 0]);
  paint(w, KIND.PAVING, 0x8f8676);
  strip(z0, z1, inner + 0.5, outer, Y - 0.004, Y - 0.004, [0, 1, 0]);
  paint(w, KIND.BRICK, 0x8a4c36);
  const buildingFront = Math.abs(st.building.d) - 3.75;
  strip(z0, bz - 13, outer, outer, -1.2, Y, [S, 0, 0]);
  strip(bz + 13, z1, outer, outer, -1.2, Y, [S, 0, 0]);
  // the paving runs back to the doors of the station house
  paint(w, KIND.PAVING, 0x8f8676);
  strip(bz - 13, bz + 13, outer - 0.01, buildingFront + 0.35, Y - 0.006, Y - 0.006, [0, 1, 0]);
  paint(w, KIND.BRICK, 0x8a4c36);
  for (const [zz, nz] of [[bz - 13, -1], [bz + 13, 1]]) w.quad(P(S * outer, -1.2, zz), P(S * (buildingFront + 0.35), -1.2, zz), P(S * (buildingFront + 0.35), Y, zz), P(S * outer, Y, zz), [0, 0, nz]);
  // ramps at either end
  for (const [end, dir] of [[z0, -1], [z1, 1]]) {
    const far = end + dir * 7.5;
    const low = Math.max(-0.62, Math.min(-0.45, groundRel(S * 5, far)));
    paint(w, KIND.PAVING, 0x7f776a);
    w.quad(P(S * inner, Y - 0.005, end), P(S * outer, Y - 0.005, end), P(S * outer, low, far), P(S * inner, low, far), [0, 0.985, dir * 0.17]);
    paint(w, KIND.BRICK, 0x77432f);
    for (const [d, n] of [[inner, -S], [outer, S]]) w.poly([P(S * d, -1.2, end), P(S * d, Y - 0.01, end), P(S * d, low, far), P(S * d, -1.2, far)], [n, 0, 0]);
  }
  yield;
  emit(w.geometry(), materials.built, zRef, { cast: true, name: 'station-platform' });
  w = builtWriter();
  setHorizon(w, horizon);
  yield;

  // ---- fence behind the platform ----
  paint(w, KIND.WHITE, 0xd8d1bc);
  for (const [a, b] of [[z0, bz - 13.2], [bz + 13.2, z1]]) {
    for (let z = a + 0.1; z < b; z += 0.19) {
      const p = P(S * (outer - 0.12), Y, z);
      w.box(p[0] - 0.012, p[1], p[2] - 0.045, p[0] + 0.012, p[1] + 0.98, p[2] + 0.045, { bottom: true, side0: true, side2: true });
      w.poly([[p[0], p[1] + 0.98, p[2] - 0.045], [p[0], p[1] + 0.98, p[2] + 0.045], [p[0], p[1] + 1.08, p[2]]], [-S, 0, 0]);
    }
    for (let z = a; z < b - 0.5; z += 2.4) {
      const e = Math.min(b, z + 2.4);
      for (const h of [0.3, 0.78]) w.beam(P(S * (outer - 0.085), Y + h, z), P(S * (outer - 0.085), Y + h, e), 0.03, 0.07);
      w.beam(P(S * (outer - 0.07), Y, z), P(S * (outer - 0.07), Y + 1.12, z), 0.1);
    }
  }
  yield;

  yield;
  // ---- furniture ----
  const onPlatform = (d, z, yaw, fn) => {
    const p = P(S * d, Y, z);
    w.at(p[0], p[1], p[2], yaw);
    fn(w);
    w.pop();
  };
  for (const z of [zc - 37, zc - 27.5, zc + 15, zc + 31]) onPlatform(6.9, z, S > 0 ? Math.PI : 0, bench);
  onPlatform(5.5, bz + 15.5, 0.08, trolley);
  for (let i = 0; i < 5; i++) {
    const p = P(S * (6.55 + (i % 2) * 0.46), Y, zc + 36 + i * 0.36);
    churn(w, p[0], p[1], p[2]);
  }
  // flower tubs along the fence
  for (const z of [zc - 41, zc - 32, zc + 20, zc + 26, zc + 41]) {
    const p = P(S * 7.05, Y, z);
    paint(w, KIND.TIMBER, 0x55391f);
    w.cylinder(p[0], p[1], p[2], 0.28, 0.35, 0.42, 9);
    paint(w, KIND.PLASTER, 0x2f4a1e);
    w.cylinder(p[0], p[1] + 0.4, p[2], 0.33, 0.16, 0.24, 7, { smooth: false });
    for (let k = 0; k < 11; k++) {
      paint(w, KIND.PAINT, k % 3 === 0 ? 0xc0301f : k % 3 === 1 ? 0xd9a62a : 0xd8d4c4);
      const a = k * 2.4, r = 0.07 + (k % 4) * 0.065;
      w.cube(p[0] + Math.cos(a) * r, p[1] + 0.66 - r * 0.38, p[2] + Math.sin(a) * r, 0.065, 0.05, 0.065);
    }
  }
  // gas lamps along the platform, clear of the canopy
  for (const lamp of plan.lamps) {
    if (lamp.kind !== 'platform' || (lamp.z > bz - 14.5 && lamp.z < bz + 13.5)) continue;
    const p = P(lamp.d, Y, lamp.z);
    writeLamp(w, p[0], p[1], p[2], 2.85);
    const g = P(lamp.d - S * 0.9, Y + 0.025, lamp.z);
    pools.push({ x: g[0], y: g[1], z: g[2], r: 3.1, flat: true });
  }
  yield;

  // ---- running-in boards ----
  const signQuads = new Writer({});
  const board = (centre, yaw, width, height) => {
    const F = wallFrame(centre[0], centre[1], centre[2], yaw);
    signQuads.quad(F(-width / 2, -height / 2, 0.082), F(width / 2, -height / 2, 0.082), F(width / 2, height / 2, 0.082), F(-width / 2, height / 2, 0.082), F.normal, [[0, 0], [1, 0], [1, 1], [0, 1]]);
    paint(w, KIND.PAINT, 0x1f3528);
    relief(w, F, -width / 2 - 0.07, -height / 2 - 0.07, width / 2 + 0.07, height / 2 + 0.07, -0.05, 0.045);
  };
  const facing = S > 0 ? -Math.PI / 2 : Math.PI / 2;
  for (const z of [zc - 33, zc + 24]) {
    const c = P(S * 6.75, Y + 1.78, z);
    board(c, facing, 3.7, 0.69);
    paint(w, KIND.PAINT, 0xded5bb);
    for (const o of [-1.55, 1.55]) {
      w.beam(P(S * 6.82, Y, z + o), P(S * 6.82, Y + 2.22, z + o), 0.11);
      w.cylinder(P(S * 6.82, Y + 2.22, z + o)[0], P(S * 6.82, Y + 2.22, z + o)[1], z + o - zRef, 0.075, 0.01, 0.14, 8);
    }
  }
  // a board on the station house under the canopy and one over the cross wing doors
  board(P(S * (buildingFront - 0.04), Y + 2.95, bz - 7.9), facing, 3.0, 0.55);
  board(P(S * (buildingFront - 0.39), Y + 3.18, bz + 8.5), facing, 3.0, 0.52);
  yield;

  emit(w.geometry(), materials.built, zRef, { cast: true, name: 'station-furniture' });
  yield;
  emit(signQuads.geometry(), materials.signMaterials[signSlot], zRef, { cast: false, name: 'station-signs' });
  yield;
  signs[signSlot].draw(plan.name);
  yield;

  // ---- the station house ----
  w = builtWriter();
  setHorizon(w, horizon);
  const origin = P(st.building.d, Y, bz);
  const yaw = S > 0 ? 0 : Math.PI;
  w.at(origin[0], origin[1], origin[2], yaw);
  const lanterns = yield* writeStationHouse(w);
  w.pop();
  for (const [lx, , lz] of lanterns) {
    const c = Math.cos(yaw);
    pools.push({ x: origin[0] + lx * c, y: origin[1] + 0.03, z: origin[2] + lz * c, r: 3.4, flat: true });
  }
  yield;
  emit(w.geometry(), materials.built, zRef, { cast: true, name: 'station-house' });

  // ---- water tower, water crane, signal box ----
  w = builtWriter();
  const place = (d, z, fn, turn = 0, lift = null) => {
    const x = X(z) + d;
    const y = lift ?? terrain.height(x, z);
    setHorizon(w, helpers.horizonTan(x, y + 4, z));
    w.at(x, y, z - zRef, turn);
    fn(w);
    w.pop();
  };
  const wt = st.waterTower;
  place(wt.d, wt.z, writeWaterTower, wt.d > 0 ? 0 : Math.PI);
  yield;
  // the crane column stands clear of the loading gauge; its arm swings parked along the line
  place(Math.sign(wt.d) * 4.35, wt.z - 5.5, writeWaterCrane, wt.d > 0 ? 0 : Math.PI);
  const sb = st.signalBox;
  place(sb.d, sb.z, writeSignalBox, sb.d > 0 ? Math.PI : 0);
  yield;
  // signals on the driver's side, clear of the platform
  for (const [z, clear] of [[zc - 112, true], [zc + 78, true], [zc + 150, false]]) {
    const d = 3.95;
    const y = track.Y(z) - 0.7;
    setHorizon(w, horizon);
    writeSignal(w, X(z) + d, y, z - zRef, { clear, side: 1 });
  }
  yield;

  // ---- level crossing ----
  const cz = st.crossingZ;
  setHorizon(w, helpers.horizonTan(X(cz), track.Y(cz) + 1, cz));
  const roadHalf = 2.5;
  // timber baulks between and beside the rails, leaving the flangeways open
  for (const [da, db] of [[-0.64, 0.64], [-3.3, -0.87], [0.87, 3.3]]) {
    const planks = Math.round((db - da) / 0.27);
    for (let i = 0; i < planks; i++) {
      const a = da + ((db - da) * i) / planks, b = da + ((db - da) * (i + 1)) / planks - 0.02;
      paint(w, KIND.TIMBER, i % 3 === 0 ? 0x52463a : 0x463a2e);
      const q = (d, y, z) => P(d, y, z);
      w.hexa([q(a, -0.2, cz - roadHalf), q(b, -0.2, cz - roadHalf), q(b, -0.2, cz + roadHalf), q(a, -0.2, cz + roadHalf)],
        [q(a, -0.012, cz - roadHalf), q(b, -0.012, cz - roadHalf), q(b, -0.012, cz + roadHalf), q(a, -0.012, cz + roadHalf)], { bottom: true });
    }
  }
  // road ramps down to the lane on either side
  for (const s of [-1, 1]) {
    const levels = [3.3, 4.3, 5.8, 7.6, 9.6];
    for (let i = 0; i < levels.length - 1; i++) {
      const height = (d, k) => (k === 0 ? -0.025 : k === levels.length - 1 ? groundRel(s * d, cz) + 0.02 : Math.max(groundRel(s * d, cz) + 0.06, -0.03 - (d - 3.3) * 0.13));
      const ya = height(levels[i], i), yb = height(levels[i + 1], i + 1);
      paint(w, KIND.GRAVEL, 0x9a8a6e);
      w.quad(P(s * levels[i], ya, cz - roadHalf), P(s * levels[i], ya, cz + roadHalf), P(s * levels[i + 1], yb, cz + roadHalf), P(s * levels[i + 1], yb, cz - roadHalf), [0, 1, 0]);
      for (const e of [-1, 1]) w.quad(P(s * levels[i], -0.9, cz + e * roadHalf), P(s * levels[i + 1], -0.9, cz + e * roadHalf), P(s * levels[i + 1], yb, cz + e * roadHalf), P(s * levels[i], ya, cz + e * roadHalf), [0, 0, e]);
    }
    const gx = X(cz) + s * 3.85;
    writeGate(w, gx, track.Y(cz) - 0.1, cz - roadHalf + 0.05 - zRef, cz + roadHalf - 0.05 - zRef);
    writeLamp(w, X(cz) + s * 4.6, track.Y(cz) - 0.45, cz - s * (roadHalf + 0.9) - zRef, 2.7);
    pools.push({ x: X(cz) + s * 4.6, y: track.Y(cz) - 0.02, z: cz - s * (roadHalf + 0.9) - zRef, r: 3.0, flat: true });
  }
  // the crossing keeper's hut
  place(S * 6.9, cz + 5.6, (ww) => {
    paint(ww, KIND.BRICK, 0x93513a);
    walls(ww, 0, 0, 2.6, 3.0, -0.8, 2.35);
    window_(ww, wallFrame(-S * 1.3, 0, 0, -S * Math.PI / 2), 0, 0.95, 0.9, 1.0, { id: 66, style: 'small' });
    door(ww, wallFrame(0, 0, -1.5, Math.PI), 0, 0, 0.85, 1.85, { id: 67, colour: IRON_GREEN, mode: 0, fanlight: false });
    const ridge = gableRoof(ww, { cx: 0, cz: 0, sx: 2.6, sz: 3.0, eaves: 2.35, pitch: 40 * DEG, axis: 'z', over: 0.25, verge: 0.22, mode: 0, gable: { kind: KIND.BRICK, colour: 0x93513a }, finial: true, gutter: false });
    chimney(ww, 0.6, ridge - 0.35, 0.7, { width: 0.45, depth: 0.45, height: 0.75, pots: 1 });
  });
  emit(w.geometry(), materials.built, zRef, { cast: true, name: 'station-yard' });
}
