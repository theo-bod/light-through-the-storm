// The steam itself. Puffs are born in true world space at the chimney (and cylinder cocks and safety
// valves), so they hang in the air and trail behind the moving train. Their motion is closed-form in
// age, which lets a camera cut rebuild the whole history in one step.
import { Vector3 } from 'three/webgpu';
import { DRIVER_RADIUS, LOCO_ANCHORS, VEHICLE_SPECS } from '../train/consist.js';
import { TUNNEL_HALF_W, TUNNEL_SPRING, TUNNEL_CROWN } from '../world/config.js';
import { mulberry32 } from '../core/rng.js';
import { clamp, lerp, smoothstep, saturate } from '../core/math.js';
import { ATLAS_VARIANTS, WISPY_FIRST } from './puff-atlas.js';

export const CAPACITY = 1900;
const CORE = 0, KNUCKLE = 1, COCK = 2, VALVE = 3, BURST = 4, JET = 5, WISP = 6, SWELL = 7, MOUTH = 8;
const RISE_TIME = 2.6;                // seconds over which the heat of the exhaust is spent
const HISTORY = 7.2;                  // seconds of the past rebuilt after a jump
const LINGER = 1.5;                   // how much longer the trail shows in a distant view
const SUBSTEP = 1 / 240;
const BEAT = (DRIVER_RADIUS * Math.PI) / 2;   // metres of travel per exhaust beat (4 per revolution)
const CHIMNEY_BACK = VEHICLE_SPECS.loco.length / 2 - LOCO_ANCHORS.chimney[2];   // chimney behind the buffers

const WIND_X = 0.85, WIND_Z = -0.7;   // a light breeze toward the sun side and back down the line

