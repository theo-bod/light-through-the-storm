// Grows the tree prototypes. Each prototype is described once as tubes (trunk and limbs) and foliage
// cards, then emitted as three meshes: near (separate bark and leaf geometry), mid (one merged mesh with
// fewer, larger cards) and a light caster used only by the closest shadow cascade.
import * as THREE from 'three/webgpu';
import { mulberry32 } from '../core/rng.js';
import { LEAF, leafRect } from './textures.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);

class Geo {
  constructor() { this.pos = []; this.nor = []; this.uv = []; this.data = []; this.col = []; this.idx = []; this.n = 0; }
  vert(p, n, u, v, d, c) {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.data.push(d[0], d[1], d[2], d[3]);
    this.col.push(c[0], c[1], c[2]);
    return this.n++;
  }
  tri(a, b, c) { this.idx.push(a, b, c); }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aData', new THREE.Float32BufferAttribute(this.data, 4));
    g.setAttribute('aColor', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.n > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    return g;
  }
  get triangles() { return this.idx.length / 3; }
}

// ------------------------------------------------------------------ emitters
const _t = V(), _a = V(), _b = V(), _n = V();

/** Swept tube along a polyline. `bark` = {strip, color(y)->[r,g,b], atlas:bool, ao(y)} */
function emitTube(geo, tube, sides, bark, atlas) {
  const { pts, radii } = tube;
  let frame = null;
  let length = 0;
  const rings = [];
  const rect = leafRect(LEAF.BARK);
  // One wrap around the trunk uses a 256 px strip, so one 1024 px repeat along it spans four circumferences.
  const vSpan = Math.max(0.9, Math.PI * 2 * (radii[0] * 0.8) * 4);
  for (let i = 0; i < pts.length; i++) {
    _t.copy(pts[Math.min(pts.length - 1, i + 1)]).sub(pts[Math.max(0, i - 1)]).normalize();
    if (!frame) {
      frame = V(1, 0, 0);
      if (Math.abs(_t.x) > 0.9) frame.set(0, 0, 1);
    }
    frame.addScaledVector(_t, -frame.dot(_t)).normalize();
    const side = V().crossVectors(_t, frame).normalize();
    if (i > 0) length += pts[i].distanceTo(pts[i - 1]);
    const ring = [];
    const col = bark.color(pts[i].y, tube);
    const ao = bark.ao ? bark.ao(pts[i].y, tube) : 1;
    for (let k = 0; k <= sides; k++) {
      const ang = (k / sides) * Math.PI * 2;
      const dir = V().addScaledVector(frame, Math.cos(ang)).addScaledVector(side, Math.sin(ang));
      const oldWood=bark.strip===BARK.OAK&&radii[0]>.085;
      const flutes=oldWood?(.045*Math.cos(5*ang+length*.33)+.025*Math.sin(3*ang-length*.65)+.097*Math.cos(7*ang)*Math.exp(-length*1.7)):0;
      const p=V().copy(pts[i]).addScaledVector(dir,radii[i]*(1+flutes));
      let u, v;
      if (atlas) {
        u = rect[0] + (rect[2] - rect[0]) * (k / sides) * 0.5;
        v = rect[1] + (rect[3] - rect[1]) * Math.min(1, (length / 14));
      } else {
        u = (tube.strip ?? bark.strip) * 0.25 + (k / sides) * 0.25;
        v = length / vSpan;
      }
      // A second set of metre coordinates leaves the atlas UVs available for the far views.
      const useScan=!atlas && (bark.strip===BARK.OAK || bark.strip===BARK.BIRCH);
      const wraps=Math.max(1,Math.round(radii[Math.min(2,radii.length-1)]*6.28));
      const U=useScan?2+wraps*k/sides+.025*Math.sin(length*2.7+ang*3):0;
      const T=length*(tube.level===0?.89:1.12)+pts[0].y*.451;
      ring.push(geo.vert(p,dir,u,v,[ao,U,T,1],col));
    }
    rings.push(ring);
  }
  for (let i = 0; i < rings.length - 1; i++) {
    for (let k = 0; k < sides; k++) {
      const a = rings[i][k], b = rings[i][k + 1], c = rings[i + 1][k], d = rings[i + 1][k + 1];
      geo.tri(a, b, c);
      geo.tri(b, d, c);
    }
  }
}

/** Soft canopy normal: points out of the whole crown and out of its own clump, never along the card. */
function crownNormal(p, crown, clumpC, faceN, out = V()) {
  _a.set((p.x - crown.c.x) / crown.r.x, (p.y - crown.c.y) / crown.r.y, (p.z - crown.c.z) / crown.r.z).normalize();
  out.copy(_a).multiplyScalar(crown.outer ?? 0.62);
  if (clumpC) { _b.copy(p).sub(clumpC).normalize(); out.addScaledVector(_b,.635); }
  _n.copy(faceN);
  if (_n.dot(out) < 0) _n.negate();
  out.addScaledVector(_n,.174);
  out.y += 0.12;
  return out.normalize();
}

function crownShade(p, crown, clumpC) {
  const rn = Math.hypot((p.x - crown.c.x) / crown.r.x, (p.y - crown.c.y) / crown.r.y, (p.z - crown.c.z) / crown.r.z);
  const radial = smooth(0.22, 1.02, rn);
  const height = smooth(crown.c.y - crown.r.y, crown.c.y + crown.r.y * 0.6, p.y);
  let ao = (0.2 + 0.8 * radial) * (0.55 + 0.45 * height);
  if (clumpC) {
    _b.copy(p).sub(clumpC).normalize();
    ao *= 0.74 + 0.26 * (_b.y * 0.5 + 0.5);
  }
  return [Math.min(1, ao * 1.12), smooth(0.55, 1.0, rn)];
}

