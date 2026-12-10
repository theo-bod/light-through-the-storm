// Turns the streamed water data into the mesh that is actually drawn.
//
// The depth attribute is measured against the terrain triangles that are really on screen (rows every
// 2.5 m, the worker's lateral columns), not against the smooth height function. That way the water fades to
// nothing exactly where the visible ground crosses the surface, so no polygon edge can show. Cells along the
// shore are subdivided, and river ribbons are widened wherever the ground beside them lies below the water
// line (otherwise a slab of water would hang in the air). Everything is a generator so it can be time-sliced.
import { COLUMNS } from '../world/chunk.js';
import { SUN_DIR_XZ } from '../world/config.js';

const ROW = 2.5;                 // terrain row spacing used by the chunk builder
const SHORE_EDGE = 1.8;          // target edge length for cells that cross the shoreline
const HORIZON_CELL = 48;
const HORIZON_STEPS = [12, 22, 36, 55, 80, 112, 155, 210, 280, 370, 480, 620, 780];
const SAMPLE_CELL = 12;

const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Height of the rendered terrain mesh at (x, z), reproducing its exact triangulation. */
function createGroundSampler({ track, terrain }) {
  const rows = new Map();
  const nc = COLUMNS.length;
  let fresh = 0;

  function row(k) {
    let r = rows.get(k);
    if (!r) {
      const z = k * ROW;
      r = { x: track.X(z), z, h: new Float64Array(nc).fill(NaN) };
      rows.set(k, r);
    }
    return r;
  }
  function vertex(r, i) {
    let h = r.h[i];
    if (h !== h) {
      h = terrain.height(r.x + COLUMNS[i], r.z);
      r.h[i] = h;
      fresh++;
    }
    return h;
  }
  function sample(x, z) {
    const k = Math.floor(z / ROW);
    const t = z / ROW - k;
    const r0 = row(k), r1 = row(k + 1);
    const d = x - lerp(r0.x, r1.x, t);
    let lo = 0, hi = nc - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (COLUMNS[m] <= d) lo = m; else hi = m;
    }
    const u = Math.min(1, Math.max(0, (d - COLUMNS[lo]) / (COLUMNS[hi] - COLUMNS[lo])));
    if (u + t <= 1) {
      const a = vertex(r0, lo);
      return a + (vertex(r0, hi) - a) * u + (vertex(r1, lo) - a) * t;
    }
    const e = vertex(r1, hi);
    return e + (vertex(r1, lo) - e) * (1 - u) + (vertex(r0, hi) - e) * (1 - t);
  }
  /** True once enough new terrain has been evaluated that the caller should give up its time slice. */
  sample.spent = (limit = 40) => {
    if (fresh < limit) return false;
    fresh = 0;
    return true;
  };
  return sample;
}

/** Tangent of the skyline toward the sun seen from the water, on a coarse cached grid (hill shadows). */
function createHorizonSampler({ terrain }, level) {
  const cache = new Map();
  function corner(i, j) {
    const key = `${i}_${j}`;
    let v = cache.get(key);
    if (v === undefined) {
      const x = i * HORIZON_CELL, z = j * HORIZON_CELL;
      v = -0.2;
      for (const t of HORIZON_STEPS) {
        const h = terrain.naturalRaw(x + SUN_DIR_XZ[0] * t, z + SUN_DIR_XZ[1] * t, false);
        v = Math.max(v, (h - level - 1.2) / t);
      }
      cache.set(key, v);
    }
    return v;
  }
  return (x, z) => {
    const fx = x / HORIZON_CELL, fz = z / HORIZON_CELL;
    const i = Math.floor(fx), j = Math.floor(fz);
    return lerp(lerp(corner(i, j), corner(i + 1, j), fx - i), lerp(corner(i, j + 1), corner(i + 1, j + 1), fx - i), fz - j);
  };
}

/**
 * Source lattice from the lake data: the worker's own 4 m grid (it stores every vertex, also dry ones).
 * Returns { cols, rows, x, z, fx, fz, fade } with true world coordinates.
 */
function lakeLattice(water) {
  const p = water.position;
  const count = p.length / 3;
  let cols = 1;
  while (cols < count && Math.abs(p[cols * 3 + 2] - p[2]) < 1e-3) cols++;
  const rows = count / cols;
  const x = new Float64Array(count), z = new Float64Array(count);
  const fx = new Float32Array(count), fz = new Float32Array(count), fade = new Float32Array(count).fill(1);
  for (let i = 0; i < count; i++) {
    x[i] = p[i * 3];
    z[i] = p[i * 3 + 2] + water.zRef;
    fx[i] = water.flow[i * 2];
    fz[i] = water.flow[i * 2 + 1];
  }
  return { cols, rows, x, z, fx, fz, fade };
}

const RIBBON = 14;    // rows across the original ribbon
const EXTEND = 12;    // extra rows on each side where the water has to spread to find its bank
const MAX_SPREAD = 108;