export function createPlume({ world, consist }) {
  const { track, terrain, layout, noise } = world;
  const rand = mulberry32(1927);
  const range = (a, b) => a + (b - a) * rand();
  // The extra billows of the high chase view draw on their own stream, so every other puff (and with it
  // every low view of the plume) comes out the same whether or not they are shown.
  const swellRand = mulberry32(6201);
  const swellRange = (a, b) => a + (b - a) * swellRand();

  const puffs = Array.from({ length: CAPACITY }, () => ({
    alive: false, kind: 0, birth: 0, life: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wz: 0,
    th: 0.4, tv: 0.6, buoy: 1, r0: 0.3, rg: 3, tg: 1.5, rl: 0.2, ox: 0, oy: 0, oz: 0, phase: 0, rate: 1,
    rot: 0, spin: 0, variant: 0, alpha: 1, soot: 0, insideAtBirth: false, streakX: 0, streakY: 0, streakZ: 0,
    // evaluated every frame
    px: 0, py: 0, pz: 0, r: 0, a: 0, ero: 0, brk: 0, sootNow: 0, stretch: 0, sx: 0, sy: 0, sz: 0, tau: 0, open: 1, day: 1, glow: 0,
    drawAlpha: 0, drawEro: 0, depth: 0, key: 0, su: 0, sv: 0, tauUp: 0, age: 0, sun: 1, belly: 1, mx: 0, my: 0, mz: 0, mass: 0,
    lowShade: 1, lastDraw: -2, sunEase: 1, bellyEase: 1,
  }));
  let cursor = 0;
  const acc = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  let burst = 0;                    // seconds left of the extra push out of a tunnel mouth

  // -------------------------------------------------------------- billows
  // The exhaust leaves in uneven gulps. Each gulp has its own size, its own place off the centre line
  // and its own staying power, and runs smoothly into the next. That gives the plume lumps on a larger
  // scale than the puffs, without breaking it into a string of separate balls, and weak stretches that
  // die first, where the trail tears apart.
  const billow = { size: 1, ox: 0, oy: 0, oz: 0, life: 1, dens: 1 };
  let billowPhase = 0;
  const hash = (i, k) => {
    let x = Math.imul((i + 1) ^ Math.imul(k, 374761393), 2654435761);
    x ^= x >>> 15; x = Math.imul(x, 2246822519); x ^= x >>> 13;
    return (x >>> 0) / 4294967296;
  };
  const gulpSize = (i) => { const big = hash(i, 1); return 0.62 + 0.46 * hash(i, 2) + 0.56 * big * big * big; };
  const gulpDensity = (i) => (hash(i, 7) < 0.13 ? 0.68 : 0.86 + 0.26 * hash(i, 8));
  function setBillow(phase) {
    const i = Math.floor(phase), t = phase - i;
    const f = t * t * (3 - 2 * t), j = i + 1;
    billow.size = lerp(gulpSize(i), gulpSize(j), f);
    billow.ox = (lerp(hash(i, 3), hash(j, 3), f) - 0.5) * 1.2;
    billow.oy = (lerp(hash(i, 4), hash(j, 4), f) - 0.47) * 0.76;
    billow.oz = (lerp(hash(i, 5), hash(j, 5), f) - 0.5) * 0.7;
    billow.life = 0.74 + 0.48 * lerp(hash(i, 6), hash(j, 6), f);
    billow.dens = lerp(gulpDensity(i), gulpDensity(j), f);
  }

  // -------------------------------------------------------------- locomotive pose at any distance
  const fa = {}, fb = {};
  const pose = { x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: 1, lx: 1, ly: 0, lz: 0, ux: 0, uy: 1, uz: 0 };
  const LOCO = VEHICLE_SPECS.loco;
  const MID = (LOCO.length / 2 - LOCO.pivotFront) / (LOCO.pivotRear - LOCO.pivotFront);
  function locoPose(sFront) {
    track.frameAt(sFront - LOCO.pivotFront, fa);
    track.frameAt(sFront - LOCO.pivotRear, fb);
    pose.x = fa.x + (fb.x - fa.x) * MID; pose.y = fa.y + (fb.y - fa.y) * MID; pose.z = fa.z + (fb.z - fa.z) * MID;
    let fx = fa.x - fb.x, fy = fa.y - fb.y, fz = fa.z - fb.z;
    const n = Math.hypot(fx, fy, fz) || 1;
    fx /= n; fy /= n; fz /= n;
    let lx = fz, lz = -fx;                            // up x forward
    const m = Math.hypot(lx, lz) || 1;
    lx /= m; lz /= m;
    pose.fx = fx; pose.fy = fy; pose.fz = fz;
    pose.lx = lx; pose.ly = 0; pose.lz = lz;
    pose.ux = fy * lz; pose.uy = fz * lx - fx * lz; pose.uz = -fy * lx;
    return pose;
  }
  const anchor = [0, 0, 0];
  function anchorAt(p, local) {
    anchor[0] = p.x + p.lx * local[0] + p.ux * local[1] + p.fx * local[2];
    anchor[1] = p.y + p.ly * local[0] + p.uy * local[1] + p.fy * local[2];
    anchor[2] = p.z + p.lz * local[0] + p.uz * local[1] + p.fz * local[2];
    return anchor;
  }

  // -------------------------------------------------------------- tunnels near the train
  let spans = [];
  let spanKey = -1e9;
  function refreshSpans(z) {
    if (Math.abs(z - spanKey) < 60) return;
    spanKey = z;
    spans = [];
    for (const seg of layout.inRange(z - 900, z + 700)) {
      if (seg.type !== 'tunnel') continue;
      const [a, b] = terrain.tunnelSpan(seg);
      spans.push([a, b, track.sOfZ(b)]);          // third: arc length at the way out
    }
  }
  function spanAt(z, margin = 0) {
    for (let i = 0; i < spans.length; i++) if (z > spans[i][0] - margin && z < spans[i][1] + margin) return spans[i];
    return null;
  }

  // -------------------------------------------------------------- birth
  function alloc() {
    const p = puffs[cursor];
    cursor = (cursor + 1) % CAPACITY;
    p.lastDraw = -2;
    return p;
  }

  /** A billow of the high chase view. Its offsets are a place in the plume's cross-section (a unit
   *  disc), not a multiple of its own size, so it fills out the swelling tube whatever its scale. */
  function spawnSwell(birth, sFront, speed, effort, beat) {
    const p = alloc();
    const loco = locoPose(sFront);
    p.alive = true; p.kind = SWELL; p.birth = birth;
    p.rot = swellRange(0, Math.PI * 2);
    p.spin = swellRange(-0.28, 0.28);
    p.phase = swellRange(0, 100);
    p.rate = swellRange(0.6, 1.2);
    const s1 = noise.noise1(birth * 2.3, 71), s3 = noise.noise1(birth * 1.7, 73), huge = noise.noise1(birth * 0.42, 75);
    const wind = 1 + 0.35 * noise.noise1(birth * 0.23, 76);
    p.wx = WIND_X * wind + 0.35 * huge;
    p.wz = WIND_Z * wind + 0.3 * s3;
    // A wide spread of lifetimes, so the tail thins out in stages instead of stopping at a rounded end.
    p.life = swellRange(2.9, 4.8) * billow.life * (1 - 0.3 * smoothstep(19, 36, speed));
    // Three clearly different sizes: a few great domes, middling billows and many small heads.
    const pick = swellRand();
    const size = pick < 0.17 ? swellRange(2.3, 3.0) : pick < 0.52 ? swellRange(1.35, 1.95) : swellRange(0.6, 1.1);
    const small = pick >= 0.52;
    p.r0 = 0.24;
    p.rg = size * (0.9 + 0.18 * billow.size);
    p.tg = swellRange(1.1, 1.9);
    p.rl = swellRange(0.06, 0.16);
    p.th = swellRange(0.38, 0.52);
    p.tv = swellRange(0.5, 0.68);
    p.buoy = swellRange(0.48, 0.76) + 0.2 * s1 + 0.2 * billow.oy;
    const fwd = speed * swellRange(0.83, 0.92);
    const up = (5.4 + 2.2 * effort) * (0.84 + 0.32 * beat) * swellRange(0.92, 1.08);
    const out = swellRange(-0.5, 0.5);
    // Small heads ride on the skin of the tube, the great domes sit nearer its middle.
    const a = swellRand() * Math.PI * 2, reach = small ? swellRange(0.55, 0.9) : swellRange(0.15, 0.7);
    p.ox = Math.cos(a) * reach + billow.ox * 0.4;
    p.oy = Math.sin(a) * reach * 0.9 + billow.oy * 0.5;
    p.oz = swellRange(-0.55, 0.55);
    p.variant = Math.floor(swellRand() * WISPY_FIRST);
    if (swellRand() < 0.5) p.variant = -(p.variant + 1);
    p.alpha = (small ? swellRange(0.7, 0.9) : swellRange(0.62, 0.82)) * billow.dens;
    p.soot = saturate(0.02 + swellRange(0, 0.07));
    const at = anchorAt(loco, LOCO_ANCHORS.chimney);
    p.x = at[0] + swellRange(-0.15, 0.15);
    p.y = at[1] + swellRange(0.16, 0.3);
    p.z = at[2] + swellRange(-0.15, 0.15);
    p.vx = loco.fx * fwd + loco.lx * out;
    p.vy = loco.fy * fwd + up;
    p.vz = loco.fz * fwd + loco.lz * out;
    p.streakX = loco.fx * speed; p.streakY = loco.fy * speed; p.streakZ = loco.fz * speed;
    const span = spanAt(p.z);
    p.insideAtBirth = !!span;
    if (span) { p.life *= 0.8; p.wx *= 0.2; p.wz *= 0.2; }
  }

  /** Smoke the engine has left filling the bore, dragged out after it: it spills from under the crown of
   *  the way out, rolls up the face of the portal and thins in the open air. */
  function spawnMouth(birth, span, speed) {
    const p = alloc();
    p.alive = true; p.kind = MOUTH; p.birth = birth;
    p.rot = swellRange(0, Math.PI * 2);
    p.spin = swellRange(-0.45, 0.45);
    p.phase = swellRange(0, 100);
    p.rate = swellRange(0.8, 1.5);
    p.wx = WIND_X * 0.7; p.wz = 0.15;
    p.life = swellRange(2.4, 4.8);
    p.r0 = swellRange(0.45, 0.75);
    const big = swellRand() < 0.2;
    p.rg = big ? swellRange(1.6, 2.3) : swellRange(0.45, 1.2);
    p.tg = swellRange(1.0, 1.8);
    p.rl = swellRange(0.08, 0.2);
    p.th = swellRange(0.8, 1.5);
    p.tv = 0.8;
    p.buoy = swellRange(1.7, 3.7);          // warm and trapped until now: it rolls up the face of the portal
    const z = span[1] - swellRange(1.2, 6.5);
    const d = swellRange(-1, 1) * swellRange(0.5, 4.0);
    const crown = TUNNEL_SPRING + Math.sqrt(Math.max(0, TUNNEL_HALF_W * TUNNEL_HALF_W - d * d));
    p.x = track.X(z) + d;
    p.y = track.Y(z) + crown - swellRange(1.1, 2.2);
    p.z = z;
    const outward = swellRange(2.2, 5.2) * (0.55 + 0.45 * Math.min(1, speed / 18));
    p.vx = d * swellRange(0.1, 0.55);
    p.vy = swellRange(0.1, 1.9);
    p.vz = outward;
    p.ox = swellRange(-0.35, 0.35); p.oy = swellRange(-0.25, 0.35); p.oz = swellRange(-0.3, 0.3);
    p.variant = swellRand() < 0.45 ? WISPY_FIRST + Math.floor(swellRand() * (ATLAS_VARIANTS - WISPY_FIRST)) : Math.floor(swellRand() * WISPY_FIRST);
    if (swellRand() < 0.5) p.variant = -(p.variant + 1);
    p.alpha = swellRange(0.34, 0.58);
    p.soot = swellRange(0.22, 0.42);
    p.streakX = 0; p.streakY = 0; p.streakZ = 0;
    p.insideAtBirth = true;
  }

  function spawn(kind, birth, sFront, speed, effort, beat, side = 1) {
    const p = alloc();
    const loco = locoPose(sFront);
    p.alive = true; p.kind = kind; p.birth = birth;
    p.rot = range(0, Math.PI * 2);
    p.spin = range(-0.35, 0.35);
    p.phase = range(0, 100);
    p.rate = range(0.7, 1.4);
    // Coherent in birth time, so neighbouring puffs swell and wander together: the big lumps of the plume.
    const s1 = noise.noise1(birth * 2.3, 71), s2 = noise.noise1(birth * 2.1, 72), s3 = noise.noise1(birth * 1.7, 73);
    const big = noise.noise1(birth * 0.9, 74), huge = noise.noise1(birth * 0.42, 75);
    const wind = 1 + 0.35 * noise.noise1(birth * 0.23, 76);
    p.wx = WIND_X * wind + 0.35 * huge;
    p.wz = WIND_Z * wind + 0.3 * s3;
    let local = LOCO_ANCHORS.chimney;
    let fwd = 0, up = 0, out = 0, jitter = 0.1;

    if (kind === CORE || kind === BURST) {
      const swell = (1 + 0.16 * big + 0.12 * huge) * billow.size;
      p.life = range(2.8, 4.1) * billow.life * (kind === BURST ? 0.85 : 1);
      p.r0 = range(0.27, 0.35);
      p.rg = range(1.25, 1.9) * swell * (0.85 + 0.2 * effort);
      p.tg = range(1.15, 1.6);
      p.rl = range(0.07, 0.14);
      p.th = range(0.34, 0.52);
      p.tv = range(0.5, 0.68);
      p.buoy = range(0.48, 0.76) + 0.22 * s1 + 0.2 * billow.oy;
      fwd = speed * range(0.84, 0.93);
      up = (5.4 + 2.2 * effort) * (0.84 + 0.32 * beat) * range(0.92, 1.08) * (1 + 0.1 * big + 0.12 * billow.oy);
      out = range(-0.5, 0.5);
      p.ox = billow.ox * 0.9 + s1 * 0.2 + range(-0.28, 0.28);
      p.oy = billow.oy * 0.85 + s2 * 0.18 + range(-0.22, 0.22);
      p.oz = billow.oz * 0.8 + s3 * 0.2 + range(-0.55, 0.55);
      p.variant = Math.floor(rand() * WISPY_FIRST);
      p.alpha = range(0.74, 0.9) * billow.dens;
      // Patches of warmer, dirtier and cleaner steam roll out together.
      p.soot = saturate(0.03 + 0.2 * Math.max(0, noise.noise1(birth * 1.3, 77)) * effort + 0.08 * Math.max(0, noise.noise1(birth * 3.4, 78)) + range(0, 0.07));
      if (kind === BURST) {
        // The bore's stale smoke dragged out with the engine: thinner, greyer, spreading wide.
        p.buoy += 0.5; up *= 0.8; p.rg *= 1.2; out = range(-2.4, 2.4);
        p.alpha *= 0.6; p.soot = saturate(p.soot + 0.16);
      }
    } else if (kind === KNUCKLE) {
      // Smaller billows riding on the skin of the main mass: the cauliflower surface.
      const a = rand() * Math.PI * 2, c = range(-0.65, 0.9), r = Math.sqrt(1 - c * c);
      p.life = range(1.8, 3.2) * billow.life;
      p.r0 = range(0.15, 0.24);
      const skin = rand();
      p.rg = (0.4 + 1.15 * skin * skin) * billow.size * (1 + 0.14 * big);
      p.tg = range(0.95, 1.5);
      p.rl = range(0.05, 0.12);
      p.th = range(0.36, 0.52);
      p.tv = range(0.5, 0.68);
      p.buoy = range(0.48, 0.78) + 0.22 * s1 + 0.2 * billow.oy;
      fwd = speed * range(0.83, 0.93);
      up = (5.4 + 2.2 * effort) * (0.84 + 0.32 * beat) * range(0.9, 1.08) * (1 + 0.1 * big + 0.12 * billow.oy);
      out = range(-0.7, 0.7);
      const reach = range(0.85, 1.35);
      p.ox = billow.ox * 0.9 + Math.cos(a) * r * reach;
      p.oy = billow.oy * 0.85 + c * reach * 0.82;
      p.oz = billow.oz * 0.9 + Math.sin(a) * r * reach;
      p.variant = Math.floor(rand() * WISPY_FIRST);
      p.alpha = range(0.6, 0.82) * billow.dens;
      p.soot = saturate(0.03 + range(0, 0.08));
      jitter = 0.16;
    } else if (kind === WISP) {
      // Torn shreds pulled off the flanks and belly where the plume breaks up. They stay hidden inside
      // the young exhaust and only show once the mass starts to come apart.
      const a = rand() * Math.PI * 2, c = range(-0.8, 0.45), r = Math.sqrt(1 - c * c);
      p.life = range(2.2, 4.0) * billow.life;
      p.r0 = 0.18;
      p.rg = range(0.75, 1.45);
      p.tg = range(1.1, 1.8);
      p.rl = range(0.14, 0.3);
      p.th = range(0.36, 0.56);
      p.tv = range(0.5, 0.7);
      p.buoy = range(0.3, 0.8);
      fwd = speed * range(0.8, 0.93);
      up = (5.2 + 2.1 * effort) * range(0.78, 1.04);
      out = range(-1.3, 1.3);
      const reach = range(0.9, 1.5);
      p.ox = billow.ox + Math.cos(a) * r * reach;
      p.oy = billow.oy * 0.6 + c * reach * 0.8;
      p.oz = billow.oz + Math.sin(a) * r * reach;
      p.variant = WISPY_FIRST + Math.floor(rand() * (ATLAS_VARIANTS - WISPY_FIRST));
      p.alpha = range(0.5, 0.72);
      p.soot = saturate(0.04 + range(0, 0.1));
      jitter = 0.2;
    } else if (kind === JET) {
      // The hard blast at the lip: small, dense and fast, gone within a few metres.
      p.life = range(0.55, 0.9);
      p.r0 = range(0.25, 0.3); p.rg = range(0.6, 0.92); p.tg = 0.42; p.rl = 0.26;
      p.th = range(0.36, 0.5); p.tv = range(0.5, 0.66); p.buoy = range(0.55, 0.85);
      fwd = speed * range(0.87, 0.94);
      up = (5.9 + 2.4 * effort) * (0.88 + 0.26 * beat) * range(0.88, 1.06);
      out = range(-0.3, 0.3);
      p.ox = range(-0.22, 0.22); p.oy = range(-0.22, 0.22); p.oz = range(-0.22, 0.22);
      p.variant = Math.floor(rand() * WISPY_FIRST);
      p.alpha = range(0.86, 0.98);
      p.soot = saturate(0.2 + range(0, 0.12) + 0.14 * Math.max(0, effort - 0.6));
      jitter = 0.045;
    } else if (kind === COCK) {
      // Cylinder drain cocks: hard flat jets either side that bloom and vanish.
      local = LOCO_ANCHORS.cylinderCocks[side > 0 ? 0 : 1];
      p.life = range(0.6, 2.1);
      p.r0 = 0.07; p.rg = range(0.3, 0.85); p.tg = 0.5; p.rl = range(0.2, 0.55);
      p.th = range(0.22, 0.62); p.tv = 0.5; p.buoy = range(0.2, 1.9);
      fwd = speed * range(0.6, 0.98) + range(-1.0, 4.5);
      up = range(-1.5, 0.9);
      out = side * (2.5 + 11.0 * rand() * rand() + range(0, 1.5));
      p.ox = range(-0.5, 0.5); p.oy = range(-0.15, 0.5); p.oz = range(-0.5, 0.5);
      p.variant = rand() < 0.4 ? WISPY_FIRST + Math.floor(rand() * (ATLAS_VARIANTS - WISPY_FIRST)) : Math.floor(rand() * WISPY_FIRST);
      p.alpha = range(0.2, 0.42);
      p.soot = 0;
      jitter = 0.16;
    } else {
      // Safety valves: a short, hot, very white feather of steam above the firebox. It condenses and
      // is gone within a couple of metres, so it never hangs about as a faint ball of its own.
      local = LOCO_ANCHORS.safetyValves;
      p.life = range(0.13, 0.23);
      p.r0 = 0.13; p.rg = range(0.24, 0.42); p.tg = 0.4; p.rl = 0.2;
      p.th = range(0.3, 0.4); p.tv = 0.3; p.buoy = range(0.5, 0.9);
      fwd = speed * range(0.86, 0.95);
      up = range(3.4, 5.0);
      out = range(-0.5, 0.5);
      p.ox = range(-0.3, 0.3); p.oy = range(-0.3, 0.3); p.oz = range(-0.3, 0.3);
      p.variant = rand() < 0.5 ? WISPY_FIRST + Math.floor(rand() * (ATLAS_VARIANTS - WISPY_FIRST)) : Math.floor(rand() * WISPY_FIRST);
      p.alpha = range(0.34, 0.5);
      p.soot = 0;
      jitter = 0.05;
    }
    // Hot steam spreads upward and sideways far more readily than it sags.
    if ((kind === CORE || kind === KNUCKLE) && p.oy < 0) p.oy *= 0.55;
    // No lone ball may pop out of the top: anything reaching far above the rest is drawn back in.
    if ((kind === CORE || kind === KNUCKLE || kind === WISP) && p.oy > 0.6) p.oy = 0.6 + (p.oy - 0.6) * 0.2;
    // At speed the slipstream shreds the plume sooner, and each puff is smeared wider.
    const fast = smoothstep(19, 36, speed);
    if (kind === CORE || kind === KNUCKLE || kind === WISP) {
      p.life *= 1 - 0.3 * fast; p.rg *= 1 + 0.2 * fast; p.th *= 1 - 0.12 * fast;
      const tight = 1 - 0.34 * fast;
      p.ox *= tight; p.oy *= tight; p.oz *= tight;
    }
    if (rand() < 0.5) p.variant = -(p.variant + 1);      // mirrored copies double the library
    const at = anchorAt(loco, local);
    p.x = at[0] + range(-jitter, jitter);
    // The blast starts right on the lip so it is joined to the chimney; the broader puffs start just clear.
    p.y = at[1] + (kind === JET ? range(0.02, 0.1) : local === LOCO_ANCHORS.chimney ? range(0.16, 0.3) : range(-0.04, 0.12));
    p.z = at[2] + range(-jitter, jitter);
    p.vx = loco.fx * fwd + loco.lx * out;
    p.vy = loco.fy * fwd + up;
    p.vz = loco.fz * fwd + loco.lz * out;
    // Velocity of the emitter, for stretching young puffs along the line of the jet.
    p.streakX = loco.fx * speed; p.streakY = loco.fy * speed; p.streakZ = loco.fz * speed;
    const span = spanAt(p.z);
    p.insideAtBirth = !!span;
    if (span) { p.life *= 0.8; p.wx *= 0.2; p.wz *= 0.2; }
  }

  // -------------------------------------------------------------- emission
  /** One substep of the emitters at absolute time t with the engine front at arc length s. */
  function emit(t, s, speed, effort, working, h) {
    const frac = ((s / BEAT) % 1 + 1) % 1;
    const chuff = Math.floor(s / BEAT);
    const lump = Math.max(0, Math.cos((frac - 0.22) * Math.PI * 2));
    const beat = lump * lump;                              // mean about 0.25
    // At a crawl each beat is a separate ball; at speed they merge into a rolling column.
    const pulseDepth = lerp(0.85, 0.34, smoothstep(4, 20, speed)) * (1 - 0.55 * smoothstep(21, 34, speed));
    const pulse = 1 - pulseDepth + pulseDepth * beat * 4;
    const strength = 0.78 + 0.22 * (((chuff * 2654435761) >>> 0) / 4294967296);

    // Gulps of exhaust: about four a second at speed. Most of each gulp's steam leaves in its middle.
    billowPhase += h * lerp(1.7, 2.5, smoothstep(3, 17, speed)) * (1 + 0.4 * noise.noise1(t * 1.9, 91));
    setBillow(billowPhase);
    const swell = Math.sin((billowPhase % 1) * Math.PI);
    const gulp = 0.87 + 0.26 * swell * swell;

    const pace = 12 + 1.5 * Math.min(speed, 36);
    acc[CORE] += pace * pulse * gulp * (0.7 + 0.3 * effort) * strength * h;
    acc[KNUCKLE] += pace * 1.08 * pulse * gulp * (0.75 + 0.25 * effort) * h;
    acc[JET] += (20 + 1.7 * Math.min(speed, 36)) * (0.7 + beat * 1.2) * h;
    acc[WISP] += (9 + 0.7 * Math.min(speed, 36)) * h;
    if (burst > 0) acc[BURST] += 16 * h;
    // The bore breathes out behind the engine for a few seconds after the chimney has cleared it.
    for (let i = 0; i < spans.length; i++) {
      const since = (s - CHIMNEY_BACK - spans[i][2]) / Math.max(speed, 6);
      if (since < -0.3 || since > 6) continue;
      acc[MOUTH] += 34 * smoothstep(-0.3, 0.25, since) * (0.28 + 0.72 * Math.exp(-since / 2.2))
        * (1 - smoothstep(4.4, 6, since)) * (0.55 + 0.9 * Math.max(0, noise.noise1(t * 1.7, 93) + 0.45)) * h;
      while (acc[MOUTH] >= 1) { acc[MOUTH] -= 1; spawnMouth(t, spans[i], speed); }
    }
    acc[SWELL] += (6 + 0.85 * Math.min(speed, 24)) * (0.75 + pulse * 0.25) * h;
    while (acc[SWELL] >= 1) { acc[SWELL] -= 1; spawnSwell(t, s, speed, effort * strength, beat); }
    while (acc[WISP] >= 1) { acc[WISP] -= 1; spawn(WISP, t, s, speed, effort * strength, beat); }
    while (acc[JET] >= 1) { acc[JET] -= 1; spawn(JET, t, s, speed, effort * strength, beat); }
    while (acc[CORE] >= 1) { acc[CORE] -= 1; spawn(CORE, t, s, speed, effort * strength, beat); }
    while (acc[KNUCKLE] >= 1) { acc[KNUCKLE] -= 1; spawn(KNUCKLE, t, s, speed, effort * strength, beat); }
    while (acc[BURST] >= 1) { acc[BURST] -= 1; spawn(BURST, t, s, speed, effort, beat); }

    // Drain cocks blow when starting, creeping or pulling hard; the two cylinders alternate.
    if (working > 0.02) {
      const sideBeat = chuff % 2 === 0 ? 1 : -1;
      acc[COCK] += 112 * working * (0.65 + beat * 1.4) * h;
      while (acc[COCK] >= 1) {
        acc[COCK] -= 1;
        spawn(COCK, t, s, speed, effort, beat, rand() < 0.72 ? sideBeat : -sideBeat);
      }
    }
    // The safety valves lift now and then, longer when the engine is standing with a full head of steam.
    const cycle = ((t / 21 + 0.13) % 1 + 1) % 1;
    const share = speed < 5 ? 0.55 : 0.36;
    if (cycle < share) {
      const ease = smoothstep(0, 0.04, cycle) * smoothstep(share, share - 0.05, cycle);
      acc[VALVE] += 64 * ease * h;
      while (acc[VALVE] >= 1) { acc[VALVE] -= 1; spawn(VALVE, t, s, speed, effort, beat); }
    }
  }

  const state = { prevS: null, prevSpeed: 18, accel: 0, effort: 0.65, working: 0, wasInTunnel: false };

  function effortFor(speed, accel, s) {
    const z = track.zOfS(s);
    const climb = (track.Y(z + 4) - track.Y(z - 4)) / 8;
    return clamp(0.66 + accel * 0.2 + climb * 26 + (speed - 18) * 0.008, 0.3, 1.3);
  }
  const cocksFor = (speed, accel) => Math.max(speed < 0.2 ? 0.28 : smoothstep(8.5, 3, speed), saturate((accel - 0.6) / 2.4));

  /** Rebuild the recent past as if the engine had been running steadily up to this moment. */
  function reset(frame) {
    for (const p of puffs) p.alive = false;
    cursor = 0;
    acc.fill(0);
    burst = 0;
    const { sFront, speed, time } = frame;
    billowPhase = Math.max(0, time - HISTORY) * 2.5;
    const effort = effortFor(speed, 0, sFront);
    const working = cocksFor(speed, 0);
    refreshSpans(track.zOfS(sFront));
    let wasInside = null;
    let tick = 0;
    for (let back = HISTORY; back > 0; back -= SUBSTEP) {
      const s = sFront - speed * back;
      if (tick++ % 12 === 0) {
        const inside = !!spanAt(track.zOfS(s - CHIMNEY_BACK));
        if (wasInside === true && !inside) burst = 1.3;
        wasInside = inside;
      }
      burst = Math.max(0, burst - SUBSTEP);
      emit(time - back, s, speed, effort, working, SUBSTEP);
    }
    state.wasInTunnel = !!wasInside;
    state.prevS = sFront; state.prevSpeed = speed;
    state.accel = 0; state.effort = effort; state.working = working;
  }

  function advance(frame) {
    const { dt, sFront, speed, time } = frame;
    refreshSpans(track.zOfS(sFront));
    if (state.prevS === null || Math.abs(sFront - state.prevS) > 25) { reset(frame); return; }
    if (dt <= 0) return;
    const accel = (speed - state.prevSpeed) / dt;
    state.accel += (accel - state.accel) * (1 - Math.exp(-dt * 3));
    state.effort += (effortFor(speed, state.accel, sFront) - state.effort) * (1 - Math.exp(-dt * 1.6));
    const target = cocksFor(speed, state.accel);
    state.working += (target - state.working) * (1 - Math.exp(-dt * (target > state.working ? 5 : 1.1)));

    const inside = !!spanAt(track.zOfS(sFront - CHIMNEY_BACK));
    if (state.wasInTunnel && !inside) burst = 1.3;
    state.wasInTunnel = inside;
    burst = Math.max(0, burst - dt);

    const steps = Math.min(24, Math.max(1, Math.ceil(dt / SUBSTEP)));
    const h = dt / steps;
    const s0 = state.prevS, t0 = time - dt;
    for (let i = 1; i <= steps; i++) {
      const f = i / steps;
      emit(t0 + dt * f, s0 + (sFront - s0) * f, speed, state.effort, state.working, h);
    }
    state.prevS = sFront; state.prevSpeed = speed;
  }

  // -------------------------------------------------------------- evaluation
  const alive = [];
  let distant = 0;                  // 0 for near cameras .. 1 for the wide valley views
  // The high chase view: the drone looking down on the train sees the exhaust swell into a body two to
  // three times as tall as the coaches, drifting off to the side away from it. Only the drone (and the
  // tool camera) can bring this on, so every view from rail height keeps the plume it was composed with.
  let aerial = 0;                   // 0 .. 1
  let driftX = 1;                   // which way along x the swollen tail drifts, -1 .. 1
  let viewCut = -1;
  const nose = new Vector3();
  function watchView(frame, farOff) {
    const view = frame.cameraTrue, engine = consist.vehicles[0].position;
    let want = 0;
    if ((frame.shotId === 'drone' || frame.shotId === 'inspect') && !frame.interior) {
      const flat = Math.hypot(view.x - engine.x, view.z - engine.z);
      want = smoothstep(6, 10.5, view.y - track.Y(view.z)) * smoothstep(15, 28, flat) * (1 - farOff);
      // Close to a bore the cutting and the portal must stay readable.
      for (let i = 0; i < spans.length; i++) {
        if (engine.z > spans[i][0] - 90 && engine.z < spans[i][1] + 45) want = 0;
      }
    }
    // Away from the camera: the swelling tail must never roll over the train it came from.
    consist.pointAlong(frame.sFront, 20, 0, 0, nose);
    const away = clamp((nose.x - view.x) / 8, -1, 1);
    if (frame.cut !== viewCut) {
      viewCut = frame.cut;
      aerial = want;
      driftX = away >= 0 ? 1 : -1;
    } else {
      // Within a shot it only ever eases, over seconds, as the drone climbs or swings.
      const k = 1 - Math.exp(-Math.max(frame.dt, 0) / 2.6);
      aerial += (want - aerial) * k;
      driftX += (away - driftX) * k * 0.5;
    }
  }
  const cab = new Vector3(), lamp = new Vector3();
  function evaluate(frame, lamps) {
    const { time } = frame;
    alive.length = 0;
    const tail = consist.vehicles[consist.vehicles.length - 1].position.z - 11;
    consist.localToWorld(0, ...LOCO_ANCHORS.cabGlow, cab);
    consist.localToWorld(0, ...LOCO_ANCHORS.headlamp, lamp);
    const cabX = cab.x, cabY = cab.y, cabZ = cab.z, lampX = lamp.x, lampY = lamp.y, lampZ = lamp.z;
    const roofZ = locoPose(frame.sFront).z - 1.5;
    const trailStretch = smoothstep(2, 9, frame.speed);
    // From far off, the thinned end of the trail still reads as a pale line against the land (we see
    // through far more of it per pixel), so a distant camera is shown more of it.
    const engine = consist.vehicles[0].position;
    const farOff = smoothstep(130, 270, Math.hypot(engine.x - frame.cameraTrue.x, engine.y - frame.cameraTrue.y, engine.z - frame.cameraTrue.z));
    const persist = lerp(1, LINGER, farOff);
    distant = farOff;
    watchView(frame, farOff);
    // Is the camera still looking out through a tunnel mouth? (frame.tunnelFactor measures depth and has
    // all but gone by the portal, which is just when the plume stands against the blinding exit.)
    let bore = 0;
    const view = frame.cameraTrue;
    const around = spans.length ? spanAt(view.z) : null;
    if (around && Math.abs(view.x - track.X(view.z)) < TUNNEL_HALF_W + 1 && view.y - track.Y(view.z) < TUNNEL_SPRING + TUNNEL_HALF_W) {
      bore = smoothstep(0, 5, Math.min(view.z - around[0], around[1] - view.z));
    }

    for (let i = 0; i < CAPACITY; i++) {
      const p = puffs[i];
      if (!p.alive) continue;
      const age = time - p.birth;
      if (age >= p.life * LINGER) { p.alive = false; continue; }
      if (p.kind === SWELL && aerial < 0.02) continue;
      const long = p.kind === CORE || p.kind === KNUCKLE || p.kind === WISP || p.kind === SWELL;
      const span0 = long ? p.life * Math.min(LINGER, persist + 0.48 * aerial) : p.life;
      if (age < 0 || age >= span0) continue;
      const u = age / span0;
      const eh = Math.exp(-age / p.th), ev = Math.exp(-age / p.tv);
      const kh = p.th * (1 - eh), kv = p.tv * (1 - ev);
      let x = p.x + p.wx * age + (p.vx - p.wx) * kh;
      let y = p.y + p.buoy * RISE_TIME * (1 - Math.exp(-age / RISE_TIME)) + 0.05 * age + (p.vy - p.buoy) * kv;
      let z = p.z + p.wz * age + (p.vz - p.wz) * kh;
      const body = p.kind === CORE || p.kind === KNUCKLE || p.kind === BURST || p.kind === SWELL;
      let r = p.r0 + p.rg * (1 - Math.exp(-age / p.tg)) + p.rl * age;
      // Steam that is evaporating shrinks as well as fades, so the trail narrows into separate rags
      // rather than growing into broad faint sheets.
      // The blast at the lip shrinks sooner: a fading card that kept its size would hang beside the
      // plume as a see-through disc.
      const waste = body || p.kind === WISP ? 1 - 0.36 * smoothstep(0.55, 1.0, u)
        : p.kind === JET ? 1 - 0.46 * smoothstep(0.42, 0.95, u) : 1;
      // How far this puff has swollen toward the big chase-view plume.
      const swollen = aerial > 0 && (body || p.kind === WISP) ? aerial * smoothstep(0.25, 2.1, age) : 0;

      // Billows wander from the centre line as they age, and keep slowly rolling.
      const spread = smoothstep(0.08, 1.5, age);
      const roll = age * p.rate;
      const churn = 0.16 * spread;
      if (p.kind === SWELL) {
        const tube = 0.35 + 4.7 * (1 - Math.exp(-age / 1.9));
        x += tube * p.ox * spread + r * churn * Math.sin(roll * 1.9 + p.phase);
        y += tube * p.oy * spread * 0.82 + r * churn * 0.8 * Math.sin(roll * 2.4 + p.phase * 1.7);
        z += tube * p.oz * spread + r * churn * Math.sin(roll * 1.6 + p.phase * 2.3);
      } else {
        const wide = 1 + 0.45 * swollen;
        x += r * (p.ox * spread * 0.76 * wide + churn * Math.sin(roll * 1.9 + p.phase));
        y += r * (p.oy * spread * 0.6 * wide + churn * 0.8 * Math.sin(roll * 2.4 + p.phase * 1.7));
        z += r * (p.oz * spread * 0.76 + churn * Math.sin(roll * 1.6 + p.phase * 2.3));
      }
      r *= waste;
      // The wide views also see a fuller, taller trail, or at 300 m it shrinks to a chalk line. The
      // change comes with the cut to that camera, so it is never seen happening.
      if (distant > 0) {
        r *= 1 + 0.42 * distant * smoothstep(0.1, 1.4, age);
        y += 1.7 * distant * (1 - Math.exp(-age / 1.3));
      }
      if (aerial > 0 && (body || p.kind === WISP || p.kind === JET)) {
        // Higher, fatter, and carried off to the side as it ages.
        r *= 1 + (p.kind === SWELL ? 0 : 0.45) * swollen;
        y += aerial * 2.4 * (1 - Math.exp(-age / 1.5));
        const late = Math.max(0, age - 0.5);
        x += aerial * driftX * (3.1 * late * late) / (late + 1.5);
        // The breeze is never even: the big body wanders sideways and up and down in long slow bends,
        // coherent with birth time so that neighbours bend together and it stays one trail.
        const bend = aerial * smoothstep(0.8, 3.2, age);
        if (bend > 0) {
          x += bend * 2.6 * noise.noise1(p.birth * 0.62, 81);
          y += bend * 1.35 * noise.noise1(p.birth * 0.74, 82);
        }
      }

      // Mass spreads thinner as it swells, then tears away into nothing. "ero" eats into each puff's
      // edges; "brk" lets the large-scale noise in the shader rip whole holes through the trail.
      let a, ero, brk = 0;
      if (p.kind === SWELL) {
        // Grows out of the young exhaust (never seen arriving), swells, then tears and thins away.
        a = p.alpha * aerial * smoothstep(0.22, 0.85, age) * (1 - smoothstep(0.7, 1.0, u));
        ero = 0.06 + 0.22 * smoothstep(0.9, 2.6, age) + 0.62 * smoothstep(0.5, 0.97, u);
        brk = 0.7 * smoothstep(0.45, 0.88, u);
      } else if (body) {
        const held = Math.max(distant, 0.8 * aerial);   // the big view keeps its tail full for longer
        a = p.alpha * smoothstep(0.0, 0.035, age) * (1 - smoothstep(0.52, 1.0, u)) * lerp(1, lerp(0.6, 0.86, aerial), smoothstep(1.0, 3.0, age))
          * (1 - 0.4 * smoothstep(2.0, 3.4, age) * (1 - held));
        ero = 0.05 + 0.3 * smoothstep(0.35, 1.9, age) + 0.62 * smoothstep(0.44, 0.98, u);
        brk = smoothstep(0.65, 2.3, age) * (1 - 0.45 * aerial * (1 - smoothstep(0.5, 0.85, u)));
      } else if (p.kind === MOUTH) {
        a = p.alpha * smoothstep(0.0, 0.55, age) * (1 - smoothstep(0.55, 1.0, u));
        ero = 0.14 + 0.24 * smoothstep(0.8, 2.6, age) + 0.5 * smoothstep(0.55, 0.98, u);
        brk = 0.3 + 0.45 * smoothstep(0.8, 2.6, age);
      } else if (p.kind === WISP) {
        a = p.alpha * smoothstep(0.5, 1.3, age) * (1 - smoothstep(0.52, 1.0, u));
        ero = 0.26 + 0.34 * smoothstep(1.2, 3.2, age) + 0.36 * smoothstep(0.5, 1.0, u);
        brk = 0.42 + 0.5 * smoothstep(1.0, 3.0, age);
      } else if (p.kind === JET) {
        // The lip must never show a gap, so the blast is solid from its first instant.
        a = p.alpha * smoothstep(-0.012, 0.012, age) * (1 - smoothstep(0.5, 1.0, u));
        ero = 0.02 + 0.5 * smoothstep(0.5, 1.0, u);
      } else {
        a = p.alpha * smoothstep(0.0, p.kind === VALVE ? 0.02 : 0.035, age) * (1 - smoothstep(p.kind === VALVE ? 0.15 : 0.45, 1.0, u));
        ero = p.kind === VALVE ? 0.04 + 0.86 * smoothstep(0.2, 0.95, u) : 0.2 + 0.7 * smoothstep(0.15, 0.95, u);
        // The drain-cock jets break into shreds as they spread, so none is left behind as a soft disc.
        if (p.kind === COCK) { brk = 0.85 * smoothstep(0.2, 0.75, u); a *= 1 - 0.3 * smoothstep(0.35, 0.8, u); }
      }
      // The far end of the big plume thins out into a ragged veil, never left as a rounded cap. (Torn
      // much harder than this, the end turns into a sprinkle of bright flecks.)
      if (swollen > 0 && p.kind !== WISP) {
        const old = aerial * smoothstep(3.3, 5.4, age);
        ero += 0.12 * old;
        brk += (1 - brk) * 0.3 * old;
        a *= 1 - 0.42 * old;
      }
      const tear = smoothstep(0.4, 1.0, u);
      if (tear > 0) {
        x += r * tear * 0.8 * Math.sin(p.phase * 3.1);
        y += r * tear * 0.45 * Math.sin(p.phase * 5.3);
        z += r * tear * 0.8 * Math.sin(p.phase * 7.7);
      }

      // ---- tunnels: stay under the arch, go dark, splash against a portal face
      // The arch takes hold gradually across the first metres inside a portal, so that nothing jumps as
      // it drifts through the mouth in either direction.
      let day = 1, open = clamp(0.86 + (p.oy * 0.44 + (p.kind === KNUCKLE ? 0.04 : 0)) * spread, 0.48, 1.16);
      let inside = 0;
      const near = spans.length ? spanAt(z, 4) : null;
      if (near) {
        const enter = near[0], leave = near[1];
        // Steam made outside, above the arch, must stay in front of the stone of that portal.
        if (!p.insideAtBirth) {
          const high = y - track.Y(z) - (TUNNEL_SPRING + 2.5);
          if (high > 0) {
            const lift = smoothstep(0, 1.6, high);
            if (p.z <= enter && z > enter - r * 0.8 && z < enter + 14) {
              const over = z - (enter - r * 0.8);
              z -= over * lift;
              y += age * 1.2 * lift * smoothstep(0, 2.5, over);
            } else if (p.z >= leave && z < leave + r * 0.6 && z > leave - 14) {
              const over = leave + r * 0.6 - z;
              z += over * lift;
              y += age * 0.8 * lift * smoothstep(0, 2.5, over);
            }
          }
        }
        const deep = Math.min(z - enter, leave - z);
        inside = smoothstep(-0.5, 2.8, deep);
        // Steam that came from the bore (or low enough to go into it) is held under the arch. The ceiling
        // lifts with distance out from the mouth, so it rolls out and curls up the face of the portal
        // without ever passing through the stone, and with no jump where it crosses the portal plane.
        const held = p.insideAtBirth || y - track.Y(z) < TUNNEL_SPRING + 2.5;
        if (held && deep > -5) {
          const rIn = Math.min(r, p.insideAtBirth ? 2.3 : 1.8);
          r += (rIn - r) * inside;
          const cx = track.X(z), cy = track.Y(z);
          let d = x - cx, hgt = y - cy;
          const maxD = Math.max(0.4, TUNNEL_HALF_W - rIn * 0.75 - 0.25);
          d += (maxD * Math.tanh(d / maxD) - d) * inside;
          const across = Math.min(Math.abs(d), maxD);
          const arch = TUNNEL_SPRING + Math.sqrt(Math.max(0, TUNNEL_HALF_W * TUNNEL_HALF_W - across * across));
          const rise = Math.max(0, -deep);
          const ceil = arch - r * 0.62 - 0.15 + rise * 1.7 + rise * rise * 0.35;
          const knee = ceil - 0.9;
          if (hgt > knee) {
            // What cannot rise any further is turned aside: it rolls outward and down round the arch.
            const spill = Math.min(hgt - knee, 3) * 0.45 * (p.ox >= 0 ? 1 : -1) * inside;
            d = clamp(d + spill, -maxD - rise, maxD + rise);
            hgt = knee + 0.9 * (1 - Math.exp(-(hgt - knee) / 0.9));
          }
          x = cx + d; y = cy + Math.max(hgt, 0.6 * inside + Math.min(hgt, 0.6) * (1 - inside));
        }
        if (inside > 0) {
          // Daylight dies quickly beyond the mouth, so steam breaking out of the dark brightens as it goes.
          day = 1 - inside * (1 - (0.1 + 0.9 * Math.exp(-Math.max(0, deep) / 2.6)));
          a *= 1 - 0.2 * inside;
          // Rolling along the roof, the older steam is torn into rags; smooth lobes would hang there
          // like wet cloth.
          brk = lerp(brk, Math.max(brk * 0.7, 0.6 * smoothstep(0.45, 1.4, age)), inside);
        }
      }

      // Keep the trailing plume above the carriage roofs rather than inside the saloons.
      if (inside < 1 && p.kind !== COCK && z < roofZ && z > tail && age > 0.35) {
        const lateral = Math.abs(x - track.X(z));
        // eased in with age and toward the open air: applied all at once it made young puffs hop
        const keep = smoothstep(2.4 + r, 1.4 + r * 0.4, lateral) * smoothstep(0.35, 0.8, age) * (1 - inside);
        if (keep > 0) {
          const floor = track.Y(z) + 4.1 + r * 0.5;
          if (y < floor) y += (floor - y) * keep;
        }
      }

      // The bore's breath lies in the shadow of its own arch low down and catches the sun as it rolls up.
      let lowShade = 1;
      if (p.kind === MOUTH) {
        const up = smoothstep(4.6, 9.2, y - track.Y(z));
        lowShade = 0.2 + 0.8 * up;
        day = Math.min(day, 0.3 + 0.7 * up);
      }

      // Steam hanging in the dark is a soft see-through haze: torn rags there read as scraps of paper.
      if (day < 1) {
        const dim = 1 - day;
        brk *= 1 - 0.8 * dim;
        ero *= 1 - 0.35 * dim;
        if (p.kind !== JET) a *= 1 - 0.22 * dim;
      }

      // Warm light: the open firebox under the young exhaust and the cab, and the headlamp on low steam.
      let glow = 0;
      if (lamps > 0.01) {
        const dc = Math.hypot(x - cabX, y - cabY - 1.2, z - cabZ);
        const dl = Math.hypot(x - lampX, y - lampY, z - lampZ);
        glow = lamps * (Math.exp(-age * 11) * 0.46 + smoothstep(4.6, 0.8, dc) * 0.3 + smoothstep(4.5, 0.6, dl) * 0.18);
        if (p.kind === VALVE) glow *= 0.22;
        else if (p.kind === COCK) glow *= 0.55;
        glow *= 1 + 0.5 * inside;
      }

      p.px = x; p.py = y; p.pz = z; p.r = r; p.a = a; p.ero = saturate(ero); p.brk = saturate(brk); p.age = age;
      p.day = day; p.open = open; p.glow = glow; p.lowShade = lowShade;
      // Fresh exhaust is a darker, smokier grey for the first moments out of the chimney.
      p.sootNow = body || p.kind === JET ? p.soot + 0.2 * Math.exp(-age * 2.2) : p.soot;
      // Seen from inside the bore against the blinding mouth, the dense blast at the lip stands dark.
      if (bore > 0 && (body || p.kind === JET)) p.sootNow += 0.5 * bore * Math.exp(-age * 2.0);

      // Direction of the visible streak: how the line of puffs runs at this age.
      const vx = p.wx + (p.vx - p.wx) * eh, vz = p.wz + (p.vz - p.wz) * eh;
      const vy = p.buoy * Math.exp(-age / RISE_TIME) + 0.05 + (p.vy - p.buoy) * ev;
      p.sx = p.streakX - vx; p.sy = p.streakY - vy; p.sz = p.streakZ - vz;
      if (p.kind === MOUTH) p.stretch = 0.22;
      else if (p.kind === COCK) p.stretch = 1.25 * Math.exp(-age / 0.5);
      else if (p.kind === WISP) p.stretch = 0.5 * trailStretch;
      else p.stretch = (p.kind === JET ? 0.8 : 0.45) * Math.exp(-age / 0.42) + 0.16 * smoothstep(1.5, 3.4, age) * trailStretch;
      // Far off, the old end is drawn out along the line so that it stays a trail, not a row of dots.
      if (distant > 0) p.stretch += 0.75 * distant * smoothstep(1.2, 3.0, age) * trailStretch;
      // The torn end of the big plume is drawn out the same way, into veils rather than loose balls.
      if (aerial > 0) p.stretch += 0.65 * aerial * smoothstep(2.6, 4.6, age) * trailStretch;
      alive.push(p);
    }
  }

  // -------------------------------------------------------------- the centre line of the plume
  // A smooth spine through the puffs, by age, with the radius of the tube around it. Each puff learns
  // where it sits across that tube, so the shader can light the whole plume as one rounded body (lit
  // flank, shaded flank, heavy grey belly) instead of as a heap of separately lit balls.
  const BINS = 40, AGE_SPAN = 5.5;
  const spW = new Float64Array(BINS), spX = new Float64Array(BINS), spY = new Float64Array(BINS), spZ = new Float64Array(BINS);
  const spS = new Float64Array(BINS), spR = new Float64Array(BINS), spQ = new Float64Array(BINS), scratch = new Float64Array(BINS);
  const binOf = (age) => Math.sqrt(clamp(age / AGE_SPAN, 0, 1)) * (BINS - 1.001);
  const inSpine = (p) => p.kind === CORE || p.kind === KNUCKLE || p.kind === BURST || p.kind === JET || p.kind === SWELL;
  function blur(a) {
    for (let pass = 0; pass < 3; pass++) {
      scratch.set(a);
      for (let i = 0; i < BINS; i++) a[i] = scratch[i] * 0.5 + (scratch[Math.max(0, i - 1)] + scratch[Math.min(BINS - 1, i + 1)]) * 0.25;
    }
  }
  function spine() {
    spW.fill(0); spX.fill(0); spY.fill(0); spZ.fill(0); spS.fill(0); spQ.fill(0);
    const ref = alive[0];
    if (!ref) return;
    const ox = ref.px, oy = ref.py, oz = ref.pz;
    for (let k = 0; k < alive.length; k++) {
      const p = alive[k];
      if (!inSpine(p)) continue;
      const f = binOf(p.age), i = f | 0, t = f - i;
      const w = p.a * (0.12 + p.r * p.r);
      const x = p.px - ox, y = p.py - oy, z = p.pz - oz;
      spW[i] += w * (1 - t); spX[i] += x * w * (1 - t); spY[i] += y * w * (1 - t); spZ[i] += z * w * (1 - t);
      spW[i + 1] += w * t; spX[i + 1] += x * w * t; spY[i + 1] += y * w * t; spZ[i + 1] += z * w * t;
    }
    blur(spW); blur(spX); blur(spY); blur(spZ);
    let first = -1;
    for (let i = 0; i < BINS; i++) {
      if (spW[i] > 1e-6) {
        spX[i] /= spW[i]; spY[i] /= spW[i]; spZ[i] /= spW[i];
        if (first < 0) {
          first = i;
          for (let j = 0; j < i; j++) { spX[j] = spX[i]; spY[j] = spY[i]; spZ[j] = spZ[i]; }
        }
      } else if (i > 0) { spX[i] = spX[i - 1]; spY[i] = spY[i - 1]; spZ[i] = spZ[i - 1]; }
    }
    for (let k = 0; k < alive.length; k++) {
      const p = alive[k];
      if (!inSpine(p)) continue;
      const f = binOf(p.age), i = f | 0, t = f - i;
      const dx = p.px - ox - (spX[i] + (spX[i + 1] - spX[i]) * t);
      const dy = p.py - oy - (spY[i] + (spY[i + 1] - spY[i]) * t);
      const dz = p.pz - oz - (spZ[i] + (spZ[i + 1] - spZ[i]) * t);
      const w = p.a * (0.12 + p.r * p.r);
      const q = w * (dx * dx + dy * dy + dz * dz + 0.25 * p.r * p.r);
      spQ[i] += q * (1 - t); spQ[i + 1] += q * t;
      spS[i] += w * (1 - t); spS[i + 1] += w * t;
    }
    blur(spQ); blur(spS);
    for (let i = 0; i < BINS; i++) spR[i] = spS[i] > 1e-6 ? Math.sqrt(spQ[i] / spS[i]) * 1.3 + 0.25 : 1;
    for (let k = 0; k < alive.length; k++) {
      const p = alive[k];
      if (p.kind === COCK || p.kind === VALVE || p.kind === MOUTH) { p.mx = 0; p.my = 0.12; p.mz = 0; continue; }
      const f = binOf(p.age), i = f | 0, t = f - i;
      const R = spR[i] + (spR[i + 1] - spR[i]) * t;
      let mx = (p.px - ox - (spX[i] + (spX[i + 1] - spX[i]) * t)) / R;
      let my = (p.py - oy - (spY[i] + (spY[i + 1] - spY[i]) * t)) / R;
      let mz = (p.pz - oz - (spZ[i] + (spZ[i + 1] - spZ[i]) * t)) / R;
      // A lump that has climbed well clear of the rest would read as a ball on its own: bring it down
      // and let it thin. Only the older trail needs this; the young jet is narrow anyway.
      const over = my - 0.46 - 0.26 * aerial - (0.22 * p.r) / R;  // the big view wants its towering heads
      if (over > 0 && p.age > 0.65) {
        const w = smoothstep(0.65, 1.3, p.age);
        const pull = over * 0.78 * w;
        p.py -= pull * R;
        my -= pull;
        p.a *= 1 - 0.34 * saturate(over * 1.7) * w;
        p.r *= 1 - 0.1 * saturate(over * 1.7) * w;
      }
      // The same underneath: a lobe sagging below the rest is tucked back and torn to rags, or it would
      // hang over the country as a pale pane.
      const under = -my - 0.22 - 0.3 * aerial - (0.08 * p.r) / R;
      if (under > 0 && p.age > 0.75) {
        const w = smoothstep(0.75, 1.35, p.age);
        const pull = under * 0.7 * w;
        p.py += pull * R;
        my += pull;
        const ragged = saturate(under * 2.4) * w;
        p.a *= 1 - 0.68 * ragged;
        p.r *= 1 - 0.24 * ragged;
        p.ero = saturate(p.ero + 0.24 * ragged);
        p.brk = saturate(p.brk + 0.6 * ragged);
      }
      const len = Math.hypot(mx, my, mz);
      if (len > 1.25) { mx *= 1.25 / len; my *= 1.25 / len; mz *= 1.25 / len; }
      p.mx = mx; p.my = my; p.mz = mz;
    }
  }

  // -------------------------------------------------------------- plume-scale self shadow
  const GRID = 72;
  const grid = new Float32Array(GRID * GRID);
  const heights = new Float32Array(GRID * GRID);     // opacity-weighted height of what covers each ray
  const sorted = [];
  const byKey = (a, b) => b.key - a.key;
  // The finished sun-facing map doubles as the plume's shadow on the ground (see ground-shadow.js).
  const sunMap = {
    size: GRID, data: grid.slice(), height: heights.slice(), ref: [0, 0, 0], e1: [1, 0, 0], e2: [0, 1, 0],
    umin: 0, vmin: 0, cell: 1, valid: false,
  };
  /** A one-slice-at-a-time opacity shadow map along L: walking away from the light, each puff reads the
   *  cover gathered so far and then adds its own. */
  function opacityPass(L, field, keep) {
    let e1x = L.z, e1z = -L.x;
    let m = Math.hypot(e1x, e1z);
    if (m < 1e-3) { e1x = 1; e1z = 0; m = 1; }
    e1x /= m; e1z /= m;
    const e2x = L.y * e1z, e2y = L.z * e1x - L.x * e1z, e2z = -L.y * e1x;
    const ref = alive[0];
    const rx = ref.px, ry = ref.py, rz = ref.pz;
    let umin = 1e9, umax = -1e9, vmin = 1e9, vmax = -1e9;
    sorted.length = 0;
    for (const p of alive) {
      const dx = p.px - rx, dy = p.py - ry, dz = p.pz - rz;
      p.su = dx * e1x + dz * e1z;
      p.sv = dx * e2x + dy * e2y + dz * e2z;
      p.key = dx * L.x + dy * L.y + dz * L.z;
      if (p.su < umin) umin = p.su;
      if (p.su > umax) umax = p.su;
      if (p.sv < vmin) vmin = p.sv;
      if (p.sv > vmax) vmax = p.sv;
      sorted.push(p);
    }
    sorted.sort(byKey);
    // A margin of a few metres round the puffs keeps their whole footprint on the map.
    umin -= 4; umax += 4; vmin -= 4; vmax += 4;
    const cell = Math.max(0.6, Math.max(umax - umin, vmax - vmin) / (GRID - 3));
    grid.fill(0);
    if (keep) heights.fill(0);
    for (const p of sorted) {
      const gu = (p.su - umin) / cell + 1, gv = (p.sv - vmin) / cell + 1;
      const iu = Math.min(GRID - 2, Math.max(0, Math.floor(gu))), iv = Math.min(GRID - 2, Math.max(0, Math.floor(gv)));
      const fu = clamp(gu - iu, 0, 1), fv = clamp(gv - iv, 0, 1);
      const k = iv * GRID + iu;
      p[field] = (grid[k] * (1 - fu) + grid[k + 1] * fu) * (1 - fv) + (grid[k + GRID] * (1 - fu) + grid[k + GRID + 1] * fu) * fv;
      const R = Math.max(1.1, (p.r * 0.9) / cell);
      // A big white body in open sun is lit deep by its own scattering, so it shades itself less.
      const weight = p.a * (p.kind === CORE || p.kind === BURST ? 0.17 : p.kind === KNUCKLE ? 0.1 : 0.05)
        * smoothstep(0.25, 1.4, p.r) * (1 - 0.26 * aerial);
      const u0 = Math.max(0, Math.ceil(gu - R)), u1 = Math.min(GRID - 1, Math.floor(gu + R));
      const v0 = Math.max(0, Math.ceil(gv - R)), v1 = Math.min(GRID - 1, Math.floor(gv + R));
      const inv = 1 / (R * R);
      for (let v = v0; v <= v1; v++) {
        for (let uu = u0; uu <= u1; uu++) {
          const q = ((uu - gu) * (uu - gu) + (v - gv) * (v - gv)) * inv;
          if (q < 1) {
            grid[v * GRID + uu] += weight * (1 - q);
            if (keep) heights[v * GRID + uu] += weight * (1 - q) * (p.py - ry);
          }
        }
      }
    }
    if (keep) {
      keep.data.set(grid);
      keep.height.set(heights);
      keep.ref[0] = rx; keep.ref[1] = ry; keep.ref[2] = rz;
      keep.e1[0] = e1x; keep.e1[1] = 0; keep.e1[2] = e1z;
      keep.e2[0] = e2x; keep.e2[1] = e2y; keep.e2[2] = e2z;
      keep.umin = umin; keep.vmin = vmin; keep.cell = cell;
    }
  }
  const UP = { x: 0, y: 1, z: 0 };
  function shade(L) {
    sunMap.valid = alive.length > 0;
    if (!alive.length) return;
    spine();
    opacityPass(L, 'tau', sunMap);   // toward the sun: lit face against shaded face
    opacityPass(UP, 'tauUp');        // toward the zenith: bright crown, heavy grey belly
  }

  // -------------------------------------------------------------- hill and cutting shadow
  // The land's own shadow on the steam, probed at a few points down the trail (cheap, and smoothed).
  const PROBES = 6, PROBE_SPACING = 22;
  const REACH = [9, 18, 34, 64, 120, 230, 420, 760];
  const lit = new Float32Array(PROBES).fill(1);
  let litZ = 0;
  function probeSun(L, ease) {
    const front = consist.vehicles[0].position.z + 5;
    litZ = front;
    const flat = Math.hypot(L.x, L.z) || 1;
    const sx = L.x / flat, sz = L.z / flat, rise = Math.max(L.y, 0.02) / flat;
    for (let i = 0; i < PROBES; i++) {
      const z = front - i * PROBE_SPACING;
      const x = track.X(z), y = track.Y(z) + (i === 0 ? 6 : 9);
      let open = 1;
      for (let k = 0; k < REACH.length && open > 0.01; k++) {
        const d = REACH[k];
        const margin = y + rise * d - terrain.height(x + sx * d, z + sz * d, false);
        open = Math.min(open, smoothstep(-2.5, 2.5 + d * 0.02, margin));
      }
      lit[i] += (open - lit[i]) * ease;
    }
  }
  function sunOn(p) {
    const f = clamp((litZ - p.pz) / PROBE_SPACING, 0, PROBES - 1.001);
    const i = Math.floor(f);
    const v = lit[i] + (lit[i + 1] - lit[i]) * (f - i);
    // Higher steam pokes back out of the shadow first.
    return saturate(v + Math.max(0, p.py - track.Y(p.pz) - 10) * 0.12);
  }

  // -------------------------------------------------------------- draw list
  const drawList = [];
  let drawCount = 0;                // numbers the draws, to know which puffs were lit on the last one
  function write(frame, camera, buffers) {
    drawCount++;
    // The self-shadow map jumps a step whenever two puffs change places toward the sun. Each puff's
    // light is eased over a few frames, so that never shows as flicker. A held frame keeps it as it is.
    const ease = 1 - Math.exp(-Math.max(frame.dt, 0) * 14);
    const cam = frame.cameraTrue;
    const e = camera.matrixWorld.elements;
    const rx = e[0], ry = e[1], rz = e[2], ux = e[4], uy = e[5], uz = e[6];
    const fx = -e[8], fy = -e[9], fz = -e[10];
    const insideCam = frame.tunnelFactor;
    drawList.length = 0;
    for (const p of alive) {
      const dx = p.px - cam.x, dy = p.py - cam.y, dz = p.pz - cam.z;
      const depth = dx * fx + dy * fy + dz * fz;
      if (depth < -p.r) continue;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      // Never let a puff fill the lens: fade as the camera closes in, and by apparent size.
      let fade = smoothstep(p.r * 0.7 + 0.9, p.r * 2.1 + 4.2, dist);
      fade *= 1 - 0.7 * smoothstep(0.42, 0.95, p.r / Math.max(dist, 0.1));
      // Riding through the bore, only the broad old steam is thinned: the fresh blast at the chimney
      // stays solid, or the plume would seem to start in mid air.
      if (insideCam > 0.02) fade *= lerp(1, 0.14 + 0.56 * smoothstep(6.5, 22, dist), insideCam * smoothstep(0.55, 1.7, p.r));
      let a = p.a * fade;
      a = Math.min(0.97, a * (1 + (p.kind === WISP ? 1.1 : 0.6) * distant));
      if (frame.interior) a *= smoothstep(6, 16, dist);
      // Faint leftovers are dropped outright, sooner the older they are: a broad card at a tenth of
      // full strength reads as a ghost sheet, not as steam.
      const floor = (0.03 + 0.12 * p.brk) * (1 - 0.75 * distant) * (1 - 0.55 * aerial);
      if (a < floor && !(p.kind === JET && a > 0.006)) continue;
      p.drawAlpha = a * (p.kind === JET ? 1 : smoothstep(floor, floor * 2.6, a));
      // How much steam is really there, whatever has been thinned for the lens: this is what the field
      // counts, or a plume faded in front of the camera would be taken for all thin edge and glow.
      p.mass = Math.max(p.drawAlpha, p.a * 0.8);
      // Steam thinned for the lens breaks into wisps, instead of turning into see-through discs.
      p.drawEro = saturate((p.ero + (1 - fade) * 0.45) * (1 - 0.35 * distant));
      p.depth = depth;
      drawList.push(p);
    }
    drawList.sort((a, b) => b.depth - a.depth);

    const pos = buffers.pos.array, sprite = buffers.sprite.array, light = buffers.light.array, shape = buffers.shape.array;
    const macro = buffers.macro.array;
    const originZ = frame.originZ;
    for (let i = 0; i < drawList.length; i++) {
      const p = drawList[i];
      const o = i * 4;
      pos[o] = p.px; pos[o + 1] = p.py; pos[o + 2] = p.pz - originZ; pos[o + 3] = p.r;
      sprite[o] = p.rot + p.spin * p.age;
      sprite[o + 1] = p.variant;
      sprite[o + 2] = p.drawAlpha;
      sprite[o + 3] = p.drawEro;
      // The floor stands for light scattered many times inside the steam.
      const open = sunOn(p);               // the land between this puff and the sun
      const bellyNow = Math.exp(-p.tauUp * 0.75);
      const sunNow = (0.13 + 0.87 * Math.exp(-p.tau * 0.8)) * (0.76 + 0.24 * bellyNow) * (0.24 + 0.76 * open) * p.lowShade;
      const k = p.lastDraw === drawCount - 1 ? ease : 1;      // new, or back in view: no history to ease from
      p.lastDraw = drawCount;
      p.sunEase += (sunNow - p.sunEase) * k;
      p.bellyEase += (bellyNow - p.bellyEase) * k;
      const sun = p.sunEase, belly = p.bellyEase;
      p.sun = sun;
      p.belly = belly;
      light[o] = sun;
      light[o + 1] = p.open * (0.52 + 0.56 * belly) * (1 + 0.5 * distant + 0.2 * aerial);
      light[o + 2] = p.day;
      light[o + 3] = p.glow;
      const sx = p.sx * rx + p.sy * ry + p.sz * rz, sy = p.sx * ux + p.sy * uy + p.sz * uz;
      const sl = Math.hypot(sx, sy);
      const full = Math.hypot(p.sx, p.sy, p.sz) || 1;
      shape[o] = sl > 1e-4 ? sx / sl : 1;
      shape[o + 1] = sl > 1e-4 ? sy / sl : 0;
      shape[o + 2] = p.stretch * (sl / full);
      // Two values in one float: whole part = the land's shadow in 31 steps, fraction = soot.
      shape[o + 3] = Math.round(open * 31) + saturate(p.sootNow) * 0.96;
      macro[o] = p.mx;
      macro[o + 1] = p.my;
      macro[o + 2] = p.mz;
      macro[o + 3] = p.brk * (1 - 0.7 * distant);
    }
    return drawList.length;
  }

  return {
    reset,
    advance,
    evaluate,
    shade,
    probeSun,
    write,
    sunMap,
    drawList,
    get aliveCount() { return alive.length; },
    get aerial() { return aerial; },
  };
}