const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** A cupped quad (four triangles around a raised centre) or a flat one. `card` = {c, r, u, w, h, cell, cup, clump} */
function emitCard(geo, card, crown, scale = 1, flat = false) {
  const { c, r, u, cell } = card;
  const w = card.w * scale, h = card.h * scale;
  const rect = leafRect(cell);
  const faceN = V().crossVectors(r, u).normalize();
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  const ids = [];
  const col = card.col;
  const add = (cx, cy, lift) => {
    const p = V().copy(c).addScaledVector(r, cx * w * 0.5).addScaledVector(u, cy * h * 0.5).addScaledVector(faceN, lift);
    const n = crownNormal(p, crown, card.clump, faceN);
    const [ao, outer] = crownShade(p, crown, card.clump);
    const tu = rect[0] + (rect[2] - rect[0]) * (cx * 0.5 + 0.5);
    const tv = rect[1] + (rect[3] - rect[1]) * (0.5 - cy * 0.5);
    return geo.vert(p, n, tu, tv, [ao * (card.ao ?? 1), card.flutter ?? (0.55 + 0.45 * Math.abs(cx * cy)), outer, 0], col);
  };
  for (const [cx, cy] of corners) ids.push(add(cx, cy, 0));
  const cup = flat ? 0 : (card.cup ?? 0.17) * Math.min(w, h);
  if (cup === 0) {
    geo.tri(ids[0], ids[1], ids[2]);
    geo.tri(ids[0], ids[2], ids[3]);
  } else {
    const mid = add(0, 0, cup);
    for (let i = 0; i < 4; i++) geo.tri(ids[i], ids[(i + 1) % 4], mid);
  }
}

/** A conifer branch spray: a drooping roof-shaped strip that runs from the trunk outwards. */
function emitSpray(geo, s, crown, segments, widthScale = 1) {
  const rect = leafRect(s.cell);
  const side = V().crossVectors(UP, s.dir).normalize();
  const rows = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const p = V().copy(s.base).addScaledVector(s.dir, s.len * t);
    // Branches sag, then lift again at the growing tip.
    p.y += s.len * (-s.droop * Math.sin(t * Math.PI * 0.62) + s.lift * t * t * t);
    const row = [];
    for (let j = -1; j <= 1; j++) {
      const q = V().copy(p).addScaledVector(side, j * s.width * 0.5 * widthScale);
      q.y -= Math.abs(j) * s.width * s.roof * widthScale;
      const outward = V(q.x, 0, q.z).normalize();
      const n = V().copy(outward).multiplyScalar(0.75).addScaledVector(UP, 0.62).addScaledVector(side, j * 0.5).normalize();
      const rn = Math.hypot((q.x) / crown.r.x, (q.z) / crown.r.z);
      const taper = 1 - Math.max(0, Math.min(1, (q.y - crown.c.y + crown.r.y) / (crown.r.y * 2)));
      const radial = smooth(0.05, 0.85, rn / Math.max(0.18, taper));
      const height = smooth(0, crown.r.y * 1.4, q.y);
      const ao = (0.24 + 0.76 * (0.35 * radial + 0.65 * t)) * (0.6 + 0.4 * height) * (j === 0 ? 0.86 : 1);
      const tu = rect[0] + (rect[2] - rect[0]) * t;
      const tv = rect[1] + (rect[3] - rect[1]) * (0.5 + j * 0.5);
      row.push(geo.vert(q, n, tu, tv, [ao, t * 0.7, smooth(0.5, 1, t), 0], s.col));
    }
    rows.push(row);
  }
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < 2; j++) {
      const a = rows[i][j], b = rows[i][j + 1], c = rows[i + 1][j], d = rows[i + 1][j + 1];
      geo.tri(a, c, b);
      geo.tri(b, c, d);
    }
  }
}

// ------------------------------------------------------------------ shadow casters
// Casters are opaque ragged polygons instead of alpha cards: no texture reads in the shadow passes and
// early depth rejection works, while their toothed outlines still throw a leafy, dappled shade.
function emitFan(geo, centre, ring, col, flutter) {
  const d = [1, flutter, 0, 0];
  const mid = geo.vert(centre, UP, 0, 0, d, col);
  const ids = ring.map((p) => geo.vert(p, UP, 0, 0, d, col));
  for (let i = 0; i < ids.length; i++) geo.tri(mid, ids[i], ids[(i + 1) % ids.length]);
}

function casterLeaf(geo, card, points, scale, rand) {
  const { c, r, u } = card;
  const ring = [];
  const turn = rand() * 6.283;
  for (let i = 0; i < points; i++) {
    const a = turn + (i / points) * Math.PI * 2;
    const q = (i % 2 ? 0.42 + rand() * 0.16 : 0.84 + rand() * 0.26) * scale;
    ring.push(V().copy(c).addScaledVector(r, Math.cos(a) * q * card.w * 0.5).addScaledVector(u, Math.sin(a) * q * card.h * 0.5));
  }
  emitFan(geo, c.clone(), ring, card.col, 0.6);
}

/** A narrow upright core card becomes a toothed cone. */
function casterCone(geo, card, rand) {
  const at = (x, y) => V().copy(card.c).addScaledVector(card.r, x * card.w * 0.5).addScaledVector(card.u, y * card.h * 0.5);
  const ring = [at(0, 1)];
  for (const side of [-1, 1]) {
    const steps = [0.45, -0.1, -0.62, -0.95];
    const half = steps.map((y, i) => {
      const w = (1 - (y + 1) / 2) * 0.82 + 0.06;
      return [at(side * w * (0.8 + rand() * 0.3), y), at(side * w * 0.45, y - 0.16)];
    }).flat();
    ring.push(...(side < 0 ? half : half.reverse()));
  }
  emitFan(geo, at(0, -0.35), ring, card.col, 0.1);
}

function casterSpray(geo, s, teeth, widthScale) {
  const side = V().crossVectors(UP, s.dir).normalize();
  const at = (t, w) => {
    const p = V().copy(s.base).addScaledVector(s.dir, s.len * t).addScaledVector(side, w * s.width * 0.5 * widthScale);
    p.y += s.len * (-s.droop * Math.sin(t * Math.PI * 0.62) + s.lift * t * t * t) - Math.abs(w) * s.width * s.roof * widthScale;
    return p;
  };
  const outline = teeth > 2
    ? [[0.2, 0.82], [0.34, 0.34], [0.52, 0.84], [0.66, 0.28], [0.8, 0.56]]
    : [[0.4, 0.84]];
  const ring = [at(0, 0)];
  for (const [t, w] of outline) ring.push(at(t, w));
  ring.push(at(1.02, 0));
  for (let i = outline.length - 1; i >= 0; i--) ring.push(at(outline[i][0], -outline[i][1]));
  emitFan(geo, at(0.46, 0), ring, s.col, 0.5);
}

