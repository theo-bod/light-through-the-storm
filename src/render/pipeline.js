import {knobs} from '../look.js';
// Renderer and the only three post effects allowed here: bloom on real light, fog, tone mapping.
import * as THREE from 'three/webgpu';
import { pass, uniform, vec4, float, luminance, smoothstep, mix, min, max } from 'three/tsl';
import {optics} from './weather.js';
import { ssgi } from 'three/addons/tsl/display/SSGINode.js';
import { cross, dFdx, dFdy, Fn, uv, vec2, vec3, textureSize, dot, abs, exp, perspectiveDepthToViewZ, reference } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';

// Above this many pixels the ratio is trimmed (never below 1) to hold 60 fps on an RTX 4060.
const PIXEL_BUDGET = 3840 * 2160;

export async function createRenderer({ trackTimestamp = false } = {}) {
  const renderer = new THREE.WebGPURenderer({ antialias: false, powerPreference: 'high-performance', trackTimestamp });
  await renderer.init();
  if (renderer.backend.isWebGPUBackend !== true && !window.jeepAllowWebGL) {
    renderer.dispose();
    throw new Error('WebGPU is not available: three.js fell back to WebGL2.');
  }
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = !(globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true);
  renderer.shadowMap.type = THREE.PCFShadowMap;
  return renderer;
}

export function pixelRatioFor(width, height) {
  const fixed=window.jeepFrame?.resolutionWidth;
  if(fixed)return fixed/Math.max(1,width,height*16/9);
  const wanted = Math.min(2,Math.max(window.devicePixelRatio||1,1.75));
  const budget = Math.sqrt(PIXEL_BUDGET / Math.max(1, width * height));
  return Math.max(1, Math.min(wanted, budget));
}

