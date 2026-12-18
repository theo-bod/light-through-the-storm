// STRUCTURES: the permanent way, viaducts and bridges, tunnels, the station town and everything beside
// the line. Heavy builds are generator jobs run a slice at a time so streaming never hitches.
import * as THREE from 'three/webgpu';
import { createSurfaceTextures, createIvyTexture, createSignTexture } from './textures.js';
import { createMaterials } from './materials.js';
import { createHelpers } from './util.js';
import { Writer } from './writer.js';
import { createTrackway } from './trackway.js';
import { buildViaduct } from './viaduct.js';
import { buildRiverBridge } from './riverbridge.js';
import { buildTunnel } from './tunnel.js';
import { createTownBuilder } from './town.js';
import { createLineside } from './lineside.js';
import { clearSites } from './terrainfix.js';
import {
  SUN_DIR_XZ, TREE, TREE_STRIDE, TREE_TYPES, GROUND_COLS, GROUND_ROWS, GROUND_HALF_D, GROUND_ROW_STEP,
} from '../world/config.js';
import { LOCO_ANCHORS } from '../train/consist.js';
import { smoothstep } from '../core/math.js';

const SLICE_MS = 1.4;

function createJobQueue(stats) {
  const jobs = [];
  function step(job) {
    const t = performance.now();
    if (job.gen.next().done) job.done = true;
    const ms = performance.now() - t;
    stats.steps++;
    job.n = (job.n || 0) + 1;
    if (!stats.flushing && ms > stats.maxStep) { stats.maxStep = ms; stats.maxStepKey = job.key; }
    if (!stats.flushing && ms > 3 && stats.slow.length < 60) stats.slow.push(`${job.key}#${job.n} ${ms.toFixed(1)}`);
  }
  return {
    add(key, gen, focusZ) {
      jobs.push({ key, gen, z: focusZ, done: false });
    },
    cancel(key) {
      for (let i = jobs.length - 1; i >= 0; i--) if (jobs[i].key === key) jobs.splice(i, 1);
    },
    /** Work for about `budget` ms, nearest to `z` first. */
    run(budget, z) {
      if (!jobs.length) return;
      const t0 = performance.now();
      do {
        let best = 0;
        for (let i = 1; i < jobs.length; i++) if (Math.abs(jobs[i].z - z) < Math.abs(jobs[best].z - z)) best = i;
        const job = jobs[best];
        step(job);
        if (job.done) jobs.splice(jobs.indexOf(job), 1);
      } while (jobs.length && performance.now() - t0 < budget);
    },
    /** After a camera cut: finish what is close to the new viewpoint, for at most `cap` milliseconds. */
    flushNear(z, reach, cap) {
      stats.flushing = true;
      const t0 = performance.now();
      while (performance.now() - t0 < cap) {
        let best = -1;
        for (let i = 0; i < jobs.length; i++) {
          const gap = Math.abs(jobs[i].z - z);
          if (gap < reach && (best < 0 || gap < Math.abs(jobs[best].z - z))) best = i;
        }
        if (best < 0) break;
        const job = jobs[best];
        step(job);
        if (job.done) jobs.splice(jobs.indexOf(job), 1);
      }
      stats.flushing = false;
      stats.maxJump = Math.max(stats.maxJump, performance.now() - t0);
    },
    /** Boot only: everything, behind the black screen. */
    flushAll() {
      stats.flushing = true;
      while (jobs.length) {
        const job = jobs[0];
        while (!job.done) step(job);
        jobs.shift();
      }
      stats.flushing = false;
    },
    get length() { return jobs.length; },
  };
}

/**
 * Beyond every tunnel's way out the lineside timber is cut back, as a railway keeps its cuttings clear. The
 * low sun comes in from ahead and to one side, so a swathe is taken along its path for it to strike the
 * engine as it breaks out, and a lane beside the line on that side for the exit camera to stand and swing
 * out in. Crowns reach seven metres from their trunks, so the lane is wide. A tree is removed by shrinking it
 * to nothing. On the far side, behind the train, only the bushes crowding the track are taken.
 */