/** Outline of the whole tree as the sun sees it, for the far cascade: widest reach in each height band. */
function silhouette(geos, height) {
  const bands = 11;
  const reach = new Float32Array(bands);
  for (const geo of geos) {
    for (let i = 0; i < geo.pos.length; i += 3) {
      const y = geo.pos[i + 1];
      const b = Math.max(0, Math.min(bands - 1, Math.floor((y / height) * bands)));
      reach[b] = Math.max(reach[b], Math.abs(geo.pos[i]));
    }
  }
  const position = [], index = [];
  for (let b = 0; b <= bands; b++) {
    const y = (b / bands) * height;
    const w = b === bands ? 0.05 : (reach[b] * 0.8 + (b > 0 ? reach[b - 1] : reach[b]) * 0.1) * (b % 2 ? 1 : 0.84);
    position.push(-w, y, 0, w, y, 0);
    if (b < bands) {
      const a = b * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setIndex(index);
  return g;
}

// ------------------------------------------------------------------ growth helpers
class Grower {
  constructor(seed) {
    this.rand = mulberry32(seed);
    this.tubes = [];       // {pts, radii, level, strip}
    this.cards = [];       // near cards
    this.midCards = [];
    this.sprays = [];
    this.midSprays = [];
  }
  range(a, b) { return a + (b - a) * this.rand(); }
  pick(list) { return list[Math.floor(this.rand() * list.length)]; }
  unit(out = V()) {
    const z = this.range(-1, 1), a = this.range(0, Math.PI * 2), r = Math.sqrt(1 - z * z);
    return out.set(r * Math.cos(a), z, r * Math.sin(a));
  }
  /** [hue jitter, brightness jitter, hand-over order between detail levels] */
  jitterColor() { return [this.range(-1, 1), this.range(-1, 1), this.rand()]; }

  /** A bending limb from `start` heading `dir`, curving toward `pull`. */
  limb(start, dir, length, r0, r1, { segments = 4, pull = UP, strength = 0.18, wander = 0.14, level = 1, strip } = {}) {
    const pts = [start.clone()];
    const radii = [r0];
    const d = dir.clone().normalize();
    const p = start.clone();
    for (let i = 1; i <= segments; i++) {
      d.addScaledVector(pull, strength).addScaledVector(this.unit(), wander).normalize();
      p.addScaledVector(d, length / segments);
      pts.push(p.clone());
      radii.push(r0 + (r1 - r0) * (i / segments));
    }
    const tube = { pts, radii, level, strip };
    this.tubes.push(tube);
    return tube;
  }

  pointOn(tube, t, out = V()) {
    const f = t * (tube.pts.length - 1);
    const i = Math.min(tube.pts.length - 2, Math.floor(f));
    return out.copy(tube.pts[i]).lerp(tube.pts[i + 1], f - i);
  }
  radiusOn(tube, t) {
    const f = t * (tube.radii.length - 1);
    const i = Math.min(tube.radii.length - 2, Math.floor(f));
    return tube.radii[i] + (tube.radii[i + 1] - tube.radii[i]) * (f - i);
  }

  /** Fill a leafy mass with randomly turned cards that roughly face outward. */
  clump(centre, radius, { count, size, cells, crown, flat = 1, upBias = 0, hang = false, upright = false, aspect = 1, midCount = 3, midSize = 1.55, midCells }) {
    const col = this.jitterColor();
    const outCrown = V().copy(centre).sub(crown.c);
    outCrown.x /= crown.r.x; outCrown.y /= crown.r.y; outCrown.z /= crown.r.z;
    outCrown.normalize();
    const place = (list, n, s, cellList, spreadScale) => {
      for (let i = 0; i < n; i++) {
        const dir = this.unit();
        // Favour the side of the clump that faces out of the crown: that is what is seen and lit.
        if (dir.dot(outCrown) < -0.25 && this.rand() < 0.6) dir.negate();
        const q = (0.32 + 0.68 * Math.sqrt(this.rand())) * spreadScale;
        const c = V(dir.x * radius * q, dir.y * radius * q * flat, dir.z * radius * q).add(centre);
        const face = V().copy(dir).multiplyScalar(0.9).addScaledVector(outCrown, 0.55).addScaledVector(this.unit(), 0.75);
        face.y += upBias;
        face.normalize();
        let up, right;
        if (hang || upright) {
          const tilt = upright ? 0.32 : 0.12;
          up = V(this.range(-tilt, tilt), 1, this.range(-tilt, tilt)).normalize();
          face.y *= 0.25; face.normalize();
          right = V().crossVectors(up, face).normalize();
        } else {
          const ref = upBias > 0.5 ? V().copy(dir).addScaledVector(UP, 0.8) : this.unit().addScaledVector(UP, 0.7);
          right = V().crossVectors(ref.normalize(), face);
          if (right.lengthSq() < 1e-4) right.set(1, 0, 0);
          right.normalize();
          up = V().crossVectors(face, right).normalize();
        }
        const sz = size * s * this.range(0.82, 1.2);
        const jc = [col[0] + this.range(-0.35, 0.35), col[1] + this.range(-0.35, 0.35), this.rand()];
        list.push({ c, r: right, u: up, w: sz, h: sz * aspect, cell: this.pick(cellList), clump: centre, col: jc, flutter: undefined });
      }
    };
    place(this.cards, count, 1, cells, 1);
    place(this.midCards, midCount, midSize, midCells || cells, 0.55);
  }
}

// ------------------------------------------------------------------ species
const BARK = { OAK: 0, PINE: 1, BIRCH: 2, SPRUCE: 3 };
const solid = (r, g, b) => () => [r, g, b];

function fieldOak(seed) {
  const g=new Grower(seed), crown={c:V(.38,7.44,0),r:V(7.85,5.08,6.6)};
  const wood=(points,level)=>{
    const tube={pts:points.map(p=>V(p[0],p[1],p[2])),radii:points.map(p=>p[3]),level};
    g.tubes.push(tube);return tube;
  };
  const trunk=wood([[0,-.37,0,.8],[-.015,.24,0,.61],[.015,.84,.05,.465],
    [.03,1.42,.09,.435],[-.04,2.1,.13,.412],[-.12,2.52,.11,.4],[-.11,2.98,.09,.37],
    [.18,3.54,.02,.33],[.71,4.14,.11,.30],[.88,4.91,.37,.264],
    [.77,5.53,.39,.22],[.32,6.16,.5,.18],[.19,7.1,.48,.12],[.44,8.52,.23,.053]],0);
  for(let i=0;i<9;i++){
    const a=2.4*i,r=g.range(1.05,1.92);
    wood([[0,.87,0,.23],[.55*Math.cos(a),.25,.55*Math.sin(a),.22],
      [r*Math.cos(a),-.13,r*Math.sin(a),.055]],1);
  }
  const sprays=(p,rad,fill)=>{
    g.clump(p,rad,{crown,count:Math.round((fill?26:15)*rad),size:fill?.708:.51,
      cells:fill?[LEAF.OAK_A,LEAF.DENSE,LEAF.OAK_B]:[LEAF.OAK_A,LEAF.OAK_B],
      flat:g.range(.58,.93),upBias:.16,midCount:fill?8:4,midSize:1.43});
  };
  // Attachment, azimuth, reach, rise, initial radius and downward sweep.
  for(const [j,a,r,h,w,sag] of [[5,3.21,6.56,2.72,.256,.51],[6,.32,6.52,2.65,.222,.64],
    [7,1.73,5.5,2.82,.198,.5],[8,4.97,5.18,2.05,.192,.63],
    [8,2.45,6.52,3.44,.18,.46],[8,3.74,6.1,3.24,.211,.58],
    [9,5.88,5.83,3.18,.178,.53],[10,1.19,4.07,3.15,.167,.68],
    [11,4.49,3.45,3.72,.14,.38],[11,2.94,2.97,3.91,.135,.36],
    [12,.67,2.31,3.49,.112,.29],[12,2.17,1.42,3.57,.097,.15]]){
    const base=trunk.pts[j],coords=[], turn=g.range(-.47,.47);
    for(let k=0;k<=9;k++){
      const f=k/9,az=a+turn*f+g.range(-.05,.05);
      coords.push([base.x+Math.cos(az)*r*f*1.14,base.y+h*f*.83-sag*Math.sin(Math.PI*f)+
        (k?g.range(-.23,.23):0),base.z+Math.sin(az)*r*f,w*(1-.89*f)]);
    }
    const arm=wood(coords,1);
    for(let i=0;i<8;i++){
      const root=g.pointOn(arm,.22+.105*i),az=a+(i%2?1:-1)*g.range(.54,1.7);
      const b=g.limb(root,V(Math.cos(az),g.range(.06,1.54),Math.sin(az)),
        g.range(1.58,2.83)*(1-.035*i),w*(.49-.045*i),.014,
        {segments:6,strength:.11,wander:.33,level:i<4?1:2});
      const tip=b.pts[6];
      if(i>1||j>7)sprays(tip,g.range(.75,1.15),true);
      for(let m=0;m<3;m++){
        const d=az+(m%2?1:-1)*g.range(.8,2.63);
        const twig=g.limb(b.pts[3+m],V(Math.cos(d),g.range(j<8?.23:-.42,1.24),Math.sin(d)),
          g.range(.69,1.49),.022,.004,{segments:4,strength:.12,wander:.41,level:2});
        sprays(twig.pts[4],g.range(.53,.96),false);
        if(j<8 && m===0)twig.radii[0]=.035;
      }
    }
    sprays(arm.pts[9],1.22,true);
  }
  return {g,crown,bark:{strip:BARK.OAK,color:solid(.093,.075,.05),ao:y=>y<2.8?.84:.52}};
}
function growOak(seed, variant) {
  const g = new Grower(seed);
  const broad = variant === 0;
  const crown = { c: V(0, broad ? 7.3 : 8.3, 0), r: broad ? V(7.5,4.6,6.6) : V(6.3,5.1,5.95) };
  const forkY = broad ? 3.75 : 4.25;
  const lean = V(g.range(-0.12, 0.12), 0, g.range(-0.12, 0.12));
  const trunk = g.limb(V(0, 0, 0), V(lean.x, 1, lean.z), forkY, broad ? 0.45 : 0.37, broad ? 0.34 : 0.3, { segments: 10, strength: .17, wander: .092, level: 0 });
  trunk.radii[0]*=1.62; trunk.radii[1]*=1.21; trunk.radii[2]*=1.085;
  for(let k=0;k<8;k++){
    const a=2.39996*k+g.range(-.21,.21),r=g.range(.81,1.63);
    const radial=V(Math.cos(a),0,Math.sin(a));
    const foot=g.pointOn(trunk,g.range(.12,.225)).addScaledVector(radial,.253);
    const bend=radial.clone().multiplyScalar(.56).add(V(0,.35,0));
    const end=radial.clone().multiplyScalar(r).add(V(0,-.12,0));
    const elbow=bend.clone().lerp(end,.46).addScaledVector(g.unit(),.105);
    g.tubes.push({pts:[foot,bend,elbow,end],radii:[.177,.195,.114,.019],level:2});
  }
  const top = trunk.pts[trunk.pts.length - 1];
  const limbs = broad ? 10 : 9;
  const centres = [];
  const clampInside = (p) => {
    const d = V((p.x - crown.c.x) / crown.r.x, (p.y - crown.c.y) / crown.r.y, (p.z - crown.c.z) / crown.r.z);
    const l = d.length();
    if (l > 0.86) { d.multiplyScalar(0.86 / l); p.set(crown.c.x + d.x * crown.r.x, crown.c.y + d.y * crown.r.y, crown.c.z + d.z * crown.r.z); }
    return p;
  };
  const a0 = g.range(0, 6.28);
  for (let i = 0; i < limbs; i++) {
    const az = a0 + i * 2.39996 + g.range(-0.3, 0.3);
    const el = broad ? g.range(.025,.88) : g.range(.21,1.05);
    const dir = V(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
    const start=g.pointOn(trunk,Math.min(1,.585+.419*i/(limbs-1)+g.range(-.032,.044)));
    const len = broad ? g.range(4.2,6.45) : g.range(3.7,5.66);
    const limb = g.limb(start, dir, len, g.range(.12,.21), .044, { segments: 7, strength: .097, wander: .265, level: 1 });
    const distal=limb.pts[limb.pts.length-1];
    centres.push(clampInside(distal.clone()));
    const forkRand=mulberry32(seed+1003*i+414);
    for(let b=0;b<4;b++){
      const origin=limb.pts[5+b%3],out=distal.clone().sub(limb.pts[5]).normalize();
      const p=V(forkRand()-.5,.81*forkRand(),forkRand()-.5).addScaledVector(out,.66).normalize();
      const reach=.68+forkRand()*.98;
      const pts=[origin.clone()];
      for(let f=1;f<=4;f++){
        p.add(V(.26*(forkRand()-.5),.09,.26*(forkRand()-.5))).normalize();
        pts.push(pts[f-1].clone().addScaledVector(p,reach/4));
      }
      g.tubes.push({pts,radii:[.046,.029,.019,.012,.004],level:2});
      const save=g.rand;g.rand=forkRand;
      g.clump(pts[4],.61,{count:9,size:.54,crown,cells:[LEAF.OAK_A,LEAF.OAK_B],flat:.72,midCount:2,midSize:1.55});
      g.rand=save;
    }
    for (let k = 0; k < 3; k++) {
      const t = 0.42 + k * 0.24 + g.range(-0.08, 0.08);
      const from = g.pointOn(limb, Math.min(1, t));
      const d2 = V().copy(dir).addScaledVector(g.unit(), 0.8).addScaledVector(UP, 0.35).normalize();
      const sub = g.limb(from, d2, g.range(1.4, 2.4), g.radiusOn(limb, Math.min(1, t)) * 0.66, 0.025, { segments: 3, strength: 0.18, wander: 0.22, level: 2 });
      const tip=sub.pts[sub.pts.length-1];
      centres.push(clampInside(tip.clone()));
      for(let j=0;j<3;j++){
        const toe=g.pointOn(sub,.51+j*.205);
        const dir3=d2.clone().addScaledVector(g.unit(),1.18).addScaledVector(UP,.13);
        const twig=g.limb(toe,dir3,g.range(.53,1.33),.027,.005,{segments:4,strength:.09,wander:.29,level:3});
        const centre=twig.pts[4];
        if(centre.y>3.32 && g.rand()<.68)g.clump(centre,.52,{
          count:5,size:g.range(.36,.63),crown,cells:[LEAF.OAK_A,LEAF.OAK_B,LEAF.BEECH],midCount:1,midSize:1.75,flat:.73});
      }
    }
  }
  const leader = g.limb(top, V(g.range(-0.2, 0.2), 1, g.range(-0.2, 0.2)), broad ? 5.2 : 7.6, 0.25, 0.05, { segments: 5, strength: 0.25, wander: 0.14, level: 1 });
  centres.push(clampInside(leader.pts[5].clone()), clampInside(leader.pts[3].clone().add(V(g.range(-1.5, 1.5), 0.4, g.range(-1.5, 1.5)))));
  // A shell of masses over the whole crown, reaching low, so it reads as one body with a few deep gaps.
  const fill=broad?41:35;
  for (let i = 0; i < fill; i++) {
    const y = 0.96 - ((i + 0.5) / fill) * 1.7;
    const rr = Math.sqrt(Math.max(0, 1 - y * y));
    const az = i * 2.39996 + a0;
    const q = g.range(0.66, 0.86);
    centres.push(V(crown.c.x + Math.cos(az) * rr * crown.r.x * q, crown.c.y + y * crown.r.y * q, crown.c.z + Math.sin(az) * rr * crown.r.z * q));
  }
  const kept = [];
  for (const c of centres) {
    if (kept.some((k) => k.distanceTo(c) < 1.0)) continue;
    kept.push(c);
    const r=g.range(.92,1.62)*(broad?1.06:.91);
    g.clump(c, r, {
      count:Math.round(23*r/1.25),size:broad?.89:.83,crown,flat:g.range(.61,1.08),upBias:.19,
      cells: broad ? [LEAF.OAK_A, LEAF.OAK_A, LEAF.OAK_B] : [LEAF.BEECH, LEAF.BEECH, LEAF.OAK_B],
      midCount: 13, midSize: 1.16, midCells: broad ? [LEAF.OAK_A, LEAF.DENSE, LEAF.OAK_B] : [LEAF.BEECH, LEAF.DENSE],
    });
  }
  // Shaded heart of the crown, so the sky only shows through at the ragged edge.
  for (let i = 0; i < 9; i++) {
    const a = i * 2.39996;
    const centre = V(crown.c.x + Math.cos(a) * crown.r.x * 0.28, crown.c.y + ((i / 8) - 0.5) * crown.r.y * 0.9, crown.c.z + Math.sin(a) * crown.r.z * 0.28);
    const right = V(Math.cos(a + 1.3), g.range(-0.3, 0.3), Math.sin(a + 1.3)).normalize();
    const up = V(g.range(-0.3, 0.3), 1, g.range(-0.3, 0.3)).normalize();
    right.addScaledVector(up, -right.dot(up)).normalize();
    const card = { c: centre, r: right, u: up, w: crown.r.x * 0.62, h: crown.r.y * 0.58, cell: LEAF.DENSE, clump: centre, col: g.jitterColor(), cup: 0.2, ao: 0.62, flutter: 0.3 };
    g.cards.push(card);
    g.midCards.push({ ...card, w: card.w * 1.12, h: card.h * 1.12 });
  }
  return { g, crown, bark: { strip: BARK.OAK, color: solid(0.105, 0.088, 0.066), ao: (y) => (y > forkY + 1.2 ? 0.4 : 0.85) } };
}

function growSpruce(seed, variant) {
  const g = new Grower(seed);
  const H = variant ? 18.5 : 16.5;
  const reach = variant ? 2.55 : 3.25;
  const y0 = variant ? 2.1 : 1.25;
  const crown = { c: V(0, H * 0.5, 0), r: V(reach, H * 0.5, reach) };
  g.limb(V(0, 0, 0), UP, H - 0.4, variant ? 0.27 : 0.32, 0.025, { segments: 7, strength: 0.4, wander: 0.012, level: 0 }).radii[0] *= 1.35;
  const cells = [LEAF.SPRUCE_A, LEAF.SPRUCE_B];
  let y = y0;
  let index = 0;
  while (y < H - 1.05) {
    const f = (y - y0) / (H - y0);
    const n = f > 0.82 ? 4 : 5;
    const a0 = g.range(0, 6.28);
    for (let i = 0; i < n; i++) {
      if (variant && g.rand() < 0.16 && f < 0.7) continue;
      const az = a0 + (i / n) * 6.283 + g.range(-0.35, 0.35);
      const len = (reach * Math.pow(1 - f, 0.8) + 0.46) * g.range(0.72, 1.16);
      const pitch = -0.2 + f * 0.72 + g.range(-0.14, 0.14);
      const dir = V(Math.cos(az) * Math.cos(pitch), Math.sin(pitch), Math.sin(az) * Math.cos(pitch));
      const base = V(Math.cos(az) * 0.08, y + g.range(-0.2, 0.2), Math.sin(az) * 0.08);
      const col = g.jitterColor();
      const spray = {
        base, dir, len, width: len * g.range(0.62, 0.86) + 0.16, droop: g.range(0.1, 0.26) * (1 - f * 0.6),
        lift: g.range(0.04, 0.2), roof: g.range(0.14, 0.27), cell: g.pick(cells), col,
      };
      g.sprays.push(spray);
      if (index % 2 === 0) g.midSprays.push(spray);
      // A short hanging curtain fills the gap between whorls when seen from the side.
      if (len > 0.9) {
        const mid = V().copy(base).addScaledVector(dir, len * 0.55);
        mid.y -= len * 0.16 + 0.12;
        const right = V(dir.x, dir.y * 0.4, dir.z).normalize();
        g.cards.push({ c: mid, r: right, u: UP.clone(), w: len * 0.82, h: len * 0.4 + 0.2, cell: g.pick(cells), clump: V(0, mid.y, 0), col, cup: 0, ao: 0.72 });
      }
      index++;
    }
    y += g.range(0.4, 0.56) * (1 - f * 0.28);
  }
  const core = (list, h0, h1, w, count, ao) => {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI + g.range(-0.15, 0.15);
      list.push({
        c: V(0, (h0 + h1) / 2, 0), r: V(Math.cos(a), 0, Math.sin(a)), u: UP.clone(), w, h: h1 - h0,
        cell: LEAF.SPRUCE_TOP, clump: V(0, (h0 + h1) / 2, 0), col: g.jitterColor(), cup: 0, ao, flutter: 0.15,
      });
    }
  };
  core(g.cards, H - 3.1, H + 0.25, 1.75, 3, 1);
  core(g.cards, y0 + 0.4, H - 1.8, reach * 1.15, 3, 0.45);
  core(g.midCards, H - 3.6, H + 0.3, 2.1, 2, 1);
  core(g.midCards, y0 - 0.2, H - 1.2, reach * 1.65, 3, 0.62);
  return { g, crown, conifer: true, bark: { strip: BARK.SPRUCE, color: solid(0.12, 0.085, 0.062), ao: () => 0.6 } };
}

function growPine(seed, variant) {
  const g = new Grower(seed);
  const H = variant ? 13.5 : 16.2;
  const base = variant ? 4.6 : 8.6;
  const crown = { c: V(0, (base + H) * 0.5 + 0.7, 0), r: V(variant ? 3.4 : 4.1, (H - base) * 0.66, variant ? 3.4 : 4.1), outer: 0.42 };
  const trunk = g.limb(V(0, 0, 0), V(g.range(-0.07, 0.07), 1, g.range(-0.07, 0.07)), H - 0.9, variant ? 0.25 : 0.31, 0.07, { segments: 8, strength: 0.22, wander: 0.045, level: 0 });
  trunk.radii[0] *= 1.4;
  for (let i = 0; i < 5; i++) {
    const t = g.range(0.3, base / H);
    const az = g.range(0, 6.28);
    g.limb(g.pointOn(trunk, t), V(Math.cos(az), g.range(-0.15, 0.25), Math.sin(az)), g.range(0.35, 1.1), 0.045, 0.012, { segments: 2, strength: 0.02, wander: 0.25, level: 2 });
  }
  const clumpAt = (c, s) => {
    const r = g.range(1.0, 1.38) * s;
    g.clump(c, r, {
      count: Math.round(22 * s), size: 1.02 * Math.min(1.1, s + 0.1), crown, flat: 0.46, upBias: 0.85,
      cells: [LEAF.PINE_A, LEAF.PINE_B], midCount: 8, midSize: 1.3,
    });
  };
  const limbs = variant ? 12 : 10;
  const a0 = g.range(0, 6.28);
  for (let i = 0; i < limbs; i++) {
    const f = (i + g.range(0.1, 0.9)) / limbs;
    const y = base + f * (H - base - 1.8);
    const t = Math.min(0.97, y / (H - 0.9));
    const az = a0 + i * 2.39996 + g.range(-0.4, 0.4);
    const el = g.range(-0.02, 0.5) + f * 0.35;
    const len = (variant ? 2.7 : 3.4) * (1 - 0.55 * f * f) * g.range(0.7, 1.2);
    const limb = g.limb(g.pointOn(trunk, t), V(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)), len, 0.11, 0.03, { segments: 4, strength: 0.13, wander: 0.26, level: 1 });
    clumpAt(limb.pts[4].clone().add(V(0, 0.22, 0)), 1);
    if (g.rand() < 0.75) clumpAt(g.pointOn(limb, 0.6).add(V(g.range(-0.5, 0.5), 0.42, g.range(-0.5, 0.5))), 0.78);
  }
  const tip = trunk.pts[trunk.pts.length - 1];
  clumpAt(tip.clone().add(V(0, 0.55, 0)), 1.08);
  clumpAt(tip.clone().add(V(g.range(-1.1, 1.1), -0.35, g.range(-1.1, 1.1))), 0.85);
  clumpAt(tip.clone().add(V(g.range(-1.2, 1.2), -0.8, g.range(-1.2, 1.2))), 0.8);
  // Scots pine: grey plated butt, warm orange-red flaking bark above.
  const color = (y) => {
    const k = smooth(H * 0.22, H * 0.56, y);
    return [0.11 + 0.3 * k, 0.082 + 0.065 * k, 0.064 - 0.024 * k];
  };
  return { g, crown, bark: { strip: BARK.PINE, color, ao: (y) => (y > base + 1.5 ? 0.62 : 1) } };
}

function growPoplar(seed) {
  const g = new Grower(seed);
  const H = 19.5;
  const crown = { c: V(0, H * 0.54, 0), r: V(1.75, H * 0.48, 1.75), outer: 0.8 };
  const trunk = g.limb(V(0, 0, 0), UP, H - 1.8, 0.33, 0.04, { segments: 7, strength: 0.4, wander: 0.02, level: 0 });
  trunk.radii[0] *= 1.45;
  // Lombardy poplar: a dense flame, widest a third of the way up, drawn to a soft point.
  const profile = (y) => {
    const t = Math.max(0, Math.min(1, (y - 0.9) / (H - 0.7)));
    return 1.72 * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 0.68))), 0.55);
  };
  for (let i = 0; i < 18; i++) {
    const t = g.range(0.1, 0.78);
    const az = g.range(0, 6.28);
    g.limb(g.pointOn(trunk, t), V(Math.cos(az) * 0.36, 1, Math.sin(az) * 0.36), g.range(2.2, 4.2), 0.085, 0.018, { segments: 3, strength: 0.3, wander: 0.07, level: 2 });
  }
  const n = 74;
  for (let i = 0; i < n; i++) {
    const f = (i + g.range(0.1, 0.9)) / n;
    const y = 1.7 + f * (H - 2.4);
    const az = i * 2.39996 + g.range(-0.5, 0.5);
    const R = profile(y);
    const off = R * g.range(0.3, 0.7);
    const c = V(Math.cos(az) * off, y, Math.sin(az) * off);
    const r = Math.max(0.36, Math.min(0.78, R * 0.5)) * g.range(0.85, 1.15);
    g.clump(c, r, { count: 8, size: 0.7, aspect: 1.45, upright: true, crown, flat: 1.5, cells: [LEAF.POPLAR, LEAF.POPLAR, LEAF.BEECH], midCount: 3, midSize: 1.55, midCells: [LEAF.POPLAR, LEAF.DENSE] });
  }
  g.clump(V(0, H - 0.35, 0), 0.4, { count: 8, size: 0.55, aspect: 1.7, upright: true, crown, flat: 2.2, cells: [LEAF.POPLAR], midCount: 3, midSize: 1.4 });
  return { g, crown, bark: { strip: BARK.OAK, color: solid(0.15, 0.12, 0.085), ao: () => 0.55 } };
}

