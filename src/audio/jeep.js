import {knobs} from '../look.js';
import {relate} from './spatial.js';
const [motor,rail,weather,surface]=[1, 0.22, 1, 1];
export function createJeepSound(g){
  const {audio:a,filter,gain,panner,mix}=g, sr=a.sampleRate;
  let seed=9032;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const buffer=seconds=>a.createBuffer(1,Math.round(sr*seconds),sr);
  const noise=buffer(3.79), white=noise.getChannelData(0);
  for(let i=0;i<white.length;i++)white[i]=rand()*2-1;
  function play(buf,out,loop=true,rate=1,when=a.currentTime){
    const src=a.createBufferSource();src.buffer=buf;src.loop=loop;src.playbackRate.value=rate;
    src.connect(out);src.start(when,buf===noise?rand()*2.9:0);return src;
  }
  const fade=(p,value,tau=.055)=>p.setTargetAtTime(value,a.currentTime,tau);
  const engine=gain(.72*motor,mix),road=gain(1.19*surface,mix),sky=gain(2.16*weather,mix);
  g.taps.jeep=engine;g.taps.rain=sky;g.taps.ground=road;g.taps.train=g.railway;
  const cab=panner(engine),body=filter('lowpass',550,.78,cab);
  // Four firing events per two revolutions. Offset their timing, overlap the tails across the seam.
  const rpm0=1200;
  function cycle(exhaust){
    const buf=buffer(2),data=buf.getChannelData(0);
    for(let k=0;k<80;k++){
      const index=Math.round((k*.025+rand()*.0012)*sr),v=(.9+.2*rand())*[1,.83,.94,.76][k%4];
      let turbulence=0;
      for(let j=0;j<sr*.092;j++){
        const t=j/sr,hz=2*Math.PI*t;
        turbulence=turbulence*.84+(rand()-.5)*.49;
        const x=exhaust
          ? Math.sin(hz*78)*Math.exp(-t*48)+.64*Math.sin(hz*124+.25)*Math.exp(-t*84)+(.36*Math.sin(hz*213)+turbulence)*Math.exp(-t*149)
          : (.76*Math.sin(hz*164)+.4*Math.sin(hz*367)+turbulence*1.52)*Math.exp(-t*182)+.18*Math.sin(hz*244)*Math.exp(-t*80);
        data[(index+j)%data.length]+=v*x*Math.min(1,t*1850);
      }
    }
    return buf;
  }
  const pipe=gain(0,body),block=gain(0,body),ex=play(cycle(true),pipe),inlet=play(cycle(false),block);
  function band(to,f,q,rate){
    const level=gain(0,to),tone=filter('bandpass',f,q,level),src=play(noise,tone,true,rate);
    return {tone,level:level.gain,src};
  }
  const intake=band(cab,400,.95,.82);
  // Short, independently pitched impacts. The filter sweep distinguishes suction from splash.
  function hit(to,f0,f1,q,amp,duration,delay=0,soft=false){
    const t=a.currentTime+.004+delay;
    const env=gain(0,to),bp=filter('bandpass',f0,q,env);
    bp.frequency.setValueAtTime(f0,t);bp.frequency.exponentialRampToValueAtTime(f1,t+duration);
    env.gain.setValueAtTime(0,t);env.gain.linearRampToValueAtTime(amp,t+(soft?duration*.22:Math.min(.01,duration*.095)));
    env.gain.exponentialRampToValueAtTime(.00001,t+duration);
    const src=play(noise,bp,false,.8+rand()*.36,t);src.stop(t+duration+.01);
    src.onended=()=>{src.disconnect();bp.disconnect();env.disconnect()};
  }
  const sides=[-1,1].map((sign,i)=>{
    const pan=panner(road,sign*.59),rain=panner(sky,sign*.87);
    return {sign,pan,rain,rush:band(rain,2180,.61,.89+i*.22),bed:band(rain,640,.8,.82+i*.21),
      tyre:band(pan,207,.92,.93+i*.17),brush:band(pan,3900,.8,1+i*.11),slush:band(pan,953,.69,.79+i*.15),
      prev:null,spit:-1,next:-1,snap:-1,pat:-1};
  });
  let rpm=785,gear=0,shift=-1,load=0;
  const rel={},loco={},stats=window.jeepMix={waterLevel:0.74,splashes:0,slaps:0,stems:0,peakRPM:0};
  return (frame,L,train,distance)=>{
    const car=frame.jeepSound,t=a.currentTime,dt=Math.min(.1,frame.dt),running=dt>0&&!!car;
    relate(L,train.x,train.y,train.z,loco);
    fade(engine.gain,.72*knobs.motorGain.value);fade(road.gain,1.19*knobs.surfaceGain.value);fade(sky.gain,2.16*knobs.rainGain.value);
    const railLevel=knobs.trainGain.value/(1+(distance/136)**1.64);
    fade(g.railway.gain,railLevel,.12);
    if(!car)return;
    const v=Math.abs(car.v),roll=running&&!car.air?Math.min(1.38,v/9):0;
    const demand=car.brake||car.pedal*car.v<-.2?0:Math.abs(car.pedal);
    const prev=gear;
    if(car.v<0)gear=0;
    else if(t>shift+.45){
      if(gear<2&&v>[7.6,15.2][gear])gear++;
      else if(gear&&v<[0,5.6,11.3][gear])gear--;
    }
    if(prev!==gear)shift=t;
    const clutch=Math.min(1,Math.max(0,(t-shift-.085)*6));
    load+=(demand*clutch-load)*(1-Math.exp(-dt*12));
    const roadRPM=v*[382,201,127][gear];
    const target=Math.min(3780,Math.max(774+load*585,roadRPM+load*258)+Math.sin(7*t)*13+Math.sin(15.7*t)*9);
    rpm+=(target-rpm)*(1-Math.exp(-dt*(target>rpm?9:6)));
    const rate=rpm/rpm0;
    fade(ex.playbackRate,rate,.032);fade(inlet.playbackRate,rate,.032);
    relate(L,car.x+Math.sin(car.yaw),car.y+.65,car.z+Math.cos(car.yaw),rel);
    const near=running?(car.seat?1.07:.38+.62/(1+(rel.d/10)**2)):0;
    fade(cab.pan,rel.pan*.76);
    fade(body.frequency,(car.seat?890:510)+load*990+rpm*.16);
    fade(pipe.gain,near*(.158+load*.164+.028*rate));fade(block.gain,near*(.081+.166*load));
    fade(intake.tone.frequency,208+rpm*.18);fade(intake.level,near*(.036+.29*load));
    const rain=running?Math.min(1.5,frame.shower):0;
    const lateral=L.rx*Math.cos(car.yaw)-L.rz*Math.sin(car.yaw);
    sides.forEach((s,i)=>{
      const wet=Math.min(1,car.water[i]*32),mud=car.soil[i],brush=car.brush[i],speed=roll*near;
      fade(s.pan.pan,Math.max(-1,Math.min(1,rel.pan*.54-s.sign*lateral*(car.seat?.81:.59))));
      fade(s.rush.level,rain*(.037+.008*roll),.12);fade(s.bed.level,rain*.047,.13);
      if(rain>.02&&t>s.pat){
        hit(s.rain,1200+rand()*3950,520+rand()*810,1.9,(.036+.21*rand()**3)*rain,.028+.096*rand());
        s.pat=t+(.015+.114*rand())/(rain+.17);
      }
      fade(s.tyre.tone.frequency,108+v*11);fade(s.tyre.level,Math.sqrt(speed)*(.088+.16*mud));
      fade(s.slush.level,speed*(.07*mud+.27*wet*knobs.splashGain.value));
      fade(s.brush.level,Math.sqrt(speed)*brush*.153);
      if(speed>.04&&mud>.065&&t>s.next){
        hit(s.pan,310+rand()*160,155,.78,Math.sqrt(speed)*(.049+.125*mud),.27+rand()*.16,0,true);
        hit(s.pan,670,1050+rand()*515,1.1,.068*speed*mud,.19,.038,true);
        stats.slaps++;s.next=t+.12+(.49+rand()*.88)/v;
      }
      if(speed>.03&&brush>.08&&t>s.snap){
        hit(s.pan,2200+rand()*3800,468,1.4,brush*Math.sqrt(speed)*.34,.058+rand()*.135);
        stats.stems++;s.snap=t+(.115+rand()*.55)/v;
      }
      if(s.prev!==null&&car.hits[i]!==s.prev&&speed>.01&&t>s.spit){
        const power=knobs.splashGain.value*Math.min(1,.17+speed*.66+wet*.23);
        // A broad wash with a soft onset, followed by a few irregular droplets.
        hit(s.pan,650+rand()*220,330,.68,.28*power,.54,rand()*.028,true);
        hit(s.pan,1830+rand()*550,895,.76,.19*power,.68,.044,true);
        for(let j=0;j<3;j++)hit(s.pan,1550+rand()*2150,1020,1.22,power*.068,.12+rand()*.11,.07+rand()*.29,true);
        s.spit=t+.26+rand()*.09;stats.splashes++;
      }
      s.prev=car.hits[i];
    });
    Object.assign(stats,{rpm,peakRPM:Math.max(stats.peakRPM,rpm),gear:gear+1,load,rain,trainPan:loco.pan,trainDistance:distance,railLevel,brush:car.brush});
  };
}
