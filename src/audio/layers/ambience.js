// The country the train passes through: wind that gusts, leaves that answer it, birds whose cast changes
// with the hour and the place, and crickets taking over as the light goes.
import { ramp } from '../spatial.js';
import { smoothstep, clamp } from '../../core/math.js';
import { hashFloat } from '../../core/rng.js';

/** Smooth value noise in [0, 1]. */
function drift(t, seed) {
  const i = Math.floor(t), f = t - i;
  const a = hashFloat(i, seed, 5), b = hashFloat(i + 1, seed, 5);
  return a + (b - a) * f * f * (3 - 2 * f);
}
const gust = (t, seed) => 0.55 * drift(t * 0.17, seed) + 0.3 * drift(t * 0.47, seed + 1) + 0.15 * drift(t * 1.3, seed + 2);

/** Relative likelihood of each voice, given the hour (t) and the surroundings. */
export function birdCast(t, biome, openFields) {
  const day = 1 - smoothstep(0.3, 0.6, t);
  const roost = smoothstep(0.14, 0.4, t) * (1 - smoothstep(0.52, 0.66, t));
  const lateSong = 1 - smoothstep(0.5, 0.66, t);                  // blackbirds sing on into dusk
  return {
    blackbird: Math.max(day, lateSong * 0.5),
    chiffchaff: day * (0.4 + 0.5 * biome.pine),
    tit: day * (0.34 + 0.4 * biome.pine + 0.2 * biome.town),
    pigeon: day * 0.5 + roost * 0.3,
    skylark: day * 0.6 * openFields,
    rook: roost * (0.6 + 0.3 * openFields),
    sparrow: day * biome.town * 2.2,
    curlew: Math.max(day, roost * 0.6) * biome.lake * 0.8,
    owl: smoothstep(0.66, 0.82, t) * 0.5,
  };
}

const LOUDNESS = { blackbird: 0.15, chiffchaff: 0.088, tit: 0.082, pigeon: 0.18, skylark: 0.064, rook: 0.135, sparrow: 0.075, curlew: 0.14, owl: 0.19 };

