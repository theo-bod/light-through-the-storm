// The countryside: synthesised bird calls for golden hour, rooks at sunset, an owl at blue hour and
// two overlapping cricket meadows for dusk. All mono phrases unless noted.
import { TAU, random, filtered, mixInto, toPeak, declick, burst } from './dsp.js';

export const NATURE_SR = 32000;
const SR = NATURE_SR;

/**
 * Renders whistled syllables. Each note: { t, d, f0, f1, amp, curve, vib: [rate, cents], trem: [rate, depth],
 * h2, h3, attack, release }.
 */
function sing(notes, r, { breath = 0, tail = 0.08 } = {}) {
  let end = 0;
  for (const s of notes) end = Math.max(end, s.t + s.d);
  const out = new Float32Array(Math.ceil((end + tail) * SR));
  for (const s of notes) {
    const start = Math.floor(s.t * SR), len = Math.floor(s.d * SR);
    const attack = (s.attack ?? 0.012) * SR, release = (s.release ?? 0.025) * SR;
    let phase = r.range(0, TAU);
    const h2 = s.h2 ?? 0.06, h3 = s.h3 ?? 0.015;
    let f = s.f0, trem = 1;
    for (let i = 0; i < len && start + i < out.length; i++) {
      if ((i & 7) === 0) {                        // pitch and tremolo move slowly enough for 4 kHz
        const u = i / len;
        f = s.f0 * (s.f1 / s.f0) ** (u ** (s.curve ?? 1));
        if (s.bend) f *= 1 + s.bend * Math.sin(Math.PI * u);
        if (s.vib) f *= 2 ** ((s.vib[1] / 1200) * Math.sin(TAU * s.vib[0] * (i / SR)));
        if (s.trem) trem = 1 - s.trem[1] * (0.5 + 0.5 * Math.sin(TAU * s.trem[0] * (i / SR)));
      }
      phase += (TAU * f) / SR;
      let env = Math.min(1, i / attack, (len - i) / release);
      env = env * env * (3 - 2 * env) * trem;
      const a = Math.sin(phase), c = Math.cos(phase);
      out[start + i] += (a + h2 * 2 * a * c + h3 * a * (3 - 4 * a * a)) * env * s.amp;
    }
    if (breath > 0) {
      const noise = filtered(burst(len, SR, r, s.d * 0.3, s.d * 0.35), SR, 'bandpass', (s.f0 + s.f1) / 2, 3);
      mixInto(out, noise, breath * s.amp, start);
    }
  }
  return toPeak(declick(out, SR, 1, 20), 0.7);
}

/** Blackbird: unhurried fluted notes, finishing in a thin scratchy flourish. */
function blackbird(r) {
  const notes = [];
  let t = 0;
  const count = r.int(4, 7);
  let f = r.range(1700, 2300);
  for (let i = 0; i < count; i++) {
    const d = r.range(0.09, 0.27);
    const f0 = f * r.range(0.9, 1.14);
    const f1 = f0 * r.range(0.82, 1.24);
    notes.push({ t, d, f0, f1, amp: r.range(0.6, 1), curve: r.range(0.6, 1.7), bend: r.range(-0.07, 0.09), vib: r() < 0.35 ? [r.range(18, 34), r.range(25, 90)] : null, h2: 0.1, attack: 0.02, release: 0.035 });
    t += d + r.range(0.025, 0.11);
    f = Math.min(2900, Math.max(1500, f1 * r.range(0.86, 1.18)));
  }
  const twitter = r.int(3, 6);
  for (let i = 0; i < twitter; i++) {
    const d = r.range(0.028, 0.065);
    const f0 = r.range(3300, 5400);
    notes.push({ t, d, f0, f1: f0 * r.range(0.72, 1.35), amp: r.range(0.18, 0.42), vib: [r.range(55, 110), r.range(80, 220)], attack: 0.004, release: 0.008 });
    t += d + r.range(0.008, 0.03);
  }
  return sing(notes, r);
}

/** Chiffchaff: two alternating dry notes, over and over. */
function chiffchaff(r) {
  const notes = [];
  let t = 0;
  const n = r.int(6, 11);
  const high = r.range(4900, 5400), low = r.range(4100, 4400);
  let top = true;
  for (let i = 0; i < n; i++) {
    const f = top ? high : low;
    notes.push({ t, d: 0.072, f0: f, f1: f * 0.7, curve: 0.6, amp: r.range(0.6, 0.95), h2: 0.03, attack: 0.006, release: 0.02 });
    t += r.range(0.27, 0.34);
    if (r() < 0.78) top = !top;
  }
  return sing(notes, r);
}

/** Great tit: the squeaky-gate "tea-cher, tea-cher". */
function tit(r) {
  const notes = [];
  let t = 0;
  const hi = r.range(4300, 4900), lo = hi * r.range(0.7, 0.76);
  const n = r.int(3, 5);
  for (let i = 0; i < n; i++) {
    notes.push({ t, d: 0.085, f0: hi, f1: hi * 1.03, amp: 0.8, h2: 0.05 });
    notes.push({ t: t + 0.13, d: 0.12, f0: lo, f1: lo * 0.97, amp: 0.95, h2: 0.08 });
    t += r.range(0.36, 0.4);
  }
  return sing(notes, r);
}

