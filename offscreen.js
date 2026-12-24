(() => {
 "use strict";
 const {normalize}=YMSettings;
 let session=null, config=normalize(), last={state:"idle",tabId:null}, meterTimer=null, sequence=0;
 const err=e=>String(e?.message||e);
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
     let kickSample=null;
     if(s.ctx.audioWorklet)try{
       const wav=await bounded(fetch(chrome.runtime.getURL("Hardstyle-Kick.wav")).then(r=>{if(!r.ok)throw Error("kick asset missing");return r.arrayBuffer()}),1800,"Hardstyle sample timeout");
       const decoded=await bounded(s.ctx.decodeAudioData(wav),1800,"Hardstyle decode timeout");kickSample=new Float32Array(decoded.getChannelData(0));
     }catch(e){console.warn("Hardstyle: source-only fallback",err(e))}
     if(session!==s||sequence!==token)throw Error("Захват отменён");
     const source=s.ctx.createMediaStreamSource(s.stream);
     s.dsp=YMDSP.create(s.ctx,source,kickSample);
     s.dsp.apply(config);
     if(s.ctx.state!=="running")await bounded(s.ctx.resume(),4500,"AudioContext не запустился");
     if(session!==s||sequence!==token)throw Error("Захват отменён");
     if(s.ctx.state!=="running")throw Error("AudioContext: "+s.ctx.state);
     for(const t of s.stream.getAudioTracks())t.addEventListener("ended",()=>{if(session===s)void release("Захват завершён браузером","error")},{once:true});
     monitor(s);
     if(session!==s)throw Error(last.error||"Поток остановлен");
     meterTimer=setInterval(()=>monitor(s),150);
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
       try{session?.dsp?.apply(config);if(session?.dsp)monitor(session);return {ok:true,status:snapshot()}}
       catch(e){await release("Ошибка DSP: "+err(e),"error");return {ok:false,error:err(e),status:snapshot()}}
     }
     if(msg.type==="STATUS")return {ok:true,status:snapshot()};
     return {ok:false,error:"Неизвестная команда"};
   })().then(respond,e=>respond({ok:false,error:err(e)}));return true;
 });
})();
