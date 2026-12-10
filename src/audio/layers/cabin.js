// What the window seat adds: the drum of the floor, air seeping round the glass, old joinery creaking as
// the body rolls, a loose window answering a rail joint, and now and then a tiny tink of brass.
import { ramp } from '../spatial.js';

export function createCabin(graph, { random, record }) {
  const { audio, buffers } = graph;
  // Everything in the room goes through one gate so a cut to outside takes it all away at once.
  const room = graph.gain(0, graph.buses.cabin);

  const bed = (buffer, type, frequency, q, offset, rate = 1) => {
    const gain = graph.gain(0, room);
    const tone = graph.filter(type, frequency, q, gain);
    graph.loop(buffer, tone, offset, rate);
    return gain;
  };
  const floor = bed(buffers.rumble, 'lowpass', 190, 0.9, 2.2, 1.12);
  const box = bed(buffers.roarB, 'bandpass', 255, 1.3, 4.4, 0.82);
  const seep = bed(buffers.hiss, 'bandpass', 1450, 0.55, 2.9);
  const hush = bed(buffers.windB, 'lowpass', 520, 0.7, 8.2);

  let nextCreak = 0;
  let lastRattle = -1;
  let sway = 0;
  let current = null;

  function oneShot(list, when, level, pan, rate) {
    const source = audio.createBufferSource();
    source.buffer = list[Math.floor(random() * list.length)];
    source.playbackRate.value = rate;
    const side = graph.panner(room, pan);
    const gain = graph.gain(level, side);
    source.connect(gain);
    source.onended = () => { gain.disconnect(); side.disconnect(); };
    source.start(when);
  }

  /** A wheel under this carriage struck a joint: something loose may answer. */
  function onJoint(when, strength) {
    if (!current) return;
    const speed = Math.min(1.3, current.v / 18);
    if (random() < 0.13 * strength && when > lastRattle + 0.5) {
      lastRattle = when;
      oneShot(buffers.rattles, when + 0.015 + random() * 0.04, (0.035 + random() * 0.055) * speed, random() * 1.2 - 0.6, 0.9 + random() * 0.2);
      record?.({ type: 'rattle', when });
    } else if (random() < 0.035 * strength) {
      oneShot(buffers.tinks, when + 0.03 + random() * 0.05, 0.012 + random() * 0.018, random() * 1.1 - 0.55, 0.92 + random() * 0.16);
    }
  }

  function update(S) {
    current = S;
    ramp(room.gain, S.interior ? 1 : 0, S.now, S.tau < 0.05 ? S.tau : 0.03);
    const v18 = Math.min(1.7, S.v / 18);
    const speed = v18 ** 1.15;
    const bore = 1 + 0.45 * S.tunnel;
    ramp(floor.gain, 0.25 * speed * bore, S.now, 0.12);
    ramp(box.gain, 0.11 * speed * bore, S.now, 0.12);
    ramp(seep.gain, (0.01 + 0.022 * speed * speed) * (1 + 0.8 * S.tunnel), S.now, 0.2);
    ramp(hush.gain, 0.04, S.now, 0.3);

    // The body creaks more when it is working: curves, speed changes and rough going.
    sway += ((Math.abs(S.curvature - (S.lastCurvature ?? S.curvature)) / Math.max(S.dt, 0.008)) * 900 - sway) * Math.min(1, S.dt * 2);
    if (!S.interior || S.v < 0.5) { nextCreak = S.now + 0.6; return; }
    if (S.now >= nextCreak) {
      const work = 0.35 + 0.45 * v18 + Math.min(1, Math.abs(S.curvature) * 220) + Math.min(0.8, sway) + Math.min(0.6, Math.abs(S.accel) * 0.2);
      nextCreak = S.now + (0.4 + random() * 3.2) / work;
      const when = S.now + 0.02;
      oneShot(buffers.creaks, when, 0.028 + random() * random() * 0.1, random() * 1.6 - 0.8, 0.8 + random() * 0.38);
      record?.({ type: 'creak', when });
    }
  }

  return { update, onJoint };
}
