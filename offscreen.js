(() => {
 "use strict";
 const {normalize}=YMSettings;
 let session=null, config=normalize(), last={state:"idle",tabId:null}, meterTimer=null, sequence=0;
 const err=e=>String(e?.message||e);
 const ARC_PREVIEWS={
   "9":"https://cdn.freesound.org/previews/351/351223_5355382-lq.mp3",
   "20":"https://cdn.freesound.org/previews/484/484970_5355382-lq.mp3"
 };
 const CACHE_NAME="me-arctis-previews-v1";
 async function fetchPreview(url){
   let cache=null;try{cache=await caches.open(CACHE_NAME)}catch{}
   let cached=null;try{cached=cache?await cache.match(url):null}catch{}if(cached)return cached.arrayBuffer();
   const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
   try{
     const response=await fetch(url,{credentials:"omit",signal:controller.signal});
     if(!response.ok)throw Error("Freesound HTTP "+response.status);
     const bytes=await response.arrayBuffer();
     if(!bytes.byteLength||bytes.byteLength>1500000)throw Error("Invalid preview size");
     if(cache)try{await cache.put(url,new Response(bytes,{headers:{"Content-Type":"audio/mpeg"}}))}catch{}
     return bytes;
   }finally{clearTimeout(timer)}
 }
 function firstKick(decoded){
   const data=decoded.getChannelData(0),rate=decoded.sampleRate,limit=Math.min(data.length,Math.round(rate*.387));
   let peak=0;for(let i=0;i<limit;i++)peak=Math.max(peak,Math.abs(data[i]));
   if(!(peak>.005))throw Error("Silent preview");
   let onset=0;while(onset<limit&&Math.abs(data[onset])<peak*.025)onset++;
   const start=Math.max(0,onset-Math.round(rate*.001)),end=Math.min(data.length,start+Math.round(rate*.372));
   const shot=new Float32Array(end-start),fade=Math.max(1,Math.round(rate*.012));
   for(let i=0;i<shot.length;i++)shot[i]=data[start+i]*Math.min(1,(shot.length-1-i)/fade)*.9/peak;
   return shot;
 }
 function loadArcKicks(s){
   if(!s?.dsp||!s.ctx.audioWorklet||config.effect!=="hardstyle"||s.arcLoading||s.arcLoaded===2||Date.now()<(s.arcRetryAt||0))return;
   s.arcLoading=true;s.dsp.setKickSamples(s.arcSamples||{},"loading");
   Promise.all(Object.entries(ARC_PREVIEWS).map(async([id,url])=>{
     if(s.arcSamples?.[id])return [id,s.arcSamples[id]];
     try{return [id,firstKick(await bounded(s.ctx.decodeAudioData(await fetchPreview(url)),2500,"Preview decode timeout"))]}
     catch(e){console.warn("ArcTis kick "+id+": "+err(e));return [id,null]}
   })).then(entries=>{
     if(session!==s)return;
     s.arcLoading=false;
     const samples=Object.fromEntries(entries);s.arcSamples=samples;s.arcLoaded=entries.filter(([,sample])=>sample).length;s.arcRetryAt=Date.now()+15000;
     s.dsp.setKickSamples(samples,s.arcLoaded?"ready":"unavailable");monitor(s);
   }).catch(e=>{if(session===s){s.arcLoading=false;s.dsp.setKickSamples({},"unavailable")}});
 }
 function bounded(p,ms,label,onLate){
   let timedOut=false,id;
   const guarded=Promise.resolve(p).then(v=>{if(timedOut){onLate?.(v);throw Error(label)}return v});
   return Promise.race([guarded,new Promise((_,reject)=>{id=setTimeout(()=>{timedOut=true;reject(Error(label))},ms)})]).finally(()=>clearTimeout(id));
 }
 function stopStream(s){for(const t of s?.getTracks?.()||[])try{t.stop()}catch{}}
 async function release(reason,state="idle"){
   const releaseToken=++sequence;
   const old=session;session=null;
   last={state:"stopping",tabId:old?.tabId??null,message:reason,effect:config.effect};
   if(meterTimer){clearInterval(meterTimer);meterTimer=null}
   // Stop tracks immediately so Edge returns the tab's native audio output.
   stopStream(old?.stream);
   try{old?.dsp?.dispose()}catch{}
   if(old?.ctx&&old.ctx.state!=="closed")try{await bounded(old.ctx.close(),1500,"AudioContext close timeout")}catch{}
   if(sequence===releaseToken)last={state,tabId:null,error:state==="error"?reason:null,message:reason,effect:config.effect};
   return last;
 }
 function snapshot(){
   if(!session)return {...last};
   if(!session.dsp)return {...last,state:"starting",tabId:session.tabId,effect:config.effect};
   return {...last};
 }
 function monitor(s){
   if(session!==s)return;
   try{
     if(!s.stream.getAudioTracks().some(t=>t.readyState==="live")){
       void release("Захват завершён браузером","error");return;
     }
     if(s.ctx.state!=="running"){
       s.suspendedSince??=Date.now();
       if(Date.now()-s.suspendedSince>3500){void release("AudioContext остановлен. Штатный звук восстановлен.","error");return}
     }else s.suspendedSince=null;
     const d=s.dsp.tick();
     if(!d)return;
     // Fail open if music reaches our graph but nothing leaves it for a sustained period.
     if(d.hasSignal&&!d.outputSignal){
       s.outputMissingSince??=Date.now();
       if(Date.now()-s.outputMissingSince>2500){void release("Входной сигнал есть, выходного нет. Захват отключён для восстановления звука.","error");return}
     }else s.outputMissingSince=null;
     // This is a signal-based state, not just a successful graph construction.
     const state=s.ctx.state!=="running"?"suspended":d.hasSignal&&d.outputSignal?(d.bypass?"bypass":"active"):"waiting";
     last={state,tabId:s.tabId,effect:d.effect,diagnostics:d,message:state==="active"?"DSP обрабатывает сигнал":state==="bypass"?"Сигнал идёт без фильтров":state==="suspended"?"AudioContext не запущен":"Поток подключён, ожидается входной и выходной сигнал",error:null,updatedAt:Date.now()};
     if(state==="active"&&config.effect==="hardstyle"&&config.hardstyleAuto&&d.kickAnalysis&&Date.now()-(s.tempoReportAt||0)>=3000){
       s.tempoReportAt=Date.now();
       chrome.runtime.sendMessage?.({target:"YM_WORKER",type:"HARDSTYLE_ANALYSIS",tabId:s.tabId,analysis:d.kickAnalysis})?.catch(()=>{});
     }
   }catch(e){void release("Ошибка DSP: "+err(e),"error")}
 }
 async function start({streamId,tabId,settings}){
   if(session||last.state==="stopping")return {ok:false,error:"Захват уже существует или освобождается"};
   const token=++sequence, s={tabId,stream:null,ctx:null,dsp:null,suspendedSince:null};
   session=s;config=normalize(settings);last={state:"starting",tabId,effect:config.effect};
   try{
     s.stream=await bounded(navigator.mediaDevices.getUserMedia({audio:{mandatory:{chromeMediaSource:"tab",chromeMediaSourceId:streamId}},video:false}),8000,"Edge не предоставил поток за 8 секунд",stopStream);
     if(session!==s||sequence!==token){stopStream(s.stream);throw Error("Захват отменён")}
     if(!s.stream.getAudioTracks().some(t=>t.readyState==="live"))throw Error("Edge не предоставил живую аудиодорожку");
     s.ctx=new AudioContext({latencyHint:"playback"});
     if(s.ctx.audioWorklet)try{await bounded(s.ctx.audioWorklet.addModule(chrome.runtime.getURL("hardstyle-kick.js")),1800,"Hardstyle module timeout")}catch(e){console.warn("Hardstyle: native fallback",err(e))}
     if(session!==s||sequence!==token)throw Error("Захват отменён");
     const source=s.ctx.createMediaStreamSource(s.stream);
     s.dsp=YMDSP.create(s.ctx,source);
     s.dsp.apply(config);
     if(s.ctx.state!=="running")await bounded(s.ctx.resume(),4500,"AudioContext не запустился");
     if(session!==s||sequence!==token)throw Error("Захват отменён");
     if(s.ctx.state!=="running")throw Error("AudioContext: "+s.ctx.state);
     for(const t of s.stream.getAudioTracks())t.addEventListener("ended",()=>{if(session===s)void release("Захват завершён браузером","error")},{once:true});
     monitor(s);
     if(session!==s)throw Error(last.error||"Поток остановлен");
     meterTimer=setInterval(()=>monitor(s),150);
     loadArcKicks(s);
     return {ok:true,status:snapshot()};
   }catch(e){
     if(session===s)await release(err(e),"error");
     else {stopStream(s.stream);try{s.dsp?.dispose()}catch{};try{await s.ctx?.close()}catch{}}
     return {ok:false,error:err(e),status:snapshot()};
   }
 }
 chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
   if(msg?.target!=="YM_OFFSCREEN"||sender.id!==chrome.runtime.id)return false;
   (async()=>{
     if(msg.type==="START")return start(msg);
     if(msg.type==="STOP"){await release("Штатный звук вкладки");return {ok:true,status:snapshot()}}
     if(msg.type==="CONFIG"){
       config=normalize(msg.settings);
       try{session?.dsp?.apply(config);if(session?.dsp){loadArcKicks(session);monitor(session);}return {ok:true,status:snapshot()}}
       catch(e){await release("Ошибка DSP: "+err(e),"error");return {ok:false,error:err(e),status:snapshot()}}
     }
     if(msg.type==="STATUS")return {ok:true,status:snapshot()};
     return {ok:false,error:"Неизвестная команда"};
   })().then(respond,e=>respond({ok:false,error:err(e)}));return true;
 });
})();

