// The weight of the train on the line: the soft occlusion that gathers under anything heavy standing close
// to the ground. One ribbon in the track's own arc length lies just over the sleeper tops and down the
// ballast shoulders, so it follows every curve and gradient exactly, under every vehicle, and multiplies
// what is already there. How dark each point is comes from a profile baked once along the train (the
// bodies, a little more between the frames, and a tight patch under every wheel) and from its distance
// off the centre line. It costs one draw of about seven thousand triangles and two texture look-ups.
import * as THREE from 'three/webgpu';
import {
  attribute, texture, vec2, vec3, vec4, float, abs, mix, smoothstep, clamp, exp, length, positionWorld,
  cameraPosition,
} from 'three/tsl';
import { TENDER_AXLES } from './tender.js';
import { DRIVERS } from './loco.js';
import { DRIVER_RADIUS, BOGIE_WHEEL_RADIUS, TENDER_WHEEL_RADIUS, COACH_WHEEL_RADIUS } from './consist.js';
import { RAIL_CENTRE } from '../world/config.js';

// The ribbon's cross-section, [metres off the centre line, height from the rail head]. Over the sleepers
// it rides 25 to 35 mm clear of the timber, high enough by the rails to pass over their feet and clips
// instead of cutting through them. On the shoulders the trackway throws its ballast vertices sideways
// as well as up, so its facets can stand 12 cm above the mean slope: the ribbon clears them (it is faint
// out there), and it ends above the formation so that nothing of it is ever buried.
const SECTION = [
  [-2.9, -0.69], [-2.74, -0.625], [-2.45, -0.5], [-2.24, -0.385], [-2.02, -0.262], [-1.82, -0.176],
  [-1.55, -0.15], [-1.36, -0.128], [-1.24, -0.136], [-0.76, -0.136], [-0.3, -0.146], [0.3, -0.146],
  [0.76, -0.136], [1.24, -0.136], [1.36, -0.128], [1.55, -0.15], [1.82, -0.176], [2.02, -0.262],
  [2.24, -0.385], [2.45, -0.5], [2.74, -0.625], [2.9, -0.69],
];
const STEP = 0.8;                 // metres between rows
const LEAD = 3.5;                 // how far the ribbon runs on beyond either end of the train
const TEXELS = 2048;

