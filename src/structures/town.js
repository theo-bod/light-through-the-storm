// The market town round the station: houses on their streets (instanced prefabs), the church and its
// churchyard, garden walls and fences, gas street lamps and the warm pools they throw after dark.
import { KIND } from './materials.js';
import { Writer } from './writer.js';
import { builtWriter, paint, setHorizon } from './buildkit.js';
import { createHousePrefabs, writeChurch, HOUSE_COUNT } from './houses.js';
import { buildStation, writeLamp } from './station.js';
import { instancedPrefab, fillInstances } from './instances.js';
import { hashFloat } from '../core/rng.js';

const PER_VARIANT = 48;
// small things that cannot be seen from far off
const FINE_DETAIL = new Set(['station-furniture', 'station-signs', 'gardens', 'street-lamps', 'churchyard']);

export function createTownBuilder(shared) {
  const { ctx, materials } = shared;
  const { scene, origin } = ctx;
  const prefabs = createHousePrefabs();
  const freeSets = [];
  let signCursor = 0;

  function makeSet() {
    return prefabs.map((p, v) => {
      const mesh = instancedPrefab(p, materials.builtInst, PER_VARIANT, { name: `houses-${v}` });
      scene.add(mesh);
      return mesh;
    });
  }
  // one set exists from the start so its pipeline is compiled behind the loading screen
  freeSets.push(makeSet());

  function* build(parts, seg, emit, record) {
    const { helpers } = parts;
    const { track, terrain } = helpers;
    const plan = terrain.features(seg).plan;
    const zRef = Math.round(plan.zc);
    const pools = [];
    const signSlot = signCursor++ % materials.signMaterials.length;
    record.focus = { z: plan.zc, x: track.X(plan.zc) };

    yield* buildStation(parts, plan, zRef, emit, pools, signSlot);
    yield;

    // ---- houses ----
    const set = freeSets.pop() ?? makeSet();
    record.houseSet = set;
    const lists = Array.from({ length: HOUSE_COUNT }, () => []);
    plan.houses.forEach((h, i) => {
      const x = track.X(h.z) + h.d;
      const y = terrain.height(x, h.z) - 0.04;
      lists[h.variant].push({
        x, y, z: h.z - zRef, yaw: h.yaw, sx: h.scale, sy: h.scale * (0.96 + hashFloat(i, 5) * 0.1), sz: h.scale,
        d0: hashFloat(seg.seed, i, 1), d1: helpers.horizonTan(x, y + 4, h.z), d2: 0, d3: h.tint,
      });
    });
    lists.forEach((items, v) => {
      fillInstances(set[v], items);
      set[v].visible = items.length > 0;
      origin.anchor(set[v], zRef);
    });
    record.disposers.push(() => {
      for (const mesh of set) { mesh.count = 0; mesh.visible = false; origin.release(mesh); }
      freeSets.push(set);
    });
    yield;

    // ---- church and churchyard ----
    let w = builtWriter();
    const ch = plan.church;
    const cx = track.X(ch.z) + ch.d;
    const cy = terrain.height(cx, ch.z) - 0.02;
    const churchHorizon = helpers.horizonTan(cx, cy + 9, ch.z);
    setHorizon(w, churchHorizon);
    const churchYaw = ch.yaw + (ch.d < 0 ? Math.PI : 0);
    w.at(cx, cy, ch.z - zRef, churchYaw);
    yield* writeChurch(w);
    w.pop();
    yield;
    emit(w.geometry(), materials.built, zRef, { cast: true, name: 'church' });
    w = builtWriter();
    setHorizon(w, churchHorizon);
    yield;
    // gravestones in loose rows, and the churchyard wall
    const cos = Math.cos(churchYaw), sin = Math.sin(churchYaw);
    const yard = (lx, lz) => {
      const x = cx + lx * cos + lz * sin, z = ch.z - lx * sin + lz * cos;
      return [x, terrain.height(x, z), z];
    };
    for (let i = 0; i < 46; i++) {
      const lx = -13 + hashFloat(i, 11) * 29, lz = (hashFloat(i, 12) < 0.7 ? 1 : -1) * (7.6 + Math.floor(hashFloat(i, 13) * 3) * 1.7);
      if (lx > -5.6 && lx < -0.9 && lz > 0 && lz < 11) continue;
      const [x, y, z] = yard(lx, lz);
      paint(w, KIND.COPING, hashFloat(i, 14) < 0.3 ? 0x77756c : 0x9c968a);
      w.at(x, y, z - zRef, churchYaw + Math.PI / 2 + (hashFloat(i, 15) - 0.5) * 0.25);
      const h = 0.55 + hashFloat(i, 16) * 0.5, wide = 0.45 + hashFloat(i, 17) * 0.22;
      if (hashFloat(i, 18) < 0.12) {
        w.box(-0.07, -0.2, -0.06, 0.07, h + 0.45, 0.06);
        w.box(-0.3, h + 0.05, -0.06, 0.3, h + 0.2, 0.06);
      } else {
        w.box(-wide / 2, -0.2, -0.065, wide / 2, h, 0.065);
        w.frustum(0, h, 0, wide, 0.13, wide * 0.45, 0.13, 0.14);
      }
      w.pop();
    }
    const ring = [[-15.5, 12.5], [18.5, 12.5], [18.5, -12.5], [-15.5, -12.5]];
    for (let k = 0; k < 4; k++) {
      const a = ring[k], b = ring[(k + 1) % 4];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.ceil(len / 2.4);
      for (let i = 0; i < n; i++) {
        if (k === 0 && Math.abs(a[0] + ((b[0] - a[0]) * (i + 0.5)) / n + 3.25) < 1.8) continue;   // the lych gate
        const p = yard(a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n);
        const q = yard(a[0] + ((b[0] - a[0]) * (i + 1)) / n, a[1] + ((b[1] - a[1]) * (i + 1)) / n);
        wallRun(w, p, q, zRef, 'stone', 1.05);
      }
    }
    yield;
    emit(w.geometry(), materials.built, zRef, { cast: true, name: 'churchyard' });

    // ---- gardens ----
    w = builtWriter();
    setHorizon(w, helpers.horizonTan(track.X(plan.zc) + plan.side * 40, track.Y(plan.zc) + 2, plan.zc));
    const onLane = (d, z) => plan.lanes.some((l) => Math.abs(z - l.z) < l.width / 2 + 0.9 && d > Math.min(l.d0, l.d1) - 1 && d < Math.max(l.d0, l.d1) + 1);
    const point = (d, z) => { const x = track.X(z) + d; return [x, terrain.height(x, z), z]; };
    let done = 0;
    for (let i = 0; i < plan.houses.length; i++) {
      const h = plan.houses[i];
      const street = plan.streets.find((s) => Math.abs(h.d - s.d) < s.width / 2 + 9.5 && h.z > s.z0 - 4 && h.z < s.z1 + 4);
      if (!street) continue;
      const face = Math.sign(h.d - street.d);
      const front = street.d + face * (street.width / 2 + 1.25);
      const roll = hashFloat(seg.seed, i, 21);
      const type = roll < 0.4 ? 'stone' : roll < 0.62 ? 'brick' : roll < 0.84 ? 'picket' : 'paling';
      const height = type === 'picket' ? 0.92 : type === 'paling' ? 1.12 : 0.88;
      const span = 4.4;
      for (let z = h.z - span; z < h.z + span - 0.2; z += 1.85) {
        const zb = Math.min(h.z + span, z + 1.85);
        if (Math.abs((z + zb) / 2 - h.z) < 0.95 || onLane(front, (z + zb) / 2)) continue;
        wallRun(w, point(front, z), point(front, zb), zRef, type, height);
      }
      // a flagged path from the gate to the door
      const door = h.d - face * 3.0;
      paint(w, KIND.PAVING, 0x8d8474);
      const a = point(front, h.z - 0.55), b = point(front, h.z + 0.55), c = point(door, h.z + 0.55), e = point(door, h.z - 0.55);
      w.quad(...[a, b, c, e].map(([x, y, z]) => [x, y + 0.045, z - zRef]), [0, 1, 0]);
      // side boundaries running back past the house
      if (roll > 0.3) {
        const back = h.d + face * 4.6;
        for (let k = 0; k < 5; k++) {
          const da = front + ((back - front) * k) / 5, db = front + ((back - front) * (k + 1)) / 5;
          if (!onLane((da + db) / 2, h.z + span)) wallRun(w, point(da, h.z + span), point(db, h.z + span), zRef, roll > 0.65 ? 'paling' : 'stone', 0.95);
        }
      }
      if (++done % 7 === 0) yield;
    }
    yield;
    emit(w.geometry(), materials.built, zRef, { cast: true, name: 'gardens' });

    // ---- street lamps ----
    w = builtWriter();
    setHorizon(w, helpers.horizonTan(track.X(plan.zc), track.Y(plan.zc) + 4, plan.zc));
    for (const lamp of plan.lamps) {
      if (lamp.kind !== 'street' || onLane(lamp.d, lamp.z)) continue;
      const [x, y, z] = point(lamp.d, lamp.z);
      writeLamp(w, x, y, z - zRef, 3.45);
      pools.push({ x, y, z: z - zRef, r: 4.6 });
    }
    yield;
    emit(w.geometry(), materials.built, zRef, { cast: true, name: 'street-lamps' });

    // ---- pools of lamp light ----
    const glow = new Writer({});
    for (let k = 0; k < pools.length; k++) {
      const pool = pools[k];
      const N = pool.flat ? 1 : 2;
      const grid = [];
      for (let b = 0; b <= N; b++) {
        for (let a = 0; a <= N; a++) {
          const u = a / N, v = b / N;
          const x = pool.x + (u - 0.5) * 2 * pool.r, z = pool.z + (v - 0.5) * 2 * pool.r;
          const y = pool.flat ? pool.y : terrain.height(x, z + zRef, false) + 0.1;
          grid.push({ p: [x, y, z], uv: [u, v] });
        }
      }
      for (let j = 0; j < N; j++) {
        for (let i = 0; i < N; i++) {
          const at = j * (N + 1) + i;
          const c = [grid[at], grid[at + 1], grid[at + N + 2], grid[at + N + 1]];
          glow.quad(c[0].p, c[1].p, c[2].p, c[3].p, [0, 1, 0], c.map((q) => q.uv));
        }
      }
      if (k % 10 === 9) yield;
    }
    if (glow.size) {
      const mesh = emit(glow.geometry(), materials.glow, zRef, { cast: false, receive: false, name: 'lamp-pools', renderOrder: 6 });
      if (mesh) record.nightMeshes.push(mesh);
    }
  }

  return {
    build,
    update(record, frame) {
      if (!record.houseSet || !record.focus) return;
      const cam = frame.cameraTrue;
      const dist = Math.hypot(cam.x - record.focus.x, cam.z - record.focus.z);
      const near = dist < 420;
      for (const mesh of record.houseSet) mesh.castShadow = near;
      for (const mesh of record.meshes) {
        if (mesh.name === 'lamp-pools') continue;
        mesh.castShadow = near && mesh.userData.cast;
        if (FINE_DETAIL.has(mesh.name)) mesh.visible = dist < 950;
      }
    },
    warmup(on) {
      const set = freeSets[freeSets.length - 1];
      if (!set) return;
      for (const mesh of set) {
        if (on) { mesh.userData.warmCount = mesh.count; mesh.count = Math.max(1, mesh.count); }
        else mesh.count = mesh.userData.warmCount ?? 0;
      }
    },
    prefabs,
  };
}

