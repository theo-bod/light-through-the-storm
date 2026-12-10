// The plume's soft shadow on the land. The map that gives the steam its self-shadow already holds, for
// every ray toward the sun, how much steam stands on it, so the ground only has to look itself up. A
// single box is drawn just before the steam; each of its pixels rebuilds the surface behind it from the
// scene depth (the copy the soft particles use anyway), projects it into that map and multiplies the
// finished colour down toward the cool light of open shade.
import * as THREE from 'three/webgpu';
import {
  vec2, vec3, vec4, float, texture, screenUV, positionWorld, positionView, cameraPosition, cameraNear, cameraFar,
  perspectiveDepthToViewZ, dot, exp, mix, smoothstep, saturate, length,
} from 'three/tsl';
import { smoothstep as sstep } from '../core/math.js';

const HEIGHT_SPAN = 64, HEIGHT_FLOOR = 24;   // occluder heights are stored as (h + FLOOR) / SPAN

export function createGroundShadow({ plume, world, sceneDepth, ctx }) {
  const { scene, LAYER, g } = ctx;
  const map = plume.sunMap;
  const N = map.size;
  const data = new Uint8Array(N * N * 4);
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;

  const uRef = g(new THREE.Vector3());     // origin of the map, render coordinates
  const uE1 = g(new THREE.Vector3(1, 0, 0));
  const uE2 = g(new THREE.Vector3(0, 1, 0));
  const uWin = g(new THREE.Vector3(0, 0, 1));   // umin, vmin, 1 / cell
  const uStrength = g(0);
  const uTint = g(new THREE.Color(0.46, 0.5, 0.63));   // what is left of the light in the plume's shade
  const uNear = g(-8);                                 // inside a coach, nothing within arm's reach is touched

  const sceneZ = perspectiveDepthToViewZ(sceneDepth.r, cameraNear, cameraFar);
  const surface = cameraPosition.add(positionWorld.sub(cameraPosition).mul(sceneZ.div(positionView.z.min(-0.01))));
  const d = surface.sub(uRef);
  const at = vec2(dot(d, uE1).sub(uWin.x), dot(d, uE2).sub(uWin.y)).mul(uWin.z).add(1.5).div(N);
  const cover = texture(tex, at);
  const inside = smoothstep(0.0, 0.04, at.x).mul(smoothstep(1.0, 0.96, at.x))
    .mul(smoothstep(0.0, 0.04, at.y)).mul(smoothstep(1.0, 0.96, at.y));
  // Only what lies well below the steam can be in its shadow.
  const occluder = cover.g.mul(HEIGHT_SPAN).sub(HEIGHT_FLOOR);
  const below = smoothstep(1.2, 4.0, occluder.sub(d.y));
  const reach = length(surface.sub(cameraPosition));
  // This multiplies the finished, already fogged colour, so it has to be gone before the haze builds up:
  // further out it punched black shapes into hazy treetops (seen from the viaduct viewpoint).
  const near = smoothstep(240, 120, reach)
    .mul(smoothstep(uNear, uNear.add(5), reach));
  const opacity = cover.r.mul(3);
  const amount = saturate(float(1).sub(exp(opacity.mul(-2.4))).mul(inside).mul(below).mul(near).mul(uStrength));

  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, depthTest: false, side: THREE.BackSide });
  material.fog = false;
  material.blending = THREE.CustomBlending;
  material.blendEquation = THREE.AddEquation;
  material.blendSrc = THREE.ZeroFactor;
  material.blendDst = THREE.SrcColorFactor;           // result = scene colour x this colour
  material.blendEquationAlpha = THREE.AddEquation;
  material.blendSrcAlpha = THREE.ZeroFactor;
  material.blendDstAlpha = THREE.OneFactor;
  material.colorNode = vec4(mix(vec3(1), uTint, amount), 1);

  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
  mesh.name = 'steam-shadow';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 19;                               // after the solid world, before the steam
  mesh.layers.set(LAYER.NO_REFLECT);
  mesh.visible = false;
  scene.add(mesh);

  function update(frame, params, lightDir, enabled) {
    // A sun on the horizon smears the shadow out to nothing, and in a tunnel there is no sun at all.
    const strength = sstep(2.2, 7.5, params.sunElevation) * (1 - frame.tunnelFactor);
    const list = plume.drawList;
    mesh.visible = enabled && map.valid && strength > 0.01 && !frame.trainInTunnel && list.length > 8;
    if (!mesh.visible) return;
    uNear.value = frame.interior ? 6 : -8;
    uStrength.value = 0.92 * strength;
    uRef.value.set(map.ref[0], map.ref[1], map.ref[2] - frame.originZ);
    uE1.value.set(map.e1[0], map.e1[1], map.e1[2]);
    uE2.value.set(map.e2[0], map.e2[1], map.e2[2]);
    uWin.value.set(map.umin, map.vmin, 1 / map.cell);

    const grid = map.data, height = map.height;
    for (let k = 0, o = 0; k < N * N; k++, o += 4) {
      const t = grid[k];
      const a = t * (255 / 3);
      data[o] = a > 255 ? 255 : a;
      const h = t > 1e-4 ? height[k] / t : 0;
      const b = ((h + HEIGHT_FLOOR) / HEIGHT_SPAN) * 255;
      data[o + 1] = b < 0 ? 0 : b > 255 ? 255 : b;
    }
    tex.needsUpdate = true;

    // A box around the ground the shadow can land on: where each puff's ray from the sun passes from a
    // little above the rails to a little below them. It is frustum culled, so a view that the shadow
    // misses pays nothing for it.
    const rise = Math.max(lightDir.y, 0.05);
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let i = 0; i < list.length; i += 3) {
      const p = list[i];
      const rail = world.track.Y(p.pz);
      const low = rail - 7, high = Math.max(low + 1, Math.min(rail + 3.5, p.py - 1.2));
      const m = p.r + 3;
      for (let end = 0; end < 2; end++) {
        const y = end ? high : low;
        const fall = Math.min(Math.max(0, p.py - y) / rise, 140);
        const gx = p.px - lightDir.x * fall, gz = p.pz - lightDir.z * fall;
        if (gx - m < x0) x0 = gx - m;
        if (gx + m > x1) x1 = gx + m;
        if (gz - m < z0) z0 = gz - m;
        if (gz + m > z1) z1 = gz + m;
      }
      if (low < y0) y0 = low;
      if (high > y1) y1 = high;
    }
    mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2 - frame.originZ);
    mesh.scale.set(x1 - x0, y1 - y0, z1 - z0);
  }

  return {
    mesh,
    update,
    warmup(on) {
      mesh.visible = on;
      if (on) { mesh.position.set(0, -500, 0); mesh.scale.set(1, 1, 1); }
    },
  };
}
