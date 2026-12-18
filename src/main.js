import {knobs} from './look.js';import {openDesk} from './desk.js';
// The endless line: wires the world, the renderer, the train, the cameras and the sound together.
import * as THREE from 'three/webgpu';
import { create as createTrain } from '@mod/train';
import { create as createStructures } from '@mod/structures';
import { create as createVegetation } from '@mod/vegetation';
import { create as createWater } from '@mod/water';
import { create as createEffects } from '@mod/effects';
import { create as createAudio } from '@mod/audio';
import { createRenderer, createPipeline, pixelRatioFor } from './render/pipeline.js';
import { createNoiseTextures } from './render/noise-textures.js';
import { createAtmosphere } from './render/atmosphere.js';
import { createLighting } from './render/lighting.js';
import { createTimeOfDay } from './render/timeofday.js';
import { createOrigin } from './render/origin.js';
import { createTerrainMaterial, horizonVisibility } from './render/terrain-material.js';
import { createTerrainChunks } from './render/terrain-chunks.js';
import { LAYER, g } from './render/globals.js';
import { createWorld } from './world/world.js';
import { createStreamer } from './world/streamer.js';
import { SEED, START_Z } from './world/config.js';
import { createConsist } from './train/consist.js';
import { createShots } from './camera/shots.js';
import { createCameraman } from './camera/cameraman.js';
import { createControls } from './ui/controls.js';
import { createHud } from './ui/hud.js';
import { createLoader } from './ui/loader.js';
import { createFilm } from './capture/film.js';
import { createDrive } from './drive/drive.js';
import { clamp } from './core/math.js';

import {pines} from './vegetation/pines.js';
import {landmark} from './vegetation/silver.js';
import {squall,rainAmount} from './render/weather.js';
import {fieldPlants} from './vegetation/fieldPlants.js';
import {updateLane} from './render/lane.js';
import {prepareFinish} from './render/finish.js';
const params = new URLSearchParams(location.search);
const HUD = params.get('hud') !== '0';
const MAX_SPEED = 36;
const CRUISE = 15;
// Low on the shadow side, just behind the engine, looking up the line into the low sun: the engine holds
// the right third with the glow over its chimney, and behind it a strip of wheat, a broken line of
// poplars, a green crop, the lake and the ridges step away. The lens rides a few metres beyond the reach
// of the train's shadow, so its edge runs across the standing wheat in the foreground. No telegraph pole
// crosses the engine while the take plays.
const OPENING = {
  seed: 5, side: -1, back: 13, lat0: 19, lat1: 17.2, up0: 3.5, up1: 3.15, along0: -15.5, along1: -18,
  fov: 33, place: [0.65, 0.44, 0.675, 0.455], clear: 2.2, sight: 0.5, crop: 1.7, clearPoles: [1640, 2160],
};

const log = (...args) => console.log('[ride]', ...args);
const loader = createLoader();
let readyResolve, readyReject;
const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
window.__ride = { ready };
// Present from the first moment so capture tools know to wait for it; filled in once the ride is ready.
window.__worldTaste = { ready, cameras: [] };

function showFailure(error) {
  console.error(error);
  const box = document.createElement('div');
  box.id = 'failure';
  box.innerHTML = '<h1>This ride needs WebGPU</h1><p></p>';
  box.querySelector('p').textContent = `${error.message} Use a current desktop Chrome or Edge with hardware acceleration switched on (chrome://gpu should say "WebGPU: Hardware accelerated"), on a computer with a dedicated graphics card.`;
  document.body.appendChild(box);
}

