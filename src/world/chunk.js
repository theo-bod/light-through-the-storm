import {laneD} from '../world/fieldPath.js';
// Builds the raw arrays for one streamed chunk. Runs in a worker; no three.js here.
import { smoothstep, lerp } from '../core/math.js';
import { hashFloat } from '../core/rng.js';
import {
  CHUNK_LEN, SUN_DIR_XZ, PORTAL_HALF_W, TERRAIN_HALF_W, GROUND_COLS, GROUND_ROWS, GROUND_ROW_STEP,
  GROUND_HALF_D, TREE, TREE_TYPES, TREE_STRIDE, TREE_CELL, OPENING_STRETCH,
} from './config.js';

const ROW_STEP = 2.5;
const NEAR_STRIP = 140;
const HALF_COLUMNS = [
  0, 1.6, 2.6, 3.1, 3.8, 4.6, 5.5, 6.6, 7.8, PORTAL_HALF_W, 10.4, 12, 13.8, 15.8, 18, 20.4, 23, 26, 29, 32.5, 36, 40, 44,
  48.5, 53, 58, 63.5, 69, 75, 81, 87.5, 94, 101, 108, 115.5, 123, 131, 139, 147.5, 156, 165, 174, 184, 194, 204.5,
  215, 226, 237.5, 249, 261, 273.5, 286, 299, 313, 328, 344, 362, 382, 404, 430, 460, 494, 532, 574, 620, 670, 724,
  782, 842, 906, 974, 1046, 1122, 1202, 1286, 1374, 1466, 1562, 1662, 1766, 1874, 1986, 2102, 2222, 2346, 2472,
  TERRAIN_HALF_W,
];
export const COLUMNS = [...HALF_COLUMNS.slice(1).reverse().map((v) => -v), ...HALF_COLUMNS,
    ...Array.from({length:289},(_,i)=>62+.041666666666666664*i).filter(x=>x!==63.5 && x!==69)
  ].sort((a,b)=>a-b);

let lightRoad=false;
export function setFastRoad(){
  if(lightRoad)return;
  lightRoad=true;
  const keep=COLUMNS.filter(x=>x<=62||x>=74||Math.round((x-62)*24)%2===0);
  COLUMNS.splice(0,COLUMNS.length,...keep);
}
if((globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true))setFastRoad();
const HORIZON_STEPS = [7, 14, 24, 36, 52, 72, 98, 130, 170, 220, 285, 365, 465, 590, 740];

// The planting of the opening shot, placed by hand: [z, metres from the line, kind, scale]. A broken line of
// poplars along the lane on the sun side, in ones, twos and threes so that no two shadows are alike, and a
// few standard trees in the far hedge. With the sun eight degrees up each throws a stripe sixty to a
// hundred metres long, back and across the crop toward the camera. All stand beyond the train, so none can
// ever come between the lens and the engine.
const P = 'poplar', O = 'oak';
export const OPENING_TREES = [[1562, -19.6, "oak", 0.983], [1569.0, -26.3, "oak", 0.56], [1580, -19.59, "oak", 0.865], [1594, -19.79, "oak", 1.068], [1597.0, -27.11, "oak", 0.83], [1635, -19.02, "poplar", 1.11], [1640.0, -27.4, "oak", 0.75], [1648, -19.74, "oak", 1.133], [1691, -20.59, "oak", 1.019], [1713, -19.59, "oak", 0.997], [1718.0, -27.92, "oak", 0.73], [1765, -21.35, "oak", 1.071], [1778, -18.91, "poplar", 0.803], [1783.0, -24.65, "oak", 0.84], [1792, -20.24, "oak", 0.913], [1836, -18.2, "oak", 1.025], [1842.0, -24.55, "oak", 0.66], [1864, -19.19, "oak", 1.095], [1881.0, -26.36, "oak", 0.68], [1902, -20.26, "poplar", 0.856], [1925.0, -27.24, "oak", 0.83], [1932, -18.15, "oak", 1.05], [1971.0, -27.75, "oak", 0.8], [1998, -20.37, "oak", 1.055], [2002.0, -27.24, "oak", 0.56], [2011, -17.66, "oak", 0.792], [2018.0, -26.83, "oak", 0.82], [2024, -16.71, "oak", 1.042], [2027.0, -27.39, "oak", 0.92], [2043, -16.82, "oak", 0.905], [2059, -18.49, "poplar", 0.93], [2063.0, -25.17, "oak", 0.78], [2072, -19.06, "oak", 1.017], [2077.0, -27.26, "oak", 0.73], [2095, -16.44, "oak", 0.966], [1556, 14.52, "scrub", 0.9], [1557, 15.21, "scrub", 0.632], [1558, 12.83, "scrub", 0.592], [1559, 14.68, "scrub", 0.43], [1560, 12.71, "scrub", 1.071], [1562, 14.31, "scrub", 1.002], [1563, 15.23, "scrub", 0.63], [1565, 12.86, "scrub", 0.673], [1566, 14.81, "scrub", 0.523], [1568, 12.83, "scrub", 0.971], [1569, 15.19, "scrub", 0.536], [1572, 13.81, "scrub", 0.889], [1573, 15.43, "scrub", 0.485], [1575, 13.79, "scrub", 0.818], [1576, 14.61, "scrub", 0.565], [1578, 12.68, "scrub", 0.913], [1579, 15.24, "scrub", 0.323], [1580, 13.44, "scrub", 0.58], [1583, 12.72, "scrub", 0.969], [1584, 15.46, "scrub", 0.39], [1585, 14.01, "scrub", 0.975], [1589, 13.47, "scrub", 0.789], [1592, 14.34, "scrub", 0.818], [1593, 14.97, "scrub", 0.545], [1594, 13.79, "scrub", 0.636], [1595, 15.22, "scrub", 0.637], [1596, 13.66, "scrub", 0.961], [1982, 13.39, "scrub", 0.919], [1983, 14.93, "scrub", 0.562], [1984, 14.07, "scrub", 0.94], [1985, 14.98, "scrub", 0.554], [1987, 12.66, "scrub", 0.554], [1990, 14.27, "scrub", 0.678], [1992, 13.8, "scrub", 0.594], [1993, 14.87, "scrub", 0.452], [1995, 13.3, "scrub", 0.99], [1998, 14.36, "scrub", 0.807], [1999, 15.04, "scrub", 0.623], [2002, 13.94, "scrub", 0.843], [2003, 14.64, "scrub", 0.575], [2015, 12.79, "scrub", 0.601], [2016, 14.73, "scrub", 0.619], [2017, 14.02, "scrub", 1.011], [2018, 14.55, "scrub", 0.453], [2021, 13.09, "scrub", 0.855], [2025, 14.01, "scrub", 1.015], [2028, 13.18, "scrub", 0.676], [2031, 14.11, "scrub", 0.636], [2032, 14.9, "scrub", 0.33], [2034, 13.62, "scrub", 0.987], [2037, 12.87, "scrub", 0.917], [2039, 14.01, "scrub", 0.763], [2041, 13.13, "scrub", 0.88], [2042, 14.74, "scrub", 0.509], [2045, 12.96, "scrub", 0.787], [2046, 15.43, "scrub", 0.342], [2048, 12.62, "scrub", 0.963], [2050, 13.38, "scrub", 0.848], [2051, 14.92, "scrub", 0.373], [2054, 13.92, "scrub", 0.544], [2057, 14.19, "scrub", 0.779], [2058, 14.66, "scrub", 0.537], [2060, 14.05, "scrub", 0.961], [2063, 12.71, "scrub", 0.809], [2064, 14.71, "scrub", 0.45], [2067, 13.35, "scrub", 0.531], [2070, 14.55, "scrub", 0.83], [2072, 12.68, "scrub", 0.804], [2073, 15.16, "scrub", 0.325], [2080, 13.64, "scrub", 1.006], [2081, 15.41, "scrub", 0.431], [2083, 14.25, "scrub", 0.988], [2084, 15.44, "scrub", 0.598], [2087, 14.12, "scrub", 0.869], [2088, 15.14, "scrub", 0.621], [2091, 14.31, "scrub", 0.905], [2092, 15.08, "scrub", 0.34], [2095, 12.69, "scrub", 0.632], [2098, 14.26, "scrub", 0.569], [1901, 118, "oak", 0.6], [1910, 123, "oak", 0.53]];