/**
 * River lattice: the worker ribbon, re-sampled across, then spread sideways into any hollow that lies
 * below the water line until real ground rises out of the water again.
 */
function* riverLattice(water, ground, trackX) {
  const p = water.position;
  const across = water.type === 'viaduct' ? 9 : 13;
  const cols = p.length / 3 / across;
  const level = water.level;
  const edgeX = new Float64Array(cols), z0 = new Float64Array(cols), z1 = new Float64Array(cols);
  const flowX = new Float32Array(cols), flowZ = new Float32Array(cols);
  const spread = [new Float32Array(cols), new Float32Array(cols)];
  const open = [new Float32Array(cols), new Float32Array(cols)];   // 1 where no bank was found
  for (let i = 0; i < cols; i++) {
    const lo = i * 3, hi = ((across - 1) * cols + i) * 3;
    edgeX[i] = p[lo];
    z0[i] = p[lo + 2] + water.zRef;
    z1[i] = p[hi + 2] + water.zRef;
    flowX[i] = water.flow[i * 2];
    flowZ[i] = water.flow[i * 2 + 1];
    for (let side = 0; side < 2; side++) {
      const from = side ? z1[i] : z0[i];
      const dir = side ? 1 : -1;
      if (level - ground(edgeX[i], from) < -0.15) continue;
      let reach = 0;
      for (reach = 6; reach <= MAX_SPREAD; reach += 6) if (level - ground(edgeX[i], from + dir * reach) < -0.3) break;
      if (reach > MAX_SPREAD) { reach = MAX_SPREAD; open[side][i] = 1; }
      spread[side][i] = reach;
    }
    if (ground.spent()) yield;
  }
  // Neighbouring columns share their reach so the widened bank has no teeth.
  const widened = spread.map((s) => {
    const grown = s.map((_, i) => Math.max(...s.subarray(Math.max(0, i - 2), Math.min(cols, i + 3))));
    return grown.map((v, i) => (grown[Math.max(0, i - 1)] + v + grown[Math.min(cols - 1, i + 1)]) / 3);
  });

  // The shared reach can run past a thin bank into the next hollow: judge each end where it really lands,
  // and wherever the outermost row is still under water let the sheet die away softly instead of stopping.
  for (let side = 0; side < 2; side++) {
    const dir = side ? 1 : -1;
    for (let i = 0; i < cols; i++) {
      if (widened[side][i] < 0.5) continue;
      if (level - ground(edgeX[i], (side ? z1[i] : z0[i]) + dir * widened[side][i]) > -0.2) open[side][i] = 1;
      if (ground.spent()) yield;
    }
  }

  const rows = RIBBON + 1 + EXTEND * 2;
  const count = rows * cols;
  const x = new Float64Array(count), z = new Float64Array(count);
  const fx = new Float32Array(count), fz = new Float32Array(count), fade = new Float32Array(count);
  for (let i = 0; i < cols; i++) {
    const d = Math.abs(edgeX[i] - trackX((z0[i] + z1[i]) / 2));
    const endFade = smooth(1075, 930, d);
    const openAt = [0, 1].map((side) => {
      let sum = 0, n = 0;
      for (let k = Math.max(0, i - 3); k <= Math.min(cols - 1, i + 3); k++) { sum += open[side][k]; n++; }
      return Math.max(open[side][i], sum / n);
    });
    for (let j = 0; j < rows; j++) {
      const v = j * cols + i;
      let zz, a = 1;
      if (j < EXTEND) {
        const k = (EXTEND - j) / EXTEND;
        zz = z0[i] - widened[0][i] * k;
        a = 1 - openAt[0] * smooth(0.25, 1, k);
      } else if (j > EXTEND + RIBBON) {
        const k = (j - EXTEND - RIBBON) / EXTEND;
        zz = z1[i] + widened[1][i] * k;
        a = 1 - openAt[1] * smooth(0.25, 1, k);
      } else {
        zz = lerp(z0[i], z1[i], (j - EXTEND) / RIBBON);
      }
      x[v] = edgeX[i]; z[v] = zz; fx[v] = flowX[i]; fz[v] = flowZ[i];
      fade[v] = a * endFade;
    }
  }
  return { cols, rows, x, z, fx, fz, fade };
}

/**
 * Generator building the arrays of one water body. Yields whenever it has done a slice of work and
 * returns { position, water (depth, flowX, flowZ, horizon), fade, indices, samples, sampleArea, box }.
 */
