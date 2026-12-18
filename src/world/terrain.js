import {laneD} from '../world/fieldPath.js';
// Terrain: rolling base country, then the set-piece landforms (ridge, valley, rivers, lakes, town sites),
// then the railway earthworks. Also answers "what grows here" for colouring and planting.
// Pure JS: runs identically on the main thread and in the chunk workers.
import { lerp, smoothstep, saturate, lin, mix3 } from '../core/math.js';
import { hashFloat } from '../core/rng.js';
import { FORMATION, TUNNEL_COVER, PORTAL_HALF_W, OPENING_STRETCH } from './config.js';
import { planTown } from './town.js';

const SEGMENT_REACH = 720;

export function createTerrain(layout, track, noise) {
  const featureCache = new Map();
  const nearCache = new Map();

  function near(z) {
    const bin = Math.floor(z / 100);
    let list = nearCache.get(bin);
    if (!list) {
      list = layout.inRange(bin * 100 - SEGMENT_REACH, bin * 100 + 100 + SEGMENT_REACH)
        .filter((s) => s.type !== 'fields' && s.type !== 'pine');
      // Application order matters: ridges rise first, then water cuts, then towns level the ground.
      const order = { tunnel: 0, viaduct: 1, river: 2, lake: 3, town: 4 };
      list.sort((a, b) => order[a.type] - order[b.type] || a.index - b.index);
      nearCache.set(bin, list);
    }
    return list;
  }

  function features(seg) {
    let f = featureCache.get(seg.index);
    if (f) return f;
    if (seg.type === 'lake') {
      const { z, offset, rx, rz } = seg.lake;
      f = { cz: z, cx: track.X(z) + seg.side * offset, rx, rz, offset, side: seg.side, level: track.Y(z) - 3.4 };
    } else if (seg.type === 'viaduct') {
      const v = seg.valley;
      const deckY = track.Y(v.z);
      f = { zv: v.z, xv: track.X(v.z), half: v.half, depth: v.depth, phase: v.phase, amp: v.amp, deckY, floorY: deckY - v.depth };
      f.level = f.floorY - 0.5;
    } else if (seg.type === 'tunnel') {
      const t = seg.ridge;
      f = { zt: t.z, half: t.half, height: t.height, phase: t.phase };
    } else if (seg.type === 'river') {
      const r = seg.river;
      f = { zr: r.z, xr: track.X(r.z), width: r.width, phase: r.phase, amp: r.amp, skew: r.skew, level: track.Y(r.z) - 4.0 };
    } else if (seg.type === 'town') {
      f = { zc: seg.town.z, side: seg.side, y: track.Y(seg.town.z), plan: planTown(seg) };
    } else {
      f = {};
    }
    featureCache.set(seg.index, f);
    return f;
  }

  // ---- centre lines of the two meandering water courses ----
  function valleyCentre(seg, f, x) {
    return f.zv + f.amp * (Math.sin((x - f.xv) * 0.0042 + f.phase) - Math.sin(f.phase))
      + 38 * (noise.noise1(x / 430, seg.index) - noise.noise1(f.xv / 430, seg.index));
  }
  function valleyRiverZ(seg, f, x) {
    return valleyCentre(seg, f, x) + 34 * Math.sin(x / 97 + f.phase * 2) + 14 * noise.noise1(x / 61, seg.index + 3);
  }
  function riverZ(seg, f, x) {
    return f.zr + f.skew * (x - f.xr) + f.amp * (Math.sin((x - f.xr) * 0.0085 + f.phase) - Math.sin(f.phase))
      + 16 * (noise.noise1(x / 96, seg.index) - noise.noise1(f.xr / 96, seg.index));
  }
  function riverSlope(seg, f, x) { return (riverZ(seg, f, x + 2) - riverZ(seg, f, x - 2)) / 4; }
  function riverWidth(seg, f, x) { return f.width * (1 + 0.22 * noise.noise1(x / 130, seg.index + 9)); }

  function lakeQ(f, x, z) {
    const qx = (x - f.cx) / f.rx;
    const qz = (z - f.cz) / f.rz;
    return Math.sqrt(qx * qx + qz * qz) + 0.17 * noise.noise2(x / 96, z / 96) + 0.07 * noise.noise2(x / 29, z / 29);
  }

  // ---- landforms ----
  function base(x, z, d, trackY, detail) {
    const ad = Math.abs(d);
    let h=trackY-1.1;
    if(z>1990&&z<3300&&ad>64){
      const elevation=smoothstep(64,230,ad)*smoothstep(1990,2280,z)*smoothstep(3300,2970,z);
      const fold=noise.fbm(x/214,z/167,3);
      h+=elevation*(11+26*fold+5*noise.noise2(x/83,z/68));
    }
    h += lerp(2.4, 31, smoothstep(30, 520, ad)) * noise.fbm(x / 290, z / 290, detail ? 4 : 3) * 1.5;
    h += lerp(0.8, 5.5, smoothstep(14, 280, ad)) * noise.fbm(x / 78 + 5.1, z / 78 - 2.7, detail ? 3 : 2) * 1.3;
    if (detail) h += 0.16 * noise.noise2(x / 11, z / 11) + 0.05 * noise.noise2(x / 3.3, z / 3.3);
    const far = smoothstep(560, 1900, ad);
    if (far > 0) {
      // Broken ranges: gates in the mountains leave long open vistas.
      const gate = smoothstep(-0.4, 0.4, noise.noise2(x / 1900 + 11, z / 1900 - 4));
      // Ease off the sharpest crests: a lone spike on the coarse far mesh reads as a pyramid.
      const crest = noise.ridged(x / 840, z / 840, detail ? 4 : 3);
      h += (1-.81*smoothstep(1450,1770,z)*smoothstep(3430,2440,z))*far * (18 + 235 * (crest > 0.46 ? 0.46 + (crest - 0.46) * 0.45 : crest) * gate);
    }
    return h;
  }

  /** Landforms only: no tunnel cover clamp, no railway earthworks. */
  function naturalRaw(x, z, detail = true) {
    const trackY = track.Y(z);
    const d = x - track.X(z);
    let h = base(x, z, d, trackY, detail);
    const list = near(z);
    for (let k = 0; k < list.length; k++) {
      const seg = list[k];
      const f = features(seg);
      if (seg.type === 'tunnel') {
        const zc = f.zt + 34 * (Math.sin(d * 0.0058 + f.phase) - Math.sin(f.phase));
        const t = Math.abs(z - zc) / f.half;
        if (t >= 1) continue;
        const shape = (1 - t * t) * (1 - t * t);
        const lateral = 0.86 + 0.34 * noise.fbm(x / 230, z / 230, 3) + 0.3 * smoothstep(60, 520, Math.abs(d));
        h += f.height * shape * lateral + 7 * shape * noise.ridged(x / 95, z / 95, 3) * smoothstep(8, 60, Math.abs(d));
      } else if (seg.type === 'viaduct') {
        if (Math.abs(z - f.zv) > 640) continue;
        const zc = valleyCentre(seg, f, x);
        const widen = 1 + 0.55 * smoothstep(130, 950, Math.abs(x - f.xv));
        let t = Math.abs(z - zc) / (f.half * widen);
        if (t < 1.4) {
          t += 0.1 * noise.noise2(x / 135, z / 135) * smoothstep(0.12, 0.6, t);
          const p = 1 - smoothstep(0.24, 1.06, t);
          if (p > 0) {
            const floor = f.floorY + 1.4 + 2.0 * noise.fbm(x / 150, z / 150, 3) + 2.2 * smoothstep(0, 0.3, t) + Math.abs(x - f.xv) * 0.004;
            h = lerp(h, Math.min(h, Math.max(floor, f.level + 0.45)), p);
          }
          // Well away from the viaduct the ground mesh is coarse, so there the banks are made broad and
          // rounded: a sharp little channel would show as straight-edged facets from the viewpoint.
          const coarse = smoothstep(120, 240, Math.abs(d));
          const dist = Math.abs(z - valleyRiverZ(seg, f, x)) / (1 + 0.4 * coarse);
          if (dist < 16 + 10 * coarse) {
            const bed = f.level - 1.7 + 2.9 * smoothstep(4, 14, dist) + Math.max(0, dist - 14) * 0.9 * coarse;
            const k = 2.4 * coarse;
            const over = k > 0.01 ? Math.max(0, k - Math.abs(h - bed)) : 0;
            h = Math.min(h, bed) - (over * over) / (4 * Math.max(k, 0.01));
          }
        }
      } else if (seg.type === 'river') {
        if (Math.abs(z - f.zr) > 640) continue;
        const reach = smoothstep(1150, 780, Math.abs(d));
        if (reach <= 0) continue;
        const sl = riverSlope(seg, f, x);
        const dist = Math.abs(z - riverZ(seg, f, x)) / Math.sqrt(1 + sl * sl);
        if (dist >= 170) continue;
        const w = riverWidth(seg, f, x);
        const top = f.level + 1.0 + Math.max(0, dist - w) * 0.075 + 0.5 * noise.noise2(x / 24, z / 24);
        h = lerp(h, Math.min(h, top), smoothstep(170, 85, dist) * reach);
        if (dist < w + 5) {
          const bed = f.level - 2.4 + 3.3 * smoothstep(w * 0.45, w + 4, dist);
          h = lerp(h, Math.min(h, bed), reach);
        }
      } else if (seg.type === 'lake') {
        const dz = Math.abs(z - f.cz);
        if (dz > f.rz * 2.1) continue;
        // Open the view: keep the ground low between the line and the water.
        const sd = f.side * d;
        if (sd > 5 && sd < f.offset + 20) {
          const open = smoothstep(5, 34, sd) * smoothstep(f.rz * 1.3, f.rz * 0.8, dz);
          if (open > 0) h = lerp(h, Math.min(h, f.level + 2.0 + 0.9 * noise.noise2(x / 45, z / 45)), open);
        }
        if (Math.abs(x - f.cx) > f.rx * 2.1) continue;
        const q = lakeQ(f, x, z);
        if (q >= 1.9) continue;
        const target = Math.max(f.level - 6.5, f.level + (q - 1) * 21);
        h = lerp(h, Math.min(h, target), smoothstep(1.9, 1.28, q));
        if (q < 1.06) h = Math.min(h, f.level + (q - 1) * 14);
        else h = Math.max(h, f.level + 0.3 * smoothstep(1.06, 1.16, q));
      } else if (seg.type === 'town') {
        const m = smoothstep(310, 185, Math.abs(z - f.zc)) * smoothstep(255, 150, Math.abs(d));
        if (m > 0) {
          const flat = f.y - 0.62 + 0.22 * noise.noise2(x / 42, z / 42) + 3.5 * smoothstep(75, 245, Math.abs(d)) * noise.fbm(x / 120, z / 120, 2);
          h = lerp(h, flat, m);
        }
      }
    }
    return h;
  }

  // ---- spans where the line leaves the ground ----
  function scanSpan(zc, test, maxReach) {
    let a = zc, b = zc;
    while (a > zc - maxReach && test(a - 1)) a -= 1;
    while (b < zc + maxReach && test(b + 1)) b += 1;
    return [a, b];
  }

  /** Tunnel portal positions [zIn, zOut]. */
  function tunnelSpan(seg) {
    const f = features(seg);
    if (!f.span) {
      const covered = (z) => naturalRaw(track.X(z), z, true) - track.Y(z) > TUNNEL_COVER;
      f.span = scanSpan(Math.round(f.zt), covered, f.half);
    }
    return f.span;
  }

  /** Bridge deck extent [z0, z1] for viaducts and river bridges. */
  function bridgeSpan(seg) {
    const f = features(seg);
    if (!f.span) {
      const gap = seg.type === 'viaduct' ? 6.0 : 2.7;
      const hanging = (z) => track.Y(z) - naturalRaw(track.X(z), z, true) > gap;
      let centre = Math.round(seg.type === 'viaduct' ? f.zv : f.zr);
      // The deepest point can sit a little off the nominal centre when the river meanders.
      for (let o = 0; o < 90 && !hanging(centre); o++) {
        if (hanging(centre + o)) centre += o;
        else if (hanging(centre - o)) centre -= o;
      }
      f.span = scanSpan(centre, hanging, seg.type === 'viaduct' ? 340 : 70);
    }
    return f.span;
  }

  /** Returns { tunnel, bridge, segment } describing what the line is doing at z. */
  function lineStateAt(z) {
    const list = near(z);
    for (const seg of list) {
      if (seg.type === 'tunnel') {
        const [a, b] = tunnelSpan(seg);
        if (z > a && z < b) return { tunnel: true, bridge: false, segment: seg, span: [a, b] };
      } else if (seg.type === 'viaduct' || seg.type === 'river') {
        const [a, b] = bridgeSpan(seg);
        if (z > a && z < b) return { tunnel: false, bridge: true, segment: seg, span: [a, b] };
      }
    }
    return { tunnel: false, bridge: false, segment: null, span: null };
  }

  /** Landforms plus the soil cover that keeps tunnel portals buried. */
  function natural(x, z, detail = true) {
    let h = naturalRaw(x, z, detail);
    const list = near(z);
    for (let k = 0; k < list.length; k++) {
      const seg = list[k];
      if (seg.type !== 'tunnel') continue;
      const [a, b] = tunnelSpan(seg);
      if (z < a || z > b) continue;
      const trackY = track.Y(z);
      const ad = Math.abs(x - track.X(z));
      if (ad < 18) {
        const floor = trackY + TUNNEL_COVER + 0.2 - 4 * smoothstep(PORTAL_HALF_W + 1, 18, ad);
        h = Math.max(h, floor);
        // At the faces the ground meets the top of the stone facade.
        const face = Math.max(smoothstep(14, 0, z - a), smoothstep(14, 0, b - z)) * smoothstep(15, PORTAL_HALF_W, ad);
        if (face > 0) h = lerp(h, Math.min(h, trackY + TUNNEL_COVER + 1.2), face);
      }
    }
    return h;
  }

  function perpendicularD(x, z) {
    const s = track.slopeX(z);
    return (x - track.X(z)) / Math.sqrt(1 + s * s);
  }

  function nearPortal(z) {
    for (const seg of near(z)) {
      if (seg.type !== 'tunnel') continue;
      const [a, b] = tunnelSpan(seg);
      const gap = z <= a ? a - z : z >= b ? z - b : 0;
      if (gap < 110) return smoothstep(110, 40, gap);
    }
    return 0;
  }

  /** Final ground height including cuttings and embankments. */
  const levels=new Map();
  const rain=0.74;
  // List connected scoops by metre. Adjacent depressions in a pool have a common spill height.
  const pools=new Map();
  function pool(side,center,cut,lip,bays){
    const p={side,center,cut,lip,bays};
    for(const [dz,outward,rx,rz] of bays){
      for(let m=Math.floor(center+dz-rz*1.6-.25);m<=Math.floor(center+dz+rz*1.6+.25);m++){
        const key=side*m;
        if(!pools.has(key))pools.set(key,[]);
        const list=pools.get(key);
        if(!list.includes(p))list.push(p);
      }
    }
  }
  // An eroded shelf at left, a few hoof-sized pockets opposite, then a stretch of exposed clay.
  pool(1,1703.82,.076,.008,[[0,.047,.355,1.04],[-.65,.27,.249,.46],[.77,-.085,.137,.69],[.43,.31,.14,.27],[-1.42,.09,.133,.28]]);
  pool(-1,1702.98,.044,-.005,[[0,-.074,.164,.49],[.44,.024,.114,.34],[1.13,-.056,.109,.49]]);
  pool(1,1706.74,.04,-.008,[[0,-.09,.135,.32],[.55,.064,.148,.48],[1.19,.01,.115,.41]]);
  pool(-1,1706.54,.059,.002,[[0,.02,.192,.84],[.46,-.185,.184,.38],[-.68,.112,.147,.31],[1.3,-.03,.122,.18]]);
  pool(1,1711.35,.043,-.004,[[0,-.01,.167,.53],[.58,.093,.092,.26]]);
  pool(-1,1716.74,.073,.011,[[0,.094,.319,1.5],[-.93,-.132,.227,.79],[1.15,.019,.212,.53]]);
  pool(1,1722.37,.055,.001,[[0,.023,.255,.81],[.22,.21,.156,.23]]);
  for(const side of [-1,1]){
    let seed=side>0?65739:19311;
    const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
    for(const [a,b] of [[1555,1695],[1728,2097]]){
      for(let z=a+3*random();z<b;){
        const scale=random(), reach=.32+1.79*scale*scale, width=.12+.21*random(), offset=(random()-.45)*.18;
        const bays=[[0,offset,width,reach]];
        const count=1+Math.floor(random()*4);
        for(let i=0;i<count;i++){
          bays.push([(random()-.5)*reach*2.7,offset+(random()-.4)*.43,width*(.36+.56*random()),.16+random()*reach*.57]);
        }
        pool(side,z,.035+.041*random(),.022*random()-.012,bays);
        z+=reach*1.8+2.6+10.5*random()**1.5;
      }
    }
  }
  const wheelShift=z=>.108*Math.sin(z*.191)+.049*Math.sin(z*.53);
  function height(x, z, detail=true, sample=null, raw=false) {
    const h = natural(x, z, detail);
    const rough = Math.abs(x - track.X(z));
    if (rough > 130) return h;
    const state = lineStateAt(z);
    if (state.tunnel || state.bridge) return h;
    const ad = Math.abs(perpendicularD(x, z));
    const formation = track.Y(z) + FORMATION;
    if (ad <= 3.1) return formation;
    const diff = h - formation;
    const rock = nearPortal(z);
    let width = Math.max(4.5, diff > 0 ? diff * lerp(1.35, 0.55, rock) : -diff * 1.55);
    // On the near side of the opening (open lakeside country, no structures) the bank is eased into a
    // long ramp, so the standing crop runs right up toward the line and the train's shadow lies flat on it.
    if (diff < 0 && x < track.X(z)) {
      const o = OPENING_STRETCH;
      const ease = smoothstep(o.z0, o.z0 + 50, z) * smoothstep(o.z1, o.z1 - 50, z);
      if (ease > 0) width = lerp(width, Math.max(width, -diff * 6.5, 10), ease);
    }
    const lin01 = saturate((ad - 3.1) / width);
    const t = lerp(lin01, lin01 * lin01 * (3 - 2 * lin01), 0.55);
    const distX=x-track.X(z);
    const open=smoothstep(1545,1630,z)*smoothstep(2110,2000,z)*smoothstep(9,53,distX)*smoothstep(130,100,distX);
    const crest=formation+4.55+2.35*Math.cos((z-1691)*.032)+.81*Math.sin((distX-68)*.059+(z-1697)*.013)
      +.22*noise.noise2(x*.044,z*.045);
    const baseY=lerp(lerp(formation,h,t),crest,open);
    if(raw||z<1545||z>2110||rough<62||rough>74||x<track.X(z))return baseY;
    const dx=rough-laneD(z), w=dx-wheelShift(z), side=w<0?-1:1;
    const e=Math.abs(w)-.685, d=Math.abs(e), path=Math.abs(w);
    const fade=smoothstep(2.84,1.8,Math.abs(dx))*smoothstep(1545,1555,z)*smoothstep(2110,2100,z);
    if(!fade)return baseY;
    const n=(sx,sz)=>noise.noise2(dx*sx+13.8,z*sz);
    const churn=n(5.2,2.7), lumps=n(10.3,6.1), windrow=n(2.1,.64);
    const rutWidth=.245+.052*windrow+.036*churn;
    if(sample)sample.mud=fade*Math.max(0,1-d/(rutWidth+.115))*Math.min(1,.76+churn*.44);
    const foot=Math.exp(-((d/rutWidth)**2)), lip=Math.exp(-(((d-rutWidth-.06)/.092)**2));
    const mound=.053-.012*dx*dx-.023*smoothstep(1.48,2.25,path);
    const crown=mound+.011*windrow+.009*n(1.1,.95);
    const clay=crown-foot*(.062+.012*Math.sin(z*.67+dx))+.023*lip;
    const clods=Math.max(0,n(8.7,6.45)+.31*churn-.15);
    const cleat=Math.max(0,Math.sin(30*z+10*Math.abs(e)+.44*lumps)-.51);
    const roughness=(.016*churn+.012*lumps+.007*n(13,8))*(.57+.56*foot+.79*lip)
      +.032*clods*(lip+.29*foot)-.016*cleat*foot;
    // The first two wet wheel cuts have compressed tread and pushed-up shoulders.
    const nearStart=smoothstep(1696,1702,z)*smoothstep(1722,1711,z);
    const squeezed=nearStart*(.012*lip+.005*foot)*(lumps+.8*churn)
      +nearStart*(.024*lip*clods-.006*foot*cleat);
    let floorY=baseY+(clay+roughness+squeezed)*fade;
    if(d>.607||fade<.99)return floorY;
    const list=pools.get(side*Math.floor(z));
    if(!list)return floorY;
    const across=e+.081*windrow+.034*churn+.022*lumps;
    const along=z+.155*n(2.17,1.77)+.069*churn;
    let hollow=0,chosen=null;
    for(const p of list){
      for(const [dz,off,rx,rz] of p.bays){
        const v=(along-p.center-dz)/rz;
        if(Math.abs(v)>1.43)continue;
        const r=(across-off)/rx+v*.235;
        const value=smoothstep(1.34,.026,r*r+v*v+.33*lumps+.18*churn);
        if(value>hollow){hollow=value;chosen=p;}
      }
    }
    if(!chosen)return floorY;
    const {center,cut}=chosen;
    if(!levels.has(chosen)){
      const cx=track.X(center)+laneD(center)+wheelShift(center)+side*.685;
      levels.set(chosen,height(cx,center,true,null,true));
    }
    const datum=levels.get(chosen), edge=smoothstep(.03,.81,hollow);
    // A few clay ridges and small emergent gravel bars divide the mirrored patches.
    const island=.046*smoothstep(.23,.71,n(4.35,3.98)+.24*churn);
    floorY+=edge*(Math.max(-.075,Math.min(.075,datum-baseY))-cut+island-.026*lip);
    const level=datum-.056+.054*rain+chosen.lip;
    const head=Math.min(level-floorY,.091*hollow-.019,.065);
    if(sample && rain>0){
      sample.depth=Math.max(-.04,head);
      return floorY+Math.max(0,head);
    }
    return floorY;
  }

  // ---- water ----
  /** Water surface level covering (x, z), or null. */
  function waterLevelAt(x, z) {
    for (const seg of near(z)) {
      const f = features(seg);
      if (seg.type === 'lake') {
        if (Math.abs(x - f.cx) < f.rx * 1.35 && Math.abs(z - f.cz) < f.rz * 1.35 && lakeQ(f, x, z) < 1.07) return f.level;
      } else if (seg.type === 'river') {
        if (Math.abs(x - track.X(z)) < 1150 && Math.abs(z - riverZ(seg, f, x)) < riverWidth(seg, f, x) + 6) return f.level;
      } else if (seg.type === 'viaduct') {
        if (Math.abs(z - f.zv) < 640 && Math.abs(z - valleyRiverZ(seg, f, x)) < 15) return f.level;
      }
    }
    return null;
  }

  // ---- farmland patchwork ----
  // Field kinds: 0 standing wheat, 1 pasture, 2 stubble, 3 plough, 4 hay meadow, 5 green crop.
  const FC = Math.cos(0.23), FS = Math.sin(0.23);
  const field = { id: 0, kind: 0, edge: 0, tint: 0, hedge: false, track: false, row: 0 };

  /** The composed parcels of the opening (see OPENING_STRETCH). Fills `field` and returns true inside it. */
  function openingField(x, z) {
    const o = OPENING_STRETCH;
    if (z <= o.z0 || z >= o.z1) return false;
    const d = x - track.X(z);
    if (d <= o.near || d >= o.far) return false;
    const ends = Math.min(z - o.z0, o.z1 - z);
    const sunSide = d >= 0;
    const green = d >= o.green;
    const toLane = Math.abs(d - laneD(z)), toGreen = Math.abs(d - o.green), toHedge = Math.abs(d - o.hedge);
    field.id = green ? -3 : sunSide ? -2 : -1;
    field.kind = green ? 5 : 0;
    field.tint = green ? 0.45 : sunSide ? 0.28 : 0.8;
    field.row = sunSide ? 0 : 1;
    field.edge = Math.min(ends, d - o.near, o.far - d, sunSide ? Math.min(toLane + 0.9, toGreen + 1.9, toHedge) : 99);
    field.hedge = toHedge < Math.min(toLane, toGreen) && ends > 4;
    field.track = sunSide && toLane <= Math.min(toHedge, toGreen);
    return true;
  }

  function fieldAt(x, z) {
    if (openingField(x, z)) return field;
    const u = x * FC - z * FS;
    const v = x * FS + z * FC;
    const cw = 74, ch = 106;
    const iu = Math.floor(u / cw), iv = Math.floor(v / ch);
    let best = 1e9, second = 1e9, bi = 0, bj = 0, si = 0, sj = 0;
    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) {
        const i = iu + di, j = iv + dj;
        const pu = (i + 0.24 + 0.52 * hashFloat(i, j, 11)) * cw;
        const pv = (j + 0.24 + 0.52 * hashFloat(i, j, 12)) * ch;
        // Chebyshev metric gives rectangular, hand-ploughed looking parcels.
        const dist = Math.max(Math.abs(u - pu) / cw, Math.abs(v - pv) / ch);
        if (dist < best) { second = best; si = bi; sj = bj; best = dist; bi = i; bj = j; }
        else if (dist < second) { second = dist; si = i; sj = j; }
      }
    }
    // Neighbouring parcels always carry different crops (2i + j differs between all of them), so the
    // country reads as a patchwork and never as one tan sheet. Now and then one is turned over to a
    // green crop or back to wheat.
    const turn = ((2 * bi + bj) % 5 + 5) % 5;
    const swap = hashFloat(bi, bj, 13);
    field.id = (bi * 7349 + bj) | 0;
    field.kind = swap < 0.09 ? 5 : swap > 0.9 ? 0 : [0, 1, 2, 3, 4][turn];
    field.edge = (second - best) * 44;
    field.tint = hashFloat(bi, bj, 14);
    const pair = hashFloat(Math.min(bi, si) * 31 + Math.max(bi, si), Math.min(bj, sj) * 31 + Math.max(bj, sj), 15);
    field.hedge = pair < 0.56;
    field.track = pair > 0.87;
    field.row = hashFloat(bi, bj, 16) < 0.5 ? 0 : 1;
    return field;
  }

  // ---- biome weights along the line ----
  function segmentWeight(type, z, fade = 90) {
    let w = 0;
    for (const s of layout.inRange(z - fade, z + fade)) {
      if (s.type !== type) continue;
      w = Math.max(w, smoothstep(s.z0 - fade, s.z0 + fade * 0.5, z) * smoothstep(s.z1 + fade, s.z1 - fade * 0.5, z));
    }
    return w;
  }

  function townInfluence(x, z) {
    for (const seg of near(z)) {
      if (seg.type !== 'town') continue;
      const f = features(seg);
      const m = smoothstep(260, 190, Math.abs(z - f.zc)) * smoothstep(190, 135, Math.abs(x - track.X(z)));
      if (m > 0) return { m, plan: f.plan };
    }
    return null;
  }

  /** Tree cover 0..1 at a point. `slope` is rise/run. */
  function forestAt(x, z, h, slope, d, biome) {
    const ad = Math.abs(d);
    const patch = noise.fbm(x / 250 + 3.1, z / 250 - 8.2, 3);
    let f = smoothstep(0.13, 0.34, patch) * 0.62;
    if (biome.pine > 0) {
      const clearing = smoothstep(0.28, 0.55, noise.noise2(x / 74 - 4, z / 74 + 9));
      f = lerp(f, 0.97 - clearing * 0.85, biome.pine);
    }
    if (biome.tunnel > 0) f = lerp(f, 0.85 - 0.45 * smoothstep(0.1, 0.4, noise.noise2(x / 90, z / 90)), biome.tunnel);
    if (biome.viaduct > 0) {
      const wooded = smoothstep(0.1, 0.24, slope) * (0.55 + 0.45 * smoothstep(-0.25, 0.15, patch));
      f = lerp(f, Math.max(wooded, f * 0.5), biome.viaduct);
    }
    // Foothill forests with ragged edges, thinning above the tree line.
    const hills = smoothstep(430, 760, ad) * smoothstep(-0.18, 0.2, noise.fbm(x / 420, z / 420, 2));
    f = Math.max(f, hills * 0.92);
    if(z>1950&&z<3280){
      const broken=noise.fbm(x/123+2.7,z/92,3)+.29*noise.noise2(x/32,z/28);
      const opening=smoothstep(1950,2180,z)*smoothstep(3280,2860,z);
      f*=1-opening*.91*smoothstep(-.05,.39,broken);
    }
    const above = h - track.Y(z);
    f *= smoothstep(205, 135, above + 45 * noise.noise2(x / 160, z / 160));
    f *= smoothstep(1.25, 0.8, slope);
    // The foreground along the line stays open outside the woods so the country can be seen.
    // The top of a tunnel hill is not foreground: no swathe is cut through the trees up there.
    const open = lerp(lerp(0.12, 1, smoothstep(25, 120, ad)), 1, Math.max(biome.pine, biome.tunnel * 0.8));
    if (open < 0.999 && !lineStateAt(z).tunnel) f *= open;
    return saturate(f);
  }

  function biomeAt(z) {
    return {
      pine: segmentWeight('pine', z), tunnel: segmentWeight('tunnel', z, 60),
      viaduct: segmentWeight('viaduct', z, 70), town: segmentWeight('town', z),
      lake: segmentWeight('lake', z),
    };
  }

  // ---- ground colour ----
  const COL = {
    wheatA: lin(0xc49a44), wheatB: lin(0xd9b862), wheatC: lin(0xab8234),
    pasture: lin(0x566a26), pastureB: lin(0x758032),
    stubble: lin(0xc2a268), plough: lin(0x5a4532), meadow: lin(0x817f36),
    beet: lin(0x45581f), beetB: lin(0x5d6a24),
    verge: lin(0x77743a), dry: lin(0xa88f52), soil: lin(0x6f5a43),
    forest: lin(0x363018), forestMoss: lin(0x45431d), farForest: lin(0x27321d),
    rock: lin(0x7b7065), rockWarm: lin(0x93806a), scree: lin(0x8c8272),
    sand: lin(0x8f7b58), mud: lin(0x4f4330), sedge: lin(0x55501f), reedBed: lin(0x6e5a2a), road: lin(0x93805f),
    garden: lin(0x6c7436), yard: lin(0x8a775a), track: lin(0xa08a66),
    cinder: lin(0x716452), heath: lin(0x6e5f3c),
  };
  const tmp = [0, 0, 0];

  /**
   * Fills out.color (linear RGB), out.w = [grass, wheat, forestFloor, rock], out.e = [ballast, shore, road] and,
   * when out.f is there, out.f = [how clearly the field's drill rows show, row direction 0 or 1].
   * `ny` is the up component of the surface normal.
   */
  function materialAt(x, z, h, ny, d, biome, out) {
    const c = out.color, w = out.w, e = out.e;
    const ad = Math.abs(d);
    const slope = Math.sqrt(Math.max(0, 1 - ny * ny)) / Math.max(0.05, ny);
    const n1 = noise.noise2(x / 37, z / 37);
    const n2 = noise.noise2(x / 9.5 + 40, z / 9.5);
    const fld = fieldAt(x, z);
    // Nobody ploughs the floor of the viaduct valley: out there it is all grazing and hay.
    const kind = biome.viaduct > 0.35 && (fld.kind === 3 || fld.kind === 2) ? (fld.kind === 3 ? 4 : 1) : fld.kind;
    const farOpen = smoothstep(900, 600, ad);
    w[0] = 0; w[1] = 0; w[2] = 0; w[3] = 0; e[0] = 0; e[1] = 0; e[2] = 0;
    // Stubble shows its rows plainly, plough furrows nearly as much, standing wheat only faintly.
    let rows = kind === 2 ? 1 : kind === 3 ? 0.9 : kind === 0 ? 0.3 : kind === 5 ? 0.55 : 0;

    if (kind === 0) { mix3(c, COL.wheatA, fld.tint > 0.5 ? COL.wheatB : COL.wheatC, Math.abs(fld.tint - 0.5) * 1.6); w[1] = 1; }
    else if (kind === 1) { mix3(c, COL.pasture, COL.pastureB, fld.tint); w[0] = 1; }
    else if (kind === 2) { mix3(c, COL.stubble, COL.dry, fld.tint * 0.6); w[1] = 0.25; w[0] = 0.25; }
    else if (kind === 3) { mix3(c, COL.plough, COL.soil, fld.tint * 0.7); }
    else if (kind === 5) { mix3(c, COL.beet, COL.beetB, fld.tint); w[0] = 1; }
    else { mix3(c, COL.meadow, COL.dry, fld.tint); w[0] = 0.9; }

    // Field margins and cart tracks.
    const margin = smoothstep(3.4, 1.4, fld.edge) * farOpen;
    if (margin > 0) {
      rows *= 1 - margin;
      const edgeCol = fld.track ? COL.track : COL.verge;
      mix3(c, c, edgeCol, margin);
      w[1] *= 1 - margin; w[0] = lerp(w[0], fld.track ? 0 : 1, margin);
      if (fld.track) e[2] = margin * 0.8;
    }

    // Outside the farmed belt the country turns to rough grass and heath.
    const wild = Math.max(1 - farOpen, smoothstep(0.16, 0.3, slope), biome.tunnel, biome.viaduct * smoothstep(0.1, 0.2, slope));
    if (wild > 0) {
      mix3(tmp, COL.meadow, COL.heath, saturate(0.5 + n1));
      mix3(c, c, tmp, wild);
      w[1] *= 1 - wild; w[0] = lerp(w[0], 0.8, wild);
      rows *= 1 - wild;
    }

    // Over a tunnel or under a bridge there is no railway on the ground, so none of its paint either.
    let lineD = ad;
    if (ad < 20) {
      const state = lineStateAt(z);
      if (state.tunnel || state.bridge) lineD = 100;
    }

    // Verge along the line: tall dry grass and flowers. In the opening the crop is drilled almost to the
    // cinders on the near side, and the verge is narrow on both.
    const opening = z > OPENING_STRETCH.z0 && z < OPENING_STRETCH.z1;
    const verge = opening
      ? (d < 0 ? smoothstep(5.5 + n1 * 0.7, 4.5, lineD) : smoothstep(11 + n1 * 2, 8, lineD))
      : smoothstep(10 + n1 * 3.5, 6, lineD);
    if (verge > 0) {
      mix3(tmp, COL.verge, COL.dry, saturate(0.55 + n2 * 0.8));
      mix3(c, c, tmp, verge);
      w[1] *= 1 - verge; w[0] = lerp(w[0], 1, verge); e[2] *= 1 - verge;
      rows *= 1 - verge;
    }

    const forest = forestAt(x, z, h, slope, d, biome);
    if (forest > 0.05) {
      const k = smoothstep(0.15, 0.6, forest) * smoothstep(7, 11, lineD);
      mix3(tmp, COL.forest, COL.forestMoss, saturate(0.5 + n2));
      // Distant woodland is painted as canopy, because the individual trees thin out.
      mix3(tmp, tmp, COL.farForest, smoothstep(350, 800, ad));
      mix3(c, c, tmp, k);
      w[2] = k; w[1] *= 1 - k; w[0] *= 1 - k * 0.65;
      rows *= 1 - k;
    }

    const rocky = Math.max(smoothstep(0.62, 0.95, slope + 0.1 * n1), smoothstep(185, 235, h - track.Y(z) + 30 * n1) * 0.9);
    if (rocky > 0) {
      mix3(tmp, COL.rock, COL.rockWarm, saturate(0.5 + noise.noise2(x / 21, h / 6)));
      mix3(c, c, tmp, rocky);
      w[3] = rocky; w[0] *= 1 - rocky; w[1] *= 1 - rocky; w[2] *= 1 - rocky * 0.7;
      rows *= 1 - rocky;
    }

    const town = townInfluence(x, z);
    if (town) {
      const k = town.m;
      mix3(tmp, COL.garden, COL.yard, smoothstep(-0.15, 0.35, noise.noise2(x / 14, z / 14)));
      mix3(c, c, tmp, k);
      w[1] *= 1 - k; w[2] *= 1 - k; w[0] = lerp(w[0], 0.7, k);
      rows *= 1 - k;
      let road = 0;
      for (const s of town.plan.streets) if (z > s.z0 && z < s.z1) road = Math.max(road, smoothstep(s.width / 2 + 0.9, s.width / 2 - 0.3, Math.abs(d - s.d)));
      for (const l of town.plan.lanes) {
        if (d > Math.min(l.d0, l.d1) && d < Math.max(l.d0, l.d1)) road = Math.max(road, smoothstep(l.width / 2 + 0.9, l.width / 2 - 0.3, Math.abs(z - l.z)));
      }
      if (road > 0) { mix3(c, c, COL.road, road); e[2] = Math.max(e[2], road); w[0] *= 1 - road; }
    }

    const level = waterLevelAt(x, z);
    if (level !== null) {
      const wet = smoothstep(level + 1.9, level + 0.35, h);
      if (wet > 0) {
        // sedge and reed litter above the water line, in clumps; bare silt below it
        mix3(tmp, COL.sedge, COL.reedBed, saturate(0.5 + n2 * 1.4));
        mix3(tmp, tmp, COL.sand, smoothstep(0.35, 0.7, noise.noise2(x / 53 + 7, z / 53)) * 0.5);
        mix3(tmp, tmp, COL.mud, smoothstep(level + 0.12, level - 1.6, h));
        mix3(c, c, tmp, wet);
        e[1] = wet; w[0] *= 1 - wet; w[1] *= 1 - wet; w[2] *= 1 - wet;
        rows *= 1 - wet;
      }
    }

    // Cinders and spilled ballast right beside the track.
    const cinder = smoothstep(4.7, 3.25, lineD + n2 * 0.75);
    if (cinder > 0) {
      mix3(c, c, COL.cinder, cinder);
      e[0] = cinder; w[0] *= 1 - cinder; w[1] *= 1 - cinder;
      rows *= 1 - cinder;
    }
    if(opening && Math.abs(d-laneD(z))<5) {
      const t=Math.abs(d-laneD(z));
      const vergeMask=smoothstep(3.92,2.77,t);
      const clear=smoothstep(.37,.105,Math.abs(t-.685));
      mix3(c,c,[.058,.096,.014],vergeMask);
      mix3(c,c,COL.road,clear);
      w[1]*=1-vergeMask;
      w[0]=lerp(w[0],1-clear,vergeMask);
      e[2]=Math.max(e[2],clear);
      rows*=1-vergeMask;
    }
    // The headland: round the edge of a field the drill has turned and run the other way.
    if (out.f) { out.f[0] = rows; out.f[1] = fld.id > 0 || fld.id < -3 ? (fld.edge < 10 ? 1 - fld.row : fld.row) : fld.row; }

    // Patchy sun-bleached and damp areas keep big surfaces from reading as one flat tone.
    const shade = 1 + 0.13 * n1 + 0.07 * n2 + 0.08 * noise.noise2(x / 170, z / 170);
    c[0] *= shade; c[1] *= shade; c[2] *= shade;
    return forest;
  }

  return {
    features, near, height, natural, naturalRaw, perpendicularD,
    tunnelSpan, bridgeSpan, lineStateAt, waterLevelAt, fieldAt, forestAt, biomeAt, materialAt, townInfluence,
    valleyCentre, valleyRiverZ, riverZ, riverSlope, riverWidth, lakeQ,
  };
}