/** A short run of garden wall or fence between two ground points [x, y, zTrue]. */
export function wallRun(w, a, b, zRef, type, height) {
  const dx = b[0] - a[0], dz = b[2] - a[2];
  const len = Math.hypot(dx, dz);
  if (len < 0.1) return;
  const tx = dx / len, tz = dz / len, nx = -tz, nz = tx;
  const at = (t, side, y) => [a[0] + dx * t + nx * side, a[1] + (b[1] - a[1]) * t + y, a[2] + dz * t - zRef + nz * side];
  const prism = (half, y0, y1, t0 = 0, t1 = 1) => w.hexa(
    [at(t0, -half, y0), at(t1, -half, y0), at(t1, half, y0), at(t0, half, y0)],
    [at(t0, -half, y1), at(t1, -half, y1), at(t1, half, y1), at(t0, half, y1)],
  );
  if (type === 'stone' || type === 'brick') {
    paint(w, type === 'stone' ? KIND.ASHLAR : KIND.BRICK, type === 'stone' ? 0x948a77 : 0x8a4a36);
    prism(0.15, -0.35, height);
    paint(w, KIND.COPING, 0xa49b88);
    prism(0.2, height, height + 0.1);
  } else {
    const picket = type === 'picket';
    paint(w, picket ? KIND.WHITE : KIND.TIMBER, picket ? 0xdcd5c0 : 0x6a563e);
    const pitch = picket ? 0.17 : 0.24;
    const half = picket ? 0.035 : 0.075;
    for (let s = pitch / 2; s < len; s += pitch) {
      const t = s / len;
      const lean = hashFloat(Math.round(a[2] * 10), Math.round(s * 100)) * 0.07;
      w.beam(at(t, 0, -0.1), at(t, lean * 0.3, height - lean), half * 1.6, 0.025);
    }
    for (const h of [height * 0.28, height * 0.76]) w.beam(at(0, 0.03, h), at(1, 0.03, h), 0.03, 0.065);
    w.beam(at(0, 0.05, -0.2), at(0, 0.05, height + 0.1), 0.09);
  }
}
