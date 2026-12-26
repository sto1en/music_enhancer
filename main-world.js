(() => {
  "use strict";
  if(window.__YM_RATE_CONTROL_V501__||window.__YM_RATE_V5__||window.__ymEnhancerV47||window.__ymEnhancerV48)return;
  const {normalize}=YMSettings;
  let config=normalize(),ready=false,adaptiveRate=null,adaptiveUntil=0;
  const proto=HTMLMediaElement.prototype, rate=Object.getOwnPropertyDescriptor(proto,"playbackRate"),
    def=Object.getOwnPropertyDescriptor(proto,"defaultPlaybackRate"), nativePlay=proto.play;
  const seen=new Set(), remembered=new WeakMap(), samples=new WeakMap();
  const pitchKey=["preservesPitch","webkitPreservesPitch","mozPreservesPitch"].find(k=>k in proto);
  const pitchDesc=pitchKey?Object.getOwnPropertyDescriptor(proto,pitchKey):null;
  const desired=()=>{
    const target=globalThis.YMSettings.playback(config);
    if(config.effect==="hardstyle"&&config.hardstyleAuto&&adaptiveRate!==null&&Date.now()<adaptiveUntil)return {...target,rate:adaptiveRate};
    return target;
  };
  const now=()=>typeof performance!=="undefined"?performance.now():Date.now();
  function track(el){
    if(!(el instanceof HTMLMediaElement)||seen.has(el))return;
    seen.add(el);
    // Detached HTMLAudioElements do not dispatch media events to document.
    for(const name of ["playing","loadedmetadata","canplay","ratechange","play","emptied","seeking","seeked","timeupdate"])
      try{el.addEventListener(name,()=>apply(el))}catch{}
    if(seen.size>48)for(const e of seen)if(e!==el&&e.paused&&e.ended)seen.delete(e);
  }
  function pitch(el,value){
    const key=pitchKey||["preservesPitch","webkitPreservesPitch","mozPreservesPitch"].find(k=>k in el);
    if(!key)return;
    try{if(el[key]===value)return;if(pitchDesc?.set)pitchDesc.set.call(el,value);else el[key]=value}catch{}
  }
  function readPitch(el){try{return pitchKey?el[pitchKey]:el.preservesPitch??el.webkitPreservesPitch??el.mozPreservesPitch??null}catch{return null}}
  function nativeValue(descriptor,el){
    try{const value=descriptor?.get?.call(el);return typeof value==="number"&&Number.isFinite(value)?value:null}catch{return null}
  }
  function remember(el){
    if(!remembered.has(el))remembered.set(el,{rate:nativeValue(rate,el),defaultRate:nativeValue(def,el),pitch:readPitch(el)});
  }
  function apply(el){
    if(!ready||!rate?.set||!rate?.get)return;
    const target=desired();
    if(target.managed){
      remember(el);
      // Same independent native playbackRate and pitch path as working v4.10.1.
      // Set pitch separately: an unsupported defaultPlaybackRate must not abort it.
      pitch(el,target.pitch);
      try{if(rate.get.call(el)!==target.rate)rate.set.call(el,target.rate)}catch{}
    }else if(remembered.has(el)){
      const prev=remembered.get(el);remembered.delete(el);
      // Release exactly the native values saved before taking control. A site may
      // already use a non-1x rate, and writing defaultPlaybackRate may also
      // modify playbackRate, so restore the current rate last.
      try{if(def?.set&&prev.defaultRate!==null&&nativeValue(def,el)!==prev.defaultRate)def.set.call(el,prev.defaultRate)}catch{}
      try{if(prev.rate!==null&&nativeValue(rate,el)!==prev.rate)rate.set.call(el,prev.rate)}catch{}
      if(typeof prev.pitch==="boolean")pitch(el,prev.pitch);
    }
  }
  function patch(name,descriptor){try{Object.defineProperty(proto,name,descriptor)}catch{}}
  if(rate?.get&&rate?.set)patch("playbackRate",{...rate,set(v){
    track(this);const t=desired();
    if(ready&&t.managed){apply(this);return}
    rate.set.call(this,v);
  }});
  if(def?.get&&def?.set)patch("defaultPlaybackRate",{...def,set(v){
    track(this);const t=desired();
    if(ready&&t.managed)remember(this);
    try{return def.set.call(this,ready&&t.managed?t.rate:v)}finally{if(ready&&t.managed)apply(this)}
  }});
  if(pitchKey&&pitchDesc?.set)patch(pitchKey,{...pitchDesc,set(v){
    track(this);const t=desired();
    if(ready&&t.managed)remember(this);
    return pitchDesc.set.call(this,ready&&t.managed?t.pitch:v)
  }});
  proto.play=function(...args){
    try{track(this);apply(this)}catch{}
    const result=nativePlay.apply(this,args);
    try{result?.then(()=>apply(this),()=>{})}catch{}
    return result;
  };
  if(typeof proto.load==="function"){
    const nativeLoad=proto.load;proto.load=function(...args){try{track(this)}catch{}const result=nativeLoad.apply(this,args);try{apply(this)}catch{}return result};
  }
  for(const name of ["src","srcObject"]){
    const desc=Object.getOwnPropertyDescriptor(proto,name);
    if(desc?.set)patch(name,{...desc,set(v){track(this);desc.set.call(this,v);apply(this)}});
  }
  if(typeof window.Audio==="function"){
    const nativeAudio=window.Audio;
    try{window.Audio=new Proxy(nativeAudio,{
      construct(target,args,newTarget){const el=Reflect.construct(target,args,newTarget);track(el);apply(el);return el},
      apply(target,thisArg,args){const el=Reflect.apply(target,thisArg,args);track(el);apply(el);return el}
    })}catch{}
  }
  for(const name of ["play","playing","loadedmetadata","canplay","ratechange"])document.addEventListener(name,e=>{if(e.target instanceof HTMLMediaElement){track(e.target);apply(e.target)}},true);
  function scan(root=document){
    try{for(const el of root.querySelectorAll("audio,video")){track(el);apply(el)}
      for(const el of root.querySelectorAll("*"))if(el.shadowRoot)scan(el.shadowRoot)
    }catch{}
  }
  function report(){
    const t=desired(),stamp=now(),active=[];
    for(const el of seen){
      if(el.paused||el.ended){samples.delete(el);continue}
      const ct=Number(el.currentTime),prev=samples.get(el);
      let observed=null;
      if(prev&&Number.isFinite(ct)&&!el.seeking&&stamp-prev.stamp>=250&&stamp-prev.stamp<4000){
        const d=ct-prev.ct,wall=(stamp-prev.stamp)/1000;
        if(d>0&&d/wall<4)observed=d/wall;
      }
      if(!prev||stamp-prev.stamp>=250)samples.set(el,{ct,stamp});
      let actual=null;try{actual=rate.get.call(el)}catch{}
      active.push({actual,pitch:readPitch(el),observed,tag:String(el.tagName||"audio").toLowerCase()});
    }
    active.sort((a,b)=>Number(b.observed!=null)-Number(a.observed!=null));
    const a=active[0];
    const status={version:"5.0.1",effect:config.effect,adaptive:config.effect==="hardstyle"&&config.hardstyleAuto&&adaptiveRate!==null&&Date.now()<adaptiveUntil,requested:t.rate,actual:a?.actual??null,pitch:a?.pitch??null,observed:a?.observed??null,playing:active.length>0,mediaCount:seen.size,activeCount:active.length};
    try{window.postMessage({type:"YM_V5_RATE_STATUS",status},"*")}catch{}
    return status;
  }
  function configure(value){
    const next=normalize(value);
    if(next.effect!==config.effect||next.manualRate!==config.manualRate||next.manualPitch!==config.manualPitch)
      for(const el of seen)samples.delete(el);
    if(ready&&JSON.stringify(next)===JSON.stringify(config))return report();
    if(next.effect!=="hardstyle"||!next.hardstyleAuto){adaptiveRate=null;adaptiveUntil=0;}
    config=next;ready=true;scan();for(const el of seen)apply(el);return report();
  }
  function setHardstyleRate(value){
    if(value===null){adaptiveRate=null;adaptiveUntil=0;for(const el of seen)apply(el);return report();}
    if(config.effect!=="hardstyle"||!config.hardstyleAuto||!Number.isFinite(value)||value<.85||value>1.55)return report();
    adaptiveRate=value;adaptiveUntil=Date.now()+10000;
    for(const el of seen)apply(el);
    return report();
  }
  window.__YM_RATE_V5__=true;
  window.__YM_RATE_CONTROL_V501__=Object.freeze({configure,setHardstyleRate});
  window.addEventListener("message",e=>{
    if(e.source!==window||e.data?.type!=="YM_V5_RATE_SETTINGS")return;
    configure(e.data.config);
  });
  setInterval(()=>{if(ready){for(const el of seen)if(!el.paused)apply(el)}},100);
  setInterval(()=>{if(ready){scan();report()}},800);
})();

