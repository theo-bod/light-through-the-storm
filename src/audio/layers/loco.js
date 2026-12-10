// The engine's own voice: four exhaust beats per turn of the driving wheels, steam hissing from the
// cylinder cocks and safety valves, and the rods clanking when the regulator is shut and she coasts.
import { Vector3 } from 'three/webgpu';
import { LOCO_ANCHORS, DRIVER_RADIUS } from '../../train/consist.js';
import { relate, attenuate, airCutoff, occlusionCutoff, dopplerFactor, ramp } from '../spatial.js';
import { LOOKAHEAD, arrival } from './rails.js';

/** Metres of travel between exhaust beats: a quarter turn of a driver. */
export const BEAT = (Math.PI / 2) * DRIVER_RADIUS;
// Valve events are never quite even: one beat in four leads the bar.
const ACCENT = [1, 0.7, 0.86, 0.66];

const mod = (a, n) => ((a % n) + n) % n;

export function createLoco(graph, { consist, random, record }) {
  const { audio, buffers } = graph;
  const bus = graph.buses.loco;

  const pan = graph.panner(bus);
  const tone = graph.filter('lowpass', 5000, 0.6, pan);
  const level = graph.gain(0, tone);
  const chuffIn = graph.gain(1, level);
  const cocksIn = graph.gain(1, level);

  // Steady leak of steam, brighter and louder the slower she goes.
  const hissGain = graph.gain(0, level);
  const hissBody = graph.filter('highpass', 2300, 0.7, hissGain);
  graph.loop(buffers.hiss, hissBody, 1.7);
  const cocksTone = graph.filter('bandpass', 3100, 0.7, cocksIn);

  // Safety valve blowing off while she stands.
  const valveGain = graph.gain(0, level);
  const valveTone = graph.filter('bandpass', 1900, 0.9, valveGain);
  const valveAir = graph.filter('highpass', 800, 0.7, valveTone);
  graph.loop(buffers.hiss, valveAir, 3.1, 0.9);

  const live = [];
  const rel = {};
  const anchor = new Vector3();
  let next = 0;
  let stopped = 0;
  let valveUntil = 0;
  let count = 0;
  const state = { effort: 0.7, doppler: 1 };

  const reset = (sFront) => { next = Math.floor(sFront / BEAT) + 1; };

  function cancel(now) {
    for (const e of live) {
      if (e.end < now) continue;
      e.gain.gain.cancelScheduledValues(now);
      e.gain.gain.setTargetAtTime(0, now, 0.012);
      e.source.stop(now + 0.09);
    }
    live.length = 0;
  }

  /** The clock was corrected: take back every beat that has not sounded yet, to queue it again. */
  function requeue(now) {
    for (let j = live.length - 1; j >= 0; j--) {
      const e = live[j];
      if (e.when <= now + 0.004) continue;
      e.source.stop(now);
      live.splice(j, 1);
      if (e.beat < next) next = e.beat;
    }
  }

  /** `offset` picks a random stretch of a looping buffer; `shape` writes the envelope. */
  function shot(beat, buffer, when, stopAt, destination, rate, offset, shape) {
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    const gain = graph.gain(0, destination);
    shape(gain.gain);
    source.connect(gain);
    source.onended = () => gain.disconnect();
    source.start(when, offset);
    source.stop(stopAt);
    live.push({ source, gain, beat, when, end: stopAt });
  }

  function fire(k, eta, S) {
    const when = Math.max(S.now + 0.002, S.T + eta + S.bias);
    const period = Math.min(0.55, BEAT / S.v);
    const effort = state.effort;
    const start = Math.min(1, (S.v - 0.35) / 1.2);
    const crowd = Math.max(0.68, Math.min(1.1, 1.14 - S.v / 85));
    const amp = (0.1 + 0.9 * effort ** 1.5) * ACCENT[mod(k, 4)] * start * crowd * (0.9 + random() * 0.2);
    const voice = mod(k, 4) + (random() < 0.3 ? 4 : 0);
    const rate = (0.94 + S.v * 0.0045 + random() * 0.05) * state.doppler;
    shot(k, buffers.chuffs[voice], when, when + Math.min(0.55, period * 2 + 0.09), chuffIn, rate, 0, (g) => {
      g.setValueAtTime(amp, when);
      g.setTargetAtTime(0, when + period * (0.34 + 0.2 * effort), period * 0.2);
    });
    count++;

    // Open cylinder cocks while getting under way: "chuff-shhh".
    if (S.v < 7) {
      const open = Math.min(1, (7 - S.v) / 4) * start;
      const len = Math.min(0.8, period * 0.95);
      shot(k, buffers.hiss, when, when + len + 0.15, cocksTone, 1, random() * 3.5, (g) => {
        g.setValueAtTime(0, when);
        g.linearRampToValueAtTime(0.4 * open, when + 0.06);
        g.setTargetAtTime(0, when + len * 0.55, len * 0.18);
      });
    }

    // Coasting: with little steam to cover it, the motion can be heard knocking twice a turn.
    if (effort < 0.42 && S.v > 3 && mod(k, 2) === 0) {
      const knock = (0.42 - effort) * 0.34;
      shot(k, buffers.clacks[mod(k, buffers.clacks.length)], when + period * 0.2, when + period * 0.2 + 0.3, chuffIn, 1.55 + random() * 0.08, 0, (g) => {
        g.setValueAtTime(knock, when + period * 0.2);
      });
    }
    record?.({ type: 'chuff', k, when, T: S.T, eta, level: amp, effort });
  }

  function update(S) {
    // How hard is she working? Pulling hard when gaining speed or climbing, shut off when slowing,
    // running down a grade or drifting into a station.
    let target = 0.66 + S.accel * 0.17 + S.grade * 26 + 0.13 * Math.sin(S.now * 0.083) + 0.07 * Math.sin(S.now * 0.21 + 2);
    if (S.stationNear) target -= 0.42 * S.stationNear;
    if (S.accel < -0.6) target = 0.14;
    target = Math.max(0.12, Math.min(1, target));
    state.effort += (target - state.effort) * (S.fresh ? 1 : 1 - Math.exp(-S.dt / 0.9));

    consist.localToWorld(0, LOCO_ANCHORS.chimney[0], LOCO_ANCHORS.chimney[1], LOCO_ANCHORS.chimney[2], anchor);
    relate(S.listener, anchor.x, anchor.y, anchor.z, rel);
    const L = S.listener;
    const f = consist.vehicles[0].forward;
    state.doppler = S.interior ? 1 : dopplerFactor(-((f.x * S.v - L.vx) * rel.ux + (f.y * S.v - L.vy) * rel.uy + (f.z * S.v - L.vz) * rel.uz));

    const gain = (S.interior ? 0.4 : attenuate(rel.d, 20, 1.16) * 1.3 + 0.045) * S.hidden[0] * (1 + 0.22 * S.tunnel);
    const cutoff = Math.min(occlusionCutoff(S.hidden[0]), airCutoff(rel.d, rel.front, 42, 750) * (0.34 + 0.66 * state.effort));
    ramp(level.gain, gain, S.now, S.tau);
    ramp(tone.frequency, Math.max(800, cutoff), S.now, S.tau);
    ramp(pan.pan, S.interior ? rel.pan * 0.5 : rel.pan, S.now, S.tau);

    const slow = Math.max(0, 1 - S.v / 9);
    ramp(hissGain.gain, 0.028 + 0.12 * slow + 0.02 * state.effort * Math.min(1, S.v / 12), S.now, 0.2);

    stopped = S.v < 1.2 ? stopped + S.dt : 0;
    if (stopped > 4 && S.now > valveUntil + 9 && random() < S.dt * 0.12) {
      const len = 2.5 + random() * 3.5;
      valveUntil = S.now + len;
      valveGain.gain.setTargetAtTime(0.42, S.now, 0.22);
      valveGain.gain.setTargetAtTime(0, S.now + len, 0.5);
      record?.({ type: 'valve', when: S.now });
    }

    while (live.length && live[0].end < S.now) live.shift();
    if (!S.running) return;
    const first = Math.floor(S.sFront / BEAT) + 1;
    if (next < first - 1 || next > first + 8) next = first;
    for (; ; next++) {
      const eta = arrival(next * BEAT - S.sFront, S);
      if (eta > LOOKAHEAD) break;
      if (eta > -0.03) fire(next, eta, S);
    }
  }

  return { update, reset, cancel, requeue, state, get scheduled() { return count; } };
}
