// Reads heights back from a chunk's terrain mesh, so things stand on exactly what is drawn.
import { COLUMNS } from '../world/chunk.js';

export function terrainSampler(data) {
  const position = data.terrain.position;
  const nc = COLUMNS.length;
  const nr = position.length / 3 / nc;
  const rowZ = new Float32Array(nr);
  for (let j = 0; j < nr; j++) rowZ[j] = position[j * nc * 3 + 2];
  const last = (list, v, n) => {
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (list[m] <= v) lo = m; else hi = m;
    }
    return lo;
  };
  /** Height at lateral offset d from the line and chunk-local z. */
  return (d, zl) => {
    const i = last(COLUMNS, d, nc), j = last(rowZ, zl, nr);
    const u = Math.max(0, Math.min(1, (d - COLUMNS[i]) / (COLUMNS[i + 1] - COLUMNS[i] || 1)));
    const v = Math.max(0, Math.min(1, (zl - rowZ[j]) / (rowZ[j + 1] - rowZ[j] || 1)));
    const at = (r, c) => position[(r * nc + c) * 3 + 1];
    if (u + v <= 1) {
      const a = at(j, i);
      return a + (at(j, i + 1) - a) * u + (at(j + 1, i) - a) * v;
    }
    const q = at(j + 1, i + 1);
    return q + (at(j + 1, i) - q) * (1 - u) + (at(j, i + 1) - q) * (1 - v);
  };
}
