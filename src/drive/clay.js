import {knobs} from '../look.js';
import * as T from 'three/webgpu';
import {storage,uint,vec2,float,floor,fract,mix,smoothstep,abs} from 'three/tsl';
const W=256,H=2048,ppm=50;
const buf=new T.StorageBufferAttribute(new Float32Array(W*H),1);
const field=storage(buf,'float',W*H).toReadOnly();
const info=window.jeepMud={prints:0,perWheel:{},drag:0,peak:0,thrown:0};
export function impression(x,z){
  const grid=vec2(x,z).mul(ppm),lo=floor(grid),uv=fract(grid);
  const read=(i,j)=>{
    const row=lo.y.add(j),page=floor(row.div(H));
    const col=lo.x.add(i);
    const index=row.sub(page.mul(H)).mul(W).add(col.sub(floor(col.div(W)).mul(W)));
    const a=field.element(uint(index.clamp(0,W*H-1))).sub(page.mul(2));
    return a.clamp(0,1).mul(smoothstep(1.01,1.5,a).oneMinus());
  };
  return mix(mix(read(0,0),read(1,0),uv.x),mix(read(0,1),read(1,1),uv.x),uv.y);
}
const wrap=(k,m)=>((k%m)+m)%m;
const rows=new Set();
function press(w,x,z,yaw,amount,brake){
  const ix=Math.round(x*ppm),iz=Math.round(z*ppm),s=Math.sin(yaw),c=Math.cos(yaw);
  const last=w.print;
  if(last&&Math.hypot(last.x-x,last.z-z)<.017)return;
  w.print={x,z};info.prints++;info.perWheel[w.key]=(info.perWheel[w.key]||0)+1;
  for(let j=iz-7;j<=iz+7;j++){
    const row=wrap(j,H),page=2*Math.floor(j/H);
    for(let i=ix-7;i<=ix+7;i++){
      const dx=i/ppm-x,dz=j/ppm-z,along=dx*s+dz*c,side=dx*c-dz*s;
      if(Math.abs(along)>.038||Math.abs(side)>.128)continue;
      const lug=Math.cos(40.2*(w.rolling+along+Math.abs(side)*.49+(side<0?.045:0)));
      const edge=Math.min(1,(.128-Math.abs(side))*41);
      const pressure=Math.min(1,amount*1.42)*edge*(brake?.92:lug>.05?1:.27);
      const k=row*W+wrap(i,W),old=buf.array[k]-page;
      buf.array[k]=page+Math.max(pressure,old>0&&old<=1?old:0);
      rows.add(row);
    }
  }
}
export function mudSystem(scene,terrain){
  const dirt=new T.InstancedMesh(new T.IcosahedronGeometry(1,0),new T.MeshStandardNodeMaterial({color:0x493122,roughness:.7}),192);
  dirt.name='Thrown earth';dirt.count=0;dirt.frustumCulled=false;dirt.receiveShadow=true;scene.add(dirt);
  const matrix=new T.Object3D(),clods=[];
  let seed=87365;
  const droplets=[],cap=1800,axis=new T.Vector3(0,1,0),velocity=new T.Vector3();
  const drops=new T.InstancedMesh(new T.IcosahedronGeometry(1,0),
    new T.MeshStandardNodeMaterial({roughness:.19,metalness:.05,emissive:0x302a20}),cap);
  const brown=new T.Color(0x563a22),foam=new T.Color(0xd4c4a6),sky=new T.Color(0x97a3ac),tint=new T.Color();
  drops.name='Wheel spray';drops.count=0;drops.frustumCulled=false;drops.receiveShadow=true;
  drops.setColorAt(0,sky);scene.add(drops);
  info.waterDrops=info.clayDrops=info.entries=info.live=info.high=0;
  // Each cross section stays at the contact station and peels apart as the sheet leaves the tread.
  const trails=new Map(),web=new T.BufferGeometry(),maxVerts=36*64*4;
  const xyz=new T.BufferAttribute(new Float32Array(maxVerts*3),3).setUsage(T.DynamicDrawUsage);
  const rgba=new T.BufferAttribute(new Float32Array(maxVerts*4),4).setUsage(T.DynamicDrawUsage);
  const webUV=new T.BufferAttribute(new Float32Array(maxVerts*2),2).setUsage(T.DynamicDrawUsage);
  web.setAttribute('position',xyz);web.setAttribute('color',rgba);web.setAttribute('uv',webUV);
  // Long threads and holes move with the water as it stretches.
  const alpha=new Uint8Array(128*128*4);
  for(let y=0;y<128;y++)for(let x=0;x<128;x++){
    const u=x*Math.PI/64,v=y*Math.PI/64,idx=4*(x+y*128);
    const ripple=u*12+Math.sin(v*2+u*3)+.45*Math.sin(v*5-u*5);
    const film=.43+.31*Math.sin(ripple)+.29*Math.sin(ripple*3+v*4)+.39*((Math.imul(x*731+y*73,2654435761)>>>0)/4294967296-.5);
    alpha[idx+1]=Math.min(255,Math.max(0,film*308));alpha[idx+3]=255;
  }
  const holes=new T.DataTexture(alpha,128,128);
  holes.wrapS=holes.wrapT=T.RepeatWrapping;holes.minFilter=holes.magFilter=T.LinearFilter;holes.needsUpdate=true;
  const sheets=new T.Mesh(web,new T.MeshBasicNodeMaterial({vertexColors:true,transparent:true,
    alphaMap:holes,depthWrite:false,side:T.DoubleSide,fog:false}));
  sheets.visible=false;
  sheets.name='Breaking water';sheets.frustumCulled=false;web.setDrawRange(0,0);scene.add(sheets);
  function splash(w,p,run,wet,power,c,s,dir,side){
    w.flow=(w.flow||0)+Math.abs(run);
    if(w.flow<.078||wet<.044||knobs.jets.value<=0)return;
    w.flow=0;
    if(!trails.has(w))trails.set(w,[]);
    const rows=trails.get(w),v=power*knobs.throwScale.value*(.52+.58*Math.sqrt(wet)),t=rand();
    rows.push({age:0,x:p.x+side*.096*c,z:p.z-side*.096*s,y:w.ground+.04,c,s,side,dir,
      v,wet,h:3.18+t*1.93,b:1.55+rand()*1.94,u:rand(),phase:rand()*6.28});
    if(rows.length>64)rows.shift();
  }
  function drawWater(dt,origin){
    let n=0;
    for(const rows of trails.values()){
      for(const row of rows)row.age+=dt;
      while(rows.length&&rows[0].age>.43)rows.shift();
      let previous=null,last;
      for(const q of rows){
        const points=[],age=q.age+.017,fade=Math.max(0,1-(age/.31)**2);
        for(let i=0;i<7;i++){
          const f=i/6,r=Math.sin(q.phase+i*3.47);
          const across=q.side*(.013+age*q.v*((1.5+q.b*.32)*(.25+.75*f)+r*.17));
          const along=-q.dir*(.048+age*q.v*(.47+q.u+f*.79));
          const h=age*(q.h*q.v*(f*.98+.07)-4.905*age);
          const a=Math.min(.91,fade*(.26+.54*q.wet)*(.65+.37*r)*(i===6?.19:1)*knobs.jets.value);
          const lit=.44+r*.26+q.u*.27,foam=Math.min(1,f*lit);
          points.push([q.x+q.c*across+q.s*along,q.y+Math.max(-.022,h),q.z-origin-q.s*across+q.c*along,
            .095+foam*.83,.067+foam*.81,.04+foam*.78,h<-.018?0:a,q.z*.81+q.x*.42,f*.61]);
        }
        if(previous&&Math.hypot(q.x-last.x,q.z-last.z)<.23 && q.age-last.age>-.11){
          for(let i=0;i<6;i++)for(const a of [previous[i],points[i],previous[i+1],previous[i+1],points[i],points[i+1]]){
            webUV.setXY(n,a[7],a[8]);xyz.setXYZ(n,a[0],a[1],a[2]);rgba.setXYZW(n++,a[3],a[4],a[5],a[6]);
          }
        }
        previous=points;last=q;
      }
    }
    web.setDrawRange(0,n);sheets.visible=n>0;info.sheetTriangles=n/3;
    if(n){webUV.needsUpdate=xyz.needsUpdate=rgba.needsUpdate=true}
  }
  function fan(w,p,car,yaw,run,hit,shear){
    const speed=Math.abs(car.v), side=Math.sign(w.at.x), dir=Math.sign(car.v);
    const depth=Math.max(0,hit.depth), wet=Math.min(1,depth*29);
    const entry=depth>.002&&!w.wet;
    w.wet=depth>(w.wet ? .0007 : .002);
    if(speed<.65||!run)return;
    const power=Math.min(1.38,speed/7.6), c=Math.cos(yaw),s=Math.sin(yaw);
    splash(w,p,run,wet,power,c,s,dir,side);
    if(entry){w.impacts=(w.impacts||0)+1;w.entryDepth=wet;info.entries++}
    w.budget=(w.budget||0)+knobs.jets.value*(Math.abs(run)*(shear*19+Math.sqrt(wet)*152)+(entry?15:0))*Math.min(1,power*1.6);
    let count=Math.floor(w.budget);w.budget-=count;
    while(count>0&&droplets.length<cap){
      const water=wet>.02&&rand()<.94, lift=rand(), wide=rand(), streak=rand();
      const f=power*knobs.throwScale.value*(water?.79+.56*Math.sqrt(wet):.76);
      const back=-dir*(.45+2.55*wide)*f;
      const outwards=side*(1.04+3.57*wide)*(1-lift*.31)*f;
      const up=(1.12+lift*3.73)*f;
      const x=p.x+side*c*.11-dir*s*.09,z=p.z-side*s*.11-dir*c*.09;
      const spread=water?4:1;
      for(let j=0;j<spread&&count>0&&droplets.length<cap;j++,count--){
        const v=1-j*.105+rand()*.12, size=(.003+rand()**2*.012)*(water?1:1.13);
        const shade=water?.49+.51*rand():rand()*.094;
        droplets.push({x:x+rand()*.046-.023,z:z+rand()*.046-.023,y:w.ground+.045,ground:w.ground,
          vx:(s*back+c*outwards)*v,vz:(c*back-s*outwards)*v,vy:up*v,age:0,
          r:size,stretch:water?.78+streak:0,shade,blue:rand()});
        if(water)info.waterDrops++;else info.clayDrops++;
      }
    }
  }
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  function wheel(w,p,car,run,brake){
    w.mud=w.pool=0;
    if(car.air||p.z<1545||p.z>2110||w.kind!=='ground'){w.print=null;return 0}
    const hit={mud:0,depth:0};terrain.height(p.x,p.z,true,hit);
    const shear=Math.min(1,hit.mud*.93+Math.max(0,hit.depth)*8)*0.7946;
    w.mud=hit.mud;w.pool=Math.max(0,hit.depth);
    if(shear<.055&&w.pool<=.001){w.print=null;w.wet=false;return 0}
    const yaw=car.yaw+(w.front?car.steer:0);
    fan(w,p,car,yaw,run,hit,shear);
    w.rolling=(w.rolling||0)+run;
    if(Math.abs(run)>1e-6)press(w,p.x,p.z,yaw,Math.sqrt(shear),brake);
    if(Math.abs(car.v)>2&&rand()<Math.abs(run)*shear*5*knobs.jets.value&&clods.length<192){
      const cross=(w.at.x>0?1:-1)*(.38+rand()*1.8)*knobs.throwScale.value,back=-Math.sign(car.v)*Math.min(4,Math.abs(car.v)*(.13+.47*rand()))*knobs.throwScale.value;
      const c=Math.cos(yaw),s=Math.sin(yaw),jump=knobs.throwScale.value*Math.min(1,Math.abs(car.v)/8);
      clods.push({x:p.x,z:p.z,y:w.ground+.075,ground:w.ground,vx:s*back+c*cross,vz:c*back-s*cross,vy:(1+rand()*3.1)*jump,r:.009+rand()**2*.034,age:0});
      info.thrown++;
    }
    return shear;
  }
  function frame(dt,origin,drag){
    info.drag=drag;info.peak=Math.max(info.peak,drag);
    if(rows.size){
      const sorted=Array.from(rows).sort((a,b)=>a-b);
      let from=sorted[0],last=from;
      for(const row of sorted){
        if(row>last+1){buf.addUpdateRange(from*W,(last-from+1)*W);from=row}
        last=row;
      }
      buf.addUpdateRange(from*W,(last-from+1)*W);buf.needsUpdate=true;rows.clear();
    }
    drawWater(dt,origin);
    let live=0;
    for(let i=droplets.length-1;i>=0;i--){
      const q=droplets[i];q.age+=dt;
      const drag=Math.exp(-dt*(q.stretch?1.7:.6));
      q.x+=q.vx*dt;q.z+=q.vz*dt;q.y+=dt*(q.vy-4.905*dt);
      q.vy-=9.81*dt;q.vx*=drag;q.vz*=drag;
      if(q.y<=q.ground||q.age>1.17){droplets[i]=droplets[droplets.length-1];droplets.pop();continue}
      const r=q.r*Math.min(1,(q.y-q.ground)*14);
      velocity.set(q.vx,q.vy,q.vz);
      matrix.position.set(q.x,q.y,q.z-origin);
      matrix.scale.set(r,r+q.stretch*velocity.length()*.011*Math.exp(-q.age*6),r*.79);
      matrix.quaternion.setFromUnitVectors(axis,velocity.normalize());matrix.updateMatrix();
      drops.setMatrixAt(live,matrix.matrix);
      tint.copy(brown).lerp(q.blue>.57?sky:foam,q.shade);
      drops.setColorAt(live++,tint);
    }
    drops.count=info.live=live;info.high=Math.max(info.high,live);
    if(live)drops.instanceMatrix.needsUpdate=drops.instanceColor.needsUpdate=true;
    let count=0;
    for(let i=clods.length-1;i>=0;i--){
      const q=clods[i];q.age+=dt;q.vy-=9.81*dt;q.x+=dt*q.vx;q.y+=dt*q.vy;q.z+=dt*q.vz;
      if(q.y<q.ground||q.age>1.1){clods.splice(i,1);continue}
      matrix.position.set(q.x,q.y,q.z-origin);matrix.scale.set(q.r,q.r*.78,q.r*1.52);
      matrix.rotation.set(q.age*12,q.age*17,i);matrix.updateMatrix();dirt.setMatrixAt(count++,matrix.matrix);
    }
    dirt.count=count;if(count)dirt.instanceMatrix.needsUpdate=true;
  }
  return {wheel,frame};
}