export function* buildWaterGeometry(world, water) {
  const { level, zRef } = water;
  const ground = createGroundSampler(world);
  const horizon = createHorizonSampler(world, level);
  const lattice = water.type === 'lake' ? lakeLattice(water) : yield* riverLattice(water, ground, world.track.X);
  const { cols, rows } = lattice;
  const lake = water.type === 'lake' ? world.terrain.features(world.layout.segments[water.segIndex]) : null;

  // Rendered depth at every lattice vertex that can matter.
  const depth = new Float64Array(cols * rows).fill(-9);
  for (let v = 0; v < cols * rows; v++) {
    // Lake: far outside the shore line the ground is held above the water by construction.
    if (lake && water.depth[v] < -1.8) continue;
    if (lattice.fade[v] <= 0.001) continue;
    depth[v] = level - ground(lattice.x[v], lattice.z[v]);
    if (ground.spent()) yield;
  }

  const position = [], attr = [], fade = [], indices = [];
  const sampleCells = new Map();
  const box = [1e9, 1e9, -1e9, -1e9];   // minX, minZ, maxX, maxZ (true)
  const latticeIndex = new Int32Array(cols * rows).fill(-1);

  function push(x, z, d, fx, fz, a) {
    const index = position.length / 3;
    position.push(x, level, z - zRef);
    attr.push(d, fx, fz, horizon(x, z));
    fade.push(a);
    if (d > 0.35 && a > 0.6) {
      const key = `${Math.floor(x / SAMPLE_CELL)}_${Math.floor(z / SAMPLE_CELL)}`;
      if (!sampleCells.has(key)) sampleCells.set(key, [x, z]);
    }
    if (x < box[0]) box[0] = x;
    if (z < box[1]) box[1] = z;
    if (x > box[2]) box[2] = x;
    if (z > box[3]) box[3] = z;
    return index;
  }
  function shared(v) {
    if (latticeIndex[v] < 0) latticeIndex[v] = push(lattice.x[v], lattice.z[v], depth[v], lattice.fx[v], lattice.fz[v], lattice.fade[v]);
    return latticeIndex[v];
  }

  let work = 0;
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      const a = j * cols + i, b = a + cols, c = a + 1, d = b + 1;
      const corners = [a, b, c, d];
      const deepest = Math.max(depth[a], depth[b], depth[c], depth[d]);
      if (deepest < -0.4) continue;
      if (Math.max(lattice.fade[a], lattice.fade[b], lattice.fade[c], lattice.fade[d]) <= 0.001) continue;
      // Collapsed cells (river rows with no spread) draw nothing.
      const width = Math.max(Math.abs(lattice.z[b] - lattice.z[a]), Math.abs(lattice.z[d] - lattice.z[c]));
      if (width < 0.05) continue;
      if (lake && corners.every((v) => water.depth[v] < -0.3) && world.terrain.lakeQ(lake, lattice.x[a], lattice.z[a]) > 1.2) continue;

      const shallowest = Math.min(depth[a], depth[b], depth[c], depth[d]);
      const edge = Math.max(width, Math.hypot(lattice.x[c] - lattice.x[a], lattice.z[c] - lattice.z[a]));
      const n = shallowest < 0.4 ? Math.min(4, Math.ceil(edge / SHORE_EDGE)) : 1;
      if (n <= 1) {
        const ia = shared(a), ib = shared(b), ic = shared(c), id = shared(d);
        indices.push(ia, ib, ic, ic, ib, id);
      } else {
        const grid = [];
        const bil = (arr, u, t) => lerp(lerp(arr[a], arr[c], u), lerp(arr[b], arr[d], u), t);
        for (let q = 0; q <= n; q++) {
          for (let k = 0; k <= n; k++) {
            const u = k / n, t = q / n;
            const x = bil(lattice.x, u, t), z = bil(lattice.z, u, t);
            const corner = (k === 0 || k === n) && (q === 0 || q === n);
            if (corner) { grid.push(shared(corners[(k ? 2 : 0) + (q ? 1 : 0)])); continue; }
            grid.push(push(x, z, level - ground(x, z), bil(lattice.fx, u, t), bil(lattice.fz, u, t), bil(lattice.fade, u, t)));
          }
        }
        for (let q = 0; q < n; q++) {
          for (let k = 0; k < n; k++) {
            const p0 = q * (n + 1) + k, p1 = p0 + n + 1;
            const va = grid[p0], vb = grid[p1], vc = grid[p0 + 1], vd = grid[p1 + 1];
            if (Math.max(attr[va * 4], attr[vb * 4], attr[vc * 4], attr[vd * 4]) < -0.2) continue;
            indices.push(va, vb, vc, vc, vb, vd);
          }
        }
        work += n * n;
      }
      if (++work > 60 || ground.spent()) { work = 0; yield; }
    }
  }

  const samples = new Float32Array(sampleCells.size * 2);
  let s = 0;
  for (const [x, z] of sampleCells.values()) { samples[s++] = x; samples[s++] = z - zRef; }

  return {
    position: new Float32Array(position),
    water: new Float32Array(attr),
    fade: new Float32Array(fade),
    indices: new Uint32Array(indices),
    samples,
    sampleArea: SAMPLE_CELL * SAMPLE_CELL,
    box,
  };
}