export function createAmbience(graph, { random, record }) {
  const { audio, buffers } = graph;

  // ---- wind: two uncorrelated sheets, one in each ear
  const sheet = (buffer, pan, offset) => {
    const out = graph.panner(graph.buses.wind, pan);
    const gain = graph.gain(0, out);
    const top = graph.filter('lowpass', 1500, 0.6, gain);
    const body = graph.filter('bandpass', 330, 0.62, top);
    graph.loop(buffer, body, offset, 0.92);
    return { gain, body, top };
  };
  const winds = [sheet(buffers.windA, -0.72, 0.6), sheet(buffers.windB, 0.72, 3.9)];

  // Thin whistle of air past an edge, only in the strongest gusts.
  const keenGain = graph.gain(0, graph.buses.wind);
  const keen = graph.filter('bandpass', 760, 7, keenGain);
  graph.loop(buffers.windA, keen, 7.3, 1.08);

  const leafPan = graph.panner(graph.buses.wind, 0.2);
  const leafGain = graph.gain(0, leafPan);
  const leafLP = graph.filter('lowpass', 8200, 0.7, leafGain);
  const leafHP = graph.filter('highpass', 3300, 0.7, leafLP);
  graph.loop(buffers.roarA, leafHP, 6.2, 2.3);

  // ---- crickets: two meadows of different lengths, so the pattern never visibly repeats
  const cricketGain = graph.gain(0, graph.buses.crickets);
  const meadowB = graph.gain(0.75, cricketGain);
  graph.loop(buffers.crickets[0], cricketGain, 0.3);
  graph.loop(buffers.crickets[1], meadowB, 5.1, 0.985);

  let nextBird = null;
  let nextOwl = null;
  const last = {};

  function sing(species, S, delay = 0.02) {
    const list = buffers.birds[species];
    let pick = Math.floor(random() * list.length);
    if (pick === last[species]) pick = (pick + 1) % list.length;
    last[species] = pick;
    const near = random() < 0.18;
    const reach = near ? 0.9 : 0.25 + random() * 0.42;        // how close this one happens to be
    const source = audio.createBufferSource();
    source.buffer = list[pick];
    source.playbackRate.value = 0.955 + random() * 0.09;
    const side = graph.panner(graph.buses.birds, clamp(random() * 1.7 - 0.85, -0.85, 0.85));
    const gain = graph.gain(LOUDNESS[species] * reach, side);
    const far = graph.filter('lowpass', near ? 9000 : 2400 + reach * 6000, 0.6, gain);
    source.connect(far);
    source.onended = () => { far.disconnect(); gain.disconnect(); side.disconnect(); };
    source.start(S.now + delay);
    record?.({ type: 'bird', species, when: S.now + delay });
  }

  function update(S) {
    // ---- wind
    const inside = S.interior;
    const lift = smoothstep(2, 45, S.height);
    const rush = clamp(S.listener.speed / 26, 0, 1.25);
    const base = 0.075 + 0.1 * lift;
    for (let i = 0; i < 2; i++) {
      const w = winds[i];
      const g = gust(S.now, 11 + i * 20) * 0.7 + gust(S.now, 71) * 0.3;
      const blow = smoothstep(0.28, 0.8, g);
      let level = base * (0.45 + 1.7 * blow * blow) + 0.17 * rush ** 1.6 * (0.75 + 0.5 * blow);
      // Behind the glass only the slipstream is left.
      if (inside) level = 0.05 + 0.07 * Math.min(1.4, S.v / 18) * (0.7 + 0.6 * blow);
      level *= 1 - 0.55 * S.tunnel;
      ramp(w.gain.gain, level * 1.5, S.now, inside ? 0.08 : 0.25);
      ramp(w.body.frequency, 210 + 330 * blow + 190 * rush, S.now, 0.3);
      ramp(w.top.frequency, 750 + 1900 * blow + 900 * rush, S.now, 0.3);
    }
    const g = gust(S.now, 71);
    const keenBlow = smoothstep(0.62, 0.86, g) * (0.35 + 0.65 * Math.max(lift, rush));
    ramp(keenGain.gain, inside ? 0 : 0.07 * keenBlow * (1 - S.tunnel), S.now, 0.35);
    ramp(keen.frequency, 560 + 520 * drift(S.now * 0.37, 91), S.now, 0.3);
    const leaves = inside ? 0 : S.forest * (1 - lift * 0.65) * (1 - S.tunnel);
    ramp(leafGain.gain, 0.085 * leaves * (0.15 + smoothstep(0.3, 0.8, g) ** 2 + 0.25 * rush), S.now, 0.3);

    // ---- crickets
    const dusk = smoothstep(0.33, 0.68, S.t);
    const swell = 0.82 + 0.18 * drift(S.now * 0.21, 33);
    ramp(cricketGain.gain, 0.19 * dusk * swell * (inside ? 0.7 : 1), S.now, 0.4);

    // ---- birds
    const openAir = 1 - S.tunnel;
    ramp(graph.wildGain.gain, openAir * openAir * (inside ? 0.8 : 1), S.now, S.tau < 0.05 ? S.tau : 0.2);
    const cast = birdCast(S.t, S.biome, S.openFields);
    if (nextBird === null) nextBird = S.now + 0.8;
    if (S.now >= nextBird) {
      let total = 0;
      for (const [name, weight] of Object.entries(cast)) if (name !== 'owl') total += weight;
      const busy = clamp(total / 2.6 + 0.25 * S.biome.pine, 0, 1.2);
      nextBird = S.now + (0.5 - Math.log(1 - random() * 0.98) * 1.5) / Math.max(0.15, busy);
      if (total > 0.04 && S.tunnel < 0.4) {
        let roll = random() * total;
        for (const [name, weight] of Object.entries(cast)) {
          if (name === 'owl') continue;
          roll -= weight;
          if (roll <= 0) { sing(name, S); break; }
        }
      }
    }
    if (cast.owl > 0.05) {
      if (nextOwl === null) nextOwl = S.now + 3 + random() * 7;
      if (S.now >= nextOwl) {
        nextOwl = S.now + 17 + random() * 22;
        if (S.tunnel < 0.3) sing('owl', S);
      }
    } else nextOwl = null;
  }

  return { update, sing };
}
