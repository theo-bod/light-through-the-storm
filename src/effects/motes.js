// Dust hanging in the air of the camera coach. A mote only lights up where a shaft of low sun actually
// reaches it: for each one the shader looks back toward the sun and checks that the ray leaves through
// a window opening on that side, so the specks trace the same slanted shafts as the sun on the seats.
import * as THREE from 'three/webgpu';
import {
  vec3, vec4, float, attribute, positionGeometry, modelWorldMatrix, cameraViewMatrix, cameraProjectionMatrix,
  cameraPosition, varying, sin, abs, dot, normalize, max, pow, smoothstep, saturate, select, clamp, round,
  length, time, mix,
} from 'three/tsl';
import { COACH, CAMERA_COACH } from '../train/consist.js';
import { mulberry32 } from '../core/rng.js';
import { lerp, smoothstep as sstep } from '../core/math.js';

const COUNT = 2200;

export function createMotes({ ctx }) {
  const { scene, LAYER, g, consist, atmosphere, renderer, camera } = ctx;
  const rand = mulberry32(99);
  const data = new Float32Array(COUNT * 4);
  for (let i = 0; i < COUNT; i++) {
    data[i * 4] = (rand() * 2 - 1) * (COACH.innerHalf - 0.05);
    data[i * 4 + 1] = COACH.floorY + 0.25 + rand() * (COACH.cantrailY - COACH.floorY - 0.3);
    data[i * 4 + 2] = (rand() * 2 - 1) * 5.2;
    data[i * 4 + 3] = rand() * 1000;
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.setAttribute('mote', new THREE.InstancedBufferAttribute(data, 4));
  geometry.instanceCount = COUNT;

  const sunLocal = g(new THREE.Vector3(0.6, 0.2, 0.7));   // toward the sun, in the coach's own frame
  const colour = g(new THREE.Color(1, 0.75, 0.45));
  const pixel = g(0.001);                                 // size of one pixel at one metre
  const eyeLocal = g(new THREE.Vector3(0.6, 2.5, 1));     // the camera, in the coach's own frame
  const shield = g(new THREE.Vector2(0.86, -1e3));        // the armchair in front of the lens: x, plane of its back

  const mote = attribute('mote', 'vec4');
  const seed = mote.w;
  // Slow, aimless convection; each speck keeps its own rhythm.
  const drift = vec3(
    sin(time.mul(0.11).add(seed)).mul(0.1).add(sin(time.mul(0.43).add(seed.mul(1.7))).mul(0.018)),
    sin(time.mul(0.083).add(seed.mul(2.3))).mul(0.085).add(sin(time.mul(0.37).add(seed.mul(3.1))).mul(0.014)),
    sin(time.mul(0.097).add(seed.mul(4.1))).mul(0.12).add(sin(time.mul(0.51).add(seed.mul(5.3))).mul(0.018)),
  );
  const home = mote.xyz.add(drift);

  // Follow the sun ray to the wall on the sunny side and test it against the window openings.
  const wallX = select(sunLocal.x.greaterThan(0), float(COACH.innerHalf), float(-COACH.innerHalf));
  const reach = wallX.sub(home.x).div(select(abs(sunLocal.x).lessThan(0.05), float(0.05), sunLocal.x));
  const exit = home.add(sunLocal.mul(reach));
  const pitch = COACH.windowCentres[1] - COACH.windowCentres[0];
  const first = COACH.windowCentres[0];
  const index = clamp(round(exit.z.sub(first).div(pitch)), 0, COACH.windowCentres.length - 1);
  const offset = abs(exit.z.sub(index.mul(pitch).add(first)));
  const inWidth = smoothstep(COACH.windowWidth / 2 + 0.03, COACH.windowWidth / 2 - 0.05, offset);
  const inHeight = smoothstep(COACH.sillY - 0.02, COACH.sillY + 0.05, exit.y)
    .mul(smoothstep(COACH.headY + 0.02, COACH.headY - 0.05, exit.y));
  const beam = inWidth.mul(inHeight).mul(smoothstep(0.0, 0.1, reach));

  const worldCentre = modelWorldMatrix.mul(vec4(home, 1)).xyz;
  const viewCentre = cameraViewMatrix.mul(vec4(worldCentre, 1)).xyz;
  const depth = max(viewCentre.z.negate(), 0.05);
  // A few millimetres across, but never thinner than about a pixel: energy is kept by dimming.
  const trueSize = float(0.0017).add(pow(saturate(sin(seed.mul(12.9)).mul(0.5).add(0.5)), 4).mul(0.0022));
  const size = max(trueSize, depth.mul(pixel).mul(0.9));
  const coverage = saturate(trueSize.div(size)).pow(1.7);
  const corner = positionGeometry.xy;

  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  material.fog = false;
  material.vertexNode = cameraProjectionMatrix.mul(vec4(viewCentre.add(vec3(corner.mul(size), 0)), 1));

  // Forward scatter: dust blazes when you look toward the light, and is nearly invisible with it behind.
  const sunWorld = atmosphere.uniforms.lightDir;
  const toward = max(dot(normalize(worldCentre.sub(cameraPosition)), sunWorld), 0);
  const phase = float(0.22).add(pow(toward, 3).mul(1.5));
  // Flat flakes turning over in the beam: each one winks.
  const wink = pow(saturate(sin(time.mul(sin(seed.mul(7.7)).mul(0.9).add(1.6)).add(seed.mul(3.7))).mul(0.5).add(0.5)), 3).mul(0.85).add(0.15);
  const near = smoothstep(0.12, 0.45, depth);
  const far = smoothstep(7.0, 3.0, depth);
  // A single bright speck on the dark velvet of the chair facing the lens reads as a fault in the
  // picture, so anything that would be seen against that chair back stays very faint.
  const span = home.z.sub(eyeLocal.z);
  const reachBack = shield.y.sub(eyeLocal.z).div(select(abs(span).lessThan(0.001), float(0.001), span));
  const onBack = eyeLocal.add(home.sub(eyeLocal).mul(reachBack));
  const overChair = smoothstep(0.5, 0.38, abs(onBack.x.sub(shield.x)))
    .mul(smoothstep(COACH.floorY + 0.24, COACH.floorY + 0.36, onBack.y))
    .mul(smoothstep(COACH.floorY + 1.3, COACH.floorY + 1.18, onBack.y))
    .mul(smoothstep(0.7, 0.95, reachBack));
  // Low in the car, over seats and carpet, every mote is kept a little quieter.
  const low = mix(float(0.46), float(1), smoothstep(COACH.sillY - 0.45, COACH.sillY + 0.05, home.y));
  const strength = varying(beam.mul(0.72).add(0.006).mul(phase).mul(wink).mul(coverage).mul(near).mul(far)
    .mul(low).mul(float(1).sub(overChair.mul(0.93))), 'vMote');
  const vCorner = varying(corner, 'vMoteCorner');
  const disc = smoothstep(1.0, 0.15, length(vCorner));
  material.colorNode = vec4(colour.mul(strength), disc);

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'motes';
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 22;
  mesh.layers.set(LAYER.NO_REFLECT);
  mesh.visible = false;
  scene.add(mesh);

  const inverse = new THREE.Quaternion();
  const buffer = new THREE.Vector2();
  const look = new THREE.Vector3();

  /** Picks the armchair whose back the lens looks at most directly (both framings, any bay). */
  function aimShield() {
    camera.getWorldDirection(look).applyQuaternion(inverse);
    const eye = eyeLocal.value;
    let best = 0.8;                                       // cosine: nothing further off the axis counts
    shield.value.set(0, -1e3);
    for (let side = -1; side <= 1; side += 2) {
      for (let i = 0; i < COACH.windowCentres.length; i++) {
        for (let end = -1; end <= 1; end += 2) {
          // chairs stand either side of each table, their backs on the far side from it
          const x = side * COACH.seatCentreX, back = COACH.windowCentres[i] + end * (COACH.seatOffsetZ + 0.2);
          if ((eye.z - back) * end > 0) continue;         // we would be looking at its rear
          const dx = x - eye.x, dy = COACH.floorY + 0.8 - eye.y, dz = back - eye.z;
          const dist = Math.hypot(dx, dy, dz);
          if (dist < 1 || dist > 3.8) continue;
          const cos = (dx * look.x + dy * look.y + dz * look.z) / dist;
          if (cos > best) { best = cos; shield.value.set(x, back); }
        }
      }
    }
  }

  let boost = 1;
  return {
    mesh,
    set boost(v) { boost = v; },          // tools only: exaggerate the motes to check the sun shafts
    update(frame, params) {
      const sunUp = sstep(-0.5, 2.5, params.sunElevation);
      mesh.visible = frame.interior && sunUp > 0.01 && frame.tunnelFactor < 0.9;
      if (!mesh.visible) return;
      const coach = consist.vehicles[CAMERA_COACH];
      mesh.position.set(coach.position.x, coach.position.y, coach.position.z - frame.originZ);
      mesh.quaternion.copy(coach.quaternion);
      inverse.copy(coach.quaternion).invert();
      sunLocal.value.copy(atmosphere.uniforms.lightDir.value).applyQuaternion(inverse);
      eyeLocal.value.copy(frame.cameraTrue).sub(coach.position).applyQuaternion(inverse);
      aimShield();
      colour.value.copy(params.sunColor)
        .multiplyScalar(boost * params.sunIntensity * lerp(0.2, 0.28, sstep(0.2, 0.46, params.t)) * sunUp * (1 - frame.tunnelFactor));
      renderer.getDrawingBufferSize(buffer);
      pixel.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, buffer.y);
    },
    warmup(on) { mesh.visible = on; },
  };
}
