// Procedural impulse responses. Both are scaled to unity gain, on average, across the band where the
// whistle and the roar live (the convolvers run with normalize = false), so a send gain reads directly as
// "how loud the reflections are". Plain unit energy would not do: these responses are dark, and would
// boost that band by some 10 dB.
import { random } from './dsp.js';

const PROBES = Array.from({ length: 22 }, (_, i) => 262 * (1500 / 262) ** (i / 21));

function unityInBand(x, sr) {
  let power = 0;
  for (const f of PROBES) {
    const k = 2 * Math.cos((2 * Math.PI * f) / sr);
    let s1 = 0, s2 = 0;
    for (let i = 0; i < x.length; i++) {          // Goertzel: |H(f)|^2 without a full transform
      const s0 = x[i] + k * s1 - s2;
      s2 = s1;
      s1 = s0;
    }
    power += s1 * s1 + s2 * s2 - k * s1 * s2;
  }
  const gain = 1 / Math.sqrt(Math.max(1e-12, power / PROBES.length));
  for (let i = 0; i < x.length; i++) x[i] *= gain;
  return x;
}

/** Noise with a one-pole low-pass whose cutoff slides from `f0` to `f1`: air and stone eat the highs. */
function addTail(out, sr, r, { from, to, amp, t60, onset, f0, f1 }) {
  let y = 0, k = 1;
  const a = Math.floor(from * sr), b = Math.min(out.length, Math.floor(to * sr));
  for (let i = a; i < b; i++) {
    const t = (i - a) / sr;
    if (((i - a) & 63) === 0) k = 1 - Math.exp((-2 * Math.PI * f0 * (f1 / f0) ** Math.min(1, t / t60)) / sr);
    y += k * (r.bi() - y);
    out[i] += y * amp * Math.exp((-6.9 * t) / t60) * Math.min(1, t / onset);
  }
}

/** A smeared slap off a distant hillside or a stand of trees. */
function addSlap(out, sr, r, at, amp, cutoff, spread) {
  const start = Math.floor(at * sr);
  const len = Math.floor(spread * 4 * sr);
  const k = 1 - Math.exp((-2 * Math.PI * cutoff) / sr);
  let y = 0, y2 = 0;
  const grain = amp / Math.sqrt(spread * sr);
  for (let i = 0; i < len && start + i < out.length; i++) {
    const t = i / sr;
    y += k * (r.bi() - y);
    y2 += k * (y - y2);
    out[start + i] += y2 * grain * Math.exp(-t / spread) * Math.min(1, t / 0.006) * 6;
  }
}

/** Wide open valley: separate echoes returning from the far sides, then a long thin wash. */
export function valleyImpulse(sr) {
  const length = Math.floor(sr * 3.8);
  return [0, 1].map((ch) => {
    const r = random(0x7a11 + ch * 97);
    const out = new Float32Array(length);
    const echoes = [
      [0.33, 1.0, 3400, 0.018], [0.61, 0.78, 2500, 0.024], [0.97, 0.66, 2000, 0.03],
      [1.46, 0.46, 1500, 0.045], [2.11, 0.31, 1150, 0.06], [2.84, 0.19, 900, 0.08],
    ];
    for (const [at, amp, cutoff, spread] of echoes) {
      addSlap(out, sr, r, at + r.range(-0.035, 0.035), amp, cutoff, spread);
      // Each hillside answers more than once.
      addSlap(out, sr, r, at + r.range(0.07, 0.17), amp * 0.4, cutoff * 0.75, spread * 1.5);
    }
    addTail(out, sr, r, { from: 0.09, to: 3.8, amp: 0.043, t60: 3.4, onset: 0.45, f0: 2600, f1: 600 });
    const fade = Math.floor(sr * 0.5);
    for (let i = 0; i < fade; i++) out[length - 1 - i] *= i / fade;
    return unityInBand(out, sr);
  });
}

/** Stone bore ten metres wide: tight early reflections, a metallic flutter between the walls, dark tail. */
export function tunnelImpulse(sr) {
  const length = Math.floor(sr * 2.5);
  return [0, 1].map((ch) => {
    const r = random(0x7e11 + ch * 131);
    const out = new Float32Array(length);
    for (let i = 0; i < 18; i++) {
      const at = 0.004 + 0.07 * (i / 18) + r.range(0, 0.004);
      addSlap(out, sr, r, at, 0.75 * (1 - i / 26), 5200 - i * 150, 0.0015);
    }
    // Round trip wall to wall: about 29 ms.
    for (let i = 1; i < 14; i++) addSlap(out, sr, r, i * 0.0291 + r.range(-0.0012, 0.0012), 0.55 * 0.8 ** i, 3600, 0.002);
    addTail(out, sr, r, { from: 0.018, to: 2.5, amp: 0.2, t60: 2.1, onset: 0.04, f0: 3400, f1: 750 });
    const fade = Math.floor(sr * 0.25);
    for (let i = 0; i < fade; i++) out[length - 1 - i] *= i / fade;
    return unityInBand(out, sr);
  });
}