function clearExitGlade(world, data) {
  const { terrain, track, layout } = world;
  const trees = data.trees?.data, cells = data.trees?.cells;
  if (!trees || !cells) return;
  const z0 = data.z0;
  const exits = [];
  for (const seg of layout.inRange(z0 - 900, z0 + 500)) {
    if (seg.type === 'tunnel') exits.push(terrain.tunnelSpan(seg)[1]);
  }
  if (!exits.length) return;
  const along = SUN_DIR_XZ[1] / SUN_DIR_XZ[0];           // metres up the line per metre toward the sun's side
  for (const cell of cells) {
    for (let type = 0; type < TREE_TYPES; type++) {
      const start = cell.ranges[type * 2], count = cell.ranges[type * 2 + 1];
      const low = type === TREE.BUSH;
      for (let i = start * TREE_STRIDE; i < (start + count) * TREE_STRIDE; i += TREE_STRIDE) {
        const z = trees[i + 2] + z0, d = trees[i] - track.X(z);
        const ragged = (trees[i + 6] - 0.5) * 9;           // an uneven edge, never a ruled one
        for (const exit of exits) {
          const ahead = z - exit + ragged;
          const lane = (d > 0 ? d < (low ? 16 : 31) + ragged : low && d > -14 - ragged) && ahead > 3 && ahead < 200;
          const sunward = ahead - along * d;
          const swathe = !low && d > 0 && d < 70 + ragged && sunward > 12 && sunward < 190;
          if (lane || swathe) { trees[i + 3] = 0.001; break; }
        }
      }
    }
  }
}

const CUT_STEPS = [3, 5, 7, 9, 11, 14, 17, 20, 24, 29, 36, 44, 52, 62, 72, 98, 130, 170, 220, 285, 365, 465, 590, 740];

/**
 * The baked skyline that tells the train and the track whether the low sun reaches them is taken from the
 * country as it lay before the railway was dug. Just beyond a tunnel's way out that holds the engine in the
 * shadow of a hill which the cutting has long since removed, and it would come out into the day still dark.
 * On the track bed there the skyline is measured again over the ground as it stands, so the sun strikes the
 * engine as it truly would (the cascades still draw the shadows of the cutting itself).
 */
function sunlitCutting(world, data) {
  const { terrain, track, layout } = world;
  const albedo = data.ground?.albedo;
  if (!albedo) return;
  const z0 = data.z0;
  for (const seg of layout.inRange(z0 - 100, z0 + 260)) {
    if (seg.type !== 'tunnel') continue;
    const exit = terrain.tunnelSpan(seg)[1];
    for (let j = 0; j < GROUND_ROWS; j++) {
      const z = z0 + j * GROUND_ROW_STEP;
      if (z <= exit || z > exit + 40) continue;
      const x = track.X(z), y = terrain.height(x, z, false);
      let skyline = -0.2;
      for (const t of CUT_STEPS) {
        const rise = terrain.height(x + SUN_DIR_XZ[0] * t, z + SUN_DIR_XZ[1] * t, false) - y - 2.2;
        skyline = Math.max(skyline, rise / t);
      }
      // the track bed only (two metres either side): nothing grows there, so no planting reads these
      for (let i = GROUND_HALF_D - 2; i <= GROUND_HALF_D + 2; i++) {
        const o = (j * GROUND_COLS + i) * 4 + 3;
        albedo[o] = Math.min(albedo[o], skyline);
      }
    }
  }
}

/** One tiny hidden mesh per material, so every pipeline is built during warm-up and never released. */
function createKeepers(scene, materials) {
  const keeper = (material, layout, cast = true) => {
    const w = new Writer(layout);
    w.poly([[0, -400, 0], [0.01, -400, 0], [0, -400, 0.01]], [0, 1, 0]);
    const mesh = new THREE.Mesh(w.geometry(), material);
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    mesh.visible = false;
    mesh.name = 'keeper';
    scene.add(mesh);
    return mesh;
  };
  keeper(materials.masonry, { aStone: 4, aWall: 3 });
  keeper(materials.built, { aColor: 3, aInfo: 4 });
  keeper(materials.track, { aTrack: 4, aSide: 2 });
  keeper(materials.lining, { aLine: 4, aPart: 1 });
  keeper(materials.ivy, { aLeaf: 2 });
  for (const m of materials.signMaterials) keeper(m, {}, false);
  keeper(materials.glow, {}, false);
  keeper(materials.straw, { aStraw: 4 }, false);
  keeper(materials.turf, { aTurf: 2 }, false);
}

