// The permanent way, streamed per 200 m chunk: a ragged ballast shoulder and two flat-bottomed rails with
// fishplates every RAIL_JOINT (one mesh), timber sleepers with baseplates (instanced, pooled), and a
// window of loose crushed stones around any camera that gets down close to the line.
import * as THREE from 'three/webgpu';
import { Writer } from './writer.js';
import { instancedPrefab } from './instances.js';
import { KIND, rgb } from './materials.js';
import { RAIL_CENTRE, CHUNK_LEN, SLEEPER_TOP } from '../world/config.js';
import { RAIL_JOINT } from '../train/consist.js';
import { hashFloat } from '../core/rng.js';

const SLEEPER_SPACING = 0.65;
const SLEEPERS_PER_SLOT = 340;
const BALLAST_STEP = 1.25;
const RAIL_STEP = 2.5;

// ballast cross-section (d, height relative to the rail head), toe to toe
const SECTION = [
  [-3.25, -0.87], [-2.74, -0.742], [-2.24, -0.50], [-1.82, -0.278], [-1.36, -0.222], [-0.45, -0.214],
  [0.45, -0.214], [1.36, -0.222], [1.82, -0.278], [2.24, -0.50], [2.74, -0.742], [3.25, -0.87],
];
const JITTER_D = [0.46, 0.34, 0.2, 0.1, 0.03, 0, 0, 0.03, 0.1, 0.2, 0.34, 0.46];
const JITTER_Y = [0.02, 0.075, 0.07, 0.035, 0.008, 0.006, 0.006, 0.008, 0.035, 0.07, 0.075, 0.02];

export function ballastHeightAt(d) {
  for (let i = 0; i < SECTION.length - 1; i++) {
    const [a, ya] = SECTION[i], [b, yb] = SECTION[i + 1];
    if (d >= a && d <= b) return ya + ((yb - ya) * (d - a)) / (b - a);
  }
  return -0.87;
}

// flat-bottomed rail, half profile (x from the rail centre, y from the running surface)
const PROFILE = [
  [0.0, 0.0], [0.021, -0.0012], [0.0315, -0.0052], [0.0362, -0.0135], [0.0362, -0.040], [0.021, -0.050],
  [0.0095, -0.059], [0.0085, -0.128], [0.022, -0.141], [0.068, -0.1495], [0.070, -0.159],
];

function railSegments(inner) {
  // inner: sign of local x on the gauge face of this rail
  const segs = [];
  for (const sign of [1, -1]) {
    for (let i = 0; i < PROFILE.length - 1; i++) {
      const a = [PROFILE[i][0] * sign, PROFILE[i][1]], b = [PROFILE[i + 1][0] * sign, PROFILE[i + 1][1]];
      // the whole rounded crown is worn bright; the gauge face is polished by the flanges, the outer face weathered
      // 6: the thin web, always in the shade of the head
      let kind = i >= 4 && i <= 6 ? 6 : 2;
      if (i < 3) kind = 1;
      else if (i === 3) kind = sign === inner ? 4 : 5;
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const l = Math.hypot(dx, dy) || 1;
      let nx = -dy / l, ny = dx / l;
      if (nx * sign < 0 || (Math.abs(nx) < 1e-6 && ny < 0)) { nx = -nx; ny = -ny; }
      if (i === 0) ny = Math.abs(ny);
      segs.push({ a, b, kind, na: [nx, ny], nb: [nx, ny], i, sign });
    }
  }
  // round the crown: average normals across the first three segments of each side
  for (const s of segs) {
    if (s.i > 2) continue;
    const prev = segs.find((q) => q.sign === s.sign && q.i === s.i - 1) ?? (s.i === 0 ? { na: [0, 1], nb: [0, 1] } : null);
    const next = segs.find((q) => q.sign === s.sign && q.i === s.i + 1);
    const avg = (u, v) => { const x = u[0] + v[0], y = u[1] + v[1], l = Math.hypot(x, y) || 1; return [x / l, y / l]; };
    const flat = [s.na[0], s.na[1]];
    s.na = s.i === 0 ? [0, 1] : avg(flat, prev.flat ?? prev.nb);
    s.nb = next && s.i < 2 ? avg(flat, next.na) : flat;
    s.flat = flat;
  }
  return segs;
}