/** Occlusion along the train: r = bodies, g = wheels, from LEAD metres ahead of the front buffer. */
function bakeProfile(consist) {
  const span = consist.length + LEAD * 2;
  const data = new Uint8Array(TEXELS * 4);
  const soft = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  // how far a body that runs from `from` to `to` (metres behind the front) shades the point u
  const cover = (u, from, to, spread) => soft(from - spread, from + spread, u) * (1 - soft(to - spread, to + spread, u));
  // axles as [metres behind the front buffer, wheel radius]
  const axles = [];
  for (const v of consist.vehicles) {
    const middle = v.front + v.length / 2;
    if (v.type === 'loco') {
      for (const z of DRIVERS) axles.push([middle - z, DRIVER_RADIUS]);
      for (const z of [4.92, 2.88]) axles.push([middle - z, BOGIE_WHEEL_RADIUS]);
    } else if (v.type === 'tender') {
      for (const z of TENDER_AXLES) axles.push([middle - z, TENDER_WHEEL_RADIUS]);
    } else {
      for (const pivot of [v.pivotFront, v.pivotRear]) {
        for (const dz of [1.2, -1.2]) axles.push([v.front + pivot - dz, COACH_WHEEL_RADIUS]);
      }
    }
  }
  for (let i = 0; i < TEXELS; i++) {
    const u = (i / (TEXELS - 1)) * span - LEAD;
    let body = 0;
    for (const v of consist.vehicles) {
      // the engine's frames and the bogies sit lowest; the middle of a coach is slung high and lets light in
      const whole = cover(u, v.front + 0.25, v.front + v.length - 0.25, 0.75);
      let low = 0;
      if (v.type === 'loco') low = cover(u, v.front + 0.9, v.front + v.length - 0.9, 0.9);
      else if (v.type === 'tender') low = cover(u, v.front + 0.6, v.front + v.length - 0.6, 0.7);
      else for (const pivot of [v.pivotFront, v.pivotRear]) low = Math.max(low, cover(u, v.front + pivot - 2.2, v.front + pivot + 2.2, 0.9));
      body = Math.max(body, whole * (0.74 + 0.26 * low));
    }
    // the couplings between vehicles are still well covered overhead
    for (let k = 1; k < consist.vehicles.length; k++) {
      const at = consist.vehicles[k].front;
      body = Math.max(body, 0.7 * cover(u, at - 1.1, at + 0.6, 0.5));
    }
    let wheel = 0;
    for (const [at, r] of axles) {
      const reach = 0.2 + r * 0.34;
      wheel += Math.exp(-(((u - at) / reach) ** 2));
    }
    data[i * 4] = Math.round(Math.min(1, body) * 255);
    data[i * 4 + 1] = Math.round(Math.min(1, wheel) * 255);
    data[i * 4 + 2] = 0;
    data[i * 4 + 3] = 255;
  }
  const map = new THREE.DataTexture(data, TEXELS, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
  map.generateMipmaps = false;
  map.needsUpdate = true;
  return { map, span };
}

export function createContactShadow(ctx) {
  const { world, consist, textures, LAYER, g } = ctx;
  const { track } = world;
  const { map, span } = bakeProfile(consist);

  const rows = Math.ceil(span / STEP) + 2;
  const cols = SECTION.length;
  const position = new Float32Array(rows * cols * 3);
  const along = new Float32Array(rows * cols * 2);      // arc length from the ribbon's first row, lateral
  const index = [];
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      const a = j * cols + i, b = a + 1, c = a + cols, d = c + 1;
      index.push(a, c, b, b, c, d);                      // faces up: +x is across, rows run toward +s
    }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      along[(j * cols + i) * 2] = j * STEP;
      along[(j * cols + i) * 2 + 1] = SECTION[i][0];
    }
  }
  const geometry = new THREE.BufferGeometry();
  const positionAttribute = new THREE.BufferAttribute(position, 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', positionAttribute);
  geometry.setAttribute('along', new THREE.BufferAttribute(along, 2));
  geometry.setIndex(index);

  const frontAt = g(0);           // arc length of the front buffer, measured from the first row
  const at = attribute('along', 'vec2');
  const u = frontAt.sub(at.x);    // metres behind the front buffer
  const baked = texture(map, vec2(u.add(LEAD).div(span), 0.5));
  const side = abs(at.y);
  const distance = length(positionWorld.sub(cameraPosition));
  // Close to, it stays gentle, so that it never reads as paint on the stones. Seen from far enough off to
  // take in a whole vehicle it deepens and its dark heart widens, so the weight under the train carries.
  const away = smoothstep(11, 38, distance);
  // full between the rails and out to the body's edge, then a long soft skirt over the shoulder
  const spread = smoothstep(2.88, mix(float(1.12), float(1.58), away), side);
  const body = baked.r.mul(spread.mul(spread).mul(0.4).add(spread.mul(0.6)));
  // under each wheel a tighter, darker patch hugging its rail
  const off = side.sub(RAIL_CENTRE + 0.05).div(0.34);
  const wheel = baked.g.mul(exp(off.mul(off).negate()));
  // broken up by grain fixed to the ground (a 4 m tile survives the floating origin), so it never reads as paint
  const grain = texture(textures.noise, positionWorld.xz.mul(0.25)).b.mul(0.34).add(0.83);
  // it multiplies the finished, already hazed colour, so it must be gone before the haze builds up
  const reach = smoothstep(520, 200, distance);
  const dark = clamp(body.mul(mix(float(0.69), float(0.86), away)).add(wheel.mul(mix(float(0.46), float(0.56), away))).mul(grain),
    0, 0.89).mul(reach);

  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  material.name = 'train-contact-shadow';
  material.fog = false;
  material.blending = THREE.CustomBlending;
  material.blendEquation = THREE.AddEquation;
  material.blendSrc = THREE.ZeroFactor;
  material.blendDst = THREE.SrcColorFactor;              // result = what is there x this colour
  material.blendEquationAlpha = THREE.AddEquation;
  material.blendSrcAlpha = THREE.ZeroFactor;
  material.blendDstAlpha = THREE.OneFactor;
  // a touch cooler than neutral, as shade under an open sky is
  material.colorNode = vec4(mix(vec3(1, 1, 1), vec3(0.09, 0.098, 0.122), dark), 1);

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'train-contact-shadow';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = -20;                                // the first thing over the solid world
  mesh.layers.set(LAYER.NO_REFLECT);

  // Rows sit on a grid fixed to the line, so they only need rewriting when the train has run one step on.
  const frameOut = {};
  const store = new Float64Array(rows * 3 + rows * 2);   // true x, y, z and side vector of each row
  const owner = new Int32Array(rows).fill(-2147483648);
  let first = null, anchorZ = 0;

  function rebuild(row0) {
    for (let j = 0; j < rows; j++) {
      const k = row0 + j;
      const slot = ((k % rows) + rows) % rows;
      if (owner[slot] === k) continue;
      owner[slot] = k;
      track.frameAt(k * STEP, frameOut);
      const o = slot * 5;
      store[o] = frameOut.x; store[o + 1] = frameOut.y; store[o + 2] = frameOut.z;
      store[o + 3] = frameOut.sx; store[o + 4] = frameOut.sz;
    }
    anchorZ = store[((row0 % rows) + rows) % rows * 5 + 2];
    for (let j = 0, p = 0; j < rows; j++) {
      const o = ((((row0 + j) % rows) + rows) % rows) * 5;
      const x = store[o], y = store[o + 1], z = store[o + 2] - anchorZ, sx = store[o + 3], sz = store[o + 4];
      for (let i = 0; i < cols; i++, p += 3) {
        const d = SECTION[i][0];
        position[p] = x + sx * d;
        position[p + 1] = y + SECTION[i][1];
        position[p + 2] = z + sz * d;
      }
    }
    positionAttribute.needsUpdate = true;
  }

  function update(frame) {
    const row0 = Math.floor((frame.sFront - consist.length - LEAD) / STEP);
    if (row0 !== first) {
      first = row0;
      rebuild(row0);
    }
    mesh.position.z = anchorZ - frame.originZ;
    frontAt.value = frame.sFront - row0 * STEP;
    // from the window seat there is nothing under the coach to be seen
    mesh.visible = !frame.interior;
  }

  return { mesh, update };
}
