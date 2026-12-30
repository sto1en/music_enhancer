(() => {
 "use strict";
 const {KEY,normalize,PROFILES,isMusic,playback}=YMSettings;
 const $=id=>document.getElementById(id);
 const studio=document.body.classList.contains("studio");
 let settings=normalize(),status={state:"idle"},target=null,busy=false,polling=false,failure="",writeQueue=Promise.resolve(),pendingWrites=0,captureGeneration=0,rateStatus=null,rateFailure="";
 const help={
   off:"Оригинальный звук, без фильтров.",nightcore:"Ускорение и повышение голоса нативным движком Edge; захват не требуется.",
   slowed:"Замедление и понижение голоса + пространственный ревербератор.",lofi:"Мягкие частоты, тёплая текстура и регулируемый фон. Без шума в Study Beats.",
   bass:"Усиление 50–190 Гц, дополнительный акцент 115 Гц, защита от перегрузки.",spatial:"Плавное движение звука слева направо. Лучше слушать в наушниках.",
   telephone:"Диагностический фильтр: отрезает бас и верх, оставляя узкую голосовую полосу.",
   manual:"Нативное управление скоростью без DSP."
 };
 const buttons=[...document.querySelectorAll("[data-effect]")];
 function paintSettings(){
   for(const b of buttons){const active=b.dataset.effect===settings.effect;b.classList.toggle("active",active);b.setAttribute("aria-pressed",String(active))}
   $("intensity").value=Math.round(settings.intensity*100);$("intensityValue").value=Math.round(settings.intensity*100)+"%";
   $("intensity").disabled=!PROFILES[settings.effect].dsp;
   $("bassControls").hidden=settings.effect!=="bass";
   for(const k of ["bassStrength","tabVolume"]){$(k).value=Math.round(settings[k]*100);$(k+"Value").value=Math.round(settings[k]*100)+"%";}
   $("effectHelp").textContent=help[settings.effect]+(PROFILES[settings.effect].dsp&&!["active","waiting","bypass"].includes(status.state)?" Подключите звук вкладки.":"");
   $("lofiControls").hidden=settings.effect!=="lofi";$("spatialControls").hidden=settings.effect!=="spatial";$("manualControls").hidden=settings.effect!=="manual";
   $("lofiStyle").value=settings.lofiStyle;$("ambience").value=Math.round(settings.ambience*100);$("ambienceValue").value=Math.round(settings.ambience*100)+"%";$("ambience").disabled=settings.lofiStyle==="study";
   $("orbit").value=settings.orbitPeriod;$("orbitValue").value=settings.orbitPeriod+" с";
   $("manualRate").value=settings.manualRate;$("manualValue").value=settings.manualRate.toFixed(2)+"×";$("manualPitch").checked=settings.manualPitch;
 }
 function save(patch){
   settings=normalize({...settings,...patch});paintSettings();
   const snapshot={...settings};pendingWrites++;writeQueue=writeQueue.catch(()=>{}).then(async()=>{
     await chrome.storage.local.set({[KEY]:snapshot});
     if(patch.effect!==undefined||patch.manualRate!==undefined||patch.manualPitch!==undefined)await syncRate();
   }).catch(e=>{failure=e.message;paintStatus()}).finally(()=>pendingWrites--);
 }
 function meter(id,label,signal){
   const db=signal?.db;$(label).textContent=Number.isFinite(db)?db<=-120?"—∞ dB":db.toFixed(1)+" dB":"—";
   $(id).value=Number.isFinite(db)?Math.max(0,Math.min(1,(db+65)/65)):0;
 }
 function paintStatus(){
   const states={idle:"Захват отключён",starting:"Подключение…",stopping:"Остановка захвата…",active:"DSP обрабатывает звук",bypass:"Подключено · без фильтров",waiting:"Ожидается звук",suspended:"AudioContext приостановлен",error:"Ошибка подключения"};
   $("status").textContent=busy?"Выполняется подключение…":states[status.state]||"Неизвестный статус";
   $("dot").className="dot "+(status.state==="active"||status.state==="bypass"?"active":status.state==="error"?"error":status.state==="idle"?"":"waiting");
   const connected=status.tabId!=null,other=connected&&target!=null&&status.tabId!==target;
   if(studio)$("start").disabled=true;
   else $("start").disabled=busy||!target||connected||status.needsStop===true;
   $("stop").disabled=busy||(!connected&&status.state!=="error"&&!status.needsStop);
   const d=status.diagnostics;
   $("detail").textContent=failure||status.error||(other?"Захватывается другая вкладка. Остановите её перед подключением.":status.state==="idle"?(studio?"Для запуска откройте значок расширения на нужной вкладке.":target?"Запустите трек и подключите DSP.":"Откройте обычную веб-страницу."):(status.message||"")+(d?.style?" · "+({study:"Study Beats",vinyl:"Dusty Vinyl",rainy:"Rainy Night"}[d.style]||d.style):""));
   if(d && d.effect!==settings.effect) $("detail").textContent += " · ВНИМАНИЕ: DSP получил другой пресет: "+d.effect;
   if(d&&Number.isFinite(d.masterGain)) $("detail").textContent += " · Выходной усилитель: "+Math.round(d.masterGain*100)+"%";
   meter("inputMeter","inDb",d?.input);meter("outputMeter","outDb",d?.output);
   const desired=playback(settings).rate,r=rateStatus?.effect===settings.effect?rateStatus:null;
   const actual=r?.playing&&Number.isFinite(r.actual)?r.actual.toFixed(2)+"×":"—";
   const tempo=Number.isFinite(r?.observed)?" · ход трека ≈ "+r.observed.toFixed(2)+"×":"";
   $("rateStatus").textContent=rateFailure||("Скорость: цель "+desired.toFixed(2)+"× · плеер "+actual+tempo+(r?.playing?"":r?" · ожидание воспроизведения":" · нет данных от плеера"));
   $("bassStatus").hidden=settings.effect!=="bass";
   $("bassStatus").textContent=d?.effect==="bass"&&Number.isFinite(d.bassDeltaDb)?"Низ/середина: "+(d.bassDeltaDb>=0?"+":"")+d.bassDeltaDb.toFixed(1)+" dB (вход → выход)":"Усиление баса: измерение при наличии сигнала.";
   $("effectHelp").textContent=help[settings.effect]+(PROFILES[settings.effect].dsp&&!connected?" Подключите звук вкладки.":"");
 }
 const request=(type,data={})=>chrome.runtime.sendMessage({target:"YM_WORKER",type,...data});
 async function syncRate(){
   const tabId=target??status.tabId;
   if(tabId==null)return;
   if(studio)return;
   try{const r=await request("RATE_SYNC",{tabId});if(r?.ok){rateFailure="";rateStatus=r.rate||null}else rateFailure=r?.error||"Нет ответа от обработчика скорости"}
   catch(e){rateFailure=e.message}
   paintStatus();
 }
 async function poll(){
   if(polling||busy)return;polling=true;const generation=captureGeneration;
   try{const r=await request("STATUS",{tabId:target??status.tabId});if(generation!==captureGeneration)return;if(r?.status){status=r.status;rateStatus=r.rate||null;if(rateStatus)rateFailure="";}else if(!r?.ok)status={...status,state:"error",needsStop:true,error:r?.error||"Нет ответа от фонового процесса"}}
   catch(e){if(generation===captureGeneration)status={...status,state:"error",needsStop:true,error:e.message}}
   finally{polling=false;paintStatus()}
 }
 for(const b of buttons)b.addEventListener("click",()=>save({effect:b.dataset.effect}));
 for(const [id,key,mult,out,suffix] of [["bassStrength","bassStrength",100,"bassStrengthValue","%"],["tabVolume","tabVolume",100,"tabVolumeValue","%"],["intensity","intensity",100,"intensityValue","%"],["ambience","ambience",100,"ambienceValue","%"],["orbit","orbitPeriod",1,"orbitValue"," с"],["manualRate","manualRate",1,"manualValue","×"]]){
   $(id).addEventListener("input",()=>{$(out).value=(id==="manualRate"?Number($(id).value).toFixed(2):$(id).value)+suffix});
   $(id).addEventListener("change",()=>save({[key]:Number($(id).value)/mult}));
 }
 $("lofiStyle").onchange=()=>save({lofiStyle:$("lofiStyle").value});$("manualPitch").onchange=()=>save({manualPitch:$("manualPitch").checked});
 $("studio")?.addEventListener("click",()=>chrome.runtime.openOptionsPage());
 $("start").onclick=async()=>{
   if(studio||busy||target==null||status.needsStop)return;busy=true;captureGeneration++;failure="";paintStatus();
   try{await writeQueue;const r=await request("START",{tabId:target});if(r?.status)status=r.status;if(!r?.ok)throw Error(r?.error||"Не удалось подключиться")}
   catch(e){failure=e.message;status={...status,state:"error",error:e.message}}
   finally{busy=false;paintStatus();void poll()}
 };
 $("stop").onclick=async()=>{if(busy)return;busy=true;captureGeneration++;failure="";paintStatus();try{const r=await request("STOP");if(r?.status)status=r.status;if(!r?.ok)throw Error(r?.error||"Ошибка отключения")}catch(e){failure=e.message;status={...status,state:"error",needsStop:true,error:e.message}}finally{busy=false;paintStatus();void poll()}};
 chrome.storage.onChanged.addListener((changes,area)=>{if(area==="local"&&changes[KEY]&&!pendingWrites){settings=normalize(changes[KEY].newValue);paintSettings()}});
 (async()=>{
   try{const d=await chrome.storage.local.get(KEY);settings=normalize(d[KEY]);if(!studio){const [tab]=await chrome.tabs.query({active:true,currentWindow:true});if(isMusic(tab?.url))target=tab.id;}}
   catch(e){failure=e.message}
   paintSettings();paintStatus();await poll();void syncRate();setInterval(poll,650);
 })();
})();
