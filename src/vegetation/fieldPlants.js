import {knobs} from '../look.js';

import * as T from 'three/webgpu';
import {mulberry32} from '../core/rng.js';
import {laneD} from '../world/fieldPath.js';
import {laneLight,plantLight,cloudShade} from '../render/lane.js';
import {diffuseColor,uniform,positionGeometry,attribute,vec3,sin,smoothstep,positionWorld,cameraPosition,normalize,dot} from 'three/tsl';
export function fieldPlants(scene,track,surface,sun){
  const m=new T.MeshStandardNodeMaterial({vertexColors:true,roughness:.89,side:T.DoubleSide});
  const flint=new T.MeshStandardNodeMaterial({vertexColors:true,roughness:.285,side:T.DoubleSide});
  const light=laneLight();
  m.aoNode=light.sky;flint.aoNode=light.sky;flint.emissiveNode=diffuseColor.rgb.mul(light.sky).mul(.11);
  const silk=attribute('silk','float');
  const sunny=dot(normalize(positionWorld.sub(cameraPosition)),sun.sunDir).clamp(0,1);
  const gleam=sunny.mul(sunny).mul(1.55).add(.34).mul(sun.sunVisible).mul(plantLight).mul(knobs.grass)
     .mul(cloudShade().mul(.7).oneMinus()).mul(light.sky);
  m.emissiveNode=diffuseColor.rgb.mul(light.bounced).mul(.81)
    .add(diffuseColor.rgb.mul(vec3(1,.88,.68)).mul(gleam).mul(silk));
  const clock=uniform(0), h=attribute('plantHeight','float'), phase=attribute('plantPhase','float');
  const pulse=sin(phase.sub(clock.mul(2.31))).mul(.5).add(.5);
  const shift=h.mul(smoothstep(0,.37,h).mul(.36).add(.134)).mul(pulse.mul(.81).add(.29)).mul(knobs.gale);
  m.positionNode=positionGeometry.add(vec3(shift.mul(.86),shift.mul(-.17),shift.mul(.51)));
  const patches=new Map(),V=T.Vector3;
  function make(z0){
    const R=mulberry32(321994+z0);
    const positions=[],indices=[],rgb=[],heights=[],phases=[],translucent=[];
    let transmission=0;
    let foot=null;
    const vertex=(p,c,k=1)=>{
      translucent.push(transmission);
      heights.push(foot?Math.max(0,p.y-foot.y):0);phases.push(foot?(foot.x*.86+foot.z*.51)*.224+2.42:0);
      positions.push(p.x,p.y,p.z-z0);rgb.push(c[0]*k,c[1]*k,c[2]*k);return rgb.length/3-1;};
    const xy=(a,l,y=0)=>new V(Math.cos(a)*l,y,Math.sin(a)*l);
    const strip=(p,q,w,v,angle,c,k,j)=>{
      const x=xy(angle,w),y=xy(angle,v);
      const n=vertex(p.clone().sub(x),c,k);
      vertex(p.clone().add(x),c,k);vertex(q.clone().sub(y),c,j);vertex(q.clone().add(y),c,j);
      indices.push(n,n+2,n+1,n+1,n+2,n+3);
    };
    function at(z,d){
      const x=track.X(z)+laneD(z)+d+.108*Math.sin(z*.191)+.049*Math.sin(z*.53);
      return new V(x,surface(x,z),z);
    }
    // Pebbles collect in small fans on crumbling lips.
    const S=mulberry32(9851+z0);
    for(let i=0;i<1140;i++){
      const side=S()<.5?-1:1,edge=S()<.5?-1:1,zc=z0+24*S(),d0=edge*(.057+.253*S());
      const hue=S(), c=hue<.35?[.062,.037,.021]:hue<.69?[.148,.084,.046]:hue<.89?[.24,.205,.174]:[.376,.299,.212];
      const count=1+Math.floor(10*S()**2);
      for(let k=0;k<count;k++){
        const p=at(zc+(S()-.5)*.43,side*(.685+d0+(S()-.5)*.148)),a=S()*6.283;
        const r=k===0?.012+.044*S()**2:.004+.017*S()**2,h=r*(.46+.47*S()), stretch=.57+.48*S();
        p.y+=.0015;
        const tip=vertex(p.clone().add(xy(a,r*.32,h)),c,1.18);
        for(let j=0;j<6;j++){
          const pt=xy(a+j*1.04719755+.29*(S()-.5),r*(.73+.54*S()));
          pt.z*=stretch;
          vertex(p.clone().add(pt.clone().multiplyScalar(.69)).add(new V(0,h*(.42+.37*S()),0)),c,.72+S()*.31);
          vertex(p.clone().add(pt).add(new V(0,-r*.43,0)),c,.19+.21*S());
          const u=tip+1+j*2,v=tip+1+((j+1)%6)*2;
          indices.push(tip,v,u,u,v,u+1,u+1,v,v+1);
        }
      }
    }
    // Flattened fans of newly pushed wet soil. Embed the skirts in the contact mesh.
    if(z0<=1718 && z0+24>1699){
      const U=mulberry32(6853+z0);
      for(let j=0;j<390;j++){
        const z=1699+U()*18;
        if(z<z0||z>=z0+24)continue;
        const d=(U()<.5?1:-1)*(.685+(U()<.5?1:-1)*(.105+.216*U()));
        const a=U()*6.28,scale=.022+.063*U()**2;
        for(let i=0;i<5;i++){
          const r=scale*(i===0?1:.13+.47*U()),p=at(z+U()*.112,d+(U()-.5)*.084);
          const c=[.077,.042,.023],h=r*(.22+.24*U());
          const peak=vertex(p.clone().add(xy(a,r*.18,h)),c,1.12);
          for(let k=0;k<8;k++){
            const l=xy(a+k*.7854,r*(.66+.49*U()));l.z*=.71;
            vertex(p.clone().add(l.clone().multiplyScalar(.62)).add(new V(0,h*(.42+.47*U()),0)),c,.69+U()*.36);
            vertex(p.clone().add(l).add(new V(0,-.58*r,0)),c,.14);
            const u=peak+1+2*k,v=peak+1+2*((k+1)%8);
            indices.push(peak,v,u,u,v,u+1,u+1,v,v+1);
          }
        }
      }
    }
    const rockEnd=indices.length;
    // Low matted runners on the spine between the tyre cuts.
    const grassRand=mulberry32(456+z0);
    for(let i=0;i<1220;i++){
      const z=z0+24*grassRand(),offset=(grassRand()-.5)*.753;
      const p=at(z,offset);p.y-=.008;foot=p;
      const a=grassRand()*6.283, height=.036+.062*grassRand(),w=.002+grassRand()*.003;
      const tint=grassRand(),c=z>1699&&z<1717?(tint<.51?[.38,.231,.082]:tint<.84?[.092,.082,.022]:[.14,.12,.034]):
        (tint<.17?[.32,.224,.069]:tint<.61?[.069,.107,.017]:[.121,.152,.036]);
      for(let j=0;j<7;j++){
        const yaw=a+2.4*j,l=height*(.45+.89*grassRand());
        const mid=p.clone().add(xy(yaw,.39*l,.65*l));
        const tip=mid.clone().add(xy(yaw+.24,.62*l,(grassRand()-.34)*l));
        strip(p,mid,w,w*.86,yaw+1.57,c,.22,.87);
        strip(mid,tip,w*.86,.0003,yaw+1.57,c,.87,1.12);
      }
    }
    // Plantain rosettes, seed stalks and small pale umbels grow in pockets.
    for(let i=0;i<46;i++){
      const zc=z0+R()*24,side=R()<.5?-1:1,dc=side*(1.13+R()*1.46);
      const ripeness=R(),inFlower=R()<.18;
      const number=2+Math.floor(R()*6);
      for(let j=0;j<number;j++){
        const z=zc+R()*1.36,d=dc+(R()-.5)*.44;
        const p=at(z,d);p.y-=.016;foot=p;
        const mature=Math.min(1,Math.max(0,(Math.abs(d)-1.04)*1.62));
        const l=(.11+.18*mature)*(.65+.64*R());
        const a=R()*6.28;
        for(let k=0;k<8;k++){
          const dir=a+2.4*k,L=l*(.54+.72*R()),w=.085*L;
          const c=R()<.19?[.163,.126,.024]:[.048+.036*R(),.102+.086*R(),.012+.022*R()];
          const bend=p.clone().add(xy(dir,L*.43,L*.72)),tip=p.clone().add(xy(dir+.15,L*.96,L*(.24+.55*R())));
          strip(p,bend,.002,w,dir+1.57,c,.23,1.08);
          strip(bend,tip,w,.0003,dir+1.57,c,1.08,.82);
        }
        if(mature<.21)continue;
        const seed=[.42,.303,.102],stem=[.129,.151,.025],cream=[.72,.655,.43];
        const stalks=inFlower?2:4;
        for(let k=0;k<stalks;k++){
          const q=a+2.4*k,h=(.22+.46*mature)*(.63+.55*R()),bend=p.clone().add(xy(q,h*.09,h*.53));
          const end=p.clone().add(xy(q,h*.24,h));
          strip(p,bend,.0022,.0017,q+1.57,stem,.39,.91);
          strip(bend,end,.0017,.0011,q+1.57,stem,.91,1.1);
          if(inFlower){
            for(let f=0;f<8;f++){
              const az=2.4*f;
              const fl=end.clone().add(xy(az,.009*Math.sqrt(f),.018-.0011*f));
              strip(end,fl,.0012,.0014,az+1.57,stem,.74,1);
              strip(fl,fl.clone().add(xy(az,.009,.006)),.0035,.005,az+1.57,cream,.7,1);
            }
          }else{
            const awn=end.clone().add(xy(q,.042,.085));
            strip(end,awn,.0026,.0005,q+1.57,seed,.78,1.15);
            for(let f=0;f<6;f++){
              const a2=q+2.4*f,b=end.clone().lerp(awn,f*.134);
              strip(b,b.clone().add(xy(a2,.019*(1-f*.09),.025)),.0023,.0004,a2+1.57,ripeness<.35?stem:seed,.71,1.34);
            }
          }
        }
      }
    }
    // Each slider reveals whole plants in a stable order. No re-seeding while dragging.
    const baseEnd=indices.length, layers=[];
    function drift(kind,clusters){
      const start=indices.length,ends=[],P=mulberry32(3271+z0+layers.length*7129);
      const bunches=[];
      const featured=z0===1702;
      if(featured)bunches.push(...clusters);
      if(z0===1678 && kind==='straws')bunches.push([1701.80,1.30,1.04],[1701.73,1.49,.96],[1701.99,-1.34,1.07]);
      if(featured&&kind==='straws')bunches.push([1702.41,1.21,.95],[1702.34,-1.58,1.02],[1703.55,1.27,1.03]);
      for(let j=0;j<18;j++)bunches.push([z0+.5+P()*23,(j%2?1:-1)*(1.42+P()*1.55),.71+P()*.43]);
      const n=kind==='straws'?7:kind==='flowers'?5:4;
      for(let j=0;j<n*bunches.length;j++){
        transmission=.055;
        const [zc,dc,H]=bunches[(j*31)%bunches.length];
        const z=zc+(P()-.5)*.81,d=dc+(P()-.5)*.36;
        const p=at(z,d);p.y-=.034;foot=p;
        const a=P()*6.283,dir=P()<.5?0:Math.PI;
        const height=H*(.74+.39*P());
        const straw=[.49,.288,.076],leaf=[.13,.185,.029];
        if(kind==='rushes'){
          for(let k=0;k<11;k++){
            const angle=a+2.4*k,L=height*(.45+.73*P()),w=.003+P()*.007;
            const fall=.17+.47*P(),bend=.1+.33*P(),c=P()<.27?[.33,.227,.072]:[.057+P()*.11,.125+P()*.12,.016];
            let prev=p;
            for(let s=1;s<=5;s++){
              const t=s/5,b=p.clone().add(xy(angle+.29*t,L*bend*t*t,L*t*(1-fall*t*t)));
              strip(prev,b,w*(1-(t-.2)**2),w*(1-t*t),angle+1.57+t,c,.1+t*.9,.29+t*.92);
              prev=b;
            }
          }
        }else{
          const ear=kind==='straws';
          const L=height*(ear?1:.84),yaw=dir+(P()-.5)*1.8;
          const stalk=ear?straw:leaf;
          let prev=p;
          const lean=(P()-.5)*.32;
          for(let i=1;i<=5;i++){
            const t=i*.2,b=p.clone().add(xy(a,lean*L*t,L*t)).add(xy(yaw,.125*L*t**4,-.019*t**4));
            for(const q of [0,1.57])strip(prev,b,.0025,.0021,q,stalk,.21+.16*i,.44+.16*i);
            if(i===2||i===3){
              const la=a+i*2.4,mid=b.clone().add(xy(la,.066,.14));
              strip(b,mid,.003,.009,la+1.57,leaf,.39,.91);
              strip(mid,mid.clone().add(xy(la,.124,.049)),.009,.0001,la+1.57,leaf,.91,1.32);
            }
            prev=b;
          }
          if(ear){
            // A bowed rachis with paired overlapping kernels and long fine awns.
            const length=.111+.108*P(),drop=.42+P()*.79;
            const sheen=.18+.49*(.5+.5*Math.sin(79*d+13.8*z));
            const lift=.48+.72*Math.abs(Math.sin(z*61.44));
            transmission=sheen;
            const point=t=>prev.clone().add(xy(yaw,t*length,length*t*(lift-drop*t)));
            for(let k=0;k<11;k++){
              transmission=sheen*(.37+.91*Math.sin(k*2.39+a)**2);
              const t=k/11,b=point(t),q=point(t+.096);
              strip(b,q,.004,.003,yaw+1.57,straw,.93,1.14);
              for(const sign of [-1,1]){
                const side=yaw+sign*1.57+.56*Math.sin(3*k);
                const peak=point(t+.118).add(xy(side,.009,.006*sign));
                const tip=point(t+.19).add(xy(side,.012,.008*sign));
                const c=[.46+P()*.28,.257+P()*.19,.095+P()*.096];
                for(const u of [0,1.57]){
                  strip(b,peak,.002,.007,u,c,.31,.98);
                  strip(peak,tip,.007,.0007,u,c,.98,1.48);
                }
                strip(peak,point(t+.32+P()*.1).add(xy(side,.022,.018*sign)),.00078,.00008,side+.82,c,1.35,1.52);
              }
            }
          }else{
            // Papery poppy cups and white oxeye rays around dark or ochre centres.
            const red=P()<.44,count=red?6:13,rad=red?.036:.029;
            transmission=red?.29:.64;
            const c=red?[.88,.018,.009]:[.93,.89,.73],tilt=P()*.87+.28;
            const centre=red?[.034,.009,.003]:[.89,.43,.028];
            const normal=xy(a,Math.sin(tilt),Math.cos(tilt)),axis=xy(a+1.57,1);
            const cross=axis.clone().cross(normal);
            const petal=(q,r,h)=>prev.clone().addScaledVector(axis,r*Math.cos(q)).addScaledVector(cross,r*Math.sin(q)).addScaledVector(normal,h);
            for(let k=0;k<count;k++){
              const q=k*6.283/count+a,w=(red?3.7:2.5)/count;
              const r=rad*(.8+P()*.29),h=red?.015+P()*.013:.004+P()*.009;
              const v=vertex(petal(q,.004,0),c,.42);
              vertex(petal(q-w,r*.81,h*.71),c,.84);
              vertex(petal(q,r,h),c,1.2);
              vertex(petal(q+w,r*.84,h*.93),c,.96);
              indices.push(v,v+1,v+2,v,v+2,v+3);
              const b=vertex(petal(q,0,.009),centre,1.23);
              vertex(petal(q,.01,.002),centre,.64);
              vertex(petal(q+6.283/count,.01,.002),centre,.74);
              indices.push(b,b+1,b+2);
            }
          }
        }
        ends.push(indices.length-start);
      }
      layers.push({kind,start,ends});
    }
    drift('flowers',[[1703.58,1.71,1.14],[1704.93,-1.96,1.07],[1706.05,2.52,1.29],[1708.29,-1.74,1.09],[1710,1.51,.94]]);
    drift('straws',[[1702.65,1.78,1.18],[1703.81,1.64,1.29],[1704.41,2.03,1.24],[1703.82,-1.76,1.21],[1704.78,-2.62,1.29],[1706.04,1.89,1.14],[1708.72,-1.65,1.17],[1710.12,2.31,1.12]]);
    drift('rushes',[[1703.23,1.83,1.49],[1703.9,-1.99,1.36],[1705.23,1.63,1.46],[1706.51,-2.3,1.38],[1708.72,1.58,1.23]]);
    foot=null;
    const geo=new T.BufferGeometry();
    geo.setAttribute('position',new T.Float32BufferAttribute(positions,3));
    geo.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
    geo.setAttribute('silk',new T.Float32BufferAttribute(translucent,1));
    geo.setAttribute('plantHeight',new T.Float32BufferAttribute(heights,1));
    geo.setAttribute('plantPhase',new T.Float32BufferAttribute(phases,1));
    geo.setIndex(indices);geo.computeVertexNormals();geo.computeBoundingSphere();
    geo.addGroup(0,rockEnd,0);geo.addGroup(rockEnd,baseEnd-rockEnd,1);
    for(const layer of layers){
      geo.addGroup(layer.start,0,1);layer.group=geo.groups.at(-1);
    }
    geo.userData.layers=layers;
    const o=new T.Mesh(geo,[flint,m]);o.name='Field margin '+z0;o.receiveShadow=o.castShadow=true;
    scene.add(o);return o;
  }
  return (z,origin,seconds)=>{clock.value=knobs.windTime.value;
    for(let j=1558;j<2086;j+=24){
      const dist=Math.abs(z-j-12);
      if(dist<85&&!patches.has(j))patches.set(j,make(j));
      const o=patches.get(j);
      if(o){
        o.position.z=j-origin;o.visible=dist<((globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true)?40:78);
        if(o.visible)for(const {kind,group,ends} of o.geometry.userData.layers){
          const n=Math.floor(.5*knobs[kind].value*ends.length);
          group.count=n>0?ends[n-1]:0;
        }
      }
    }
  };
}
