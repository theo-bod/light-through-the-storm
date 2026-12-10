// Occlusion under the bodies, baked once into the finished paint geometry. The exterior material reads it
// from uv.y wherever a vertex carries no lettering (uv.x < 0): frames, motion, brake gear, the insides of
// the wheels and everything else tucked under a footplate sits in its own shade, the more the further in.
// Faces looking out from either end of a vehicle (buffer beams, steps) are in the open and are left alone.

const soft = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function bake(geometry, shade) {
  const p = geometry.attributes.position.array, n = geometry.attributes.normal.array, uv = geometry.attributes.uv.array;
  for (let i = 0, k = 0; i < p.length; i += 3, k += 2) {
    if (uv[k] >= 0) continue;                       // lettered: uv.y is part of the lettering
    uv[k + 1] *= shade(p[i], p[i + 1], p[i + 2], n[i], n[i + 1], n[i + 2]);
  }
  geometry.attributes.uv.needsUpdate = true;
  return geometry;
}

/**
 * A vehicle body in its own frame. `deck` is the height of the footplate or solebar that shades what is
 * below it; `endAt` is how far from the middle the open ends begin.
 */
export function occludeBody(geometry, { deck, endAt }) {
  return bake(geometry, (x, y, z, nx, ny, nz) => {
    const below = soft(deck, deck - 0.46, y);
    const inner = soft(1.4, 0.78, Math.abs(x));
    let ao = 1 - below * (0.34 + 0.48 * inner);
    if (ny < -0.45 && y < deck + 0.02) ao *= 0.62;  // undersides see only the ballast
    // the open ends: whatever faces fore or aft out there is lit like any other outside face
    const open = soft(endAt - 0.45, endAt, Math.abs(z)) * soft(0.2, 0.75, nz * Math.sign(z)) * soft(0.75, 1.05, y);
    return ao + (1 - ao) * open;
  });
}

/** The boiler's own shade on whatever sits between it and the running plate. */
export function occludeBoiler(geometry) {
  return bake(geometry, (x, y, z) => {
    if (y < 1.62 || y > 2.3 || z < -4.3 || z > 5.5) return 1;
    return 1 - 0.36 * soft(2.3, 1.7, y) * soft(0.98, 0.55, Math.abs(x));
  });
}

/** A wheelset about its own axle: only what is the same all the way round, so it may spin. */
export function occludeWheels(geometry, radius) {
  return bake(geometry, (x, y, z, nx) => {
    const ax = Math.abs(x);
    const inner = soft(0.87, 0.7, ax);
    const hubward = soft(radius * 0.95, radius * 0.35, Math.hypot(y, z));
    let ao = 0.86 - 0.5 * inner - 0.12 * hubward * inner;
    if (nx * Math.sign(x || 1) < -0.5) ao *= 0.6;    // faces looking inward between the frames
    return Math.max(0.22, ao);
  });
}

/** A coach bogie, built about its pivot at rail level. */
export function occludeBogie(geometry) {
  return bake(geometry, (x, y, z, nx, ny) => {
    const inner = soft(1.2, 0.8, Math.abs(x));
    const high = soft(0.35, 0.9, y);                // the body hangs just above
    let ao = 0.82 - 0.46 * inner - 0.16 * high;
    if (ny < -0.45) ao *= 0.65;
    return Math.max(0.2, ao);
  });
}