function growBirch(seed) {
  const g = new Grower(seed);
  const H = 14.2;
  const crown = { c: V(0, 9.4, 0), r: V(3.35, 4.9, 3.35) };
  // A birch rarely stands straight: the stem leans, kinks and thins quickly, and often has a lesser fellow.
  const heel = g.range(0, 6.28);
  const trunk = g.limb(V(0, 0, 0), V(Math.cos(heel) * 0.34, 1, Math.sin(heel) * 0.34), H - 1.6, 0.19, 0.018, { segments: 9, strength: 0.13, wander: 0.17, level: 0 });
  trunk.radii[0] *= 1.45;
  trunk.radii[1] *= 1.1;
  const second = g.limb(V(0, 0.2, 0), V(-Math.cos(heel) * 0.34, 1, -Math.sin(heel) * 0.34), H * 0.62, 0.12, 0.018, { segments: 6, strength: 0.2, wander: 0.14, level: 1 });
  const hang = (c, r, count) => g.clump(c, r, {
    count, size: 0.82, aspect: 1.45, crown, flat: 1.15, hang: true, cells: [LEAF.BIRCH, LEAF.BIRCH, LEAF.BIRCH, LEAF.BUSH_B], midCount: 4, midSize: 1.38,
  });
  const a0 = g.range(0, 6.28);
  for (let i = 0; i < 20; i++) {
    const f = (i + g.range(0.1, 0.9)) / 20;
    const t = 0.34 + f * 0.62;
    const az = a0 + i * 2.39996 + g.range(-0.4, 0.4);
    const el = g.range(0.4, 0.95);
    const len = (2.9 - 1.5 * f) * g.range(0.75, 1.2);
    const limb = g.limb(g.pointOn(trunk, t), V(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)), len, 0.06, 0.012, { segments: 4, pull: V(0, -1, 0), strength: 0.17, wander: 0.2, level: 2 });
    hang(limb.pts[4].clone().add(V(0, -0.35, 0)), g.range(0.7, 0.98), 10);
    if (f < 0.75) hang(g.pointOn(limb, 0.55).add(V(g.range(-0.4, 0.4), -0.2, g.range(-0.4, 0.4))), g.range(0.55, 0.8), 6);
  }
  hang(trunk.pts[9].clone().add(V(0, 0.55, 0)), 0.85, 12);
  hang(trunk.pts[8].clone().add(V(0.5, 0.1, -0.3)), 0.75, 9);
  hang(second.pts[6].clone().add(V(0, 0.2, 0)), 0.8, 11);
  hang(second.pts[4].clone().add(V(g.range(-0.5, 0.5), 0.1, g.range(-0.5, 0.5))), 0.7, 8);
  // Leaf sprays hang round the upper stem, so it is only glimpsed through the crown.
  for (let i = 0; i < 9; i++) {
    const at = g.pointOn(trunk, 0.48 + (i / 9) * 0.5);
    const turn = i * 2.39996;
    hang(at.add(V(Math.cos(turn) * g.range(0.25, 0.75), g.range(-0.3, 0.2), Math.sin(turn) * g.range(0.25, 0.75))), g.range(0.55, 0.82), 7);
  }
  // Silver-grey bark broken by dark rough patches; black and furrowed at the butt, brown toward the top.
  const color = (y, tube) => {
    if (tube.level >= 2) return [0.075, 0.05, 0.036];
    if (y < 1.5) return [0.075, 0.062, 0.048];
    const patch = Math.sin(y * 3.9 + tube.radii[0] * 40) + Math.sin(y * 1.65 + 1.3);
    if (patch > 0.85) return [0.1, 0.086, 0.07];
    const high = smooth(H * 0.5, H * 0.82, y);
    const k = 1 - 0.14 * Math.max(0, Math.sin(y * 7.3));
    return [(0.25 - 0.16 * high) * k, (0.23 - 0.16 * high) * k, (0.19 - 0.14 * high) * k];
  };
  // shaded like every other trunk under its own crown, deeper the higher it goes
  return { g, crown, bark: { strip: BARK.BIRCH, color, ao: (y) => (y > H * 0.34 ? 0.46 : 0.72) } };
}

