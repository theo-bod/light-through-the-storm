// The chime whistle: four detuned bells of steam with breath noise, a scoop as pressure builds and a
// sag as the cord is released. It speaks before tunnels, out over viaducts, on the approach to stations
// and now and then in open country, never close enough together to grate.
import { Vector3 } from 'three/webgpu';
import { LOCO_ANCHORS } from '../../train/consist.js';
import { relate, attenuate, airCutoff, ramp, dopplerFactor } from '../spatial.js';

// A wistful C sharp minor sixth; the low bells speak a little after the high ones.
const CHIME = [
  { f: 277.18, amp: 1.0, late: 0.028 },
  { f: 329.63, amp: 0.86, late: 0.014 },
  { f: 415.3, amp: 0.78, late: 0.0 },
  { f: 466.16, amp: 0.52, late: 0.008 },
];

/** [start, length] of each pull on the cord. */
export const CALLS = {
  welcome: [[0, 2.1]],
  viaduct: [[0, 0.6], [0.98, 2.35]],
  tunnel: [[0, 2.15]],
  station: [[0, 0.85], [1.22, 1.55]],
  random: [[0, 1.5]],
  pair: [[0, 0.42], [0.7, 1.35]],
};

/** Silence demanded between two calls. */
export const MIN_GAP = 24;

