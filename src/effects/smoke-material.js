// One instanced draw for every puff of steam, sorted back to front on the CPU. The cards are shaded as
// one body: the broad light comes from where each puff sits across the tube of the plume, and the
// six-way lightmaps add only their fine creases. What only the whole plume can know (how much steam
// lies along a sight line) comes from the low-resolution field, so the bright forward scatter hugs the
// outer silhouette and the thick heart goes dark against the sun. World-space 3D noise tears the cards
// apart as they age; they are softened against the scene depth, faded near the camera and hazed with
// the same aerial perspective as the land behind them.
import * as THREE from 'three/webgpu';
import {
  vec2, vec3, vec4, float, attribute, positionGeometry, positionWorld, positionView, cameraPosition,
  cameraNear, cameraFar, perspectiveDepthToViewZ, texture, texture3D, varying, screenUV, exp,
  sin, cos, dot, normalize, max, mix, pow, smoothstep, saturate, select, clamp, floor, mod, sqrt, length,
} from 'three/tsl';
import {cloudShade} from '../render/lane.js';
import {flash,impact} from '../render/squallLight.js';
import { ATLAS_COLS } from './puff-atlas.js';
import { FIELD_RANGE } from './field.js';

const TILE_CROP = 0.84;

/** An eight-sided card hugging the unit disc: 17% less overdraw than a quad. */
function octagon() {
  const k = 1 / Math.cos(Math.PI / 8);
  const pos = [0, 0, 0];
  const index = [];
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 8 + (i * Math.PI) / 4;
    pos.push(Math.cos(a) * k, Math.sin(a) * k, 0);
    index.push(0, 1 + i, 1 + ((i + 1) % 8));
  }
  return { pos: new Float32Array(pos), index };
}

