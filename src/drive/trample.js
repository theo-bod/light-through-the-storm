// Grass that gives way to the jeep. Added to Golden Line's drive
// mode; Golden Line itself is MIT, github.com/StarKnightt/golden-line. The grass system (vegetation/grass.js) calls it
// through seven small patches; the drive module (drive.js) tells it where the jeep is.
//   The body: every blade inside or near the jeep's footprint is pushed out of its way and pressed down, worked out
//   per vertex from the jeep's pose (a rectangle: the bounds of jeep.glb), so nothing pokes up through the body.
//   The tracks: each frame a small compute pass stamps the cells under the four tyres, and more softly the swath under
//   the body (0.25 m cells, locked to the world and kept in a spatial hash, so a track stays where it was laid however
//   far the jeep goes and whatever the floating origin does). Each clump reads the cells under it once a frame, in the
//   grass's own culling pass: pressed flat, lying the way the jeep went, standing back up over about half a minute.
// With no jeep on the ground (the ride with ?drive=0) nothing is stamped and nothing leans: the grass is as it was.
import * as THREE from 'three/webgpu';
import {
  Fn, If, uniform, uniformArray, attributeArray, instanceIndex, uint, int, float, vec2, vec4,
  floor, fract, length, dot, min, max, abs, sin, cos, smoothstep, clamp, sign, select,
} from 'three/tsl';

export const CELL = 0.25;          // metres a cell; the floating origin's 1024 m step is 4096 cells, so nothing shifts
const SLOTS = 1 << 18;             // hash slots (4 MB); half a minute of track at 70 km/h fills some 20 000
const K = 24;                      // cells a side stamped round the jeep each frame (6 m: the body and a frame's travel)
const TYRE = 0.2;                  // half the pressed band: the tyre (0.17 m) and the stalks it drags down beside it
const SWATH = 0.8;                 // what the belly and the bumper leave between and beside the tracks (tracks are 1)
export const SHADE = 0.36;         // how much darker a stalk lying flat is than one standing (by the square of how flat)
const HOLD = 2.5;                  // seconds a track lies pressed flat...
const RISE = 28;                   // ...before it has stood back up, at this age
const FLAT = 1.45;                 // radians a stalk in a track lies over (83 degrees)
const BODY = 1.5;                  // under the body: as flat as it goes
const REACH = 0.6;                 // metres past the body that the bumper and the sides still push

/** Where the jeep is, written by drive.js each frame it is driven (true world, metres); read by the grass. */
export const trample = {
  on: false,                        // the jeep is in the world (driven, or parked where it was left)
  x: 0, y: 0, z: 0, yaw: 0, v: 0, air: false,
  half: [0.81, 1.72],               // half its width and length (jeep.json bounds)
  centreZ: -0.15,                   // the middle of the body, ahead of the middle of the axles
  wheels: [0, 1, 2, 3].map(() => new THREE.Vector3()),   // where each tyre touches the ground
  press: [false, false, false, false],                  // each tyre is on open ground (not a deck, a bore, the ballast)
};