async function boot() {
  const started = performance.now();
  await loader.stage('boiler');
  const renderer = await createRenderer({ trackTimestamp: params.has('perf') });
  const info = renderer.backend.device?.adapterInfo;
  log(`adapter ${info?.vendor ?? 'unknown'} ${info?.architecture ?? ''}`);
  const canvas = renderer.domElement;
  document.body.appendChild(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.5, 14000);
  camera.layers.enable(LAYER.NO_REFLECT);

  let wide=false;
  const frameInfo=window.jeepFrame={lens:28,format:wide?'2.35:1':'16:9',lenses:{}};
  const ratios={'16:9':16/9,'2.35:1':2.35,'2.39:1':2.39,'2.76:1':2.76,'2:1':2,'1.85:1':1.85,'4:3':4/3,'3:2':1.5,'1:1':1,'9:16':9/16};
  function resize() {
    const ratio=ratios[frameInfo.format]||innerWidth/innerHeight;
    const w=Math.min(innerWidth,innerHeight*ratio),h=w/ratio;
    renderer.setPixelRatio(pixelRatioFor(w,h));
    renderer.setSize(w,h,false);
    Object.assign(canvas.style,{position:'fixed',left:((innerWidth-w)*.5)+'px',top:((innerHeight-h)*.5)+'px',width:w+'px',height:h+'px'});
    camera.aspect=ratio;
    Object.assign(frameInfo,{ratio,width:canvas.width,height:canvas.height});
    camera.updateProjectionMatrix();
  }
  resize();

  await loader.stage('survey');
  await prepareFinish();
  const textures = createNoiseTextures();
  const atmosphere = createAtmosphere({ renderer, scene, textures });
  const lighting = createLighting({ scene, camera, renderer, atmosphere });
  const post = createPipeline({ renderer, scene, camera, atmosphere });
  addEventListener('resize', () => { resize(); lighting.cameraChanged(); });
  addEventListener('keydown',e=>{
    if(e.code==='KeyF'&&!e.repeat&&!e.altKey&&!e.ctrlKey&&!e.metaKey){
      e.preventDefault();frameInfo.format=frameInfo.format==='2.35:1'?'16:9':'2.35:1';resize();lighting.cameraChanged();
    }
  });

  const startT = params.has('time') ? Number(params.get('time')) : 0.1;
  const tod = createTimeOfDay({ start: startT, speed: params.has('dayspeed') ? Number(params.get('dayspeed')) : 1 });
  atmosphere.apply(tod.params);
  lighting.apply(tod.params);

  const world = createWorld(SEED);
  const { track } = world;
  const consist = createConsist(track);
  const origin = createOrigin();
  const streamer = createStreamer(world);
  const terrainMaterial = createTerrainMaterial({ textures, atmosphere });
  const terrain = createTerrainChunks({ scene, origin, material: terrainMaterial, trackY: track.Y });
  streamer.onChunk(terrain);

  const ctx = {
    THREE, renderer, scene, camera, post, world, consist, origin, streamer, atmosphere, lighting, textures, tod,
    LAYER, g, horizonVisibility,
    params,
  };
  const modules = {};
  for (const [name, factory] of [
    ['structures', createStructures], ['train', createTrain], ['vegetation', createVegetation],
    ['water', createWater], ['effects', createEffects], ['audio', createAudio],
  ]) {
    await loader.stage(name);
    const t0 = performance.now();
    modules[name] = (await factory(ctx)) || {};
    log(`${name} ready in ${(performance.now() - t0).toFixed(0)} ms`);
  }
  const moduleList = Object.values(modules);
  for (const m of moduleList) {
    if (m.addChunk) streamer.onChunk({ add: (data) => m.addChunk(data), remove: (index) => m.removeChunk(index) });
    if (m.addSegment) streamer.onSegment({ add: (seg, water) => m.addSegment(seg, water), remove: (seg) => m.removeSegment(seg) });
  }

  const shots = createShots({ world, consist });
  const cameraman = createCameraman({ camera, shots, streamer, world });

  const state = {
    loopRail:true,railRange:240,callRail:false,railPasses:0,sFront: track.sOfZ(START_Z), speed: CRUISE, time: 0, timeScale: 1, manualDrive: false,
    exposureAdapt: 1, snapExposure: true, jumped: false, valleyBase: null, throttle: 0,
  };

  const camContext = () => ({
    sFront: state.sFront,
    speed: state.speed,
    apply(s) {
      state.sFront = s;
      consist.update(s, state.time, state.speed);
      origin.update(consist.vehicles[0].position.z);
    },
  });

  cameraman.on('cut', (id) => {
    state.snapExposure = true;
    for (const m of moduleList) m.onCut?.(id);
  });
  cameraman.on('jump', () => { state.jumped = true; });

  const frame = {
    dt: 0, time: 0, sFront: 0, speed: 0, originZ: 0, camera, cameraTrue: cameraman.truePosition,
    shotId: 'drone', interior: false, tunnelFactor: 0, trainInTunnel: false, params: tod.params, director: false,
    jumped: false, cut: 0, clearPoles: null,
  };

  let controls = null;
  const plantsAt=fieldPlants(scene,track,(x,z)=>drive.meshHeight(x,z),atmosphere.uniforms);
  const drive = await createDrive({ scene, camera, world, consist, origin, streamer, cameraman, state, modules, params, tod,
    onLeave: () => { cameraman.select(camContext(), 'drone'); state.jumped = true; } });

  const weather=squall(scene,world,drive),silver=landmark(scene,world,camera),grove=pines(scene,world,camera,atmosphere);
  function step(dt) {
    state.time += dt;knobs.windTime.value+=dt*knobs.windRate.value;
    const throttle = controls?.throttle ?? 0;
    if (throttle) state.speed = clamp(state.speed + throttle * 7.5 * dt, 0, MAX_SPEED);

    if (!drive.active) cameraman.update(camContext(), dt);
    state.sFront += state.speed * dt;
    // Wrap only the railway, leaving the camera, vehicle, world origin and weather running.
    let newTrain=false;
    if(drive.active && (state.callRail || (state.loopRail && dt>0 && state.speed>0))){
      const centre=track.sOfZ(drive.z), ahead=state.sFront-centre;
      const limit=state.railRange;
      const passed=ahead>limit+consist.length, behind=ahead < -limit-35;
      if(state.callRail || passed || behind){
        state.sFront=centre+(state.callRail?-48:passed?-limit:limit+consist.length);
        state.callRail=false;state.railPasses++;newTrain=true;
      }
    }
    consist.update(state.sFront, state.time, state.speed);
    const trainZ = consist.vehicles[0].position.z;
    if (drive.active) drive.update(dt, trainZ); else origin.update(trainZ);

    tod.update(dt);
    const cameraMoved = drive.active ? drive.frame(dt, origin.z) : cameraman.frame(camContext(), dt, origin.z);
    if (cameraMoved) lighting.cameraChanged();
    const cameraTrue = cameraman.truePosition;
    const inside = shots.insideTunnel(cameraTrue); grove(origin.z,dt);silver.tick(origin.z,state.manualDrive?0:state.timeScale); weather(dt,cameraTrue,inside,origin.z);

    // A new day begins in the dark of a tunnel, so the train bursts out into gold again.
    if (tod.wantsNewDay && inside > 0.9) { tod.newDay(); state.envDirty = true; }
    atmosphere.apply(tod.params);
    const base = track.Y(drive.active ? drive.z : trainZ) - 33;
    state.valleyBase = state.valleyBase === null || state.jumped ? base : state.valleyBase + (base - state.valleyBase) * (1 - Math.exp(-dt * 0.4));
    atmosphere.uniforms.valleyBase.value = state.valleyBase;
    atmosphere.uniforms.hazeScale.value = 1 - inside * 0.9;
    lighting.apply(tod.params);

    // The eye. Out of doors it opens wide in the dark of a bore and stays open until the camera itself is
    // out in the sun, so the daylight ahead burns out to a warm white; then it closes over a second or two.
    // From a carriage seat the lamp-lit saloon is what the eye settles on, so it opens far less.
    // A shot may also work the eye itself (the tunnel exit: dazzled as the engine breaks out into the sun,
    // with more glare off bright things). After dusk there is nothing to be dazzled by.
    const EYE_OPEN = 3.8;                            // exposure multiplier of an eye used to the dark
    const interior = !!cameraman.rig?.interior;
    const daylight = 1 - 0.8 * tod.params.lamps;
    const dazzle = ((cameraman.rig?.exposure ?? 1) - 1) * daylight;
    const target = interior ? (1 + inside * 2.2) * 1.06 : 1 + shots.eye.dark * (EYE_OPEN - 1);
    if (state.snapExposure) { state.exposureAdapt = target; state.snapExposure = false; }
    const tau = target > state.exposureAdapt ? 1.3 : 0.62;
    state.exposureAdapt += (target - state.exposureAdapt) * (1 - Math.exp(-dt / tau));
    renderer.toneMappingExposure = knobs.exposure.value * tod.params.exposure * state.exposureAdapt * (1 + dazzle);
    // the shot's extra exposure, so that a tunnel mouth can stay black while the eye is dazzled
    frame.dazzle = dazzle;
    const open = interior ? 0 : clamp((state.exposureAdapt - 1) / (EYE_OPEN - 1), 0, 1);
    post.setGlare(open, (cameraman.rig?.glare ?? 0) * daylight);

    plantsAt(cameraTrue.z,origin.z,state.time); terrain.follow(cameraTrue.z, origin.z);
    streamer.apply(1);

    frame.dt = dt;
    frame.time = state.time;
    frame.sFront = state.sFront;
    frame.speed = state.speed;
    frame.originZ = origin.z; updateLane(origin.z,tod.params);
    frame.jeepActive=drive.active; frame.jeepSound=drive.active?drive.acoustics():null;frame.shower=rainAmount.value; frame.shotId = cameraman.shotId;
    frame.interior = interior;
    frame.tunnelFactor = inside;
    frame.trainInTunnel = world.terrain.lineStateAt(consist.vehicles[0].position.z).tunnel;
    frame.director = cameraman.director;
    frame.jumped = state.jumped;
    frame.cut = cameraman.cuts;
    frame.clearPoles = cameraman.rig?.clearPoles ?? null;
    if (state.jumped) {
      for (const m of moduleList) m.onJump?.(frame);
      state.envDirty = true;
      state.jumped = false;
    }
    if(newTrain)modules.effects?.onJump?.(frame);
    for (const m of moduleList) m.update?.(frame);
    atmosphere.follow(cameraTrue, camera, canvas.height);
    atmosphere.update(dt, tod.params, state.envDirty);
    state.envDirty = false;
  }

  let captureRequest=null;
  frameInfo.capture=(large,getLook)=>new Promise((resolve,reject)=>{
    if(captureRequest){reject(Error('Busy'));return}
    captureRequest={large,getLook,resolve,reject}
  });
  function render() {
    lighting.beforeRender();
    const req=captureRequest;
    if(!req){post.render();return}
    captureRequest=null;
    try{
      if(req.large){
        const ratio=camera.aspect;
        const w=Math.round(3840*Math.min(1,ratio)),h=Math.round(3840/Math.max(1,ratio));
        renderer.setPixelRatio(1);
        renderer.setSize(w,h,false);
      }
      post.render();
      const image=document.createElement('canvas'),s=req.large?1:Math.min(1,256/Math.max(canvas.width,canvas.height));
      image.width=Math.round(canvas.width*s);image.height=Math.round(canvas.height*s);
      const ctx=image.getContext('2d',{alpha:false});
      ctx.imageSmoothingQuality='high';ctx.drawImage(canvas,0,0,image.width,image.height);
      req.resolve({image,look:req.getLook?.()});
    }catch(error){req.reject(error)}
    finally{if(req.large)resize()}
  }

  // ---------------------------------------------------------------- loading
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));

  async function waitForWorld(z, behind = 600, ahead = 1500, timeoutMs = 25000) {
    const until = performance.now() + timeoutMs;
    while (!streamer.isReady(z, behind, ahead)) {
      streamer.apply(6);
      if (performance.now() > until) { console.warn('[ride] world streaming timed out'); break; }
      await new Promise((resolve) => setTimeout(resolve, 16));
    }
  }

  function renderOnce() {
    return new Promise((resolve, reject) => renderer.setAnimationLoop(() => {
      renderer.setAnimationLoop(null);
      try { render(); resolve(); } catch (error) { reject(error); }
    }));
  }

  /** Compile and draw every material variant once behind the black screen, so nothing hitches later. */
  async function warmUp() {
    await post.scenePass.compileAsync(renderer);
    await loader.stage('frames');
    for (const m of moduleList) m.warmup?.(true);
    const saved = [];
    scene.traverse((o) => {
      if (o.isLight) return;
      saved.push([o, o.visible, o.frustumCulled]);
      o.visible = true;
      o.frustumCulled = false;
    });
    await renderOnce();
    for (const [o, visible, culled] of saved) { o.visible = visible; o.frustumCulled = culled; }
    for (const m of moduleList) m.warmup?.(false);
    atmosphere.refreshEnvironment();
    await renderOnce();
    await renderer.backend.device.queue.onSubmittedWorkDone();
  }

  await loader.stage('world');
  {
    const z = track.zOfS(state.sFront);
    consist.update(state.sFront, 0, state.speed);
    origin.update(z);
    streamer.setFocus(z);
    await waitForWorld(z);
    log(`world streamed in ${(performance.now() - started).toFixed(0)} ms`);
    cameraman.start(camContext(), 'drone', OPENING);
    state.jumped = true;
    step(0);
    state.envDirty = true;
    step(1 / 60);
    await loader.stage('shaders');
    await warmUp();
    step(1 / 60);
  }
  log(`ready in ${(performance.now() - started).toFixed(0)} ms`);

  // ---------------------------------------------------------------- main loop
  const perf = { on: false, samples: [], cuts: 0, jumps: 0, drawCalls: 0, triangles: 0 };
  let gpuMs = 0;
  let last = performance.now();
  let lastCut = cameraman.cuts;
  const recent = [];

  function loop() {
    const now = performance.now();
    const interval = now - last;
    last = now;
    const dt = Math.min(interval / 1000, 1 / 20);
    const t0 = performance.now();
    step(state.manualDrive ? 0 : dt * state.timeScale);
    render();
    hud.update(now);
    const cpu = performance.now() - t0;
    if (renderer.backend.trackTimestamp) renderer.resolveTimestampsAsync('render').then((ms) => { if (ms) gpuMs = ms; });
    const sample = { interval, cpu, gpu: gpuMs, shot: cameraman.shotId, travelling: cameraman.travelling, at: now };
    recent.push(sample);
    if (recent.length > 120) recent.shift();
    if (perf.on) {
      if (cameraman.cuts !== lastCut) { perf.cuts++; sample.cut = true; }
      perf.samples.push(sample);
      perf.drawCalls = Math.max(perf.drawCalls, renderer.info.render.drawCalls);
      perf.triangles = Math.max(perf.triangles, renderer.info.render.triangles);
    }
    lastCut = cameraman.cuts;
  }

  const startLoop = () => { last = performance.now(); renderer.setAnimationLoop(loop); };

  // ---------------------------------------------------------------- controls
  const audio = modules.audio;
  controls = createControls({
    element: canvas,
    hud: false,
    onGesture: () => audio.start?.(),
    onSelect: (id) => cameraman.select(camContext(), id),
    onCab: () => {
      const into = cameraman.targetId !== 'cab';
      cameraman.select(camContext(), into ? 'cab' : 'drone');
      return into;
    },
    onDirector: () => cameraman.setDirector(camContext(), !cameraman.director),
    onMute: () => audio.toggleMute?.() ?? false,
    onLook: (dx, dy) => cameraman.addLook(dx, dy),
    isDirector: () => cameraman.director,
    isPhoto: () => hud.photo,
    onPhoto: () => hud.togglePhoto(),
    onLeavePhoto: () => hud.setPhoto(false),
  });
  const hud = createHud({
    enabled: false,
    world,
    topSpeed: MAX_SPEED,
    trainLength: consist.length,
    onGesture: () => audio.start?.(),
    read: () => ({
      t: tod.t, stars: tod.params.stars, sFront: state.sFront, speed: state.speed,
      valley: world.terrain.biomeAt(track.zOfS(state.sFront)).viaduct,
    }),
    inCab: () => cameraman.targetId === 'cab',
    sound: {
      state() {
        const d = audio.debug?.();
        if (!d || d.unavailable) return 'none';
        if (d.muted) return 'off';
        return d.audio?.state === 'running' ? 'on' : 'waiting';   // browsers hold sound until a first click or key
      },
      toggle() {
        const d = audio.debug?.();
        if (!d) return;
        if (d.audio?.state === 'running') audio.toggleMute();
        else { audio.start(); if (d.muted) audio.toggleMute(); }
      },
    },
  });

  // ---------------------------------------------------------------- tool and capture API
  const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;
  const summarise = (samples) => {
    const iv = samples.map((s) => s.interval).sort((a, b) => a - b);
    const cpu = samples.map((s) => s.cpu).sort((a, b) => a - b);
    const gpu = samples.map((s) => s.gpu).sort((a, b) => a - b);
    const r = (v) => Math.round(v * 100) / 100;
    return {
      frames: samples.length, p50: r(percentile(iv, 0.5)), p95: r(percentile(iv, 0.95)), p99: r(percentile(iv, 0.99)),
      max: r(iv[iv.length - 1] ?? 0), over20: iv.filter((v) => v > 20).length, over34: iv.filter((v) => v > 34).length,
      cpu95: r(percentile(cpu, 0.95)), gpu50: r(percentile(gpu, 0.5)), gpu95: r(percentile(gpu, 0.95)),
    };
  };

  let composing = Promise.resolve();
  async function composeNow({ shot = 'drone', time = null, at = 0, speed = CRUISE, base = START_Z, from = null, fromZ = null, keepRunning = false, passOffset = 0, ...rigOptions }) {
    state.manualDrive = true;
    if (cameraman.director) cameraman.setDirector(camContext(), false);
    if (time !== null) tod.set(time);
    state.speed = speed;
    const spec = shots.list[shot];
    let s = track.sOfZ(base);
    const probe = { sFront: s, speed };
    if (fromZ !== null) s = track.sOfZ(fromZ);   // engine front at this world depth
    else if (from !== null) s = from;            // engine front at this arc length
    else if (!spec.fits(probe)) s = spec.place(probe) ?? s;
    let z = track.zOfS(s);
    streamer.setFocus(z);
    state.sFront = s;
    consist.update(s, state.time, speed);
    origin.update(z);
    await waitForWorld(z, 600, 1600);
    // The beside-the-rails camera takes its spot from where the train is when the shot is composed.
    const spot = shot === 'trackside' ? spec.spotFor(state.sFront, speed) : null;
    if (spot !== null && at === 'pass') at = (spot - state.sFront - 13) / speed + passOffset;
    cameraman.compose(camContext(), shot, rigOptions);
    if (at < 0) {
      // A long lead-in starts before the composed position: the camera has its spot, so the train goes back along the line.
      state.sFront += at * speed;
      at = 0;
      consist.update(state.sFront, state.time, speed);
      origin.update(track.zOfS(state.sFront));
      streamer.setFocus(track.zOfS(state.sFront));
      await waitForWorld(track.zOfS(state.sFront), 600, 1600);
    }
    state.jumped = true;
    step(0);
    for (let t = 0; t < at - 1e-6; t += 1 / 60) {
      step(1 / 60);
      if (!streamer.isReady(track.zOfS(state.sFront), 300, 700)) streamer.apply(4);
    }
    if (time !== null) { tod.set(time); step(0); }
    z = track.zOfS(state.sFront);
    await waitForWorld(z, 600, 1500);
    state.snapExposure = shot !== 'tunnel';
    state.envDirty = true;
    step(0);
    await nextFrame(); await nextFrame(); await nextFrame();
    state.manualDrive = false;
    state.timeScale = keepRunning ? 1 : 0;
    const passGap = spot === null ? null : Math.round((spot - state.sFront) * 10) / 10;   // metres the engine still has to run to the camera
    return { s: state.sFront, z, camera: cameraman.truePosition.toArray().map((v) => Math.round(v * 10) / 10), shot, passGap };
  }

  Object.assign(window.__ride, {
    compose(options = {}) {
      composing = composing.then(() => composeNow(options), () => composeNow(options));
      return composing;
    },
    setTime(t) { tod.set(t); state.envDirty = true; },
    setTimeScale(s) { state.timeScale = s; },
    setSpeed(v) { state.speed = clamp(v, 0, MAX_SPEED); },
    rail:()=>({passes:state.railPasses,offset:state.sFront-track.sOfZ(drive.z),range:state.railRange,loop:state.loopRail}),
    setShot(id) { state.timeScale = 1; cameraman.select(camContext(), id); },
    setDirector(on) { state.timeScale = 1; cameraman.setDirector(camContext(), on); controls.syncDirector(); },
    info: () => ({
      shot: cameraman.shotId, director: cameraman.director, travelling: cameraman.travelling, s: state.sFront,
      z: track.zOfS(state.sFront), speed: state.speed, tod: tod.t, camera: cameraman.truePosition.toArray(),
    }),
    stats: () => ({
      drawCalls: renderer.info.render.drawCalls, triangles: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, gpuMs,
      fps: Math.round(1000 / (recent.reduce((a, s) => a + s.interval, 0) / Math.max(1, recent.length))),
    }),
    perfStart({ director = true } = {}) {
      perf.samples.length = 0; perf.cuts = 0; perf.drawCalls = 0; perf.triangles = 0;
      state.timeScale = 1;
      if (director) { cameraman.setDirector(camContext(), true); controls.syncDirector(); }
      perf.on = true;
    },
    perfPeek() {
      const mean = (key) => (recent.reduce((a, s) => a + s[key], 0) / Math.max(1, recent.length)).toFixed(2);
      return { fps: Math.round(1000 / mean('interval')), cpu: mean('cpu'), gpu: mean('gpu'), shot: cameraman.shotId, tod: tod.t.toFixed(2) };
    },
    perfStop() {
      perf.on = false;
      const samples = perf.samples.slice(2);
      const shotsSeen = {};
      for (const s of samples) (shotsSeen[s.shot] ||= []).push(s);
      const worst = samples.map((s, i) => ({ i, ms: Math.round(s.interval * 10) / 10, cpu: Math.round(s.cpu * 10) / 10, shot: s.shot, cut: !!s.cut }))
        .sort((a, b) => b.ms - a.ms).slice(0, 12);
      return {
        all: summarise(samples), shots: Object.fromEntries(Object.entries(shotsSeen).map(([k, v]) => [k, summarise(v)])),
        cuts: perf.cuts, jumps: perf.jumps, drawCalls: perf.drawCalls, triangles: perf.triangles, worst,
      };
    },
    modules, world, consist, scene, camera, renderer, post, atmosphere, lighting, tod, cameraman, streamer,
  });
  cameraman.on('jump', () => { if (perf.on) perf.jumps++; });
  // Frame-by-frame rendering of the film (tools/render-video.mjs); idle unless that tool asks for it.
  window.__ride.film = createFilm({
    renderer, post, world, camera, cameraman, streamer, modules, audio: modules.audio, state, frame, tod, step, render,
    compose: (options) => window.__ride.compose(options), resume: startLoop,
  });

  // The same hook the world-check script drives.
  const PRESETS = {
    hero: { shot: 'drone', time: 0.1, at: 1.2, ...OPENING },
    drone: { shot: 'drone', time: 0.12, at: 3, seed: 21, side: -1, base: 4350 },
    trackside: { shot: 'trackside', time: 0.12, at: 'pass', seed: 4, base: 1500 },
    bridge: { shot: 'bridge', time: 0.17, at: 3.5, seed: 3 },
    interior: { shot: 'interior', time: 0.14, at: 2.5, seed: 3, variant: 0, side: 1, bay: 3 },
    tunnel: { shot: 'tunnel', time: 0.12, at: 3.8, seed: 2 },
    // The opening again at sunset, a little lower, so the engine stands dark against the burning haze.
    sunset: { shot: 'drone', time: 0.36, at: 3, ...OPENING, lat0: 19.5, lat1: 18, up0: 3.5, up1: 3.2, fov: 34, place: [0.665, 0.5, 0.66, 0.51], base: START_Z },
    dusk: { shot: 'trackside', time: 0.7, at: 'pass', seed: 12, base: 4300 },
    'dusk-interior': { shot: 'interior', time: 0.74, at: 2.5, seed: 3, variant: 1, side: 1, bay: 3 },
    cab: { shot: 'cab', time: 0.12, at: 2, seed: 3 },
    'dusk-cab': { shot: 'cab', time: 0.72, at: 2, seed: 3 },
    motion: { shot: 'trackside', time: 0.12, at: 'pass', seed: 4, base: 1500 },
  };
  window.__ride.presets = PRESETS;
  Object.assign(window.__worldTaste, {
    cameras:['hero', 'drone', 'trackside', 'bridge', 'interior', 'tunnel', 'sunset', 'dusk', 'dusk-interior', 'cab', 'dusk-cab', 'motion'],
    setCamera: (name) => window.__ride.compose({ ...PRESETS[name] }),
    setTimeScale: (s) => { state.timeScale = s; },
  });

  window.__ride.loadTimes = loader.times;
  let previousSun=null;
  addEventListener('keydown',e=>{
    if(e.code!=='KeyL'||e.repeat||e.ctrlKey||e.altKey||e.metaKey)return;
    if(previousSun){
      tod.speed=previousSun.speed;
      window.__ride.setTime(previousSun.t);
      previousSun=null;
    }else{
      previousSun={speed:tod.speed,t:tod.t};
      tod.speed=0;
      window.__ride.setTime(.76);
    }
    e.preventDefault();
  });
  await loader.arrive();
  startLoop();
  await nextFrame();
  canvas.classList.add('shown');
  loader.reveal(); silver.start();
  openDesk({state,tod,drive,ratios,frameInfo,refresh(){resize();lighting.cameraChanged()},sun(v){previousSun=null;window.__ride.setTime(v)}});
  hud.show();
  readyResolve({ ms: Math.round(performance.now() - started) });

  const startCamera = params.get('cam');
  if (startCamera && PRESETS[startCamera]) window.__ride.compose({ ...PRESETS[startCamera], keepRunning: true });
  if (params.get('director') === '1') window.__ride.setDirector(true);
}

boot().catch((error) => { loader.remove(); readyReject(error); showFailure(error); });
