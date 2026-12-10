// Keeps the planting clear of the masonry.

/**
 * The planter knows nothing of the masonry, so trunks are taken out of the footprints of portals and
 * abutments (and any yard passed in). A tree is removed by shrinking it to nothing, which is safe for
 * every later reader of the chunk. Must run before the vegetation reads the data.
 */
export function clearSites(world, data, yards = []) {
  const { terrain, track, layout } = world;
  const trees = data.trees?.data;
  if (!trees) return;
  const z0 = data.z0;
  const sites = [];                                   // [zFrom, zTo, halfWidth]
  for (const seg of layout.inRange(z0 - 600, z0 + 800)) {
    if (seg.type === 'tunnel') {
      const [a, b] = terrain.tunnelSpan(seg);
      sites.push([a - 15, a + 5, 12.6], [b - 5, b + 15, 12.6]);
    } else if (seg.type === 'viaduct' || seg.type === 'river') {
      const [a, b] = terrain.bridgeSpan(seg);
      sites.push([a - 9, a + 7, 11.5], [b - 7, b + 9, 11.5]);
    }
  }
  if (!sites.length && !yards.length) return;
  for (let i = 0; i < trees.length; i += 8) {
    const x = trees[i], z = trees[i + 2] + z0;
    let out = false;
    for (const [from, to, half] of sites) {
      if (z > from && z < to && Math.abs(x - track.X(z)) < half) { out = true; break; }
    }
    for (let k = 0; !out && k < yards.length; k++) {
      const yard = yards[k];
      const dx = x - yard.x, dz = z - yard.z;
      const along = dx * yard.rx + dz * yard.rz, ahead = dx * yard.fx + dz * yard.fz;
      out = along > -24 && along < 25 && ahead > -10 && ahead < 30;
    }
    if (out) trees[i + 3] = 0.001;
  }
}