export function createTrample(total) {
  // One buffer, so the grass's culling pass gains only one storage binding: [0, SLOTS) the track cells
  // (time stamped, direction x, z, check), then one lean per grass clump (x, z, radians folded in).
  const store = attributeArray(SLOTS + total, 'vec4');
  const now = uniform(0);
  const originCell = uniform(0, 'int');
  const segs = uniformArray([0, 1, 2, 3].map(() => new THREE.Vector4()), 'vec4');      // each tyre this frame: from x, z to x, z (render space)
  const segInfo = uniformArray([0, 1, 2, 3].map(() => new THREE.Vector4()), 'vec4');   // its direction x, z; pressing 0 / 1
  const jeepA = uniform(new THREE.Vector4());                // x, y, z (render space), on
  const jeepB = uniform(new THREE.Vector4(0, 1, 0, 0));      // forward x, z; speed (m/s, signed); body centre along
  const half = uniform(new THREE.Vector2(0.81, 1.72));
  const centre = uniform(new THREE.Vector2());               // the stamp window's middle (render space)
  const body = uniform(new THREE.Vector4(0, 1, 0, 0));       // the way the jeep goes x, z; stamping at all; the body presses

  // A cell's slot, and a check from the other bits of the same hash (odd, so an empty slot never matches).
  const slotOf = (ix, iz) => {
    const h = uint(ix).mul(uint(73856093)).bitXor(uint(iz).mul(uint(19349663))).toVar();
    return { slot: h.bitAnd(uint(SLOTS - 1)), check: float(h.shiftRight(uint(18)).bitOr(uint(1))) };
  };

  // How pressed a cell still is `age` seconds after it was stamped: flat a moment, a little spring back, then up slowly.
  const pressAt = (age) => smoothstep(HOLD, RISE, age).oneMinus().mul(smoothstep(0, 0.35, age).mul(-0.14).add(1));

  // ---- stamp: a window of cells round the jeep. Under a tyre's path this frame: pressed 1, the way the tyre went;
  // under the body: SWATH, the way the jeep goes. A cell keeps the most of what it holds still and what it gets now.
  const stamp = Fn(() => {
    If(body.z.greaterThan(0.5), () => {
      const cx = int(floor(centre.x.div(CELL))).sub(int(K / 2)).add(int(instanceIndex.mod(uint(K)))).toVar();
      const cz = int(floor(centre.y.div(CELL))).sub(int(K / 2)).add(int(instanceIndex.div(uint(K)))).toVar();
      const p = vec2(float(cx), float(cz)).add(0.5).mul(CELL).toVar();
      const amount = float(0).toVar();
      const dir = vec2(body.x, body.y).toVar();
      // the body: inside its footprint as it stands now (a frame's travel is far less than its length, so no gaps)
      const f = jeepB.xy;
      const rel = p.sub(vec2(jeepA.x, jeepA.z)).toVar();
      const along = dot(rel, f).sub(jeepB.w);
      const across = rel.x.mul(f.y).sub(rel.y.mul(f.x));
      If(abs(across).lessThan(half.x.sub(0.06)).and(abs(along).lessThan(half.y.sub(0.1))).and(body.w.greaterThan(0.5)), () => {
        amount.assign(SWATH);
      });
      for (let w = 0; w < 4; w++) {
        const info = segInfo.element(w);
        const seg = segs.element(w);
        const a = seg.xy, ab = seg.zw.sub(seg.xy);
        const t = clamp(dot(p.sub(a), ab).div(max(dot(ab, ab), 1e-6)), 0, 1);
        If(info.z.greaterThan(0.5).and(length(p.sub(a.add(ab.mul(t)))).lessThan(TYRE)), () => {
          amount.assign(1);
          dir.assign(info.xy);
        });
      }
      If(amount.greaterThan(0), () => {
        const { slot, check } = slotOf(cx, cz.add(originCell));
        const c = store.element(slot).toVar();
        const still = select(c.w.equal(check), pressAt(now.sub(c.x)).mul(length(c.yz)), float(0)).toVar();
        const keepOld = still.greaterThan(amount);
        const strength = max(amount, still);
        const way = select(keepOld, c.yz.div(max(length(c.yz), 1e-5)), dir);
        store.element(slot).assign(vec4(now, way.mul(strength), check));
      });
    });
  })().compute(K * K);

  // ---- per clump, in the grass's culling pass: how far and which way its tracks lay it over
  function leanAt(px, pz) {
    const fx = px.div(CELL).sub(0.5).toVar(), fz = pz.div(CELL).sub(0.5).toVar();
    const x0 = floor(fx).toVar(), z0 = floor(fz).toVar();
    const wx = fx.sub(x0).toVar(), wz = fz.sub(z0).toVar();
    const ix = int(x0).toVar(), iz = int(z0).add(originCell).toVar();
    const lean = vec2(0).toVar();
    for (const [dx, dz] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const { slot, check } = slotOf(ix.add(int(dx)), iz.add(int(dz)));
      const c = store.element(slot).toVar();
      const press = pressAt(now.sub(c.x));
      const weight = (dx ? wx : wx.oneMinus()).mul(dz ? wz : wz.oneMinus());
      lean.addAssign(c.yz.mul(select(c.w.equal(check), press.mul(weight), float(0))));
    }
    return lean;
  }
  function record(index, px, pz, rnd, lean=leanAt(px,pz)) {
    // each clump lies a little its own way
    const turn = fract(rnd.mul(13.7)).sub(0.5).mul(0.7);
    const cs = cos(turn).toVar(), sn = sin(turn).toVar();
    store.element(uint(SLOTS).add(index)).assign(
      vec4(lean.x.mul(cs).sub(lean.y.mul(sn)), lean.x.mul(sn).add(lean.y.mul(cs)), 0, 0).mul(FLAT));
  }

  // ---- per vertex: the body's push and the tracks' lean, then the stalk turned over about its root
  function bend(world, base, rest, clump, t) {
    const L = store.element(uint(SLOTS).add(clump)).xy.toVar();
    const f = jeepB.xy;
    // where this part of the clump stands, before the wind, in the jeep's frame (across to its left, along to its front)
    const rel = vec2(rest.x.add(base.x).sub(jeepA.x), rest.z.add(base.z).sub(jeepA.z)).toVar();
    const along = dot(rel, f).sub(jeepB.w).toVar();
    const across = rel.x.mul(f.y).sub(rel.y.mul(f.x)).toVar();
    const q = vec2(abs(across).sub(half.x), abs(along).sub(half.y));
    const sd = length(max(q, 0)).add(min(max(q.x, q.y), 0));
    const near = smoothstep(-0.12, REACH, sd).oneMinus()
      .mul(smoothstep(1.5, 3.0, abs(base.y.sub(jeepA.y))).oneMinus())   // not the field under a viaduct the jeep is on
      .mul(jeepA.w).toVar();
    // out from its middle (an ellipse's gradient), swept forward as it moves, as a bow parts a crop
    const out = vec2(across.div(half.x.mul(half.x)), along.div(half.y.mul(half.y)));
    // (moving, even what is just behind it lies the way it goes, like the swath it leaves, never back against it)
    const motion = smoothstep(0.4, 4, abs(jeepB.z)).mul(sign(jeepB.z)).mul(1.15).add(0.05);
    const dl = out.div(max(length(out), 1e-4)).add(vec2(0, motion));
    const dn = dl.div(max(length(dl), 1e-4));
    const dw = vec2(f.y, f.x.negate()).mul(dn.x).add(f.mul(dn.y));   // the jeep's left is (f.z, -f.x)
    // The stronger of the two says how far it lies over; the body only tilts the way a track already lies. (A sum would
    // let a parked jeep's push off its tail undo the swath behind it, and stand stalks up against its back.)
    const B = dw.mul(near.mul(BODY)).toVar();
    const amount = max(length(L), length(B)).toVar();
    const way = L.add(B.mul(0.35)).toVar();
    const dir = way.div(max(length(way), 1e-5)).toVar();
    const angle = min(amount, BODY).mul(min(t, 1).mul(0.35).add(0.65)).toVar();   // the foot stiffer than the tip
    const up = max(world.y.sub(base.y), 0).toVar();
    const s = up.mul(sin(angle)).toVar();
    world.x.addAssign(dir.x.mul(s));
    world.z.addAssign(dir.y.mul(s));
    world.y.subAssign(up.mul(cos(angle).oneMinus()));
    // how far over it lies (0 standing, 1 flat): pressed stalks lie down in the standing crop's shade
    return min(amount, BODY).div(BODY).toVar();
  }
  const shade = (colour, pressed) => colour.mul(pressed.mul(pressed).mul(-SHADE).add(1));   // the tracks darker than the swath

  // ---- each frame, before the grass's passes: the jeep and its tyres in render space
  const prev = [0, 1, 2, 3].map(() => ({ x: 0, z: 0, ok: false, dx: 0, dz: 1 }));
  const was = { x: 0, z: 0, dx: 0, dz: 1, ok: false };
  function sync(frame) {
    const T = trample, oz = frame.originZ;
    now.value = frame.time;
    originCell.value = Math.round(oz / CELL);
    jeepA.value.set(T.x, T.y, T.z - oz, T.on ? 1 : 0);
    jeepB.value.set(Math.sin(T.yaw), Math.cos(T.yaw), T.v, T.centreZ);
    half.value.set(T.half[0], T.half[1]);
    for (let i = 0; i < 4; i++) {
      const p = prev[i], w = T.wheels[i];
      const dx = w.x - p.x, dz = w.z - p.z, d = Math.hypot(dx, dz);
      const jump = !p.ok || d > 3;                       // placed somewhere else: no track across the gap
      if (jump) { p.dx = Math.sin(T.yaw); p.dz = Math.cos(T.yaw); }
      else if (d > 1e-3) { p.dx = dx / d; p.dz = dz / d; }
      const pressing = T.on && !T.air && T.press[i] && !jump;
      segs.array[i].set(jump ? w.x : p.x, (jump ? w.z : p.z) - oz, w.x, w.z - oz);
      segInfo.array[i].set(p.dx, p.dz, pressing ? 1 : 0, 0);
      p.x = w.x; p.z = w.z; p.ok = T.on;
    }
    // the body: the way it goes (its heading when it stands), and whether it is down on open ground
    const mx = T.x - was.x, mz = T.z - was.z, m = Math.hypot(mx, mz);
    if (!was.ok || m > 3 || m < 1e-3) { const s = T.v < -0.05 ? -1 : 1; was.dx = Math.sin(T.yaw) * s; was.dz = Math.cos(T.yaw) * s; }
    else { was.dx = mx / m; was.dz = mz / m; }
    was.x = T.x; was.z = T.z; was.ok = T.on;
    const down = T.press.filter(Boolean).length >= 2;
    centre.value.set(T.x, T.z - oz);
    body.value.set(was.dx, was.dz, T.on && !T.air ? 1 : 0, T.on && !T.air && down ? 1 : 0);
  }

  return { stamp, leanAt, record, bend, shade, sync };
}
