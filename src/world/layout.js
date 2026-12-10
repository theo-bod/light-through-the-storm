// The endless line as a sequence of set pieces. Pure data: no terrain or track knowledge here.
// Segments are generated strictly in order from LAYOUT_BEGIN_Z, so every thread derives the same world.
import { Rng, hash32 } from '../core/rng.js';
import { LAYOUT_BEGIN_Z } from './config.js';

export const SEG = {
  FIELDS: 'fields', LAKE: 'lake', PINE: 'pine', TUNNEL: 'tunnel',
  VIADUCT: 'viaduct', TOWN: 'town', RIVER: 'river',
};

const LENGTHS = {
  fields: [480, 760], lake: [640, 860], pine: [460, 700], tunnel: [620, 760],
  viaduct: [760, 900], town: [600, 700], river: [420, 560],
};

// Hand-picked opening so the first minute plays like the start of a film.
const OPENING = [
  ['fields', 2600], ['fields', 650], ['lake', 880], ['pine', 560], ['tunnel', 680],
  ['viaduct', 840], ['fields', 620], ['town', 640], ['river', 480],
];

const NAMES_A = ['Ash', 'Elm', 'Mill', 'Kings', 'Alder', 'Raven', 'Stone', 'Otter', 'Hollin', 'Brack', 'Wick', 'Thorn', 'Marl', 'Fern', 'Gold', 'Harrow', 'Linden', 'Cray', 'Wren', 'Birch'];
const NAMES_B = ['ford', 'combe', 'bury', 'wick', 'stead', 'ley', 'brook', 'mere', 'holt', 'by', 'dale', 'worth', 'field', 'gate', 'moor', 'thorpe'];
const NAMES_C = ['', '', '', ' Halt', ' Junction', ' Road', ' Vale', ' St. Anne'];

export function createLayout(seed) {
  const segments = [];
  const rng = new Rng(hash32(seed, 77));
  let nextZ = LAYOUT_BEGIN_Z;
  let bag = [];
  let lastType = null;
  const townNames = new Set();

  function makeName(r) {
    for (let i = 0; i < 20; i++) {
      const n = r.pick(NAMES_A) + r.pick(NAMES_B) + r.pick(NAMES_C);
      if (!townNames.has(n)) { townNames.add(n); return n; }
    }
    return r.pick(NAMES_A) + r.pick(NAMES_B);
  }

  function refillBag() {
    // Every bag holds each marquee view once, so the shots keep coming back without a fixed rhythm.
    const base = ['fields', 'lake', 'pine', 'tunnel', 'viaduct', 'town', 'river', 'fields'];
    for (let attempt = 0; attempt < 60; attempt++) {
      const order = rng.shuffle(base.slice());
      // A tunnel should often open onto a view: pull the viaduct or lake right after it.
      const ti = order.indexOf('tunnel');
      const view = rng.chance(0.6) ? 'viaduct' : 'lake';
      const vi = order.indexOf(view);
      order.splice(vi, 1);
      order.splice(order.indexOf('tunnel') + 1, 0, view);
      let ok = ti >= 0;
      let prev = lastType;
      for (const t of order) {
        if (t === prev) { ok = false; break; }
        if ((t === 'town' && (prev === 'tunnel' || prev === 'viaduct')) || (prev === 'town' && (t === 'tunnel' || t === 'viaduct'))) { ok = false; break; }
        prev = t;
      }
      if (ok || attempt === 59) { bag = order; return; }
    }
  }

  function push(type, length) {
    const index = segments.length;
    const r = new Rng(hash32(seed, 1000 + index, type.length * 131 + type.charCodeAt(0)));
    const z0 = nextZ;
    const z1 = z0 + length;
    const zc = (z0 + z1) / 2;
    const seg = { index, type, z0, z1, zc, length, side: r.sign(), seed: hash32(seed, index, 4242) };
    if (type === 'lake') {
      // The opening lake sits toward the sun so the first frame has a glitter path.
      if (index === 2) seg.side = 1;
      seg.lake = {
        z: zc + r.range(-40, 60), offset: r.range(190, 260), rx: r.range(120, 165), rz: r.range(230, Math.min(320, length * 0.4)),
      };
    } else if (type === 'viaduct') {
      seg.valley = { z: zc + r.range(-20, 20), half: r.range(205, 245), depth: r.range(48, 64), phase: r.range(0, 6.283), amp: r.range(45, 85) };
    } else if (type === 'tunnel') {
      seg.ridge = { z: zc + r.range(-25, 25), half: r.range(190, 230), height: r.range(46, 62), phase: r.range(0, 6.283) };
    } else if (type === 'river') {
      seg.river = { z: zc + r.range(-50, 50), width: r.range(13, 19), phase: r.range(0, 6.283), amp: r.range(35, 70), skew: r.range(-0.25, 0.25) };
    } else if (type === 'town') {
      seg.town = { z: zc, name: makeName(r) };
    }
    segments.push(seg);
    nextZ = z1;
    lastType = type;
  }

  function generateNext() {
    if (segments.length < OPENING.length) {
      const [type, len] = OPENING[segments.length];
      push(type, len);
      return;
    }
    if (!bag.length) refillBag();
    const type = bag.shift();
    const [a, b] = LENGTHS[type];
    push(type, Math.round(rng.range(a, b)));
  }

  function ensure(z) {
    while (nextZ <= z) generateNext();
  }

  function indexAt(z) {
    ensure(z + 1);
    let lo = 0, hi = segments.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (segments[mid].z0 <= z) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  return {
    segments,
    ensure,
    segmentAt(z) { return segments[indexAt(z)]; },
    /** All segments overlapping [a, b]. */
    inRange(a, b) {
      ensure(b + 1);
      const out = [];
      for (let i = indexAt(Math.max(a, LAYOUT_BEGIN_Z)); i < segments.length && segments[i].z0 <= b; i++) out.push(segments[i]);
      return out;
    },
    /** First segment of `type` whose centre is beyond z. */
    nextOfType(type, z) {
      let i = indexAt(z);
      for (;;) {
        if (i >= segments.length) generateNext();
        const s = segments[i];
        if (s.type === type && s.zc > z) return s;
        i++;
      }
    },
  };
}
