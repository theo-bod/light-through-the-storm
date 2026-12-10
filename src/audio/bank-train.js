// One-shot and looping source material for the train itself, rendered once at load.
import { TAU, random, white, pink, brown, filtered, mixInto, toPeak, toRms, declick, seamless, wobble, partial, burst, scale } from './dsp.js';

export const TRAIN_SR = 48000;

/**
 * A wheel dropping across a rail joint: a hard tick, the knock of steel on steel, the thump carried into
 * sleepers and ballast, a short inharmonic ring, then a second smaller strike on the far rail end.
 */
function clack(r) {
  const sr = TRAIN_SR;
  const n = Math.floor(sr * 0.42);
  const out = new Float32Array(n);
  const thudF = r.range(74, 118);
  const hits = [{ t: 0, a: 1 }, { t: r.range(0.0095, 0.017), a: r.range(0.42, 0.7) }];
  // Rail and tyre ring at many unrelated pitches; scattering them keeps strikes from adding up to a tune.
  const modes = [
    [437, 0.11, 0.05], [792, 0.11, 0.04], [1236, 0.1, 0.034], [1893, 0.075, 0.024], [2762, 0.05, 0.018], [3944, 0.028, 0.012],
  ].map(([f, a, tau]) => [f * r.range(0.82, 1.2), a * r.range(0.45, 1.4), tau * r.range(0.65, 1.3)]);

  for (const hit of hits) {
    const at = Math.floor(hit.t * sr);
    const len = n - at;
    mixInto(out, filtered(burst(len, sr, r, 0.00025, 0.0032), sr, 'bandpass', r.range(1900, 3300), 1.0), 1.5 * hit.a, at);
    mixInto(out, filtered(burst(len, sr, r, 0.0006, 0.014), sr, 'lowpass', r.range(560, 900), 0.8), 1.15 * hit.a, at);
    // Thump with a quick downward pitch bend.
    let phase = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      phase += (TAU * thudF * (1 + 0.7 * Math.exp(-t / 0.011))) / sr;
      out[at + i] += Math.sin(phase) * Math.exp(-t / 0.043) * Math.min(1, t / 0.0012) * 0.72 * hit.a;
    }
    // The clank: a short, rough band of noise where the metal itself speaks.
    mixInto(out, filtered(burst(len, sr, r, 0.0004, 0.022), sr, 'bandpass', r.range(620, 950), 3.2), 1.25 * hit.a, at);
    mixInto(out, filtered(burst(len, sr, r, 0.0004, 0.013), sr, 'bandpass', r.range(1200, 1750), 3.6), 0.85 * hit.a, at);
    for (const [f, a, tau] of modes) partial(out, sr, at, f * r.range(0.99, 1.01), a * hit.a, tau, r.range(0, TAU));
  }
  return toPeak(declick(out, sr, 0.15, 20), 0.9);
}

/** The same joint heard through the carriage floor: a deep double knock, boxed in by wood and cushions. */
function floorClack(r) {
  const sr = TRAIN_SR;
  const n = Math.floor(sr * 0.36);
  let out = new Float32Array(n);
  const thudF = r.range(52, 76);
  const hits = [{ t: 0, a: 1 }, { t: r.range(0.012, 0.021), a: r.range(0.5, 0.78) }];
  for (const hit of hits) {
    const at = Math.floor(hit.t * sr);
    const len = n - at;
    let phase = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      phase += (TAU * thudF * (1 + 0.45 * Math.exp(-t / 0.016))) / sr;
      out[at + i] += Math.sin(phase) * Math.exp(-t / 0.05) * Math.min(1, t / 0.003) * 0.95 * hit.a;
    }
    mixInto(out, filtered(burst(len, sr, r, 0.001, 0.02), sr, 'lowpass', r.range(260, 400), 1.0), 1.7 * hit.a, at);
    partial(out, sr, at, r.range(165, 205), 0.34 * hit.a, 0.036, r.range(0, TAU));
    partial(out, sr, at, r.range(290, 350), 0.2 * hit.a, 0.026, r.range(0, TAU));
    mixInto(out, filtered(burst(len, sr, r, 0.0003, 0.004), sr, 'bandpass', r.range(850, 1300), 1.4), 0.32 * hit.a, at);
  }
  out = filtered(out, sr, 'lowpass', 1900, 0.6);
  return toPeak(declick(out, sr, 0.5, 25), 0.9);
}

/** One exhaust beat: a blast of steam barking up the chimney. */
function chuff(r) {
  const sr = TRAIN_SR;
  const n = Math.floor(sr * 0.5);
  const attack = r.range(0.007, 0.015);
  const body = burst(n, sr, r, attack, r.range(0.072, 0.1));
  const air = burst(n, sr, r, attack * 1.8, r.range(0.11, 0.15));
  const out = new Float32Array(n);
  mixInto(out, filtered(body, sr, 'bandpass', r.range(290, 370), 0.85), 1.25);
  mixInto(out, filtered(body, sr, 'bandpass', r.range(820, 1120), 0.9), 0.72);
  mixInto(out, filtered(body, sr, 'bandpass', r.range(118, 150), 2.6), 1.9);
  mixInto(out, filtered(air, sr, 'highpass', 2500, 0.7), 0.15);
  const thumpF = r.range(56, 70);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    out[i] += Math.sin(TAU * thumpF * t) * Math.exp(-t / 0.035) * Math.min(1, t / 0.006) * 0.28;
  }
  toPeak(out, 1);
  for (let i = 0; i < n; i++) out[i] = Math.tanh(out[i] * 1.6);
  return toPeak(declick(out, sr, 1, 40), 0.85);
}