/** Wood pigeon, the sound of an English summer evening: "coo COOO coo, coo-coo". */
function pigeon(r) {
  const notes = [];
  const f = r.range(455, 515);
  const phrase = (at, quiet) => {
    const p = [[0, 0.27, 0.96, 1.02, 0.55], [0.38, 0.56, 1.1, 0.98, 1], [1.06, 0.33, 1.0, 0.97, 0.66], [1.62, 0.2, 0.98, 1.02, 0.62], [1.93, 0.38, 1.04, 0.92, 0.72]];
    for (const [t, d, a, b, amp] of p) {
      notes.push({ t: at + t, d, f0: f * a, f1: f * b, bend: 0.035, amp: amp * quiet, trem: [r.range(19, 25), 0.28], h2: 0.13, h3: 0.03, attack: 0.07, release: 0.09 });
    }
  };
  phrase(0, 1);
  phrase(r.range(2.75, 3.0), 0.9);
  return sing(notes, r, { breath: 0.1, tail: 0.2 });
}

/** Skylark: a ceaseless bubbling stream from somewhere high above the wheat. */
function skylark(r) {
  const notes = [];
  let t = 0, f = r.range(3000, 4200);
  const dur = r.range(2.8, 4.4);
  while (t < dur) {
    const d = r.range(0.022, 0.075);
    const reps = r() < 0.3 ? r.int(3, 6) : 1;
    const f0 = f * r.range(0.8, 1.2), f1 = f0 * r.range(0.75, 1.3);
    for (let k = 0; k < reps && t < dur; k++) {
      const fadeEnv = Math.min(1, t / 0.5, (dur - t) / 0.7);
      notes.push({ t, d, f0, f1, amp: r.range(0.35, 0.85) * Math.max(0.15, fadeEnv), attack: 0.004, release: 0.008, vib: r() < 0.25 ? [r.range(60, 130), r.range(60, 190)] : null });
      t += d + r.range(0.004, 0.022);
    }
    f = Math.min(5200, Math.max(2600, f * r.range(0.82, 1.2)));
  }
  return sing(notes, r);
}

/** Rooks going to roost: harsh nasal caws. */
function rook(r) {
  const caws = r.int(1, 3);
  const f = r.range(390, 480);
  const parts = [];
  let t = 0;
  for (let c = 0; c < caws; c++) {
    const d = r.range(0.2, 0.34);
    parts.push({ t, d });
    t += d + r.range(0.12, 0.28);
  }
  const src = new Float32Array(Math.ceil((t + 0.1) * SR));
  for (const p of parts) {
    const start = Math.floor(p.t * SR), len = Math.floor(p.d * SR);
    let phase = 0;
    for (let i = 0; i < len; i++) {
      const u = i / len;
      phase += (f * (1 + 0.14 * Math.sin(Math.PI * u) - 0.1 * u) * (1 + 0.025 * r.bi())) / SR;
      const saw = 2 * (phase % 1) - 1;
      const env = Math.min(1, i / (0.02 * SR)) * Math.min(1, (len - i) / (0.07 * SR));
      src[start + i] = (saw * 0.8 + r.bi() * 0.45) * env;
    }
  }
  const out = new Float32Array(src.length);
  mixInto(out, filtered(src, SR, 'bandpass', r.range(1050, 1250), 3.2), 1.3);
  mixInto(out, filtered(src, SR, 'bandpass', r.range(1950, 2350), 4.5), 0.8);
  return toPeak(declick(out, SR, 2, 30), 0.65);
}

/** Tawny owl at blue hour: one long hoot, a pause, then the quavering reply. */
function owl(r) {
  const f = r.range(390, 430);
  const gap = r.range(2.0, 2.8);
  return sing([
    { t: 0, d: 0.95, f0: f * 1.01, f1: f * 0.95, bend: 0.02, amp: 0.9, attack: 0.12, release: 0.3, h2: 0.07 },
    { t: gap, d: 0.13, f0: f * 0.96, f1: f * 0.98, amp: 0.5, attack: 0.03, release: 0.05 },
    { t: gap + 0.36, d: 0.12, f0: f * 0.98, f1: f, amp: 0.55, attack: 0.03, release: 0.05 },
    { t: gap + 0.55, d: 1.2, f0: f * 1.03, f1: f * 0.94, bend: 0.025, amp: 1, trem: [8.2, 0.55], attack: 0.1, release: 0.35, h2: 0.07 },
  ], r, { breath: 0.14, tail: 0.3 });
}