export async function create(ctx) {
  const { scene, origin } = ctx;
  const surf = createSurfaceTextures();
  const ivyTexture = createIvyTexture();
  const signs = [createSignTexture(), createSignTexture(), createSignTexture()];
  const materials = createMaterials(ctx, surf, ivyTexture, signs);
  const helpers = createHelpers(ctx.world);
  const stats = { slow: [], empty: [], maxJump: 0, steps: 0, maxStep: 0, maxStepKey: '', flushing: false, maxUpdate: 0, sumUpdate: 0, frames: 0, maxAddChunk: 0 };
  const queue = createJobQueue(stats);
  const shared = { ctx, helpers, materials, signs, queue };
  const trackway = createTrackway(shared);
  createKeepers(scene, materials);
  const owned = new Set([materials.built, materials.builtInst, materials.masonry, materials.track, materials.lining,
    materials.wire, materials.ivy, materials.glow, materials.straw, materials.turf, ...materials.signMaterials]);
  let hidden = null;

  const segments = new Map(); // index -> { seg, meshes: [], disposers: [] }

  function emitter(record) {
    return (geometry, material, zRef, { cast = true, receive = true, name = 'structure', layer, renderOrder } = {}) => {
      // an empty writer would still cost a draw call (and a WebGPU warning)
      if (!geometry.index.count) { stats.empty.push(`${record.seg.type}#${record.seg.index} ${name}`); geometry.dispose(); return null; }
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = name;
      mesh.castShadow = cast;
      mesh.userData.cast = cast;
      mesh.receiveShadow = receive;
      mesh.matrixAutoUpdate = false;
      if (layer !== undefined) mesh.layers.set(layer);
      if (renderOrder !== undefined) mesh.renderOrder = renderOrder;
      origin.anchor(mesh, zRef);
      scene.add(mesh);
      record.meshes.push(mesh);
      return mesh;
    };
  }

  const town = createTownBuilder(shared);
  const builders = { viaduct: buildViaduct, river: buildRiverBridge, tunnel: buildTunnel, town: town.build };
  const lineside = createLineside(shared, town.prefabs);

  const cab = new THREE.Vector3(), head = new THREE.Vector3();
  const { layout, terrain } = ctx.world;
  let urgentFrames = 0; let tunnelCheck = 0, nearTunnel = null;

  /** Masonry casts shadows only within reach of the sun's cascades; each caster costs a draw per cascade. */
  function cullBridge(record, camZ) {
    const [a, b] = terrain.bridgeSpan(record.seg);
    const near = Math.max(a - camZ, camZ - b, 0) < 750;
    for (const mesh of record.meshes) mesh.castShadow = near && mesh.userData.cast;
  }

  /** Keeps the shader's idea of the nearest bore, and of the engine inside it, up to date. */
  function updateTunnelLight(frame) {
    const camZ = frame.cameraTrue.z;
    tunnelCheck -= frame.dt;
    if (tunnelCheck <= 0 || frame.jumped || frame.dt === 0) {
      tunnelCheck = 0.5;
      nearTunnel = null;
      let best = 1e9;
      for (const s of layout.inRange(camZ - 900, camZ + 900)) {
        if (s.type !== 'tunnel') continue;
        const [a, b] = terrain.tunnelSpan(s);
        const gap = camZ < a ? a - camZ : camZ > b ? camZ - b : 0;
        if (gap < best) { best = gap; nearTunnel = [a, b]; }
      }
    }
    const u = materials.tunnelU;
    u.zIn.value = nearTunnel ? nearTunnel[0] - frame.originZ : 1e7;
    u.zOut.value = nearTunnel ? nearTunnel[1] - frame.originZ : 1e7 + 1;
    const { consist } = ctx;
    consist.localToWorld(0, ...LOCO_ANCHORS.cabGlow, cab);
    consist.localToWorld(0, ...LOCO_ANCHORS.headlamp, head);
    const z = consist.vehicles[0].position.z;
    const inside = nearTunnel && z > nearTunnel[0] - 4 && z < nearTunnel[1] + 4;
    u.engine.value = inside ? 1 : 0;
    u.cab.value.set(cab.x, cab.y, cab.z - frame.originZ);
    u.head.value.set(head.x, head.y, head.z - frame.originZ);
  }

  let booted = false;

  return {
    /** Test tooling only. */
    debug: {
      stats,
      queue,
      /** Run one segment's build step by step and report the time each step takes. */
      profile(type, fromZ) {
        const seg = ctx.world.layout.nextOfType(type, fromZ);
        const record = { seg, meshes: [], disposers: [], nightMeshes: [] };
        const gen = builders[type](shared, seg, emitter(record), record);
        const times = [];
        for (;;) {
          const t = performance.now();
          const done = gen.next().done;
          times.push(Math.round((performance.now() - t) * 10) / 10);
          if (done) break;
        }
        for (const mesh of record.meshes) { origin.release(mesh); scene.remove(mesh); mesh.geometry.dispose(); mesh.dispose?.(); }
        for (const dispose of record.disposers) dispose();
        return { index: seg.index, times };
      },
      hide(on) {
        if (on && !hidden) {
          hidden = new Map();
          for (const o of scene.children) if (owned.has(o.material)) { hidden.set(o, o.visible); o.visible = false; }
        } else if (!on && hidden) {
          for (const [o, v] of hidden) o.visible = v;
          hidden = null;
        }
      },
      meshes: () => scene.children.filter((o) => owned.has(o.material) && o.visible && (o.count === undefined || o.count > 0)),
    },
    update(frame) {
      const started = performance.now();
      // During ordinary running stay well under a hitch, working a little harder when a backlog builds up
      // (a view the director is about to cut to). With time stopped (capture, cuts) a longer slice is free.
      if(urgentFrames>0){urgentFrames--;queue.flushNear(frame.cameraTrue.z,850,12);} queue.run(frame.dt === 0 ? 14 : queue.length > 24 ? SLICE_MS * 1.7 : SLICE_MS, frame.cameraTrue.z);
      trackway.update(frame);
      lineside.update(frame);
      const lamps = ctx.atmosphere.uniforms.lamps.value;
      for (const record of segments.values()) {
        for (const mesh of record.nightMeshes) mesh.visible = lamps > 0.02;
        if (record.seg.type === 'town') town.update(record, frame);
      }
      updateTunnelLight(frame);
      materials.tunnelU.inside.value = smoothstep(0.0, 0.06, frame.tunnelFactor);
      // seen from daylight a mouth stays black even while a shot raises the exposure (main.js)
      // (and as the evening comes on, the dark inside goes down with the day outside)
      materials.tunnelU.floor.value = (1.2 * (1 - 0.86 * lamps)) / (1 + (frame.dazzle ?? 0));
      for (const record of segments.values()) {
        if (record.seg.type === 'viaduct' || record.seg.type === 'river') cullBridge(record, frame.cameraTrue.z);
        if (record.seg.type !== 'tunnel') continue;
        // the bore only needs to cast shadows while someone is close enough to see them
        const [a, b] = terrain.tunnelSpan(record.seg);
        const gap = Math.max(a - frame.cameraTrue.z, frame.cameraTrue.z - b, 0);
        for (const mesh of record.meshes) {
          if (mesh.name === 'tunnel-lining') { mesh.castShadow = gap < 260; mesh.visible = gap < 1500; }
          else if (mesh.name === 'tunnel-end') mesh.visible = frame.cameraTrue.z > b + 1 && gap < 700;
          else if (mesh.userData.face) {
            // the planting of a portal: nothing of it can be seen from deep in the hill or beyond it
            const [zp, out] = mesh.userData.face;
            const ahead = (frame.cameraTrue.z - zp) * out;
            mesh.visible = ahead > -60 && ahead < 650;
          }
        }
      }
      // Under the hill there is no sky: sky fill and reflections die away with the daylight.
      // (core lighting re-applies both every frame before modules run, so this never accumulates)
      if (frame.tunnelFactor > 0) {
        ctx.lighting.hemi.intensity *= 1 - 0.8 * frame.tunnelFactor;
        scene.environmentIntensity *= 1 - 0.7 * frame.tunnelFactor;
      }
      if (hidden) for (const o of scene.children) if (owned.has(o.material)) o.visible = false;
      if (!frame.jumped && frame.dt > 0) {
        const ms = performance.now() - started;
        stats.maxUpdate = Math.max(stats.maxUpdate, ms);
        stats.sumUpdate += ms;
        stats.frames++;
      }
    },
    onJump(frame) {
      if (!booted) { booted = true; queue.flushAll(); return; }
      urgentFrames=24; queue.flushNear(frame.cameraTrue.z, 850, 44);
    },
    addChunk(data) {
      const t = performance.now();
      sunlitCutting(ctx.world, data);     // first: the track, the train and the planting all read it
      queue.add(`chunk:${data.index}`, trackway.add(data), (data.index + 0.5) * 200);
      const side = lineside.add(data);
      clearSites(ctx.world, data, side.yards);
      clearExitGlade(ctx.world, data);
      queue.add(`line:${data.index}`, side.job, (data.index + 0.5) * 200);
      stats.maxAddChunk = Math.max(stats.maxAddChunk, performance.now() - t);
    },
    removeChunk(index) {
      queue.cancel(`chunk:${index}`);
      queue.cancel(`line:${index}`);
      trackway.remove(index);
      lineside.remove(index);
    },
    addSegment(seg) {
      const builder = builders[seg.type];
      if (!builder) return;
      const record = { seg, meshes: [], disposers: [], nightMeshes: [] };
      segments.set(seg.index, record);
      queue.add(`seg:${seg.index}`, builder(shared, seg, emitter(record), record), seg.zc);
    },
    removeSegment(seg) {
      const record = segments.get(seg.index);
      if (!record) return;
      queue.cancel(`seg:${seg.index}`);
      for (const mesh of record.meshes) {
        origin.release(mesh);
        scene.remove(mesh);
        mesh.geometry.dispose();
        mesh.dispose?.();
      }
      for (const dispose of record.disposers) dispose();
      segments.delete(seg.index);
    },
    warmup(on) {
      trackway.warmup(on);
      town.warmup(on);
      lineside.warmup(on);
    },
  };
}
