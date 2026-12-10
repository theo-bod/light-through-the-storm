// The train: builds the engine, tender and five coaches described by consist.js, then each frame places
// them on the line, drives the wheels and rods, and runs the lamps, firebox and headlight.
import * as THREE from 'three/webgpu';
import {
  CAMERA_COACH, LOCO_ANCHORS, DRIVER_RADIUS, BOGIE_WHEEL_RADIUS, TENDER_WHEEL_RADIUS, COACH_WHEEL_RADIUS,
} from './consist.js';
import { createTrainTextures, COACH_NAMES } from './textures.js';
import { createMaterials } from './materials.js';
import { buildLoco } from './loco.js';
import { buildCab, FIREMAN_PIVOT } from './cab.js';
import { buildTender, TENDER_AXLES } from './tender.js';
import { buildCoach, buildCoachShadow } from './coach.js';
import { buildSaloon } from './saloon.js';
import { createWindowSpill } from './spill.js';
import { createContactShadow } from './ground.js';
import { occludeBody, occludeBoiler, occludeWheels, occludeBogie } from './occlusion.js';
import { smoothstep, clamp } from '../core/math.js';

const LOD_NEAR = 34;                       // metres at which the furnished saloon is swapped in

function mergeGlass(a, b) {
  const out = new THREE.BufferGeometry();
  for (const name of Object.keys(a.attributes)) {
    const x = a.attributes[name], y = b.attributes[name];
    const array = new Float32Array(x.array.length + y.array.length);
    array.set(x.array, 0); array.set(y.array, x.array.length);
    out.setAttribute(name, new THREE.BufferAttribute(array, x.itemSize));
  }
  const offset = a.attributes.position.count;
  const index = Array.from(a.index.array).concat(Array.from(b.index.array, (i) => i + offset));
  out.setIndex(index);
  out.computeBoundingSphere();
  return out;
}

