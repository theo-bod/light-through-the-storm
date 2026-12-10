// Wheels on rail joints. Every axle has an arc position; the moment it crosses a multiple of RAIL_JOINT
// a clack is scheduled on the audio clock, a little ahead of time so the bogie rhythm stays exact.
import { RAIL_JOINT, CAMERA_COACH } from '../../train/consist.js';
import { relate, attenuate, airCutoff, occlusionCutoff, dopplerFactor, ramp } from '../spatial.js';

export const LOOKAHEAD = 0.16;

// Where the wheels are, in metres behind each vehicle's front, grouped as they are heard. These match the
// wheels the train module draws (a 4-6-0, a six-wheeled tender, and coach bogies of 2.4 m wheelbase about
// the pivots in consist.js), so every strike sounds as a visible wheel crosses a visible fishplate.
const GROUPS = {
  loco: (v) => [
    { axles: [v.pivotFront - 1.02, v.pivotFront + 1.02], weight: 0.82, rate: 1.03 },        // leading bogie
    { axles: [1.25, -0.95, -3.15].map((z) => v.length / 2 - z), weight: 1.22, rate: 0.8 },   // heavy drivers
  ],
  tender: (v) => [
    { axles: [2.25, 0, -2.25].map((z) => v.length / 2 - z), weight: 1.0, rate: 0.92 },
  ],
  coach: (v) => [v.pivotFront, v.pivotRear].map((pivot) => ({ axles: [pivot - 1.2, pivot + 1.2], weight: 0.95, rate: 1.0 })),
};

/** Seconds until `gap` metres are covered, allowing for the regulator or the brakes. */
export function arrival(gap, S) {
  const v = S.v + 0.5 * S.accel * (gap / S.v);
  return gap / Math.max(S.v * 0.6, v);
}

/** Every axle of the train: `back` is metres behind the front buffer. */
export function layoutAxles(vehicles) {
  const bogies = [], axles = [];
  for (const v of vehicles) {
    for (const group of GROUPS[v.type](v)) {
      const centre = group.axles.reduce((sum, at) => sum + at, 0) / group.axles.length;
      bogies.push({ vehicle: v.index, local: v.length / 2 - centre, weight: group.weight, rate: group.rate });
      for (const at of group.axles) axles.push({ vehicle: v.index, bogie: bogies.length - 1, back: v.front + at });
    }
  }
  return { bogies, axles };
}

