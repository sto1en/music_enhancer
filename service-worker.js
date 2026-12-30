"use strict";
importScripts("settings.js");
const {KEY,normalize,isMusic}=YMSettings;
const DOC="offscreen.html";
let creating=null,operation=Promise.resolve(),failure=null;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const LIMITS=Object.freeze({STATUS:2500,STOP:4000,CONFIG:4000,START:18000});
function bounded(p,ms,label){
 let timer;
 return Promise.race([p,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(label)),ms)})]).finally(()=>clearTimeout(timer));
}
async function liveCaptures(){
 const tabs=await bounded(chrome.tabCapture.getCapturedTabs(),LIMITS.STATUS,"Нет ответа от API захвата");
 return tabs.filter(t=>["active","pending"].includes(t.status));
}
async function uncertainStatus(error){
 let tabId=null;
 try{tabId=(await liveCaptures())[0]?.tabId??null}catch{}
 return {state:"error",tabId,needsStop:true,error};
}
function serialize(fn){const next=operation.then(fn,fn);operation=next.catch(()=>{});return next}
async function exists(){
 if(chrome.runtime.getContexts){
   return (await bounded(chrome.runtime.getContexts({contextTypes:["OFFSCREEN_DOCUMENT"],documentUrls:[chrome.runtime.getURL(DOC)]}),LIMITS.STATUS,"Нет ответа от API аудиодокумента")).length>0;
 }
 return (await bounded(clients.matchAll(),LIMITS.STATUS,"Нет ответа от API аудиодокумента")).some(c=>c.url===chrome.runtime.getURL(DOC));
}
async function ensure(){
 if(await exists())return;
 if(!creating)creating=chrome.offscreen.createDocument({url:DOC,reasons:["USER_MEDIA"],justification:"Локальная обработка аудиопотока выбранной пользователем вкладки."}).finally(()=>{creating=null});
 await bounded(creating,LIMITS.START,"Аудиодокумент не создан вовремя");
}
function remote(type,data={}){return bounded(chrome.runtime.sendMessage({target:"YM_OFFSCREEN",type,...data}),LIMITS[type]||LIMITS.STATUS,"Аудиодокумент не ответил: "+type)}
async function status(){
 try{
   if(!await exists()){
     const live=await liveCaptures();
     if(live.length)return {state:"error",tabId:live[0].tabId,needsStop:true,error:"Браузер ещё захватывает звук. Сначала отключите захват."};
     return failure||{state:"idle",tabId:null};
   }
   const r=await remote("STATUS");
   if(r?.ok!==true||!r.status)return uncertainStatus(r?.error||"Нет ответа от аудиодокумента. Сначала отключите захват.");
   if(r.status.tabId==null){
     // The offscreen document may already be idle while Chromium still
     // reports a live/pending capture. Never claim that it is free.
     const live=await liveCaptures();
     if(live.length)return {state:"error",tabId:live[0].tabId,needsStop:true,error:"Браузер ещё захватывает звук. Сначала отключите захват."};
   }
   return r.status;
 }catch(e){return uncertainStatus("Не удалось проверить захват: "+e.message+". Сначала отключите захват.")}
}
async function stop(){
 let confirmed=false;
 try{
   if(!await exists())confirmed=true;
   else {const r=await remote("STOP");confirmed=r?.ok===true&&r?.status?.state==="idle"}
 }catch{}
 // Closing an unreachable offscreen context also relinquishes its MediaStream.
 try{
   if(await exists())await bounded(chrome.offscreen.closeDocument(),LIMITS.STOP,"Аудиодокумент не закрыт вовремя");
   if(!await exists())confirmed=true;
 }catch{}
 // Offscreen completion alone isn't proof of permission release. Chromium
 // can update capture status shortly after tracks stop; give it time to settle.
 let remaining=null;
 try{
   for(let i=0;i<4;i++){
     remaining=await liveCaptures();
     if(!remaining.length)break;
     if(i<3)await sleep(150);
   }
 }catch{remaining=null}
 if(!confirmed||remaining===null||remaining.length){
   failure={state:"error",tabId:remaining?.[0]?.tabId??null,needsStop:true,error:"Не удалось подтвердить остановку захвата. Повторите отключение; если звук не восстановился, отключите расширение в edge://extensions и обновите вкладку."};
   return {ok:false,error:failure.error,status:failure};
 }
 failure=null;return {ok:true,status:{state:"idle",tabId:null}};
}
async function start(tabId){
 if(!Number.isInteger(tabId))throw Error("Не выбрана вкладка");
 const tab=await bounded(chrome.tabs.get(tabId),LIMITS.STATUS,"Не удалось получить вкладку");
 if(!isMusic(tab.url))throw Error("Откройте обычную веб-страницу и нажмите значок расширения");
 const current=await status();
 if(current.needsStop)throw Error(current.error||"Сначала отключите захват");
 if(current.tabId===tabId&&["active","waiting","bypass","suspended","starting"].includes(current.state))return {ok:true,status:current};
 if(current.tabId!==null&&current.tabId!==undefined)throw Error("Сначала отключите обработку другой вкладки");
 // Check before starting/cleanup: a failed START must not release an old tab.
 const live=await liveCaptures();
 if(live.length)throw Error("Вкладка уже захватывается. Остановите старый захват, затем повторите.");
 failure=null;
 try{
   await ensure();
   const config=normalize((await bounded(chrome.storage.local.get(KEY),LIMITS.STATUS,"Настройки недоступны"))[KEY]);
   // A fresh user-invoked request; the single-use token is consumed immediately.
   const streamId=await bounded(chrome.tabCapture.getMediaStreamId({targetTabId:tabId}),LIMITS.STATUS,"Не получен токен захвата");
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
const rateReports=new Map();
function acceptRate(tabId,frameId,s){
 if(!Number.isInteger(tabId)||!Number.isInteger(frameId)||s?.version!=="5.0.1")return;
 const finite=v=>typeof v==="number"&&Number.isFinite(v)?v:null;
 const clean={version:s.version,effect:normalize({effect:s.effect}).effect,requested:finite(s.requested),actual:finite(s.actual),
   observed:finite(s.observed),pitch:typeof s.pitch==="boolean"?s.pitch:null,playing:s.playing===true,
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
 const config=normalize((await bounded(chrome.storage.local.get(KEY),LIMITS.STATUS,"Настройки недоступны"))[KEY]);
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
 for(const r of results)if(r.result?.status)acceptRate(tabId,r.frameId??0,r.result.status);
 if(results.some(r=>r.result?.status))return {ok:true,rate:getRate(tabId)};
 const result=results.find(r=>r.result?.oldHook)?.result;
 return {ok:false,error:result?.oldHook?"Обновите вкладку Ctrl+Shift+R: в ней остался старый обработчик.":"Обработчик скорости не подключён."};
}
chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
 if(msg?.target!=="YM_WORKER"||sender.id!==chrome.runtime.id)return false;
 if(msg.type==="RATE_REPORT"){
   if(isMusic(sender.url)&&Number.isInteger(sender.tab?.id))acceptRate(sender.tab.id,sender.frameId??0,msg.status);
   respond({ok:true});return false;
 }
 if(![chrome.runtime.getURL("popup.html"),chrome.runtime.getURL("studio.html")].includes(sender.url))return false;
 let promise;
 if(msg.type==="STATUS")promise=status().then(status=>({ok:true,status,rate:getRate(msg.tabId??status.tabId)}));
 else if(msg.type==="RATE_SYNC")promise=serialize(()=>syncRate(msg.tabId));
 else if(msg.type==="START"&&sender.url===chrome.runtime.getURL("popup.html"))promise=serialize(()=>start(msg.tabId));
 else if(msg.type==="STOP")promise=serialize(stop);
 else promise=Promise.resolve({ok:false,error:"Команда недоступна"});
 promise.then(respond,e=>respond({ok:false,error:String(e.message||e)}));return true;
});
chrome.storage.onChanged.addListener((changes,area)=>{
 if(area!=="local"||!changes[KEY])return;
 // Ordered with Start/Stop; always refresh latest settings to avoid stale messages.
 void serialize(async()=>{if(await exists()){const settings=normalize((await bounded(chrome.storage.local.get(KEY),LIMITS.STATUS,"Настройки недоступны"))[KEY]);await remote("CONFIG",{settings})}}).catch(()=>{});
});
chrome.tabs.onRemoved.addListener(tabId=>{rateReports.delete(tabId);void serialize(async()=>{if((await status()).tabId===tabId)await stop()}).catch(()=>{})});
chrome.tabs.onUpdated.addListener((tabId,change)=>{if(change.status==="loading"||change.url)rateReports.delete(tabId);if(change.url&&!isMusic(change.url)){void serialize(async()=>{if((await status()).tabId===tabId)await stop()}).catch(()=>{})}});
