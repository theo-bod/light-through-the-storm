// Small offline DSP kit used to pre-render every sample and impulse response in plain JS, so nothing
// has to be downloaded and the sound bank can be built at load, before any AudioContext exists.
import { mulberry32 } from '../core/rng.js';

export const TAU = Math.PI * 2;

export function random(seed) {
  const next = mulberry32(seed);
  const r = () => next();
  r.range = (a, b) => a + (b - a) * next();
  r.int = (a, b) => Math.floor(a + (b - a + 1) * next());
  r.bi = () => next() * 2 - 1;
  return r;
}

export function white(n, r) {
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = r.bi();
  return x;
}

/** Paul Kellet's economy pink filter. */
export function pink(n, r) {
  const x = new Float32Array(n);
  let b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < n; i++) {
    const w = r.bi();
    b0 = 0.99765 * b0 + w * 0.099046;
    b1 = 0.963 * b1 + w * 0.2965164;
    b2 = 0.57 * b2 + w * 1.0526913;
    x[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
  }
  return x;
}

/** Leaky integrated noise (-6 dB per octave): the body of every rumble. */
export function brown(n, r) {
  const x = new Float32Array(n);
  let y = 0;
  for (let i = 0; i < n; i++) {
    y = (y + 0.02 * r.bi()) / 1.004;
    x[i] = y * 3.5;
  }
  return x;
}

/** RBJ biquad, applied to a copy. type: lowpass | highpass | bandpass (0 dB peak). */
export function filtered(input, sr, type, f, q = 0.7071) {
  const w = (TAU * Math.min(f, sr * 0.47)) / sr;
  const cs = Math.cos(w), alpha = Math.sin(w) / (2 * q);
  let b0, b1, b2;
  if (type === 'lowpass') { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; }
  else if (type === 'highpass') { b0 = (1 + cs) / 2; b1 = -1 - cs; b2 = b0; }
  else { b0 = alpha; b1 = 0; b2 = -alpha; }
  const a0 = 1 + alpha, a1 = -2 * cs, a2 = 1 - alpha;
  const out = new Float32Array(input.length);
  let z1 = 0, z2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x = input[i];
    const y = (b0 / a0) * x + z1;
    z1 = (b1 / a0) * x - (a1 / a0) * y + z2;
    z2 = (b2 / a0) * x - (a2 / a0) * y;
    out[i] = y;
  }
  return out;
}

export function mixInto(target, source, gain = 1, offset = 0) {
  const n = Math.min(source.length, target.length - offset);
  for (let i = 0; i < n; i++) target[offset + i] += source[i] * gain;
  return target;
}

export function peakOf(x) {
  let p = 0;
  for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > p) p = a; }
  return p;
}

export function rmsOf(x) {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, x.length));
}

export function scale(x, k) {
  for (let i = 0; i < x.length; i++) x[i] *= k;
  return x;
}

export const toPeak = (x, peak) => scale(x, peak / Math.max(1e-9, peakOf(x)));
export const toRms = (x, rms) => scale(x, rms / Math.max(1e-9, rmsOf(x)));

/** Fades the first and last milliseconds so a one-shot can never click. */
export function declick(x, sr, inMs = 0.3, outMs = 8) {
  const a = Math.max(1, Math.floor((sr * inMs) / 1000));
  const b = Math.max(1, Math.floor((sr * outMs) / 1000));
  for (let i = 0; i < a && i < x.length; i++) x[i] *= i / a;
  for (let i = 0; i < b && i < x.length; i++) x[x.length - 1 - i] *= i / b;
  return x;
}

/**
 * Turns `source` (length n + fade) into a seamless loop of length n: the material that would have
 * followed the end is cross-faded into the beginning.
 */
export function seamless(source, n) {
  const fade = source.length - n;
  const out = source.slice(0, n);
  for (let i = 0; i < fade; i++) {
    const t = ((i + 0.5) / fade) * (Math.PI / 2);
    out[i] = source[i] * Math.sin(t) + source[n + i] * Math.cos(t);
  }
  return out;
}

/** Smooth random control signal in [-1, 1], `rate` new values per second. */
export function wobble(n, sr, rate, r) {
  const out = new Float32Array(n);
  const step = Math.max(1, sr / rate);
  let a = r.bi(), b = r.bi(), next = step, last = 0;
  for (let i = 0; i < n; i++) {
    if (i >= next) { a = b; b = r.bi(); last = next; next += step; }
    const t = (i - last) / step;
    out[i] = a + (b - a) * t * t * (3 - 2 * t);
  }
  return out;
}

/** Adds a decaying sine partial starting at sample `at`. */
export function partial(out, sr, at, freq, amp, tau, phase = 0) {
  const end = Math.min(out.length, at + Math.floor(tau * 7 * sr));
  const w = (TAU * freq) / sr;
  const k = Math.exp(-1 / (tau * sr));
  // A resonating pair of numbers instead of one Math.sin per sample.
  const turn = 2 * Math.cos(w);
  let y1 = Math.sin(phase - w), y2 = Math.sin(phase - 2 * w);
  let env = amp;
  for (let i = at; i < end; i++) {
    const y = turn * y1 - y2;
    y2 = y1;
    y1 = y;
    out[i] += y * env * Math.min(1, (i - at) / (sr * 0.0004));
    env *= k;
  }
}

/**
 * A noise burst with a linear attack and exponential decay. No longer than it can be heard (plus room
 * for a filter to ring out), so short bursts cost next to nothing.
 */
export function burst(n, sr, r, attack, tau) {
  const a = Math.max(1, Math.floor(attack * sr));
  const x = new Float32Array(Math.min(n, a + Math.ceil(tau * 8 * sr) + 256));
  const k = Math.exp(-1 / (tau * sr));
  let env = 1;
  for (let i = 0; i < x.length; i++) {
    if (i < a) x[i] = r.bi() * (i / a);
    else {
      x[i] = r.bi() * env;
      env *= k;
    }
  }
  return x;
}
