import {knobs} from '../look.js';
import * as T from 'three/webgpu';
import {texture,uv,vec3,vec2,normalMap,diffuseColor,uniform} from 'three/tsl';
import {woodScan,woodNR} from '../render/finish.js';
import {laneLight} from '../render/lane.js';
import {mulberry32} from '../core/rng.js';
import {flash,sourceRay,impact,stormClock,stormRate} from '../render/squallLight.js';
const V=T.Vector3, TAU=2*Math.PI;
const v=(...p)=>new V(...p);
export function landmark(scene,world,camera){
  const rand=mulberry32(15305), signed=()=>rand()*2-1;
  // Lightning behind the rise, clear of the playable track.
  const z=1984,size=3.45,x=world.track.X(1697)+108,y=world.terrain.height(x,z);
  const group=new T.Group();
  scene.add(group);
  group.name='Storm over the ridge';group.scale.setScalar(size);
  const geom=()=>({pos:[],uv:[],rgb:[],ix:[]});
  const wood=geom(), fine=geom();
  function pack(g){
    const geo=new T.BufferGeometry();
    for(const [tag,data,size] of [['position',g.pos,3],['color',g.rgb,3],['uv',g.uv,2]])
      geo.setAttribute(tag,new T.Float32BufferAttribute(data,size));
    geo.setIndex(g.ix);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  }
  const tip=v(0,-1.7,0),glow=new T.PointLight(0xb4caff,0,145,2);
  glow.position.set(0,7,0);group.add(glow);
  const channel=geom(), haze=geom();
  function arc(start,end,width,level){
    let pts=[start,end];
    for(let i=0;i<(level===0?7:4);i++){
      const path=[pts[0]];
      for(let j=1;j<pts.length;j++){
        const a=pts[j-1],b=pts[j],mag=a.distanceTo(b)*.18;
        path.push(a.clone().lerp(b,.5).add(v(signed()*mag,signed()*mag*.51,signed()*mag)),b);
      }
      pts=path;
    }
    for(let i=1;i<pts.length;i++){
      const p=pts[i-1],q=pts[i],t=i/pts.length;
      const axis=q.clone().sub(p).normalize();
      const a=v().crossVectors(axis,v(0,0,1)).normalize(),b=v().crossVectors(axis,a);
      const r=width*(level?1-.94*t:.81+rand()*.28);
      for(const g of [channel,haze]){
        const base=g.pos.length/3, radius=r*(g===haze?5:1);
        for(const pt of [p,q])for(let k=0;k<6;k++){
          const theta=k*TAU/6;
          const point=pt.clone().addScaledVector(a,radius*Math.cos(theta)).addScaledVector(b,radius*Math.sin(theta)).addScaledVector(axis,(pt===p?-1:1)*r*.8);
          g.pos.push(point.x,point.y,point.z);g.uv.push(0,0);
          const power=(level?1-t*.87:1)/(level+1);
          g.rgb.push(power*.52,power*.65,power);
        }
        for(let k=0;k<6;k++){
          const j=base+k,h=base+(k+1)%6;
          g.ix.push(j,h,j+6,j+6,h,h+6);
        }
      }
      if(level===0&&i%13===5){
        arc(q,q.clone().add(v(signed()*10,-3-rand()*6,signed()*4)),.029,1);
      }else if(level===1&&i===7)arc(q,q.clone().add(v(signed()*3,-1-rand()*3,signed()*3)),.013,2);
    }
  }
  arc(tip,v(-13,50,5),.065,0);
  const voltage=uniform(0);
  const bolt=[channel,haze].map((g,i)=>{
    const mat=new T.MeshBasicNodeMaterial({vertexColors:true,transparent:true,blending:T.AdditiveBlending,depthWrite:false,fog:false});
    mat.colorNode=vec3(i?.7:26,i?.86:24,i?2.45:32).mul(voltage);
    const mesh=new T.Mesh(pack(g),mat);mesh.renderOrder=1010+i;group.add(mesh);return mesh;
  });
  const stats=window.jeepStorm={seconds:0,count:0,delay:4.0,intensity:0,drift:0,groundStrike:[x,y,z]};
  let armed=false,last=0,elapsed=0,next=Infinity,age=10,repeat=0;
  Object.defineProperty(stats,'interval',{enumerable:true,get:()=>repeat,set:v=>{
    if(v===repeat)return;
    repeat=v;next=repeat?elapsed+Math.min(2,repeat):Infinity;
  }});
  function start(){
    armed=true;last=performance.now();next=stats.delay>0?stats.delay:Infinity;
  }
  window.addEventListener('keydown',e=>{
    if(e.code==='KeyK'&&armed&&!e.repeat&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&age>1.3)next=elapsed;
  });
  function tick(origin,scale){
    const now=performance.now(),dt=armed&&!document.hidden?Math.max(0,scale)*(now-last)/1000:0;
    last=now;elapsed+=dt;
    stormClock.value+=dt*knobs.cloudSpeed.value;
    stats.seconds=elapsed;stats.drift=stormClock.value;
    group.position.set(x,y,z-origin);
    const distance=camera.position.distanceTo(group.position);
    group.visible=distance<850;

    impact.value.copy(group.position).addScaledVector(tip,size);
    sourceRay.value.copy(impact.value).add(v(-4,7,0)).sub(camera.position).normalize();
    if(elapsed>=next){
      stats.at=elapsed;stats.count++;next=repeat?elapsed+Math.max(4,repeat)*(1+.18*Math.sin(stats.count*7.13)):Infinity;age=0;
    }else age+=dt;
    const pulse=age<.8?Math.exp(-Math.max(0,age-.057)*12)+.36*Math.exp(-Math.pow((age-.142)/.028,2)):0;
    const strength=knobs.flashPower.value*(1-T.MathUtils.smoothstep(distance,360,760));
    voltage.value=age<.32?pulse*strength:0;
    flash.value=stats.intensity=strength*(pulse*.83+.17*Math.exp(-age*5.7))*(age<1?1:0);
    glow.intensity=flash.value*780*size*size;
    for(const mesh of bolt)mesh.visible=voltage.value>0||!armed;
  }
  return {start,tick};
}
