import {knobs} from '../look.js';
import {laneD} from '../world/fieldPath.js';
// Drive mode for Golden Line (Golden Line itself is MIT, github.com/StarKnightt/golden-line). A Willys MB, modelled
// from the 1944 manual TM 9-803 and made light for the web (jeep.glb beside this file), driven anywhere on the ride's
// own ground while the train runs on.
// main.js calls it through a few small patches; nothing else in the ride changes.
//   W / S or arrow keys: drive, brake, reverse  ·  A / D: steer  ·  Space: handbrake  ·  V: next camera
//   R: back beside the line  ·  drag: look around  ·  J: between the jeep and the ride's own cameras
//   1-5 and C still pick the ride's cameras (and leave the jeep). A gamepad works too (stick, triggers, A, Y).
// The ground is the ride's own height function sampled exactly as its ground mesh is built (rows every 2.5 m along
// the line, the same lateral columns), so the tyres sit on what is drawn. Viaduct decks and tunnel bores are
// driveable; buildings, walls and trees don't stop the jeep yet.
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {front,axis,lightPower,footprint,wheelHalf} from '../render/lamps.js';
import {mudSystem} from './clay.js';
import {finish} from '../render/finish.js';
import jeepUrl from './jeep.glb?url';
import spec from './jeep.json';
import { clamp, lerp, smoothstep } from '../core/math.js';
import { TUNNEL_HALF_W, TERRAIN_HALF_W, START_Z } from '../world/config.js';
import { COLUMNS } from '../world/chunk.js';
import { ballastHeightAt } from '../structures/trackway.js';
import { trample } from './trample.js';

const G = 9.81;
const DEG = Math.PI / 180;
const VMAX = 29;          // m/s, about 105 km/h: a Willys MB's top speed on the road
const VREV = 6;           // m/s in reverse
const ROW = 2.5;          // rows of the ground mesh along the line (world/chunk.js ROW_STEP)
const EDGE = TERRAIN_HALF_W - 160;
const START = { z: START_Z + 22, d: 68 };   // beside the engine, in the wheat of the opening, the poplar lane to the right
const CAMERAS = [
  { name: 'Chase', back: 7.4, up: 2.3, aimUp: 1.15, ahead: 5, fov: 50, near: 0.25 },
  { name: 'Close chase', back: 4.8, up: 1.55, aimUp: 1.0, ahead: 7, fov: 56, near: 0.2 },
  { name: 'Driver\'s seat', seat: true, fov: 68, near: 0.04 },
  { name: 'Roadside', roadside: true, fov: 32, near: 0.3 },
  { name: 'High', back: 17, up: 7, aimUp: 0.8, ahead: 3, fov: 42, near: 0.5 },
  { name: 'Field track', field: true, fov: 47, near: .115 },
];
const HINT = 'W / S drive · A / D steer · Space brake · R Jeep to start · Shift+R restart all · Drag to look · V camera · F frame · F2 developer · K lightning · N rain · H photo · M sound · ? keys';
const DRIVE_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyV', 'KeyR']);

const angleTo = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

