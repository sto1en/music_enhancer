"use strict";
importScripts("settings.js");
const {KEY,normalize,isMusic}=YMSettings;
const DOC="offscreen.html";
let creating=null,operation=Promise.resolve(),failure=null;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function serialize(fn){const next=operation.then(fn,fn);operation=next.catch(()=>{});return next}
async function exists(){
 if(chrome.runtime.getContexts){
   return (await chrome.runtime.getContexts({contextTypes:["OFFSCREEN_DOCUMENT"],documentUrls:[chrome.runtime.getURL(DOC)]})).length>0;
 }
 return (await clients.matchAll()).some(c=>c.url===chrome.runtime.getURL(DOC));
}
async function ensure(){
 if(await exists())return;
 if(!creating)creating=chrome.offscreen.createDocument({url:DOC,reasons:["USER_MEDIA"],justification:"Локальная обработка аудиопотока выбранной пользователем вкладки."}).finally(()=>{creating=null});
 await creating;
}
function remote(type,data={}){return chrome.runtime.sendMessage({target:"YM_OFFSCREEN",type,...data})}
async function status(){
 if(!await exists())return failure||{state:"idle",tabId:null};
 try{
   const r=await remote("STATUS");
   return r?.status||{state:"error",tabId:null,error:r?.error||"Нет ответа от аудиодокумента"};
 }catch(e){return {state:"error",tabId:null,error:"Аудиодокумент недоступен: "+e.message}}
}
async function stop(){
 for(const tabId of adaptiveRates.keys())try{await sendAdaptiveRate(tabId,null)}catch{}
 adaptiveRates.clear();
 let confirmed=false,problem=null;
 try{
   if(!await exists())confirmed=true;
   else {const r=await remote("STOP");confirmed=r?.ok===true&&r?.status?.state==="idle"}
 }catch(e){problem=e}
 // Closing an unreachable offscreen context also relinquishes its MediaStream.
 try{if(await exists())await chrome.offscreen.closeDocument();if(!await exists())confirmed=true}catch(e){problem=e}
 if(!confirmed){failure={state:"error",tabId:null,error:"Не удалось подтвердить остановку захвата. Отключите расширение в edge://extensions и обновите вкладку."};return {ok:false,error:failure.error,status:failure}}
 failure=null;return {ok:true,status:{state:"idle",tabId:null}};
}
async function start(tabId){
 if(!Number.isInteger(tabId))throw Error("Не выбрана вкладка");
 const tab=await chrome.tabs.get(tabId);
 if(!isMusic(tab.url))throw Error("Откройте обычную веб-страницу и нажмите значок расширения");
 const current=await status();
 if(current.tabId===tabId&&["active","waiting","bypass","suspended","starting"].includes(current.state))return {ok:true,status:current};
 if(current.tabId!==null&&current.tabId!==undefined)throw Error("Сначала отключите обработку другой вкладки");
 failure=null;
 try{
   await ensure();
   const existing=(await chrome.tabCapture.getCapturedTabs()).find(t=>t.tabId===tabId&&["active","pending"].includes(t.status));
   if(existing)throw Error("Вкладка уже захватывается. Остановите старый захват, затем повторите.");
   const config=normalize((await chrome.storage.local.get(KEY))[KEY]);
   // A fresh user-invoked request; the single-use token is consumed immediately.
   const streamId=await chrome.tabCapture.getMediaStreamId({targetTabId:tabId});
   const result=await remote("START",{tabId,streamId,settings:config});
   if(!result?.ok)throw Error(result?.error||"Аудиопоток не подключён");
   return result;
 }catch(e){
   const stopped=await stop();
   if(!stopped.ok)return stopped;
   failure={state:"error",tabId:null,error:String(e.message||e),message:"Захват не запущен"};
   return {ok:false,error:failure.error,status:failure};
 }
}
// Volatile, per-tab/per-frame feedback. Never report a requested speed as measured.
const rateReports=new Map(),adaptiveRates=new Map();
function acceptRate(tabId,frameId,s){
 if(!Number.isInteger(tabId)||!Number.isInteger(frameId)||s?.version!=="5.0.1")return;
 const finite=v=>typeof v==="number"&&Number.isFinite(v)?v:null;
 const clean={version:s.version,effect:normalize({effect:s.effect}).effect,requested:finite(s.requested),actual:finite(s.actual),
   observed:finite(s.observed),adaptive:s.adaptive===true,pitch:typeof s.pitch==="boolean"?s.pitch:null,playing:s.playing===true,
   mediaCount:Math.max(0,Math.min(10000,finite(s.mediaCount)||0)),activeCount:Math.max(0,Math.min(10000,finite(s.activeCount)||0)),receivedAt:Date.now()};
 let frames=rateReports.get(tabId);if(!frames)rateReports.set(tabId,frames=new Map());
 frames.set(frameId,clean);
}
function getRate(tabId){
 const frames=rateReports.get(tabId);if(!frames)return null;
 const fresh=[...frames.values()].filter(s=>Date.now()-s.receivedAt<5000);
 fresh.sort((a,b)=>Number(b.playing)-Number(a.playing)||Number(b.observed!==null)-Number(a.observed!==null)||b.mediaCount-a.mediaCount||b.receivedAt-a.receivedAt);
 return fresh[0]||null;
}
async function syncRate(tabId){
 if(!Number.isInteger(tabId))return {ok:false,error:"Нет вкладки"};
 if(!isMusic((await chrome.tabs.get(tabId)).url))return {ok:false,error:"Откройте обычную веб-страницу"};
 if(!chrome.scripting?.executeScript)return {ok:false,error:"API синхронизации недоступен"};
 const config=normalize((await chrome.storage.local.get(KEY))[KEY]);
 const target={tabId,allFrames:true};
 const dispatch=()=>chrome.scripting.executeScript({target,world:"MAIN",func:(c)=>{
   const controller=window.__YM_RATE_CONTROL_V501__;
   if(controller)return {status:controller.configure(c)};
   return {oldHook:!!(window.__YM_RATE_V5__||window.__ymEnhancerV47||window.__ymEnhancerV48)};
 },args:[config]});
 let results=await dispatch();
 if(!results.some(r=>r.result?.status)&&!results.some(r=>r.result?.oldHook)){
   await chrome.scripting.executeScript({target,world:"MAIN",files:["settings.js","main-world.js"]});
   results=await dispatch();
 }
 const wanted=YMSettings.playback(config).rate;
 const stale=rs=>rs.some(r=>r.result?.status?.effect===config.effect&&Number.isFinite(r.result.status.requested)&&!(config.effect==="hardstyle"&&config.hardstyleAuto&&r.result.status.adaptive===true)&&Math.abs(r.result.status.requested-wanted)>.001);
 // New controllers read the current table; older controllers keep a closed-over table until page reload.
 if(stale(results)){
   await chrome.scripting.executeScript({target,world:"MAIN",files:["settings.js"]});
   results=await dispatch();
 }
 for(const r of results)if(r.result?.status)acceptRate(tabId,r.frameId??0,r.result.status);
 if(stale(results))return {ok:false,rate:getRate(tabId),error:"Старая таблица скорости. Обновите вкладку Ctrl+Shift+R."};
 if(results.some(r=>r.result?.status))return {ok:true,rate:getRate(tabId)};
 const result=results.find(r=>r.result?.oldHook)?.result;
 return {ok:false,error:result?.oldHook?"Обновите вкладку Ctrl+Shift+R: в ней остался старый обработчик.":"Обработчик скорости не подключён."};
}
// Tempo is per capture, kept in memory and expires in MAIN after stop/loss of contact.
async function sendAdaptiveRate(tabId,value){
 if(!chrome.scripting?.executeScript)return false;
 const results=await chrome.scripting.executeScript({target:{tabId,allFrames:true},world:"MAIN",func:v=>{
   const c=window.__YM_RATE_CONTROL_V501__;return c?.setHardstyleRate?.(v)||null;
 },args:[value]});
 for(const r of results)if(r.result?.version==="5.0.1")acceptRate(tabId,r.frameId??0,r.result);
 return results.some(r=>r.result?.adaptive===true);
}
async function autoTempo(msg){
 const config=normalize((await chrome.storage.local.get(KEY))[KEY]);
 const tabId=msg.tabId,a=msg.analysis,stamp=Date.now();
 if(config.effect!=="hardstyle"||!config.hardstyleAuto||!Number.isInteger(tabId))return {ok:false};
 const live=await status();if(live.tabId!==tabId||live.effect!=="hardstyle"||live.state!=="active")return {ok:false};
 let state=adaptiveRates.get(tabId);
 if(state&&stamp-state.seen>12000){adaptiveRates.delete(tabId);state=null;}
 const rate=getRate(tabId);
 if(!rate?.playing||rate.effect!=="hardstyle"||!Number.isFinite(rate.actual)||rate.actual<=0)return {ok:false};
 const reliable=Number.isFinite(a?.confidence)&&a.confidence>=.72&&Number.isFinite(a?.bpm)&&a.bpm>=95&&a.bpm<=190;
 const newDrop=state&&Number.isInteger(a?.dropId)&&a.dropId>state.dropId;
 // Learn once, then hold tempo. Reconsider only on a later detected drop, not on each beat.
 if(reliable&&(!state||(newDrop&&stamp-state.changed>8000))){
   const target=YMSettings.hardstyleTempo(a.bpm,rate.actual);
   if(target!==null){
     const requested=Math.abs(target-rate.actual)<.025?rate.actual:target;
     state={rate:requested,dropId:Number.isInteger(a.dropId)?a.dropId:0,changed:stamp,seen:stamp};
   }
 }
 if(!state)return {ok:false};
 state.seen=stamp;
 if(await sendAdaptiveRate(tabId,state.rate)){adaptiveRates.set(tabId,state);return {ok:true,rate:state.rate};}
 adaptiveRates.delete(tabId);return {ok:false};
}
async function patchSettings(patch){
 if(!patch||typeof patch!=="object"||Array.isArray(patch))throw Error("Некорректные настройки");
 const keys=Object.keys(YMSettings.DEFAULTS);
 const clean=Object.fromEntries(keys.filter(k=>Object.hasOwn(patch,k)).map(k=>[k,patch[k]]));
 const current=normalize((await chrome.storage.local.get(KEY))[KEY]);
 const settings=normalize({...current,...clean});
 await chrome.storage.local.set({[KEY]:settings});
 return {ok:true,settings};
}
chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
 if(msg?.target!=="YM_WORKER"||sender.id!==chrome.runtime.id)return false;
 if(msg.type==="HARDSTYLE_ANALYSIS"&&sender.url===chrome.runtime.getURL(DOC)){
   serialize(()=>autoTempo(msg)).then(respond,()=>respond({ok:false}));return true;
 }
 if(msg.type==="RATE_REPORT"){
   if(isMusic(sender.url)&&Number.isInteger(sender.tab?.id))acceptRate(sender.tab.id,sender.frameId??0,msg.status);
   respond({ok:true});return false;
 }
 if(![chrome.runtime.getURL("popup.html"),chrome.runtime.getURL("studio.html")].includes(sender.url))return false;
 let promise;
 if(msg.type==="STATUS")promise=status().then(status=>({ok:true,status,rate:getRate(msg.tabId??status.tabId)}));
 else if(msg.type==="SETTINGS_PATCH"){
   promise=serialize(()=>patchSettings(msg.patch));
   // Save first, then synchronize only settings that affect the native player rate.
   if(Number.isInteger(msg.tabId)&&["effect","manualRate","manualPitch","hardstyleAuto"].some(k=>Object.hasOwn(msg.patch||{},k)))void promise.then(()=>serialize(()=>syncRate(msg.tabId))).catch(()=>{});
 }
 else if(msg.type==="RATE_SYNC")promise=serialize(()=>syncRate(msg.tabId));
 else if(msg.type==="START"&&sender.url===chrome.runtime.getURL("popup.html"))promise=serialize(()=>start(msg.tabId));
 else if(msg.type==="STOP")promise=serialize(stop);
 else promise=Promise.resolve({ok:false,error:"Команда недоступна"});
 promise.then(respond,e=>respond({ok:false,error:String(e.message||e)}));return true;
});
chrome.storage.onChanged.addListener((changes,area)=>{
 if(area!=="local"||!changes[KEY])return;
 const next=normalize(changes[KEY].newValue);
 if(next.effect!=="hardstyle"||!next.hardstyleAuto)adaptiveRates.clear();
 // Ordered with Start/Stop; always refresh latest settings to avoid stale messages.
 void serialize(async()=>{if(await exists()){const settings=normalize((await chrome.storage.local.get(KEY))[KEY]);await remote("CONFIG",{settings})}}).catch(()=>{});
});
chrome.tabs.onRemoved.addListener(tabId=>{rateReports.delete(tabId);adaptiveRates.delete(tabId);void serialize(async()=>{if((await status()).tabId===tabId)await stop()}).catch(()=>{})});
chrome.tabs.onUpdated.addListener((tabId,change)=>{if(change.status==="loading"||change.url){rateReports.delete(tabId);adaptiveRates.delete(tabId);}if(change.url&&!isMusic(change.url)){void serialize(async()=>{if((await status()).tabId===tabId)await stop()}).catch(()=>{})}});

