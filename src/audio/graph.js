// The mixing desk. Layers feed an exterior chain (which the carriage and the tunnel can muffle), an
// ambience chain, or the cabin; three echo systems return into the exterior chain; the master bus is a
// gentle glue compressor, a limiter and a soft ceiling, so nothing can ever clip.
import { valleyImpulse, tunnelImpulse } from './impulses.js';

/** Names of the layer buses (also what the test harness meters). */
export const LAYERS = ['clacks', 'rolling', 'loco', 'whistle', 'wind', 'birds', 'crickets', 'cabin'];

/** Fixed layer trims: the balance of the whole soundtrack lives here. */
const TRIM = { clacks: 1.6, rolling: 1.0, loco: 0.9, whistle: 1.0, wind: 1.0, birds: 1.0, crickets: 1.0, cabin: 1.0 };

// Chrome's compressor adds its own make-up gain of 0.6 x the reduction it would apply at full scale.
// Cancel it, so thresholds behave like thresholds and the level stays predictable.
const unMakeup = (threshold, ratio) => 10 ** (((threshold - threshold / ratio) * 0.6) / 20);

function softCeiling() {
  const n = 4097;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    const y = a < 0.8 ? a : 0.8 + 0.16 * Math.tanh((a - 0.8) / 0.16);
    curve[i] = Math.sign(x) * y;
  }
  return curve;
}