/** Stick-slip of old joinery: a train of tiny snaps whose rate slides, ringing through wooden panels. */
function creak(r) {
  const sr = TRAIN_SR;
  const dur = r.range(0.28, 0.85);
  const n = Math.floor(sr * (dur + 0.12));
  const hits = new Float32Array(n);
  const r0 = r.range(14, 38), r1 = r.range(48, 125);
  const rising = r() < 0.6;
  let t = 0;
  while (t < dur) {
    const u = t / dur;
    const rate = rising ? r0 + (r1 - r0) * u : r1 + (r0 - r1) * u;
    const i = Math.floor(t * sr);
    const amp = Math.sin(Math.PI * Math.min(1, u * 0.92 + 0.04)) ** 0.8 * r.range(0.55, 1);
    for (let k = 0; k < 26 && i + k < n; k++) hits[i + k] += r.bi() * amp * Math.exp(-k / 7);
    t += (1 / rate) * r.range(0.9, 1.1);
  }
  const out = new Float32Array(n);
  mixInto(out, filtered(hits, sr, 'bandpass', r.range(210, 360), 14), 1.5);
  mixInto(out, filtered(hits, sr, 'bandpass', r.range(540, 860), 17), 1.1);
  mixInto(out, filtered(hits, sr, 'bandpass', r.range(1150, 1650), 11), 0.55);
  return toPeak(declick(out, sr, 2, 30), 0.8);
}

/** A loose window light or luggage rack buzzing for a moment. */
function rattle(r) {
  const sr = TRAIN_SR;
  const dur = r.range(0.16, 0.5);
  const n = Math.floor(sr * (dur + 0.14));
  const hits = new Float32Array(n);
  const rate = r.range(22, 44);
  let t = 0, k = 0;
  while (t < dur) {
    const i = Math.floor(t * sr);
    const amp = (1 - t / dur) ** 1.3 * (k % 2 ? r.range(0.35, 0.7) : r.range(0.7, 1));
    for (let j = 0; j < 40 && i + j < n; j++) hits[i + j] += r.bi() * amp * Math.exp(-j / 11);
    t += (1 / rate) * r.range(0.75, 1.25);
    k++;
  }
  const out = new Float32Array(n);
  mixInto(out, filtered(hits, sr, 'bandpass', r.range(1500, 2500), 20), 1.3);
  mixInto(out, filtered(hits, sr, 'bandpass', r.range(2900, 3900), 24), 0.8);
  mixInto(out, filtered(hits, sr, 'bandpass', r.range(480, 720), 8), 0.6);
  return toPeak(declick(out, sr, 0.5, 25), 0.75);
}

/** Brass catch or glass against its holder: one small bright tink. */
function tink(r) {
  const sr = TRAIN_SR;
  const n = Math.floor(sr * 0.5);
  const out = new Float32Array(n);
  const base = r.range(2300, 3600);
  partial(out, sr, 0, base, 0.6, 0.09);
  partial(out, sr, 0, base * 1.52, 0.28, 0.05, 1);
  partial(out, sr, 0, base * 2.31, 0.14, 0.03, 2);
  mixInto(out, filtered(burst(n, sr, r, 0.0002, 0.002), sr, 'highpass', 3000, 0.7), 0.5);
  return toPeak(declick(out, sr, 0.2, 30), 0.6);
}

function loop(make, seconds, r, shape) {
  const n = Math.floor(TRAIN_SR * seconds);
  const fade = Math.floor(TRAIN_SR * 0.35);
  let x = make(n + fade, r);
  if (shape) x = shape(x, r);
  return toRms(seamless(x, n), 0.25);
}

export function* trainBankSteps(bank) {
  const r = random(0x51ea4);
  // A yield after every item keeps each step to a few milliseconds.
  function* several(count, make) {
    const list = [];
    for (let i = 0; i < count; i++) {
      list.push(make(r));
      yield;
    }
    return list;
  }
  bank.clacks = yield* several(9, clack);
  bank.floorClacks = yield* several(6, floorClack);
  bank.chuffs = yield* several(8, chuff);
  bank.creaks = Array.from({ length: 7 }, () => creak(r));
  bank.rattles = Array.from({ length: 6 }, () => rattle(r));
  bank.tinks = Array.from({ length: 3 }, () => tink(r));
  yield;
  bank.rumble = loop(brown, 9.7, r, (x) => filtered(x, TRAIN_SR, 'highpass', 22, 0.7));
  yield;
  // Rolling noise is never steady: roughness on rail and tyre gives it a restless grain.
  const grain = (x) => {
    const fast = wobble(x.length, TRAIN_SR, 17, r), slow = wobble(x.length, TRAIN_SR, 3.1, r);
    for (let i = 0; i < x.length; i++) x[i] *= 1 + 0.28 * fast[i] + 0.16 * slow[i];
    return x;
  };
  bank.roarA = loop(pink, 11.3, r, grain);
  yield;
  bank.roarB = loop(pink, 8.9, r, grain);
  yield;
  bank.hiss = loop(white, 5.3, r);
  yield;
  bank.windA = loop(pink, 13.9, r);
  yield;
  bank.windB = loop(pink, 12.1, r);
  yield;
  // Slow random control signal used to make the whistle's pitch waver like real steam pressure.
  bank.jitter = seamless(scale(wobble(TRAIN_SR * 4 + 4800, TRAIN_SR, 13, r), 1), TRAIN_SR * 4);
}