export function createTrackway({ ctx, helpers, materials }) {
  const { scene, origin } = ctx;
  const { track } = helpers;
  const chunks = new Map();
  const freeSlots = [];

  // ------------------------------------------------------------------ prefabs
  function sleeperGeometry() {
    const w = new Writer({ aColor: 3, aInfo: 4 });
    const top = SLEEPER_TOP, bottom = SLEEPER_TOP - 0.135;
    w.set('aColor', ...rgb(0x3d3027)).set('aInfo', KIND.SLEEPER, 0, 5, 0);
    const ring = (hx, hz, y) => [[-hx, y, -hz], [hx, y, -hz], [hx, y, hz], [-hx, y, hz]];
    w.hexa(ring(1.28, 0.128, bottom), ring(1.28, 0.128, top - 0.022), { top: true, bottom: true });
    w.hexa(ring(1.28, 0.128, top - 0.022), ring(1.263, 0.106, top), { bottom: true });
    return w.geometry();
  }
  function fittingsGeometry() {
    const w = new Writer({ aColor: 3, aInfo: 4 });
    const top = SLEEPER_TOP;
    for (const rail of [-RAIL_CENTRE, RAIL_CENTRE]) {
      w.set('aColor', ...rgb(0x4a2f20)).set('aInfo', KIND.RUST, 0, 0, 0);
      w.cube(rail, top + 0.0045, 0, 0.34, 0.013, 0.19, { bottom: true });
      for (const side of [-1, 1]) {
        // the sprung clip bearing on the rail foot, and its two coach screws
        w.cube(rail + side * 0.087, top + 0.024, 0, 0.045, 0.028, 0.085, { bottom: true });
        for (const z of [-0.055, 0.055]) {
          w.cylinder(rail + side * 0.132, top + 0.008, z, 0.019, 0.017, 0.02, 6, { smooth: false });
          w.cylinder(rail + side * 0.132, top + 0.028, z, 0.01, 0.008, 0.016, 5, { smooth: false });
        }
      }
    }
    return w.geometry();
  }
  const sleeperPrefab = sleeperGeometry();
  const fittingsPrefab = fittingsGeometry();

  function makeSlot() {
    const timber = instancedPrefab(sleeperPrefab, materials.builtInst, SLEEPERS_PER_SLOT, { name: 'sleepers' });
    const iron = instancedPrefab(fittingsPrefab, materials.builtInst, SLEEPERS_PER_SLOT, { name: 'rail-fittings' });
    // the fittings ride on exactly the same transforms and data as their sleepers
    const data = timber.userData.data;
    iron.instanceMatrix = timber.instanceMatrix;
    iron.geometry.setAttribute('iData', data);
    iron.userData.data = data;
    scene.add(timber, iron);
    return { timber, iron, data };
  }
  const takeSlot = () => freeSlots.pop() ?? makeSlot();
  // two slots exist from the start so that their pipelines are built behind the loading screen
  freeSlots.push(makeSlot());

  // ------------------------------------------------------------------ chunk build
  const segmentsLeft = railSegments(1);   // rail at -x: gauge face toward +x
  const segmentsRight = railSegments(-1);

  /** Append one vertex of the ribbon without allocating (thousands per chunk). */
  function push(w, x, y, z, nx, ny, nz, u, v, kind, horizon, tunnel, d, ox, oz) {
    w.p.push3(x, y, z);
    w.n.push3(nx, ny, nz);
    w.u.push2(u, v);
    w.x.aTrack.push4(kind, horizon, tunnel, d);
    w.x.aSide.push2(ox, oz);
    w.count++;
  }

  function* buildRibbon(data) {
    const z0 = data.z0;
    const sample = helpers.groundSampler(data);
    const rows = Math.round(CHUNK_LEN / BALLAST_STEP) + 1;
    const s0 = track.sOfZ(z0);
    const sBase = Math.floor(s0 / 65) * 65;
    const sJoint = Math.floor(s0 / RAIL_JOINT) * RAIL_JOINT;

    // baked skyline at rail level; on high bridges the ground strip below does not apply
    const horizonKeys = [];
    for (let k = 0; k <= 10; k++) {
      const z = z0 + (k / 10) * CHUNK_LEN;
      const state = helpers.terrain.lineStateAt(z);
      horizonKeys.push(state.bridge ? helpers.horizonTan(track.X(z), track.Y(z), z) : sample.horizon(0, z));
    }
    const horizonAt = (z) => {
      const f = Math.min(9.999, Math.max(0, ((z - z0) / CHUNK_LEN) * 10));
      const k = Math.floor(f);
      return horizonKeys[k] + (horizonKeys[k + 1] - horizonKeys[k]) * (f - k);
    };

    const w = new Writer({ aTrack: 4, aSide: 2 });
    const cols = SECTION.length;
    const firstIndex = w.size;
    const ring = Array.from({ length: cols }, () => [0, 0]);
    for (let j = 0; j < rows; j++) {
      const z = z0 + j * BALLAST_STEP;
      const f = helpers.lineAt(z, {});
      const s = track.sOfZ(z);
      const absRow = Math.round(z / BALLAST_STEP);
      const horizon = horizonAt(z);
      const tunnel = helpers.tunnelDepth(z);
      for (let i = 0; i < cols; i++) {
        const d = SECTION[i][0] + (hashFloat(absRow, i, 71) - 0.5) * JITTER_D[i];
        const y = SECTION[i][1] + (hashFloat(absRow, i, 72) - 0.5) * JITTER_Y[i];
        ring[i][0] = d; ring[i][1] = y;
      }
      for (let i = 0; i < cols; i++) {
        const a = ring[Math.max(0, i - 1)], b = ring[Math.min(cols - 1, i + 1)];
        const dd = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dd, dy) || 1;
        const nd = -dy / l, ny = dd / l;
        const d = ring[i][0], y = ring[i][1];
        push(w, f.x + f.sx * d, f.y + y, z - z0 + f.sz * d, f.sx * nd, ny, f.sz * nd, s - sBase, d, 0, horizon, tunnel, d, 0, 0);
      }
    }
    for (let j = 0; j < rows - 1; j++) {
      for (let i = 0; i < cols - 1; i++) {
        const a = firstIndex + j * cols + i, b = a + cols, c = a + 1, e = b + 1;
        w.idx.push3(a, b, c);
        w.idx.push3(c, b, e);
      }
    }

    yield;

    // rails
    const railRows = Math.round(CHUNK_LEN / RAIL_STEP) + 1;
    const railData = [];
    for (let j = 0; j < railRows; j++) {
      const z = z0 + j * RAIL_STEP;
      const f = helpers.lineAt(z, {});
      railData.push({ f, s: track.sOfZ(z) - sJoint, horizon: horizonAt(z), tunnel: helpers.tunnelDepth(z) });
    }
    for (const [centre, segs] of [[-RAIL_CENTRE, segmentsLeft], [RAIL_CENTRE, segmentsRight]]) {
      for (const seg of segs) {
        const start = w.size;
        const vLen = seg.i * 0.03;
        for (let j = 0; j < railRows; j++) {
          const { f, s, horizon, tunnel } = railData[j];
          for (let end = 0; end < 2; end++) {
            const pt = end ? seg.b : seg.a, n = end ? seg.nb : seg.na;
            const d = centre + pt[0];
            push(w, f.x + f.sx * d, f.y + pt[1], f.z - z0 + f.sz * d, f.sx * n[0], n[1], f.sz * n[0], s, vLen + end * 0.03,
              seg.kind, horizon, tunnel, d, f.sx * pt[0], f.sz * pt[0]);
          }
        }
        // choose the winding once for the whole strip from its first quad
        const before = w.idx.length;
        w.orientedTri(start, start + 2, start + 1);
        const flipped = w.idx.a[before + 1] !== start + 2;
        w.idx.length = before;
        for (let j = 0; j < railRows - 1; j++) {
          const a = start + j * 2, b = a + 2;
          if (!flipped) { w.idx.push3(a, b, a + 1); w.idx.push3(a + 1, b, b + 1); }
          else { w.idx.push3(a, a + 1, b); w.idx.push3(a + 1, b + 1, b); }
        }
      }
      yield;
    }

    // fishplates and bolts at every joint (their own slice: many small solids)
    const s1 = track.sOfZ(z0 + CHUNK_LEN);
    for (let k = Math.ceil(s0 / RAIL_JOINT); k * RAIL_JOINT < s1; k++) {
      const z = track.zOfS(k * RAIL_JOINT);
      const f = helpers.lineAt(z, {});
      const horizon = horizonAt(z), tunnel = helpers.tunnelDepth(z);
      const matrix = new THREE.Matrix4().makeRotationY(f.heading);
      matrix.setPosition(f.x, f.y, z - z0);
      w.push(matrix);
      for (const centre of [-RAIL_CENTRE, RAIL_CENTRE]) {
        for (const side of [-1, 1]) {
          w.set('aTrack', 3, horizon, tunnel, centre).set('aSide', 0, 0);
          const x = centre + side * 0.0185;
          w.cube(x, -0.0945, 0, 0.017, 0.07, 0.46);
          for (const dz of [-0.165, -0.062, 0.062, 0.165]) w.cube(centre + side * 0.033, -0.094, dz, 0.016, 0.03, 0.03);
        }
      }
      w.pop();
    }
    yield;
    return w.geometry();
  }

  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
  const _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
  const _f = {};

  function fillSleepers(data, slot) {
    const z0 = data.z0;
    const sample = helpers.groundSampler(data);
    const s0 = track.sOfZ(z0), s1 = track.sOfZ(z0 + CHUNK_LEN);
    let n = 0;
    let horizon = 0, bridge = false, lastKey = -1;
    const arr = slot.data.array;
    for (let k = Math.ceil(s0 / SLEEPER_SPACING); k * SLEEPER_SPACING < s1 && n < SLEEPERS_PER_SLOT; k++) {
      const z = track.zOfS(k * SLEEPER_SPACING);
      const f = helpers.lineAt(z, _f);
      const key = Math.floor((z - z0) / 20);
      if (key !== lastKey) {
        lastKey = key;
        bridge = helpers.terrain.lineStateAt(z).bridge;
        horizon = bridge ? helpers.horizonTan(f.x, f.y, z) : sample.horizon(0, z);
      }
      const r1 = hashFloat(k, 81), r2 = hashFloat(k, 82), r3 = hashFloat(k, 83);
      _e.set(-Math.atan(f.slopeY), f.heading + (r1 - 0.5) * 0.034, (r2 - 0.5) * 0.006);
      _q.setFromEuler(_e);
      _p.set(f.x, f.y + (r3 - 0.5) * 0.008, z - z0);
      _m.compose(_p, _q, _s);
      _m.toArray(slot.timber.instanceMatrix.array, n * 16);
      arr[n * 4] = hashFloat(k, 84); arr[n * 4 + 1] = horizon; arr[n * 4 + 2] = helpers.tunnelDepth(z); arr[n * 4 + 3] = r1;
      n++;
    }
    slot.timber.count = n;
    slot.iron.count = n;
    slot.timber.instanceMatrix.needsUpdate = true;
    slot.data.needsUpdate = true;
    slot.timber.computeBoundingSphere();
    slot.iron.boundingSphere = slot.timber.boundingSphere.clone();
    origin.anchor(slot.timber, z0);
    origin.anchor(slot.iron, z0);
  }

  function* build(data) {
    const record = chunks.get(data.index);
    const geometry = yield* buildRibbon(record.data);
    yield;
    const mesh = new THREE.Mesh(geometry, materials.track);
    mesh.name = 'trackway';
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.matrixAutoUpdate = false;
    origin.anchor(mesh, data.z0);
    scene.add(mesh);
    record.mesh = mesh;
    yield;
    record.slot = takeSlot();
    fillSleepers(record.data, record.slot);
    record.slot.timber.visible = record.slot.iron.visible = false;
    record.data = null;
  }

  // ------------------------------------------------------------------ loose stones near the camera
  const CELL = 2;                 // metres of line per cell
  const CELLS = 34;
  const PER_CELL = 150;
  function stoneGeometry() {
    const w = new Writer({ aColor: 3, aInfo: 4 });
    w.set('aColor', ...rgb(0x82776a)).set('aInfo', KIND.STONE, 0, 0, 0);
    // a lopsided octahedron reads as a broken chip of granite
    const v = [[1.05, 0.05, 0.1], [-0.9, -0.05, -0.12], [0.12, 0.66, -0.08], [-0.05, -0.6, 0.05], [0.1, 0.08, 0.86], [-0.14, -0.02, -0.98]];
    const faces = [[0, 2, 4], [2, 1, 4], [1, 3, 4], [3, 0, 4], [2, 0, 5], [1, 2, 5], [3, 1, 5], [0, 3, 5]];
    for (const [a, b, c] of faces) {
      const e1 = new THREE.Vector3().fromArray(v[b]).sub(new THREE.Vector3().fromArray(v[a]));
      const e2 = new THREE.Vector3().fromArray(v[c]).sub(new THREE.Vector3().fromArray(v[a]));
      const n = e1.cross(e2).normalize();
      const centre = [0, 1, 2].map((i) => v[a][i] + v[b][i] + v[c][i]);
      if (n.x * centre[0] + n.y * centre[1] + n.z * centre[2] < 0) n.negate();
      w.poly([v[a], v[b], v[c]], [n.x, n.y, n.z], [[v[a][0] * 0.05, v[a][2] * 0.05], [v[b][0] * 0.05, v[b][2] * 0.05], [v[c][0] * 0.05, v[c][1] * 0.05]]);
    }
    return w.geometry();
  }
  const stones = instancedPrefab(stoneGeometry(), materials.builtInst, CELLS * PER_CELL, { name: 'ballast-stones' });
  const stoneData = stones.userData.data;
  stones.frustumCulled = false;
  stones.visible = false;
  scene.add(stones);
  const cellOwner = new Int32Array(CELLS).fill(-2147483648);
  let stoneAnchor = null;   // stones are stored relative to this depth, which follows the window

  function fillCell(slotIndex, cell, anchorZ) {
    const arr = stones.instanceMatrix.array;
    const base = slotIndex * PER_CELL;
    const sStart = cell * CELL;
    const z = track.zOfS(sStart + CELL * 0.5);
    const tunnel = helpers.tunnelDepth(z);
    const state = helpers.terrain.lineStateAt(z);
    const f0 = helpers.lineAt(track.zOfS(sStart), {}), f1 = helpers.lineAt(track.zOfS(sStart + CELL), {});
    const horizon = helpers.horizonTan(f0.x, f0.y, f0.z);
    for (let k = 0; k < PER_CELL; k++) {
      const h = (c) => hashFloat(cell, k, c);
      const t = h(1);
      // most stones lie on the shoulders; some sit in the cribs between sleepers
      const crib = k < PER_CELL * 0.27;
      let d, s = sStart + t * CELL;
      if (crib) {
        const bay = Math.floor(s / SLEEPER_SPACING);
        s = (bay + 0.5 + (h(2) - 0.5) * 0.46) * SLEEPER_SPACING;
        d = (h(3) - 0.5) * 2.6;
      } else {
        const wing = h(4) < 0.5 ? -1 : 1;
        d = wing * (1.33 + Math.pow(h(3), 1.15) * (state.bridge ? 1.6 : 1.95));
      }
      const u = (s - sStart) / CELL;
      const x = f0.x + (f1.x - f0.x) * u, y = f0.y + (f1.y - f0.y) * u, zz = f0.z + (f1.z - f0.z) * u;
      const radius = 0.017 + h(5) * h(5) * 0.034;
      const ground = ballastHeightAt(d);
      const yy = Math.max(ground, Math.abs(d) > 2.8 ? -0.79 : -9) + radius * (crib ? 0.1 : 0.28);
      _e.set((h(6) - 0.5) * 1.1, h(7) * Math.PI * 2, (h(8) - 0.5) * 1.1);
      _q.setFromEuler(_e);
      _p.set(x + f0.sx * d, y + yy, zz + f0.sz * d - anchorZ);
      _s.set(radius * (0.8 + h(9) * 0.5), radius * (0.62 + h(10) * 0.5), radius * (0.8 + h(11) * 0.5));
      _m.compose(_p, _q, _s);
      _m.toArray(arr, (base + k) * 16);
      stoneData.array[(base + k) * 4] = h(12);
      stoneData.array[(base + k) * 4 + 1] = horizon;
      stoneData.array[(base + k) * 4 + 2] = tunnel;
      stoneData.array[(base + k) * 4 + 3] = h(13);
    }
    _s.set(1, 1, 1);
  }

  function updateStones(frame) {
    const cam = frame.cameraTrue;
    const f = helpers.lineAt(cam.z, _f);
    const lateral = Math.abs(cam.x - f.x), above = cam.y - f.y;
    if (lateral > 26 || above > 14 || above < -4 || frame.interior) {
      stones.visible = false;
      return;
    }
    stones.visible = true;
    // look a little ahead of the camera, in whichever direction it faces
    const forward = frame.camera.matrixWorld.elements[10] < 0 ? 1 : -1;
    const centre = Math.floor((track.sOfZ(cam.z) + forward * 18) / CELL);
    const first = centre - (CELLS >> 1);
    const anchorZ = Math.round(cam.z / 256) * 256;
    if (stoneAnchor !== anchorZ) {
      stoneAnchor = anchorZ;
      cellOwner.fill(-2147483648);
      origin.anchor(stones, anchorZ);
    }
    let written = 0;
    for (let c = first; c < first + CELLS && written < (frame.jumped || frame.dt === 0 ? CELLS : 5); c++) {
      const slot = ((c % CELLS) + CELLS) % CELLS;
      if (cellOwner[slot] === c) continue;
      cellOwner[slot] = c;
      fillCell(slot, c, anchorZ);
      stones.instanceMatrix.addUpdateRange(slot * PER_CELL * 16, PER_CELL * 16);
      stoneData.addUpdateRange(slot * PER_CELL * 4, PER_CELL * 4);
      written++;
    }
    if (written) {
      stones.instanceMatrix.needsUpdate = true;
      stoneData.needsUpdate = true;
    }
    stones.count = CELLS * PER_CELL;
  }

  return {
    /** Returns the build job for a chunk. */
    add(data) {
      chunks.set(data.index, { data: { index: data.index, z0: data.z0, ground: data.ground }, mesh: null, slot: null, z0: data.z0 });
      return build(data);
    },
    remove(index) {
      const record = chunks.get(index);
      if (!record) return;
      if (record.mesh) {
        origin.release(record.mesh);
        scene.remove(record.mesh);
        record.mesh.geometry.dispose();
        record.mesh.dispose?.();
      }
      if (record.slot) {
        for (const mesh of [record.slot.timber, record.slot.iron]) {
          mesh.count = 0;
          mesh.visible = false;
          origin.release(mesh);
        }
        freeSlots.push(record.slot);
      }
      chunks.delete(index);
    },
    update(frame) {
      const cam = frame.cameraTrue;
      for (const record of chunks.values()) {
        const dz = Math.max(record.z0 - cam.z, cam.z - record.z0 - CHUNK_LEN, 0);
        const dx = Math.abs(cam.x - track.X(record.z0 + 100));
        const dist = Math.hypot(dz, Math.max(0, dx - 12));
        if (record.mesh) {
          record.mesh.castShadow = dist < 170;
          record.mesh.visible = dist < 2300;
        }
        if (record.slot) {
          record.slot.timber.visible = dist < 400;
          record.slot.iron.visible = dist < 95;
          record.slot.timber.castShadow = dist < 60;
        }
      }
      updateStones(frame);
    },
    warmup(on) {
      const slot = freeSlots[freeSlots.length - 1];
      for (const mesh of [slot?.timber, slot?.iron, stones]) {
        if (!mesh) continue;
        if (on) { mesh.userData.warmCount = mesh.count; mesh.count = Math.max(1, mesh.count); }
        else mesh.count = mesh.userData.warmCount ?? 0;
      }
    },
  };
}
