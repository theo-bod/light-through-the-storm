// Water: lakes, rivers and the valley rivers under the viaducts. One shared material, one planar mirror.
import * as THREE from 'three/webgpu';
import { createRippleTexture } from './ripples.js';
import { createWaterMaterial, LAYERS, FLOW_PERIOD } from './material.js';
import { createReflection } from './reflection.js';
import { buildWaterGeometry } from './geometry.js';

const BUILD_BUDGET_MS = 1.4;   // CPU time per frame spent turning new water data into meshes

const fract = (v) => v - Math.floor(v);

export async function create(ctx) {
  const { scene, origin, world, LAYER, g } = ctx;

  const uniforms = {
    drift: LAYERS.map(() => g(new THREE.Vector2())),
    flowPhase: g(new THREE.Vector2(0, 0.5)),
    windA: g(new THREE.Vector2()),
    windB: g(new THREE.Vector2()),
    windC: g(new THREE.Vector2()),
    twinkle: g(0),
  };
  const ripples = createRippleTexture();
  const reflection = createReflection(ctx);
  const material = createWaterMaterial({ ctx, ripples, reflection, uniforms });

  function createMesh(geometry) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'water';
    mesh.layers.set(LAYER.NO_REFLECT);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = -2;          // drawn before smoke and other transparent things above it
    mesh.matrixAutoUpdate = false;
    mesh.userData.planar = 0;
    return mesh;
  }

  function toGeometry(data, zRef, level) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(data.position, 3));
    geometry.setAttribute('aWater', new THREE.BufferAttribute(data.water, 4));
    geometry.setAttribute('aFade', new THREE.BufferAttribute(data.fade, 1));
    geometry.setIndex(new THREE.BufferAttribute(data.indices, 1));
    geometry.boundingBox = new THREE.Box3(
      new THREE.Vector3(data.box[0], level - 0.1, data.box[1] - zRef),
      new THREE.Vector3(data.box[2], level + 0.1, data.box[3] - zRef),
    );
    geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
    return geometry;
  }

  // A tiny, never-disposed water mesh keeps the pipeline alive between lakes and warms it up at load.
  const keeperGeometry = toGeometry({
    position: new Float32Array([0, 0, 0, 0, 0, 1, 1, 0, 0]),
    water: new Float32Array([1, 0.25, 0.1, -0.2, 1, 0.25, 0.1, -0.2, 1, 0.25, 0.1, -0.2]),
    fade: new Float32Array([1, 1, 1]),
    indices: new Uint32Array([0, 1, 2]),
    box: [0, 0, 1, 1],
  }, 0, 0);
  const keeper = createMesh(keeperGeometry);
  keeper.name = 'water-keeper';
  keeper.visible = false;
  keeper.updateMatrix();
  scene.add(keeper);

  const bodies = new Map();   // segment index -> { level, zRef, job, mesh, samples, ... }
  const pending = [];
  let primary = null;
  let fade = 0;
  let snap = true;
  let enabled = true;
  const stats = { builtMs: 0, maxSliceMs: 0, vertices: 0, triangles: 0 };

  function finish(body, data) {
    if (data.indices.length === 0) return;
    const mesh = createMesh(toGeometry(data, body.zRef, body.level));
    mesh.visible = enabled;
    origin.anchor(mesh, body.zRef);
    scene.add(mesh);
    body.mesh = mesh;
    body.samples = data.samples;
    body.sampleArea = data.sampleArea;
    body.box = data.box;
    body.vertices = data.position.length / 3;
    body.triangles = data.indices.length / 3;
  }

  /** Advances queued mesh builds, nearest first, until the time budget is spent. */
  function build(focusZ, budget) {
    if (!pending.length) return;
    const start = performance.now();
    if (pending.length > 1) pending.sort((a, b) => Math.abs(a.zRef - focusZ) - Math.abs(b.zRef - focusZ));
    while (pending.length) {
      const body = pending[0];
      let step;
      try {
        step = body.job.next();
      } catch (error) {
        console.error(`[water] segment ${body.index}: ${error.stack || error.message}`);
        pending.shift();
        continue;
      }
      if (step.done) {
        pending.shift();
        body.job = null;
        finish(body, step.value);
      }
      if (performance.now() - start >= budget) break;
    }
    const spent = performance.now() - start;
    stats.builtMs += spent;
    if (budget !== Infinity) stats.maxSliceMs = Math.max(stats.maxSliceMs, spent);
  }

  function animate(time) {
    LAYERS.forEach((layer, index) => {
      const [vx, vz] = layer.wind;
      uniforms.drift[index].value.set(
        fract(((layer.a * vx + layer.b * vz) / layer.size) * time),
        fract(((layer.a * vz - layer.b * vx) / layer.size) * time),
      );
    });
    uniforms.flowPhase.value.set(fract(time / (FLOW_PERIOD * 2)), fract(time / (FLOW_PERIOD * 2) + 0.5));
    // Gusts cross the water at a walking pace.
    uniforms.windA.value.set(fract(time * 0.0019), fract(time * 0.00045));
    uniforms.windB.value.set(fract(time * 0.0031), fract(time * 0.0016));
    uniforms.windC.value.set(fract(time * 0.0072), fract(-time * 0.0043));
    uniforms.twinkle.value = (time * 7) % 4096;
  }

  function mirror(frame) {
    const next = enabled ? reflection.choose(bodies.values(), frame, primary, snap) : null;
    if (next && next !== primary) {
      if (primary?.mesh) primary.mesh.userData.planar = 0;
      primary = next;
      fade = snap ? 1 : 0;
    }
    reflection.state.enabled = !!next;
    if (next) {
      fade = snap ? 1 : Math.min(1, fade + Math.max(frame.dt, 1 / 120) / 0.45);
      reflection.setLevel(next.level);
      next.mesh.userData.planar = reflection.state.allowed ? fade : 0;
    } else if (primary?.mesh) {
      primary.mesh.userData.planar = 0;
    }
    snap = false;
  }

  return {
    addSegment(seg, water) {
      if (!water || bodies.has(seg.index)) return;
      const body = {
        index: seg.index, type: water.type, level: water.level, zRef: water.zRef,
        job: buildWaterGeometry(world, water), mesh: null, samples: null, sight: 0, fresh: true, cursor: 0,
      };
      bodies.set(seg.index, body);
      pending.push(body);
    },
    removeSegment(seg) {
      const body = bodies.get(seg.index);
      if (!body) return;
      bodies.delete(seg.index);
      const queued = pending.indexOf(body);
      if (queued >= 0) pending.splice(queued, 1);
      if (primary === body) primary = null;
      if (body.mesh) {
        origin.release(body.mesh);
        scene.remove(body.mesh);
        body.mesh.geometry.dispose();
        body.mesh.dispose();
        body.mesh = null;
      }
    },
    update(frame) {
      animate(frame.time);
      build(frame.cameraTrue.z, BUILD_BUDGET_MS);
      mirror(frame);
    },
    onJump(frame) {
      // The view just cut somewhere else: everything near it must be there on this frame.
      build(frame.cameraTrue.z, Infinity);
      snap = true;
    },
    onCut() { snap = true; },
    warmup(on) {
      keeper.visible = on;
      keeper.userData.planar = on ? 1 : 0;
      reflection.state.forced = on;
      if (on) reflection.setLevel(-1000);   // far below the camera, so the mirror is sure to render
      snap = true;
    },
    /** For tools: toggle water or just the mirror to measure their cost, and inspect state. */
    debug: {
      material,
      setEnabled(on) {
        enabled = on;
        for (const body of bodies.values()) if (body.mesh) body.mesh.visible = on;
        snap = true;
      },
      setMirror(on) { reflection.state.allowed = on; snap = true; },
      info() {
        return {
          renders: reflection.state.renders,
          mirrorOn: reflection.state.enabled,
          primary: primary ? `${primary.type} ${primary.index}` : null,
          pending: pending.length,
          buildMs: Math.round(stats.builtMs),
          maxSliceMs: Math.round(stats.maxSliceMs * 10) / 10,
          bodies: [...bodies.values()].map((b) => ({
            id: `${b.type} ${b.index}`, level: Math.round(b.level * 10) / 10, vertices: b.vertices ?? 0,
            triangles: b.triangles ?? 0, planar: b.mesh?.userData.planar ?? 0, sight: b.sight > 0,
          })),
        };
      },
    },
  };
}