function growBush(seed, variant) {
  const g = new Grower(seed);
  const low = variant === 1;
  const R = low ? 1.85 : 1.65, H = low ? 1.75 : 2.7;
  const crown = { c: V(0, H * 0.42, 0), r: V(R, H * 0.62, R) };
  for (let i = 0; i < 6; i++) {
    const az = g.range(0, 6.28);
    g.limb(V(Math.cos(az) * 0.2, 0, Math.sin(az) * 0.2), V(Math.cos(az) * 0.55, 1, Math.sin(az) * 0.55), H * g.range(0.55, 0.85), 0.06, 0.012, { segments: 3, strength: 0.1, wander: 0.22, level: 1 });
  }
  const n = low ? 15 : 17;
  for (let i = 0; i < n; i++) {
    const f = (i + 0.5) / n;
    const az = i * 2.39996 + g.range(-0.4, 0.4);
    const rr = Math.sqrt(f) * R * g.range(0.62, 0.86);
    const y=Math.max(.31,H*(.88-.62*f)*g.range(.61,1.31));
    const c = V(Math.cos(az) * rr, y, Math.sin(az) * rr);
    g.clump(c, g.range(0.5, 0.78), {
      count:19,size:low?.49:.47,crown,flat:.91,
      cells: low ? [LEAF.BRACKEN, LEAF.BRACKEN, LEAF.BUSH_B] : [LEAF.BUSH_A, LEAF.BUSH_A, LEAF.BUSH_B],
      midCount: 2, midSize: 1.85,
    });
  }
  return { g, crown, bark: { strip: BARK.OAK, color: solid(0.09, 0.065, 0.04), ao: () => 0.45 } };
}

