// Every structure material. A handful of node materials shared by the whole module:
//   built / builtInst  everything people made (walls, roofs, glass, iron, timber, sleepers, bales)
//   masonry            weathered ashlar for viaducts, portals and bridges (streaks, moss, soot)
//   track              ballast and rails, one mesh per chunk
//   lining             the inside of a tunnel, lit only by its mouths, its lamps and the engine
//   wire, ivy, sign, glow
import {headlights} from '../render/lamps.js';
import * as THREE from 'three/webgpu';
import {
  vec2, vec3, vec4, float, int, attribute, uv, positionLocal, positionWorld, positionView, cameraPosition,
  normalWorldGeometry, normalViewGeometry, cameraViewMatrix, cameraProjectionMatrix, modelViewMatrix, modelWorldMatrix,
  texture, uniformArray, mix, smoothstep, step, max, min, abs, fract, floor, dot, normalize, cross, select, pow, exp, sin,
  length, fwidth, screenSize, oneMinus, clamp,
} from 'three/tsl';
import { SURF, SURF_METRES } from './textures.js';
import { SunlitGroundMaterial } from '../render/groundlight.js';
import { LAMP_FREE } from './tunnel.js';
import { lin } from '../core/math.js';

export const KIND = {
  PLASTER: 0, BRICK: 1, ASHLAR: 2, SLATE: 3, TILE: 4, PAINT: 5, GLASS: 6, IRON: 7, TIMBER: 8, SLEEPER: 9,
  RUST: 10, LAMP: 11, PAVING: 12, WHITE: 13, STONE: 14, STRAW: 15, SIGNAL: 16, COPING: 17, GRAVEL: 18, LEAD: 19,
};

// per kind: layer, metres per tile, tone amplitude, grain amplitude, [joint colour], joint amount,
//           roughness, metalness, normal strength, cavity amount, hue amplitude, weathering amount
const K = (layer, tone, grain, joint, jointAmount, rough, metal, bump, ao, hue, weather, metres) => ({
  layer, metres: metres ?? SURF_METRES[layer], tone, grain, joint, jointAmount, rough, metal, bump, ao, hue, weather,
});
const KINDS = [];
KINDS[KIND.PLASTER] = K(SURF.PLASTER, 0.16, 0.14, 0x8a8274, 0.0, 0.93, 0.0, 0.9, 0.0, 0.1, 0.35);
KINDS[KIND.BRICK] = K(SURF.BRICK, 0.34, 0.3, 0xa89a86, 0.85, 0.93, 0.0, 1.0, 0.6, 0.55, 0.35);
KINDS[KIND.ASHLAR] = K(SURF.ASHLAR, 0.28, 0.32, 0xaa9d87, 0.8, 0.94, 0.0, 1.0, 0.75, 0.45, 0.45);
KINDS[KIND.SLATE] = K(SURF.SLATE, 0.3, 0.2, 0x23252a, 0.75, 0.62, 0.0, 1.0, 0.85, 0.35, 0.3);
KINDS[KIND.TILE] = K(SURF.TILE, 0.36, 0.28, 0x4a2c1e, 0.7, 0.82, 0.0, 1.0, 0.8, 0.5, 0.5);
KINDS[KIND.PAINT] = K(SURF.PLASTER, 0.05, 0.06, 0x000000, 0.0, 0.55, 0.0, 0.2, 0.0, 0.0, 0.2);
KINDS[KIND.GLASS] = K(SURF.PLASTER, 0.0, 0.0, 0x000000, 0.0, 0.07, 0.55, 0.12, 0.0, 0.0, 0.0);
KINDS[KIND.IRON] = K(SURF.PLASTER, 0.1, 0.12, 0x000000, 0.0, 0.48, 0.45, 0.3, 0.0, 0.1, 0.25);
KINDS[KIND.TIMBER] = K(SURF.TIMBER, 0.28, 0.4, 0x14100c, 0.85, 0.88, 0.0, 1.0, 0.6, 0.2, 0.35);
KINDS[KIND.SLEEPER] = K(SURF.TIMBER, 0.12, 0.62, 0x080605, 0.9, 0.9, 0.0, 1.2, 0.7, 0.25, 0.5, 1.3);
KINDS[KIND.RUST] = K(SURF.PLASTER, 0.35, 0.3, 0x000000, 0.0, 0.7, 0.35, 0.6, 0.0, 0.4, 0.5, 1.0);
KINDS[KIND.LAMP] = K(SURF.PLASTER, 0.0, 0.05, 0x000000, 0.0, 0.3, 0.0, 0.0, 0.0, 0.0, 0.0);
KINDS[KIND.PAVING] = K(SURF.PAVING, 0.2, 0.32, 0x4c463c, 0.85, 0.92, 0.0, 1.0, 0.5, 0.25, 0.45);
KINDS[KIND.WHITE] = K(SURF.PLASTER, 0.05, 0.1, 0x000000, 0.0, 0.62, 0.0, 0.2, 0.0, 0.0, 0.3);
KINDS[KIND.STONE] = K(SURF.BALLAST, 0.22, 0.4, 0x000000, 0.0, 0.93, 0.0, 0.7, 0.25, 0.3, 0.3, 0.7);
KINDS[KIND.STRAW] = K(SURF.TIMBER, 0.25, 0.55, 0x5a431a, 0.55, 0.96, 0.0, 1.3, 0.55, 0.3, 0.35, 0.9);
KINDS[KIND.SIGNAL] = K(SURF.PLASTER, 0.0, 0.0, 0x000000, 0.0, 0.35, 0.0, 0.0, 0.0, 0.0, 0.0);
KINDS[KIND.COPING] = K(SURF.PAVING, 0.14, 0.34, 0x5a5348, 0.5, 0.9, 0.0, 0.8, 0.35, 0.2, 0.45, 2.4);
KINDS[KIND.GRAVEL] = K(SURF.BALLAST, 0.3, 0.3, 0x2a241c, 0.35, 0.95, 0.0, 0.8, 0.45, 0.3, 0.45, 0.7);
KINDS[KIND.LEAD] = K(SURF.PLASTER, 0.2, 0.2, 0x000000, 0.0, 0.5, 0.35, 0.4, 0.0, 0.1, 0.4);

/** Linear colour triple from an sRGB hex, for vertex colours. */
export const rgb = (hex) => lin(hex);

