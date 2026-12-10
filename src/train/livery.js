// Paint and metal recipes (linear colour) and the vertex layout of the shared exterior material.
import { Bucket } from './geo.js';

export const PAINT_LAYOUT = {
  color: [3, [0.011, 0.011, 0.012]],
  surf: [4, [0.46, 0, 0, 0.3]],     // roughness, metalness, firebox glow (+) or lamp spill (-), clearcoat
  panel: [4, [0, 0, 0, 0]],         // lining: u, v, half width, half height (negative height = coach style)
  uv: [2, [-1, 1]],                 // lettering atlas; x < 0 means none, and y is then the baked occlusion
};
export const LAMP_LAYOUT = { color: [3, [1, 1, 1]] };

export const paintBucket = () => new Bucket(PAINT_LAYOUT);
export const lampBucket = () => new Bucket(LAMP_LAYOUT);

const s = (color, rough, metal = 0, clear = 0) => ({ color, surf: [rough, metal, 0, clear] });

export const PAINT = {
  green: s([0.005, 0.036, 0.0155], 0.37, 0, 0.62),     // Brunswick green
  black: s([0.0095, 0.0095, 0.0102], 0.42, 0, 0.3),
  satin: s([0.0085, 0.0086, 0.0092], 0.52, 0, 0.2),     // smokebox
  matte: s([0.0045, 0.0045, 0.0048], 0.82),
  gear: s([0.017, 0.0135, 0.011], 0.55, 0.15, 0.15),    // oily, dusty running gear
  brass: s([0.7, 0.47, 0.18], 0.31, 1),                 // dome and bonnet: polished, a little tarnished
  agedBrass: s([0.27, 0.19, 0.083], 0.47, 0.95),        // beads, bezels and handrails: never all that bright
  copper: s([0.3, 0.145, 0.078], 0.45, 0.95),           // weathered brown
  capCopper: s([0.152, 0.088, 0.058], 0.5, 0.92),       // the chimney cap: heat-stained under years of soot
  rail: s([0.26, 0.235, 0.2], 0.55, 0.85),              // hand-worn steel rail: thin, so kept from glittering
  steel: s([0.55, 0.53, 0.49], 0.29, 1),
  tread: s([0.2, 0.19, 0.178], 0.36, 1),                // the running surface, the only polished part of a tyre
  bead2: s([0.085, 0.062, 0.03], 0.66, 0.75, -1),       // the cab edge beading: dull, tarnished brass
  grab: s([0.12, 0.104, 0.084], 0.62, 0.8, -1),         // doorway handrails: steel, worn but not polished
  tyre: s([0.026, 0.023, 0.02], 0.6, 0.45),             // flange and tyre face: rusty, oily steel
  spring: s([0.019, 0.016, 0.0135], 0.72, 0.15),        // leaf and coil springs: too thin to be let shine
  iron: s([0.12, 0.1, 0.085], 0.46, 0.8),
  red: s([0.38, 0.009, 0.006], 0.4, 0, 0.55),
  // A clearcoat of -1 marks a big flat face: no lacquer and dull lining and numerals. A mirror-smooth flat
  // plate throws the whole sun disc into a low camera at one point of the pass, which reads as a flash.
  beam: s([0.23, 0.0074, 0.0048], 0.64, 0, -1),
  // footplates and running boards: trodden, oily chequer plate, so a low sun cannot mirror off them
  plate: s([0.0085, 0.0082, 0.0078], 0.86, 0, -1),
  boards: s([0.034, 0.017, 0.008], 0.84, 0, -1),
  // working surfaces that are never polished: cylinder covers, buffer heads
  dull: s([0.021, 0.02, 0.019], 0.64, 0.12, -1),
  buffer: s([0.026, 0.023, 0.021], 0.66, 0.3, -1),
  bufferWorn: s([0.036, 0.031, 0.027], 0.55, 0.45, -1),
  crimson: s([0.158, 0.0052, 0.0142], 0.35, 0, 0.7),    // crimson lake
  crimsonDark: s([0.07, 0.003, 0.008], 0.36, 0, 0.8),
  cream: s([0.56, 0.43, 0.215], 0.4, 0, 0.5),
  gold: s([0.74, 0.42, 0.075], 0.3, 0.75),
  bead: s([0.52, 0.29, 0.055], 0.72, 0.25, -1),         // sub-pixel gilt lines
  // weathered roof paint (the -0.2 marks it for the streaked gloss): a low sun draws bands along it, not a blot
  roof: s([0.082, 0.085, 0.092], 0.56, 0.18, -0.2),
  roofDark: s([0.026, 0.027, 0.03], 0.45),
  strip: s([0.022, 0.023, 0.026], 0.78, 0, -1),         // rain gutters: too thin to be allowed any gloss
  glass: s([0.0035, 0.0055, 0.007], 0.045, 0, 1.0),
  coal: s([0.0128, 0.0118, 0.0108], 0.5, 0, -1),        // near black and dull: it mirrors no sky
  shade: s([0.0036, 0.0034, 0.0032], 0.9, 0, -1),       // drawgear deep in shadow
  timber: s([0.075, 0.032, 0.013], 0.42, 0, 0.5),
};

/** A recipe with extra vertex data. */
export const look = (recipe, extra) => ({ ...recipe, ...extra });

/** Lining outline centred on (cu, cv), where coords(x, y, z) -> [u, v] on that surface. */
export const lined = (recipe, coords, cu, cv, halfW, halfH) => ({
  ...recipe,
  panel: (x, y, z) => {
    const [u, v] = coords(x, y, z);
    return [u - cu, v - cv, halfW, halfH];
  },
});
export const ZY = (x, y, z) => [z, y];
export const XY = (x, y) => [x, y];