/** Prototype order: two per species, in TREE enum order. */
export const PROTOS = [
  { name: 'spruceA', grow: () => growSpruce(311, 0) },
  { name: 'spruceB', grow: () => growSpruce(927, 1) },
  { name: 'pineA', grow: () => growPine(451, 0) },
  { name: 'pineB', grow: () => growPine(188, 1) },
  { name: 'oak', grow: () => fieldOak(317) },
  { name: 'beech', grow: () => growOak(1204, 1) },
  { name: 'poplar', grow: () => growPoplar(52) },
  { name: 'birch', grow: () => growBirch(634) },
  { name: 'bush', grow: () => growBush(815, 0) },
  { name: 'bracken', grow: () => growBush(266, 1) },
];

const SIDES = (level, radius) => (level === 0 ? 20 : level === 1 ? 9 : radius > 0.05 ? 4 : 3);

export function buildPrototype(proto) {
  const { g, crown, bark, conifer } = proto.grow();
  // Near: bark and foliage as separate meshes.
  const wood = new Geo(), leaf = new Geo();
  for (const tube of g.tubes) emitTube(wood, tube, SIDES(tube.level, tube.radii[0]), bark, false);
  for (const card of g.cards) emitCard(leaf, card, crown);
  for (const spray of g.sprays) emitSpray(leaf, spray, crown, 3);

  // Mid: one mesh; bark comes from the opaque swatch cell of the foliage atlas.
  const mid = new Geo();
  for (const tube of g.tubes) {
    if (tube.level > 1) continue;
    const thin = tube.level === 0 ? tube : { pts: [tube.pts[0], tube.pts[tube.pts.length >> 1], tube.pts[tube.pts.length - 1]], radii: [tube.radii[0], tube.radii[tube.radii.length >> 1], tube.radii[tube.radii.length - 1]], level: 1 };
    if (conifer && tube.level > 0) continue;
    emitTube(mid, thin, tube.level === 0 ? 5 : 3, bark, true);
  }
  for (const card of g.midCards) emitCard(mid, card, crown, 1, true);
  for (const spray of g.midSprays) emitSpray(mid, spray, crown, 1, 1.45);

  // Casters: finely toothed for the nearest cascade, coarser for the second and third, a silhouette for the last.
  const rand = mulberry32(99);
  const caster = new Geo(), casterFar = new Geo();
  for (const tube of g.tubes) {
    if (tube.level > 1) continue;
    emitTube(caster, tube, tube.level === 0 ? 5 : 3, bark, true);
    if (tube.level === 0) emitTube(casterFar, { pts: [tube.pts[0], tube.pts[tube.pts.length - 1]], radii: [tube.radii[0] * 0.8, tube.radii[tube.radii.length - 1]], level: 0 }, 3, bark, true);
  }
  for (let i = 0; i < g.cards.length; i += 2) {
    const card = g.cards[i];
    if (card.cell === LEAF.SPRUCE_TOP) casterCone(caster, card, rand);
    else casterLeaf(caster, card, 8, 1.08, rand);
  }
  for (const spray of g.sprays) casterSpray(caster, spray, 5, 1.0);
  for (let i = 0; i < g.midCards.length; i++) {
    const card = g.midCards[i];
    if (card.cell === LEAF.SPRUCE_TOP) casterCone(casterFar, card, rand);
    else if (i % 2 === 0) casterLeaf(casterFar, card, 6, 1.2, rand);
  }
  for (const spray of g.midSprays) casterSpray(casterFar, spray, 1, 1.3);

  // Third cascade (60-220 m, texels of 15 cm and more): a few broad leaf masses are all it can resolve.
  const casterCoarse = new Geo();
  const stem = g.tubes[0];
  // (only the foot of the stem: with the sun eight degrees up a whole bare trunk threw a hair-thin line
  // sixty metres long, which bent over every roll of the ground and read as tracks drawn on the field)
  const foot = stem.pts[0].clone().lerp(stem.pts[stem.pts.length - 1], 0.14);
  emitTube(casterCoarse, { pts: [stem.pts[0], foot], radii: [stem.radii[0] * 0.8, stem.radii[0] * 0.5], level: 0 }, 3, bark, true);
  for (let i = 0, k = 0; i < g.midCards.length; i++) {
    const card = g.midCards[i];
    if (card.cell === LEAF.SPRUCE_TOP) casterCone(casterCoarse, card, rand);
    else if (k++ % 4 === 0) casterLeaf(casterCoarse, card, 6, 1.6, rand);
  }
  for (let i = 0; i < g.midSprays.length; i += 2) casterSpray(casterCoarse, g.midSprays[i], 1, 1.8);

  const geometries = {
    wood: wood.build(), leaf: leaf.build(), mid: mid.build(),
    caster: caster.build(), casterFar: casterFar.build(), casterCoarse: casterCoarse.build(),
  };
  // Bounds for culling and for framing the impostor capture.
  let height = 0, radius = 0;
  for (const geo of [leaf, wood]) {
    for (let i = 0; i < geo.pos.length; i += 3) {
      height = Math.max(height, geo.pos[i + 1]);
      radius = Math.max(radius, Math.hypot(geo.pos[i], geo.pos[i + 2]));
    }
  }
  geometries.silhouette = silhouette([leaf, wood], height);
  return {
    name: proto.name, geometries, height, radius,
    triangles: { near: wood.triangles + leaf.triangles, mid: mid.triangles, caster: caster.triangles, casterFar: casterFar.triangles },
  };
}