export function createPipeline({ renderer, scene, camera, atmosphere }) {
  const pipeline = new THREE.RenderPipeline(renderer);
  const scenePass = pass(scene, camera, { samples: (globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true)?0:4, type: THREE.HalfFloatType });
  const color = scenePass.getTextureNode('output');
  const glow = bloom(color, REST.strength, REST.radius, REST.threshold);   // threshold is linear HDR
  // The most any one pixel may give to the bloom. Out of reach in everyday use; held low while the eye is
  // wide open, so that the veiling glare comes from the great area of daylight in a tunnel mouth and not
  // from the few white-hot pixels of a fire door. Set before the first compile.
  const cap = uniform(NO_CAP);
  glow.highPassFn = ({ input, threshold, smoothWidth }) => {
    const v = luminance(input.rgb);
    const keep = min(float(1), cap.div(max(v, 1e-4)));
    return mix(vec4(0), vec4(input.rgb.mul(keep), input.a), smoothstep(threshold, threshold.add(smoothWidth), v));
  };
  
  const cfg = {"bounce": 0.85, "contact": 0.66, "scale": 0.6};
  const depth=scenePass.getTextureNode('depth');
  const z=scenePass.getViewZNode().negate();
  // A clean view of the same animated sky, seen through the live camera.
  const background=new THREE.Scene();
  const skyMesh=scene.getObjectByName('sky').clone();
  skyMesh.frustumCulled=false;
  background.add(skyMesh);
  const skyPass=pass(background,camera,{samples:0,type:THREE.HalfFloatType});
  skyPass.setResolutionScale((globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true)?.25:.5);
  const beyond=skyPass.getTextureNode('output');
  const invP=uniform(camera.projectionMatrixInverse), camW=uniform(camera.matrixWorld);
  const canGI=renderer.hasFeature('rg11b10ufloat-renderable');
  const light=ssgi(color, depth, null, camera);
  light.useTemporalFiltering=false;
  light.resolutionScale=cfg.scale;
  light.sliceCount.value=4;
  light.stepCount.value=10;
  light.radius.value=2.6;
  light.useScreenSpaceSampling.value=false;
  light.thickness.value=.35;
  light.giIntensity.value=2.4;
  light.aoIntensity.value=1.1;
  light.backfaceLighting.value=.12;
  const gi=light.getGINode(), ao=light.getAONode();
  const near=reference('near','float',camera), far=reference('far','float',camera);
  // A joint bilateral gather on linear view distance avoids lifting the sky onto silhouettes.
  const filteredLight=Fn(()=>{
    const at=uv(), pixel=vec2(1).div(vec2(textureSize(gi)));
    const gather=vec4(0).toVar(), total=float(.00001).toVar(),lightWeight=float(.00001).toVar();
    // Close taps hold the contact shadows. The longer ring gathers indirect light only.
    for(const [i,j] of [[0,0],[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1],
        [2,.5],[-2,-.5],[-.5,2],[.5,-2],[1.5,-2],[-1.5,2],[2,1.5],[-2,-1.5]]){
      const outer=Math.max(Math.abs(i),Math.abs(j))>1;
      const here=at.add(pixel.mul(vec2(i,j)).mul(knobs.denoise.mul(outer?.86:.34).add(1))).clamp(0,1);
      const d=perspectiveDepthToViewZ(depth.sample(here).r,near,far).negate();
      const w=exp(abs(z.sub(d)).negate().div(z.mul(.012).add(.045))).mul(mix(float(1/(1+i*i+j*j)),float(1/(1+.38*(i*i+j*j))),knobs.denoise)).toVar();
      const occ=ao.sample(here).r.toVar();
      const radiance=gi.sample(here).rgb.mul(occ.oneMinus().mul(6).saturate()).toVar();
      // Reduce the vote of isolated hot samples, without darkening uniform bounce or changing AO.
      const range=exp(abs(z.sub(d)).negate().div(z.mul(.024).add(.052))).toVar();
      const broad=range.mul(outer?.54:.9);
      const vote=mix(outer?float(0):w,broad,knobs.denoise);
      const rw=vote.div(luminance(radiance).max(0).mul(knobs.denoise).mul(4.2).add(1)).toVar();
      gather.addAssign(vec4(radiance.mul(rw),outer?float(0):occ.mul(w)));
      lightWeight.addAssign(rw);
      if(!outer)total.addAssign(w);
    }
    return vec4(gather.rgb.div(lightWeight),gather.a.div(total));
  })();
  const combined=Fn(()=>{
    const clean=filteredLight;
    const influence=smoothstep(22,110,z).oneMinus();
    const base=color.rgb;
    const visibility=mix(float(1),clean.a.clamp(.18,1),influence.mul(knobs.contact));
    const receive=base.max(0).sqrt().mul(.48).add(.018).min(.36);
    const indirect=clean.rgb.min(1.25).mul(receive).mul(influence).mul(knobs.bounce);
    return base.mul(visibility).add(indirect);
  })();
  function finish(rgb){
    // Mix the actual HDR sky behind distant terrain and woodland before lens effects.
    const positionInDistance=smoothstep(275,655,z).mul(.45).add(smoothstep(480,1360,z).mul(.43));
    const landOnly=smoothstep(.965,.999,z.div(far)).oneMinus();
    const view=mix(rgb,beyond.rgb,positionInDistance.mul(landOnly).mul(knobs.hills).clamp(0,1));
    const screen=uv().mul(vec2(2,-2)).add(vec2(-1,1));
    const cameraRay=invP.mul(vec4(screen,1,1)).xyz;
    const ray=camW.mul(vec4(cameraRay,0)).xyz.normalize();
    const distance=z.mul(cameraRay.length()).div(cameraRay.z.abs().max(.00001));
    const mist=atmosphere.driftMist(ray,distance);
    const hdr=optics(mix(view,mist.rgb,mist.a).add(glow.rgb.mul(knobs.bloom)),color);
    const l=luminance(hdr);
    const shadows=smoothstep(.018,.28,l).oneMinus();
    const balance=mix(vec3(1,.998,.99),vec3(1.23,1.34,1.47),shadows);
    const centre=uv().sub(.5);
    const falloff=dot(centre,centre).mul(knobs.vignette).oneMinus();
    return vec4(mix(vec3(l),hdr,knobs.saturation).max(0).mul(balance).mul(vec3(knobs.warmth.mul(.28).add(1),1,knobs.warmth.mul(-.27).add(1))).mul(falloff),1);
  }
  const ultra=finish(combined), direct=finish(color.rgb);
  const label=document.createElement('div');
  label.style.cssText='position:fixed;left:24px;top:24px;z-index:42;font:500 12px system-ui;letter-spacing:.08em;color:#fff4db;text-shadow:0 1px 5px #111;pointer-events:none';
  document.body.appendChild(label);
  let live=false, fps=false, until=0, selected='Beauty';
  const positionRay=invP.mul(vec4(uv().mul(vec2(2,-2)).add(vec2(-1,1)),1,1)).xyz;
  const point=positionRay.mul(z.div(positionRay.z.negate().max(.00001)));
  // Orient the quick derivative estimate towards the lens in either framebuffer convention.
  const normal=cross(dFdx(point),dFdy(point));
  const rawNormal=normal.mul(dot(normal,point).greaterThan(0).select(float(-1),float(1))).div(normal.length().max(1e-10));
  // Estimate two slopes in view-space metres. A stem in front of a distant field must
  // not contribute a 20 metre tangent to the Jeep. Fade unsupported slopes at gaps.
  const stableNormal=Fn(()=>{
    const at=uv(), pixel=vec2(1).div(vec2(textureSize(depth)));
    const rayXY=positionRay.xy.div(positionRay.z.negate().max(.000001));
    const span=invP.mul(vec4(pixel.mul(2),0,0)).xy.abs().mul(z).max(.000001).toVar();
    const slope=vec2(0).toVar(), votes=vec2(.055).toVar();
    for(const axis of [vec2(1,0),vec2(0,1)]){
      const scale=dot(span,axis);
      for(const r of [-3,-2,-1,1,2,3]){
        const step=axis.mul(pixel).mul(r);
        const sample=depth.sample(at.add(step).clamp(0,1)).r;
        const dz=perspectiveDepthToViewZ(sample,near,far).negate().sub(z).toVar();
        const rise=dz.div(scale.mul(r)).toVar();
        const weight=smoothstep(2.5,8,abs(rise)).oneMinus().mul(1/(1+.08*r*r)).toVar();
        slope.addAssign(axis.mul(rise.clamp(-8,8)).mul(weight));
        votes.addAssign(axis.mul(weight));
      }
    }
    const grad=slope.div(votes).mul(smoothstep(vec2(.1),vec2(2.4),votes)).mul(vec2(1,-1));
    return vec3(grad,dot(grad,rayXY).add(1)).normalize();
  })();
  const encoded=mix(rawNormal,stableNormal,knobs.normalFit).mul(.5).add(.5);
  const mask=atmosphere.driftMist(camW.mul(vec4(positionRay,0)).xyz.normalize(),point.length()).a;
  const views={
    'Scene colour':vec4(color.rgb,1),
    'Depth':vec4(vec3(float(.6).div(z.mul(.115).add(1)).pow(1.7)),1),
    'View normals':vec4(encoded.mul(smoothstep(.96,.999,z.div(far)).oneMinus()),1),
    'Mist':vec4(vec3(mask),1),
    'Sky':vec4(beyond.rgb,1),
    'Bloom':vec4(glow.rgb.mul(knobs.bloom).mul(5),1)
  };
  if(canGI){
    views['Ambient occlusion']=vec4(vec3(ao.r.clamp(0,1).pow(3)),1);
    views['Indirect light']=vec4(mix(filteredLight.rgb,gi.rgb,knobs.rawBounce).mul(4),1);
  }
  function updatePass(){
    pipeline.outputNode=views[selected] ?? (live?ultra:direct);
    pipeline.needsUpdate=true;
  }
  function setPass(name){
    if(name!=='Beauty'&&!Object.hasOwn(views,name))return;
    if(name!==selected){selected=name;updatePass()}
  }
  function setUltra(on){
    live=canGI && on;
    updatePass();
    until=performance.now()+2000;
  }
  function report(){
    label.textContent=(fps||performance.now()<until)?
      ((live?'ULTRA  /  GI + AO':canGI?'SCREEN GI + AO OFF':'DIRECT  /  GI UNAVAILABLE')+
      '   ·   '+(window.jeepLane.gain.value?'LANE GI ON':'LANE GI OFF')+(fps?'   ·   '+window.__ride.stats().fps+' FPS':'')):'';
  }
  setUltra(new URLSearchParams(location.search).get('gi')!=='0'&&!(window.jeepProfile==='phone'));
  until=0;
  window.jeepQuality={passes:['Beauty',...Object.keys(views)],get pass(){return selected},setPass,get ultra(){return live},canGI, setUltra,light};
  addEventListener('keydown',e=>{
    if(e.ctrlKey||e.altKey||e.metaKey||e.repeat)return;
    if(e.code==='KeyG'){
      const l=window.jeepLane;l.gain.value=l.gain.value>0?0:l.initial;
      until=performance.now()+1500;e.preventDefault();
    }
    if(e.code==='KeyU'){setUltra(!live);e.preventDefault();}
    if(e.code==='F8'){fps=!fps;e.preventDefault();}
  });
  setInterval(report,300);

  return {
    pipeline,
    scenePass,
    bloom: glow,
    /**
     * An eye wide open in the dark of a tunnel: the daylight beyond the mouth is then a real, overwhelming
     * light source, so it spills over the arch and lifts the blacks around it. `open` 0..1 follows that eye;
     * `dazzle` 0..1 is a shot's own glare, as sunlit steam and bright metal burst into view and bloom.
     * Both 0 restores the everyday bloom. Uniforms only.
     */
    setGlare(open, dazzle = 0) {
      glow.strength.value = REST.strength + open * 0.16 + dazzle * 0.4;
      glow.radius.value = REST.radius + open * 0.32 + dazzle * 0.38;
      glow.threshold.value = REST.threshold - open * 0.86 - dazzle * (1 - open) * 0.68;
      glow.smoothWidth.value = 0.01 + open * 0.3 + dazzle * 0.25;
      // (and while a shot dazzles, no lone hot pixel may blossom into a lamp)
      cap.value = open > 0.02 ? 1.05 + (1 - open) * 7 : dazzle > 0.02 ? 6 : NO_CAP;
    },
    render: () => pipeline.render(),
  };
}

const REST = { strength: .145, radius: .61, threshold: 1.48 };
const NO_CAP = 60000;