export function createRails(graph, { world, consist, random, record }) {
  const { audio, buffers } = graph;
  const { track } = world;
  const { bogies, axles } = layoutAxles(consist.vehicles);
  const next = new Int32Array(axles.length);
  const live = [];
  const joint = {};
  const rel = {};
  let count = 0;

  // One continuously steered filter and panner per bogie; each strike only adds a source and a gain.
  const outside = bogies.map(() => {
    const out = graph.panner(graph.buses.clacks);
    const tone = graph.filter('lowpass', 8000, 0.6, out);
    return { input: tone, tone: tone.frequency, pan: out.pan, doppler: 1 };
  });
  const insideOut = bogies.map(() => graph.panner(graph.buses.cabin));

  function reset(sFront) {
    for (let i = 0; i < axles.length; i++) next[i] = Math.floor((sFront - axles[i].back) / RAIL_JOINT) + 1;
  }

  /** Silence everything already queued (cut, teleport or clock resync), without a click. */
  function cancel(now) {
    for (const e of live) {
      if (e.end < now) continue;
      e.gain.gain.cancelScheduledValues(now);
      e.gain.gain.setTargetAtTime(0, now, 0.012);
      e.source.stop(now + 0.09);
    }
    live.length = 0;
  }

  /** The clock was corrected: take back every strike that has not sounded yet, to queue it again. */
  function requeue(now) {
    for (let j = live.length - 1; j >= 0; j--) {
      const e = live[j];
      if (e.when <= now + 0.004) continue;
      e.source.stop(now);
      live.splice(j, 1);
      if (e.k < next[e.axle]) next[e.axle] = e.k;
      count--;
    }
  }

  function play(buffer, when, level, rate, destination, axle, k) {
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    const gain = graph.gain(level, destination);
    source.connect(gain);
    source.onended = () => gain.disconnect();
    source.start(when);
    live.push({ source, gain, when, axle, k, end: when + buffer.duration / rate });
    count++;
  }

  function fire(i, k, eta, S, cab) {
    const axle = axles[i];
    const bogie = bogies[axle.bogie];
    const when = Math.max(S.now + 0.002, S.T + eta + S.bias);
    const speedGain = Math.min(1.1, 0.3 + 0.7 * (S.v / 18));
    // The same joint always sounds much the same; each wheel strikes it a little differently.
    const voice = (((k * 7 + (i & 1) * 3) % buffers.clacks.length) + buffers.clacks.length) % buffers.clacks.length;
    const human = 0.86 + random() * 0.28;
    let heard = 0;
    if (S.interior) {
      // Through the floor: the geometry is fixed to the carriage, so measure along it.
      const along = Math.abs(axle.back - cab.back);
      const own = axle.vehicle === CAMERA_COACH;
      const apart = Math.abs(axle.vehicle - CAMERA_COACH);
      const level = (own ? 1 : apart === 1 ? 0.5 : apart === 2 ? 0.16 : 0) / (1 + (along / 7.5) ** 2);
      if (level > 0.012) {
        const floor = buffers.floorClacks[voice % buffers.floorClacks.length];
        heard = level * bogie.weight * speedGain * human;
        play(floor, when, heard * 0.72, (own ? 1 : 0.9) * (0.96 + random() * 0.08), insideOut[axle.bogie], i, k);
        if (own) S.onOwnJoint?.(when, level);
      }
    }
    track.frameAt(k * RAIL_JOINT, joint);
    relate(S.listener, joint.x, joint.y, joint.z, rel, Math.max(0, eta));
    // Close by, simple distance does the work: the joint beside the camera dominates. From further off every
    // strike would arrive about equally loud and blur into mush, so, as a film's sound editor would, the
    // bogies at the nearest point of the train are brought forward: that is the familiar rhythm.
    const close = 1 / (1 + (rel.d / 5.6) ** 2.1);
    const featured = 0.34 * attenuate(rel.d, 34, 1.35) / (1 + ((axle.back - focusBack) / 6.6) ** 4);
    let level = Math.max(close, featured) * S.hidden[axle.vehicle] * bogie.weight * speedGain * human;
    // From the saloon the airborne sound of one's own wheels is mostly the floor's job.
    if (S.interior) level *= axle.vehicle === CAMERA_COACH ? 0.35 : 0.7;
    if (level > 0.0035) {
      const rate = bogie.rate * (0.955 + random() * 0.09) * outside[axle.bogie].doppler;
      play(buffers.clacks[voice], when, level, rate, outside[axle.bogie].input, i, k);
    }
    record?.({ type: 'clack', axle: i, k, when, T: S.T, eta, level, heard, d: rel.d });
  }

  const cab = { back: 0 };
  let focusBack = 0;             // metres behind the front buffer of the point of the train nearest the camera

  function findFocus(L) {
    let best = 1e18;
    for (const v of consist.vehicles) {
      const dx = L.x - v.position.x, dy = L.y - v.position.y, dz = L.z - v.position.z;
      const half = v.length / 2;
      const along = Math.max(-half, Math.min(half, dx * v.forward.x + dy * v.forward.y + dz * v.forward.z));
      const d = (dx - v.forward.x * along) ** 2 + (dy - v.forward.y * along) ** 2 + (dz - v.forward.z * along) ** 2;
      if (d < best) { best = d; focusBack = v.front + half - along; }
    }
  }

  function update(S) {
    const L = S.listener;
    for (let b = 0; b < bogies.length; b++) {
      const bogie = bogies[b];
      const v = consist.vehicles[bogie.vehicle];
      const x = v.position.x + v.forward.x * bogie.local;
      const y = v.position.y + v.forward.y * bogie.local + 0.4;
      const z = v.position.z + v.forward.z * bogie.local;
      relate(L, x, y, z, rel);
      const o = outside[b];
      ramp(o.tone, Math.min(occlusionCutoff(S.hidden[bogie.vehicle]), airCutoff(rel.d, rel.front, 34, 900)), S.now, S.tau);
      ramp(o.pan, S.interior ? rel.pan * 0.6 : rel.pan, S.now, S.tau);
      const vx = v.forward.x * S.v - L.vx, vy = v.forward.y * S.v - L.vy, vz = v.forward.z * S.v - L.vz;
      o.doppler = S.interior ? 1 : dopplerFactor(-(vx * rel.ux + vy * rel.uy + vz * rel.uz));
      ramp(insideOut[b].pan, S.interior ? rel.pan * 0.45 : 0, S.now, S.tau);
    }

    while (live.length && live[0].end < S.now) live.shift();
    if (!S.running) return;
    if (S.interior) cab.back = S.cameraBack;
    findFocus(L);
    for (let i = 0; i < axles.length; i++) {
      const s = S.sFront - axles[i].back;
      const first = Math.floor(s / RAIL_JOINT) + 1;
      let k = next[i];
      if (k < first - 1 || k > first + 1) k = first;
      for (; ; k++) {
        const eta = arrival(k * RAIL_JOINT - s, S);
        if (eta > LOOKAHEAD) break;
        if (eta > -0.035) fire(i, k, eta, S, cab);
      }
      next[i] = k;
    }
  }

  return { update, reset, cancel, requeue, axles, bogies, get scheduled() { return count; }, get live() { return live.length; } };
}
