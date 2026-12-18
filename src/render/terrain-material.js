import {knobs} from '../look.js';
import {laneLight,plantLight} from '../render/lane.js';
// Ground: per-vertex albedo broken up by tiling noise, standing-crop lighting for a low sun,
// and the baked hill shadows. All noise tiles divide 1024 m (floating origin safe).
import {headlights,chassisShade} from '../render/lamps.js';
import * as THREE from 'three/webgpu';
import {
  Fn, vec2, vec3, float, attribute, positionWorld, positionView, cameraPosition, normalGeometry, texture,
  mix, smoothstep, max, dot, pow, normalize, cos, sin, abs, floor, fract, fwidth, step, transformNormalToView, vertexColor, diffuseColor, time,
} from 'three/tsl';
import {impression} from '../drive/clay.js';
import {cloudShade} from './lane.js';
import {rainAmount} from './weather.js';
import {flash,impact} from './squallLight.js';
import {soil, reliefMap,chips,chipsNR,dust} from './finish.js';
import { SunlitGroundMaterial } from './groundlight.js';
import { groundMask, maskCentre, maskStrength } from '../vegetation/crop-shadow.js';
import { length } from 'three/tsl';
import { SUN_AZIMUTH } from '../world/config.js';

/** 0 where a distant ridge hides the sun, 1 where it is seen; `horizon` is the baked skyline tangent. */
export function horizonVisibility(horizon, atmosphere) {
  return smoothstep(horizon.sub(0.014), horizon.add(0.03), atmosphere.uniforms.sunTan);
}

