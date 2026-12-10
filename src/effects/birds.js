// A few flocks in the middle distance: rooks straggling in a loose crowd, a skein of geese in a ragged V,
// a knot of woodpigeons. Each bird is a small silhouette with a jointed wing that beats from the
// shoulder, the outer half lagging behind, and now and then it glides. At a few pixels across it must
// still read as two wings, never as a black fleck on the lens: each wing keeps a stroke about a pixel
// wide however edge-on it is seen, the haze of the air takes the colour toward the sky with distance,
// birds too small to show a shape fade out, and none is drawn across the train.
import * as THREE from 'three/webgpu';
import {
  vec3, vec4, float, attribute, positionGeometry, cameraPosition, varying, sin, cos, abs, sign, select, min,
  max, normalize, smoothstep, length, mix,
} from 'three/tsl';
import { mulberry32 } from '../core/rng.js';
import { clamp, lerp, smoothstep as sstep } from '../core/math.js';

const MAX_BIRDS = 48;
const SHOULDER = 0.045, ELBOW = 0.21;

/** Unit wingspan, +Z toward the beak. */
function silhouette() {
  const p = [], rim = [];
  // A fourth number on a corner marks the leading (+1) or trailing (-1) edge of a wing.
  const tri = (a, b, c) => {
    for (const v of [a, b, c]) { p.push(v[0], v[1], v[2]); rim.push(v[3] ?? 0); }
  };
  // The body is kept slim: from far off it is the wings that must be seen.
  const nose = [0, 0.004, 0.2], crown = [0, 0.022, 0.135], neckL = [0.017, 0, 0.13], neckR = [-0.017, 0, 0.13];
  const back = [0, 0.028, 0.01], belly = [0, -0.027, 0.015], sideL = [0.034, 0, 0.01], sideR = [-0.034, 0, 0.01];   // body stays inside the shoulder joint
  const rump = [0, 0.004, -0.15];
  tri(nose, neckL, crown); tri(nose, crown, neckR);
  tri(crown, neckL, back); tri(crown, back, neckR);
  tri(neckL, sideL, back); tri(neckR, back, sideR);
  tri(back, sideL, rump); tri(back, rump, sideR);
  tri(nose, belly, neckL); tri(nose, neckR, belly);
  tri(neckL, belly, sideL); tri(neckR, sideR, belly);
  tri(belly, rump, sideL); tri(belly, sideR, rump);
  // fanned tail
  tri(rump, [0.044, 0, -0.272], [0.016, 0, -0.295]);
  tri(rump, [0.016, 0, -0.295], [-0.016, 0, -0.295]);
  tri(rump, [-0.016, 0, -0.295], [-0.044, 0, -0.272]);
  for (const s of [1, -1]) {
    const v = (x, z, edge) => [x * s, 0.004, z, edge];
    const A = v(SHOULDER, 0.082, 1), B = v(SHOULDER, -0.082, -1), C = v(ELBOW, 0.104, 1), D = v(ELBOW, -0.092, -1);
    const E = v(0.35, 0.064, 1), F = v(0.34, -0.074, -1), G = v(0.5, -0.034, 0), H = v(0.43, -0.086, -0.6), I = v(0.475, -0.074, -0.4);
    const quad = (a, b, c, d) => { if (s > 0) { tri(a, c, b); tri(b, c, d); } else { tri(a, b, c); tri(b, d, c); } };
    quad(A, B, C, D);
    quad(C, D, E, F);
    quad(E, F, G, I);
    tri(F, I, H);
  }
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(p), 3));
  geo.setAttribute('rim', new THREE.BufferAttribute(new Float32Array(rim), 1));
  return geo;
}