export function createGraph(audio, output, bank) {
  const sr = audio.sampleRate;

  const gain = (value = 1, to = null) => {
    const node = audio.createGain();
    node.gain.value = value;
    if (to) node.connect(to);
    return node;
  };
  const filter = (type, frequency, q = 0.7071, to = null) => {
    const node = audio.createBiquadFilter();
    node.type = type;
    node.frequency.value = frequency;
    // Web Audio reads Q in dB for low- and high-pass filters; take a linear Q everywhere instead.
    node.Q.value = type === 'lowpass' || type === 'highpass' ? 20 * Math.log10(q) : q;
    if (to) node.connect(to);
    return node;
  };
  const panner = (to = null, pan = 0) => {
    const node = audio.createStereoPanner();
    node.pan.value = pan;
    if (to) node.connect(to);
    return node;
  };
  const compressor = (threshold, knee, ratio, attack, release, to) => {
    const node = audio.createDynamicsCompressor();
    node.threshold.value = threshold;
    node.knee.value = knee;
    node.ratio.value = ratio;
    node.attack.value = attack;
    node.release.value = release;
    node.connect(to);
    return node;
  };

  // ---- sample buffers
  const toBuffer = (channels, rate) => {
    const list = Array.isArray(channels) ? channels : [channels];
    const buffer = audio.createBuffer(list.length, list[0].length, rate);
    list.forEach((data, i) => buffer.copyToChannel(data, i));
    return buffer;
  };
  const buffers = {};
  for (const name of ['clacks', 'floorClacks', 'chuffs', 'creaks', 'rattles', 'tinks']) {
    buffers[name] = bank[name].map((x) => toBuffer(x, bank.trainRate));
  }
  for (const name of ['rumble', 'roarA', 'roarB', 'hiss', 'windA', 'windB', 'jitter']) buffers[name] = toBuffer(bank[name], bank.trainRate);
  buffers.birds = {};
  for (const [species, list] of Object.entries(bank.birds)) buffers.birds[species] = list.map((x) => toBuffer(x, bank.natureRate));
  buffers.crickets = bank.crickets.map((pair) => toBuffer(pair, bank.natureRate));

  /** A forever-looping source. `offset` keeps two users of one buffer from sounding identical. */
  const loop = (buffer, to, offset = 0, rate = 1) => {
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.playbackRate.value = rate;
    if (to) source.connect(to);
    source.start(0, offset % buffer.duration);
    return source;
  };

  // ---- master
  const master = gain(0, output);                       // mute and fades
  const ceiling = audio.createWaveShaper();
  ceiling.curve = softCeiling();
  ceiling.connect(master);
  const limiterTrim = gain(unMakeup(-5, 20), ceiling);
  const limiter = compressor(-5, 0, 20, 0.002, 0.14, limiterTrim);
  const glueTrim = gain(unMakeup(-20, 2.2) * 1.5, limiter);
  const glue = compressor(-20, 9, 2.2, 0.018, 0.28, glueTrim);
  const rumbleCut = filter('highpass', 27, 0.7, glue);
  const mix = gain(1, rumbleCut);

  // ---- exterior chain: everything outside the glass
  const railway=gain(0,mix);const extGain = gain(1, railway);
  const extLP = filter('lowpass', 19000, 0.6, extGain);
  const extPre = gain(1, extLP);

  // ---- ambience chain
  const ambGain = gain(1, mix);
  const ambLP = filter('lowpass', 18000, 0.6, ambGain);
  const wildGain = gain(1, ambGain);                    // birds and crickets: walls and tunnels silence them

  const trainSum = gain(1, extPre);

  const buses = {
    clacks: gain(TRIM.clacks, trainSum),
    rolling: gain(TRIM.rolling, trainSum),
    loco: gain(TRIM.loco, trainSum),
    whistle: gain(TRIM.whistle, extPre),
    wind: gain(.52, ambLP),
    birds: gain(0, wildGain),
    crickets: gain(TRIM.crickets, wildGain),
    cabin: gain(TRIM.cabin, railway),
  };

  // ---- reflections
  const reverb = gain(1, extPre);
  // Handing a convolver its response is the one slow step of wiring up, so each is a job of its own.
  // Until it runs the convolver is simply silent.
  const impulseJobs = [];
  const convolver = (impulse, to) => {
    const node = audio.createConvolver();
    node.normalize = false;
    impulseJobs.push(() => {
      const data = impulse();
      const buffer = audio.createBuffer(2, data[0].length, sr);
      buffer.copyToChannel(data[0], 0);
      buffer.copyToChannel(data[1], 1);
      node.buffer = buffer;
    });
    node.connect(to);
    return node;
  };

  const ready = bank.impulses.rate === sr ? bank.impulses : null;

  const tunnelReturn = gain(0, reverb);
  const tunnelSend = gain(0);
  const tunnelConv = convolver(() => (ready ? ready.tunnel : tunnelImpulse(sr)), tunnelReturn);
  tunnelSend.connect(tunnelConv);
  trainSum.connect(tunnelSend);
  buses.whistle.connect(tunnelSend);

  const valleyReturn = gain(0.9, reverb);
  const valleySend = gain(1);
  const valleyConv = convolver(() => (ready ? ready.valley : valleyImpulse(sr)), valleyReturn);
  valleySend.connect(valleyConv);
  const whistleValley = gain(0.6, valleySend);
  buses.whistle.connect(whistleValley);
  const trainValley = gain(0, valleySend);              // the train itself drumming across a viaduct
  trainSum.connect(trainValley);
  const birdValley = gain(0.34, valleySend);
  buses.birds.connect(birdValley);

  // Two cross-fed slap-backs: the clear "...hoo ...hoo" that comes back off the far side.
  const whistleEcho = gain(0.2);
  buses.whistle.connect(whistleEcho);
  const echoLeg = (time, pan) => {
    const delay = audio.createDelay(2);
    delay.delayTime.value = time;
    const tone = filter('lowpass', 1750, 0.6);
    const air = filter('highpass', 240, 0.6);
    delay.connect(tone);
    tone.connect(air);
    const out = panner(reverb, pan);
    air.connect(out);
    return { delay, out: air };
  };
  const legL = echoLeg(0.93, -0.66);
  const legR = echoLeg(1.52, 0.7);
  whistleEcho.connect(legL.delay);
  whistleEcho.connect(gain(0.55, legR.delay));
  legL.out.connect(gain(0.26, legR.delay));
  legR.out.connect(gain(0.2, legL.delay));

  const taps = { ...buses, reverb, mix: master };

  return {
    audio, buffers, buses, taps, master, mix, railway, extPre, extLP, extGain, ambLP, ambGain, wildGain,
    tunnelSend, tunnelReturn, valleySend, valleyReturn, whistleValley, whistleEcho, trainValley,
    impulseJobs, glue, limiter, gain, filter, panner, loop,
  };
}
