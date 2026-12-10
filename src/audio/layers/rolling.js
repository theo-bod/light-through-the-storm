// The continuous voice of seven vehicles on the move: ground rumble, the broad roar of steel on steel,
// a thin sizzle and a faint singing tone. The train is a line source, so its loudness and stereo place
// are summed over every vehicle as seen from the camera.
import { relate, attenuate, airCutoff, occlusionCutoff, dopplerFactor, ramp } from '../spatial.js';
import { BOGIE_WHEEL_RADIUS } from '../../train/consist.js';

export function createRolling(graph, { consist }) {
  const { audio, buffers } = graph;
  const bus = graph.buses.rolling;

  const air = graph.filter('lowpass', 9000, 0.6, bus);
  const level = graph.gain(0, air);
  const centre = graph.panner(level);

  const rumbleGain = graph.gain(0, centre);
  const rumbleTone = graph.filter('lowpass', 150, 0.8, rumbleGain);
  const rumble = graph.loop(buffers.rumble, rumbleTone, 0.4);

  // A stone viaduct or an iron span booms under the wheels.
  const bridgeGain = graph.gain(0, centre);
  const bridgeTone = graph.filter('bandpass', 104, 3.4, bridgeGain);
  graph.loop(buffers.rumble, bridgeTone, 4.9, 1.07);

  const wing = (buffer, frequency, q, offset) => {
    const pan = graph.panner(level);
    const gain = graph.gain(0, pan);
    const tone = graph.filter('bandpass', frequency, q, gain);
    const source = graph.loop(buffer, tone, offset);
    return { pan, gain, tone, source };
  };
  const left = wing(buffers.roarA, 470, 0.55, 0.2);
  const right = wing(buffers.roarB, 840, 0.62, 2.6);

  const sizzleGain = graph.gain(0, right.pan);
  const sizzleLP = graph.filter('lowpass', 7200, 0.7, sizzleGain);
  const sizzleHP = graph.filter('highpass', 2500, 0.7, sizzleLP);
  graph.loop(buffers.hiss, sizzleHP, 0.9);

  const singGain = graph.gain(0, left.pan);
  const singTone = graph.filter('bandpass', 1180, 15, singGain);
  graph.loop(buffers.roarB, singTone, 5.3, 1.13);

  // Wheels are never perfectly round: the roar swells once per turn.
  const turn = audio.createOscillator();
  turn.frequency.value = 5;
  const depthLeft = graph.gain(0, left.gain.gain);
  const depthRight = graph.gain(0, right.gain.gain);
  turn.connect(depthLeft);
  turn.connect(depthRight);
  turn.start(0);

  const rel = {};

  function update(S) {
    const L = S.listener;
    let energy = 0, wd = 0, wp = 0, wf = 0, wvr = 0, hiddenMix = 0;
    for (const v of consist.vehicles) {
      relate(L, v.position.x, v.position.y + 0.7, v.position.z, rel);
      const hide = S.hidden[v.index];
      // The small floor is what carries across a quiet valley long after the detail has gone.
      const w = ((attenuate(rel.d, 14, 1.24) + 0.017) * hide) ** 2;
      energy += w;
      wd += w * rel.d;
      wp += w * rel.pan;
      wf += w * rel.front;
      wvr -= w * ((v.forward.x * S.v - L.vx) * rel.ux + (v.forward.y * S.v - L.vy) * rel.uy + (v.forward.z * S.v - L.vz) * rel.uz);
      hiddenMix += w * hide;
    }
    const norm = 1 / Math.max(1e-9, energy);
    const d = wd * norm;
    // Close up, the roar gives way a little so that each wheel strike stands clear of it.
    const near = Math.sqrt(energy);
    let gain = near < 0.3 ? near : Math.min(0.72, 0.3 + (near - 0.3) * 0.36);
    let pan = wp * norm;
    let cutoff = Math.min(occlusionCutoff(hiddenMix * norm), airCutoff(d, wf * norm, 26, 700));
    let spread = Math.max(0.16, Math.min(0.72, 26 / (d + 12)));
    let doppler = dopplerFactor(wvr * norm);
    if (S.interior) {
      gain = 0.48;
      pan = 0;
      cutoff = 9000;
      spread = 0.7;
      doppler = 1;
    }
    // In the bore the noise has nowhere to go.
    gain *= 1 + 0.45 * S.tunnel;

    const v18 = S.v / 18;
    const speed = S.v < 0.3 ? 0 : Math.min(1.55, v18 ** 1.3);
    ramp(level.gain, gain, S.now, S.tau);
    ramp(centre.pan, pan * 0.8, S.now, S.tau);
    ramp(air.frequency, cutoff, S.now, S.tau);
    ramp(left.pan.pan, Math.max(-1, Math.min(1, pan - spread)), S.now, S.tau);
    ramp(right.pan.pan, Math.max(-1, Math.min(1, pan + spread)), S.now, S.tau);

    const moving = S.tau < 0.05 ? S.tau : 0.12;
    ramp(rumbleGain.gain, 0.82 * speed, S.now, moving);
    ramp(rumbleTone.frequency, 105 + 75 * v18, S.now, 0.2);
    ramp(left.gain.gain, 0.5 * speed, S.now, moving);
    ramp(right.gain.gain, 0.34 * speed, S.now, moving);
    ramp(depthLeft.gain, 0.06 * speed, S.now, moving);
    ramp(depthRight.gain, 0.04 * speed, S.now, moving);
    ramp(sizzleGain.gain, 0.062 * speed * speed * (1 + 0.5 * S.tunnel), S.now, moving);
    ramp(singGain.gain, 0.16 * speed * (0.55 + 0.45 * Math.sin(S.now * 0.47) * Math.sin(S.now * 0.19 + 1)), S.now, 0.25);
    ramp(bridgeGain.gain, 2.4 * speed * S.bridge, S.now, 0.25);
    ramp(turn.frequency, Math.max(0.4, S.v / (2 * Math.PI * BOGIE_WHEEL_RADIUS)), S.now, 0.2);

    const rate = (0.76 + 0.26 * Math.min(2, v18)) * doppler;
    ramp(left.source.playbackRate, rate, S.now, 0.08);
    ramp(right.source.playbackRate, rate * 1.015, S.now, 0.08);
    ramp(rumble.playbackRate, (0.85 + 0.17 * Math.min(2, v18)) * doppler, S.now, 0.1);
  }

  return { update };
}
