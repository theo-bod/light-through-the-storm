// One atmosphere for everything: the sky dome, the aerial-perspective fog, the environment light and the
// water's sky reflection all call the same functions with the same uniforms, so distant land dissolves into
// exactly the colour of the sky behind it.
import * as THREE from 'three/webgpu';
import {
  Fn, vec2, vec3, vec4, float, exp, abs, select, max, min, dot, mix, pow, smoothstep, length, normalize,
  positionWorld, positionLocal, cameraPosition, positionWorldDirection, output, texture, time, fract, floor, sin, step,
  cameraProjectionMatrix, modelViewMatrix,
} from 'three/tsl';
import {knobs} from '../look.js';
import {flash,sourceRay,stormClock,stormRate} from './squallLight.js';
import {stormMap} from './finish.js';
import {laneOrigin,cloudShade,foldsAt} from './lane.js';
import {eye,cloudBank,groundMist} from './banks.js';
import { g } from './globals.js';
import { SUN_AZIMUTH } from '../world/config.js';
import { deg } from '../core/math.js';
import { createFarRidges } from './ridges.js';

export function createAtmosphere({ renderer, scene, textures }) {
  const u = {
    sunDir: g(new THREE.Vector3(0, 0.15, 1)),     // true direction toward the sun (may dip below the horizon)
    lightDir: g(new THREE.Vector3(0, 0.15, 1)),   // direction of the key light (never below 1.8°)
    sunTan: g(0.15),                              // tan(true elevation), compared with baked horizon tangents
    sunColor: g(new THREE.Color()),
    sunIntensity: g(5),
    sunVisible: g(1),
    zenith: g(new THREE.Color()), mid: g(new THREE.Color()),
    horizonSun: g(new THREE.Color()), horizonAway: g(new THREE.Color()),
    glow: g(new THREE.Color()), glowStrength: g(1),
    fogSun: g(new THREE.Color()), fogAway: g(new THREE.Color()),
    fogDensity: g(0.0002), valleyDensity: g(0.0018),
    valleyBase: g(-30), valleyFalloff: g(1 / 19),
    cloudLit: g(new THREE.Color()), cloudShade: g(new THREE.Color()), cloudAmount: g(0.45),
    cloudShift: g(new THREE.Vector2()),
    stars: g(0),
    groundBounce: g(new THREE.Color()),
    bounce: g(new THREE.Color()),                 // warm light thrown back by the sunlit country (shadow fill)
    groundFill: g(1),                             // share of the sky light that reaches ground and crop
    lamps: g(0),                                  // 0 in daylight → 1 when lamps and windows are lit
    hazeScale: g(1),                              // interiors and tunnels dim the haze
  };

  const sunFlat = vec2(Math.sin(SUN_AZIMUTH), Math.cos(SUN_AZIMUTH));

  /** Colour of the air looking along rd: what distant things fade into. */
  const hazeColor = Fn(([rd]) => {
    const flat = normalize(rd.xz.add(vec2(1e-5, 0)));
    const toward = max(dot(flat, sunFlat), 0).toVar();
    const side = pow(toward, 3);
    const base = mix(u.fogAway, u.fogSun, side).toVar();
    const mu = max(dot(rd, u.sunDir), 0).toVar();
    base.addAssign(u.glow.mul(pow(mu, 7).mul(0.2).add(pow(mu, 48).mul(0.45))).mul(u.glowStrength));
    const gold=pow(toward,13).mul(smoothstep(.04,.53,flat.x));
    return mix(base,mix(vec3(.091,.128,.213),vec3(.66,.451,.237),gold),smoothstep(.38,2.5,u.sunIntensity).mul(.98));
  });

  /** Optical depth of the valley mist integrated analytically along the view ray. */
  const driftMist=Fn(([rd,dist])=>{
    const depth=groundMist(rd,dist);
    const facing=dot(rd,u.sunDir).clamp(0,1);
    const beam=pow(facing,9).mul(.47).add(.31);
    const tint=mix(vec3(.21,.291,.46),vec3(.87,.675,.408),smoothstep(-.26,.43,rd.x));
    const day=smoothstep(.22,2.4,u.sunIntensity);
    const light=mix(u.fogAway.mul(.72).add(u.mid.mul(.29)),tint.mul(beam),day).add(vec3(.122,.171,.35).mul(flash));
    return vec4(light,exp(depth.negate()).oneMinus().mul(day.mul(.36).add(.64)).mul(u.hazeScale).clamp(0,.87));
  });
  const valleyDepth = Fn(([ro, rd, dist]) => {
    const k = u.valleyFalloff;
    const x = max(k.mul(rd.y).mul(dist), -40.0).toVar();
    const flat = abs(x).lessThan(1e-3);
    const safeX = select(flat, float(1.0), x);
    const factor = select(flat, float(1.0).sub(x.mul(0.5)), float(1.0).sub(exp(safeX.negate())).div(safeX));
    const atEye = exp(min(k.negate().mul(ro.y.sub(u.valleyBase)), 2.2));
    return u.valleyDensity.mul(atEye).mul(dist).mul(factor);
  });

  /** Transmittance (rgb) and in-scattered colour between the camera and a world point. */
  const aerialAt = Fn(([world]) => {
    const v = world.sub(cameraPosition).toVar();
    const dist = length(v).toVar();
    const rd = v.div(max(dist, 1e-4)).toVar();
    // Nothing happens in the first stretch, so near subjects keep their full contrast.
    const air = max(dist.sub(35), 0);
    const depth = u.fogDensity.mul(air).add(valleyDepth(cameraPosition, rd, dist).mul(smoothstep(20, 220, dist)));
    const T = exp(vec3(0.9, 1.0, 1.16).mul(depth.mul(u.hazeScale)).negate()).toVar();
    const day=smoothstep(.5,3,u.sunIntensity);
    const bank=smoothstep(-.45,.31,rd.x.negate()).mul(day);
    const range=smoothstep(82,350,dist).mul(day);
    const relief=smoothstep(dist.mul(.009).sub(4),dist.mul(.083).add(9),v.y);
    const basin=range.mul(relief.oneMinus()).toVar();
    const curtain=smoothstep(42,280,dist).mul(.35).add(smoothstep(180,640,dist).mul(.31));
    const scatter=curtain.mul(bank.mul(.62).add(.19).mul(day)).mul(relief.mul(-.61).add(1));
    const visibility=T.mul(scatter.oneMinus()).mul(basin.mul(.38).oneMinus());
    const scatteredAir=mix(hazeColor(rd),vec3(.07,.101,.179),bank.mul(.63));
    const lowLight=mix(vec3(.54,.46,.39),vec3(.27,.34,.47),bank);
    const airTint=scatteredAir.mul(mix(vec3(1),lowLight,basin)).add(vec3(.113,.16,.28).mul(flash));
    return vec4(airTint,dot(visibility,vec3(1/3)));
  });

  const fogNode = Fn(() => {
    const v = positionWorld.sub(cameraPosition).toVar();
    const dist = length(v).toVar();
    const rd = v.div(max(dist, 1e-4)).toVar();
    const air = max(dist.sub(35), 0);
    const depth = u.fogDensity.mul(air).add(valleyDepth(cameraPosition, rd, dist).mul(smoothstep(20, 220, dist)));
    const T = exp(vec3(0.9, 1.0, 1.16).mul(depth.mul(u.hazeScale)).negate()).toVar();
    const shade=cloudShade().toVar();
    const day=smoothstep(.5,3,u.sunIntensity);
    const bank=smoothstep(-.45,.31,rd.x.negate()).mul(day);
    const range=smoothstep(82,350,dist).mul(day);
    const relief=smoothstep(dist.mul(.009).sub(4),dist.mul(.083).add(9),v.y);
    const basin=range.mul(relief.oneMinus()).toVar();
    const curtain=smoothstep(42,280,dist).mul(.35).add(smoothstep(180,640,dist).mul(.31));
    const scatter=curtain.mul(bank.mul(.62).add(.19).mul(day)).mul(relief.mul(-.61).add(1));
    const visibility=T.mul(scatter.oneMinus()).mul(basin.mul(.38).oneMinus());
    const scatteredAir=mix(hazeColor(rd),vec3(.07,.101,.179),bank.mul(.63));
    const lowLight=mix(vec3(.54,.46,.39),vec3(.27,.34,.47),bank);
    const airTint=scatteredAir.mul(mix(vec3(1),lowLight,basin)).add(vec3(.113,.16,.28).mul(flash));
    const cool=mix(vec3(1),vec3(.51,.68,.98),shade);
    const warm=mix(vec3(1),vec3(1.13,1.04,.946),shade.oneMinus().mul(day));
    return vec4(output.rgb.mul(cool).mul(warm).mul(visibility).add(airTint.mul(visibility.oneMinus())),output.a);
  })();

  const noiseTex = texture(textures.noise);
  const cloudDensity = Fn(([p]) => {
    const a = noiseTex.sample(p).r;
    const b = noiseTex.sample(p.mul(3.17).add(vec2(0.31, 0.77))).g;
    const c = noiseTex.sample(p.mul(9.3)).b;
    return a.mul(0.68).add(b.mul(0.24)).add(c.mul(0.08));
  });

  const ridges = createFarRidges({ u, textures, sunFlat, hazeColor });

  /**
   * Sky radiance toward rd (linear HDR).
   * disc: draw the sun. clouds: draw clouds. ground: paint the lower hemisphere as lit land (env map).
   * bars: the long low cloud bars. far: lay the distant ridge lines over it; pixel is the width of one
   * pixel for their edges.
   */
  const makeSky = ({ disc, clouds, ground, bars = clouds, far = false, pixel = null }) => Fn(([dirIn]) => {
    const rd = normalize(dirIn).toVar();
    const el = rd.y.toVar();
    const up = max(el, 0).toVar();
    const flat = normalize(rd.xz.add(vec2(1e-5, 0)));
    // Rounding can push the base a hair below zero opposite the sun, and pow() of a negative is NaN.
    const side = pow(max(dot(flat, sunFlat).mul(0.5).add(0.5), 0.0), 3.2).toVar();
    const horizon = mix(u.horizonAway, u.horizonSun, side);
    const col = mix(horizon, u.mid, smoothstep(0.0, 0.24, up)).toVar();
    col.assign(mix(col, u.zenith, smoothstep(0.08, 0.78, up)));

    const mu = max(dot(rd, u.sunDir), 0).toVar();
    // The wide soft glare around a low sun, widening into a warm band along the horizon.
    const glare = pow(mu, 5).mul(0.2).add(pow(mu, 28).mul(0.42)).add(pow(mu, 240).mul(1.1));
    col.addAssign(u.glow.mul(glare).mul(u.glowStrength));
    col.addAssign(u.glow.mul(exp(up.mul(-13)).mul(side).mul(0.22)).mul(u.glowStrength));

    if (clouds) {
      // Fair-weather cumulus: shape from broad noise, lit by comparing density a step toward the sun.
      const proj = rd.xz.div(up.add(0.11)).toVar();
      const p = proj.mul(0.115).add(u.cloudShift).toVar();
      const d0 = cloudDensity(p).toVar();
      const d1 = cloudDensity(p.add(sunFlat.mul(0.012)));
      const cover = u.cloudAmount;
      const body = smoothstep(float(0.74).sub(cover.mul(0.34)), float(0.9).sub(cover.mul(0.26)), d0).toVar();
      const lit = d0.sub(d1).mul(7).add(0.45).clamp(0, 1);
      const thin = body.mul(body.oneMinus()).mul(4);
      const cumulus = mix(u.cloudShade, u.cloudLit, lit).toVar();
      cumulus.addAssign(u.glow.mul(pow(mu, 10).mul(thin).mul(1.5).add(pow(mu, 3).mul(0.1))));
      const fade = smoothstep(0.012, 0.2, up);
      col.assign(mix(col, cumulus, body.mul(fade).mul(0.92)));

      // High streaks of cirrus catch the last light.
      const q = proj.mul(vec2(0.032, 0.115)).add(u.cloudShift.mul(0.4)).add(vec2(0.37, 0.13));
      const streak = noiseTex.sample(q).g.mul(0.7).add(noiseTex.sample(q.mul(4.1)).b.mul(0.3));
      const veil = smoothstep(0.56, 0.86, streak).mul(smoothstep(0.05, 0.3, up)).mul(0.5).mul(body.oneMinus());
      col.assign(mix(col, u.cloudLit.mul(1.08).add(u.glow.mul(pow(mu, 4).mul(0.35))), veil));
    }

    if (bars) {
      // Long thin bars of cloud low in the sky, lying across the sun's bearing and lit along their
      // undersides: bright gold toward the sun, pale and dim away from it.
      const reach = up.add(0.085);
      const along = dot(rd.xz, sunFlat).div(reach).toVar();
      const across = rd.x.mul(sunFlat.y).sub(rd.z.mul(sunFlat.x)).div(reach).toVar();
      const drift = u.cloudShift.mul(0.55);
      const field = noiseTex.sample(vec2(across.mul(0.042), along.mul(0.21)).add(drift)).g.mul(0.68)
        .add(noiseTex.sample(vec2(across.mul(0.15), along.mul(0.62)).add(drift.mul(1.6)).add(vec2(0.43, 0.29))).b.mul(0.32)).toVar();
      const body = smoothstep(0.545, 0.72, field);
      const band = smoothstep(0.03, 0.085, up).mul(smoothstep(0.46, 0.17, up));
      const burning = u.cloudLit.mul(1.1).add(u.glow.mul(pow(mu, 3).mul(0.42).add(pow(mu, 16).mul(0.75))).mul(u.glowStrength));
      const dull = mix(col, u.cloudShade, 0.42);
      const bar = mix(dull, burning, smoothstep(0.6, 0.76, field));
      col.assign(mix(col, bar, body.mul(band).mul(0.78)));
    }

    // Meet the haze exactly at the horizon so there is never a seam between land and sky.
    col.assign(mix(hazeColor(rd), col, smoothstep(0.0, 0.075, up)));

    if (ground) {
      col.assign(mix(col, u.groundBounce, smoothstep(0.0, 0.22, el.negate())));
    } else {
      col.assign(mix(col, hazeColor(rd), step(el, 0)));
    }

    if (disc) {
      // No hard-edged disc: a white-hot core that melts into a wide halo, the way a lens sees a low sun.
      // The bloom picks up the core and the inner halo.
      const ang = length(rd.sub(u.sunDir)).toVar();
      const core = exp(ang.mul(ang).mul(-1 / (0.0082 * 0.0082))).mul(24);
      const halo = exp(ang.mul(-1 / 0.019)).mul(2.6).add(exp(ang.mul(-1 / 0.075)).mul(0.42));
      const tint = mix(u.sunColor, vec3(1.0, 0.93, 0.82), exp(ang.mul(-70)).mul(0.55));
      col.addAssign(tint.mul(core.add(halo)).mul(u.sunVisible).mul(smoothstep(-0.004, 0.006, el)));
      // Stars once the sky is deep enough.
      const cell = rd.mul(380).toVar();
      const h = fract(sin(dot(floor(cell), vec3(12.9898, 78.233, 37.719))).mul(43758.5453));
      const dotShape = smoothstep(0.38, 0.0, length(fract(cell).sub(0.5)));
      const twinkle = sin(time.mul(2.3).add(h.mul(400))).mul(0.25).add(0.75);
      col.addAssign(vec3(0.75, 0.82, 1.0).mul(smoothstep(0.9965, 1.0, h).mul(dotShape).mul(twinkle).mul(u.stars).mul(smoothstep(0.06, 0.35, up)).mul(1.6)));
    }

    if (far) {
      // The storm is composited before the ridges.
      // Veiling glare washes back over whatever stands under the sun.
      col.addAssign(u.glow.mul(pow(mu, 60).mul(0.16).add(pow(mu, 12).mul(0.035))).mul(u.glowStrength).mul(u.sunVisible));
    }
    // Project the cloud bank by view ray. The bottom of the texture stops above the photographed land.
    const facing=rd.z.max(.24);
    const sx=flat.x.mul(-.555).add(.506);
    const sy=up.div(facing.mul(.65).add(.35)).mul(.822);
    const band=smoothstep(.03,.24,sy).mul(smoothstep(.32,.44,sy).oneMinus());
    const layers=smoothstep(.012,.205,sy).mul(.82).add(.18);
    const flow=stormClock.mul(.056);
    const drift=sin(flow).mul(.061).mul(layers);
    const curl=sin(sx.mul(23).add(sy.mul(17)).add(stormClock.mul(.24))).mul(band).mul(.0027);
    const coords=vec2(sx.add(drift).add(curl),sy.add(.609).add(curl.mul(.77)).min(.999));
    const cloud=texture(stormMap,coords).rgb;
    const beam=pow(mu,112).mul(1.65).add(.88);
    const silver=cloud.mul(beam).mul(vec3(.94,1,1.14));
    const body=mix(silver,vec3(.076,.109,.166),smoothstep(.342,.51,sy));
    const front=smoothstep(.475,.717,rd.z).mul(smoothstep(-.012,.025,el));
    const uvCloud=rd.xz.mul(float(355).div(rd.y.max(.125))).add(eye.xz.sub(vec2(38.886,1697))).mul(.4)
      .sub(vec2(stormClock.mul(2.64),stormClock.mul(1.504)));
    const shadow=foldsAt(uvCloud.x,uvCloud.y).mul(.0055).mul(smoothstep(.07,.22,el));
    const squall=mix(col.mul(vec3(.53,.65,.82)),body.mul(shadow.add(1)),front);
    const sunlit=smoothstep(.15,2.4,u.sunIntensity);
    // The cloud silhouette survives dusk. Relight the scanned luminance in the local sky palette.
    const luma=dot(cloud,vec3(.2126,.7152,.0722)).max(.0001);
    const relief=pow(luma,.84).mul(1.63).clamp(0,1.3);
    const cool=mix(u.cloudShade.mul(.38),u.mid.mul(1.28),relief);
    const fringe=u.horizonSun.mul(pow(mu,24)).mul(relief).mul(.38);
    const dusk=mix(cool.add(fringe),u.zenith,smoothstep(.342,.51,sy));
    const veiled=mix(col.mul(.66),dusk,front.mul(.91));
    const storm=mix(veiled,squall,sunlit);
    const combined=mix(col,storm,knobs.overcast.mul(ground?smoothstep(0,.1,el):1));
    const sky=(far||ground)?cloudBank(rd,combined,u.sunDir,mu,sunlit,far?((globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true)?7:(window.jeepProfile==='phone')?14:32):((globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true)?3:(window.jeepProfile==='phone')?5:10)):combined;
    // Rain falling from the base of the storm gradually veils the highest two ranges.
    const hills=far?ridges.paint(rd,sky,pixel):sky;
    const folds=sin(flat.x.mul(25).add(stormClock.mul(.071))).mul(.009).add(sin(flat.x.mul(61)).mul(.003));
    const rainVeil=smoothstep(.011,.115,el.add(folds)).mul(knobs.overcast).mul(.79);
    const result=mix(hills,sky,rainVeil);
    if(ground)return result;
    const cone=dot(rd,sourceRay).clamp(0,1);
    const flare=pow(cone,46).mul(.155).add(pow(cone,275).mul(.49)).add(.024);
    return result.add(vec3(.38,.47,1.09).mul(flare).mul(cloud.mul(2.6).add(.51)).mul(flash));
  });

  const skyPixel = g(0.0009);          // radians across one pixel of the main view
  const skyVisible = makeSky({ disc: true, clouds: true, ground: false, far: true, pixel: skyPixel });
  // Water and the train's paint evaluate this per pixel, so it carries neither bars nor ridges. The lake's
  // mirror renders the sky dome itself, ridges and all.
  const skyReflect = makeSky({ disc: false, clouds: true, ground: false, bars: false });
  const skyEnvironment = makeSky({ disc: false, clouds: true, ground: true });

  // The dome is drawn after the opaque world, so the expensive sky only shades visible pixels.
  const domeMaterial = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
  domeMaterial.colorNode = skyVisible(positionLocal);
  domeMaterial.vertexNode = Fn(() => {
    const clip = cameraProjectionMatrix.mul(vec4(modelViewMatrix.mul(vec4(positionLocal, 0)).xyz, 1));
    return vec4(clip.xy, clip.w, clip.w);
  })();
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), domeMaterial);
  dome.frustumCulled = false;
  dome.renderOrder = 1000;
  dome.name = 'sky';
  scene.add(dome);

  scene.fogNode = fogNode;
  scene.background = new THREE.Color(0x000000);

  // Environment light from the same sky, refreshed as the hour changes.
  const envScene = new THREE.Scene();
  envScene.backgroundNode = skyEnvironment(positionWorldDirection);
  const pmrem = new THREE.PMREMGenerator(renderer);
  let envTarget = null;
  let lastEnvT = -1;
  let envCooldown = 0;
  function refreshEnvironment() {
    if (!envTarget) {
      envTarget = pmrem.fromScene(envScene, 0, 0.1, 10, { size: 512 });
      scene.environment = envTarget.texture;
    } else {
      pmrem.fromScene(envScene, 0, 0.1, 10, { size: 512, renderTarget: envTarget });
    }
  }

  const dir = new THREE.Vector3();
  function directionFrom(elevationDeg, out) {
    const el = deg(elevationDeg);
    return out.set(Math.sin(SUN_AZIMUTH) * Math.cos(el), Math.sin(el), Math.cos(SUN_AZIMUTH) * Math.cos(el));
  }

  function apply(p) {
    directionFrom(p.sunElevation, dir);
    u.sunDir.value.copy(dir);
    directionFrom(Math.max(p.sunElevation, 1.8), u.lightDir.value);
    u.sunTan.value = Math.tan(deg(p.sunElevation));
    u.sunColor.value.copy(p.sunColor);
    u.sunIntensity.value = p.sunIntensity;
    u.sunVisible.value = Math.max(0, Math.min(1, (p.sunElevation + 1) / 2));
    u.zenith.value.copy(p.skyZenith);
    u.mid.value.copy(p.skyMid);
    u.horizonSun.value.copy(p.skyHorizonSun).multiplyScalar(1.12);
    u.horizonAway.value.copy(p.skyHorizonAway);
    u.glow.value.copy(p.skyGlow);
    u.glowStrength.value = p.glow;
    u.fogSun.value.copy(p.fogSun);
    u.fogAway.value.copy(p.fogAway);
    u.fogDensity.value = p.fogDensity * (1+1.85*u.sunVisible.value);
    u.valleyDensity.value = p.valleyDensity;
    u.cloudLit.value.copy(p.cloudLit);
    u.cloudShade.value.copy(p.cloudShade);
    u.cloudAmount.value = p.cloudAmount;
    u.stars.value = p.stars;
    u.lamps.value = p.lamps;
    u.groundBounce.value.copy(p.hemiGround).multiplyScalar(0.8);
    u.bounce.value.copy(p.sunColor).multiplyScalar(p.sunIntensity * 0.036 * u.sunVisible.value);
    u.groundFill.value = p.groundFill;
  }

  return {
    uniforms: u,
    hazeColor,
    aerialAt,
    skyReflect,
    skyColor: skyVisible, driftMist,
    fogNode,
    dome,
    apply,
    directionFrom,
    refreshEnvironment,
    /** Once per frame, before rendering: the far ridges move with the camera. */
    follow(cameraTrue, camera, bufferHeight) {
      ridges.follow(cameraTrue);eye.value.copy(cameraTrue);
      skyPixel.value = (Math.tan((camera.fov * Math.PI) / 360) * 2) / Math.max(1, bufferHeight);
    },
    /** Re-filters the environment only when the hour has visibly moved. */
    update(dt, p, force = false) {
      envCooldown -= dt;
      u.cloudShift.value.x += dt * 0.00042*stormRate;
      u.cloudShift.value.y += dt * 0.00017*stormRate;
      if (force || (envCooldown <= 0 && (Math.abs(p.t - lastEnvT) > 0.012 || (knobs.cloudSpeed.value>0 && flash.value===0)))) {
        refreshEnvironment();
        lastEnvT = p.t;
        envCooldown = 3.5;
      }
    },
  };
}
