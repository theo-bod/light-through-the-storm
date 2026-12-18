import {knobs} from '../look.js';
import {laneLight,plantLight} from '../render/lane.js';

import * as THREE from 'three/webgpu';
import {positionWorld as bodyPoint, texture, normalLocal, positionLocal, vec3, float, mix, smoothstep, abs, dot} from 'three/tsl';
import chipsURL from './chips.webp?url';
import chipsNRURL from './chipsNR.jpg?url';
import dustURL from './dust.jpg?url';
import woodURL from './wood.jpg?url';
import woodNRURL from './woodNR.jpg?url';
export let chips,chipsNR,dust,woodScan,woodNR;
import dirt from './soil.jpg?url';
import relief from './relief.jpg?url';
import grain from '../drive/grain.png?url';

export let soil, reliefMap, grainMap;
import stormURL from './storm.png?url';
import sprigURL from './shoot.webp?url';
import trunkURL from './pinewood.webp?url';
export let pineShoot,pineBark,stormMap;
export async function prepareFinish(){
  [pineShoot,pineBark]=await Promise.all([sprigURL,trunkURL].map(url=>new THREE.TextureLoader().loadAsync(url)));
  for(const tex of [pineShoot,pineBark]){tex.colorSpace=THREE.SRGBColorSpace;tex.anisotropy=8;}
  pineBark.wrapS=pineBark.wrapT=THREE.RepeatWrapping;
  stormMap=await new THREE.TextureLoader().loadAsync(stormURL);
  stormMap.colorSpace=THREE.SRGBColorSpace;
  stormMap.wrapS=THREE.MirroredRepeatWrapping;
  stormMap.anisotropy=4;
  const loader = new THREE.TextureLoader();
  [soil,reliefMap,grainMap,chips,chipsNR,dust,woodScan,woodNR] = await Promise.all([dirt,relief,grain,chipsURL,chipsNRURL,dustURL,woodURL,woodNRURL].map(async url=>{
    const t = await loader.loadAsync(url);
    t.wrapS=t.wrapT=THREE.RepeatWrapping;
    t.anisotropy=(globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true)?4:16;
    if([dirt,chipsURL,dustURL,woodURL].includes(url))t.colorSpace=THREE.SRGBColorSpace;
    return t;
  }));
}
const finishes=new WeakMap();
export function finish(m){
  if (finishes.has(m)) return finishes.get(m);
  if (/glass/i.test(m.name)) { m.opacity=.16; m.roughness=.065; m.depthWrite=false; }
  if (!/paint|canvas|rubber|metal_dark/i.test(m.name))return m;
  const rubber=/rubber/i.test(m.name), canvas=/canvas/i.test(m.name), dark=/metal_dark/i.test(m.name);
  const surface=new THREE.MeshStandardNodeMaterial({side:m.side,metalness:dark?.78:0});
  surface.name=m.name;
  const p=positionLocal.mul(canvas?3.5:1.55);
  const n=abs(normalLocal).pow(4);
  const w=n.div(dot(n,vec3(1)).max(.0001));
  const g=texture(grainMap);
  const grain3=g.sample(p.yz).rgb.mul(w.x).add(g.sample(p.zx).rgb.mul(w.y)).add(g.sample(p.xy).rgb.mul(w.z));
  const grit=grain3.z.sub(.5), fleck=grain3.y.sub(.5), cloud=grain3.x.sub(.5);
  const low=smoothstep(.22,1.08,positionLocal.y.add(cloud.mul(.36)).add(fleck.mul(.19))).oneMinus();
  const top=normalLocal.y.max(0);
  const dust=low.mul(.15).add(top.mul(.075)).mul(smoothstep(.13,.74,grain3.x.add(fleck.mul(.55)).add(grit.mul(.27))));
  const paint=/paint/i.test(m.name);
  const pigment=vec3(knobs.bodyR,knobs.bodyG,knobs.bodyB);
  const stock=vec3(m.color.r,m.color.g,m.color.b);
  const base=rubber?vec3(.017,.016,.014):dark?vec3(.055,.052,.044):canvas?stock.mul(1.18):stock.mul(pigment).mul(1.45).min(.94);
  const finishTone=base.mul(cloud.mul(.22).add(fleck.mul(.15)).add(grit.mul(canvas?.38:.12)).add(1));
  // Stable panel coordinates for chips and spray. Height is measured from the tyre contact plane.
  const above=bodyPoint.y.sub(knobs.vehicleY);
  const roadBand=smoothstep(.28,1.26,above.add(cloud.mul(.44)).add(fleck.mul(.19))).oneMinus();
  const rim=top.mul(.56).add(roadBand.mul(.54)).add(.19);
  const wearNoise=fleck.mul(.73).add(grit.mul(.34)).sub(cloud.mul(.31));
  const split=smoothstep(.36,.43,wearNoise.add(rim.mul(.103)).add(knobs.worn.mul(.142)));
  const chips=paint?split.mul(knobs.worn).mul(rim).saturate():float(0);
  const patina=paint?mix(finishTone,vec3(.355,.321,.247),knobs.worn.mul(.21).mul(top.mul(.68).add(.42))):finishTone;
  const metal=mix(vec3(.136,.071,.032),vec3(.35,.326,.28),smoothstep(.29,.47,wearNoise));
  const worn=mix(patina,metal,chips);
  const extra=knobs.grime.sub(1).max(0);
  const throwMask=grain3.x.mul(.43).add(grain3.y.mul(.57)).add(grit.mul(.34)).add(roadBand.mul(.36));
  const deposits=smoothstep(.79,.90,throwMask.add(extra.mul(.12))).mul(roadBand.mul(.86).add(.14));
  const dry=dust.mul(knobs.grime).mul(rubber?.65:1).saturate();
  // Fresh spray reaches tyres before it spreads higher up the body.
  const spatter=smoothstep(.86,.99,throwMask.add(extra.mul(.08))).mul(roadBand).mul(knobs.wetClay).mul(knobs.grime.min(1));
  const caked=deposits.mul(extra).add(spatter.mul(extra.oneMinus().max(0)).mul(rubber?.65:.42)).mul(canvas?.08:rubber?.78:.88).saturate();
  const clay=mix(vec3(.34,.217,.113),vec3(.075,.036,.013),knobs.wetClay).mul(cloud.add(.91));
  surface.colorNode=mix(mix(worn,vec3(.23,.151,.078),dry),clay,caked);
  const matte=paint?knobs.coat:float(canvas?.92:rubber?.78:.54);
  const cleanRough=matte.add(cloud.mul(.16)).add(fleck.mul(.17)).add(grit.mul(.16)).add(dry.mul(.95)).clamp(.13,.98);
  surface.roughnessNode=mix(mix(cleanRough,float(.51),chips),knobs.wetClay.mul(-.61).add(.89),caked);
  if(paint)surface.metalnessNode=chips.mul(.72).mul(caked.oneMinus());
  const field=laneLight();
  surface.aoNode=field.sky;
  surface.emissiveNode=surface.colorNode.mul(field.bounced).mul(dark?.38:1.04);
  finishes.set(m,surface);
  return surface;
}
