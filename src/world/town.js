// Deterministic town plan: station, streets, houses, church, lamps. Coordinates are (d, z):
// d = lateral offset from the line (x = X(z) + d). Pure data, shared by terrain, planting and structures.
import { Rng, hash32 } from '../core/rng.js';

export const HOUSE_VARIANTS = 6;

export function planTown(seg) {
  const r = new Rng(hash32(seg.seed, 99));
  const zc = seg.town.z;
  const side = seg.side;
  const station = {
    side, zc, platformLen: 92, platformInner: 2.35, platformOuter: 7.6,
    building: { d: side * 12.4, z: zc - 6, length: 24, depth: 7.5 },
    waterTower: { d: -side * 8.5, z: zc + 58 },
    signalBox: { d: -side * 7.2, z: zc - 66 },
    crossingZ: zc + 118,
  };
  const streets = [
    { d: side * 30, z0: zc - 170, z1: zc + 170, width: 6.5 },
    { d: side * 68, z0: zc - 130, z1: zc + 120, width: 5.5 },
    { d: -side * 34, z0: zc - 90, z1: zc + 130, width: 4.5 },
  ];
  const lanes = [
    { z: station.crossingZ, d0: -side * 90, d1: side * 120, width: 5 },
    { z: zc - 74, d0: side * 22, d1: side * 110, width: 4.5 },
  ];
  const church = { d: side * (94 + r.range(-6, 8)), z: zc + r.range(-52, 24), yaw: r.range(-0.2, 0.2) };

  const houses = [];
  const clash = (d, z, rad) => {
    if (Math.abs(d - station.building.d) < 14 && Math.abs(z - station.building.z) < 24) return true;
    if (Math.hypot(d - church.d, z - church.z) < rad + 17) return true;
    for (const l of lanes) if (Math.abs(z - l.z) < l.width / 2 + rad * 0.8 && d * Math.sign(l.d1) > -90) return true;
    for (const s of streets) if (Math.abs(d - s.d) < s.width / 2 + 3.2 && z > s.z0 - 4 && z < s.z1 + 4) return true;
    for (const h of houses) if (Math.hypot(d - h.d, z - h.z) < rad + h.radius + 1.2) return true;
    return Math.abs(d) < 14;
  };
  // Houses front the streets, then a looser scatter fills the edges.
  for (const s of streets) {
    for (let z = s.z0 + 6; z < s.z1; z += r.range(11, 16)) {
      for (const face of [-1, 1]) {
        if (!r.chance(0.82)) continue;
        const variant = r.int(0, HOUSE_VARIANTS - 1);
        const radius = variant >= 4 ? 7.2 : 5.6;
        const d = s.d + face * (s.width / 2 + r.range(5.2, 8.2));
        const hz = z + r.range(-2, 2);
        if (clash(d, hz, radius)) continue;
        houses.push({
          d, z: hz, radius, variant,
          yaw: (face > 0 ? -Math.PI / 2 : Math.PI / 2) + r.range(-0.08, 0.08),
          scale: r.range(0.9, 1.12), tint: r.next(),
        });
      }
    }
  }
  for (let i = 0; i < 40; i++) {
    const d = (r.chance(0.75) ? side : -side) * r.range(40, 165);
    const z = zc + r.range(-210, 210);
    const variant = r.int(0, HOUSE_VARIANTS - 1);
    const radius = 7;
    if (clash(d, z, radius)) continue;
    houses.push({ d, z, radius, variant, yaw: r.range(0, Math.PI * 2), scale: r.range(0.85, 1.05), tint: r.next() });
  }

  const lamps = [];
  for (let z = zc - station.platformLen / 2 + 8; z <= zc + station.platformLen / 2 - 6; z += 15.5) {
    lamps.push({ d: side * 6.4, z, kind: 'platform' });
  }
  for (const s of streets) {
    for (let z = s.z0 + 10; z < s.z1; z += 34) lamps.push({ d: s.d + s.width / 2 + 0.6, z: z + r.range(-3, 3), kind: 'street' });
  }
  return { name: seg.town.name, zc, side, station, streets, lanes, church, houses, lamps };
}
