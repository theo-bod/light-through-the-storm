// The planar mirror, and the choice of which water body gets it.
//
// Only one water body can own the reflection plane. Each frame the bodies are ranked by how much of the
// view they fill (solid angle of the visible sample points, with a terrain line-of-sight check), and the
// mirror is moved to the winner's level. When nothing is on screen the mirror is not rendered at all.
import * as THREE from 'three/webgpu';
import { reflector } from 'three/tsl';

const MIN_SOLID_ANGLE = 2.5e-4;   // steradians: smaller than this and the analytic sky is indistinguishable
const SIGHT_MEMORY = 24;          // frames one clear ray keeps a body "in sight"
const RAYS_PER_FRAME = 2;         // line-of-sight cost is spread evenly instead of spiking
const RAYS_ON_CUT = 20;
// Even steps (humps in a field are narrow), then denser at the far end where the near bank hides the water.
const SIGHT_STEPS = [...Array.from({ length: 30 }, (_, i) => (i + 1) / 33), 0.93, 0.945, 0.958, 0.97, 0.98, 0.99];
const FOG_FOLD = 0.8;             // see the note on haze in the mirrored pass

export function createReflection(ctx) {
  const { camera, LAYER, world } = ctx;
  const node = reflector({ resolutionScale: (window.jeepProfile==='phone')?0.35:0.5, bounces: false });
  node.target.rotateX(-Math.PI / 2);          // the mirror normal is the target's local +Z, i.e. world up
  node.target.position.set(0, -1000, 0);
  node.target.updateMatrixWorld(true);

  const base = node.reflector;
  base.getVirtualCamera(camera).layers.disable(LAYER.NO_REFLECT);   // skips water, grass, particles, interiors

  const state = { enabled: false, forced: false, renders: 0, allowed: true };
  const renderMirror = base.updateBefore.bind(base);
  // Haze in the mirrored pass: the virtual camera sits below the water, so the valley mist would be
  // integrated through a mirrored path that dips deep under it (and a high drone or viaduct view would get a
  // washed-out, brown mirror). Lowering the mist floor by most of the camera's height above the water for
  // just this pass makes the straight mirrored ray collect about as much haze as the real folded one.
  const mist = ctx.atmosphere.uniforms.valleyBase;
  let phoneTick = 0;
  base.updateBefore = (frame) => {
    if ((globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true) || frame.camera !== camera || !(state.forced || (state.enabled && state.allowed))) return undefined;
    if ((window.jeepProfile==='phone') && !state.forced && (phoneTick++ & 1)) return undefined;
    state.renders++;
    const floor = mist.value;
    mist.value = floor - FOG_FOLD * Math.max(0, camera.position.y - node.target.position.y) * (state.forced ? 0 : 1);
    try {
      return renderMirror(frame);
    } finally {
      mist.value = floor;
    }
  };

  const frustum = new THREE.Frustum();
  const viewProjection = new THREE.Matrix4();
  const box = new THREE.Box3();
  const seen = [];

  function setLevel(y) {
    if (node.target.position.y === y) return;
    node.target.position.y = y;
    node.target.updateMatrixWorld(true);
  }

  /** Can a few of the visible sample points really be seen past the ground? */
  function inSight(body, originZ, rays) {
    const from = camera.position;
    const total = seen.length;
    for (let r = 0; r < Math.min(rays, total); r++) {
      // A low-discrepancy walk through the visible samples, different every frame.
      body.cursor = (body.cursor + 0.618034) % 1;
      const i = seen[Math.floor(body.cursor * total)];
      const x = body.samples[i], z = body.samples[i + 1] + body.zRef - originZ;
      let clear = true;
      for (let k = 0; k < SIGHT_STEPS.length && clear; k++) {
        const t = SIGHT_STEPS[k];
        const px = from.x + (x - from.x) * t;
        const py = from.y + (body.level - from.y) * t;
        const pz = from.z + (z - from.z) * t;
        // Full detail: it is what the terrain mesh is built from (the cheap version is a metre off).
        if (world.terrain.height(px, pz + originZ) > py + 0.12) clear = false;
      }
      if (clear) return true;
    }
    return false;
  }

  /** Solid angle (steradians) the body fills on screen; 0 when it is out of view. */
  function measure(body, originZ) {
    const height = camera.position.y - body.level;
    if (height < 0.12) return 0;
    box.min.set(body.box[0], body.level - 0.1, body.box[1] - originZ);
    box.max.set(body.box[2], body.level + 0.1, body.box[3] - originZ);
    if (!frustum.intersectsBox(box)) return 0;
    const e = viewProjection.elements;
    const { samples } = body;
    const y = body.level;
    let sum = 0;
    seen.length = 0;
    for (let i = 0; i < samples.length; i += 2) {
      const x = samples[i], z = samples[i + 1] + body.zRef - originZ;
      const w = e[3] * x + e[7] * y + e[11] * z + e[15];
      if (w <= 0.05) continue;
      const cx = e[0] * x + e[4] * y + e[8] * z + e[12];
      const cy = e[1] * x + e[5] * y + e[9] * z + e[13];
      if (Math.abs(cx) > w * 1.08 || Math.abs(cy) > w * 1.08) continue;
      const dx = x - camera.position.x, dz = z - camera.position.z;
      const d2 = Math.max(dx * dx + dz * dz + height * height, 9);
      sum += (body.sampleArea * height) / (d2 * Math.sqrt(d2));
      if (Math.abs(cx) <= w * 1.01 && Math.abs(cy) <= w * 1.01) seen.push(i);
    }
    return sum;
  }

  return {
    node,
    state,
    setLevel,
    /** Returns the body that should own the mirror this frame, or null. */
    choose(bodies, frame, current, snap) { if((globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true)) return null;
      camera.updateMatrixWorld();
      viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(viewProjection, camera.coordinateSystem, camera.reversedDepth);
      let best = null, bestScore = 0;
      if (frame.tunnelFactor > 0.97) return null;
      for (const body of bodies) {
        if (!body.mesh) continue;
        let score = measure(body, frame.originZ);
        if (score < MIN_SOLID_ANGLE) { body.sight = 0; body.fresh = true; continue; }
        // Check thoroughly on a cut or when the body first enters the view, then a little every frame.
        if (inSight(body, frame.originZ, snap || body.fresh ? RAYS_ON_CUT : RAYS_PER_FRAME)) body.sight = SIGHT_MEMORY;
        else if (snap) body.sight = 0;
        else if (body.sight > 0) body.sight--;
        body.fresh = false;
        if (body.sight <= 0) continue;
        if (body === current) score *= 1.4;     // hysteresis: do not flicker between near-equal bodies
        if (score > bestScore) { best = body; bestScore = score; }
      }
      return best;
    },
  };
}