export function createTerrainMaterial({ textures, atmosphere }) {
  const u = atmosphere.uniforms;
  const material = new SunlitGroundMaterial({ roughness: 1, metalness: 0 });
  const weights = attribute('aWeights', 'vec4');
  const extra = attribute('aExtra', 'vec4');
  const field = attribute('aField', 'vec2');           // x: how clearly drill rows show, y: their direction
  const noise = texture(textures.noise);
  const slopes = texture(textures.normal);
  const xz = positionWorld.xz;
  const lane=laneLight(), zRoad=lane.worldZ;
  const wheelX=lane.offset.sub(sin(zRoad.mul(.191)).mul(.108)).sub(sin(zRoad.mul(.53)).mul(.049));
  const laneUV=vec2(positionWorld.x,zRoad.negate());
  const stain=noise.sample(laneUV.div(16)).rg.sub(.5);
  const scatter=noise.sample(laneUV.div(3.2)).rg.sub(.5);
  const wearNoise=noise.sample(vec2(wheelX.mul(1.75),zRoad.mul(.27))).g.sub(.5);
  const rag=stain.r.mul(.46).add(scatter.g.mul(.34)).add(wearNoise.mul(.14));
  const edgeD=abs(lane.offset).add(rag);
  const roadMask=smoothstep(2.23,3.31,edgeD).oneMinus().mul(lane.extent);
  const scuff=noise.sample(vec2(wheelX.mul(.87),zRoad.mul(.19))).r.sub(.5);
  const tracks=smoothstep(.198,.408,abs(abs(wheelX).sub(.685)).add(wearNoise.mul(.072)).add(scuff.mul(.15))).oneMinus();
  // Offset neighbouring stone patches, using relief to choose whole pebbles at a transition.
  const rockUV=laneUV.mul(.5).add(stain.mul(.083));
  const uvB=rockUV.mul(1.143).add(vec2(.41,.236));
  const gA=texture(chips,rockUV),gB=texture(chips,uvB);
  const seam=smoothstep(-.072,.072,stain.g.add(scatter.r.mul(.26)).add(gB.a.sub(gA.a).mul(.63)));
  const rockTone=mix(gA,gB,seam);
  const chipNR=mix(texture(chipsNR,rockUV),texture(chipsNR,uvB),seam);
  const pathUV=laneUV.mul(.5).add(stain.mul(.093));
  const fines=texture(dust,pathUV),fineNR=texture(reliefMap,pathUV);
  const leafDetail=dot(fines.rgb,vec3(.3,.59,.11));
  const contact=tracks.add(scatter.r.mul(.42)).add(stain.r.mul(.4)).sub(leafDetail.mul(.91));
  const healed=smoothstep(.28,.65,noise.sample(laneUV.div(vec2(3.2,41))).r.add(stain.g.mul(.44)));
  const loose=smoothstep(.144,.78,contact.add(rockTone.a.sub(.5).mul(.62))).mul(tracks.mul(.81).add(.11)).mul(healed.mul(.45).add(.55));
  const roadNR=mix(fineNR,chipNR,loose);
  // Signed water depth comes from the same hollows that displace the road mesh.
  const rainLevel=float(0.74);
  const fromWheel=abs(abs(wheelX).sub(.685));
  const fineUV=laneUV.mul(1.636).add(scatter.mul(.078));
  const grit=texture(chipsNR,fineUV).rgb;
  const chipsFine=texture(chips,fineUV);
  const shore=noise.sample(laneUV.mul(vec2(.81,.52))).rgb.sub(.5);
  const clod=rockTone.a.sub(.50).mul(.053).add(chipsFine.a.sub(.5).mul(.025));
  const low=field.y.negate().sub(.04);
  const depth=low.sub(clod).add(shore.r.mul(.044)).add(shore.g.mul(.024)).add(shore.b.mul(.012));
  const basin=lane.extent.mul(smoothstep(.001,.12,rainLevel)).mul(smoothstep(.47,.59,fromWheel).oneMinus());
  const edgeAA=fwidth(depth).mul(.62).clamp(.00075,.004);
  const standingWater=smoothstep(edgeAA.negate(),edgeAA,depth).mul(basin).mul(smoothstep(-.017,.003,low));
  const rim=smoothstep(-.016,.002,depth).mul(standingWater.oneMinus()).mul(basin);
  const stamped=impression(positionWorld.x,zRoad).mul(lane.extent).mul(smoothstep(1.05,1.52,abs(lane.offset)).oneMinus())
    .mul(smoothstep(14,32,positionView.z.negate()).oneMinus()).mul(standingWater.oneMinus());
  const drains=noise.sample(laneUV.mul(vec2(.22,.098))).g;
  const damp=max(smoothstep(-.034,.004,depth),tracks.mul(drains.mul(.69).add(.24)).add(stain.g.mul(.36))).clamp(0,1)
    .mul(roadMask).mul(rainLevel).mul(smoothstep(.48,.6,fromWheel).oneMinus());
  const deep=smoothstep(.001,.029,depth);
  // Low wind crosses the pools at an angle. Small wavelets fade out away from the camera.
  const waveUV=vec2(laneUV.x.add(laneUV.y.mul(.54)),laneUV.y.sub(laneUV.x.mul(.54)));
  const waveA=noise.sample(waveUV.mul(vec2(.57,1.32)).add(vec2(time.mul(.022),time.mul(.074)))).rg.sub(.5);
  const waveB=noise.sample(waveUV.yx.mul(vec2(1.71,.89)).sub(vec2(time.mul(.032),time.mul(.041)))).rg.sub(.5);
  const breeze=shore.r.mul(.4).add(.9).mul(smoothstep(8,38,positionView.z.negate()).oneMinus());
  // Two overlapping populations of drops, with a damped wake behind each crown.
  const opening=smoothstep(1696,1702,zRoad).mul(smoothstep(1713,1723,zRoad).oneMinus()).mul(roadMask);
  const closeRut=opening.mul(smoothstep(6,19,positionView.z.negate()).oneMinus());
  function ripples(grid,rate){
    const id=floor(grid);
    const key=fract(sin(dot(id,vec2(117.31,73.64))).mul(18431.2));
    const r=fract(grid).sub(.5).add(vec2(fract(key.mul(13)),fract(key.mul(31))).sub(.5).mul(.29));
    const radius=dot(r,r).add(.000001).sqrt();
    const age=fract(time.mul(rate).add(key));
    const phase=radius.sub(age.mul(.41));
    const band=smoothstep(.004,.098,abs(phase.add(.023))).oneMinus();
    const wave=sin(phase.mul(126)).mul(band).mul(smoothstep(.013,.14,age))
      .mul(smoothstep(.45,.94,age).oneMinus()).mul(smoothstep(.293,.352,radius).oneMinus());
    return r.div(radius).mul(wave);
  }
  const rings=ripples(laneUV.mul(2.54),1.37).add(ripples(laneUV.mul(3.83).add(vec2(.317,.61)),1.79).mul(closeRut).mul(.67))
    .mul(rainAmount).mul(closeRut.mul(.14).add(.18));
  const swell=waveA.mul(vec2(.063,.042)).add(waveB.mul(vec2(.036,.054))).add(rings).mul(breeze);
  const meniscus=deep.oneMinus().mul(.092);
  const surfaceN=normalize(vec3(swell.x.add(roadNR.r.sub(.5).mul(meniscus)),1,swell.y.sub(roadNR.g.sub(.5).mul(meniscus))));
  const incident=normalize(positionWorld.sub(cameraPosition));
  const reflected=incident.sub(surfaceN.mul(dot(incident,surfaceN).mul(2)));
  const grazing=dot(incident.negate(),surfaceN).clamp(0,1).oneMinus();
  const fresnel=pow(grazing,5).mul(.974).add(.026);
  const streak=pow(dot(reflected,normalize(impact.sub(positionWorld))).clamp(0,1),66);
  const openSky=atmosphere.skyReflect(reflected).add(vec3(3.1,4.2,7.8).mul(streak).mul(flash));
  const sparkle=pow(dot(reflected,u.sunDir).clamp(0,1),1450).mul(u.sunVisible).mul(3.2);
  // A discontinuous film sits on the compressed parts of the clay between pools.
  const filmGrain=chipNR.rg.sub(.5).mul(.66).add(grit.xy.sub(.5).mul(.44)).add(shore.rg.mul(.067));
  const filmN=normalize(vec3(filmGrain.x,1,filmGrain.y.negate()).add(normalGeometry.mul(.68)));
  const filmInc=dot(incident.negate(),filmN).clamp(0,1);
  const filmR=incident.add(filmN.mul(filmInc.mul(2)));
  const filmF=pow(filmInc.oneMinus(),5).mul(1.36).add(.021);
  const filmHeight=chipsFine.a.sub(.5).mul(.75).add(rockTone.a.sub(.5)).add(shore.g.mul(.37)).add(scatter.g.mul(.21));
  const coatWet=closeRut.mul(basin).mul(smoothstep(.18,.44,fromWheel.add(shore.b.mul(.12))).oneMinus())
    .mul(smoothstep(-.17,.23,filmHeight).mul(-.81).add(1)).mul(standingWater.oneMinus()).mul(rainLevel);
  const poolWake=rings.x.mul(.62).add(rings.y).mul(closeRut).mul(.79);
  const filmLight=openSky.mul(.62).add(vec3(.22,.26,.38).mul(u.sunVisible))
    .mul(smoothstep(.014,.146,filmR.y)).mul(filmF).mul(shore.r.mul(.67).add(.93))
    .add(u.sunColor.mul(pow(dot(filmR,u.sunDir).clamp(0,1),155)).mul(u.sunVisible).mul(1.84));
  const wetSky=openSky.add(u.sunVisible.mul(vec3(.092,.114,.18))).mul(fresnel.mul(.98).add(.17).mul(deep.mul(.24).add(.76))).add(u.sunColor.mul(sparkle))
    .mul(closeRut.mul(.54).add(1).add(poolWake.mul(4.4))).mul(standingWater)
    .add(vec3(.48,.285,.119).mul(standingWater).mul(closeRut).mul(u.sunVisible)
      .mul(smoothstep(.22,.72,reflected.x.add(swell.x.mul(4.3)))).mul(fresnel.add(.28)))
    .add(filmLight.mul(coatWet).mul(.93)).mul(lane.sky).mul(chassisShade());
  const groundUV=xz.div(4);
  const sand=texture(soil,groundUV).rgb;
  const roughSoil=texture(reliefMap,groundUV).rgb;
  const closeSoil=smoothstep(12,65,positionView.z.negate()).oneMinus().mul(extra.x.saturate().oneMinus()).mul(weights.w.saturate().oneMinus());
  const closeBump=closeSoil.mul(smoothstep(4,22,positionView.z.negate()).oneMinus());
  const sunFlat = vec3(Math.sin(SUN_AZIMUTH), 0, Math.cos(SUN_AZIMUTH));

  const horizonNode = horizonVisibility(extra.w, atmosphere);
  material.userData.horizonNode = horizonNode;

  // The mesh only knows the cinder edge to about a metre. Break it up per pixel into ragged tongues.
  const ragged = () => smoothstep(0.34, 0.66, extra.x.add(noise.sample(xz.div(4)).g.sub(0.5).mul(0.9))
    .add(noise.sample(xz.div(2)).r.sub(0.5).mul(0.35)).mul(smoothstep(0.02, 0.14, extra.x)));

  // 4 cm ground footprint. Trace toward the sun through nearby canopy heights.
  const cropMap = texture(groundMask);
  const visibility = Fn(()=>{
    const rel=xz.sub(maskCentre).toVar();
    const local=rel.div((globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true)?30.72:61.44).add(.5).toVar();
    const influence=smoothstep((globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true)?7:16,(globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true)?12:27,length(xz.sub(cameraPosition.xz))).oneMinus().mul(maskStrength);
    const self=cropMap.sample(local).level(0).toVar();
    const across=dot(xz,vec2(sunFlat.z,sunFlat.x.negate()));
    const along=dot(xz,sunFlat.xz);
    const streak=noise.sample(vec2(across.mul(2),along.mul(.18))).r;
    const fleck=noise.sample(xz.mul(2)).b;
    const split=streak.sub(.5).mul(.52).add(fleck.sub(.5).mul(.21));
    const foot=smoothstep(.03,1,self.r.add(split.mul(.36))).mul(.78);
    const slope=max(.075,u.sunTan).toVar();
    const shade=float(0).toVar();
    const ray=sunFlat.xz.div((globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true)?30.72:61.44);
    for(const step of (globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true)?[.16,.52,1.04,1.86]:[.12,.26,.44,.67,.91,1.21,1.58,2.0,2.49,3.04]){
      const d=split.mul(.17).add(step);
      const sample=cropMap.sample(local.add(ray.mul(d))).level(0).toVar();
      const layer=smoothstep(.01,.32,sample.g.add(split.mul(.32)).sub(slope.mul(d)));
      shade.addAssign(layer.mul(sample.r).mul(1-step*.24));
    }
    const sunlight=u.sunVisible.mul(smoothstep(-.02,.04,u.sunDir.y)).mul(horizonNode);
    const bristles=noise.sample(vec2(across.mul(7),along.mul(.28))).a;
    const breakup=bristles.mul(.86).add(streak.mul(1.44)).add(.04);
    const cast=smoothstep(.025,1.22,shade.mul((globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true)?2.1:1).mul(breakup)).mul(sunlight).mul(.88);
    return mix(float(1),foot.oneMinus().mul(cast.oneMinus()),influence);
  })();
  const albedo = Fn(() => {
    const grass = weights.x, wheat = weights.y, forest = weights.z, rock = weights.w;
    const cinder = ragged().toVar(), wet = extra.y, road = extra.z;
    const c = vertexColor().rgb.toVar();
    const n2 = noise.sample(xz.div(2));
    const n8 = noise.sample(xz.div(8));
    const n32 = noise.sample(xz.div(32));
    const n256 = noise.sample(xz.div(256));

    // Broad drifts of tone so no field reads as one flat colour. The two turned lattices below break up
    // the repeat of any single tile (all of them still close exactly over 1024 m along the line).
    const turnedA = noise.sample(vec2(xz.x.add(xz.y.mul(2)), xz.x.mul(2).sub(xz.y)).div(512));
    const turnedB = noise.sample(vec2(xz.x.mul(3).sub(xz.y), xz.x.add(xz.y.mul(3))).div(256));
    c.mulAssign(n256.r.sub(0.5).mul(0.42).add(1));
    c.mulAssign(n32.g.sub(0.5).mul(0.22).add(1));
    c.mulAssign(turnedB.g.sub(0.5).mul(0.3).add(1));

    // Grass: tufts and shadowed gaps, with straw showing through in irregular patches.
    const tuft = n8.g.sub(0.5).mul(0.75).add(n2.b.sub(0.5).mul(0.8));
    c.mulAssign(float(1).add(tuft.mul(grass)));
    const strawed = turnedB.r.mul(0.62).add(turnedA.g.mul(0.38));
    c.assign(mix(c, c.mul(vec3(1.34, 1.16, 0.68)), smoothstep(0.5, 0.72, strawed).mul(grass).mul(0.7)));
    // Damp hollows and green regrowth in big soft-edged patches across stubble and turf.
    const green = smoothstep(0.53, 0.72, turnedA.r).mul(max(grass, field.x)).mul(0.55);
    c.assign(mix(c, c.mul(vec3(0.74, 0.9, 0.62)), green));

    // Standing crop: grain in clumps, drawn out along the drills (the field's own way, not the world's: a
    // streak across the rows of cut stubble made a plaid of it).
    const run = mix(vec2(xz.x, xz.y), vec2(xz.y, xz.x.negate()), step(0.5, field.y));
    const drill = noise.sample(run.mul(vec2(1 / 2, 1 / 16))).b;
    c.mulAssign(float(1).add(drill.sub(0.5).mul(wheat).mul(0.55).mul(smoothstep(0.2, 0.6, wheat))));
    c.mulAssign(float(1).add(n8.a.sub(0.5).mul(wheat).mul(0.34)));

    // Drill rows about a metre apart along each field's own direction. The coordinate counts rows, and it
    // moves by whole rows when the floating origin jumps. Rows too fine for the pixels fade to their mean.
    const along = mix(xz.x.mul(4).sub(xz.y).mul(0.25), xz.x.add(xz.y.mul(4)).mul(0.25), step(0.5, field.y)).toVar();
    // Drilled lines run true: they only wander gently. (Bent hard by noise they read as ripples in sand.)
    const row = along.add(n8.g.sub(0.5).mul(0.22)).add(n32.r.sub(0.5).mul(0.55));
    const fine = fwidth(along).toVar();
    const shown = smoothstep(0.46, 0.16, fine).mul(field.x);
    // A row is a string of tufts, not a painted line: clumps of cut stalks with gaps and shade between.
    const clumps = n2.a.sub(0.5).mul(1.5).add(n2.b.sub(0.5).mul(0.9));
    const straw = smoothstep(-0.55, 0.7, cos(row.mul(Math.PI * 2)).add(clumps));
    // The rows thin out, thicken and vanish altogether in places.
    const broken = smoothstep(0.24, 0.72, turnedB.b.mul(0.55).add(n8.r.mul(0.45)));
    c.mulAssign(mix(vec3(1), mix(vec3(0.7, 0.65, 0.58), vec3(1.18, 1.15, 1.08), straw), shown.mul(broken)));
    // The combine leaves a windrow of loose straw every eight rows, pale on top with its own shadow beside
    // it: the straight lines that still show when the single rows are long gone, and where bales get dropped.
    const swathe = row.mul(Math.PI / 4).toVar();
    const wide = smoothstep(2.2, 0.7, fine).mul(field.x);
    // Far off they fade out, or the hills read as ruled with contour lines.
    // No two swaths lie alike: some thick, some thin, a few already gathered up. (The count repeats every
    // thirty-two swaths, which is a whole number of the steps the floating origin takes.)
    const swathIndex = floor(swathe.div(Math.PI * 2).add(0.5)).mod(32);
    const weight = fract(swathIndex.mul(0.381966).add(n32.g.mul(0.35))).mul(1.25).min(1);
    const windrow = broken.mul(0.55).add(0.45).mul(weight).mul(smoothstep(360, 150, positionView.z.negate()))
      .mul(smoothstep(0.035, 0.012, float(1).sub(normalGeometry.y)));
    // A narrow ridge of loose straw, lumpy along its length, with a thinner line of shade against it.
    const heap = smoothstep(0.89, 0.96, cos(swathe).add(n2.b.sub(0.5).mul(0.2))).mul(n2.g.mul(0.9).add(0.55).min(1));
    c.mulAssign(mix(vec3(1), vec3(1.32, 1.28, 1.15), heap.mul(wide).mul(windrow)));
    c.mulAssign(float(1).sub(smoothstep(0.92, 0.985, cos(swathe.add(0.66)).add(n2.b.sub(0.5).mul(0.12))).mul(wide).mul(windrow).mul(0.3)));
    // Clumps of regrowth and bare scuffed soil a few metres across, which carry the grain to the horizon.
    const clump = n32.b.mul(0.45).add(n8.g.mul(0.55));
    c.mulAssign(float(1).add(clump.sub(0.5).mul(field.x).mul(0.6)));
    c.assign(mix(c, vec3(0.19, 0.125, 0.06), smoothstep(0.6, 0.74, clump.mul(0.6).add(n8.r.mul(0.4))).mul(field.x).mul(0.5)));
    // Chaff and bare soil between the stalks: grain that survives well beyond the rows.
    c.mulAssign(float(1).add(n2.a.sub(0.5).mul(field.x).mul(0.45)));
    // Pairs of wheel tracks every sixteen rows, wide enough to stay visible from the air.
    const tram = smoothstep(0.972, 0.996, abs(cos(along.mul(Math.PI / 16)))).mul(field.x)
      .mul(smoothstep(0.9, 0.35, fine)).mul(smoothstep(700, 140, positionView.z.negate()));
    c.mulAssign(float(1).sub(tram.mul(0.2)));

    // Seen from far off at a grazing angle the fine grain above averages away to a bare sheet, so turf and
    // crop also carry tussocks and thin places a few metres across, which still read at half a kilometre.
    const tussock = noise.sample(vec2(xz.x.add(xz.y), xz.y.sub(xz.x)).div(64)).b;
    const thin = noise.sample(vec2(xz.x.mul(2).add(xz.y), xz.y.mul(2).sub(xz.x)).div(128)).g;
    const cover = max(grass, wheat.mul(0.7));
    c.mulAssign(float(1).add(tussock.sub(0.5).mul(cover).mul(0.55)));
    c.assign(mix(c, c.mul(vec3(0.68, 0.66, 0.55)), smoothstep(0.58, 0.74, thin).mul(cover).mul(0.65)));

    // Rough hillsides are a patchwork: rust bracken, dark olive scrub, and rock showing through the turf.
    const steep = smoothstep(0.012, 0.085, float(1).sub(normalGeometry.y)).mul(float(1).sub(wheat)).mul(float(1).sub(cinder))
      .mul(float(1).sub(field.x)).toVar();
    const bracken = smoothstep(0.52, 0.66, turnedB.r.mul(0.55).add(tussock.mul(0.45)));
    c.assign(mix(c, vec3(0.17, 0.082, 0.021).mul(n8.g.add(0.5)), bracken.mul(steep).mul(0.85)));
    const scrub = smoothstep(0.55, 0.68, thin.mul(0.5).add(n32.g.mul(0.5)));
    c.assign(mix(c, vec3(0.036, 0.047, 0.013).mul(n8.b.mul(1.4).add(0.35)), scrub.mul(steep).mul(0.85)));
    const outcrop = smoothstep(0.62, 0.76, turnedA.g.mul(0.6).add(turnedB.r.mul(0.4)).add(rock.mul(0.1)));
    c.assign(mix(c, vec3(0.2, 0.18, 0.15).mul(n8.a.mul(1.1).add(0.35)), outcrop.mul(steep).mul(0.8)));

    // Far crop is a deeper gold than the bare vertex colour suggests: out there the eye looks into the
    // standing stalks and their shade, not down on a sheet of straw.
    const away = smoothstep(45, 170, positionView.z.negate());
    // Deepest looking into the sun, where it also has to stand darker than the bright sky behind.
    const into0 = smoothstep(-0.35, 0.55, dot(normalize(positionWorld.xz.sub(cameraPosition.xz).add(vec2(1e-4, 0))), sunFlat.xz));
    c.mulAssign(mix(vec3(1), mix(vec3(0.86, 0.74, 0.52), vec3(0.74, 0.6, 0.37), into0), wheat.mul(away)));
    // Wind lays the standing crop over in long travelling patches: darker where the ears dip, pale and
    // silky where they turn their sides to the sun. Two sizes, drifting at different speeds.
    const blow = vec2(0.86, 0.51).mul(time);
    const gust = noise.sample(vec2(xz.x.add(xz.y.mul(0.5)), xz.y.mul(2).sub(xz.x)).div(64).sub(blow.mul(0.045))).g;
    c.mulAssign(float(1).add(gust.sub(0.5).mul(wheat).mul(0.72)));
    // Grain that holds right out to the horizon: clumps a few metres across with their own shade. (This
    // and the patches below reuse lattices already sampled above: the ground fills much of the screen.)
    c.mulAssign(float(1).add(turnedB.b.sub(0.5).mul(max(wheat, field.x.mul(0.7))).mul(0.55).mul(away)));
    // Scalds and wet corners: great uneven areas of bare earth and rank green that break up a field.
    const scald = n256.g.mul(0.7).add(turnedA.r.mul(0.3));
    const worked = max(field.x, wheat.mul(0.6));
    c.assign(mix(c, c.mul(vec3(0.62, 0.5, 0.38)), smoothstep(0.56, 0.7, scald).mul(worked).mul(0.8)));
    c.assign(mix(c, c.mul(vec3(1.2, 1.18, 1.08)), smoothstep(0.4, 0.26, scald).mul(worked).mul(0.7)));
    // Sprayer wheelings every sixteen metres, and lodged patches where the wind has laid the crop over.
    const lanes = mix(xz.x.mul(4).sub(xz.y).mul(0.25), xz.x.add(xz.y.mul(4)).mul(0.25), step(0.5, field.y));
    const wheelings = smoothstep(0.95, 0.99, abs(cos(lanes.mul(Math.PI / 16)))).mul(wheat).mul(smoothstep(2.4, 0.6, fwidth(lanes)));
    c.mulAssign(float(1).sub(wheelings.mul(0.42)));
    // Strips of the field ripen at different rates, along the way it was drilled.
    // (`lanes` moves by whole turns of this wave when the floating origin jumps)
    const strip = sin(lanes.mul(Math.PI / 32).add(n256.g.mul(7)));
    c.mulAssign(mix(vec3(1), mix(vec3(0.84, 0.86, 0.82), vec3(1.14, 1.1, 1.02), smoothstep(-0.5, 0.5, strip)), wheat.mul(away)));
    const lodged = smoothstep(0.6, 0.76, turnedA.g.mul(0.5).add(n32.r.mul(0.5)));
    c.assign(mix(c, c.mul(vec3(1.2, 1.18, 1.12)), lodged.mul(wheat).mul(0.7)));

    // Woodland floor: leaf litter flecks over dark soil.
    const litter = smoothstep(0.58, 0.82, n2.g).mul(forest);
    c.assign(mix(c, vec3(0.13, 0.072, 0.024), litter.mul(0.6)));
    c.mulAssign(float(1).add(n8.r.sub(0.5).mul(forest).mul(0.7)));

    // Rock: bedding planes stretched along the slope, with lichen-pale faces.
    const bed = noise.sample(vec2(xz.x.add(xz.y).div(64), positionWorld.y.div(8))).g;
    c.assign(mix(c, c.mul(bed.mul(1.5).add(0.25)), rock));
    c.assign(mix(c, vec3(0.21, 0.2, 0.17), smoothstep(0.62, 0.86, n8.r).mul(rock).mul(0.45)));

    // Cinders beside the track and gravel on the roads: two sizes of stone, so it reads as loose grit.
    const pebble = noise.sample(xz.div(4)).a;
    const grit = noise.sample(xz).a;
    c.mulAssign(mix(float(1), pebble.mul(0.7).add(0.7), max(cinder, road.mul(0.45))));
    c.mulAssign(mix(float(1), grit.mul(0.34).add(0.86), cinder));
    // Warm brown dirt has worked in among the grit in places.
    c.assign(mix(c, c.mul(vec3(1.5, 1.14, 0.72)), cinder.mul(smoothstep(0.42, 0.72, n8.g))));
    // Its outer edge is ragged: rusty earth and dead grass work in among the cinders in tongues.
    const toe = extra.x.mul(float(1).sub(extra.x)).mul(4);
    c.assign(mix(c, vec3(0.19, 0.135, 0.065), toe.mul(smoothstep(0.38, 0.68, n2.g)).mul(0.9)));
    // Where the ragged edge bites back into the cinder it shows the dead grass beneath, not cinder colour.
    c.assign(mix(c, vec3(0.17, 0.128, 0.058).mul(n2.b.add(0.5)), max(extra.x.sub(cinder), 0.0).mul(1.4).saturate()));

    // Seen close, the soil between the blades lies in their shade: darker and greener than the turf's
    // colour from afar, so the gaps between tufts read as depth rather than as bare sand.
    const under = max(grass, wheat.mul(0.75)).mul(float(1).sub(cinder)).mul(smoothstep(75, 24, positionView.z.negate()));
    c.mulAssign(mix(vec3(1), vec3(0.6, 0.62, 0.5), under));
    const soil = smoothstep(0.45, 0.9, wheat).mul(float(1).sub(cinder)).mul(smoothstep(96, 34, positionView.z.negate()));
    c.assign(mix(c, vec3(0.055, 0.037, 0.013).mul(n2.b.add(0.55)), soil.mul(0.88)));

    const soilValue=dot(sand,vec3(.2126,.7152,.0722)).mul(5.5).clamp(.18,1.85);
    c.assign(mix(c,c.mul(soilValue.mul(.68).add(.32)).add(sand.mul(.14)),closeSoil.mul(.84)));
    c.mulAssign(float(1).sub(wet.mul(0.42)));
    const variation=stain.r.mul(.36).add(scatter.g.mul(.23)).add(wearNoise.mul(.14)).add(1);
    const turf=fines.rgb.mul(vec3(.78,1.25,.51)).add(vec3(.026,.043,.005));
    const worn=mix(turf,turf.mul(vec3(1.67,1.06,1.09)).add(vec3(.033,.016,.005)),tracks);
    const gritTone=dot(chipsFine.rgb,vec3(.3,.59,.11)).sub(.14).mul(1.24).clamp(-.21,.38);
    const mud=max(loose,damp.mul(.89)).max(tracks.mul(.77));
    const pocket=rockTone.a.sub(.51).mul(1.6).add(chipsFine.a.sub(.5).mul(.79)).clamp(-.48,.65);
    const silt=mix(vec3(.64,.485,.39),vec3(1.02,.93,.84),smoothstep(-.23,.32,pocket));
    const mineral=rockTone.rgb.mul(silt).mul(gritTone.mul(1.47).add(1)).mul(pocket.add(1));
    const mashed=closeRut.mul(smoothstep(.68,1.31,abs(wheelX)).oneMinus());
    const darkBed=mix(worn,mineral,mud.max(mashed.mul(.58))).mul(variation).mul(mix(vec3(1),vec3(.76,.55,.44),mashed)).mul(damp.mul(-.48).add(1)).mul(rim.mul(-.42).add(1)).mul(coatWet.mul(-.52).add(1));
    // Short, world-locked relief shadow. Samples use the same UV seam and two projections as the mud.
    const rayUV=vec2(u.sunDir.x,u.sunDir.z.negate()).div(max(.12,length(u.sunDir.xz)));
    const shadowAt=(r)=>{
      const offset=rayUV.mul(r*.5);
      const h=mix(texture(chips,rockUV.add(offset)).a,texture(chips,uvB.add(offset.mul(1.143))).a,seam);
      return h.sub(rockTone.a).mul(.053).sub(max(.025,u.sunTan).mul(r));
    };
    const occluder=max(shadowAt(.011),max(shadowAt(.027),shadowAt(.061)));
    const fineDrop=texture(chips,fineUV.add(rayUV.mul(.013))).a.sub(chipsFine.a).mul(.025).sub(max(.025,u.sunTan).mul(.008));
    const penumbra=smoothstep(.00045,.0075,max(occluder,fineDrop)).mul(.64);
    const hollow=smoothstep(-.31,-.03,pocket).oneMinus().mul(.22);
    const sunlight=u.sunVisible.mul(smoothstep(-.015,.043,u.sunDir.y)).mul(cloudShade().mul(.77).oneMinus());
    const micro=penumbra.mul(sunlight).add(hollow).mul(knobs.micro).mul(mud)
      .mul(smoothstep(8,31,positionView.z.negate()).oneMinus()).mul(standingWater.oneMinus());
    const driveBed=mix(darkBed.mul(micro.oneMinus()),mix(darkBed.mul(.72),vec3(.053,.039,.021),deep),standingWater);
    const stubbleRim=smoothstep(2.02,2.91,edgeD).mul(smoothstep(2.97,3.94,edgeD).oneMinus()).mul(lane.extent);
    // Continue the colour and texture of standing grain beyond the last crossed cards.
    const distant=smoothstep(89,229,positionView.z.negate()).mul(lane.extent);
    const strawMask=smoothstep(2.92,4.24,edgeD).mul(smoothstep(29,40,abs(lane.offset)).oneMinus());
    const rows=noise.sample(vec2(wheelX.mul(.37),zRoad.mul(.091))).rg.sub(.5);
    const strawTone=vec3(.39,.219,.044).mul(vec3(knobs.cropR,knobs.cropG,knobs.cropB)).mul(stain.r.mul(.30).add(rows.g.mul(.34)).add(scatter.g.mul(.44)).add(1));
    c.assign(mix(c,strawTone,distant.mul(strawMask).mul(knobs.density).mul(.71)));
    const roadGrass=smoothstep(.24,.43,fromWheel.add(scuff.mul(.14))).mul(distant);
    const mottled=turf.mul(rows.r.mul(.53).add(stain.g.mul(.47)).add(.85)).add(vec3(.028,.021,.004));
    c.assign(mix(c,mix(driveBed,mottled,roadGrass.mul(.68)).mul(stamped.mul(-.82).add(1)),roadMask));
    c.assign(mix(c,sand.mul(vec3(.78,.89,.53)).add(driveBed.mul(.13)),stubbleRim.mul(.44)));
    return c.mul(mix(visibility,visibility.mul(.58).add(.42),roadMask.mul(smoothstep(1.03,1.83,edgeD).oneMinus()))).mul(chassisShade());
  })();
  material.colorNode = albedo;
  material.roughnessNode=mix(mix(mix(float(1),roughSoil.z.mul(.55).add(.42),closeSoil).sub(extra.y.mul(.42)).clamp(.28,1),
    roadNR.b.mul(.72).add(.21).sub(tracks.mul(.057)).clamp(.48,.97),roadMask).sub(damp.mul(.43)).sub(rim.mul(.19)).sub(stamped.mul(.28)).sub(coatWet.mul(.38)).max(.139),deep.mul(-.079).add(.174),standingWater);

  material.normalNode = Fn(() => {
    const near = smoothstep(320, 30, positionView.z.negate());
    const a = slopes.sample(xz.div(8)).xy.sub(0.5);
    const b = slopes.sample(xz.div(64)).xy.sub(0.5);
    // Broad bumps on bare cinders catch a grazing sun like ripples on water, so they are kept flat.
    const rough = float(0.55).add(weights.w.mul(1.4)).sub(extra.x.mul(0.4));
    const n = normalGeometry.toVar();
    n.addAssign(vec3(roughSoil.x.sub(.5),0,roughSoil.y.sub(.5)).mul(closeBump).mul(.86).mul(roadMask.oneMinus()));
    n.addAssign(vec3(a.x, 0, a.y).mul(near).mul(rough).add(vec3(b.x, 0, b.y).mul(rough).mul(0.55)));
    // Standing grass and wheat catch a low sun on their sides, so lean the shading toward it.
    const standing = weights.y.mul(0.85).add(weights.x.mul(0.55));
    n.addAssign(sunFlat.mul(standing.mul(0.6)));
    const face=vec3(roadNR.r.sub(.5),0,roadNR.g.sub(.5).negate());
    const detail=smoothstep(9,53,positionView.z.negate()).oneMinus().mul(2.12);
    const pin=vec3(grit.x.sub(.5),0,grit.y.sub(.5).negate()).mul(tracks.mul(.89).add(.08));
    const rN=normalGeometry.add(face.mul(detail).mul(loose.mul(.58).add(.68))).add(pin.mul(detail));
    return transformNormalToView(normalize(mix(mix(n,rN,roadMask),surfaceN,standingWater)));
  })();

  // The low sun catches whatever stands up from the ground: blades and stubble over turf and crop, the faces
  // of loose stones on the cinders. Bare rock and woodland floor are left to plain physical shading.
  const standingCover = max(weights.x, weights.y).mul(0.85).add(field.x.mul(0.6)).min(1);
  const stones = noise.sample(xz.div(2)).a.sub(0.5).mul(0.5);
  material.sunlit.lift = mix(mix(float(.13),float(.46),standingCover),float(.035),roadMask)
    .add(extra.x.mul(stones.add(0.2)))
    .mul(float(1).sub(weights.w)).mul(float(1).sub(weights.z.mul(0.8))).mul(float(1).sub(extra.y.mul(0.6)));
  // Only wet shore and mud keep a real sheen.
  material.sunlit.specular = mix(mix(float(.07),float(1),extra.y),float(.62),roadMask).mul(visibility).mul(standingWater.mul(-.86).add(1));
  // Looking into the sun, crops and grass glow along their edges. The glow is the sun's own light, so every
  // shadow that falls across the field takes it away.
  const toEye = normalize(cameraPosition.sub(positionWorld));
  const into = pow(max(dot(toEye.negate(), u.sunDir), 0), 5);
  material.sunlit.glow = diffuseColor.rgb.mul(into.mul(weights.y.add(weights.x.mul(0.6))).mul(0.11)).mul(u.sunVisible);

  // Warm light thrown back by the sunlit country all round, so ground in shadow keeps its own colour.
  material.emissiveNode=albedo.mul(u.bounce.mul(.75).mul(lane.sky).add(lane.bounced.mul(.62)).add(headlights()).add(roadMask.mul(u.sunVisible).mul(.31))).add(wetSky);
  material.aoNode = u.groundFill.mul(lane.sky);

  return material;
}