function rowsFor(world, z0, z1) {
  const rows = [];
  for (let z = z0; z <= z1 + 1e-6; z += ROW_STEP) rows.push({ z, cut: 0 });
  // A tunnel face gets two coincident rows: carved ground in front, the hill behind it.
  for (const seg of world.layout.inRange(z0 - 400, z1 + 400)) {
    if (seg.type !== 'tunnel') continue;
    const [a, b] = world.terrain.tunnelSpan(seg);
    for (const [pz, entering] of [[a, true], [b, false]]) {
      if (pz <= z0 || pz > z1) continue;
      rows.push({ z: pz - 0.02, cut: entering ? 1 : 2, sample: pz - 0.3 });
      rows.push({ z: pz + 0.02, cut: entering ? 2 : 1, sample: pz + 0.3, portalPair: true });
    }
  }
  rows.sort((p, q) => p.z - q.z);
  // Drop regular rows that sit almost on top of a portal row.
  return rows.filter((r) => r.cut || !rows.some((o) => o.cut && Math.abs(o.z - r.z) < 0.4));
}

function buildTerrain(world, z0, z1) {
  const { terrain, track } = world;
  const rows = rowsFor(world, z0, z1);
  const nc = COLUMNS.length;
  const nr = rows.length;
  // One ghost row on each side keeps normals continuous across chunk borders.
  const all = [{ z: z0 - ROW_STEP, cut: 0 }, ...rows, { z: z1 + ROW_STEP, cut: 0 }];
  const pts = new Float64Array(all.length * nc * 3);
  for (let j = 0; j < all.length; j++) {
    const row = all[j];
    const z = row.z;
    const zs = row.sample ?? z;
    const cx = track.X(z);
    for (let i = 0; i < nc; i++) {
      const x = cx + COLUMNS[i];
      const k = (j * nc + i) * 3;
      pts[k] = x; pts[k + 1] = terrain.height(x, zs); pts[k + 2] = z;
    }
  }

  const first=COLUMNS.indexOf(62),last=COLUMNS.indexOf(74),span=last-first+1;
  const cuts=lightRoad?15:30, strips=new Map();
  let count=nr*nc;
  for(let j=0;j<nr-1;j++){
    if(rows[j].z>=1545 && rows[j+1].z<=2110 && Math.abs(rows[j+1].z-rows[j].z-ROW_STEP)<1e-5){
      strips.set(j,count);
      count+=(cuts-1)*span;
    }
  }
  const position = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);
  const color = new Float32Array(count * 3);
  const weights = new Float32Array(count * 4);
  const extra = new Float32Array(count * 4);
  const furrows = new Float32Array(count * 2);
  const biomeRows = rows.map((r) => terrain.biomeAt(r.z));
  const out = { color: [0, 0, 0], w: [0, 0, 0, 0], e: [0, 0, 0, 0], f: [0, 0] };
  let minY = 1e9, maxY = -1e9;

  for (let j = 0; j < nr; j++) {
    const g = j + 1;
    // Never difference across a tunnel face.
    let jm = g - 1, jp = g + 1;
    if (all[g].cut) {
      if (all[g].portalPair) jm = g; else jp = g;
    }
    for (let i = 0; i < nc; i++) {
      const v = j * nc + i;
      const k = (g * nc + i) * 3;
      const x = pts[k], y = pts[k + 1], z = pts[k + 2];
      position[v * 3] = x; position[v * 3 + 1] = y; position[v * 3 + 2] = z - z0;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      const il = (g * nc + Math.max(0, i - 1)) * 3, ir = (g * nc + Math.min(nc - 1, i + 1)) * 3;
      const rm = (jm * nc + i) * 3, rp = (jp * nc + i) * 3;
      const ax = pts[rp] - pts[rm], ay = pts[rp + 1] - pts[rm + 1], az = pts[rp + 2] - pts[rm + 2];
      const bx = pts[ir] - pts[il], by = pts[ir + 1] - pts[il + 1], bz = pts[ir + 2] - pts[il + 2];
      let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      normal[v * 3] = nx; normal[v * 3 + 1] = ny; normal[v * 3 + 2] = nz;

      terrain.materialAt(x, z, y, Math.max(0.05, ny), COLUMNS[i], biomeRows[j], out);
      color.set(out.color, v * 3);
      weights.set(out.w, v * 4);
      extra[v * 4] = out.e[0]; extra[v * 4 + 1] = out.e[1]; extra[v * 4 + 2] = out.e[2];
      furrows[v * 2] = out.f[0]; furrows[v * 2 + 1] = out.f[1];
    }
  }

  // Horizon toward the sun: the tangent of the highest skyline angle. The shader compares it with the
  // sun's elevation, which gives kilometre-long hill shadows that lengthen as the sun sets.
  const LAT = 2;
  const latRows = [];
  for (let j = 0; j < nr; j += LAT) latRows.push(j);
  if (latRows[latRows.length - 1] !== nr - 1) latRows.push(nr - 1);
  const horizon = latRows.map((j) => {
    const line = new Float32Array(nc);
    for (let i = 0; i < nc; i++) {
      const v = j * nc + i;
      const x = position[v * 3], y = position[v * 3 + 1], z = position[v * 3 + 2] + z0;
      let best = -0.2;
      for (const t of HORIZON_STEPS) {
        const h = terrain.naturalRaw(x + SUN_DIR_XZ[0] * t, z + SUN_DIR_XZ[1] * t, false);
        const slope = (h - y - 2.2) / t;
        if (slope > best) best = slope;
      }
      line[i] = best;
    }
    return line;
  });
  for (let a = 0; a < latRows.length - 1; a++) {
    const j0 = latRows[a], j1 = latRows[a + 1];
    for (let j = j0; j <= j1; j++) {
      const t = (j - j0) / (j1 - j0 || 1);
      for (let i = 0; i < nc; i++) extra[(j * nc + i) * 4 + 3] = lerp(horizon[a][i], horizon[a + 1][i], t);
    }
  }

  const vid=(j,k,i)=>k===0?j*nc+i:k===cuts?(j+1)*nc+i:strips.get(j)+(k-1)*span+i-first;
  const sample={depth:-.04};
  for(const [j,start] of strips){
    for(let k=0;k<=cuts;k++){
      const t=k/cuts,z=rows[j].z+t*ROW_STEP, cx=track.X(z);
      for(let i=first;i<=last;i++){
        const a=j*nc+i,b=a+nc,v=vid(j,k,i);
        if(k>0 && k<cuts){
          for(const [arr,size] of [[color,3],[weights,4],[extra,4],[furrows,2],[normal,3]]){
            for(let c=0;c<size;c++)arr[v*size+c]=lerp(arr[a*size+c],arr[b*size+c],t);
          }
        }
        const seam=i===first||i===last;
        const x=seam?lerp(position[3*a],position[3*b],t):cx+COLUMNS[i];
        sample.depth=-.04;
        const y=seam?lerp(position[3*a+1],position[3*b+1],t):terrain.height(x,z,true,sample);
        position[3*v]=x;position[3*v+1]=y;position[3*v+2]=z-z0;
        minY=Math.min(minY,y);maxY=Math.max(maxY,y);
        // Drilled field rows vanish here. Negative direction stores signed head in metres.
        if(!seam && sample.depth>-.04)furrows[2*v+1]=-(.04+sample.depth);
        else if(!seam && Math.abs(COLUMNS[i]-laneD(z))<1.53)furrows[2*v+1]=0;
      }
    }
  }
  for(const [j] of strips){
    for(let k=0;k<=cuts;k++){
      if(k===cuts && strips.has(j+1))continue;
      for(let i=first+1;i<last;i++){
        const v=vid(j,k,i)*3,l=v-3,r=v+3;
        const m=3*(k?vid(j,k-1,i):strips.has(j-1)?vid(j-1,cuts-1,i):vid(j,k,i));
        const p=3*vid(j,Math.min(k+1,cuts),i);
        const gx=(position[r+1]-position[l+1])/(position[r]-position[l]);
        const gz=(position[p+1]-position[m+1]-gx*(position[p]-position[m]))/(position[p+2]-position[m+2]);
        const len=Math.hypot(gx,1,gz);
        normal[v]=-gx/len;normal[v+1]=1/len;normal[v+2]=-gz/len;
      }
    }
  }
  // Three index ranges: far left wing, the near strip (which casts shadows), far right wing.
  const nearA = COLUMNS.findIndex((d) => d >= -NEAR_STRIP);
  let nearB = nc - 1;
  while (COLUMNS[nearB] > NEAR_STRIP) nearB--;
  const parts = [[0, nearA], [nearA, nearB], [nearB, nc - 1]].map(([from, to]) => {
    const detailed=from<=first && to>=last;
    const indices=new Uint32Array(((nr-1)*(to-from)+(detailed?strips.size*(cuts-1)*(span-1):0))*6);
    const box = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9];
    let n = 0;
    for (let j = 0; j < nr - 1; j++) {
      const isFace = rows[j + 1].portalPair;
      for (let i = from; i < to; i++) {
        if (isFace && COLUMNS[i] >= -PORTAL_HALF_W - 0.01 && COLUMNS[i + 1] <= PORTAL_HALF_W + 0.01) continue;
        if(detailed && i>=first && i<last && strips.has(j)){
          for(let k=0;k<cuts;k++){
            const l=vid(j,k,i),h=vid(j,k+1,i);
            indices[n++]=l;indices[n++]=h;indices[n++]=l+1;
            indices[n++]=l+1;indices[n++]=h;indices[n++]=h+1;
          }
          continue;
        }
        const a = j * nc + i, b = a + nc, c = a + 1, d = b + 1;
        indices[n++] = a; indices[n++] = b; indices[n++] = c;
        indices[n++] = c; indices[n++] = b; indices[n++] = d;
      }
    }
    for (let j = 0; j < nr; j++) {
      for (let i = from; i <= to; i++) {
        const k = (j * nc + i) * 3;
        for (let axis = 0; axis < 3; axis++) {
          box[axis] = Math.min(box[axis], position[k + axis]);
          box[axis + 3] = Math.max(box[axis + 3], position[k + axis]);
        }
      }
    }
    if(detailed && strips.size){box[1]=minY;box[4]=maxY;}
    return { indices: indices.slice(0, n), box };
  });
  /** Baked skyline tangent at any (d, z) in the chunk, for things that grow on the ground. */
  const rowZ = rows.map((r) => r.z);
  function horizonAt(d, z) {
    let j = Math.min(nr - 2, Math.max(0, Math.floor((z - z0) / ROW_STEP)));
    while (j > 0 && rowZ[j] > z) j--;
    while (j < nr - 2 && rowZ[j + 1] < z) j++;
    let lo = 0, hi = nc - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (COLUMNS[m] <= d) lo = m; else hi = m; }
    const tx = Math.min(1, Math.max(0, (d - COLUMNS[lo]) / (COLUMNS[hi] - COLUMNS[lo] || 1)));
    const tz = Math.min(1, Math.max(0, (z - rowZ[j]) / (rowZ[j + 1] - rowZ[j] || 1)));
    const at = (r, c) => extra[(r * nc + c) * 4 + 3];
    return lerp(lerp(at(j, lo), at(j, hi), tx), lerp(at(j + 1, lo), at(j + 1, hi), tx), tz);
  }
  return { mesh: { position, normal, color, weights, extra, furrows, parts, minY, maxY, baseRows:nr, laneRows:Array.from(strips), first, last, cuts }, horizonAt };
}

