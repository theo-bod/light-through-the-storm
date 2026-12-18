import {knobs} from '../look.js';
import * as T from 'three/webgpu';
import {uniform,texture,vec2,vec3,uv,mix,float,textureSize,smoothstep} from 'three/tsl';
import {mulberry32} from '../core/rng.js';
let shower=0.75, spray=0.65,dirt=0.75,windScale=1;
const W=896,H=504, data=new Uint8Array(W*H*4);
const glass=new T.DataTexture(data,W,H,T.RGBAFormat);
glass.minFilter=glass.magFilter=T.LinearFilter;
glass.needsUpdate=true;
const pane=texture(glass);
const film=new Uint8Array(W*H*2), sediment=new T.DataTexture(film,W,H,T.RGFormat);
sediment.minFilter=sediment.magFilter=T.LinearFilter;sediment.needsUpdate=true;
const dirtMap=texture(sediment);
export const rainAmount=uniform(shower);
const aspect=uniform(16/9);
export function optics(hdr,sceneColor){
  const at=uv(), pixel=vec2(1).div(vec2(textureSize(sceneColor)));
  const c=sceneColor.rgb;
  const dx=vec2(pixel.x,0),dy=vec2(0,pixel.y);
  const mean=sceneColor.sample(at.add(dx)).rgb.add(sceneColor.sample(at.sub(dx)).rgb)
    .add(sceneColor.sample(at.add(dy)).rgb).add(sceneColor.sample(at.sub(dy)).rgb).mul(.25);
  // Reuse the four sharpen neighbours. Roll off sharpening at high contrast and soften subpixel peaks.
  const contrast=c.sub(mean).abs().div(c.add(mean).add(.026));
  const edgeWeight=smoothstep(.18,.67,contrast.r.max(contrast.g).max(contrast.b)).mul(knobs.edgeAA);
  const diff=c.sub(mean).mul(mix(knobs.sharp,float(-.48),edgeWeight.mul(1.45).min(1)));
  const bound=c.mul(.19).add(.004);
  const detail=hdr.add(diff.max(bound.negate()).min(bound)).max(0);
  const paneUV=vec2(at.x,at.y.oneMinus());
  const bead=pane.sample(paneUV);
  const vec=bead.rg.sub(.5).mul(vec2(float(1).div(aspect),1));
  const displace=vec.mul(bead.b.mul(.081).add(.016));
  const ray=at.sub(displace.mul(vec2(1,-1))).clamp(.001,.999);
  const caustic=sceneColor.sample(ray).rgb;
  const edge=smoothstep(.55,.98,bead.g);
  const glint=smoothstep(.76,.97,bead.r).mul(smoothstep(.5,.85,bead.g));
  const focused=mix(detail,caustic,.79).mul(edge.mul(.55).add(.71))
      .add(vec3(.71,.81,1).mul(glint.mul(.54).add(edge.mul(.087))));
  const wet=mix(detail,focused,bead.a.mul(.87).mul(knobs.beads).clamp(0,1));
  const stain=dirtMap.sample(paneUV);
  const clay=mix(vec3(.016,.008,.004),vec3(.143,.071,.025),stain.g);
  const wash=clay.mul(mean.mul(.33).add(.65)).add(vec3(.136,.102,.069).mul(smoothstep(.83,1,stain.g)));
  return mix(wet,wash,stain.r);
}
export function squall(scene,world,drive){
  const random=mulberry32(94771), drops=[], silt=mulberry32(8126),flecks=[],stats={mudHits:0,mudSpecks:0,stains:0,hits:0,spray:0,beads:0,depth:0,visible:true};
  window.jeepWeather=stats;
  stats.wipe=()=>{drops.length=0;flecks.length=0;acc=0;dirty=true;};
  const max=3020;
  const points=new Float32Array(max*6),attr=new T.BufferAttribute(points,3).setUsage(T.DynamicDrawUsage);
  const geo=new T.BufferGeometry();geo.setAttribute('position',attr);
  const mat=new T.LineBasicMaterial({transparent:true,opacity:.135,color:0xd9e5ff,depthWrite:false,fog:false});
  // Taper the exposure down each streak and vary it by drop.
  const glints=new Float32Array(max*6),shine=mulberry32(898);
  for(let i=0;i<max;i++){
    const s=.26+shine()*.72;
    glints.set([s*.91,s,s,s*.09,s*.105,s*.136],i*6);
  }
  geo.setAttribute('color',new T.BufferAttribute(glints,3));mat.vertexColors=true;
  const rain=new T.LineSegments(geo,mat);
  rain.frustumCulled=false;rain.name='Passing shower';rain.renderOrder=12;scene.add(rain);
  const seeds=Float32Array.from({length:max*4},()=>random());
  const wrap=(v,m)=>v-m*Math.floor(v/m);
  let t=0,lastSplash=-1,acc=0,wet=false,dirty=true;
  function bead(x,y,r,burst=0){
    if(drops.length>=112)drops.shift();
    drops.push({x,y,r,age:0,life:1.55+random()*5,skew:random()-.5,vy:burst,vx:(random()-.5)*burst*.7});
  }
  for(let i=0;i<Math.round(shower*53);i++){
    const x=random(),y=random();
    if(Math.abs(x-.5)<.2&&Math.abs(y-.5)<.25)continue;
    bead(x,y,1.3+random()**3*5.7);
  }
  addEventListener('keydown',e=>{
    if(e.code!=='KeyN'||e.repeat||e.ctrlKey||e.altKey||e.metaKey)return;
    stats.visible=!stats.visible;stats.wipe();
  });
  let lastDirt=-2;
  function spit(side,force){
    const x=side>0?.09+silt()*.19:.91-silt()*.19,y=.108+silt()**1.25*.352;
    const n=Math.ceil((11+force*19)*dirt);
    for(let i=0;i<n;i++){
      const d=i===0?0:silt()**1.65,az=silt()*6.283;
      const r=i===0?2.45+force*8.1+silt()*2.9:.96+silt()**3*(2.5+force*4.4)*(1-.55*d);
      const px=x+d*Math.cos(az)*.152,py=y+d*(Math.sin(az)*.182+.087);
      if(px<0||px>1||py<0||py>1)continue;
      if(flecks.length>=104)flecks.shift();
      flecks.push({x:px,y:py,r,age:0,life:3.4+silt()*5.6,angle:az,stretch:.81+.6*silt(),phase:silt()*6.28,colour:.09+.27*silt()});
      stats.mudSpecks++;
    }
    stats.mudHits++;lastDirt=t;
  }
  function dirtOnGlass(dt,enabled){
    if(!flecks.length&&!dirty&&!stats.stains)return;
    film.fill(0);
    for(let i=flecks.length-1;i>=0;i--){
      const m=flecks[i];m.age+=dt*(.69+.66*rainAmount.value);
      if(m.age>=m.life){flecks.splice(i,1);continue;}
      const drip=Math.min(1,m.age*.55)*Math.max(0,m.r-4);
      const ry=m.r*m.stretch+drip*.53, rx=m.r*16/9/aspect.value;
      const cx=m.x*W,cy=m.y*H-drip*.86,opacity=Math.min(1,(m.life-m.age)*.46)*.94*enabled;
      for(let j=Math.max(0,Math.floor(cy-1.6*ry));j<=Math.min(H-1,cy+1.6*ry);j++){
        const dy=(j-cy)/ry;
        for(let k=Math.max(0,Math.floor(cx-1.7*rx));k<=Math.min(W-1,cx+1.7*rx);k++){
          const dx=(k-cx)/rx+dy*.29*Math.cos(m.angle);
          const a=Math.atan2(dy,dx);
          const q=Math.hypot(dx,dy)+.114*Math.sin(a*3+m.phase)+.085*Math.cos(a*7+m.angle)+.054*Math.sin(a*13+m.phase);
          if(q>1.17)continue;
          const idx=2*(j*W+k),s=Math.max(0,Math.min(1,(1.17-q)*2.65))*opacity;
          if(film[idx]>=s*255)continue;
          const grit=.085*Math.sin(52*dx+21*dy)*Math.cos(31*dy+17*dx);
          film[idx]=255*s;
          film[idx+1]=255*Math.max(0,Math.min(1,m.colour+grit+.24*dy+.69*Math.exp(-((q-.79)**2)*94)*Math.max(0,dy-dx)));
        }
      }
    }
    stats.stains=flecks.length;sediment.needsUpdate=true;
  }
  const wheel={};
  function onWater(car,side){
    const l=drive.info.wheelbase*.5,w=side*drive.info.track*.5;
    const c=Math.cos(car.yaw),s=Math.sin(car.yaw);
    const x=car.x+s*l+c*w,z=car.z+c*l-s*w;
    wheel.depth=-1;wheel.mud=0;world.terrain.height(x,z,true,wheel);
    return Math.max(0,wheel.depth);
  }
  function draw(dt,speed,enabled){
    dirtOnGlass(dt,enabled);
    if(!dirty&&!drops.length)return;
    data.fill(0);dirty=false;
    for(let i=drops.length-1;i>=0;i--){
      const d=drops[i];
      d.age+=dt;
      d.vy*=Math.exp(-dt*12);d.vx*=Math.exp(-dt*10);
      const slipping=Math.max(0,d.r-3.25);
      d.y+=dt*(d.vy-.0017*slipping*slipping-.002+speed*.00037);
      d.x+=dt*(d.vx-.0028*slipping+d.skew*.002);
      if(d.age>d.life||d.y<-.05||d.x<-.04||d.y>1.08){drops.splice(i,1);continue;}
      const fade=Math.min(1,(d.life-d.age)*1.8);
      const rx=d.r*16/9/aspect.value,ry=d.r*(1.06+slipping*.071+Math.abs(d.vy)*.73);
      const cx=d.x*W,cy=d.y*H;
      for(let j=Math.max(0,Math.floor(cy-ry));j<=Math.min(H-1,cy+ry);j++){
        const dy=(j-cy)/ry;
        for(let k=Math.max(0,Math.floor(cx-1.4*rx));k<=Math.min(W-1,cx+1.4*rx);k++){
          const dx=((k-cx)/rx+dy*d.skew*.27)*(1+.14*dy),q=dx*dx+dy*dy;
          if(q>=1)continue;
          const o=4*(j*W+k),a=Math.min(1,(1-q)*3.45)*fade*enabled;
          if(data[o+3]>a*255)continue;
          data[o]=127+dx*123;data[o+1]=127+dy*123;
          data[o+2]=Math.min(255,d.r*24);data[o+3]=255*a;
        }
      }
    }
    stats.beads=drops.length;glass.needsUpdate=true;
  }
  // Folded, two-sided husks turn edge-on in the gusts. A few larger leaves travel lower.
  const scatter=mulberry32(7315),nSeed=Math.round(1*1650);
  const blade=new T.BufferGeometry();
  blade.setAttribute('position',new T.Float32BufferAttribute([-.52,0,0,-.17,.155,.015,.11,0,.063,.17,.13,0,.52,-.04,0,.08,-.132,-.02,-.26,-.097,0],3));
  blade.setIndex([0,1,2,2,1,3,2,3,4,4,5,2,2,5,6,6,0,2]);blade.computeVertexNormals();
  const husk=new T.MeshStandardNodeMaterial({side:T.DoubleSide,roughness:.72});
  const seedCloud=new T.InstancedMesh(blade,husk,nSeed);
  seedCloud.frustumCulled=false;seedCloud.receiveShadow=true;scene.add(seedCloud);
  const mote=new T.Object3D(),colour=new T.Color(),swarm=[];
  for(let i=0;i<nSeed;i++){
    const leaf=i%47===0,pollen=i%3===0;
    swarm.push([scatter()*44,scatter()*38,scatter()*6.28,scatter()*4.1,.42+scatter()*.61,
      leaf?.094+scatter()*.058:pollen?.009+scatter()*.014:.028+scatter()*.043,leaf]);
    colour.setHex(leaf?0x98722d:pollen?0xffefb4:i%4?0xf9cf79:0xfff9d5);
    seedCloud.setColorAt(i,colour.multiplyScalar(.72+scatter()*.8));
  }
  seedCloud.instanceMatrix.setUsage(T.DynamicDrawUsage);
  stats.chaff=nSeed;
  return (dt,cam,inside,originZ)=>{
    rain.position.z=-originZ;
    shower=knobs.shower.value;spray=knobs.spray.value;dirt=knobs.mud.value;windScale=knobs.gale.value;
    const car=drive.state(),speed=Math.abs(car.v),enabled=drive.active&&stats.visible?Math.max(0,1-inside):0;
    aspect.value=window.jeepFrame.ratio;t+=dt;
    const breeze=knobs.windTime.value,gust=.73+.18*Math.sin(breeze*1.35)+.09*Math.sin(breeze*3.1);
    const power=enabled*shower*gust;
    seedCloud.count=Math.round(nSeed*knobs.chaff.value);stats.chaff=seedCloud.count;
    seedCloud.visible=inside<.55&&cam.z>1545&&cam.z<2190&&drive.active;
    if(seedCloud.visible){
      const flow=windScale*(5.3*breeze-.88*Math.cos(1.35*breeze)-.18*Math.cos(3.1*breeze));
      for(let i=0;i<nSeed;i++){
        const [startX,startZ,spin,lift,drag,size,leaf]=swarm[i];
        const f=breeze*drag,across=spin+2.7*f;
        const x=wrap(startX+flow*drag+.47*Math.sin(across)-cam.x+22,44)-22;
        const z=wrap(startZ+flow*drag*.59+.59*Math.sin(f+spin)-cam.z+19,38)-19;
        const rise=.6*Math.sin(across)+.51*Math.sin((x+cam.x)*.47-breeze*2.7+spin);
        const y=cam.y-1.42+lift*(leaf?.46:1)+rise;
        const d=Math.hypot(x,z);
        const edge=Math.min(1,Math.max(0,(18.8-d)*.37),Math.max(0,(d-.95)*1.3));
        mote.position.set(cam.x+x,y,cam.z+z-originZ);
        mote.rotation.set(across*2,spin+.49*Math.sin(across)-.49,f*4.8+spin);
        mote.scale.setScalar(size*edge*.79);mote.scale.y*=leaf?1.57:1;
        mote.updateMatrix();seedCloud.setMatrixAt(i,mote.matrix);
      }
      seedCloud.instanceMatrix.needsUpdate=true;
    }
    mat.opacity=.173*enabled*knobs.streak.value*Math.max(1,power);
    rainAmount.value=power;rain.visible=power>.001;stats.streaks=0;
    if(rain.visible){
      const count=Math.min(max,Math.floor(max*power));
      const drift=windScale*(7.3*breeze-1.333*Math.cos(1.35*breeze)-.29*Math.cos(3.1*breeze));
      stats.streaks=count;stats.gust=gust*windScale;
      for(let i=0;i<count;i++){
        const u=i*4,a=i*6,fall=8.1+seeds[u+3]*3.6;
        const x=cam.x+wrap(seeds[u]*22+drift-cam.x+11,22)-11;
        const y=cam.y+wrap(seeds[u+1]*11-t*fall-cam.y+5.5,11)-5.5;
        const z=cam.z+wrap(seeds[u+2]*22+drift*.59-cam.z+11,22)-11;
        const shutter=(.006+.008*seeds[u+3])*knobs.duration.value;
        points[a]=x;points[a+1]=y;points[a+2]=z;
        points[a+3]=x-10*gust*windScale*shutter;points[a+4]=y+fall*shutter;points[a+5]=z-5.9*gust*windScale*shutter;
      }
      geo.setDrawRange(0,count*2);attr.needsUpdate=true;
      acc+=dt*power*(9+speed*1.6);
      while(acc>=1){acc--;bead(random(),random(),1.42+5.23*random()**3);}
    }
    if(dt>0&&enabled&&speed>1.3&&!car.air&&car.z>1545&&car.z<2110){
      const left=onWater(car,1),mudL=wheel.mud,right=onWater(car,-1),mudR=wheel.mud,depth=Math.max(left,right);
      const puddle=depth>.002&&(!wet||t-lastSplash>.39)&&t-lastSplash>.16;
      const churn=Math.max(mudL,mudR);
      if(dirt>0&&((puddle&&t-lastDirt>.31)||(speed>4.1&&churn>.43&&t-lastDirt>1.38))){
        const strength=Math.min(1,.12+speed*.058+depth*7)*dirt;
        spit((puddle?left>right:mudL>mudR)?1:-1,strength*(puddle?.72:.48));
      }
      stats.depth=depth;
      if(puddle){
        lastSplash=t;if(spray>0)stats.hits++;
        const hit=Math.min(1,speed*.095+.13)*Math.min(1,.48+depth*22)*spray;
        const cx=left>right?.16+.16*random():.84-.16*random(),cy=.09+.26*random();
        const n=Math.ceil(23*hit);
        for(let i=0;i<n;i++){
          bead(cx+(random()-.5)*.34,cy+(random()-.5)*.27,1.3+random()**2*(3.3+8*hit),.24+random()*.97);
        }
        stats.spray+=n;
      }
      wet=depth>.002;
    }else wet=false;
    if(dt>0||dirty)draw(dt,speed,enabled);
  };
}