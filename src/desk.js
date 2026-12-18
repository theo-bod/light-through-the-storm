import softRain from './ui/previews/soft-rain.jpg?inline';
import lastSun from './ui/previews/last-sun.jpg?inline';
import blueNight from './ui/previews/blue-night.jpg?inline';
import dayStorm from './ui/previews/day-storm.jpg?inline';
import nightSquall from './ui/previews/night-squall.jpg?inline';
import {knobs} from './look.js';
export function openDesk({state,tod,drive,ratios,frameInfo:f,refresh,sun}){
 const host=document.createElement('aside')
 host.id='gl-dev'
 host.hidden=true
 host.setAttribute('aria-label','Golden Line developer mode')
 document.body.append(host)
 const ui=host.attachShadow({mode:'open'})
 ui.innerHTML=`<style>
 :host{position:fixed;inset:18px 18px auto auto;z-index:2147483600;color-scheme:dark;pointer-events:auto;font:13px/1.35 "Segoe UI",system-ui,sans-serif;letter-spacing:normal;color:#e8e8e2;text-align:left;user-select:none;cursor:auto;text-transform:none}
 :host([hidden]),[hidden]{display:none!important}
 :host([left]){left:18px;right:auto}
 *{box-sizing:border-box}
 section{display:flex;flex-direction:column;width:min(356px,calc(100vw - 36px));max-height:calc(100dvh - 36px);background:#12181cf5;box-shadow:0 12px 52px #03060756;border:1px solid #ffffff24;border-radius:12px;overflow:hidden}
 header,nav,footer,.line,.tools{display:flex;align-items:center;gap:6px}
 header{padding:15px 15px 11px;gap:6px}
 header div{flex:1}
 b{font:normal 21px Georgia,serif;letter-spacing:-.4px}
 small,h4{display:block;color:#e9be79;font:600 10px/1.5 "Segoe UI",sans-serif;letter-spacing:1.55px;text-transform:uppercase}
 button,select{cursor:pointer;background:#ffffff0b;border:1px solid #ffffff17;border-radius:6px;padding:7px 8px;color:inherit;font:500 12px "Segoe UI",sans-serif;white-space:nowrap}
 button:hover,select:hover{background:#ffffff1a;border-color:#ffffff30}
 button:active,button.active{background:#ebc383;color:#172125}
 button:disabled{opacity:.42;cursor:default}
 button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid #ecbb71;outline-offset:1px}
 .outputs{display:grid;grid-template-columns:1fr 1fr;gap:5px;margin:12px 0}
 .outputs button:first-child,#save4k{grid-column:1/-1;width:100%}
 nav{padding:0 7px;border-bottom:1px solid #ffffff1a;gap:0}
 nav button{border:0;border-bottom:2px solid transparent;background:none;border-radius:0;color:#aab8bf;padding:10px 3px;font-size:11px;flex:auto}
 nav button.active{background:none;color:#ffdca0;border-color:#e8b871}
 main{padding:0 16px 16px;overflow:auto;scrollbar-width:thin;overscroll-behavior:contain}
 h4{margin:17px 0 6px}
 label{display:grid;grid-template-columns:37% 1fr 56px;gap:7px;align-items:center;min-height:33px;cursor:pointer}
 output{color:#f3d9ae;font:12px Consolas,monospace;text-align:right;white-space:nowrap}
 input{margin:0;accent-color:#e8bd7c;cursor:pointer}
 input[type=range]{width:100%;min-width:0;height:20px}
 input[type=color]{grid-column:2/4;width:100%;height:28px;padding:1px 3px;background:#1a2226;border:1px solid #ffffff32;border-radius:4px}
 .swatch button{height:27px;border:1px solid #ffffff47}
 input[type=checkbox]{grid-column:3;justify-self:end;width:16px;height:16px}
 select{grid-column:2/4;width:100%;background:#242d32}
 .tools{margin-top:8px;flex-wrap:wrap}
 .tools button,footer button{flex:1;padding:6px 5px}
 footer{border-top:1px solid #ffffff1a;padding:12px 14px;display:grid;gap:7px}
 .line{justify-content:space-between}
 #status,p{font-size:11px;color:#a8b7be;margin:5px 0 0}
 #status{min-height:15px}
 @media(max-width:390px){label{font-size:11px}button{padding:5px}header{padding:10px}main{padding:0 10px 10px}}
 #shelf{position:absolute;top:0;right:calc(100% + 10px);width:128px;border:1px solid #ffffff24;background:#12181cf2;border-radius:11px;padding:8px;display:flex;flex-direction:column;max-height:calc(100dvh - 36px);box-shadow:0 12px 40px #03060740}
 :host([left]) #shelf{right:auto;left:calc(100% + 10px)}
 #newLook{background:#ebc383;color:#172125;font-weight:600}
 #cards{overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}
 #cards p{font-size:10px;letter-spacing:.08em;margin-top:12px}
 #cards>div{position:relative;margin:8px 0 0}
 .shot{padding:0;width:100%;display:block;overflow:hidden;text-align:left;background:#0c1114}
 .shot.picked{border-color:#ebc383;color:#ebc383}
 .shot img{width:100%;aspect-ratio:16/9;object-fit:contain;display:block;background:#080b0f}
 .shot span{display:block;font:11px/1.5 "Segoe UI";padding:3px 6px;overflow:hidden;text-overflow:ellipsis}
 .remove{position:absolute;top:2px;right:2px;background:#111b;padding:1px 5px;color:#fff;opacity:0}
 #cards>div:hover .remove,.remove:focus-visible{opacity:1;background:#12181cef}
 @media(max-width:550px){#shelf,:host([left]) #shelf{left:0;right:auto;top:calc(100% + 6px);width:100%;flex-direction:row;gap:8px;padding:5px;height:86px}#cards{display:flex;gap:5px}#cards>div{min-width:85px;margin:0}section{max-height:calc(100dvh - 132px)}}
 </style><aside id="shelf" aria-label="Saved presets"><button id="newLook">+ Save preset</button><div id="cards"></div></aside><section>
 <header><div><small>Golden Line &nbsp; / &nbsp; F2</small><b>Developer mode</b></div>
 <button id="freeze">Freeze</button><button id="dock" title="Move to the other side" aria-label="Move panel">⇆</button><button id="close" title="Hide panel (F2)" aria-label="Close">✕</button></header>
 <nav></nav><main></main>
 <footer><div class="line"><button id="saveA">Save A</button><button id="loadA">Load A</button><button id="saveB">Save B</button><button id="loadB">Load B</button></div>
 <div class="line"><button id="reset">Reset all</button><button id="export">Export look</button><button id="import">Import look</button></div>
 <input id="file" hidden type="file" accept=".json,application/json"><div role="status" id="status">Double-click a slider to reset it.</div></footer></section>`
 const $=s=>ui.querySelector(s),main=$('main'),nav=$('nav'),status=$('#status')
 const el=(p,tag,t='')=>{let e=document.createElement(tag);e.textContent=t;p.append(e);return e}
 const bindings=new Map(),tabs=[],names=['Field track','Chase','Close chase',"Driver's seat",'Roadside','High']
 const cameras=()=>drive.state().camera
 const defaults=Object.fromEntries(names.map((name,i)=>[name,i===0?f.lens:18/(Math.tan([0,50,56,68,32,42][i]*Math.PI/360)*16/9)]))
 const lens=()=>f.lenses[cameras()]??defaults[cameras()]
 const say=t=>status.textContent=t
 let page
 function tab(name){
   const b=el(nav,'button',name),p=page=el(main,'div')
   tabs.push([b,p])
   b.onclick=()=>{for(const [btn,pane] of tabs){pane.hidden=btn!==b;btn.classList.toggle('active',btn===b)}main.scrollTop=0;sync()}
   p.hidden=true
 }
 function group(title){el(page,'h4',title)}
 function buttons(actions){
   const row=el(page,'div');row.className='tools'
   for(const [label,action] of Object.entries(actions))el(row,'button',label).onclick=()=>{action();sync()}
 }
 function bind(key,title,kind,get,set,options={}){
   const row=el(page,'label',title)
   const ctrl=el(row,kind==='select'?'select':'input')
   ctrl.id=key
   const {min=0,max=2,step=.01,unit='',values=[]}=options
   if(kind==='select')for(const v of values)el(ctrl,'option',v).value=v
   else ctrl.type=kind
   const range=kind==='range',check=kind==='checkbox'
   const readout=range?el(row,'output'):null
   if(range)Object.assign(ctrl,{min,max,step})
   const initial=get()
   function valid(v){return kind==='color'?typeof v==='string'&&/^#[a-f0-9]{6}$/i.test(v):check?typeof v==='boolean':range?Number.isFinite(v)&&v>=min-.00001&&v<=max+.00001:values.includes(v)}
   function show(){
     const v=get()
     if(check)ctrl.checked=v
     else if(range){
       if(Math.abs(+ctrl.value-v)>step*.501)ctrl.value=v
       readout.value=v.toFixed(step<.01?3:step<.1?2:step<1?1:0)+unit
     }else ctrl.value=v
   }
   ctrl.oninput=()=>{const v=check?ctrl.checked:range?+ctrl.value:ctrl.value;if(valid(v))set(v);sync()}
   if(range)ctrl.ondblclick=()=>{set(key==='lens'?defaults[cameras()]:initial);sync()}
   bindings.set(key,{get,set,valid,show})
   show()
 }
 const slider=(k,t,min=0,max=2,step=.01,unit='',u=knobs[k])=>bind(k,t,'range',()=>u.value,v=>u.value=v,{min,max,step,unit})
 const tick=(k,t,g,s)=>bind(k,t,'checkbox',g,s)
 const key=code=>window.dispatchEvent(new KeyboardEvent('keydown',{code}))
 function palette(id,title,prefix,swatches){
    const base=Object.values(swatches)[0]
    let value=base
    const linear=(hex,i)=>{const s=parseInt(hex.slice(1+i*2,3+i*2),16)/255;return s<=.04045?s/12.92:((s+.055)/1.055)**2.4}
    const set=hex=>{
      value=hex
      ;['R','G','B'].forEach((letter,i)=>knobs[prefix+letter].value=linear(hex,i)/linear(base,i))
    }
    bind(id,title,'color',()=>value,set)
    const row=el(page,'div');row.className='tools swatch'
    for(const [name,hex] of Object.entries(swatches)){
      const b=el(row,'button');b.title=name;b.setAttribute('aria-label',name);b.style.background=hex
      b.onclick=()=>{set(hex);say(name+'  ·  '+hex.toUpperCase());sync()}
    }
 }
 tab('Camera')
 group('Framing')
 bind('camera','View','select',cameras,v=>drive.camera(v),{values:names})
 bind('format','Aspect ratio','select',()=>f.format,v=>{if(f.format!==v){f.format=v;refresh()}},{values:['Window',...Object.keys(ratios)]})
 // Resolution: the pixels the 3D view renders. Kept in this browser, outside looks and presets.
 const resWidths=(window.jeepProfile==='phone')?{'540p':960,'720p':1280,'900p':1600,'1080p':1920,'Auto':0}:{'Auto':0,'1080p':1920,'1440p (2K)':2560,'4K':3840}
 let savedRes='Auto'
 try{savedRes=localStorage.getItem('golden-line.resolution')||((window.jeepProfile==='phone')?(window.jeepPhoneResolution||'720p'):'Auto')}catch{}
 if(!(savedRes in resWidths))savedRes=(window.jeepProfile==='phone')?(window.jeepPhoneResolution||'720p'):'Auto'
 f.resolution=savedRes;f.resolutionWidth=resWidths[savedRes]
 if(f.resolutionWidth)refresh()
 bind('resolution','Resolution','select',()=>f.resolution,v=>{if(f.resolution!==v){f.resolution=v;f.resolutionWidth=resWidths[v];try{localStorage.setItem('golden-line.resolution',v)}catch{};refresh()}},{values:Object.keys(resWidths)})
 el(page,'p','Auto picks for this screen. 4K renders 3840 × 2160 in 16:9 and is the slowest. Kept in this browser, not saved in looks or presets.')
 const resNote=el(page,'p','')
 resNote.id='resolutionNote'
 let resFrames=0,resFps=0,resSince=performance.now()
 const resCount=t=>{resFrames++;if(t-resSince>=1000){resFps=resFrames*1000/(t-resSince);resFrames=0;resSince=t}requestAnimationFrame(resCount)}
 requestAnimationFrame(resCount)
 const resShow=()=>{resNote.textContent='Rendering '+f.width+' × '+f.height+' px · about '+Math.round(resFps)+' fps'}
 resShow()
 setInterval(()=>{if(!host.hidden)resShow()},250)
 bind('lens','Focal length','range',lens,v=>f.lenses[cameras()]=v,{min:10,max:160,step:1,unit:' mm'})
 buttons(Object.fromEntries([18,24,28,35,50,85,135].map(mm=>[mm+'',()=>f.lenses[cameras()]=mm])))
 group('Orbit')
 el(page,'p','Drag or Alt + left drag to turn the Jeep with your hand. Scroll to move closer or farther. In Field, Driver and Roadside the wheel zooms the lens.')
 slider('tumbleSpeed','Sensitivity',.2,2,.05,'×')
 tick('flipX','Reverse horizontal',()=>!!knobs.flipX.value,v=>knobs.flipX.value=+v)
 tick('flipY','Reverse vertical',()=>!!knobs.flipY.value,v=>knobs.flipY.value=+v)
 buttons({'Reset orbit':()=>drive.restoreFraming(null)})
 group('Camera position')
 slider('pan','Pan',-90,90,.5,'°')
 slider('tilt','Tilt',-30,30,.1,'°')
 slider('roll','Roll',-25,25,.1,'°')
 slider('height','Field height',.65,4,.01,' m')
 slider('shake','Field shake',0,3)
 buttons({'Level camera':()=>{for(const k of ['pan','tilt','roll'])knobs[k].value=0},'Native lens':()=>delete f.lenses[cameras()]})
 tab('Storm')
 group('Rain')
 tick('rain','Rain & splashes',()=>jeepWeather.visible,v=>{if(jeepWeather.visible!==v)key('KeyN')})
 slider('shower','Rain intensity',0,1.8)
 slider('streak','Streak light')
 slider('duration','Streak length',.1,3)
 slider('beads','Lens droplets')
 slider('spray','Lens spray',0,1.5)
 slider('mud','Lens dirt',0,1.5)
 buttons({'Wipe lens':()=>jeepWeather.wipe(),'Lightning  ·  K':()=>{key('KeyK');if(!state.timeScale)say('Resume to play the strike.')}})
 group('Sky & atmosphere')
 bind('overcast','Storm cover','range',()=>knobs.overcast.value,v=>{knobs.overcast.value=v;state.envDirty=true},{max:1})
 bind('volume','Cloud volume','range',()=>jeepClouds.volume,v=>jeepClouds.volume=v)
 slider('cloudSpeed','Cloud drift',0,4)
 slider('flashPower','Flash power',0,2)
 bind('flashes','Repeat lightning','range',()=>jeepStorm.interval,v=>jeepStorm.interval=v,{max:60,step:4,unit:' s'})
 el(page,'p','Zero turns off repeat strikes. Intervals vary slightly with each flash.')
 slider('rail','Railway mist',0,3)
 slider('fog','Valley mist',0,3)
 slider('hills','Horizon haze',0,1.5)
 tab('Light')
 group('Sun & colour')
 bind('day','Day to night','range',()=>tod.t,v=>{sun(v);tod.speed=0},{min:0,max:1,step:.001})
 bind('dayRate','Clock speed','range',()=>tod.speed,v=>tod.speed=v,{max:8,step:.1})
 buttons({'Afternoon':()=>{sun(.1);tod.speed=0},'Sunset':()=>{sun(.36);tod.speed=0},'Blue hour':()=>{sun(.76);tod.speed=0}})
 slider('exposure','Exposure',.1,3)
 slider('warmth','Warmth',-1,1)
 slider('saturation','Saturation',0,1.8)
 slider('bloom','Bloom',0,3)
 slider('sharp','Sharpen',0,1.2)
 slider('edgeAA','Edge smoothing',0,1)
 slider('vignette','Vignette',0,1.6)
 group('Indirect lighting')
 slider('denoise','GI denoise',0,1)
 slider('baked','Baked light',0,2,.01,'',jeepLane.gain)
 if(jeepQuality.canGI){
   tick('gi','Live GI & AO',()=>jeepQuality.ultra,v=>{if(v!==jeepQuality.ultra)jeepQuality.setUltra(v)})
   slider('bounce','Bounce light',0,2)
   slider('contact','Contact shade',0,1)
   slider('radius','GI radius',.1,6,.1,' m',jeepQuality.light.radius)
 }
 tab('Field')
 group('Wheat')
 palette('wheatColour','Wheat colour','crop',{'Harvest':'#b28a40','Green':'#849443','Straw':'#d6b66e','Amber':'#be6e23','Copper':'#974721','Pale':'#c8be8b'})
 slider('density','Wheat cover',0,1,.01)
 slider('cropH','Height',.4,1.85,.01,'×')
 slider('clumps','Clumping',0,1.4)
 slider('patchWidth','Clump size',.35,3,.05,'×')
 el(page,'p','Raise Clumping to see patches. Clump size changes their width.')
 group('Roadside')
 slider('flowers','Wildflowers',0,2,.02,'×')
 slider('straws','Wheat heads',0,2,.02,'×')
 slider('rushes','Tall grass',0,2,.02,'×')
 slider('marginTufts','Tuft height',0,2.1)
 el(page,'p','The first three sliders change how many plants grow along the track.')
 group('Translucency')
 slider('plants','All plants',0,2,.01,'',jeepLane.transmission)
 slider('pines','Detailed pines',0,3)
 slider('woods','Woodland',0,3)
 slider('grass','Grass & wheat',0,3)
 el(page,'p','1.00 is the original strength. All plants scales the three settings below it.')
 group('Wind')
 slider('gale','Strength',0,2)
 slider('windRate','Gust speed',0,2)
 slider('chaff','Flying seeds',0,1)
 group('Ground')
 slider('shade','Crop shadows',0,1.5,.01,'',jeepGrass.shadow)
 slider('micro','Microshadows',0,1.5)
 slider('jets','Wheel spray',0,2)
 slider('throwScale','Spray reach',.1,1)
 tab('Drive')
 group('Motion')
 buttons({'Jeep to start · R':()=>key('KeyR'),'Restart all · Shift+R':()=>window.location.reload()})
 el(page,'p','R keeps your look and camera. Shift+R reloads the opening settings. Save your look first.')
 group('Railway')
 tick('loopRail','Repeat train',()=>state.loopRail,v=>state.loopRail=v)
 bind('railRange','Pass distance','range',()=>state.railRange,v=>state.railRange=v,{min:140,max:620,step:10,unit:' m'})
 buttons({'Bring train back':()=>{state.callRail=true;say('Approach from 48 m behind the Jeep.')}})
 const railNote=el(page,'p','')
 bind('train','Train speed','range',()=>state.speed,v=>window.__ride.setSpeed(v),{max:36,step:.5,unit:' m/s'})
 group('Playback')
 bind('speed','World speed','range',()=>state.timeScale,v=>state.timeScale=v,{max:2,step:.05})
 group('Sound mix')
 for(const [k,t] of [['motorGain','Jeep engine'],['surfaceGain','Tyres & wheat'],['splashGain','Splashes'],['rainGain','Rain'],['trainGain','Train']])slider(k,t,0,1.5)
 tick('mute','Mute  ·  M',()=>!!window.__ride.modules.audio?.debug?.()?.muted,v=>{if(!!window.__ride.modules.audio?.debug?.()?.muted!==v)key('KeyM')})
 el(page,'p','W / S drive · A / D steer · Space brake · R Jeep to start · Shift+R restart all · V camera · F frame · N rain · K lightning · F8 frame rate')
 tab('Jeep')
 group('Inspect')
 buttons({'Chase':()=>drive.camera('Chase'),'Close chase':()=>drive.camera('Close chase'),'High':()=>drive.camera('High')})
 group('Body finish')
 palette('paint','Paint colour','body',{'Olive drab':'#595e38','Sand':'#bc9d67','Slate':'#49667b','Red oxide':'#a03827','Ivory':'#c5bfaa','Forest':'#254a35','Charcoal':'#282b2c'})
 slider('coat','Roughness',.15,.94)
 slider('worn','Paint wear',0,1.4)
 group('Road dirt')
 slider('pickup','Mud pickup',0,3,.05,'×')
 slider('grime','Dirt',0,3)
 slider('wetClay','Mud wetness',0,1)
 el(page,'p','The wheels pick up dirt as you drive. Wet ruts and puddles darken the clay. Set pickup to 0 to hold this finish.')
 buttons({'Wash off':()=>{knobs.grime.value=0;knobs.wetClay.value=0},'Clean':()=>{knobs.grime.value=0;knobs.wetClay.value=0;knobs.worn.value=0},'After rain':()=>{knobs.grime.value=2.15;knobs.wetClay.value=.83;knobs.worn.value=.33},'Weathered':()=>{knobs.grime.value=2.47;knobs.wetClay.value=.22;knobs.worn.value=1.16}})
 tab('Passes')
 group('Live render')
 const views=jeepQuality.passes
 bind('pass','Output','select',()=>jeepQuality.pass,v=>jeepQuality.setPass(v),{values:views})
 const grid=el(page,'div');grid.className='outputs'
 const info=el(page,'p')
 const descriptions={
   'Beauty':'Finished picture with lighting, atmosphere, lens and colour.',
   'Scene colour':'Lit scene before screen GI, mist, bloom and lens effects.',
   'Depth':'Near surfaces appear light. Distance fades toward black.',
   'View normals':'Camera-space directions estimated from depth. Surface fit ignores gaps between nearby objects.',
   'Mist':'Bright areas show denser mist along the view.',
   'Sky':'Sky and storm clouds without the landscape.',
   'Bloom':'Glow before compositing, brightened 5×.',
   'Ambient occlusion':'Dark areas show screen-space occlusion with enhanced contrast.',
   'Indirect light':'Bounce at 4× brightness, filtered as in Beauty before material tint. Adjust GI denoise under Light.'
 }
 for(const v of views){
   const b=el(grid,'button',v)
   b.onclick=()=>{jeepQuality.setPass(v);sync()}
 }
 group('Pass comparison')
 tick('normalFit','Fit normals to surface',()=>!!knobs.normalFit.value,v=>knobs.normalFit.value=+v)
 tick('rawBounce','Show raw indirect light',()=>!!knobs.rawBounce.value,v=>knobs.rawBounce.value=+v)
 el(page,'p','These two switches affect the previews and their PNGs only. GI denoise under Light also affects Beauty.')
 group('Still frame')
 const png=el(page,'button','Save 4K PNG')
 png.id='save4k'
 el(page,'p','Captures the selected output without the controls. The long edge is 3840 px. Choose 16:9 for 3840 × 2160.')
 png.onclick=async()=>{
   png.disabled=true
   say('Rendering '+jeepQuality.pass+'…')
   try{
     const name=jeepQuality.pass.replaceAll(' ','-')
     const {image}=await f.capture(true)
     const data=await new Promise(resolve=>image.toBlob(resolve,'image/png'))
     if(!data)throw Error()
     const a=document.createElement('a')
     a.href=URL.createObjectURL(data);a.download='Golden-Line-'+name+'-'+image.width+'x'+image.height+'.png'
     a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
     say('PNG ready · '+image.width+' × '+image.height)
   }catch{say('Could not render this frame. Try again.')}
   finally{png.disabled=false}
 }
 function sync(){
    info.textContent=descriptions[jeepQuality.pass]
    for(const b of grid.children)b.classList.toggle('active',b.textContent===jeepQuality.pass)
    if(host.hidden)return
    railNote.textContent=!state.speed?'Train stopped':!state.loopRail?'One pass · use Bring train back to replay':('Every ~'+Math.round((2*state.railRange+window.__ride.consist.length)/state.speed)+' s when parked. Shorten the distance for more passes.')
    for(const {show} of bindings.values())show()
    $('#freeze').textContent=state.timeScale?'Freeze':'Resume'
    $('#freeze').classList.toggle('active',!state.timeScale)
 }
 const snap=()=>({version:1,orbit:drive.framing(),values:Object.fromEntries([...bindings].filter(([k])=>k!=='lens'&&k!=='resolution').map(([k,b])=>[k,b.get()])),lenses:{...f.lenses}})
 const original=snap()
 delete original.values.speed
 function validOrbit(o){
    return o==null||([o.yaw,o.pitch,o.radius].every(Number.isFinite)&&typeof o.manual==='boolean'&&Math.abs(o.pitch)<=1.53&&
      (o.radius===0||o.radius>=2.55&&o.radius<=42)&&
      (o.spot===null||Array.isArray(o.spot)&&o.spot.length===3&&o.spot.every(v=>Number.isFinite(v)&&Math.abs(v)<500)))
 }
 function apply(o){
   if(o?.version!==1||!o.values||!o.lenses||!bindings.get('camera').valid(o.values.camera))throw Error()
   for(const [k,b] of bindings)if(k!=='lens'&&k in o.values&&!b.valid(o.values[k]))throw Error()
   if(!validOrbit(o.orbit))throw Error()
   const lenses={}
   for(const [k,v] of Object.entries(o.lenses)){
     if(!names.includes(k)||!bindings.get('lens').valid(v))throw Error()
     lenses[k]=v
   }
   f.lenses=lenses
   for(const [k,b] of bindings)if(k!=='lens'&&k in o.values&&!(window.jeepFast&&k==='gi'))b.set(o.values[k])
   drive.restoreFraming(o.orbit)
   if(state.timeScale)prior=state.timeScale
   sync()
 }
 // These weather cards edit only the landscape, storm and light. Keep your own framing and vehicle.
 const environments=[
   ['Soft rain',.16,'#719149',.69,.55,.72,.95,.30,.32,.28,.46,.54,.56,0,0,1.08,-.09,1,.82,.22],
   ['Last sun',.462,'#ab9e4c',1.22,.42,.94,1.85,.04,.48,.38,.32,.32,.38,0,0,1.12,.36,1.09,.92,.44],
   ['Blue night',.84,'#618854',.91,.73,.85,1.25,.42,.51,.44,.72,.84,.72,0,0,1.13,-.09,.92,1.17,.32],
   ['Day storm',.075,'#67873b',1.12,.85,.96,1.45,1.05,1.35,1.04,1,1,1.78,1.28,16,.91,-.16,.94,1.35,.8],
   ['Night squall',.985,'#547645',.87,1.14,.77,.85,1.67,1.87,1.49,1,1,3.14,1.66,8,1.04,-.15,.88,1.64,.94]
 ].map(([label,day,wheatColour,cropH,clumps,density,patchWidth,shower,gale,windRate,overcast,volume,cloudSpeed,flashPower,flashes,exposure,warmth,saturation,fog,chaff])=>({
   label,values:{day,dayRate:0,wheatColour,cropH,clumps,density,patchWidth,shower,gale,windRate,overcast,volume,cloudSpeed,flashPower,flashes,exposure,warmth,saturation,fog,chaff,
    rain:true,streak:day>.7?.64:.87,beads:Math.min(1.42,.26+shower),duration:.72+shower*.48,
    straws:Math.round(density*cropH*45)*.02,rushes:Math.round((clumps+.52)*50)*.02,marginTufts:cropH,rail:fog}
 }))
 const samples=[softRain,lastSun,blueNight,dayStorm,nightSquall].map(u=>u.slice(u.indexOf(',')+1))
 const storeKey='golden-line.presets.1',cards=$('#cards'),add=$('#newLook')
 let records=[],selected=null,removeKey=null
 try{
   const saved=JSON.parse(localStorage.getItem(storeKey)||'[]')
   if(Array.isArray(saved))records=saved.filter(r=>r&&Number.isInteger(r.id)&&typeof r.img==='string'&&r.img.startsWith('data:image/jpeg;base64,'))
 }catch{}
 function persist(msg){
   try{localStorage.setItem(storeKey,JSON.stringify(records));say(msg)}
   catch{say('Session only. Export the look to keep it.')}
 }
 function paintCards(){
   cards.replaceChildren()
   el(cards,'p','ENVIRONMENTS')
   environments.forEach(({label,values},i)=>{
     const card=el(cards,'div'),b=el(card,'button')
     b.className='shot weather'; b.dataset.weather=i
     b.title=label+' · keep your camera and Jeep'
     b.classList.toggle('picked',selected===label)
     if(samples[i].length>100){
       const im=el(b,'img'); im.alt='';im.src='data:image/jpeg;base64,'+samples[i]
     }
     el(b,'span',label)
     b.onclick=()=>{
       for(const [k,v] of Object.entries(values))if(!bindings.get(k)?.valid(v))throw Error('Weather value '+k)
       for(const [k,v] of Object.entries(values))bindings.get(k).set(v)
       jeepWeather.wipe();selected=label;removeKey=null;paintCards();sync()
       say(label+' · '+(state.timeScale?'camera kept':'paused'))
     }
   })
   el(cards,'p','MY PRESETS')
   for(const r of records){
     const card=el(cards,'div'),b=el(card,'button')
     b.className='shot saved'
     b.classList.toggle('picked',r.id===selected)
     const im=el(b,'img');im.alt='';im.src=r.img
     const caption=String(r.id).padStart(2,'0')+'  '+r.look.values.camera
     el(b,'span',caption)
     b.title='Restore '+caption+' · '+r.look.values.format+' · '+(r.look.values.pass||'Beauty')
     b.onclick=()=>{
       try{apply(r.look);selected=r.id;removeKey=null;paintCards();say('Preset '+r.id+' restored.')}
       catch{say('This preset is incompatible.')}
     }
     const x=el(card,'button',removeKey===r.id?'Delete?':'×')
     x.className='remove';x.title='Delete preset '+r.id
     x.setAttribute('aria-label',x.title)
     x.onclick=()=>{
       if(removeKey===r.id){
         records=records.filter(a=>a!==r);removeKey=null
         if(selected===r.id)selected=null
         persist('Preset removed.')
       }else{removeKey=r.id;say('Click Delete? again to confirm.')}
       paintCards()
     }
   }
   if(!records.length)el(cards,'p','Save a view to recall its camera and settings.')
 }
 add.onclick=async()=>{
   add.disabled=true
   try{
     const {image,look}=await f.capture(false,snap)
     const id=1+Math.max(0,...records.map(r=>r.id))
     records.unshift({id,img:image.toDataURL('image/jpeg',.84),look})
     selected=id;removeKey=null;persist('Preset '+id+' saved in this browser.')
     paintCards();cards.querySelector('.saved').scrollIntoView({block:'nearest'})
   }catch{say('Could not capture the scene. Try again.')}
   finally{add.disabled=false}
 }
 paintCards()
 for(const slot of ['A','B']){
   const storage='golden-line.lens.1.'+slot,load=$('#load'+slot)
   let saved
   try{saved=JSON.parse(localStorage.getItem(storage))}catch{}
   load.disabled=!saved
   $('#save'+slot).onclick=()=>{
     saved=snap();load.disabled=false
     try{localStorage.setItem(storage,JSON.stringify(saved));say('Look '+slot+' saved in this browser.')}catch{say('Saved for this session. Export to keep it.')}
   }
   load.onclick=()=>{try{apply(saved);say('Loaded look '+slot+'.')}catch{say('This look is incompatible. Save a new one.')}}
 }
 $('#reset').onclick=()=>{apply(original);selected=null;paintCards();jeepWeather.wipe();say('Opening settings restored. Your position is unchanged.')}
 $('#export').onclick=()=>{
   const a=document.createElement('a')
   a.href=URL.createObjectURL(new Blob([JSON.stringify(snap(),null,2)],{type:'application/json'}))
   a.download='Golden-Line-look.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000)
 }
 $('#import').onclick=()=>$('#file').click()
 $('#file').onchange=async e=>{
   const file=e.target.files[0];if(!file)return
   try{if(file.size>65536)throw Error();apply(JSON.parse(await file.text()));say('Imported look.')}catch{say('Choose a Golden Line look JSON file.')}
   e.target.value=''
 }
 let prior=1
 $('#freeze').onclick=()=>{if(state.timeScale){prior=state.timeScale;state.timeScale=0}else state.timeScale=prior;sync()}
 $('#dock').onclick=()=>host.toggleAttribute('left')
 function toggle(){
   if(host.hidden&&document.pointerLockElement)document.exitPointerLock()
   ui.activeElement?.blur();host.hidden=!host.hidden;sync()
 }
 $('#close').onclick=toggle
 window.addEventListener('keydown',e=>{
   if(e.altKey||e.ctrlKey||e.metaKey)return
   if(e.code==='F2'||e.code==='Backquote'||(!host.hidden&&e.code==='Escape')){
     e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)toggle()
   }
 },true)
 ui.addEventListener('keydown',e=>{if(['Space','Enter','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code))e.stopPropagation()})
 ui.addEventListener('pointerup',e=>{if(e.target.type==='range')e.target.blur()})
 ui.addEventListener('click',e=>{if(e.target.tagName==='BUTTON'&&e.detail)e.target.blur()})
 ui.addEventListener('change',e=>{if(e.target.tagName==='SELECT')e.target.blur()})
 tabs[0][0].click()
 setInterval(sync,200)
}