export function createBirds({ ctx }) {
  const { scene, LAYER, g, world, tod, consist, atmosphere, renderer } = ctx;
  const geometry = silhouette();
  const make = (name) => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BIRDS * 4), 4);
    a.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, a);
    return a;
  };
  const aPos = make('bPos');     // xyz, wingspan
  const aDir = make('bDir');     // yaw, pitch, bank, plumage tint
  const aWing = make('bWing');   // shoulder angle, elbow angle, wing sweep, how clear of the train
  geometry.instanceCount = 1;

  const iPos = attribute('bPos', 'vec4'), iDir = attribute('bDir', 'vec4'), iWing = attribute('bWing', 'vec4');
  const local = positionGeometry;
  const ax = abs(local.x), side = sign(local.x);
  const t1 = iWing.x, t2 = iWing.x.add(iWing.y);
  const inner = min(ax.sub(SHOULDER), float(ELBOW - SHOULDER));
  const outer = max(ax.sub(ELBOW), 0);
  const isWing = ax.greaterThan(SHOULDER + 0.001);
  const wx = select(isWing, side.mul(float(SHOULDER).add(inner.mul(cos(t1))).add(outer.mul(cos(t2)))), local.x);
  const wy = select(isWing, local.y.add(inner.mul(sin(t1))).add(outer.mul(sin(t2))), local.y);
  const wz = local.z.sub(outer.mul(iWing.z));
  const flapped = vec3(wx, wy, wz).mul(iPos.w);
  // bank (about the body axis), pitch, then heading
  const cb = cos(iDir.z), sb = sin(iDir.z);
  const b = vec3(flapped.x.mul(cb).sub(flapped.y.mul(sb)), flapped.x.mul(sb).add(flapped.y.mul(cb)), flapped.z);
  const cp = cos(iDir.y), sp = sin(iDir.y);
  const q = vec3(b.x, b.y.mul(cp).add(b.z.mul(sp)), b.z.mul(cp).sub(b.y.mul(sp)));
  const cyaw = cos(iDir.x), syaw = sin(iDir.x);
  const turned = vec3(q.x.mul(cyaw).add(q.z.mul(syaw)), q.y, q.z.mul(cyaw).sub(q.x.mul(syaw)));

  const tone = g(new THREE.Color(0.036, 0.03, 0.027));
  const skyTone = g(new THREE.Color(0.02, 0.025, 0.035));
  const camUp = g(new THREE.Vector3(0, 1, 0));
  const pixel = g(0.001);                                 // size of one pixel at one metre
  const toBird = iPos.xyz.sub(cameraPosition);
  const away = max(length(toBird), 1);
  const onePixel = away.mul(pixel);                       // metres under a pixel, at this bird
  const across = iPos.w.div(onePixel);                    // wingspan in pixels
  // Seen edge-on a flat wing has no height at all: spread its edges about a pixel apart on screen.
  const stroke = camUp.mul(attribute('rim', 'float').mul(onePixel.mul(0.55)));
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, transparent: true, depthWrite: false });
  material.positionNode = turned.add(iPos.xyz).add(stroke);
  // Dark plumage with a breath of sky on whatever faces up toward the camera. The scene's own haze lies
  // over it, with a little more of the same added here: a bird is so thin that at a distance the light
  // scattered round it fills it in, and it must never stay a hard black.
  const fromAbove = varying(smoothstep(-0.05, 0.4, normalize(toBird.negate()).y), 'vBirdAbove');
  const plumage = varying(iDir.w, 'vBirdTint');
  const veil = varying(vec4(atmosphere.hazeColor(toBird.div(away)), smoothstep(80, 450, away).mul(0.2).add(0.025)), 'vBirdVeil');
  const shows = varying(smoothstep(2.1, 4.2, across).mul(mix(float(0.84), float(0.97), smoothstep(4, 12, across)))
    .mul(iWing.w), 'vBirdShows');
  material.colorNode = vec4(mix(tone.mul(plumage).add(skyTone.mul(fromAbove)), veil.rgb, veil.a), shows);

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'birds';
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = 16;                                  // before the steam, which may pass in front
  mesh.layers.set(LAYER.NO_REFLECT);
  scene.add(mesh);

  // -------------------------------------------------------------- flocks
  const rand = mulberry32(2718);
  const range = (a, b2) => a + (b2 - a) * rand();
  const KINDS = [
    // count, wingspan, speed, wingbeats per second, glide share, spread, V formation
    { name: 'rooks', count: 13, span: 1.2, speed: 11.5, beat: 3.1, glide: 0.34, spread: [19, 6, 34], vee: false },
    { name: 'geese', count: 9, span: 1.75, speed: 15.5, beat: 2.35, glide: 0.07, spread: [1.4, 0.5, 1.2], vee: true },
    { name: 'pigeons', count: 8, span: 0.86, speed: 14.0, beat: 4.6, glide: 0.24, spread: [9, 3.5, 16], vee: false },
  ];

  const flocks = KINDS.map((kind) => ({
    kind, active: false, x: 0, y: 0, z: 0, heading: 0, turn: 0, age: 0, wander: range(0, 100),
    birds: Array.from({ length: kind.count }, (_, i) => {
      let ox, oy, oz;
      if (kind.vee) {
        const rank = Math.ceil(i / 2), arm = i % 2 === 0 ? 1 : -1;
        ox = arm * rank * 2.1 * range(0.85, 1.15) + range(-0.4, 0.4);
        oz = -rank * 1.9 * range(0.85, 1.2) + range(-0.5, 0.5);
        oy = range(-0.45, 0.45) - rank * 0.08;
        if (arm < 0 && rank > 3) { ox *= 0.93; oz -= 1.5; }   // one arm of the skein always trails
      } else {
        ox = range(-1, 1) * kind.spread[0]; oy = range(-1, 1) * kind.spread[1]; oz = range(-1, 1) * kind.spread[2];
      }
      return {
        ox, oy, oz, phase: range(0, 6.28), rate: range(0.9, 1.12), span: kind.span * range(0.72, 1.2),
        sway: range(0, 100), glidePhase: range(0, 100), tint: range(0.7, 1.35), flap: range(0, 6.28), amp: 1,
      };
    }),
  }));

  const wanted = (t) => (t > 0.86 ? 0 : t > 0.6 ? 1 : t > 0.44 ? 2 : 3);

  // -------------------------------------------------------------- keeping clear of the train
  // The train as a line across the screen (in units of half the screen's height), with the height it
  // takes up on either side of that line. A bird that would be drawn on it fades away.
  const SPOTS = consist.vehicles.length + 2;
  const lineX = new Float32Array(SPOTS), lineY = new Float32Array(SPOTS), girth = new Float32Array(SPOTS);
  const inFront = new Uint8Array(SPOTS);
  const point = new THREE.Vector3();
  const buffer = new THREE.Vector2();
  function surveyTrain(camera, originZ) {
    const tanV = Math.tan((camera.fov * Math.PI) / 360);
    for (let i = 0; i < SPOTS; i++) {
      const v = consist.vehicles[clamp(i - 1, 0, consist.vehicles.length - 1)];
      const reach = i === 0 ? v.length / 2 : i === SPOTS - 1 ? -v.length / 2 : 0;   // the two ends
      point.copy(v.position).addScaledVector(v.forward, reach);
      point.y += 2.4;
      point.z -= originZ;
      point.applyMatrix4(camera.matrixWorldInverse);
      inFront[i] = point.z < -2 ? 1 : 0;
      if (!inFront[i]) continue;
      girth[i] = 2.7 / (-point.z * tanV);
      point.applyMatrix4(camera.projectionMatrix);
      lineX[i] = point.x * camera.aspect;
      lineY[i] = point.y;
    }
  }
  /** 0 where the bird would sit on the train .. 1 well clear of it. (x, y as in surveyTrain.) */
  function clearance(x, y) {
    let open = 1;
    for (let i = 0; i < SPOTS - 1; i++) {
      if (!inFront[i] || !inFront[i + 1]) continue;
      const ax = lineX[i], ay = lineY[i], bx = lineX[i + 1] - ax, by = lineY[i + 1] - ay;
      const t = clamp(((x - ax) * bx + (y - ay) * by) / (bx * bx + by * by || 1), 0, 1);
      const d = Math.hypot(x - ax - bx * t, y - ay - by * t);
      const keep = lerp(girth[i], girth[i + 1], t) + 0.05;     // inverse depth runs straight on screen
      open = Math.min(open, sstep(keep, keep + 0.09, d));
    }
    return open;
  }

  /** Put a flock somewhere the camera can see it: out to one side of the view, up in its sky. */
  function place(flock, camera, cam, forwardX, forwardZ, distance, angle) {
    const ca = Math.cos(angle), sa = Math.sin(angle);
    const dx = forwardX * ca + forwardZ * sa, dz = forwardZ * ca - forwardX * sa;
    flock.x = cam.x + dx * distance;
    flock.z = cam.z + dz * distance;
    const ground = world.terrain.height(flock.x, flock.z, false);
    // Aimed at the upper part of the frame (the train lives in the middle and below), well above the
    // land, and never so steeply overhead that a level or climbing camera loses them.
    camera.getWorldDirection(forward);
    const pitch = Math.asin(clamp(forward.y, -1, 1)), half = Math.tan((camera.fov * Math.PI) / 360);
    const aim = pitch + Math.atan(range(0.3, 0.7) * half);
    const wished = Math.max(ground + range(18, 30), cam.y + distance * Math.tan(clamp(aim, 0.05, 0.28)));
    // ... but never out of the top of the frame, unless the land itself leaves no choice.
    const roof = cam.y + distance * Math.tan(Math.max(0.05, pitch + Math.atan(0.76 * half)));
    flock.y = Math.max(ground + 13, Math.min(wished, roof));
    // Fly on a slant across the view and away into it, drifting back toward its middle (positive angles
    // are left of centre). Seen straight from the side a bird's wings point at the lens and it is only a
    // dash; from three quarters behind, the two beating wings show.
    const across = angle > 0 ? -1 : 1, away = range(0.8, 1.5);
    flock.heading = Math.atan2(across * forwardZ + away * forwardX + range(-0.25, 0.25),
      -across * forwardX + away * forwardZ + range(-0.25, 0.25));
    flock.turn = range(-0.02, 0.02);
    flock.active = true;
    flock.age = 0;
  }

  const forward = new THREE.Vector3();
  function viewDirection(camera) {
    camera.getWorldDirection(forward);
    const n = Math.hypot(forward.x, forward.z) || 1;
    return [forward.x / n, forward.z / n];
  }

  function scatter(frame) {
    const [fx, fz] = viewDirection(frame.camera);
    const count = wanted(tod.params.t);
    const slots = [[92, 0.17], [132, -0.13], [112, -0.3]];
    flocks.forEach((flock, i) => {
      flock.active = false;
      if (i >= count) return;
      const [d, a] = slots[i];
      place(flock, frame.camera, frame.cameraTrue, fx, fz, d * range(0.85, 1.2), a * range(0.8, 1.3));
    });
  }

  function update(frame) {
    const dt = frame.dt;
    const cam = frame.cameraTrue;
    const camera = frame.camera;
    const [fx, fz] = viewDirection(camera);
    const e = camera.matrixWorld.elements;
    camUp.value.set(e[4], e[5], e[6]);
    renderer.getDrawingBufferSize(buffer);
    pixel.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, buffer.y);
    surveyTrain(camera, frame.originZ);
    const count = wanted(tod.params.t);
    let n = 0;
    for (let f = 0; f < flocks.length; f++) {
      const flock = flocks[f];
      const dx = flock.x - cam.x, dz = flock.z - cam.z;
      const dist = Math.hypot(dx, dz);
      const ahead = dx * fx + dz * fz;
      if (!flock.active || dist > 720 || (ahead < -90 && dist > 220)) {
        flock.active = false;
        // Bring a new one in from just outside the frame, well away.
        if (f < count && dt > 0) place(flock, camera, cam, fx, fz, range(150, 250), (rand() < 0.5 ? -1 : 1) * range(0.48, 0.75));
        if (!flock.active) continue;
      }
      const kind = flock.kind;
      flock.age += dt;
      flock.heading += (flock.turn + 0.035 * Math.sin(flock.age * 0.21 + flock.wander)) * dt;
      const hx = Math.sin(flock.heading), hz = Math.cos(flock.heading);
      flock.x += hx * kind.speed * dt;
      flock.z += hz * kind.speed * dt;
      flock.y += Math.sin(flock.age * 0.37 + flock.wander) * 0.35 * dt;
      const t = flock.age + flock.wander;
      const loose = kind.vee ? 0.28 : 2.4;
      for (const bird of flock.birds) {
        if (n >= MAX_BIRDS) break;
        const ox = bird.ox + loose * Math.sin(t * 0.43 + bird.sway);
        const oy = bird.oy + loose * 0.45 * Math.sin(t * 0.77 + bird.sway * 1.7);
        const oz = bird.oz + loose * Math.sin(t * 0.31 + bird.sway * 2.9);
        // Stretches of beating, then a short glide on set wings.
        const cycle = Math.sin(t * 0.9 * bird.rate + bird.glidePhase) * 0.5 + Math.sin(t * 0.37 + bird.glidePhase * 3.1) * 0.5;
        const gliding = sstep(1 - kind.glide * 2.1, 1.12 - kind.glide * 2.1, cycle);
        bird.amp += ((1 - gliding) - bird.amp) * Math.min(1, dt * 7);
        bird.flap += dt * kind.beat * bird.rate * 6.2832 * (0.4 + 0.6 * bird.amp);
        const shoulder = lerp(0.16, 0.1 + 0.66 * Math.sin(bird.flap), bird.amp);
        const elbow = lerp(-0.1, 0.46 * Math.sin(bird.flap - 1.15), bird.amp);
        const sweep = lerp(0.16, Math.max(0, Math.cos(bird.flap)) * 0.34, bird.amp);
        const o = n * 4;
        aPos.array[o] = flock.x + hx * oz + hz * ox;
        // The body heaves against the wingbeat.
        aPos.array[o + 1] = flock.y + oy - Math.sin(bird.flap) * 0.055 * bird.amp;
        aPos.array[o + 2] = flock.z + hz * oz - hx * ox - frame.originZ;
        aPos.array[o + 3] = bird.span;
        aDir.array[o] = flock.heading + 0.09 * Math.sin(t * 0.61 + bird.sway);
        aDir.array[o + 1] = 0.05 * Math.sin(t * 0.77 + bird.sway * 1.7) - gliding * 0.05;
        aDir.array[o + 2] = clamp(0.28 * Math.sin(t * 0.43 + bird.sway + 1.2) * (kind.vee ? 0.25 : 1), -0.5, 0.5);
        aDir.array[o + 3] = bird.tint;
        aWing.array[o] = shoulder;
        aWing.array[o + 1] = elbow;
        aWing.array[o + 2] = sweep;
        point.set(aPos.array[o], aPos.array[o + 1], aPos.array[o + 2]).applyMatrix4(camera.matrixWorldInverse);
        let open = 1;
        if (point.z < 0) {
          point.applyMatrix4(camera.projectionMatrix);
          open = clearance(point.x * camera.aspect, point.y);
        }
        aWing.array[o + 3] = open;
        n++;
      }
    }
    geometry.instanceCount = n;
    mesh.visible = n > 0;
    for (const a of [aPos, aDir, aWing]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, Math.max(1, n) * 4);
      a.needsUpdate = true;
    }
    const night = sstep(0.45, 0.8, tod.params.t);
    skyTone.value.copy(tod.params.skyMid).multiplyScalar(lerp(0.09, 0.07, night));
    tone.value.setRGB(0.036, 0.03, 0.027).multiplyScalar(lerp(1, 0.45, night));
  }

  return {
    mesh,
    update,
    scatter,
    warmup(on) {
      if (!on) return;
      aPos.array.set([0, -500, 0, 1], 0);
      aPos.needsUpdate = true;
      aWing.array.set([0, 0, 0, 1], 0);
      aWing.needsUpdate = true;
      geometry.instanceCount = 1;
      mesh.visible = true;
    },
    get flocks() { return flocks; },
  };
}