export async function createDrive({ scene, camera, world, consist, origin, streamer, cameraman, state, modules, params, tod, onLeave }) {
  const { track, terrain } = world;

  // ------------------------------------------------------------------ the jeep
  const bytes = await (await fetch(jeepUrl)).arrayBuffer();
  const gltf = await new GLTFLoader().parseAsync(bytes, '');
  const model = gltf.scene;
  const jeep = new THREE.Group();
  jeep.name = 'jeep';
  jeep.rotation.order = 'YXZ';
  jeep.add(model);
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  model.position.y -= box.min.y;          // tyres on the ground, whatever the file says
  model.updateMatrixWorld(true);
  const rear=new Set(), lenses = []; let braking=false;
  model.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    o.material = Array.isArray(o.material)?o.material.map(finish):finish(o.material);
    if(o.material.transparent) o.castShadow=false;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if(/lamp_red/i.test(m.name)){m.emissive.set(0xff240b);rear.add(m);}
      if (/lamp_lens|lens/i.test(m.name) && m.emissive) { m.emissive.set(0xffd9a0); m.emissiveIntensity = 0; lenses.push(m); }
    }
  });

  const R = spec.wheel_radius ?? 0.358;
  const tmp = new THREE.Vector3();
  const wheels = [];
  const clay=mudSystem(scene,terrain);
  let resistance=0;
  for (const key of ['FL', 'FR', 'RL', 'RR']) {
    const node = model.getObjectByName(`Wheel_${key}`);
    if (!node) throw new Error(`jeep.glb has no node Wheel_${key}`);
    const at = jeep.worldToLocal(node.getWorldPosition(tmp)).clone();   // in the jeep's frame: x left, y up, z front
    const steer = new THREE.Object3D();
    steer.position.copy(node.position);
    const spin = new THREE.Object3D();
    steer.add(spin);
    node.parent.add(steer);
    spin.add(node);
    node.position.set(0, 0, 0);
    wheels.push({ key, node, steer, spin, rest: steer.position.y, at, front: key[0] === 'F', offset: 0, ground: 0 });
  }
  const mean = (list, f) => list.reduce((a, w) => a + f(w), 0) / list.length;
  const WB = mean(wheels.filter((w) => w.front), (w) => w.at.z) - mean(wheels.filter((w) => !w.front), (w) => w.at.z);
  const TRACK = mean(wheels.filter((w) => w.key[1] === 'L'), (w) => w.at.x) - mean(wheels.filter((w) => w.key[1] === 'R'), (w) => w.at.x);
  const MID_Z = mean(wheels, (w) => w.at.z);   // the jeep turns about the middle of its axles
  // The grass gives way to the body's footprint (trample.js): its half width and length, and where its middle is.
  trample.half = [(box.max.x - box.min.x) / 2, (box.max.z - box.min.z) / 2];
  trample.centreZ = (box.max.z + box.min.z) / 2;

  const wheelNode = model.getObjectByName('SteeringWheel');
  const wheelRest = wheelNode?.quaternion.clone();
  const wheelAxis = new THREE.Vector3(...(spec.steering?.axis ?? [0, 0.7431, -0.6691])).normalize();
  const turnQ = new THREE.Quaternion();
  const eye = new THREE.Vector3(...(spec.driver_eye ?? [0.31, 1.45, -0.55]));

  jeep.visible = false;
  scene.add(jeep);

  // ------------------------------------------------------------------ the ground, as the ride draws it
  const heights = new Map();
  function vertexHeight(zr, i, cx) {
    const key = Math.round(zr * 12) * 1024 + i;
    let h = heights.get(key);
    if (h === undefined) {
      if (heights.size > 30000) heights.clear();
      h = terrain.height(cx + COLUMNS[i], zr);
      heights.set(key, h);
    }
    return h;
  }
  function rowHeight(zr, x) {
    const cx = track.X(zr);
    const d = x - cx;
    let lo = 0, hi = COLUMNS.length - 1;
    if (d <= COLUMNS[lo]) return vertexHeight(zr, lo, cx);
    if (d >= COLUMNS[hi]) return vertexHeight(zr, hi, cx);
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (COLUMNS[m] <= d) lo = m; else hi = m; }
    return lerp(vertexHeight(zr, lo, cx), vertexHeight(zr, hi, cx), (d - COLUMNS[lo]) / (COLUMNS[hi] - COLUMNS[lo]));
  }
  function meshHeight(x, z) {
    const dense=z>=1545&&z<2110&&Math.abs(x-track.X(z)-68)<5.98;
    const stride=dense?((globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true)?1/6:1/12):ROW;
    const za=Math.floor(z/stride)*stride;
    const t=(z-za)/stride;
    if(z>1545 && z<2110){
      const a=track.X(za),b=track.X(za+stride),d=x-lerp(a,b,t);
      if(d>62 && d<74){
        let l=0,r=COLUMNS.length-1;
        while(r-l>1){const m=(l+r)>>1;if(COLUMNS[m]<=d)l=m;else r=m;}
        const u=(d-COLUMNS[l])/(COLUMNS[r]-COLUMNS[l]);
        const h10=vertexHeight(za,r,a),h01=vertexHeight(za+stride,l,b);
        return u+t<=1?(1-u-t)*vertexHeight(za,l,a)+t*h01+u*h10:
          (u+t-1)*vertexHeight(za+stride,r,b)+(1-u)*h01+(1-t)*h10;
      }
    }
    return lerp(rowHeight(za,x),rowHeight(za+stride,x),t);
  }

  /** What a tyre at (x, z) stands on. `refY` (about where the jeep is now) tells a viaduct deck from the valley under it. */
  function surface(x, z, refY) {
    const Y = track.Y(z);
    const d = terrain.perpendicularD(x, z);
    const ad = Math.abs(d);
    const line = terrain.lineStateAt(z);
    // the ballast as the ride builds it (structures/trackway.js), the sleepers' tops between the rails
    const bed = Y + (ad < 1.3 ? -0.17 : ballastHeightAt(d));
    if (line.bridge && ad < 3.4 && refY > Y - 4) return { y: Math.max(bed, Y - 0.5), kind: 'deck', d, Y, water: 0 };
    if (line.tunnel && ad < TUNNEL_HALF_W && refY < Y + 4.5) return { y: Math.max(bed, Y - 0.5), kind: 'bore', d, Y, water: 0 };
    // The mesh has a sheer face at a tunnel mouth (two rows on top of each other): within a row of one, take the
    // ride's own height function on this side of it instead of blending the cutting into the hill above.
    const atMouth = !line.tunnel && ad < 20 && (terrain.lineStateAt(z + ROW).tunnel || terrain.lineStateAt(z - ROW).tunnel);
    let y = atMouth ? terrain.height(x, z) : meshHeight(x, z);
    let kind = 'ground';
    if (!line.tunnel && !line.bridge && ad < 3.25) {
      y = Math.max(y, bed);
      if (ad < 1.4) kind = 'track';
    }
    const w = terrain.waterLevelAt(x, z);
    return { y, kind, d, Y, water: w !== null && w > y ? w - y : 0 };
  }

  // ------------------------------------------------------------------ state
  const car = {
    x: 0, y: 0, z: 0, yaw: 0, v: 0, vy: 0, steer: 0, pitch: 0, roll: 0, spin: 0,
    air: false, kind: 'ground', d: 0, water: 0, scrape: 0, odometer: 0,
  };
  let active = false;
  let placed = false;
  let snap = true;
  let forced = null;            // an input set by a tool (window.__ride.drive.setInput), instead of keys
  let cruise = null;            // the train's speed before it slowed for the jeep
  const held = new Set();
  const look = { yaw: 0, pitch: 0, idle: 9 };
  let camIndex = CAMERAS.findIndex(c=>c.field), reveal=0, parked=false;
  const cam = { pos: new THREE.Vector3(), yaw: 0, spot: null };

  const fwd = (yaw, out = new THREE.Vector3()) => out.set(Math.sin(yaw), 0, Math.cos(yaw));
  const left = (yaw, out = new THREE.Vector3()) => out.set(Math.cos(yaw), 0, -Math.sin(yaw));
  const toWorld = (lx, ly, lz, out = new THREE.Vector3()) => {
    // the jeep's frame (x left, y up, z front) to true world, pitch and roll included
    const cy = Math.cos(car.yaw), sy = Math.sin(car.yaw), cp = Math.cos(car.pitch), sp = Math.sin(car.pitch), cr = Math.cos(car.roll), sr = Math.sin(car.roll);
    // roll about z, then pitch about x (nose up = -x rotation), then yaw about y
    let x = lx * cr - ly * sr, y = lx * sr + ly * cr, z = lz;
    const y2 = y * cp + z * sp, z2 = -y * sp + z * cp;
    return out.set(car.x + x * cy + z2 * sy, car.y + y2, car.z - x * sy + z2 * cy);
  };

  function placeAt(z, d, yaw = null) {
    const s = track.slopeX(z);
    car.z = z;
    car.x = track.X(z) + d * Math.sqrt(1 + s * s);
    car.yaw = yaw ?? Math.atan2(s, 1);
    resistance=0;car.v = 0; car.vy = 0; car.steer = 0; car.pitch = 0; car.roll = 0; car.air = false;
    const g = surface(car.x, car.z, track.Y(z) + 1);
    car.y = g.y; car.kind = g.kind; car.d = g.d;
    parked=false; reveal=0; placed = true;
    snap = true;
    resetOrbit();
  }

  let openingZ=null;
    function placeOnStartLane(z) {
      openingZ ??= z;
      placeAt(z,laneD(z)/Math.hypot(1,track.slopeX(z)),Math.atan2(track.X(z+10)+laneD(z+10)-track.X(z)-laneD(z),10));
    }
    function returnJeep() {
      const orbit={...look};
      held.clear(); forced=null; dragging=false;
      placeOnStartLane(openingZ ?? START.z);
      Object.assign(look,orbit);
      car.water=car.scrape=0;
      state.jumped=true; waitFor=10;
      streamer.setFocus(car.z,track.zOfS(state.sFront));
      showHud(CAMERAS[camIndex].name);
    }
    function backToLine() {
    if(car.z>1550 && car.z<2100) return placeAt(car.z,laneD(car.z)/Math.hypot(1,track.slopeX(car.z)),Math.atan2(track.X(car.z+10)+laneD(car.z+10)-track.X(car.z)-laneD(car.z),10));
    const line = terrain.lineStateAt(car.z);
    placeAt(car.z, line.bridge || line.tunnel ? 0 : 4.7);   // on a deck or in a bore: between the rails
  }

  /** On the line, a little short of the next viaduct or tunnel up the line (the world streams in around it first). */
  let waitFor = 0;
  function goTo(type, before = 70) {
    const from = car.z + 40;
    const kinds = type === 'tunnel' ? ['tunnel'] : ['viaduct'];
    for (const seg of world.layout.inRange(from, from + 15000)) {
      if (!kinds.includes(seg.type)) continue;
      const span = seg.type === 'tunnel' ? terrain.tunnelSpan(seg) : terrain.bridgeSpan(seg);
      if (!span || span[0] < from) continue;
      placeAt(span[0] - before, 0);   // between the rails: its track (1.245 m) fits inside the gauge (1.435 m)
      state.jumped = true;
      waitFor = 10;
      showHud(type === 'tunnel' ? 'Tunnel ahead' : 'Viaduct ahead');
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ input
  let padCam = false, padReset = false;
  function readInput() {
    if (forced) return forced;
    const k = (c) => held.has(c);
    let throttle = (k('KeyW') || k('ArrowUp') ? 1 : 0) - (k('KeyS') || k('ArrowDown') ? 1 : 0);
    let steer = (k('KeyA') || k('ArrowLeft') ? 1 : 0) - (k('KeyD') || k('ArrowRight') ? 1 : 0);
    let brake = k('Space');
    const pad = Array.from(navigator.getGamepads?.() ?? []).find((p) => p && p.connected);
    if (pad) {
      const ax = pad.axes[0] ?? 0;
      if (Math.abs(ax) > 0.12) steer = -Math.sign(ax) * (Math.abs(ax) - 0.12) / 0.88;
      const rt = pad.buttons[7]?.value ?? 0, lt = pad.buttons[6]?.value ?? 0;
      if (rt > 0.04 || lt > 0.04) throttle = rt - lt;
      if (pad.buttons[0]?.pressed) brake = true;
      const y = !!pad.buttons[3]?.pressed;
      if (y && !padCam) nextCamera();
      padCam = y;
      const back = !!pad.buttons[8]?.pressed;
      if (back && !padReset) backToLine();
      padReset = back;
      const lx = pad.axes[2] ?? 0, ly = pad.axes[3] ?? 0;
      if (Math.abs(lx) > 0.15 || Math.abs(ly) > 0.15) {
        look.yaw = -lx * 2.2; look.pitch = clamp(-ly * 0.6, -0.3, 0.7); look.idle = 0; look.manual=true;
      }
    }
    return { throttle, steer, brake };
  }

  function nextCamera() {
    camIndex = (camIndex + 1) % CAMERAS.length;
    resetOrbit();
    showHud(CAMERAS[camIndex].name);
  }

  addEventListener('keydown', (e) => {
    if(e.target===document.getElementById('gl-dev') && ['ArrowLeft','ArrowRight','ArrowDown','ArrowUp','Space','Enter'].includes(e.code))return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (!active) return;
    modules.audio?.start?.();
    if (DRIVE_KEYS.has(e.code)) {
      held.add(e.code);
      if (!e.repeat && e.code === 'KeyV') nextCamera();
      if (!e.repeat && e.code === 'KeyR') {
        if(e.shiftKey) { held.clear(); document.exitPointerLock?.(); window.location.reload(); }
        else returnJeep();
      }

      e.stopImmediatePropagation(); e.preventDefault();
      return;
    }

  }, true);
  addEventListener('keyup', (e) => held.delete(e.code), true);
  addEventListener('blur', () => held.clear());

  let dragging = false;
  addEventListener('pointerdown', (e) => { if (active && e.button === 0 && e.target!==document.getElementById('gl-dev')) { dragging=true; if(e.target===window.__ride?.renderer?.domElement && e.isTrusted)e.target.setPointerCapture?.(e.pointerId); } }, true);
  function resetOrbit(){
    look.yaw=look.pitch=0;look.manual=false;look.radius=0;
    cam.spot=null;snap=true;reveal=0;parked=false;
  }
  function release(){dragging=false}
  for(const name of ['pointerup','pointercancel','blur','lostpointercapture'])addEventListener(name,release,true);
  addEventListener('wheel',e=>{
    if(!active||e.ctrlKey||e.metaKey||(e.target!==window.__ride?.renderer?.domElement&&e.target!==document.body))return;
    if(e.target===document.getElementById('gl-dev'))return;
    e.preventDefault();e.stopImmediatePropagation();
    const m=CAMERAS[camIndex],k=Math.exp(clamp(e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?innerHeight:1),-400,400)*.00135);
    if(!m.back){
      const f=window.jeepFrame;
      f.lenses[m.name]=clamp((f.lenses[m.name]??(m.field?f.lens:18/(Math.tan(m.fov*Math.PI/360)*16/9)))/k,10,160);
    }else{
      look.radius=clamp((look.radius||Math.hypot(m.back,m.up-m.aimUp))*k,2.55,42);
      look.manual=true;
    }
  },{capture:true,passive:false});
  addEventListener('pointermove', (e) => {
    if (!active) return;
    const locked = !!document.pointerLockElement;
    if (!dragging && !locked) return;
    if(!e.movementX&&!e.movementY)return;
    const m=CAMERAS[camIndex];
    if(m.field||m.roadside){camIndex=0;resetOrbit();showHud('Chase')}
    const seat=CAMERAS[camIndex].seat;
    const step=.0045*knobs.tumbleSpeed.value;
    look.yaw-=e.movementX*step*(seat||!knobs.flipX.value?1:-1);
    const lensMode=CAMERAS[camIndex];
    const base=seat?0:Math.atan2(lensMode.up-lensMode.aimUp,lensMode.back);
    look.pitch=clamp(look.pitch+e.movementY*step*(seat||knobs.flipY.value?-1:1),seat?-1.35:-.32-base,seat?1.35:1.51-base);
    look.manual=true;
  });
  document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement) look.idle = 0; });

  // ------------------------------------------------------------------ the little dashboard
  const showHudAtAll = params.get('hud') !== '0';
  const style = document.createElement('style');
  // In the jeep the ride's own train gauge and camera hints step aside; the jeep's speed takes the gauge's corner.
  style.textContent = `
    body.driving #gl-hud, body.driving #hud, body.driving #gl-cabkey, body.driving .gl-speed { display: none !important; }
    body.director #drive-hud, body.photo #drive-hud { display: none; }
    #drive-hud { position: fixed; right: var(--gl-edge, 22px); bottom: var(--gl-edge, 18px); z-index: 30; pointer-events: none;
      color: #f6ecd8; text-align: right; font: 400 13px/1.45 var(--gl-sans, system-ui, sans-serif);
      text-shadow: 0 1px 3px rgba(0,0,0,.65); opacity: 0; transition: opacity .6s; }
    #drive-hud.on { opacity: 1; }
    #drive-hud .dv-speed { font: 400 36px/1.05 var(--gl-serif, Georgia, serif); letter-spacing: .02em; }
    #drive-hud .dv-speed small { font: 400 13px/1 var(--gl-sans, system-ui, sans-serif); opacity: .8; margin-left: 6px; }
    #drive-hud .dv-name { opacity: .85; letter-spacing: .03em; }
    #drive-hud .dv-hint { margin-top: 6px; opacity: 0; transition: opacity .8s; max-width: 62vw; margin-left: auto; }
    #drive-hud.hint .dv-hint { opacity: .9; }`;
  document.head.appendChild(style);
  const hud = document.createElement('div');
  hud.id = 'drive-hud';
  hud.innerHTML = '<div class="dv-speed"><span>0</span><small>km/h</small></div><div class="dv-name"></div><div class="dv-hint"></div>';
  hud.querySelector('.dv-hint').textContent = HINT;
  if (showHudAtAll) document.body.appendChild(hud);
  const hudSpeed = hud.querySelector('.dv-speed span');
  const hudName = hud.querySelector('.dv-name');
  let hintTimer = 0;
  function showHud(name, hint = false) {
    hudName.textContent = `Willys MB · ${name}`;
    if (hint) {
      hud.classList.add('hint');
      clearTimeout(hintTimer);
      hintTimer = setTimeout(() => hud.classList.remove('hint'), 9000);
    }
  }
  addEventListener('keydown', (e) => { if (active && e.key === '?') showHud(CAMERAS[camIndex].name, true); });

  // ------------------------------------------------------------------ physics
  function physics(dt, inp) {
    const speed = Math.abs(car.v);
    // Steering: quick to the lock at a crawl, gentler as the speed rises; centres itself when let go.
    const lock = 31 * DEG / (1 + speed * speed / 260);
    car.steer += (inp.steer * lock - car.steer) * (1 - Math.exp(-dt * (inp.steer ? 4.5 : 6.5)));

    // Along the jeep: engine, brakes, the slope, rolling, air, water.
    let push = 0;
    const th = inp.throttle; car.pedal=th; car.braking=inp.brake;
    if (!car.air) {
      if (th > 0) push = car.v < -0.3 ? 9 * th : th * 4.4 * Math.max(0.07, 1 - car.v / VMAX);
      else if (th < 0) push = car.v > 0.3 ? 9 * th : th * 3.2 * Math.max(0, 1 - -car.v / VREV);
      push -= G * Math.sin(car.pitch);
    }
    const parked = !th && !car.air && speed < 0.4 && Math.abs(car.pitch) < 0.4;
    car.v = parked ? 0 : car.v + push * dt;
    let drag = 0.3 + 0.0017 * car.v * car.v;
    if (car.kind === 'ground') drag += 0.25;                  // fields and grass, not a road
    if (inp.brake && !car.air) drag += 8;
    if (car.water > 0.12) drag += Math.min(1.4, car.water) * 6 + 0.4 * speed;
    if (car.scrape > 0) drag += 4;
    if(!car.air)drag+=resistance;
    if (car.air) drag = 0.0017 * car.v * car.v;
    car.v = Math.sign(car.v) * Math.max(0, Math.abs(car.v) - drag * dt);

    // Turning: the bicycle model about the middle of the axles.
    if (!car.air) car.yaw += (car.v * Math.tan(car.steer) / WB) * dt;
    const run = car.v * dt * Math.cos(car.pitch);
    let nx = car.x + Math.sin(car.yaw) * run;
    let nz = car.z + Math.cos(car.yaw) * run;

    // Walls: a deck's parapets, a bore's sides, and the end of the world either side of the line.
    car.scrape = 0;
    const here = surface(nx, nz, car.y);
    let d = here.d;
    const lim = here.kind === 'deck' ? 2.1 : here.kind === 'bore' ? 3.5 : EDGE;   // the body's side stays off the parapet
    if (Math.abs(d) > lim) {
      const s = track.slopeX(nz);
      nx = track.X(nz) + Math.sign(d) * lim * Math.sqrt(1 + s * s);
      d = Math.sign(d) * lim;
      car.scrape = 1;
      const along = Math.atan2(s, 1) + (Math.cos(car.yaw - Math.atan2(s, 1)) < 0 ? Math.PI : 0);
      car.yaw += angleTo(car.yaw, along) * Math.min(1, dt * 6);     // glance off along the wall
    }
    // A face too steep to climb (a tunnel's facade, a cliff): stop against it.
    const ahead = surface(nx, nz, car.y);
    const rise = ahead.y - car.y;
    if (!car.air && rise > 0.3 && rise > 1.1 * Math.abs(run) + 0.12) {   // steeper than about 48 degrees, or a step
      car.v *= -0.15;
      if (Math.abs(here.d) < 25) {          // a cutting's side or a portal's wing wall: glance off along the line
        const s = Math.atan2(track.slopeX(car.z), 1);
        const along = s + (Math.cos(car.yaw - s) < 0 ? Math.PI : 0);
        car.yaw += angleTo(car.yaw, along) * 0.2;
      }
      return;
    }
    car.odometer += Math.hypot(nx - car.x, nz - car.z);
    car.x = nx; car.z = nz; car.d = d;

    // The four tyres on the ground: height, pitch and roll of the body, each wheel's own travel.
    const yFront = [], yRear = [], yLeft = [], yRight = [];
    let water = 0, onTrack = 0, kind = here.kind, churn=0;
    for (const w of wheels) {
      const p = toWorld(w.at.x, 0, w.at.z, tmp);
      const g = surface(p.x, p.z, car.y);
      w.ground = g.y;
      w.kind = g.kind;
      churn+=clay.wheel(w,p,car,run,inp.brake);
      (w.front ? yFront : yRear).push(g.y);
      (w.key[1] === 'L' ? yLeft : yRight).push(g.y);
      water = Math.max(water, g.water);
      if (g.kind === 'track') onTrack++;
      if (g.kind === 'deck' || g.kind === 'bore') kind = g.kind;
    }
    car.water = water;
    // Each contacting tyre contributes a quarter of the distance, including in reverse.
    if(!car.air && Math.abs(run)>1e-7 && knobs.pickup.value>0){
      const rain=window.jeepWeather?.visible?Math.min(1,knobs.shower.value):0;
      const travel=Math.abs(run)*.25*knobs.pickup.value;
      let load=0, moisture=0;
      for(const wheel of wheels){
        if(wheel.kind!=='ground')continue;
        const soil=Math.max(0,Math.min(1,wheel.mud||0));
        const pool=Math.min(1,(wheel.pool||0)*32);
        load+=travel*(.00085+.0018*rain+.033*soil+.019*pool);
        moisture+=travel*(.008*rain+.032*soil+.126*pool);
      }
      const k=knobs.grime, wet=knobs.wetClay;
      if(load>0)k.value+=(3-k.value)*(-Math.expm1(-load));
      if(moisture>0)wet.value+=(1-wet.value)*(-Math.expm1(-moisture));
    }
    resistance+=(churn*.25*(.43+.036*Math.min(speed,14))-resistance)*(1-Math.exp(-dt*12));
    car.kind = onTrack >= 2 ? 'track' : kind;
    const avg = (a) => (a[0] + a[1]) / 2;
    const tp = Math.atan2(avg(yFront) - avg(yRear), WB);
    const tr = Math.atan2(avg(yLeft) - avg(yRight), TRACK);
    const ty = (avg(yFront) + avg(yRear)) / 2 - Math.tan(tp) * MID_Z;

    if (car.air) {
      car.vy -= G * dt;
      car.y += car.vy * dt;
      car.pitch += (Math.max(tp, car.pitch - 0.25) - car.pitch) * (1 - Math.exp(-dt * 1.5));
      if (car.y <= ty) {                      // landing: the springs take some of it, the rest is lost
        car.y = ty; car.air = false;
        car.v *= 0.96;
        car.vy = 0;
      }
    } else if (ty < car.y - 0.18 - Math.abs(run) * 0.35 && speed > 6) {
      car.air = true;                         // over a crest faster than the ground falls away
    } else {
      const y0 = car.y;
      car.y += (ty - car.y) * (1 - Math.exp(-dt * 30));
      car.vy = (car.y - y0) / Math.max(dt, 1e-4);
      car.pitch += (tp - car.pitch) * (1 - Math.exp(-dt * 14));
      car.roll += (tr - car.roll) * (1 - Math.exp(-dt * 14));
    }
    car.spin += (car.v * dt) / R;
  }

  // The train looks after itself: it slows for a jeep on the line ahead, and picks up again once it is clear.
  function minded(dt, trainZ) {
    const gap = car.z - trainZ;   // metres ahead of the engine's front
    if (!car.air && Math.abs(car.d) < 2.3 && gap > -3 && gap < 170 && state.speed > 0) {
      cruise ??= state.speed;
      const want = Math.sqrt(2 * 1.4 * Math.max(0, gap - 14));
      state.speed = gap < 9 ? 0 : Math.min(state.speed, Math.max(want, state.speed - 6 * dt));
    } else if (cruise !== null) {
      state.speed = Math.min(cruise, state.speed + 1.1 * dt);
      if (state.speed >= cruise) cruise = null;
    }
  }

  // ------------------------------------------------------------------ the camera
  const target = new THREE.Vector3(), want = new THREE.Vector3(), f = new THREE.Vector3(), l = new THREE.Vector3();
  function aimCamera(dt, originZ) {
    const mode = CAMERAS[camIndex];
    if(camIndex!==0){reveal=0;parked=false;}
    if(Math.abs(car.v)>.2 || dragging || Math.abs(look.yaw)>.001) parked=false;
    if(!parked) reveal*=Math.exp(-dt*2.35);

    const follow = 1 - Math.exp(-dt * (Math.abs(car.v) > 1 ? 3.2 : 1.2));
    const heading = car.v < -0.5 ? car.yaw : car.yaw;   // stays behind even when reversing
    cam.yaw = snap ? heading : cam.yaw + angleTo(cam.yaw, heading) * follow;

    if (mode.seat) {
      toWorld(eye.x, eye.y, eye.z, want);
      fwd(car.yaw + look.yaw, f);
      const pitch = car.pitch + look.pitch * 0.6 - 0.05;
      target.set(want.x + f.x * 20 * Math.cos(pitch), want.y + Math.sin(pitch) * 20, want.z + f.z * 20 * Math.cos(pitch));
      cam.pos.copy(want);
     } else if(mode.field){
      fwd(car.yaw,f);
      cam.pos.set(car.x+f.x*2.18,car.y+knobs.height.value+car.pitch*1.22,car.z+f.z*2.18);
      fwd(car.yaw+look.yaw+.061/(1+car.v*car.v*.045),f);
      target.set(cam.pos.x+f.x*23,cam.pos.y+23*Math.tan(car.pitch*.34+look.pitch*.75-.024),cam.pos.z+f.z*23);
    } else if (mode.roadside) {
      // A camera on a tripod by the way ahead: it pans as the jeep goes by, then moves on ahead again.
      fwd(car.yaw, f); left(car.yaw, l);
      const rel = cam.spot ? (cam.spot.x - car.x) * f.x + (cam.spot.z - car.z) * f.z : -1;
      if (!cam.spot || rel < -22 || rel > 90 || snap) {
        const flip = Math.floor(car.odometer / 97) % 2 ? 1 : -1;
        const reach = Math.max(30, Math.abs(car.v) * 2.6);
        if (car.kind === 'deck' || car.kind === 'bore') {
          // on a viaduct or in a bore the tripod stands on it too, by the parapet or the wall, up the line
          const z = car.z + Math.cos(car.yaw) * reach;
          const s = track.slopeX(z);
          cam.spot = new THREE.Vector3(track.X(z) + flip * 2.2 * Math.sqrt(1 + s * s), track.Y(z) + 1.4, z);
        } else {
          const ax = car.x + f.x * reach + l.x * flip * 9;
          const az = car.z + f.z * reach + l.z * flip * 9;
          const g = surface(ax, az, car.y);
          cam.spot = new THREE.Vector3(ax, g.y + g.water + 2.4, az);   // above the standing wheat (and any water)
        }
        snap = true;
      }
      cam.pos.copy(cam.spot);
      target.set(car.x, car.y + 0.95, car.z);
    } else if(look.manual){
      const az=car.yaw+look.yaw, el=clamp(Math.atan2(mode.up-mode.aimUp,mode.back)+look.pitch,-.32,1.51);
      const r=look.radius||Math.hypot(mode.back,mode.up-mode.aimUp);
      target.set(car.x,car.y+mode.aimUp,car.z);
      cam.pos.set(car.x-Math.sin(az)*r*Math.cos(el),target.y+r*Math.sin(el),car.z-Math.cos(az)*r*Math.cos(el));
    } else {
      const yaw = cam.yaw + look.yaw + .27*reveal;
      fwd(yaw, f);
      const back = (mode.back-1.42*reveal) * (1 - 0.25 * Math.max(0, look.pitch));
      want.set(car.x - f.x * back, car.y + mode.up - .62*reveal + look.pitch * mode.back * 0.8, car.z - f.z * back);
      if (snap) cam.pos.copy(want);
      else cam.pos.lerp(want, 1 - Math.exp(-dt * 9));
      fwd(car.yaw, f);
      const ahead=mode.ahead*(1-.54*reveal);
      target.set(car.x + f.x * ahead, car.y + mode.aimUp-.045*reveal, car.z + f.z * ahead);
    }
    // never under the ground, nor through a bore's roof
    const g = surface(cam.pos.x, cam.pos.z, car.y + 1);
    if (!mode.seat) {
      if (g.kind === 'bore') cam.pos.y = clamp(cam.pos.y, g.y + 0.6, g.Y + 6.2);
      else cam.pos.y = Math.max(cam.pos.y, g.y + g.water + 0.6);
    }
    snap = false;

    cameraman.truePosition.copy(cam.pos);
    camera.position.set(cam.pos.x, cam.pos.y, cam.pos.z - originZ);
    camera.up.set(0, 1, 0);
    camera.lookAt(target.x, target.y, target.z - originZ);
    if (mode.seat) camera.rotateZ(-car.roll * 0.8);
    if(mode.field){
      const road=Math.min(1,Math.abs(car.v)*.11);
      camera.rotateZ(knobs.shake.value*(-.215*car.roll+.0024*road*Math.sin(state.time*4.2)));
      camera.rotateX(knobs.shake.value*.0016*road*Math.sin(state.time*8.2));
    }
    camera.rotateY(knobs.pan.value*Math.PI/180);camera.rotateX(knobs.tilt.value*Math.PI/180);camera.rotateZ(knobs.roll.value*Math.PI/180);
    const frameLens=window.jeepFrame;
    const standard=mode.field?frameLens.lens:18/(Math.tan(mode.fov*Math.PI/360)*16/9);
    const focal=frameLens.lenses[mode.name]??standard;
    frameLens.current=focal;
    const tangent=18/focal;
    const vfov=360/Math.PI*Math.atan(tangent/camera.aspect);
    window.jeepFrame.verticalFov=vfov;
    if (Math.abs(camera.fov - vfov) > 0.01 || Math.abs(camera.near - mode.near) > 1e-4) {
      camera.fov = vfov;
      camera.near = mode.near;
      camera.updateProjectionMatrix();
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ enter, leave
  function enter({ fresh = false } = {}) {
    if (active) return;
    const trainZ = track.zOfS(state.sFront);   // the engine's front (the train may not be placed yet at start)
    if (fresh || !placed) placeOnStartLane(START.z + (trainZ - START_Z));
    else if (Math.abs(car.z - trainZ) > 1800) placeAt(trainZ + 22, 8);
    active = true;
    origin.release(jeep);
    jeep.visible = true; if(fresh && camIndex===0){reveal=1;parked=true;}
    snap = true;
    state.jumped = true;
    document.body.classList.add('driving');
    hud.classList.add('on');
    showHud(CAMERAS[camIndex].name, true);
    streamer.setFocus(car.z, trainZ);
  }
  function leave() {
    if (!active) return;
    active = false;
    lightPower.value=0;footprint.value.y=-10000;
    origin.anchor(jeep, car.z);   // parked where it was left, seen from the train as it goes by
    held.clear();
    document.body.classList.remove('driving');
    hud.classList.remove('on');
    onLeave?.();
  }

  const api = { meshHeight,
    get active() { return active; },
    acoustics(){
      const brush=[0,0],soil=[0,0],water=[0,0],hits=[0,0];
      for(const w of wheels){
        const i=w.at.x>0?0:1;
        hits[i]+=w.impacts||0;soil[i]+=(w.mud||0)*.5;water[i]=Math.max(water[i],w.pool||0);
        if(!car.air&&w.kind==='ground'&&w.front){
          const p=toWorld(w.at.x*1.24,0,w.at.z,tmp);
          const edge=Math.abs(p.x-track.X(p.z)-laneD(p.z)-.108*Math.sin(p.z*.191)-.049*Math.sin(p.z*.53));
          const crop=terrain.fieldAt(p.x,p.z).kind;
          const amount=crop===0?1:crop===4||crop===5?.64:crop===1?.4:0;
          const lane=p.z>1545&&p.z<2110;
          brush[i]=lane?Math.max(.23*clamp((edge-1.08)/1.44,0,1),amount*clamp((edge-2.8)/1.03,0,1)):amount;
          if(Math.abs(car.d)<4)brush[i]=0;
        }
      }
      return {x:car.x,y:car.y,z:car.z,v:car.v,yaw:car.yaw,air:car.air,pedal:car.pedal||0,brake:!!car.braking,
        brush,soil,water,hits,seat:!!CAMERAS[camIndex].seat};
    },
    get z() { return car.z; },
    enter, leave,
    toggle() { if (active) leave(); else enter(); },
    /** For tools: { throttle -1..1, steer -1..1 (left +), brake } held until set again; null gives the keys back. */
    setInput(input) { forced = input ? { throttle: input.throttle ?? 0, steer: input.steer ?? 0, brake: !!input.brake } : null; },
    camera(name) {
      const i=CAMERAS.findIndex(c=>c.name.toLowerCase().startsWith(String(name).toLowerCase()));
      if(i>=0){camIndex=i;resetOrbit();showHud(CAMERAS[i].name)}
      return CAMERAS[camIndex].name;
    },
    framing(){
      const spot=cam.spot?[cam.spot.x-car.x,cam.spot.y-car.y,cam.spot.z-car.z]:null;
      return {yaw:look.yaw,pitch:look.pitch,radius:look.radius||0,manual:!!look.manual,spot};
    },
    restoreFraming(o){
      resetOrbit();
      if(!o)return;
      Object.assign(look,{yaw:o.yaw,pitch:o.pitch,radius:o.radius,manual:o.manual});
      if(CAMERAS[camIndex].roadside&&o.spot){
        cam.spot=new THREE.Vector3(car.x+o.spot[0],car.y+o.spot[1],car.z+o.spot[2]);snap=false;
      }
    },
    place({ z = car.z, d = 4.7, yaw = null, at = null, before = 70 } = {}) { if (at) return goTo(at, before); placeAt(z, d, yaw); return true; },
    isReady(behind = 300, ahead = 800) { return streamer.isReady(car.z, behind, ahead); },
    state: () => ({
      x: car.x, y: car.y, z: car.z, yaw: car.yaw, v: car.v, kmh: Math.round(car.v * 3.6), d: car.d, kind: car.kind,
      air: car.air, water: car.water, pitch: car.pitch, roll: car.roll, steer: car.steer, camera: CAMERAS[camIndex].name,
      trainZ: consist.vehicles[0].position.z, trainSpeed: state.speed, odometer: car.odometer,
      wheels: wheels.map((w) => ({ key: w.key, ground: w.ground, offset: w.offset })),
    }),
    info: { wheelbase: WB, track: TRACK, radius: R, triangles: spec.triangles?.total ?? null },

    /** Called by main.js's step() instead of following the train with the floating origin. */
    update(dt, trainZ) {
      if (waitFor > 0) {                     // hold still until the ground around a jump has streamed in
        waitFor -= dt;
        if (streamer.isReady(car.z, 150, 400)) waitFor = 0;
      }
      if (dt > 0 && waitFor <= 0) {
        const inp = readInput(); braking = inp.brake || (inp.throttle<0 && car.v>0);
        const n = Math.max(1, Math.ceil(dt / (1 / 120)));
        for (let i = 0; i < n; i++) physics(dt / n, inp);
        minded(dt, trainZ);
      }
      origin.update(car.z);
      streamer.setFocus(...(Math.abs(trainZ - car.z) > 2600 ? [car.z] : [car.z, trainZ]));
      hudSpeed.textContent = String(Math.round(Math.abs(car.v) * 3.6));
    },

    /** Called by main.js's step() instead of the ride's cameraman. Places the jeep and the camera. */
    frame(dt, originZ) {
      jeep.position.set(car.x, car.y, car.z - originZ);knobs.vehicleY.value=car.y;
      jeep.rotation.set(-car.pitch, car.yaw, car.roll);
      const along = (w) => w.at.z * Math.tan(car.pitch) + w.at.x * Math.tan(car.roll);
      for (const w of wheels) {
        const plane = car.y + along(w);
        const travel = car.air ? -0.09 : clamp(w.ground - plane, -0.11, 0.11);
        w.offset += (travel - w.offset) * (1 - Math.exp(-dt * 25));
        w.steer.position.y = w.rest + w.offset;
        w.steer.rotation.y = w.front ? car.steer : 0;
        w.spin.rotation.x = car.spin;
      }
      if (wheelNode) {
        turnQ.setFromAxisAngle(wheelAxis, car.steer * 14);   // Ross T-12: about 14:1, two turns lock to lock
        wheelNode.quaternion.copy(wheelRest).premultiply(turnQ);
      }
      // Tell the grass where the body and the tyres are (it reads this when it updates, later in the same frame).
      clay.frame(dt,originZ,resistance);trample.on = true;
      trample.x = car.x; trample.y = car.y; trample.z = car.z; trample.yaw = car.yaw; trample.v = car.v; trample.air = car.air;
      wheels.forEach((w, i) => {
        toWorld(w.at.x, 0, w.at.z, trample.wheels[i]);
        trample.press[i] = !car.air && w.kind === 'ground';
      });
      const lamps = Math.max(tod?.params?.lamps ?? 0,car.kind==='bore'?1:0);
      for(const m of rear)m.emissiveIntensity=braking?3.5:lamps*.76;
      footprint.value.copy(jeep.position);
      wheelHalf.value.set(TRACK*.5,0,WB*.5);
      front.value.set(0,.91,1.25).applyQuaternion(jeep.quaternion).add(jeep.position);
      axis.value.set(0,-.056,1).normalize().applyQuaternion(jeep.quaternion);
      lightPower.value += (lamps-lightPower.value)*(1-Math.exp(-dt*12));
      for (const m of lenses) m.emissiveIntensity = lamps * 6;
      return aimCamera(dt, originZ);
    },
  };
  window.__ride.drive = api;
  enter({ fresh: true });
  return api;
}