export function createMaterials(ctx, surf, ivyTexture, signs) {
  const { atmosphere, textures, g } = ctx;
  const u = atmosphere.uniforms;
  const noiseTex = texture(textures.noise);

  // ---- state of the nearest tunnel, in render coordinates, for light that spills in from its mouths ----
  const tunnelU = {
    zIn: g(1e7), zOut: g(1e7 + 1),
    cab: g(new THREE.Vector3(0, -1000, 0)),
    head: g(new THREE.Vector3(0, -1000, 0)),
    engine: g(0),
    inside: g(0),
    floor: g(1),                // brightness of the cold dark in a bore seen from daylight
  };
  const portalLight = () => mix(u.fogAway, u.fogSun, 0.55).mul(0.9).add(u.horizonSun.mul(0.22));
  /**
   * How much of the sun reaches a point of the bore through the way out: follow the ray toward the sun to
   * the plane of the mouth and see whether it passes under the arch. `toExit` is metres short of that plane,
   * `lateral` and `height` are measured from the rail. The edge softens the further the light has come.
   */
  const mouthSun = (toExit, lateral, height) => {
    const run = max(toExit, 0).div(max(u.sunDir.z, 0.3));
    const x = lateral.add(u.sunDir.x.mul(run)), y = height.add(u.sunDir.y.mul(run));
    const arch = select(y.lessThan(3), float(5).sub(abs(x)), float(5).sub(length(vec2(x, y.sub(3)))));
    const soft = run.mul(0.02).add(0.16);
    return smoothstep(soft.negate(), soft, arch).mul(u.sunVisible);
  };
  const sunBeam = () => u.sunColor.mul(u.sunIntensity).mul(1 / Math.PI);
  /**
   * How many yards of bore lie between a point and the mouth the viewer looks in at, given its distances
   * from the entrance and from the exit (the nearer mouth for a viewer between them). From outside one end,
   * the far end's own daylight must not show through the dark as a pale sliver.
   */
  const yardsIn = (fromIn, toOut) => select(cameraPosition.z.greaterThan(tunnelU.zOut), toOut,
    select(cameraPosition.z.lessThan(tunnelU.zIn), fromIn, min(fromIn, toOut)));

  const surfAlbedo = texture(surf.albedo);
  const surfNormal = texture(surf.normal);

  const table = (fn) => uniformArray(KINDS.map(fn), 'vec4');
  const t0 = table((k) => new THREE.Vector4(k.layer, 1 / k.metres, k.tone, k.grain));
  const t1 = table((k) => { const c = lin(k.joint); return new THREE.Vector4(c[0], c[1], c[2], k.jointAmount); });
  const t2 = table((k) => new THREE.Vector4(k.rough, k.metal, k.bump, k.ao));
  const t3 = table((k) => new THREE.Vector4(k.hue, k.weather, 0, 0));

  /** Bend a world-space geometric normal by the baked slopes, then express it in view space. */
  const bumped = (slope, strength) => {
    const nw = normalWorldGeometry;
    const flat = abs(nw.y).greaterThan(0.93);
    const tangent = normalize(select(flat, vec3(1, 0, 0), vec3(nw.z, 0, nw.x.negate()).add(vec3(1e-5, 0, 0))));
    const bitangent = select(flat, vec3(0, 0, 1), cross(nw, tangent));
    const s = slope.sub(0.5).mul(strength.mul(4));
    const bent = normalize(nw.add(tangent.mul(s.x)).add(bitangent.mul(s.y)));
    return normalize(cameraViewMatrix.mul(vec4(bent, 0)).xyz);
  };

  // ------------------------------------------------------------------ built things
  function makeBuilt(instanced) {
    const material = new THREE.MeshStandardNodeMaterial();
    const info = attribute('aInfo', 'vec4');
    const base = attribute('aColor', 'vec3');
    const data = instanced ? attribute('iData', 'vec4') : vec4(0, info.w, 0, 0);
    const seed = data.x, horizonTan = instanced ? data.y : info.w, tun = instanced ? data.z : float(0), tint = data.w;
    const vSeed = seed.toVarying('v_seed');
    const vTint = tint.toVarying('v_tint');
    const vTun = float(tun).toVarying('v_tun');
    const vHorizon = float(horizonTan).toVarying('v_horizon');
    const kind = int(info.x.add(0.5));
    const p0 = t0.element(kind), p1 = t1.element(kind), p2 = t2.element(kind), p3 = t3.element(kind);
    const st = uv().mul(p0.y);
    const layer = int(p0.x.add(0.5));
    const a = surfAlbedo.sample(st).depth(layer);
    const b = surfNormal.sample(st).depth(layer);
    const isKind = (k) => abs(info.x.sub(k)).lessThan(0.5);

    // Each house takes its own render colour, brick batch, roof and paintwork from its tint.
    const palette = (entries) => uniformArray(entries.map((h) => new THREE.Vector3(...lin(h))), 'vec3');
    const renders = palette([0xe4dccb, 0xd9c7a0, 0xcfab74, 0xc7a291, 0xaeb29c, 0xe9e6de, 0xbfa98c, 0xd6d0c2]);
    const bricks = palette([0x9a4f34, 0x8a4a35, 0xa9603c, 0x7c4636, 0x93593f, 0xa05a45, 0x86503a, 0x995038]);
    const roofs = palette([0x93543e, 0x7d4636, 0x59606b, 0x9a6548, 0x4c525c, 0x765045, 0x626772, 0x876152]);
    const doors = palette([0x234a37, 0x6d2621, 0x233a5e, 0xd8d2c0, 0x3b3028, 0x2c5551, 0x5a1f2b, 0x1d3026]);
    // Values constant over a surface still arrive with rounding noise once interpolated, and a hash blows
    // that noise up into per-pixel speckle: snap them to whole numbers before using them as keys.
    const tintKey = floor(vTint.mul(997).add(0.5)).div(997);
    const seedKey = floor(vSeed.mul(997).add(0.5));
    const pick = (arr, offset) => arr.element(int(fract(tintKey.mul(7.31).add(offset)).mul(7.999)));
    const mode = info.z;
    let colour = vec3(base);
    if (instanced) {
      colour = select(abs(mode.sub(1)).lessThan(0.5), pick(renders, 0), colour);
      colour = select(abs(mode.sub(2)).lessThan(0.5), pick(bricks, 0.37), colour);
      colour = select(abs(mode.sub(3)).lessThan(0.5), pick(roofs, 0.61), colour);
      colour = select(abs(mode.sub(4)).lessThan(0.5), pick(doors, 0.83), colour);
      // sleepers: some are fresh and black with creosote, others bleached silver-grey by years of weather
      const aged = mix(vec3(base), vec3(...lin(0x7a6f62)), smoothstep(0.25, 0.92, fract(vSeed.mul(7.7))));
      colour = select(abs(mode.sub(5)).lessThan(0.5), aged, colour);
      colour = colour.mul(fract(vSeed.mul(13.7)).sub(0.5).mul(0.2).add(1));
    }
    const weather = noiseTex.sample(positionWorld.xz.add(vec2(positionWorld.y.mul(0.8), positionWorld.y.mul(0.37))).div(8)).g.sub(0.5);
    let c = colour.mul(a.r.sub(0.5).mul(p0.z.mul(2)).add(1));
    c = c.mul(a.b.sub(0.5).mul(p0.w.mul(2)).add(1));
    c = c.mul(vec3(1).add(vec3(0.34, 0.04, -0.3).mul(b.z.sub(0.5).mul(p3.x))));
    c = mix(c, p1.xyz, a.g.mul(p1.w));
    c = c.mul(mix(float(1), a.a, p2.w));
    c = c.mul(weather.mul(p3.y).add(1));

    // Window glass: dark and mirror-like by day; at dusk some panes light from within.
    const glass = isKind(KIND.GLASS);
    const lampGlass = isKind(KIND.LAMP);
    const signal = isKind(KIND.SIGNAL);
    const h1 = fract(sin(floor(info.y.add(0.5)).mul(12.9898).add(seedKey.mul(0.7853))).mul(43758.5453));
    const h2 = fract(h1.mul(17.31).add(0.27));
    const lit = step(h1, 0.46);
    // soft pools of light and shade within the room, a drawn curtain in some, never a flat slab of colour
    const drape = noiseTex.sample(uv().mul(vec2(0.19, 0.11)).add(vec2(h2, h1))).r;
    const room = mix(vec3(1.0, 0.47, 0.14), vec3(1.0, 0.66, 0.3), h2).mul(drape.mul(0.9).add(0.45)).mul(h2.mul(0.8).add(0.5));
    const windowGlow = room.mul(lit).mul(u.lamps).mul(1.05);
    const lampGlow = vec3(1.0, 0.6, 0.22).mul(u.lamps.mul(5.5));
    const signalGlow = vec3(base).mul(u.lamps.mul(3.2).add(0.25));
    const tunnelDark = float(1).sub(vTun.mul(0.9));

    material.colorNode = c;
    material.roughnessNode = p2.x.add(a.b.sub(0.5).mul(0.12));
    material.metalnessNode = p2.y;
    material.normalNode = bumped(b.xy, p2.z);
    let glow = select(glass, windowGlow, select(lampGlass, lampGlow, vec3(0)));
    glow = select(signal, signalGlow, glow);
    if (instanced) {
      // Inside a bore the only daylight on the permanent way comes from the two mouths.
      const dOut = max(tunnelU.zOut.sub(positionWorld.z), 0);
      const dIn = max(positionWorld.z.sub(tunnelU.zIn), 0);
      const spill = float(70).div(dOut.mul(dOut).mul(1.1).add(70)).add(float(30).div(dIn.mul(dIn).mul(1.5).add(30)));
      glow = glow.add(c.mul(portalLight()).mul(spill.mul(vTun).mul(0.55))).add(c.mul(vTun.mul(0.011)));
    }
    material.emissiveNode = glow;
    material.aoNode = tunnelDark;
    if (instanced) {
      // Sleepers and loose stones deep in a bore are drawn in to nothing for an eye out in the daylight: the
      // open-air haze every surface takes would show them as a pale road running into the dark. Judged by the
      // depth each one carries (full from about a dozen yards in), so that no single one is ever torn.
      const lost = float(tun).greaterThan(0.97).and(tunnelU.inside.lessThan(0.5));
      material.positionNode = positionLocal.mul(select(lost, float(0), float(1)));
    }
    material.userData.horizonNode = ctx.horizonVisibility(vHorizon, atmosphere).mul(float(1).sub(vTun));
    return material;
  }
  const built = makeBuilt(false);
  const builtInst = makeBuilt(true);

  // ------------------------------------------------------------------ weathered masonry
  const masonry = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  {
    // aStone: x = metres below the ledge above (streaks), y = metres above ground (damp), z = occlusion, w = soot
    // aWall:  x = warmth 0..1, y = horizon tangent, z = part (0 wall, 1 dressed stone, 2 coping, 3 deck,
    //         4 pitching, 5 arch reveal, 7 rock-faced stone and natural rock)
    const s = attribute('aStone', 'vec4');
    const w = attribute('aWall', 'vec3');
    const part = w.z;
    const dressed = abs(part.sub(1)).lessThan(0.5).or(abs(part.sub(5)).lessThan(0.5));
    const coping = abs(part.sub(2)).lessThan(0.5);
    const deck = abs(part.sub(3)).lessThan(0.5);
    const pitched = abs(part.sub(4)).lessThan(0.5);
    const rubble = abs(part.sub(7)).lessThan(0.5);
    const st = select(rubble, uv().mul(0.31), select(deck, uv(), select(pitched, uv().mul(vec2(0.074, 0.148)), select(dressed.or(coping), uv().mul(vec2(0.19, 0.19)), uv().mul(0.25)))));
    const layer = int(select(deck.or(pitched).or(rubble), float(SURF.BALLAST), select(dressed.or(coping), float(SURF.PAVING), float(SURF.ASHLAR))));
    const a = surfAlbedo.sample(st).depth(layer);
    const b = surfNormal.sample(st).depth(layer);
    const warm = w.x;
    let c = mix(vec3(...lin(0x858279)), vec3(...lin(0x8f8272)), warm);
    c = c.mul(a.r.sub(0.5).mul(select(rubble, float(0.3), select(dressed, float(0.34), select(pitched, float(0.95), float(0.62))))).add(1));
    c = c.mul(a.b.sub(0.5).mul(0.62).add(1));
    c = c.mul(vec3(1).add(vec3(0.22, 0.03, -0.2).mul(b.z.sub(0.5).mul(0.55))));
    // here and there a rust-brown or dark replacement block
    c = mix(c, c.mul(vec3(1.12, 0.86, 0.66)), smoothstep(0.84, 0.95, b.z).mul(0.6));
    c = mix(c, c.mul(0.55), smoothstep(0.82, 0.95, a.r).mul(0.8));
    // dressed joints are pale lime mortar; rubble joints are packed with dark soil
    c = mix(c, select(pitched.or(rubble), vec3(...lin(0x5a5340)), vec3(...lin(0xaaa598))), a.g.mul(select(rubble, float(0.22), select(dressed, float(0.4), select(pitched, float(0.42), float(0.68))))));
    c = c.mul(mix(float(1), a.a, select(pitched.or(rubble), float(0.44), float(0.72))));
    c = select(dressed, c.mul(1.3), c);
    // quarried rock: browner and darker than the dressed work, blotched with iron and green with growth
    const growth = noiseTex.sample(uv().div(vec2(4, 2)).add(vec2(0.53, 0.19))).g.mul(0.68).add(noiseTex.sample(uv().div(1)).g.mul(0.32));
    c = select(rubble, mix(c.mul(vec3(0.47, 0.43, 0.35)), vec3(...lin(0x33351a)), smoothstep(0.5, 0.67, growth).mul(0.85)), c);

    // Broad weathering: soot-brown blotches and pale lichen, at two scales that never line up.
    const flat = vec2(positionWorld.x.add(positionWorld.z.mul(0.71)), positionWorld.y);
    const big = noiseTex.sample(flat.div(32)).g;
    const mid = noiseTex.sample(flat.div(vec2(8, 8)).add(vec2(0.37, 0.19))).g;
    const huge = noiseTex.sample(positionWorld.xz.add(vec2(positionWorld.y.mul(0.31), 0)).div(128)).r;
    c = c.mul(huge.sub(0.5).mul(0.42).add(1));
    c = mix(c, c.mul(vec3(0.55, 0.52, 0.5)), smoothstep(0.52, 0.76, big).mul(0.75));
    c = mix(c, vec3(...lin(0xb3ae98)), smoothstep(0.66, 0.84, mid).mul(smoothstep(0.35, 0.65, big.oneMinus())).mul(0.42));

    // Water runs from every ledge and weep hole: pale lime streaks and dark damp ones.
    const run = uv().x.add(positionWorld.x.mul(0.13));
    const streakA = noiseTex.sample(vec2(run.div(5.2), positionWorld.y.div(48))).g;
    const streakB = noiseTex.sample(vec2(run.div(2.9).add(0.43), positionWorld.y.div(24))).b;
    const streakC = noiseTex.sample(vec2(run.div(7.4).add(0.71), positionWorld.y.div(64))).g;
    const under = exp(s.x.mul(-0.085)).mul(step(part, 0.5)).mul(select(pitched, float(0), float(1)));
    const pale = smoothstep(0.52, 0.72, streakA.mul(0.65).add(streakB.mul(0.35))).mul(under);
    const dark = smoothstep(0.5, 0.7, streakC.mul(0.7).add(streakB.mul(0.3))).mul(under.mul(0.8).add(0.22));
    c = mix(c, c.mul(0.4), dark.mul(0.85));
    // (fainter on the face of a portal, which the exit shot sees in full sun: there they read as paint runs)
    const portalFace = abs(part.sub(0.3)).lessThan(0.1);
    c = mix(c, vec3(...lin(0xc9c5b8)), pale.mul(select(portalFace, float(0.34), float(0.7))));
    // black crust gathers just beneath every projecting course
    c = c.mul(float(1).sub(exp(s.x.mul(-1.9)).mul(0.42).mul(step(part, 0.5))));
    // stone pitching on the cutting sides: darker, rubbly, with grass and moss thick in its joints
    const sod = noiseTex.sample(uv().div(vec2(8, 8)).add(vec2(0.13, 0.57))).g.mul(0.5)
      .add(noiseTex.sample(uv().div(2)).b.mul(0.25)).add(noiseTex.sample(uv().div(16).add(vec2(0.71, 0.3))).r.mul(0.36))
      .add(a.g.mul(0.2)).add(smoothstep(0.5, 0.75, big).mul(0.08));
    c = select(pitched, c.mul(0.62).mul(vec3(0.97, 0.99, 1.0)), c);
    const course = smoothstep(0.9, 0.97, fract(uv().y.div(0.62).add(noiseTex.sample(uv().div(8)).g.mul(0.35))));
    c = c.mul(float(1).sub(course.mul(select(pitched, float(0.4), float(0)))));
    c = mix(c, mix(vec3(...lin(0x34351a)), vec3(...lin(0x756a36)), noiseTex.sample(uv().div(1)).b), smoothstep(0.55, 0.8, sod).mul(select(pitched, float(0.95), float(0))));

    // Moss and black algae on the tops, under the string courses and where the piers stand in damp ground.
    const mossNoise = noiseTex.sample(positionWorld.xz.add(positionWorld.y.mul(0.5)).div(4)).g.mul(0.6)
      .add(noiseTex.sample(positionWorld.xz.add(positionWorld.y).div(1)).b.mul(0.4));
    const up = smoothstep(0.55, 0.9, normalWorldGeometry.y);
    const footing = smoothstep(4.5, 0.3, s.y);
    const capMoss = select(coping, float(0.34), float(0)).add(up.mul(0.5));
    const mossMask = smoothstep(0.66, 0.84, mossNoise.add(capMoss.mul(0.2)).add(footing.mul(0.2)).add(smoothstep(1.2, 0.1, s.x).mul(0.09)));
    const mossAmount = mossMask.mul(max(max(capMoss, footing), smoothstep(2.5, 0.2, s.x).mul(0.45))).mul(select(deck, float(0), float(1)));
    const mossColour = mix(vec3(...lin(0x343620)), vec3(...lin(0x5d582e)), mossNoise);
    c = mix(c, mossColour, clamp(mossAmount, 0, 0.8));
    // lichen speckle and dark weather on the tops
    c = mix(c, c.mul(0.62), up.mul(smoothstep(0.4, 0.7, mid)).mul(select(deck, float(0), float(0.7))));

    // Deck: oily cinders beside the ballast.
    c = select(deck, vec3(...lin(0x514a42)).mul(a.r.sub(0.5).mul(0.7).add(1)).mul(a.a), c);
    // Locomotive soot above the mouth of a bore.
    c = mix(c, vec3(0.012, 0.011, 0.01), s.w.mul(mid.mul(0.7).add(0.5)).clamp(0, 0.9));

    masonry.colorNode = c.mul(s.z);
    masonry.roughnessNode = float(0.94).sub(dark.mul(0.12));
    masonry.normalNode = bumped(b.xy, select(rubble, float(0.5), select(pitched, float(0.62), float(1.15))));

    masonry.aoNode = s.z;
    const reveal = abs(part.sub(5)).lessThan(0.5);
    masonry.emissiveNode = select(reveal, c.mul(portalLight()).mul(tunnelU.inside.mul(0.05)), vec3(0));
    // No direct sun on the arch reveal: coming in at the mouth it left a hard-edged pale patch that read as a
    // loose tab at the crown. The reveal keeps the soft glow from the mouth (the emissive term above).
    masonry.userData.horizonNode = select(reveal, float(0), ctx.horizonVisibility(w.y, atmosphere));
  }

  // ------------------------------------------------------------------ permanent way
  const track = new SunlitGroundMaterial();
  {
    // aTrack: kind (0 ballast, 1 running surface, 2 rail web and foot, 3 fishplate, 4 head side), horizon, tunnel, d
    const tk = attribute('aTrack', 'vec4');
    const side = attribute('aSide', 'vec2');
    const kind = tk.x;
    const isBallast = kind.lessThan(0.5);
    const isTop = abs(kind.sub(1)).lessThan(0.5);
    const isHeadSide = abs(kind.sub(4)).lessThan(0.5);
    const isHeadOuter = abs(kind.sub(5)).lessThan(0.5);
    const isPlate = abs(kind.sub(3)).lessThan(0.5);
    const isWeb = abs(kind.sub(6)).lessThan(0.5);
    const d = tk.w;
    const st = uv();
    const a = surfAlbedo.sample(st).depth(int(SURF.BALLAST));
    const b = surfNormal.sample(st).depth(int(SURF.BALLAST));
    const broad = noiseTex.sample(positionWorld.xz.div(16)).g;
    const fine = noiseTex.sample(positionWorld.xz.div(2)).b;

    let stone = vec3(...lin(0x918270)).mul(a.r.sub(0.5).mul(0.92).add(1)).mul(a.b.sub(0.5).mul(0.5).add(1));
    // Stones lie in drifts of different size and weathering: pale new ballast, dark oily patches, and
    // clumps a hand or two across that still read as broken stone from the height of a drone.
    const drift = noiseTex.sample(positionWorld.xz.div(vec2(4, 4)).add(vec2(0.17, 0.71))).b;
    const lump = noiseTex.sample(positionWorld.xz.div(2)).a;
    stone = stone.mul(drift.sub(0.5).mul(0.7).add(1)).mul(lump.sub(0.45).mul(0.75).add(1));
    stone = stone.mul(vec3(1).add(vec3(0.42, 0.06, -0.34).mul(b.z.sub(0.5))));
    const brake = smoothstep(0.55, 0.06, abs(abs(d).sub(0.75)));
    stone = mix(stone, stone.mul(vec3(1.05, 0.72, 0.5)), brake.mul(0.85));
    stone = stone.mul(float(1).sub(smoothstep(0.42, 0.08, abs(d)).mul(0.34).mul(broad.add(0.45))));
    stone = stone.mul(smoothstep(1.55, 2.3, abs(d)).mul(0.16).add(1));
    stone = stone.mul(a.a.mul(0.86).add(0.14)).mul(broad.sub(0.5).mul(0.34).add(1));
    // Beyond the reach of the real sleepers they are painted into the ballast, filtered so they never shimmer.
    const dist = length(positionView);
    const phase = fract(st.x.div(0.65));
    const blur = fwidth(st.x.div(0.65));
    const bar = mix(step(phase, 0.39), float(0.39), smoothstep(0.18, 0.55, blur));
    const farSleeper = bar.mul(step(abs(d), 1.28)).mul(smoothstep(300, 380, dist));
    stone = mix(stone, vec3(...lin(0x3a2d22)), farSleeper);

    const grime = noiseTex.sample(vec2(positionWorld.x.mul(2), positionWorld.z).div(4)).g;
    const rust = mix(vec3(...lin(0x5c3822)), vec3(...lin(0x7c4a28)), grime).mul(fine.sub(0.5).mul(0.6).add(1));
    const headSide = mix(rust, vec3(...lin(0x9a8c7c)), smoothstep(0.35, 0.65, grime).mul(0.65));
    const steel = mix(vec3(...lin(0xcdc4b6)), vec3(...lin(0xa8998a)), smoothstep(0.45, 0.75, broad));
    const jointPhase = fract(st.x.div(18.3)).mul(18.3);
    const gap = step(jointPhase, 0.014);
    const headOuter = mix(rust, vec3(...lin(0x80654e)), smoothstep(0.3, 0.7, grime).mul(0.5));
    let metalColour = select(isTop, steel, select(isHeadSide, headSide, select(isHeadOuter, headOuter, select(isPlate, rust.mul(0.62), select(isWeb, rust.mul(0.3), rust)))));
    metalColour = metalColour.mul(float(1).sub(gap.mul(select(isTop.or(isHeadSide), float(0.85), float(0)))));

    // A rail narrower than a pixel is widened to about one, and dimmed in proportion, so it draws one steady line.
    const viewZ = modelViewMatrix.mul(vec4(positionLocal, 1)).z.negate();
    const pixel = max(viewZ, 0.5).mul(2).div(cameraProjectionMatrix.element(int(1)).element(int(1)).mul(screenSize.y));
    const widen = clamp(pixel.mul(0.85).div(0.075), 1, 3.4);
    track.positionNode = positionLocal.add(vec3(side.x, 0, side.y).mul(widen.sub(1)));
    track.castShadowPositionNode = positionLocal;
    const vWiden = widen.toVarying('v_widen');
    const thinned = float(1).sub(float(1).div(vWiden));
    // Seen from afar the head is the line that matters: it takes on the shine of the running surface.
    const farHead = isHeadSide.or(isHeadOuter).and(vWiden.greaterThan(1.02));
    const farShine = smoothstep(1.05, 1.9, vWiden);
    metalColour = select(farHead, mix(metalColour, steel.mul(0.8), farShine), metalColour);
    metalColour = mix(metalColour, vec3(...lin(0x8a7d70)), thinned.mul(0.3));

    // To an eye out in the daylight the way into a bore goes black within a few yards, track and all.
    const gone = smoothstep(0.1, 0.85, tk.z).mul(float(1).sub(tunnelU.inside));
    const seen = float(1).sub(gone.mul(0.93));
    track.colorNode = select(isBallast, stone, metalColour).mul(seen);
    const sideRough = select(farHead, mix(float(0.5), float(0.3), farShine), select(isHeadSide, float(0.4), float(0.74)));
    const sideMetal = select(farHead, mix(float(0.5), float(0.92), farShine), select(isHeadSide, float(0.72), float(0.3)));
    track.roughnessNode = select(isBallast, float(0.95), select(isTop, broad.mul(0.16).add(0.2), sideRough));
    track.metalnessNode = select(isBallast, float(0), select(isTop, float(0.96), sideMetal));
    const ballastNormal = bumped(b.xy, float(1.2));
    track.normalNode = normalize(select(isBallast, ballastNormal, normalViewGeometry));
    const edge = abs(d).add(noiseTex.sample(positionWorld.xz.div(2)).g.sub(0.5).mul(1.1)).add(a.a.sub(0.6).mul(-0.22));
    // in a bore the ballast runs solid under the lip of the drain ledge
    // Seen from daylight the ballast is lost in the dark of a bore after a few paces, and is left off beyond
    // them (the dark floor of the lining lies under it): the open-air haze that every surface takes would
    // otherwise draw it as a pale road running into the hill. The rails still carry their thread of light.
    const inBore = min(tunnelU.zOut.sub(positionWorld.z), positionWorld.z.sub(tunnelU.zIn));   // inside it at all
    const yards = yardsIn(positionWorld.z.sub(tunnelU.zIn), tunnelU.zOut.sub(positionWorld.z));
    const lost = inBore.greaterThan(0).and(yards.greaterThan(select(isBallast, float(18), float(30)))).and(tunnelU.inside.lessThan(0.5));
    track.maskNode = isBallast.not().or(edge.lessThan(3.02)).or(tk.z.greaterThan(0.0005).and(abs(d).lessThan(2.95))).and(lost.not());

    const horizon = ctx.horizonVisibility(tk.y, atmosphere);
    const tun = tk.z;
    track.userData.horizonNode = horizon.mul(float(1).sub(tun));
    track.aoNode = float(1).sub(tun.mul(0.9)).mul(select(isBallast, u.groundFill.mul(0.7).add(0.3), float(1)));
    // Broken stone catches the low sun on its upturned faces, whichever way the shoulder slopes.
    const stoneFace = b.x.sub(0.5).mul(1.5).add(b.z.sub(0.5).mul(0.7)).add(0.46).clamp(0.04, 0.9);
    track.sunlit.lift = select(isBallast, stoneFace.mul(float(1).sub(tun)), float(0));
    track.sunlit.specular = select(isBallast, float(0.12), float(1));
    // The crown of a rail is rounded, so it carries a sliver of sun far along the line: the bright thread.
    const toEye = normalize(cameraPosition.sub(positionWorld));
    const half = normalize(toEye.add(u.sunDir));
    const along = half.z;
    const lobe = exp(along.mul(along).mul(-120)).add(exp(along.mul(along).mul(-9)).mul(0.16));
    const glint = lobe.mul(smoothstep(0.92, 0.35, abs(half.x))).mul(step(0, half.y));
    const grazing = pow(oneMinus(clamp(toEye.y, 0, 1)), 2).mul(0.8).add(0.2);
    const glintShare = glint.mul(grazing).mul(0.46).mul(u.sunVisible).mul(float(1).sub(tun));
    const dOut = max(tunnelU.zOut.sub(positionWorld.z), 0);
    const dIn = max(positionWorld.z.sub(tunnelU.zIn), 0);
    const spill = float(70).div(dOut.mul(dOut).mul(1.1).add(70)).add(float(30).div(dIn.mul(dIn).mul(1.5).add(30)));
    // Far down the bore the running surfaces still catch the daylight ahead: two threads leading to the exit.
    const thread = exp(dOut.mul(-0.018)).mul(0.2).add(spill.mul(0.7));
    const threadLight = portalLight().mul(thread.mul(tun)).mul(select(isTop, float(1.1), select(isBallast, float(0), float(0.05))));
    const stoneSpill = select(isBallast, stone.mul(portalLight().mul(spill.mul(0.6)).add(0.006)).mul(tun), vec3(0));
    // Low sun reaching in at the way out: the last yards of rail blaze and the ballast between them warms.
    const reach = mouthSun(tunnelU.zOut.sub(positionWorld.z), d, select(isBallast, float(-0.3), float(0))).mul(tun);
    const sunOnBed = sunBeam().mul(reach).mul(select(isBallast, stone.mul(0.55), select(isTop, steel.mul(glint.mul(1.8).add(0.2)), metalColour.mul(0.25))));
    // A thread of sky light stays on the crown whatever the angle, as it does on any polished rail.
    const sheen = atmosphere.uniforms.horizonSun.mul(smoothstep(40, 6, dist).mul(0.13).add(0.07)).mul(float(1).sub(tun));
    // The glint is the sun itself, so it goes out wherever a shadow falls across the rail.
    const headShare = select(isTop, float(1).sub(thinned.mul(0.35)), select(farHead, farShine.mul(0.35), float(0)));
    track.sunlit.glow = vec3(glintShare.mul(headShare));
    track.emissiveNode = sheen.mul(headShare).add(threadLight).add(stoneSpill).add(sunOnBed).add(stone.mul(headlights()).mul(.46)).mul(seen);
  }

  // ------------------------------------------------------------------ inside the bore
  const lining = new THREE.MeshBasicNodeMaterial();
  lining.fog = false;
  lining.shadowSide = THREE.DoubleSide;
  {
    // aLine: x = metres from the entrance, y = metres to the exit, z = lateral, w = height above rail
    // aPart: 0 brickwork, 1 rib, 2 floor, 3 iron pipe, 4 recess, 5 lamp glass, 6 dressed stone, 7 drain ledge
    const l = attribute('aLine', 'vec4');
    const part = attribute('aPart', 'float');
    const is = (k) => abs(part.sub(k)).lessThan(0.5);
    const a = surfAlbedo.sample(uv().mul(0.5)).depth(int(SURF.BRICK));
    const b = surfNormal.sample(uv().mul(0.5)).depth(int(SURF.BRICK));
    // On the walls and vault uv is [metres along the bore, metres of arc round the section], so a pattern
    // narrow in u and long in v runs the way water does: down the lining from the joints that let it in.
    const big = noiseTex.sample(uv().div(vec2(16, 8))).g;
    const seep = noiseTex.sample(vec2(uv().x.div(6.2), uv().y.div(46)).add(vec2(0.21, 0.4))).g;
    const rill = noiseTex.sample(vec2(uv().x.div(2.6), uv().y.div(34)).add(vec2(0.62, 0.11))).g;
    const blotch = noiseTex.sample(uv().div(vec2(11, 17)).add(vec2(0.37, 0.71))).r;
    let c = vec3(...lin(0x55423a)).mul(a.r.sub(0.5).mul(1.05).add(1)).mul(a.b.sub(0.5).mul(0.55).add(1));
    c = mix(c, vec3(...lin(0x575047)), a.g.mul(0.42));
    c = c.mul(mix(float(1), a.a, 0.9));
    // iron seeping through the joints stains the brick rust-brown in broad patches
    c = mix(c, c.mul(vec3(1.5, 0.92, 0.55)), smoothstep(0.55, 0.78, blotch).mul(0.7));
    // generations of locomotive soot: densest along the crown, in great uneven patches, and at the foot
    const soot = smoothstep(2.6, 7.4, l.w).mul(0.58).add(smoothstep(0.42, 0.72, big).mul(0.5)).add(smoothstep(0.5, -0.6, l.w).mul(0.4)).clamp(0, 0.9);
    c = mix(c, vec3(0.019, 0.017, 0.015), soot);
    // black grime in hand-sized to yard-sized patches, so no stretch of wall reads as new work
    const grime = smoothstep(0.43, 0.68, noiseTex.sample(uv().div(vec2(3.4, 5.2)).add(vec2(0.19, 0.83))).g.mul(0.7)
      .add(noiseTex.sample(uv().div(vec2(1.3, 1.9))).g.mul(0.3)));
    c = c.mul(float(1).sub(grime.mul(0.55)));
    // water runs down through it in dark glossy tongues, with a soft grey bloom of lime where they dry
    const wetness = seep.mul(0.72).add(rill.mul(0.28));
    const wet = smoothstep(0.54, 0.72, wetness);
    const lime = smoothstep(0.56, 0.8, blotch.oneMinus()).mul(smoothstep(0.35, 0.65, big.oneMinus())).mul(wet.oneMinus());
    c = mix(c, vec3(...lin(0x6f685c)), lime.mul(0.22));
    c = c.mul(float(1).sub(wet.mul(0.55)));
    // the ribs are courses of dressed stone, jointed every half metre round the arch
    const joint = smoothstep(0.43, 0.49, abs(fract(uv().y.div(0.52)).sub(0.5)));
    const dressed = vec3(...lin(0x6e665a)).mul(a.b.sub(0.5).mul(0.7).add(1)).mul(blotch.sub(0.5).mul(0.9).add(1))
      .mul(float(1).sub(joint.mul(0.62))).mul(float(1).sub(soot.mul(0.55))).mul(float(1).sub(wet.mul(0.35)));
    c = select(is(1).or(is(6)), mix(c, mix(dressed, dressed.div(float(1).sub(joint.mul(0.62))), float(1).sub(tunnelU.inside)), 0.8), c);
    const cinders = noiseTex.sample(uv()).a.mul(0.9).add(noiseTex.sample(uv().div(4)).g.mul(0.9)).add(0.1);
    c = select(is(2), vec3(...lin(0x3c352e)).mul(cinders), c);
    // drain flags: each stone its own tone (v carries which one it is), with ash drifted over them
    const flagTone = fract(sin(floor(uv().y.div(10)).mul(12.9898)).mul(43758.5453)).mul(0.62).add(0.62);
    const ash = smoothstep(0.46, 0.7, noiseTex.sample(positionWorld.xz.div(2)).g);
    c = select(is(7), mix(vec3(...lin(0x50545a)).mul(flagTone), vec3(...lin(0x262523)), ash.mul(0.55))
      .mul(noiseTex.sample(positionWorld.xz.div(1)).b.mul(0.45).add(0.76)).mul(big.mul(0.5).add(0.72)), c);
    c = select(is(3), vec3(...lin(0x25211f)), c);
    c = select(is(4), c.mul(0.18), c);

    const nw = normalWorldGeometry;
    // (the flags take none of it: squeezed across a flag, the brick courses drew it as planking)
    const slope = b.xy.sub(0.5).mul(2.6).mul(select(is(7), float(0), select(is(2), float(0.3), float(1))));
    const flatN = abs(nw.y).greaterThan(0.93);
    const tangent = normalize(select(flatN, vec3(1, 0, 0), vec3(nw.z, 0, nw.x.negate()).add(vec3(1e-5, 0, 0))));
    const lean = tangent.mul(slope.x).add(select(flatN, vec3(0, 0, 1), cross(nw, tangent)).mul(slope.y));
    const n = normalize(nw.add(lean));
    // the film of water lies smoother than the brick under it, so its reflections hold together
    const gloss = normalize(nw.add(lean.mul(0.35)));
    const toEye = normalize(cameraPosition.sub(positionWorld));
    const bounced = toEye.negate().reflect(gloss);
    const mouth = (dz, forward, strength) => {
      const dd = max(dz, 0);
      // The opening seen from here: its solid angle falls with distance, plus a faint long bounce.
      const toMouth = normalize(vec3(l.z.negate().mul(0.8), float(3.6).sub(l.w).mul(0.8), forward.mul(dd.add(2.5))));
      const near = float(40).div(dd.mul(dd).mul(1.6).add(40));
      const bounce = exp(dd.mul(-0.03)).mul(0.036);
      const facing = clamp(dot(n, toMouth).mul(0.85).add(0.22), 0, 1);
      const glance = pow(max(dot(bounced, toMouth), 0), 18).mul(wet.mul(0.9).add(0.1));
      // light thrown about between the walls close to a mouth reaches faces that cannot see it
      const diffuse = near.mul(0.5).add(bounce.mul(2.2)).mul(facing).add(exp(dd.mul(-0.14)).mul(0.04));
      // each brick takes the shine a little differently, which breaks the reflection into courses
      const course = smoothstep(0.25, 0.8, a.r).mul(0.8).add(0.35).mul(a.g.oneMinus());
      return { diffuse: diffuse.mul(strength), spec: glance.mul(course).mul(near.mul(0.17).add(exp(dd.mul(-0.022)).mul(0.1))).mul(strength) };
    };
    const exit = mouth(l.y, float(1), float(1));
    const entry = mouth(l.x, float(-1), float(0.45));
    const sky = portalLight();
    let lit = c.mul(sky.mul(exit.diffuse.add(entry.diffuse)).add(vec3(0.0088, 0.0092, 0.011)));
    lit = lit.add(sky.mul(exit.spec.add(entry.spec)).mul(select(is(3), float(0.5), float(0.16))));
    // the low sun itself, slanting in at the way out: a warm raking patch on the wet brick, edged by the arch
    const sun = sunBeam().mul(mouthSun(l.y, l.z, l.w)).mul(exp(max(l.y, 0).mul(-0.06)));
    const rake = max(dot(n, u.sunDir), 0);
    const sunGloss = pow(max(dot(bounced, u.sunDir), 0), 24).mul(wet.mul(0.85).add(0.15));
    lit = lit.add(sun.mul(c.mul(rake).mul(0.5).add(sunGloss.mul(0.03))));
    // To an eye out in the daylight the bore is blue-black: only the first yards of brick inside a mouth
    // read at all, and beyond them there is nothing but a cold, faint dark.
    const yards = yardsIn(l.x, l.y);
    const deep = smoothstep(0.6, 6.5, yards);
    const dayEye = float(1).sub(tunnelU.inside);
    // (that dark is not a flat disc: the brickwork still ghosts through it, the ribs catch a little, and it
    // deepens with every yard further in)
    const ghost = a.r.sub(0.5).mul(0.55).add(1).mul(a.a.mul(0.22).add(0.82)).mul(blotch.mul(0.9).add(0.55))
      .mul(select(is(1), float(1.25), float(1))).mul(mix(float(1.3), float(0.45), smoothstep(2, 30, yards)));
    const cold = vec3(0.0068, 0.0105, 0.0172).mul(ghost).mul(deep).mul(tunnelU.floor);
    lit = mix(lit, lit.mul(mix(vec3(0.8), vec3(0.075, 0.09, 0.12), deep)).add(cold), dayEye);

    // Oil lamps in iron brackets every 36 m, on alternate walls (none on the camera's wall near the way out).
    const cell = floor(l.x.div(36));
    const lampSide = fract(cell.mul(0.5)).mul(4).sub(1);
    const dz = fract(l.x.div(36)).sub(0.5).mul(36);
    const lampOn = select(lampSide.lessThan(0).and(l.y.add(dz).lessThan(LAMP_FREE)), float(0), float(1));
    const lx = l.z.sub(lampSide.mul(4.72)), ly = l.w.sub(2.55);
    const r2 = lx.mul(lx).add(ly.mul(ly)).add(dz.mul(dz));
    lit = lit.add(c.add(0.012).mul(vec3(1.0, 0.5, 0.17)).mul(float(0.3).div(r2.mul(r2).mul(0.35).add(r2.mul(0.5)).add(0.32))).mul(lampOn));

    // The engine carries its own light: firebox glow from the cab and the headlamp ahead.
    const cab = positionWorld.sub(tunnelU.cab);
    const cab2 = dot(cab, cab);
    lit = lit.add(c.add(0.01).mul(vec3(1.0, 0.36, 0.09)).mul(float(3.6).div(cab2.mul(cab2).mul(0.06).add(cab2).add(5))).mul(tunnelU.engine));
    // the same fire thrown wide off the steam, on the wall beyond the engine: its black shape stands out on it
    const beyond = smoothstep(-1.0, 3.6, l.z);
    lit = lit.add(c.add(0.016).mul(vec3(1.0, 0.52, 0.24)).mul(float(1.5).div(cab2.mul(0.035).add(3))).mul(beyond).mul(tunnelU.engine));
    const head = positionWorld.sub(tunnelU.head);
    const reach = max(head.z, 0);
    const spread = length(head.xy).div(reach.mul(0.42).add(2.4));
    const beam = smoothstep(1.1, 0.2, spread).mul(smoothstep(0.5, 5, reach)).mul(exp(reach.mul(-0.05)));
    lit = lit.add(c.mul(vec3(1.0, 0.78, 0.48)).mul(beam.mul(tunnelU.engine).mul(u.lamps.mul(0.6).add(0.34))));

    // the flame is brightest low in the glass
    lit = select(is(5), vec3(1.0, 0.5, 0.13).mul(float(0.7).sub(l.w.sub(2.47).mul(1.6))), lit);
    // Seen from outside, a little of the evening air hangs in front of the first yards inside a mouth. None
    // of it belongs to the brick deeper in: added there it lifted the dark of the bore to a slate grey.
    const air = atmosphere.aerialAt(positionWorld);
    lining.colorNode = mix(lit.add(c.mul(headlights())), air.rgb, float(1).sub(air.a).mul(0.4).mul(float(1).sub(deep)));
  }

  // ------------------------------------------------------------------ telegraph wires and signal wires
  const wire = new THREE.MeshStandardNodeMaterial({ roughness: 0.45, metalness: 0.6 });
  {
    const iA = attribute('iA', 'vec4');   // start xyz, sag
    const iB = attribute('iB', 'vec4');   // end xyz, thickness
    const t = positionLocal.x;
    const s = positionLocal.y;
    const sag = iA.w.mul(t).mul(float(1).sub(t)).mul(4);
    const point = mix(iA.xyz, iB.xyz, t).sub(vec3(0, sag, 0));
    const dirT = iB.xyz.sub(iA.xyz).sub(vec3(0, iA.w.mul(float(1).sub(t.mul(2))).mul(4), 0));
    const world = modelWorldMatrix.mul(vec4(point, 1)).xyz;
    const toCam = cameraPosition.sub(world);
    const sideDir = normalize(cross(dirT, toCam).add(vec3(0, 1e-5, 0)));
    const viewZ = modelViewMatrix.mul(vec4(point, 1)).z.negate();
    const pixel = max(viewZ, 0.3).mul(2).div(cameraProjectionMatrix.element(int(1)).element(int(1)).mul(screenSize.y));
    const half = max(iB.w.mul(0.5), pixel.mul(0.5));
    wire.positionNode = point.add(sideDir.mul(s.mul(half)));
    const coverage = clamp(iB.w.div(half.mul(2)), 0, 1).toVarying('v_cover');
    wire.colorNode = vec4(vec3(...lin(0x2e2a26)), coverage);
    wire.normalNode = normalize(cameraViewMatrix.mul(vec4(0, 0.8, -0.6, 0)).xyz);
    wire.alphaToCoverage = true;
    wire.side = THREE.DoubleSide;
  }

  // ------------------------------------------------------------------ ivy
  const ivy = new THREE.MeshStandardNodeMaterial({ roughness: 0.78, metalness: 0, side: THREE.DoubleSide, alphaTest: 0.45 });
  {
    const info = attribute('aLeaf', 'vec2');   // tint (0 deep green, 1 gold-green, 2 rust), horizon
    const tex = texture(ivyTexture, uv());
    const green = mix(vec3(0.62, 0.68, 0.55), vec3(1.14, 0.93, 0.56), clamp(info.x, 0, 1));
    const c = tex.rgb.mul(mix(green, vec3(1.75, 0.76, 0.32), clamp(info.x.sub(1), 0, 1))).mul(0.7);
    ivy.colorNode = vec4(c, tex.a);
    ivy.alphaToCoverage = true;
    ivy.receivedShadowPositionNode = positionWorld.add(normalWorldGeometry.mul(max(float(0.14), positionView.z.negate().mul(0.003))));
    const horizon = ctx.horizonVisibility(info.y, atmosphere);
    ivy.userData.horizonNode = horizon;
    const into = pow(max(dot(normalize(positionWorld.sub(cameraPosition)), u.sunDir), 0), 4);
    ivy.emissiveNode = c.mul(vec3(1.4, 1.05, 0.35)).mul(u.sunColor).mul(into.mul(0.75).add(0.02)).mul(u.sunVisible).mul(horizon);
  }

  // ------------------------------------------------------------------ long grass hanging on the cutting banks
  const straw = new THREE.MeshStandardNodeMaterial({ roughness: 0.82, metalness: 0, side: THREE.DoubleSide });
  {
    const info = attribute('aStraw', 'vec4');         // colour, horizon tangent
    // Held in range: under MSAA a pixel centre just outside a hair-thin blade gets values extrapolated far
    // beyond its corners, and the bloom turned one such pixel into what looked like a lamp in the grass.
    const tone = clamp(info.xyz, 0, 1);
    const along = clamp(uv().y, 0, 1);
    straw.colorNode = tone;
    // one soft normal for both faces: a blade is lit through, whichever side is seen
    straw.normalNode = normalize(cameraViewMatrix.mul(vec4(normalWorldGeometry, 0)).xyz);
    straw.receivedShadowPositionNode = positionWorld.add(normalWorldGeometry.mul(max(float(0.14), positionView.z.negate().mul(0.003))));
    const horizon = ctx.horizonVisibility(info.w, atmosphere);
    straw.userData.horizonNode = horizon;
    // dry blades pass the low sun through, brightest toward their tips
    const into = pow(max(dot(normalize(positionWorld.sub(cameraPosition)), u.sunDir), 0), 3);
    straw.emissiveNode = tone.mul(u.sunColor).mul(into.mul(0.9).add(0.04)).mul(along).mul(u.sunVisible).mul(horizon);
  }

  // ------------------------------------------------------------------ rough turf on the slopes of the cuttings
  const turf = new THREE.MeshStandardNodeMaterial({ roughness: 0.97, metalness: 0 });
  {
    const info = attribute('aTurf', 'vec2');          // how fully it covers here, horizon tangent
    const st = uv();                                  // metres along the line, metres down the slope
    // pushed about so that nothing in it ever lines up into a weave
    const bent = st.add(noiseTex.sample(st.div(vec2(1.7, 2.3)).add(vec2(0.07, 0.41))).rg.sub(0.5).mul(0.9));
    const broad = noiseTex.sample(st.div(vec2(11, 7)).add(vec2(0.17, 0.53))).g;
    const mid = noiseTex.sample(st.div(vec2(2.2, 1.6)).add(vec2(0.31, 0.77))).g;
    const thatch = noiseTex.sample(vec2(bent.x.div(0.62), bent.y.div(0.78))).b;   // dead grass lying down the slope
    const tuft = noiseTex.sample(bent.div(0.8).add(vec2(0.63, 0.11))).a;
    let c = mix(vec3(...lin(0x2e2314)), vec3(...lin(0x7c6836)), smoothstep(0.34, 0.66, mid.add(thatch.sub(0.5).mul(0.5))));
    c = mix(c, mix(vec3(...lin(0x1c2610)), vec3(...lin(0x56602a)), thatch), smoothstep(0.47, 0.6, broad.add(mid.sub(0.5).mul(0.45))));
    c = mix(c, vec3(...lin(0x5a3519)), smoothstep(0.6, 0.72, noiseTex.sample(st.div(vec2(6, 4)).add(vec2(0.71, 0.29))).g).mul(0.7));
    c = c.mul(thatch.sub(0.5).mul(0.35).add(1)).mul(smoothstep(0.05, 0.75, tuft).mul(0.75).add(0.5));
    turf.colorNode = c;
    turf.normalNode = bumped(texture(textures.normal, bent.div(1.3)).xy, float(1.1));
    turf.maskNode = info.x.add(mid.sub(0.5).mul(1.5)).add(thatch.sub(0.5).mul(0.5)).greaterThan(0.42);
    turf.userData.horizonNode = ctx.horizonVisibility(info.y, atmosphere);
    turf.polygonOffset = true;
    turf.polygonOffsetFactor = -1;
    turf.polygonOffsetUnits = -2;
  }

  // ------------------------------------------------------------------ station name boards
  const signMaterials = signs.map((s) => {
    const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.42, metalness: 0 });
    const tex = texture(s.texture, uv());
    material.colorNode = tex.rgb.mul(0.78);
    material.emissiveNode = tex.rgb.mul(vec3(1.0, 0.7, 0.4)).mul(u.lamps.mul(0.16));
    return material;
  });

  // ------------------------------------------------------------------ warm pools of light under lamps at dusk
  const glow = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  glow.fog = false;
  {
    const r = length(uv().sub(0.5).mul(2));
    const fall = pow(max(float(1).sub(r.mul(r)), 0), 2.2);
    const air = atmosphere.aerialAt(positionWorld);
    glow.colorNode = vec3(1.0, 0.55, 0.2).mul(fall.mul(u.lamps).mul(0.2)).mul(air.a);
    glow.polygonOffset = true;
    glow.polygonOffsetFactor = -2;
    glow.polygonOffsetUnits = -4;
  }

  const named = { built, builtInst, masonry, track, lining, wire, ivy, straw, turf, glow };
  for (const [name, material] of Object.entries(named)) material.name = `structures-${name}`;
  signMaterials.forEach((material, i) => { material.name = `structures-sign-${i}`; });

  return { ...named, signMaterials, tunnelU };
}