/** Height, crop masks and colour on a regular strip along the line, read by the grass and wheat shaders. */
function buildGround(world, z0, horizonAt) {
  const { terrain, track } = world;
  const data = new Float32Array(GROUND_COLS * GROUND_ROWS * 4);   // height, wheat, grass, fieldKind + tint
  const albedo = new Float32Array(GROUND_COLS * GROUND_ROWS * 4); // ground rgb (linear), baked horizon tangent
  const out = { color: [0, 0, 0], w: [0, 0, 0, 0], e: [0, 0, 0, 0] };
  const step = (2 * GROUND_HALF_D) / (GROUND_COLS - 1);
  // Heights first, with one ghost row each side, so every sample gets its true slope.
  const heights = new Float64Array(GROUND_COLS * (GROUND_ROWS + 2));
  for (let j = -1; j <= GROUND_ROWS; j++) {
    const z = z0 + j * GROUND_ROW_STEP;
    const cx = track.X(z);
    for (let i = 0; i < GROUND_COLS; i++) heights[(j + 1) * GROUND_COLS + i] = terrain.height(cx - GROUND_HALF_D + i * step, z);
  }
  for (let j = 0; j < GROUND_ROWS; j++) {
    const z = z0 + j * GROUND_ROW_STEP;
    const cx = track.X(z);
    const drift = track.slopeX(z);
    const biome = terrain.biomeAt(z);
    const state = terrain.lineStateAt(z);
    for (let i = 0; i < GROUND_COLS; i++) {
      const d = -GROUND_HALF_D + i * step;
      const x = cx + d;
      const row = (j + 1) * GROUND_COLS;
      const h = heights[row + i];
      const il = Math.max(0, i - 1), ir = Math.min(GROUND_COLS - 1, i + 1);
      const gx = (heights[row + ir] - heights[row + il]) / ((ir - il) * step);
      // Rows follow the curving line, so take the sideways drift back out of the along-line difference.
      const gz = (heights[row + GROUND_COLS + i] - heights[row - GROUND_COLS + i]) / (2 * GROUND_ROW_STEP) - gx * drift;
      const forest = terrain.materialAt(x, z, h, 1 / Math.sqrt(1 + gx * gx + gz * gz), d, biome, out);
      let wheat = out.w[1];
      let grass = out.w[0];
      const level = terrain.waterLevelAt(x, z);
      if (level !== null && h < level + 0.3) { wheat = 0; grass = 0; }
      if (Math.abs(d) < 3.4 && !state.tunnel && !state.bridge) { wheat = 0; grass = 0; }
      // Thin ground cover survives under trees; tall crops do not.
      grass = Math.max(grass, forest * 0.22) * (1 - out.e[2]);
      wheat *= (1 - out.e[2]) * (1 - smoothstep(0.1, 0.45, forest));
      const o = (j * GROUND_COLS + i) * 4;
      const fld = terrain.fieldAt(x, z);
      data[o] = h; data[o + 1] = wheat; data[o + 2] = grass; data[o + 3] = fld.kind + Math.min(0.99, fld.tint);
      albedo[o] = out.color[0]; albedo[o + 1] = out.color[1]; albedo[o + 2] = out.color[2];
      albedo[o + 3] = horizonAt(d, z);
    }
  }
  return { data, albedo };
}