export async function create(ctx) {
  const { scene, consist, world, LAYER } = ctx;
  const { track, terrain } = world;
  const textures = createTrainTextures();
  const materials = createMaterials(ctx, textures);

  const states = consist.vehicles.map((v) => ({ lamps: 0, skyOpen: 1, horizon: -1, seed: v.index * 1.37, nameRow: 0 }));
  consist.vehicles.forEach((v) => {
    if (v.type === 'coach') states[v.index].nameRow = (v.index - 2) % COACH_NAMES.length * textures.decals.nameRowV;
  });
  const groups = consist.vehicles.map((v) => {
    const group = new THREE.Group();
    group.name = `train-${v.type}-${v.index}`;
    scene.add(group);
    return group;
  });

  function addMesh(index, geometry, material, { cast = true, receive = true, name = '', order = -3 } = {}) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    mesh.renderOrder = order;           // the train is drawn early so it hides what is behind it
    mesh.userData = states[index];
    groups[index].add(mesh);
    return mesh;
  }

  // ---------------------------------------------------------------- engine
  const loco = buildLoco(textures);
  const { AY, CRANK, MAIN_ROD, DRIVERS, MAIN_AXLE, BOGIE, CONNECTING_X } = loco.constants;
  occludeBoiler(occludeBody(loco.body, { deck: 1.6, endAt: 6.5 }));
  occludeWheels(loco.driver, DRIVER_RADIUS);
  occludeWheels(loco.driverMain, DRIVER_RADIUS);
  occludeWheels(loco.bogie, BOGIE_WHEEL_RADIUS);
  addMesh(0, loco.body, materials.paint, { name: 'loco-body' });
  addMesh(0, loco.lamps, materials.lens, { name: 'loco-lamps', cast: false, receive: false });
  // the footplate and its crew; the top half of the fireman is its own mesh, so that he can work
  const cab = buildCab(textures);
  addMesh(0, cab.body, materials.cab, { name: 'loco-cab' });
  const fireman = addMesh(0, cab.fireman, materials.cab, { name: 'loco-fireman' });
  const hips = new THREE.Vector3(...FIREMAN_PIVOT), swung = new THREE.Vector3();
  const drivers = DRIVERS.map((z) => {
    const mesh = addMesh(0, z === MAIN_AXLE ? loco.driverMain : loco.driver, materials.paint, { name: 'loco-driver' });
    mesh.position.set(0, AY, z);
    return mesh;
  });
  const bogieWheels = BOGIE.map((z) => {
    const mesh = addMesh(0, loco.bogie, materials.paint, { name: 'loco-bogie-wheels' });
    mesh.position.set(0, BOGIE_WHEEL_RADIUS, z);
    return mesh;
  });
  const rods = loco.rods.map((r) => {
    const coupling = addMesh(0, r.coupling, materials.paint, { name: 'coupling-rod' });
    const connecting = addMesh(0, r.connecting, materials.paint, { name: 'connecting-rod' });
    connecting.position.x = r.s * CONNECTING_X;
    const crosshead = addMesh(0, r.crosshead, materials.paint, { name: 'crosshead' });
    for (const m of [coupling, connecting, crosshead]) m.frustumCulled = false;
    return { phase: r.phase, coupling, connecting, crosshead };
  });

  // ---------------------------------------------------------------- tender
  const tender = buildTender(textures);
  occludeBody(tender.body, { deck: 1.42, endAt: 3.65 });
  occludeWheels(tender.wheel, TENDER_WHEEL_RADIUS);
  addMesh(1, tender.body, materials.paint, { name: 'tender-body' });
  if (tender.lamps) addMesh(1, tender.lamps, materials.lens, { name: 'tender-lamps', cast: false });
  const tenderWheels = new THREE.InstancedMesh(tender.wheel, materials.paint, TENDER_AXLES.length);
  tenderWheels.name = 'tender-wheels';
  tenderWheels.castShadow = tenderWheels.receiveShadow = true;
  tenderWheels.renderOrder = -3;
  tenderWheels.frustumCulled = false;
  tenderWheels.userData = states[1];
  groups[1].add(tenderWheels);

  // ---------------------------------------------------------------- coaches
  const coach = buildCoach(textures);
  occludeBody(coach.body, { deck: 1.2, endAt: 10.1 });
  occludeBogie(coach.bogie);
  occludeWheels(coach.wheelset, COACH_WHEEL_RADIUS);
  const allGlass = mergeGlass(coach.saloonGlass, coach.endGlass);
  const coaches = consist.vehicles.filter((v) => v.type === 'coach').map((v) => v.index);
  let nearGlass = null, farGlass = null;
  let nearInterior = true;
  const solidShadow = buildCoachShadow(false), openShadow = buildCoachShadow(true);
  let windowShadow = null, seatedShadow = null;
  for (const index of coaches) {
    addMesh(index, coach.body, materials.paint, { name: 'coach-body', cast: false });
    const shadow = addMesh(index, index === CAMERA_COACH ? openShadow : solidShadow, materials.shadowOnly, { name: 'coach-shadow', receive: false, order: 5 });
    if (index === CAMERA_COACH) {
      windowShadow = shadow;
      seatedShadow = addMesh(index, buildCoachShadow('seated'), materials.shadowOnly, { name: 'coach-shadow-seated', receive: false, order: 5 });
      seatedShadow.visible = false;
      addMesh(index, coach.endGlass, materials.mapped, { name: 'coach-end-glass', cast: false });
      // An empty draw is a WebGPU warning, so "hidden" means drawing one zero-area triangle at the front.
      const stub = coach.saloonGlass.clone();
      const glassIndex = Array.from(stub.index.array);
      stub.setIndex([0, 0, 0, ...glassIndex]);
      farGlass = addMesh(index, stub, materials.mapped, { name: 'coach-far-glass', cast: false });
      farGlass.onBeforeRender = (renderer, drawScene, drawCamera) => {
        const sees = nearInterior && drawCamera.layers.isEnabled(LAYER.NO_REFLECT);
        farGlass.geometry.setDrawRange(0, sees ? 3 : Infinity);
      };
      nearGlass = addMesh(index, coach.saloonGlass, materials.clear, { name: 'coach-clear-glass', cast: false, receive: false, order: 2 });
      nearGlass.layers.set(LAYER.NO_REFLECT);
    } else {
      addMesh(index, allGlass, materials.mapped, { name: 'coach-glass', cast: false });
    }
  }
  const last = coaches[coaches.length - 1];
  addMesh(last, coach.tail.body, materials.paint, { name: 'tail-lamp-body' });
  const tailLens = addMesh(last, coach.tail.lens, materials.lens, { name: 'tail-lamp-lens', cast: false, receive: false });
  const tailState = { lamps: 0.35 };    // the tail lamp burns day and night
  tailLens.userData = tailState;

  const saloonMeshes = buildSaloon(ctx, textures, materials);
  let furnitureShadow = null;
  for (const item of saloonMeshes) {
    const mesh = addMesh(CAMERA_COACH, item.geometry, item.material, { name: item.name, cast: item.cast, receive: item.receive ?? true, order: item.order ?? -4 });
    mesh.layers.set(LAYER.NO_REFLECT);
    item.mesh = mesh;
    if (item.name === 'saloon-shadow') furnitureShadow = mesh;
  }

  // bogies and wheelsets follow the rails themselves, so they do not roll with the bodies
  const bogieState = { lamps: 0, skyOpen: 1, horizon: -1 };
  const instanced = (geometry, count, name) => {
    const mesh = new THREE.InstancedMesh(geometry, materials.paint, count);
    mesh.name = name;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.renderOrder = -3;
    mesh.userData = bogieState;
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 80);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(mesh);
    return mesh;
  };
  const coachBogies = instanced(coach.bogie, coaches.length * 2, 'coach-bogies');
  const coachWheels = instanced(coach.wheelset, coaches.length * 4, 'coach-wheelsets');
  const spill = createWindowSpill(ctx, coaches);
  scene.add(spill.mesh);
  const contact = createContactShadow(ctx);
  scene.add(contact.mesh);

  // ---------------------------------------------------------------- lamps: halos and the one headlight
  const halos = [];
  const haloMaterial = materials.haloMaterial();
  const addHalo = (index, position, size, colour, strength, facing) => {
    const sprite = new THREE.Sprite(haloMaterial);
    sprite.position.set(...position);
    sprite.scale.setScalar(size);
    sprite.renderOrder = 4;
    sprite.userData = { halo: 0, haloColour: new THREE.Color(...colour) };
    groups[index].add(sprite);
    halos.push({ sprite, index, strength, facing });
  };
  const [hx, hy, hz] = LOCO_ANCHORS.headlamp;
  addHalo(0, [hx, hy, hz + 0.07], 1.7, [1.0, 0.56, 0.18], 2.1, 1);
  for (const s of [1, -1]) addHalo(0, [s * 1.02, 1.455, 6.56], 0.55, [1.0, 0.5, 0.14], 0.9, 1);
  addHalo(last, coach.tail.position, 0.62, [1.0, 0.05, 0.02], 1.3, -1);

  // a narrow, wholly feathered beam: a pool on the line ahead of the engine, not a lit apron of ballast
  const headlight = new THREE.SpotLight(0xffd29a, 0, 150, 0.45, 1.0, 1.75);
  headlight.name = 'headlight';
  scene.add(headlight, headlight.target);

  // ---------------------------------------------------------------- baked hill shadows along the line
  const horizons = new Map();
  function horizonAt(z) {
    for (const c of horizons.values()) {
      const row = (z - c.z0) / 2;
      if (row >= 0 && row <= c.values.length - 1) {
        const i = Math.min(c.values.length - 2, Math.floor(row));
        return c.values[i] + (c.values[i + 1] - c.values[i]) * (row - i);
      }
    }
    return null;
  }

  // ---------------------------------------------------------------- per frame
  const matrix = new THREE.Matrix4(), local = new THREE.Matrix4(), spin = new THREE.Matrix4();
  const basisX = new THREE.Vector3(), basisY = new THREE.Vector3(), basisZ = new THREE.Vector3();
  const frameOut = {};
  const point = new THREE.Vector3(), toCamera = new THREE.Vector3();
  let snap = true;

  const flicker = (t) => 0.82 + 0.11 * Math.sin(t * 7.3) * Math.sin(t * 3.1 + 1.7) + 0.07 * Math.sin(t * 17.9 + 0.6) * Math.sin(t * 11.3);

  function placeVehicles(frame) {
    const base = frame.params.lamps;
    for (const v of consist.vehicles) {
      const group = groups[v.index];
      group.position.set(v.position.x, v.position.y, v.position.z - frame.originZ);
      group.quaternion.copy(v.quaternion);

      const state = states[v.index];
      const line = terrain.lineStateAt(v.position.z);
      let depth = 0;
      if (line.tunnel) depth = smoothstep(-4, 16, Math.min(v.position.z - line.span[0], line.span[1] - v.position.z));
      state.onBridge = !!line.bridge;
      state.lamps = Math.max(base, depth * 0.9);
      state.skyOpen = 1 - 0.93 * depth;
      let h = line.bridge ? -1 : horizonAt(v.position.z);
      if (h === null) h = -1;
      state.horizon = snap ? h : state.horizon + (h - state.horizon) * (1 - Math.exp(-frame.dt * 6));
    }
  }

  function animate(frame) {
    const s = frame.sFront;
    // engine: wheels turn at ground speed, rods follow the exact crank geometry
    const angle = s / DRIVER_RADIUS;
    for (const w of drivers) w.rotation.x = angle % (Math.PI * 2);
    const bogieAngle = (s / BOGIE_WHEEL_RADIUS) % (Math.PI * 2);
    for (const w of bogieWheels) w.rotation.x = bogieAngle;
    for (const r of rods) {
      const a = angle + r.phase;
      const py = -CRANK * Math.sin(a), pz = CRANK * Math.cos(a);
      r.coupling.position.set(0, py, pz);
      const reach = Math.sqrt(MAIN_ROD * MAIN_ROD - py * py);
      r.connecting.position.set(r.connecting.position.x, AY + py, MAIN_AXLE + pz);
      r.connecting.rotation.x = Math.asin(py / MAIN_ROD);
      r.crosshead.position.set(0, AY, MAIN_AXLE + pz + reach);
    }
    // the fireman: a stroke of the shovel toward the hole every few seconds, otherwise only breathing
    const stroke = frame.time % 4.6;
    const swing = stroke < 1.7 ? Math.sin((stroke / 1.7) * Math.PI) ** 2 : 0;
    fireman.rotation.set(0.11 * swing + 0.008 * Math.sin(frame.time * 1.9), -0.09 * swing, 0);
    fireman.position.copy(hips).sub(swung.copy(hips).applyEuler(fireman.rotation));
    // tender
    const tenderAngle = (s / TENDER_WHEEL_RADIUS) % (Math.PI * 2);
    TENDER_AXLES.forEach((z, k) => {
      matrix.makeRotationX(tenderAngle + k * 1.9).setPosition(0, TENDER_WHEEL_RADIUS, z);
      tenderWheels.setMatrixAt(k, matrix);
    });
    tenderWheels.instanceMatrix.needsUpdate = true;
    // coach bogies on the rails
    let bogie = 0, wheel = 0;
    const coachAngle = (s / COACH_WHEEL_RADIUS) % (Math.PI * 2);
    let horizon = 0, lamps = 0, open = 0;
    for (const index of coaches) {
      const v = consist.vehicles[index];
      for (const pivot of [v.pivotFront, v.pivotRear]) {
        track.frameAt(s - v.front - pivot, frameOut);
        basisZ.set(frameOut.tx, frameOut.ty, frameOut.tz);
        basisX.set(frameOut.sx, 0, frameOut.sz);
        basisY.crossVectors(basisZ, basisX).normalize();
        matrix.makeBasis(basisX, basisY, basisZ).setPosition(frameOut.x, frameOut.y, frameOut.z - frame.originZ);
        coachBogies.setMatrixAt(bogie++, matrix);
        for (const dz of [1.2, -1.2]) {
          spin.makeRotationX(coachAngle + wheel * 0.83).setPosition(0, COACH_WHEEL_RADIUS, dz);
          coachWheels.setMatrixAt(wheel++, local.multiplyMatrices(matrix, spin));
        }
      }
      horizon += states[index].horizon; lamps += states[index].lamps; open += states[index].skyOpen;
    }
    bogieState.horizon = horizon / coaches.length;
    bogieState.lamps = lamps / coaches.length;
    bogieState.skyOpen = open / coaches.length;
    coachBogies.instanceMatrix.needsUpdate = true;
    coachWheels.instanceMatrix.needsUpdate = true;
    const middle = consist.vehicles[CAMERA_COACH + 1].position;
    coachBogies.boundingSphere.center.set(middle.x, middle.y, middle.z - frame.originZ);
    coachWheels.boundingSphere.center.copy(coachBogies.boundingSphere.center);
    spill.update(frame, states, groups);
    contact.update(frame);
  }

  function lights(frame) {
    materials.shared.fire.value = flicker(frame.time) * (0.55 + 0.45 * states[0].lamps);
    // the fire breathes on the exhaust beat too: a quick shiver on top of the slow wander
    materials.shared.hearth.value = flicker(frame.time) + 0.07 * Math.sin(frame.time * 31.7) * Math.sin(frame.time * 8.9 + 2.1);
    tailState.lamps = Math.max(0.35, states[last].lamps);
    const engine = states[0];
    const lit = smoothstep(0.08, 0.75, engine.lamps);
    consist.localToWorld(0, 0, LOCO_ANCHORS.headlamp[1], LOCO_ANCHORS.headlamp[2] + 0.12, point);
    headlight.position.set(point.x, point.y, point.z - frame.originZ);
    consist.pointAlong(frame.sFront, -15, 0, -0.35, point);
    headlight.target.position.set(point.x, point.y, point.z - frame.originZ);
    headlight.target.updateMatrixWorld();
    headlight.intensity = 185 * lit;

    for (const h of halos) {
      const v = consist.vehicles[h.index];
      h.sprite.getWorldPosition(point);
      toCamera.copy(frame.camera.position).sub(point).normalize();
      const facing = smoothstep(-0.1, 0.8, toCamera.dot(v.forward) * h.facing);
      const level = h.facing < 0 ? Math.max(0.12, states[h.index].lamps) : smoothstep(0.1, 0.9, states[h.index].lamps);
      h.sprite.userData.halo = h.strength * level * facing;
    }
  }

  function detail(frame) {
    // While the camera sits in the coach the shadow map gets the open-sided stand-in.
    if (seatedShadow.visible !== frame.interior) {
      seatedShadow.visible = frame.interior;
      windowShadow.visible = !frame.interior;
    }
    const p = consist.vehicles[CAMERA_COACH].position;
    const d = Math.hypot(frame.cameraTrue.x - p.x, frame.cameraTrue.y - p.y, frame.cameraTrue.z - p.z);
    const want = frame.interior || d < (nearInterior ? LOD_NEAR + 3 : LOD_NEAR - 3);
    if (want !== nearInterior || snap) {
      nearInterior = want;
      for (const item of saloonMeshes) item.mesh.visible = want;
      nearGlass.visible = want;
    }
    // Seen from the seat, the furniture's shadows come from the window light's own ray test.
    furnitureShadow.visible = nearInterior && !frame.interior;
  }

  function update(frame) {
    if (frame.jumped) snap = true;
    placeVehicles(frame);
    animate(frame);
    lights(frame);
    detail(frame);
    snap = false;
  }

  return {
    update,
    onJump(frame) { snap = true; update(frame); },
    onCut() { snap = true; },
    addChunk(data) {
      const { ground, z0, index } = data;
      if (!ground?.albedo) return;
      const values = new Float32Array(101);
      for (let j = 0; j < 101; j++) values[j] = clamp(ground.albedo[(j * 257 + 128) * 4 + 3], -1, 4);
      horizons.set(index, { z0, values });
    },
    removeChunk(index) { horizons.delete(index); },
  };
}