export function createSmokeRender({ capacity, atlas, noise3d, field, sceneDepth, ctx }) {
  const { atmosphere, g, LAYER, scene } = ctx;
  const geometry = new THREE.InstancedBufferGeometry();
  const card = octagon();
  geometry.setAttribute('position', new THREE.BufferAttribute(card.pos, 3));
  geometry.setIndex(card.index);

  const make = (name) => {
    const attr = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    attr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, attr);
    return attr;
  };
  const buffers = {
    pos: make('iPos'),       // centre (render space), radius
    sprite: make('iSprite'), // rotation, variant (negative = mirrored: -(v+1)), alpha, erosion
    light: make('iLight'),   // plume self-shadow, sky openness, tunnel light, warm firebox glow
    shape: make('iShape'),   // stretch direction in screen space xy, stretch amount, soot
    macro: make('iMacro'),   // where the puff sits across the tube of the plume xyz, break-up
  };
  geometry.instanceCount = 1;

  const uniforms = {
    camRight: g(new THREE.Vector3(1, 0, 0)),
    camUp: g(new THREE.Vector3(0, 1, 0)),
    lightDir: g(new THREE.Vector3(0, 0.2, 1)),
    sun: g(new THREE.Color(1, 0.8, 0.6)),       // direct radiance on a fully lit face
    rim: g(new THREE.Color(1, 0.6, 0.35)),      // forward scatter through the thin silhouette
    core: g(new THREE.Color(0.7, 0.62, 0.56)),  // multiplier for the thick heart seen against the sun
    belly: g(new THREE.Color(0.67, 0.6, 0.51)), // multiplier for the underside
    portal: g(new THREE.Color(0, 0, 0)),        // daylight from a tunnel mouth ahead, through thin edges
    ahead: g(new THREE.Vector3(0, 0, 1)),       // which way that mouth lies
    sky: g(new THREE.Color(0.3, 0.4, 0.55)),    // fill from above
    side: g(new THREE.Color(0.3, 0.3, 0.35)),   // fill from the horizon
    ground: g(new THREE.Color(0.2, 0.15, 0.09)),// bounce from the land below
    glow: g(new THREE.Color(1.0, 0.42, 0.1)),
    sunScreen: g(new THREE.Vector3(0.5, 0, 1.78)),   // where the sun is on screen (uv), and the aspect
    heft: g(0),                                 // 0 .. 1: the big chase-view plume, lit as a deep body
    drift: g(new THREE.Vector3()),              // noise offsets in tiles: 16 m volume
    driftBroad: g(new THREE.Vector3()),         // and the 32 m one that tears the trail
  };

  const iPos = attribute('iPos', 'vec4');
  const iSprite = attribute('iSprite', 'vec4');
  const iLight = attribute('iLight', 'vec4');
  const iShape = attribute('iShape', 'vec4');
  const iMacro = attribute('iMacro', 'vec4');

  const corner = positionGeometry.xy;
  const radius = iPos.w;
  const centre = iPos.xyz;
  const cs = cos(iSprite.x), sn = sin(iSprite.x);
  const turned = vec2(corner.x.mul(cs).sub(corner.y.mul(sn)), corner.x.mul(sn).add(corner.y.mul(cs)));
  const stretched = turned.add(iShape.xy.mul(dot(turned, iShape.xy)).mul(iShape.z));
  const world = centre.add(uniforms.camRight.mul(stretched.x.mul(radius))).add(uniforms.camUp.mul(stretched.y.mul(radius)));

  const mirrored = iSprite.y.lessThan(0);
  const variant = select(mirrored, iSprite.y.negate().sub(1), iSprite.y);
  const flip = select(mirrored, float(-1), float(1));
  const toCam = normalize(cameraPosition.sub(centre));

  // A world direction expressed in the (rotated, maybe mirrored) frame of this card.
  const toCard = (dir) => {
    const sx = dot(dir, uniforms.camRight), sy = dot(dir, uniforms.camUp);
    return vec3(sx.mul(cs).add(sy.mul(sn)).mul(flip), sy.mul(cs).sub(sx.mul(sn)), dot(dir, toCam));
  };
  const vSunDir = varying(normalize(toCard(uniforms.lightDir)), 'vSmokeSun');
  const vUpDir = varying(normalize(toCard(vec3(0, 1, 0))), 'vSmokeUp');

  // Forward scattering: how directly we look into the sun through this puff.
  const cosView = dot(toCam.negate(), uniforms.lightDir);
  const hg = (gg) => float((1 - gg * gg)).div(pow(max(float(1 + gg * gg).sub(cosView.mul(2 * gg)), 0.05), 1.5));
  const vPhase = varying(vec2(hg(0.55), smoothstep(0.1, 0.95, cosView)), 'vSmokePhase');

  const crop = float(TILE_CROP * 0.5);      // the lobes fill the middle of each tile
  const vCard = varying(vec4(corner.x.mul(flip).mul(crop).add(0.5), corner.y.mul(crop).add(0.5), variant, iSprite.w), 'vSmokeCard');
  // alpha, softness, soot, and how much of the low sun the land lets through. The last two share a
  // float and are unpacked here, per vertex, where the value is still exact.
  const vParam = varying(vec4(iSprite.z, clamp(radius.mul(0.5), 0.1, 2.4), iShape.w.fract().div(0.96), iShape.w.floor().div(31)), 'vSmokeParam');
  const vLight = varying(iLight, 'vSmokeLight');
  const vMacro = varying(iMacro, 'vSmokeMacro');
  const vDisc = varying(turned, 'vSmokeDisc');                // where on the card, in screen axes
  const vFog = varying(atmosphere.aerialAt(centre), 'vSmokeFog');

  // ---------------------------------------------------------------- fragment: shape
  const nz = texture3D(noise3d, positionWorld.mul(1 / 16).add(uniforms.drift)).toVar('smokeNoise');
  // A finer octave of the same volume keeps near steam crisp and wispy; a broad one tears the trail.
  const fine = texture3D(noise3d, positionWorld.mul(1 / 4).add(uniforms.drift.mul(3))).toVar('smokeFine');
  const broad = texture3D(noise3d, positionWorld.mul(1 / 32).add(uniforms.driftBroad)).toVar('smokeBroad');
  // The same volume drawn out a little along the line (every scale divides 1024 m, so the origin can
  // shift): the grain lies the way the slipstream pulls the steam, without smearing into flat bands.
  const drawn = texture3D(noise3d, positionWorld.mul(vec3(1 / 4, 1 / 4, 1 / 8)).add(uniforms.drift.mul(2))).toVar('smokeDrawn');
  const erosion = vCard.w;
  const breakUp = vMacro.w;
  const warp = vec2(nz.r.sub(0.5), nz.b.sub(0.5)).mul(erosion.mul(0.07).add(0.062))
    .add(vec2(fine.r.sub(0.5), fine.g.sub(0.5)).mul(erosion.mul(0.06).add(0.02)));
  const local = vCard.xy.add(warp).clamp(0.006, 0.994);
  const tile = vec2(mod(vCard.z.add(0.5).floor(), ATLAS_COLS), floor(vCard.z.add(0.5).floor().div(ATLAS_COLS)));
  const atlasUV = local.add(tile).div(ATLAS_COLS);
  // Old steam is soft and diffuse: lean on smaller mips as it erodes.
  const soften = erosion.mul(erosion).mul(1.25).sub(0.32);
  const lmA = texture(atlas.a, atlasUV).bias(soften).toVar('smokeA');
  const lmB = texture(atlas.b, atlasUV).bias(soften).toVar('smokeB');
  const coverage = lmB.b;
  const inv = float(1).div(max(coverage, 0.004));
  // The same card blurred right down: its own round shading, which is subtracted away below.
  const lowA = texture(atlas.a, atlasUV).level(float(4.2)).toVar('smokeLowA');
  const lowB = texture(atlas.b, atlasUV).level(float(4.2)).toVar('smokeLowB');
  const invLow = float(1).div(max(lowB.b, 0.02));

  // Tearing: cellular lumps and fine grain eat into the thin parts as the puff ages, and the broad
  // noise, which all the cards in one patch of air share, rips clean holes through the whole trail.
  const lumps = nz.g.mul(0.42).add(nz.b.mul(0.2)).add(fine.g.mul(0.38));
  const bite = saturate(float(0.52).sub(lumps).mul(1.9).add(0.5));
  const gap = saturate(float(0.6).sub(broad.r.mul(0.72).add(nz.r.mul(0.28))).mul(3.8)).mul(breakUp);
  // Even young steam has a feathery edge: the finest octaves nibble wherever the card is thin, harder
  // and finer as it ages.
  const fray = saturate(float(0.58).sub(fine.g.mul(0.55).add(fine.b.mul(0.45)))).mul(float(1).sub(coverage))
    .mul(erosion.mul(1.1).add(0.8));
  const cut = erosion.mul(bite).mul(1.22).add(gap.mul(float(0.95).sub(fine.g.mul(0.55)))).add(fray).min(0.985);
  const torn = saturate(coverage.sub(cut).div(max(float(1).sub(cut.mul(0.86)), 0.12)));
  // Young steam keeps a firm lumpy outline. As it ages the low end is cut harder, so what would be a
  // faint see-through sheet breaks into separate wisps instead.
  const plate = smoothstep(erosion.mul(0.13).add(0.025), mix(float(0.74), float(1.0), erosion), torn);
  // Where the trail is breaking up, what is left of a card is combed into filaments, so a fading puff
  // can never hang there as a flat pane.
  const grain = drawn.r.mul(0.46).add(fine.g.mul(0.3)).add(nz.r.mul(0.24));
  const strands = smoothstep(0.33, 0.7, grain);
  // It also loses its outline: a thinning puff dies away softly toward its rim instead of ending on the
  // edge of its card.
  const feather = float(1).sub(smoothstep(0.3, 1.0, length(vDisc)));
  const crisp = plate.mul(mix(float(1), strands.mul(1.4).min(1.12), breakUp.mul(0.92)))
    .mul(mix(float(1), feather.mul(1.45).min(1), breakUp.mul(0.9)));

  // ---------------------------------------------------------------- fragment: light
  /** Six-way lookup: light arriving from direction d (card space). */
  const sixWay = (a, b, d, scale) => {
    const x = select(d.x.greaterThan(0), a.r, a.b);
    const y = select(d.y.greaterThan(0), a.g, a.a);
    const z = select(d.z.greaterThan(0), b.r, b.g);
    const d2 = d.mul(d);
    return x.mul(d2.x).add(y.mul(d2.y)).add(z.mul(d2.z)).mul(scale).saturate();
  };

  // With the sun behind the camera the view-side map is flat, so lean the key toward the flank and top:
  // front-lit steam then keeps its rounded billows instead of turning into one pale sheet.
  const keyDir = normalize(vec3(vSunDir.x, vSunDir.y.add(max(vSunDir.z, 0).mul(0.3)), vSunDir.z.sub(max(vSunDir.z, 0).mul(0.55))));
  const sunCard = sixWay(lmA, lmB, keyDir, inv);
  const detail = clamp(sunCard.sub(sixWay(lowA, lowB, keyDir, invLow)), -0.4, 0.4);
  const upCard = sixWay(lmA, lmB, vUpDir, inv);
  const downCard = sixWay(lmA, lmB, vUpDir.negate(), inv);
  const back = saturate(lmB.g.mul(inv));
  const thickness = lmB.a;
  // The view-side map minus its own average: creases between billows, without a ball-shaped falloff.
  const front = lmB.r.mul(inv).saturate();
  const creases = clamp(front.sub(lowB.r.mul(invLow).saturate()).mul(1.5).add(1), 0.62, 1.24);

  // The normal of the whole plume at this point, roughened by the card's own roundness.
  const disc = vDisc.mul(0.9);
  const dome = sqrt(max(float(1).sub(dot(disc, disc)), 0.1));
  const cardNormal = normalize(uniforms.camRight.mul(disc.x).add(uniforms.camUp.mul(disc.y))
    .add(normalize(cameraPosition.sub(positionWorld)).mul(dome)));
  // The two can cancel to nothing at some pixel, so no bare normalize() here (it would give NaN).
  const lean = vMacro.xyz.mul(1.3).add(cardNormal.mul(0.62)).add(vec3(0, 0.05, 0));
  const body = lean.div(max(length(lean), 0.001));

  // The whole plume along this sight line.
  const seen = texture(field.texture, screenUV).toVar('smokeField');
  // Mottle it with the air's own noise, so the dark heart has billows and rifts of its own instead of
  // following the smooth outline of each gulp.
  const along = seen.r.mul(FIELD_RANGE).mul(nz.r.mul(0.9).add(fine.g.mul(0.45)).add(0.34));
  // The rim follows the plume's true thickness, only lightly broken: if it took the full mottling, thin
  // spots inside the mass would light up as a net of pale outlines.
  const bulk = seen.r.mul(FIELD_RANGE).mul(nz.r.mul(0.3).add(fine.g.mul(0.15)).add(0.78));

  const daylight = vLight.z, open = vLight.y;
  const soot = vParam.z;
  // Self-shadow: mostly the value the eye sees across the plume here, a little of the card's own.
  // Where the plume is thin, light gets right through it, so it cannot lie in the plume's own deep shade:
  // lit by the sky alone, such a layer hangs beside the plume as a flat lilac sheet.
  const shadow = max(mix(vLight.x, seen.g, 0.6), float(1).sub(smoothstep(0.15, 1.5, bulk)).mul(0.58));

  // Billows that belong to the air rather than to any card: sample the cellular noise again a step
  // toward the sun and light the side of each lump that faces it. Overlapping cards agree about where
  // the lumps are, so the relief runs straight across their edges, at two sizes.
  const toSun = uniforms.lightDir;
  const farther = texture3D(noise3d, positionWorld.add(toSun.mul(0.75)).mul(1 / 16).add(uniforms.drift)).g;
  const nearer = texture3D(noise3d, positionWorld.add(toSun.mul(0.2)).mul(1 / 4).add(uniforms.drift.mul(3))).g;
  const relief = clamp(nz.g.sub(farther).mul(1.5).add(fine.g.sub(nearer).mul(0.9)), -0.42, 0.42)
    .mul(uniforms.heft.mul(0.35).add(1));
  // Round heads stand out bright and the clefts between them sink into shade.
  const cleft = saturate(float(0.5).sub(nz.g.mul(0.62).add(fine.g.mul(0.38))).mul(1.6))
    .mul(uniforms.heft.mul(0.6).add(1));

  // The broad key stands a little higher than the true sun: the sky round a low sun lights the crown too,
  // and that is what gives the plume a lit top and a shaded underside.
  const keyBody = normalize(uniforms.lightDir.add(vec3(0, 0.55, 0)));
  const wrapped = saturate(dot(body, keyBody).mul(0.56).add(0.44));
  const key = pow(wrapped, 1.7).mul(0.96).add(sunCard.mul(0.22)).mul(clamp(detail.mul(1.5).add(relief.mul(1.25)).add(1), 0.42, 1.6));
  const direct = uniforms.sun.mul(key.mul(shadow));

  const crown = saturate(body.y.mul(0.5).add(0.5));
  const fill = uniforms.sky.mul(crown.mul(crown).mul(0.72).add(upCard.mul(0.24)).add(0.12))
    .add(uniforms.side.mul(front.mul(0.2).add(0.4)))
    .add(uniforms.ground.mul(saturate(body.y.negate()).mul(0.7).add(0.2)))
    .mul(open.mul(mix(float(0.74), float(1.0), shadow)));

  // Against the sun the deep part of the plume is darker than the sky, and warm.
  const against = vPhase.y;
  // A short march across the screen toward the sun: how much plume stands between this point and the
  // light. The sun-facing outline comes out bright, the far side and the heart stay dark, and every
  // billow is lit from the same side instead of wearing a ring of its own.
  const aspect = vec2(uniforms.sunScreen.z, 1);
  const away = uniforms.sunScreen.xy.sub(screenUV).mul(aspect);
  const step = away.div(max(length(away), 0.08)).div(aspect);
  const between = texture(field.texture, screenUV.add(step.mul(0.022))).r.mul(0.55)
    .add(texture(field.texture, screenUV.add(step.mul(0.058))).r.mul(0.45)).mul(FIELD_RANGE);
  const lining = exp(between.mul(-0.85));
  // And one upward: steam with more steam above it is the underside.
  const above = texture(field.texture, screenUV.sub(vec2(0, 0.03))).r.mul(0.5)
    .add(texture(field.texture, screenUV.sub(vec2(0, 0.075))).r.mul(0.5)).mul(FIELD_RANGE);
  const under = float(1).sub(exp(above.mul(-0.62)));
  const deep = smoothstep(0.3, 3.4, along).mul(float(1).sub(lining.mul(0.7))).mul(smoothstep(0.1, 1.9, between).mul(0.55).add(0.45));
  const heart = mix(vec3(1), uniforms.core, deep.mul(against).mul(float(1).sub(breakUp.mul(0.3))));

  // Warm grey underside: the belly sees the land and the shaded roofs, not the sky.
  // Seen big, its underside is a clear warm grey beneath the white crown.
  const belly = saturate(body.y.negate().mul(uniforms.heft.mul(0.55).add(0.8))
    .add(float(0.86).sub(seen.b).mul(0.7)).add(under.mul(0.72)).add(uniforms.heft.mul(0.1)).sub(0.04));
  const albedo = mix(vec3(0.93, 0.93, 0.935), vec3(0.4, 0.36, 0.34), soot)
    .mul(mix(vec3(1), uniforms.belly, belly));

  // Forward scatter: only where the plume as a whole is thin, which is its outer edge and its wisps.
  // It passes through the steam, so only the land can block it, not the plume's own self-shadow.
  const edge = float(1).sub(smoothstep(0.08, 1.35, bulk));
  const sunReach = vParam.w.mul(0.8).add(0.2);
  // Confined to the thin parts of the card and broken up by the air's own streaks, so that even a lone
  // thin lobe glows in a ragged lining and never fills in as a flat bright pane.
  const thinPart = float(1).sub(coverage.mul(0.68));
  const rim = uniforms.rim.mul(against)
    .mul(edge.mul(back.mul(0.85).add(0.3)).mul(vPhase.x.mul(0.1).add(0.82)).mul(lining.mul(0.85).add(0.28))
      .add(exp(bulk.mul(-1.1)).mul(0.07))
      .add(lining.mul(lining).mul(back).mul(edge.mul(0.8).add(0.2)).mul(0.22)))
    .mul(thinPart.mul(0.4).add(0.62))
    .mul(saturate(relief.mul(0.9).add(0.92)))
    .mul(drawn.r.mul(0.9).add(0.55))
    .mul(sunReach);

  // In a tunnel the light that matters comes in at the mouth ahead and shines through the thin edges.
  const intoMouth = smoothstep(0.45, 0.97, dot(normalize(positionWorld.sub(cameraPosition)), uniforms.ahead));
  const mouth = uniforms.portal.mul(intoMouth.mul(0.85).add(0.15)).mul(edge.mul(0.7).add(0.15))
    .mul(float(1).sub(coverage.mul(0.82))).mul(back.mul(0.7).add(0.3)).mul(float(1).sub(soot.mul(1.1)).max(0));

  const shade=cloudShade().toVar();
  const sunlit=daylight.mul(daylight).mul(shade.mul(.88).oneMinus());
  const cold=mix(vec3(1),vec3(.61,.78,1.09),shade);
  const flashDir=impact.sub(positionWorld);
  const electric=vec3(.4,.58,1).mul(flash).mul(daylight).mul(open)
    .mul(saturate(dot(body,normalize(flashDir))).mul(.63).add(crown.mul(.52)).add(.19))
    .mul(smoothstep(45,340,length(flashDir)).oneMinus());
  // Deep in the heart seen against the sun the cards' own creases are mostly quietened: at full strength
  // their rims show as a net of pale lines inside what should be one dark mass.
  const quiet = deep.mul(against).mul(0.5);
  // In a bore the only fill is what drifts in from the mouth: dim and blue-grey, never warm.
  const boreFill = mix(vec3(0.55, 0.74, 1.06), vec3(1), daylight);
  const lit = albedo.mul(direct.mul(sunlit).mul(lining.mul(0.3).add(0.8))
    // The shaded side keeps its billows too: lit by the sky alone it must not go flat.
    .add(fill.mul(cold).mul(boreFill).mul(daylight.mul(0.86).add(0.14))
      .mul(relief.mul(0.55).sub(cleft.mul(0.26)).mul(float(1).sub(shadow)).add(1))))
    .mul(heart).mul(mix(creases, float(1), quiet)).mul(relief.mul(0.26).sub(cleft.mul(0.15)).add(1.03))
    .add(rim.mul(sunlit).mul(float(1).sub(soot.mul(0.5))))
    .add(mouth)
    .add(uniforms.glow.mul(vLight.w).mul(downCard.mul(0.75).add(0.25)))
    // A touch of light bounced about inside thick steam, so lit cores never look chalky-flat.
    .add(uniforms.sun.mul(thickness.mul(0.03)).mul(shadow).mul(sunlit));
  // As it disperses the steam turns mottled, thicker threads and thinner ones.
  const mottle = drawn.r.sub(0.5).mul(0.3).add(fine.b.sub(0.5).mul(0.2)).mul(breakUp).add(1);
  const hazed=mix(vFog.rgb,lit.mul(mix(vec3(1),vec3(.55,.72,.95),shade.mul(daylight))).add(albedo.mul(electric)).mul(mottle),vFog.a);

  const sceneZ = perspectiveDepthToViewZ(sceneDepth.r, cameraNear, cameraFar);
  const soft = saturate(positionView.z.sub(sceneZ).div(vParam.y));
  const nearCut = smoothstep(0.5, 3.2, positionView.z.negate());
  const weave = saturate(fine.b.sub(0.5).mul(breakUp).mul(1.5).add(1));
  // Out of the daylight, in a bore, the card also dies away softly toward its rim, into haze.
  const haze = mix(float(1), feather.mul(1.35).min(1), float(1).sub(vLight.z).mul(0.85));
  // As it breaks up, half-transparent areas are pushed one way or the other: into steam or into sky.
  const density = saturate(crisp.mul(weave)).mul(vParam.x).mul(haze);
  const resolved = mix(density, smoothstep(0.07, 0.78, density), breakUp.mul(0.85));
  // Where the plume as a whole lies thick, no card may open a pale window through it (the sky and its
  // clouds showed through the joins). The thin outer parts keep their see-through wisps.
  const inner = smoothstep(0.5, 1.9, bulk).mul(float(1).sub(breakUp.mul(0.55)));
  const alpha = resolved.add(resolved.mul(float(1).sub(resolved)).mul(inner.mul(1.15))).mul(soft).mul(nearCut);

  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, depthTest: true });
  material.fog = false;
  material.positionNode = world;
  material.colorNode = vec4(hazed, alpha);
  material.alphaTest = 0.004;

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'steam';
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = 20;
  mesh.layers.set(LAYER.NO_REFLECT);
  scene.add(mesh);

  function commit(count) {
    geometry.instanceCount = Math.max(count, 0);
    mesh.visible = count > 0;
    for (const attr of Object.values(buffers)) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, Math.max(1, count) * 4);
      attr.needsUpdate = true;
    }
  }

  return { mesh, uniforms, buffers, commit };
}