function buildTrees(world, z0, z1) {
  const { terrain, track, noise } = world;
  const list = [];
  const chunkIndex = Math.round(z0 / CHUNK_LEN);
  const biomeCache = new Map();
  const biomeAt = (z) => {
    const key = Math.floor(z / 20);
    let b = biomeCache.get(key);
    if (!b) { b = terrain.biomeAt(key * 20 + 10); biomeCache.set(key, b); }
    return b;
  };
  const bridges = [];
  const lakes = [];
  for (const s of world.layout.inRange(z0 - 500, z1 + 500)) {
    if (s.type === 'viaduct' || s.type === 'river') bridges.push(terrain.bridgeSpan(s));
    else if (s.type === 'lake') lakes.push(terrain.features(s));
  }
  /** The composed parcels of the opening: nothing grows there by chance. */
  const inOpeningField = (z, d) => z > OPENING_STRETCH.z0 && z < OPENING_STRETCH.z1 && d > OPENING_STRETCH.near && d < OPENING_STRETCH.far;

  /** Between the carriage and the water only low growth, so the lake is seen from the line. */
  const lakeView = (z, d) => lakes.some((f) => {
    const sd = f.side * d;
    return sd > 9 && sd < f.offset - 0.6 * f.rx && Math.abs(z - f.cz) < 0.9 * f.rz;
  });

  function blocked(x, z, h, d) {
    const ad = Math.abs(terrain.perpendicularD(x, z));
    if (ad < 8.4) {
      // Under a high bridge deck low trees may grow beneath the line, and the hill over a tunnel is just hill.
      const under = bridges.some(([a, b]) => z > a + 4 && z < b - 4);
      const buried = !under && terrain.lineStateAt(z).tunnel;
      if (!buried && (!under || track.Y(z) - h < 15 || ad < 6)) return true;
    }
    const level = terrain.waterLevelAt(x, z);
    if (level !== null && h < level + 0.25) return true;
    const town = terrain.townInfluence(x, z);
    if (town) {
      const p = town.plan;
      if (Math.abs(z - p.zc) < 64 && Math.abs(d) < 18) return true;
      for (const s of p.streets) if (z > s.z0 - 2 && z < s.z1 + 2 && Math.abs(d - s.d) < s.width / 2 + 1.8) return true;
      for (const l of p.lanes) if (Math.abs(z - l.z) < l.width / 2 + 1.8 && d > Math.min(l.d0, l.d1) && d < Math.max(l.d0, l.d1)) return true;
      for (const house of p.houses) if (Math.hypot(d - house.d, z - house.z) < house.radius + 1) return true;
      if (Math.hypot(d - p.church.d, z - p.church.z) < 17) return true;
    }
    return false;
  }

  function add(x, h, z, d, type, scale, key) {
    if(z>1620&&z<2710){
      const steppe=smoothstep(1620,1710,z)*smoothstep(2710,2320,z);
      if(hashFloat(key,36)<steppe*.65)return;
      scale*=1-.49*steppe;
    }
    // The lineside fence runs about ten metres out: no bush grows through it.
    if (type === TREE.BUSH && Math.abs(d) < 14.6) return;
    if (z>1545 && z<2110 && Math.abs(x-track.X(z)-68)<(type===TREE.BUSH?38:63)) return;
    if (type !== TREE.BUSH && lakeView(z, d)) {
      if (hashFloat(key, 4) > 0.2) return;
      type = TREE.BUSH;
      scale *= 0.8;
    }
    list.push({
      x, y: h - 0.12, z, d, type, scale,
      yaw: hashFloat(key, 1) * Math.PI * 2, tint: hashFloat(key, 2), seed: hashFloat(key, 3),
    });
  }

  // Woodland and scattered trees on jittered grids that get coarser with distance from the line.
  const bands = [
    { min: 0, max: 330, step: 6.4, boost: 1 },
    { min: 330, max: 1000, step: 11, boost: 1.28 },
    { min: 1000, max: 2150, step: 19, boost: 1.75 },
  ];
  bands.forEach((band, bi) => {
    for (const sign of [-1, 1]) {
      const nz = Math.ceil(CHUNK_LEN / band.step);
      const nd = Math.ceil((band.max - band.min) / band.step);
      for (let iz = 0; iz < nz; iz++) {
        for (let id = 0; id < nd; id++) {
          const key = ((chunkIndex * 100003) ^ (bi * 7919) ^ (sign * 104729) ^ (iz * 1201 + id)) | 0;
          const z = z0 + (iz + 0.1 + 0.8 * hashFloat(key, 5)) * (CHUNK_LEN / nz);
          const d = sign * (band.min + (id + 0.1 + 0.8 * hashFloat(key, 6)) * band.step);
          const x = track.X(z) + d;
          const h = terrain.height(x, z, false);
          const e = band.step * 0.5;
          const slope = Math.hypot(terrain.height(x + e, z, false) - h, terrain.height(x, z + e, false) - h) / e;
          const biome = biomeAt(z);
          const forest = terrain.forestAt(x, z, h, slope, d, biome);
          const roll = hashFloat(key, 7);
          const lone = bi === 0 && roll > 0.9945;
          if (roll > forest * 0.96 && !lone) continue;
          if (blocked(x, z, h, d) || inOpeningField(z, d)) continue;
          const species = noise.noise2(x / 170 + 7, z / 170 - 3) + (hashFloat(key, 8) - 0.5) * 0.55;
          const conifer = Math.max(biome.pine, biome.tunnel * 0.6, smoothstep(450, 800, Math.abs(d)) * 0.75);
          let type;
          if (hashFloat(key, 9) < conifer * 0.9) type = species > -0.05 ? TREE.SPRUCE : TREE.PINE;
          else if (species > 0.34) type = TREE.SPRUCE;
          else if (species < -0.44) type = TREE.POPLAR;
          else type = TREE.OAK;
          if (bi === 0 && forest < 0.55 && hashFloat(key, 10) < 0.2) type = TREE.BUSH;
          if (lone) type = hashFloat(key, 11) < 0.7 ? TREE.OAK : TREE.POPLAR;
          let scale = lerp(0.68, 1.25, hashFloat(key, 12)) * band.boost;
          if (forest > 0.75 && biome.pine > 0.5) scale *= 1.08;
          add(x, h, z, d, type, scale, key);
          // Understorey along forest edges closes the gap between trunks and ground.
          if (bi === 0 && forest > 0.35 && Math.abs(d) < 120 && hashFloat(key, 13) < 0.22) {
            const bx = x + (hashFloat(key, 14) - 0.5) * 5, bz = z + (hashFloat(key, 15) - 0.5) * 5;
            const bh = terrain.height(bx, bz, false);
            if (bz >= z0 && bz < z1 && !blocked(bx, bz, bh, bx - track.X(bz))) add(bx, bh, bz, bx - track.X(bz), TREE.BUSH, lerp(0.6, 1.1, hashFloat(key, 16)), key ^ 55);
          }
        }
      }
    }
  });

  // Scrub on the open sides of the viaduct valley and the fells: gorse, hawthorn and bracken in clumps,
  // thick in some folds of the ground and missing from the next.
  const SCRUB = 12;
  for (let z = z0 + SCRUB * 0.5; z < z1; z += SCRUB) {
    const biome = biomeAt(z);
    if (Math.max(biome.viaduct, biome.tunnel * 0.5) < 0.35) continue;
    for (let off = -520; off <= 520 && list.length < 5300; off += SCRUB) {
      const key = (Math.round(z * 1.9) * 6151 + Math.round(off * 1.3) * 389) | 0;
      const cz = z + (hashFloat(key, 51) - 0.5) * SCRUB;
      const d = off + (hashFloat(key, 52) - 0.5) * SCRUB;
      if (Math.abs(d) < 22) continue;
      const cx = track.X(cz) + d;
      if (noise.noise2(cx / 57 - 11, cz / 57 + 3) < 0.03 || hashFloat(key, 53) > 0.7) continue;
      const size = 2 + Math.floor(hashFloat(key, 54) * 5);
      for (let i = 0; i < size; i++) {
        const x = cx + (hashFloat(key, 60 + i) - 0.5) * 8, at = cz + (hashFloat(key, 70 + i) - 0.5) * 8;
        if (at < z0 || at >= z1) continue;
        const h = terrain.height(x, at, false);
        const dd = x - track.X(at);
        if (blocked(x, at, h, dd)) continue;
        add(x, h, at, dd, TREE.BUSH, lerp(0.55, 1.45, hashFloat(key, 80 + i) * hashFloat(key, 90 + i) + 0.2), key ^ (i * 977));
      }
    }
  }

  // Hedgerows follow field boundaries, with the odd standard tree.
  const HS = 2.7;
  for (let z = z0 + HS * 0.5; z < z1; z += HS) {
    const biome = biomeAt(z);
    if (biome.pine > 0.5 || biome.tunnel > 0.5) continue;
    const cx = track.X(z);
    for (let d = -300; d <= 300; d += HS) {
      if (Math.abs(d) < 12) continue;
      const key = (Math.round(z * 3.7) * 7717 + Math.round(d * 2.3)) | 0;
      const jx = cx + d + (hashFloat(key, 21) - 0.5) * 1.5;
      const jz = z + (hashFloat(key, 22) - 0.5) * 1.5;
      if (jz < z0 || jz >= z1) continue;
      const f = terrain.fieldAt(jx, jz);
      if (!f.hedge || f.track || f.edge > 1.7) continue;
      if (hashFloat(key, 23) > 0.86) continue;
      const h = terrain.height(jx, jz, false);
      const dd = jx - track.X(jz);
      if (inOpeningField(jz,dd) && Math.abs(dd-68)<55) continue; if (blocked(jx, jz, h, dd) || terrain.townInfluence(jx, jz)) continue;
      const slope = Math.abs(terrain.height(jx + 3, jz, false) - h) / 3;
      if (slope > 0.4) continue;
      const roll = hashFloat(key, 24);
      if (roll < 0.045) add(jx, h, jz, dd, TREE.OAK, lerp(0.62, 1.05, hashFloat(key, 25)), key);
      else add(jx, h, jz, dd, TREE.BUSH, lerp(0.74, 1.3, hashFloat(key, 25)), key);
    }
  }

  // The composed opening (see OPENING_TREES). Placed straight into the list: these are meant to stand
  // between the line and the lake. The seed picks the prototype within the species (see SPECIES_PROTOS).
  for (let i = 0; i < OPENING_TREES.length; i++) {
    const [z, d, kind, scale] = OPENING_TREES[i];
    if (z < z0 || z >= z1) continue;
    const x = track.X(z) + d;
    const key = 90001 + i;
    list.push({
      x, y: terrain.height(x, z, false) - 0.12, z, d, type: kind==='scrub'?TREE.BUSH:kind===O?TREE.OAK:TREE.POPLAR, scale,
      yaw: z===1787?.08:hashFloat(key, 1)*Math.PI*2, tint: 0.25 + 0.6 * hashFloat(key, 2), seed: z===1787?.01045:hashFloat(key,3),
    });
  }

  // Along the near side of the line, where a ruled fence used to run: ragged clumps of thorn, bracken and
  // bramble, bunched in places and missing for long stretches, so they slide past each other as the camera
  // moves. Not by the opening shot, by towns, nor at the mouths of tunnels and bridges.
  for (let z = z0 + 1.6; z < z1; z += 3.2) {
    if (z > OPENING_STRETCH.z0 - 20 && z < OPENING_STRETCH.z1 + 20) continue;
    const biome = biomeAt(z);
    if (biome.town > 0.1 || biome.tunnel > 0.15 || biome.viaduct > 0.4) continue;
    if (noise.noise2(z / 31 + 4.7, 0.37) + 0.35 * noise.noise2(z / 11, 8.1) < 0.2) continue;
    const key = (Math.round(z * 7.3) * 4099) | 0;
    const count = 1 + Math.floor(hashFloat(key, 91) * 3);
    for (let i = 0; i < count; i++) {
      const d = -(8.6 + hashFloat(key, 92 + i) * hashFloat(key, 96 + i) * 11);
      const at = z + (hashFloat(key, 100 + i) - 0.5) * 3.4;
      if (at < z0 || at >= z1) continue;
      const x = track.X(at) + d;
      const h = terrain.height(x, at, false);
      const level = terrain.waterLevelAt(x, at);
      if ((level !== null && h < level + 0.3) || terrain.lineStateAt(at).tunnel || terrain.lineStateAt(at).bridge) continue;
      if (h - track.Y(at) > 1.6) continue;
      list.push({
        x, y: h - 0.12, z: at, d, type: TREE.BUSH, scale: 0.2 + 0.3 * hashFloat(key, 104 + i),
        yaw: hashFloat(key, 108 + i) * 6.283, tint: hashFloat(key, 112 + i), seed: hashFloat(key, 116 + i),
      });
    }
  }

  // Under the viaduct the river banks are thick with alder and willow scrub.
  for (const seg of world.layout.inRange(z0 - 700, z1 + 700)) {
    if (seg.type !== 'viaduct') continue;
    const f = terrain.features(seg);
    for (let i = 0; i < 1500; i++) {
      const key = (seg.index * 49979687 + i) | 0;
      const x = f.xv + (hashFloat(key, 36) - 0.5) * 880;
      const bank = hashFloat(key, 37) < 0.5 ? -1 : 1;
      const z = terrain.valleyRiverZ(seg, f, x) + bank * (9 + hashFloat(key, 38) * hashFloat(key, 39) * 20);
      if (z < z0 || z >= z1 || list.length >= 5600) continue;
      if (noise.noise2(x / 41 - 7, z / 41 + 5) < -0.05) continue;
      const h = terrain.height(x, z, false);
      const d = x - track.X(z);
      if (blocked(x, z, h, d)) continue;
      add(x, h, z, d, TREE.BUSH, lerp(0.55, 1.35, hashFloat(key, 40)), key);
    }
  }

  // Waterside growth: willowy clumps and poplar stands along banks.
  for (const seg of world.layout.inRange(z0 - 500, z1 + 500)) {
    if (seg.type !== 'river' && seg.type !== 'lake') continue;
    const f = terrain.features(seg);
    for (let i = 0; i < 900; i++) {
      const key = (seg.index * 15485863 + i) | 0;
      let x, z;
      if (seg.type === 'river') {
        x = f.xr + (hashFloat(key, 31) - 0.5) * 760;
        const side = hashFloat(key, 32) < 0.5 ? -1 : 1;
        z = terrain.riverZ(seg, f, x) + side * (terrain.riverWidth(seg, f, x) + 3 + hashFloat(key, 33) * 12);
      } else {
        const a = hashFloat(key, 31) * Math.PI * 2;
        const q = 1.1 + hashFloat(key, 32) * 0.32;
        x = f.cx + Math.cos(a) * f.rx * q; z = f.cz + Math.sin(a) * f.rz * q;
      }
      if (z < z0 || z >= z1) continue;
      if (noise.noise2(x / 55 + 19, z / 55) < 0.08) continue;
      const h = terrain.height(x, z, false);
      const d = x - track.X(z);
      if (Math.abs(d) < 22 || blocked(x, z, h, d)) continue;
      const roll = hashFloat(key, 34);
      const type = roll < 0.38 ? TREE.BUSH : roll < 0.66 ? TREE.OAK : roll < 0.82 ? TREE.POPLAR : TREE.SPRUCE;
      add(x, h, z, d, type, lerp(0.6, 1.1, hashFloat(key, 35)), key);
    }
  }

  // Gardens and churchyard trees in the towns.
  for (const seg of world.layout.inRange(z0 - 300, z1 + 300)) {
    if (seg.type !== 'town') continue;
    const plan = terrain.features(seg).plan;
    for (let i = 0; i < 260; i++) {
      const key = (seg.index * 32452843 + i) | 0;
      const d = (hashFloat(key, 41) - 0.5) * 340;
      const z = plan.zc + (hashFloat(key, 42) - 0.5) * 430;
      if (z < z0 || z >= z1) continue;
      const x = track.X(z) + d;
      const h = terrain.height(x, z, false);
      if (blocked(x, z, h, d)) continue;
      const roll = hashFloat(key, 43);
      add(x, h, z, d, roll < 0.45 ? TREE.OAK : roll < 0.62 ? TREE.POPLAR : TREE.BUSH, lerp(0.5, 0.95, hashFloat(key, 44)), key);
    }
  }

  /** Skyline toward the sun as seen from the crown, so woods in a hill's shadow go dark together. */
  function crownHorizon(t) {
    const y = t.y + 6.5 * t.scale;
    let best = -0.2;
    for (let i = 1; i < HORIZON_STEPS.length; i++) {
      const dist = HORIZON_STEPS[i];
      const h = terrain.naturalRaw(t.x + SUN_DIR_XZ[0] * dist, t.z + SUN_DIR_XZ[1] * dist, false);
      best = Math.max(best, (h - y) / dist);
    }
    return best;
  }

  // Group by cell and species so the renderer can cull and copy whole runs at once.
  const cells = new Map();
  for (const t of list) {
    const key = `${Math.floor((t.d + TERRAIN_HALF_W) / TREE_CELL)}_${Math.floor((t.z - z0) / TREE_CELL)}`;
    let c = cells.get(key);
    if (!c) { c = { items: Array.from({ length: TREE_TYPES }, () => []) }; cells.set(key, c); }
    c.items[t.type].push(t);
  }
  const data = new Float32Array(list.length * TREE_STRIDE);
  const out = [];
  let w = 0;
  for (const c of cells.values()) {
    const box = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9];
    const ranges = [];
    for (let type = 0; type < TREE_TYPES; type++) {
      ranges.push(w, c.items[type].length);
      for (const t of c.items[type]) {
        data.set([t.x, t.y, t.z - z0, t.scale, t.yaw, t.tint, t.seed, crownHorizon(t)], w * TREE_STRIDE);
        w++;
        box[0] = Math.min(box[0], t.x); box[1] = Math.min(box[1], t.y); box[2] = Math.min(box[2], t.z - z0);
        box[3] = Math.max(box[3], t.x); box[4] = Math.max(box[4], t.y); box[5] = Math.max(box[5], t.z - z0);
      }
    }
    out.push({ box, ranges });
  }
  return { cells: out, data };
}