export function createWhistle(graph, { world, consist, random, record }) {
  const { audio, buffers } = graph;
  const { track, terrain, layout } = world;

  const pan = graph.panner(graph.buses.whistle);
  const tone = graph.filter('lowpass', 5200, 0.7, pan);
  const dry = graph.gain(0.5, tone);

  const harmonics = [0, 1, 0.42, 0.3, 0.13, 0.085, 0.04, 0.026, 0.012];
  const wave = audio.createPeriodicWave(new Float32Array(harmonics.length), Float32Array.from(harmonics));

  // Doppler, in cents, shared by every pipe.
  const bend = audio.createConstantSource();
  bend.offset.value = 0;
  bend.start(0);

  const done = new Set();
  const rel = {};
  const anchor = new Vector3();
  let voices = [];
  let busyUntil = -1e9;
  let randomAt = null;
  let calls = 0;
  let nextCheck = 0;
  let lastJump = -1e9;

  /** One pull on the cord, from `when` for `length` seconds. */
  function blast(when, length, force) {
    const nodes = [];
    const sources = [];
    const tuned = [];
    const keep = (node) => { nodes.push(node); return node; };
    const out = keep(graph.gain(0, dry));
    out.gain.setValueAtTime(0, when);
    out.gain.linearRampToValueAtTime(0.78 * force, when + 0.085);
    out.gain.setTargetAtTime(force, when + 0.085, 0.3);
    out.gain.setTargetAtTime(0, when + length, 0.095);
    const end = when + length + 1.3;

    const source = (buffer, to, offset, rate = 1) => {
      const node = audio.createBufferSource();
      node.buffer = buffer;
      node.loop = true;
      node.playbackRate.value = rate;
      node.connect(to);
      node.start(when, offset % buffer.duration);
      node.stop(end);
      sources.push(node);
      return node;
    };

    for (const [index, bell] of CHIME.entries()) {
      const bellGain = keep(graph.gain(0, out));
      bellGain.gain.setValueAtTime(0, when);
      bellGain.gain.setTargetAtTime(bell.amp * 0.15, when + bell.late, 0.035);

      // Pressure wavers: a slow random drift of a few cents, different for every bell.
      const waver = keep(graph.gain(3.5 + random() * 3));
      source(buffers.jitter, waver, random() * 4, 0.8 + random() * 0.5);

      for (const [side, share] of [[-1, 0.74], [1, 0.34]]) {
        const osc = audio.createOscillator();
        osc.setPeriodicWave(wave);
        osc.frequency.value = bell.f * (1 + side * (0.0016 + random() * 0.0013));
        const detune = osc.detune;
        detune.setValueAtTime(-105 - index * 14 - random() * 25, when);
        detune.setTargetAtTime(7, when + bell.late, 0.062 + index * 0.012);
        detune.setTargetAtTime(0, when + 0.45, 0.35);
        detune.setTargetAtTime(-62 - random() * 20, when + length - 0.02, 0.17);
        bend.connect(detune);
        tuned.push(detune);
        waver.connect(detune);
        const half = keep(graph.gain(share, bellGain));
        osc.connect(half);
        osc.start(when);
        osc.stop(end);
        sources.push(osc);
      }

      // Breath: noise ringing at the mouth of each pipe and its octave.
      for (const [multiple, q, amount] of [[1, 26, 2.6], [2.01, 20, 1.5]]) {
        const ring = keep(graph.filter('bandpass', bell.f * multiple, q));
        const amountGain = keep(graph.gain(amount, bellGain));
        ring.connect(amountGain);
        source(buffers.hiss, ring, random() * 5);
      }
    }

    // The rush of steam itself: a spit as the valve cracks open, hiss throughout, and a venting tail.
    const steam = keep(graph.gain(0, dry));
    steam.gain.setValueAtTime(0, when);
    steam.gain.linearRampToValueAtTime(0.2 * force, when + 0.025);
    steam.gain.setTargetAtTime(0.052 * force, when + 0.05, 0.1);
    steam.gain.setTargetAtTime(0.075 * force, when + length - 0.03, 0.03);
    steam.gain.setTargetAtTime(0, when + length + 0.12, 0.22);
    const hissLP = keep(graph.filter('lowpass', 6500, 0.7, steam));
    const hissHP = keep(graph.filter('highpass', 900, 0.7, hissLP));
    source(buffers.hiss, hissHP, random() * 5);

    voices.push({ out, steam, sources, nodes, tuned, end });
  }

  /** How open and echoing the country is around the engine. */
  function echoes(S) {
    const b = S.biome;
    return Math.max(0.26, b.viaduct, b.lake * 0.55, b.tunnel * 0.6, b.pine * 0.45, b.town * 0.32);
  }

  function play(kind, delay, S) {
    const call = CALLS[kind] || CALLS.random;
    const when = S.now + delay;
    const open = echoes(S);
    ramp(graph.whistleValley.gain, 0.2 + 0.52 * open, S.now, 0.05);
    ramp(graph.whistleEcho.gain, 0.07 + 0.3 * open, S.now, 0.05);
    const force = kind === 'random' || kind === 'pair' ? 0.72 : 1;
    let length = 0;
    for (const [start, dur] of call) {
      const stretch = 0.94 + random() * 0.12;
      blast(when + start, dur * stretch, force);
      length = Math.max(length, start + dur * stretch);
    }
    busyUntil = when + length;
    randomAt = busyUntil + 70 + random() * 80;
    calls++;
    record?.({ type: 'whistle', kind, when, length, open });
  }

  function request(key, kind, S) {
    if (done.has(key)) return;
    done.add(key);
    if (S.now - busyUntil < MIN_GAP) return;
    // Never on top of a picture cut: let the new view settle first.
    play(kind, Math.max(0.15, lastJump + 1.5 - S.now), S);
  }

  /** Look along the line for the places a driver would whistle. */
  function lookAhead(S) {
    const s = S.sFront;
    const z = track.zOfS(s);
    for (const seg of layout.inRange(z - 450, z + 600)) {
      if (seg.type === 'tunnel') {
        const ahead = track.sOfZ(terrain.tunnelSpan(seg)[0]) - s;
        if (ahead > S.v * 2.4 && ahead < S.v * 5.4) request(`t${seg.index}`, 'tunnel', S);
      } else if (seg.type === 'viaduct') {
        const past = s - track.sOfZ(terrain.bridgeSpan(seg)[0]);
        if (past > 30 && past < 30 + S.v * 4) request(`v${seg.index}`, 'viaduct', S);
      } else if (seg.type === 'town') {
        const station = terrain.features(seg).plan.station;
        const ahead = track.sOfZ(station.zc - station.platformLen / 2) - s;
        if (ahead > 90 && ahead < 90 + S.v * 5.5) request(`s${seg.index}`, 'station', S);
      }
    }
    if (randomAt === null) randomAt = S.now + 55 + random() * 60;
    if (S.now > randomAt) {
      randomAt = S.now + 70 + random() * 80;
      if (S.now - busyUntil >= MIN_GAP) play(random() < 0.4 ? 'pair' : 'random', 0.1, S);
    }
  }

  /** A greeting a few seconds after the sound comes on: the film's first note. */
  function welcome(S) {
    if (calls === 0 && S.v > 2 && S.tunnel < 0.5) play('welcome', 3.6, S);
  }

  function silence(now, tau) {
    for (const voice of voices) {
      for (const g of [voice.out.gain, voice.steam.gain]) {
        g.cancelScheduledValues(now);
        g.setTargetAtTime(0, now, tau);
      }
      for (const s of voice.sources) s.stop(now + tau * 6);
      voice.end = now + tau * 6;
    }
  }

  function teleport(now) {
    lastJump = now;
    silence(now, 0.05);
    busyUntil = Math.min(busyUntil, now);
  }

  /** The viaduct shot is the one place a whistle belongs by right. */
  function cut(id, S) {
    if (id === 'bridge' && S.now - busyUntil > 18 && S.v > 2) play('viaduct', 1.5, S);
  }

  function update(S) {
    voices = voices.filter((voice) => {
      if (voice.end + 0.2 > S.now) return true;
      for (const n of voice.nodes) n.disconnect();
      for (const s of voice.sources) s.disconnect();
      for (const param of voice.tuned) bend.disconnect(param);
      return false;
    });

    consist.localToWorld(0, LOCO_ANCHORS.whistle[0], LOCO_ANCHORS.whistle[1], LOCO_ANCHORS.whistle[2], anchor);
    relate(S.listener, anchor.x, anchor.y, anchor.z, rel);
    if (voices.length) {
      // A whistle carries: it never fades to nothing, it only grows softer and rounder with distance.
      let gain = S.interior ? 0.62 : 0.2 + 0.52 * attenuate(rel.d, 75, 1.1);
      gain *= 0.5 + 0.5 * S.hidden[0];
      ramp(dry.gain, gain, S.now, S.tau);
      ramp(tone.frequency, S.interior ? 5000 : Math.max(2100, Math.min(6200, airCutoff(rel.d, rel.front, 130, 2100) * 0.5)), S.now, S.tau);
      ramp(pan.pan, rel.pan * (S.interior ? 0.3 : 0.75), S.now, S.tau);
      const L = S.listener;
      const f = consist.vehicles[0].forward;
      const factor = S.interior ? 1 : dopplerFactor(-((f.x * S.v - L.vx) * rel.ux + (f.y * S.v - L.vy) * rel.uy + (f.z * S.v - L.vz) * rel.uz));
      ramp(bend.offset, 1200 * Math.log2(factor), S.now, 0.09);
    }

    if (S.now >= nextCheck && S.v > 2) {
      nextCheck = S.now + 0.2;
      lookAhead(S);
    }
  }

  return {
    update, teleport, cut, welcome,
    /** For tools and tests: sound a call right now. */
    play,
    get calls() { return calls; },
  };
}
