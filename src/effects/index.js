// Steam, smoke and the small living things: the engine's plume, birds over the country and dust in
// the sunbeams of the camera coach.
import { Vector3 } from 'three/webgpu';
import { viewportDepthTexture } from 'three/tsl';
import { bakePuffAtlas } from './puff-atlas.js';
import { createNoise3D } from './noise3d.js';
import { createSmokeRender } from './smoke-material.js';
import { createField } from './field.js';
import { createGroundShadow } from './ground-shadow.js';
import { createPlume, CAPACITY } from './plume.js';
import { lightSmoke } from './lighting.js';
import { createBirds } from './birds.js';
import { createMotes } from './motes.js';

export async function create(ctx) {
  const { renderer, camera, atmosphere, tod, world, consist } = ctx;

  const t0 = performance.now();
  const atlas = await bakePuffAtlas(renderer);
  const t1 = performance.now();
  const noise3d = createNoise3D();
  console.log(`[ride] effects: puff atlas ${(t1 - t0).toFixed(0)} ms, noise volume ${(performance.now() - t1).toFixed(0)} ms`);

  const field = createField();
  const sceneDepth = viewportDepthTexture();   // one shared depth copy for this module
  const smoke = createSmokeRender({ capacity: CAPACITY, atlas, noise3d, field, sceneDepth, ctx });
  const plume = createPlume({ world, consist });
  const shadow = createGroundShadow({ plume, world, sceneDepth, ctx });
  const birds = createBirds({ ctx });
  const motes = createMotes({ ctx });

  let cpuMs = 0, jumpMs = 0;
  let snap = true;
  let hidden = false;           // tools only: A/B the GPU cost

  // Where the sun falls on screen, for the shader's march toward it. When it is behind the camera the
  // forward-scatter terms are zero anyway, so any stable direction (straight up) will do.
  const ahead = new Vector3(), sunPoint = new Vector3();
  function placeSun(u) {
    camera.getWorldDirection(ahead);
    const light = u.lightDir.value;
    if (ahead.dot(light) > 0.15) {
      sunPoint.copy(light).multiplyScalar(1000).add(camera.position).project(camera);
      u.sunScreen.value.set(sunPoint.x * 0.5 + 0.5, 0.5 - sunPoint.y * 0.5, camera.aspect);
    } else u.sunScreen.value.set(0.5, -4, camera.aspect);
  }

  const wrap = (v) => v - Math.floor(v);

  function drawSmoke(frame) {
    const u = smoke.uniforms;
    camera.updateMatrixWorld();
    const e = camera.matrixWorld.elements;
    u.camRight.value.set(e[0], e[1], e[2]);
    u.camUp.value.set(e[4], e[5], e[6]);
    // The tearing noise is fixed to the air: it drifts with the breeze and rises with the steam.
    u.drift.value.set(wrap(-frame.time * 0.045), wrap(-frame.time * 0.062), wrap(frame.time * 0.036));
    u.driftBroad.value.set(wrap(-frame.time * 0.0255), wrap(-frame.time * 0.034), wrap(frame.time * 0.021));
    lightSmoke(u, tod.params, atmosphere);
    // As the engine breaks out of a bore the shot opens the eye wide (frame.dazzle: its extra exposure,
    // 0 elsewhere). Steam is then the brightest thing in frame and would burn out to a flat white shape:
    // it takes back about half of that, so that it glows and still shows its billows.
    const held = 1 / (1 + (frame.dazzle ?? 0) * 0.55);
    u.sun.value.multiplyScalar(held); u.sky.value.multiplyScalar(held); u.side.value.multiplyScalar(held);
    u.ground.value.multiplyScalar(held); u.rim.value.multiplyScalar(held);
    placeSun(u);
    const mouth = frame.tunnelFactor * (1 - 0.8 * tod.params.lamps);
    u.portal.value.setRGB(1.0, 0.82, 0.58).multiplyScalar(0.6 * mouth);
    u.rim.value.multiplyScalar(1 - 0.85 * frame.tunnelFactor);   // no sun reaches round the plume in the bore
    u.ahead.value.copy(consist.vehicles[0].forward);

    plume.probeSun(atmosphere.uniforms.lightDir.value, frame.dt > 0 ? 1 - Math.exp(-frame.dt * 3) : snap ? 1 : 0);
    snap = false;
    plume.evaluate(frame, tod.params.lamps);
    u.heft.value = plume.aerial;
    plume.shade(atmosphere.uniforms.lightDir.value);
    const drawn = plume.write(frame, camera, smoke.buffers);
    field.splat(plume.drawList, camera, frame);
    shadow.update(frame, tod.params, atmosphere.uniforms.lightDir.value, !hidden);
    smoke.commit(hidden ? 0 : drawn);
  }

  return {
    update(frame) {
      const start = performance.now();
      plume.advance(frame);
      drawSmoke(frame);
      birds.update(frame);
      motes.update(frame, tod.params);
      if (hidden) { birds.mesh.visible = false; motes.mesh.visible = false; }
      cpuMs = cpuMs * 0.95 + (performance.now() - start) * 0.05;
    },
    onJump(frame) {
      const start = performance.now();
      plume.reset(frame);
      jumpMs = performance.now() - start;
      birds.scatter(frame);
      snap = true;
    },
    warmup(on) {
      birds.warmup(on);
      motes.warmup(on);
      shadow.warmup(on);
      if (!on) return;
      const b = smoke.buffers;
      b.pos.array.set([0, -500, 0, 1], 0);
      b.sprite.array.set([0, 0, 0, 0], 0);
      b.light.array.set([1, 1, 1, 0], 0);
      b.shape.array.set([1, 0, 0, 0], 0);
      b.macro.array.set([0, 0, 0, 0], 0);
      smoke.commit(1);
    },
    // tools only
    debug: {
      atlas,
      field,
      plume,
      get cpuMs() { return cpuMs; },
      get jumpMs() { return jumpMs; },
      set hidden(v) { hidden = v; },
      get puffs() { return plume.aliveCount; },
      get drawn() { return smoke.mesh.geometry.instanceCount; },
      mesh: smoke.mesh,
      shadow,
      birds,
      motes,
    },
  };
}
