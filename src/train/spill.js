// The light the carriage windows throw on to the ballast after dark. No real lamps: five additive sheets,
// one per coach (one draw), laid just over the ballast shoulders, with a soft bright patch under each window.
import * as THREE from 'three/webgpu';
import {
  uniform, vec3, vec4, float, abs, floor, exp, smoothstep, texture, positionGeometry, positionWorld,
} from 'three/tsl';

// ballast shoulder, as [metres from the track centre, height relative to the rail head]
const SHOULDER = [[1.38, -0.195], [1.6, -0.228], [1.82, -0.262], [2.03, -0.381], [2.24, -0.5], [2.49, -0.621], [2.74, -0.742], [3.0, -0.807], [3.25, -0.87]];
// Clear of the lumps in the ballast surface: further out the trackway throws its vertices sideways too,
// so its facets stand higher above the mean slope there (a sheet lifted less showed dark holes).
const liftAt = (d) => 0.05 + 0.068 * Math.max(0, Math.min(1, (d - 1.65) / 0.4));
const HALF_LENGTH = 9.6, SEGMENTS = 48;

export function createWindowSpill(ctx, coaches) {
  const { textures, LAYER } = ctx;
  const position = [], index = [];
  for (const s of [1, -1]) {
    const base = position.length / 3;
    for (let j = 0; j <= SEGMENTS; j++) {
      const z = -HALF_LENGTH + (2 * HALF_LENGTH * j) / SEGMENTS;
      for (const [d, y] of SHOULDER) position.push(s * d, y + liftAt(d), z);
    }
    const row = SHOULDER.length;
    for (let j = 0; j < SEGMENTS; j++) {
      for (let i = 0; i < row - 1; i++) {
        const a = base + j * row + i, b = a + 1, c = a + row, e = c + 1;
        if (s > 0) index.push(a, c, b, b, c, e);
        else index.push(a, b, c, b, e, c);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);

  const strength = uniform(0).onObjectUpdate(({ object }) => object.userData.spill ?? 0);
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  material.name = 'train-window-spill';
  material.fog = false;
  {
    const P = positionGeometry;
    const d = abs(P.x);
    const zr = abs(P.z.sub(floor(P.z.div(2.1).add(0.5)).mul(2.1)));
    const spread = d.sub(1.38).mul(0.24).add(0.42);       // each window's pool widens as it travels out
    const band = smoothstep(spread.add(0.42), spread.sub(0.32), zr);
    const saloon = smoothstep(8.4, 6.9, abs(P.z));
    const reach = smoothstep(1.38, 1.78, d).mul(exp(d.sub(1.78).mul(-2.1))).mul(smoothstep(2.9, 2.2, d));
    // lightly broken up by grain fixed to the ground (a 4 m tile survives the floating origin)
    const grain = texture(textures.noise, positionWorld.xz.mul(0.25)).b.mul(0.7).add(0.65);
    const amount = saloon.mul(band.mul(0.62).add(0.26)).mul(reach).mul(grain).mul(strength);
    material.colorNode = vec4(vec3(1.0, 0.6, 0.27).mul(amount).mul(float(0.046)), 1);
  }

  const mesh = new THREE.InstancedMesh(geometry, material, coaches.length);
  mesh.name = 'coach-window-spill';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  mesh.layers.set(LAYER.NO_REFLECT);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.userData.spill = 0;

  const matrix = new THREE.Matrix4(), one = new THREE.Vector3(1, 1, 1), none = new THREE.Vector3(0, 0, 0);

  function update(frame, states, groups) {
    let sum = 0;
    for (let k = 0; k < coaches.length; k++) {
      const i = coaches[k];
      // nothing to light on a viaduct: the shoulder would hang in the air beyond the parapet
      matrix.compose(groups[i].position, groups[i].quaternion, states[i].onBridge ? none : one);
      mesh.setMatrixAt(k, matrix);
      sum += states[i].lamps;
    }
    const lamps = sum / coaches.length;
    const level = Math.max(0, Math.min(1, (lamps - 0.35) / 0.6));
    mesh.userData.spill = level;
    // Coaches light their lamps inside a bore even by day, but the pools only show where it is dark to the eye:
    // after dusk, or with the camera itself in the tunnel. Seen into a mouth from daylight they read as planks.
    mesh.visible = level > 0.004 && !frame.interior && (frame.params.lamps > 0.35 || frame.tunnelFactor > 0.5);
    if (mesh.visible) mesh.instanceMatrix.needsUpdate = true;
  }

  return { mesh, update };
}