export function buildChunk(world, index) {
  const z0 = index * CHUNK_LEN;
  const z1 = z0 + CHUNK_LEN;
  world.layout.ensure(z1 + 900);
  const { mesh: terrain, horizonAt } = buildTerrain(world, z0, z1);
  const ground = buildGround(world, z0, horizonAt);
  const trees = buildTrees(world, z0, z1);
  return { index, z0, terrain, ground, trees };
}

/** Water surface mesh for a lake, river or valley segment. Vertices are relative to the segment centre in z. */
export function buildWater(world, segIndex) {
  const { terrain, layout } = world;
  while (layout.segments.length <= segIndex) layout.ensure(layout.segments[layout.segments.length - 1]?.z1 + 1 || 0);
  const seg = layout.segments[segIndex];
  const f = terrain.features(seg);
  const zRef = seg.zc;
  const verts = [], depth = [], flow = [];
  const indices = [];

  function grid(nu, nv, at, accept) {
    const base = verts.length / 3;
    const dd = [];
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        const [x, z, fx, fz] = at(i, j);
        const h = terrain.height(x, z);
        verts.push(x, f.level, z - zRef);
        depth.push(f.level - h);
        dd.push(f.level - h);
        flow.push(fx, fz);
      }
    }
    const row = nu + 1;
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        const a = j * row + i, b = a + row, c = a + 1, d = b + 1;
        if (Math.max(dd[a], dd[b], dd[c], dd[d]) < -0.45) continue;
        if (accept && !accept(verts[(base + a) * 3], verts[(base + a) * 3 + 2] + zRef)) continue;
        indices.push(base + a, base + b, base + c, base + c, base + b, base + d);
      }
    }
  }

  if (seg.type === 'lake') {
    const x0 = f.cx - f.rx * 1.45, x1 = f.cx + f.rx * 1.45;
    const z0 = f.cz - f.rz * 1.45, z1 = f.cz + f.rz * 1.45;
    const nu = Math.ceil((x1 - x0) / 4), nv = Math.ceil((z1 - z0) / 4);
    grid(nu, nv, (i, j) => [x0 + ((x1 - x0) * i) / nu, z0 + ((z1 - z0) * j) / nv, 0.25, 0.1], (x, z) => terrain.lakeQ(f, x, z) < 1.14);
  } else if (seg.type === 'river') {
    const reach = 1080;
    const nu = Math.ceil((reach * 2) / 5);
    grid(nu, 12, (i, j) => {
      const x = f.xr - reach + (reach * 2 * i) / nu;
      const half = terrain.riverWidth(seg, f, x) + 8;
      const sl = terrain.riverSlope(seg, f, x);
      const z = terrain.riverZ(seg, f, x) + ((j / 12) * 2 - 1) * half * Math.sqrt(1 + sl * sl);
      const l = Math.hypot(1, sl);
      return [x, z, 1 / l, sl / l];
    });
  } else if (seg.type === 'viaduct') {
    const reach = 1150;
    const nu = Math.ceil((reach * 2) / 6);
    grid(nu, 8, (i, j) => {
      const x = f.xv - reach + (reach * 2 * i) / nu;
      const z = terrain.valleyRiverZ(seg, f, x) + ((j / 8) * 2 - 1) * 17;
      const sl = (terrain.valleyRiverZ(seg, f, x + 3) - terrain.valleyRiverZ(seg, f, x - 3)) / 6;
      const l = Math.hypot(1, sl);
      return [x, z, 1 / l, sl / l];
    });
  } else {
    return null;
  }
  return {
    segIndex, zRef, level: f.level, type: seg.type,
    position: new Float32Array(verts), depth: new Float32Array(depth), flow: new Float32Array(flow),
    indices: new Uint32Array(indices),
  };
}