/** Curlew over the water: slow rising whistles breaking into a bubbling trill. */
function curlew(r) {
  const notes = [];
  let t = 0;
  const base = r.range(1350, 1550);
  for (let i = 0; i < 3; i++) {
    notes.push({ t, d: 0.42 - i * 0.05, f0: base * (1 + i * 0.03), f1: base * (1.42 + i * 0.05), curve: 0.55, amp: 0.55 + i * 0.15, attack: 0.06, release: 0.08, h2: 0.05 });
    t += 0.55 - i * 0.07;
  }
  let gap = 0.17;
  for (let i = 0; i < 9; i++) {
    notes.push({ t, d: gap * 0.78, f0: base * 1.3, f1: base * 1.62, bend: 0.1, amp: 0.95 - i * 0.04, attack: 0.02, release: 0.03 });
    t += gap;
    gap = Math.max(0.075, gap * 0.9);
  }
  return sing(notes, r);
}

/** Sparrows chattering about the roofs of a town. */
function sparrow(r) {
  const notes = [];
  let t = 0;
  const n = r.int(3, 9);
  for (let i = 0; i < n; i++) {
    const f = r.range(3100, 4600);
    notes.push({ t, d: r.range(0.045, 0.09), f0: f, f1: f * r.range(0.7, 0.9), bend: r.range(0.08, 0.2), amp: r.range(0.45, 0.9), h2: 0.18, h3: 0.06, attack: 0.005, release: 0.02, vib: [r.range(90, 160), r.range(50, 160)] });
    t += r.range(0.12, 0.34);
  }
  return sing(notes, r);
}

/** A seamless stereo loop of several field crickets, each with its own pitch, tempo and place. */
function crickets(r, seconds, voices) {
  const n = Math.floor(SR * seconds);
  const left = new Float32Array(n), right = new Float32Array(n);
  for (let v = 0; v < voices; v++) {
    const f = r.range(3900, 5100);
    const chirps = Math.round(seconds * r.range(1.5, 2.9));     // whole number per loop, so it never stutters
    const period = n / chirps;
    const pulses = r.int(3, 4);
    const spacing = r.range(0.027, 0.036) * SR;
    const len = Math.floor(r.range(0.014, 0.019) * SR);
    const pan = r.range(-0.95, 0.95);
    const near = v === 0 ? 1 : r.range(0.16, 0.7);
    const gl = near * Math.cos(((pan + 1) * Math.PI) / 4), gr = near * Math.sin(((pan + 1) * Math.PI) / 4);
    const offset = r.range(0, period);
    const restAt = r.int(0, chirps - 1), restFor = r.int(1, Math.max(2, Math.floor(chirps * 0.3)));
    for (let c = 0; c < chirps; c++) {
      if ((c - restAt + chirps) % chirps < restFor) continue;   // each one falls silent now and then
      const at = offset + c * period + r.range(-0.012, 0.012) * SR;
      const strength = r.range(0.75, 1);
      for (let p = 0; p < pulses; p++) {
        const s = Math.floor(at + p * spacing);
        const a = strength * (p === 0 ? 0.65 : 1);
        for (let i = 0; i < len; i++) {
          const env = Math.sin((Math.PI * i) / len) ** 2;
          const y = Math.sin((TAU * f * i) / SR + 0.6 * Math.sin((TAU * 90 * i) / SR)) * env * a;
          const k = (((s + i) % n) + n) % n;
          left[k] += y * gl;
          right[k] += y * gr;
        }
      }
    }
  }
  // A faint, dry grasshopper hiss pulsing underneath.
  const trillCycles = Math.round(seconds * 36), swellCycles = Math.round(seconds * 0.23) || 1;
  const src = new Float32Array(n);
  for (let i = 0; i < n; i++) src[i] = r.bi();
  const thin = filtered(src, SR, 'bandpass', 7100, 7);
  let am = 0, swell = 0;
  for (let i = 0; i < n; i++) {
    if ((i & 15) === 0) {
      am = Math.max(0, Math.sin((TAU * trillCycles * i) / n)) ** 3;
      swell = Math.max(0, Math.sin((TAU * swellCycles * i) / n)) ** 2;
    }
    const y = thin[i] * am * swell * 0.55;
    left[i] += y * 0.8;
    right[i] += y * 0.55;
  }
  let p = 0;
  for (let i = 0; i < n; i++) p = Math.max(p, Math.abs(left[i]), Math.abs(right[i]));
  for (let i = 0; i < n; i++) { left[i] *= 0.7 / p; right[i] *= 0.7 / p; }
  return [left, right];
}

export function* natureBankSteps(bank) {
  const r = random(0xb12d);
  bank.birds = {};
  const cast = {
    blackbird: [blackbird, 6], chiffchaff: [chiffchaff, 3], tit: [tit, 3], pigeon: [pigeon, 3], skylark: [skylark, 3],
    rook: [rook, 4], owl: [owl, 2], curlew: [curlew, 2], sparrow: [sparrow, 4],
  };
  for (const [species, [voice, count]] of Object.entries(cast)) {
    bank.birds[species] = [];
    for (let i = 0; i < count; i++) {
      bank.birds[species].push(voice(r));
      yield;
    }
  }
  bank.crickets = [crickets(r, 9.2, 5)];
  yield;
  bank.crickets.push(crickets(r, 12.7, 6));
}
