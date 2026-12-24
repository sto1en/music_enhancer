(() => {
 "use strict";
 const {KEY,normalize,PROFILES,isMusic,playback}=YMSettings;
 const $=id=>document.getElementById(id);
 const studio=document.body.classList.contains("studio");
 let settings=normalize(),status={state:"idle"},target=null,busy=false,polling=false,failure="",writeQueue=Promise.resolve(),pendingWrites=0,settingsRead=0,rateStatus=null,rateFailure="";
 const help={
   hardstyle:"Автотемп около 155 BPM (до определения — 1.15×). Ударные сэмплы ArcTis срабатывают на обнаруженные удары оригинала.",
   phonk:"Глубокий бас и характерное насыщение исходного звука.",
   kpop:"Яркие верхние частоты и акцент на присутствии вокала.",
   concert:"Пространственная реверберация концертного зала.",
   off:"Оригинальный звук, без фильтров.",nightcore:"Ускорение и повышение голоса нативным движком Edge; захват не требуется.",
   slowed:"Замедление и понижение голоса + пространственный ревербератор.",lofi:"Мягкие частоты, тёплая текстура и регулируемый фон. Без шума в Study Beats.",
   bass:"Усиление 50–190 Гц, дополнительный акцент 115 Гц, защита от перегрузки.",spatial:"Плавное движение звука слева направо. Лучше слушать в наушниках.",
   telephone:"Диагностический фильтр: отрезает бас и верх, оставляя узкую голосовую полосу.",
   manual:"Нативное управление скоростью без DSP."
 };
 const buttons=[...document.querySelectorAll("[data-effect]")];
 const extraKeys=["extraBass","extraReverb","extraSpatial"];
 const customKey="ymCustomPresetsV1";
 let customPresets=[];
 const customSelect=$("customPresets");
 function paintCustom(selected=""){
   if(!customSelect)return;
   customSelect.replaceChildren(new Option("Выберите пресет",""));
   for(const p of customPresets)customSelect.add(new Option(p.name,p.id));
   customSelect.value=selected;
   $("customApply").disabled=$("customDelete").disabled=!customSelect.value;
 }
 async function loadCustom(){
   const data=await chrome.storage.local.get(customKey);
   customPresets=Array.isArray(data[customKey])?data[customKey].filter(p=>p&&typeof p.id==="string"&&typeof p.name==="string"&&p.settings).slice(0,50):[];
   paintCustom(customSelect.value);
 }
 if(customSelect){
   const report=e=>{$("customStatus").textContent=e.message||String(e)};
   customSelect.onchange=()=>paintCustom(customSelect.value);
   $("customSave").onclick=async()=>{
     const name=$("customName").value.trim().slice(0,60);
     if(!name){$("customStatus").textContent="Введите название.";return}
     $("customSave").disabled=true;
     try{await writeQueue;await loadCustom();const existing=customPresets.find(p=>p.name===name);
       if(existing&&!confirm("Заменить пресет «"+name+"»?"))return;
       if(!existing&&customPresets.length>=50)throw Error("Максимум 50 пресетов.");
       const id=existing?.id||crypto.randomUUID();
       const next=customPresets.filter(p=>p.id!==id);next.push({id,name,settings:normalize(settings)});
       await chrome.storage.local.set({[customKey]:next});customPresets=next;paintCustom(id);$("customStatus").textContent="Пресет сохранён.";
     }catch(e){report(e)}finally{$("customSave").disabled=false}
   };
   $("customApply").onclick=()=>{const p=customPresets.find(p=>p.id===customSelect.value);if(p){save(normalize(p.settings));$("customStatus").textContent="Пресет выбран: "+p.name}};
   $("customDelete").onclick=async()=>{const id=customSelect.value;if(!id||!confirm("Удалить выбранный пресет?"))return;try{await loadCustom();const next=customPresets.filter(p=>p.id!==id);await chrome.storage.local.set({[customKey]:next});customPresets=next;paintCustom();$("customStatus").textContent="Пресет удалён."}catch(e){report(e)}};
   loadCustom().catch(report);
   chrome.storage.onChanged.addListener((changes,area)=>{if(area==="local"&&changes[customKey])loadCustom().catch(report)});
 }
 const eqInputs=[];
 for(const k of extraKeys){const el=$(k);if(!el)continue;el.oninput=()=>{$(k+"Value").value=el.value+"%"};el.onchange=()=>save({[k]:Number(el.value)/100})}
 const version=chrome.runtime.getManifest().version;
 for(const el of document.querySelectorAll("footer span"))el.textContent="v"+version;
 fetch(chrome.runtime.getURL(".dev-build.json"),{cache:"no-store"}).then(r=>r.ok?r.json():null).then(m=>{if(m)for(const el of document.querySelectorAll("footer span"))el.textContent="v"+version+" · dev "+(m.commit||m.builtAt||"")}).catch(()=>{});
 if($("eqBands"))for(const [i,hz] of YMSettings.EQ_FREQUENCIES.entries()){
   const label=document.createElement("label"),out=document.createElement("output"),input=document.createElement("input");
   label.textContent=(hz>=1000?hz/1000+" kHz":hz+" Hz")+" ";
   input.type="range";input.min="-12";input.max="12";input.step="1";input.setAttribute("aria-label",label.textContent);
   label.append(out,input);$("eqBands").append(label);eqInputs.push({input,out});
   input.oninput=()=>{out.value=input.value+" dB"};
   input.onchange=()=>{const bands=settings.eqBands.slice();bands[i]=Number(input.value);save({eqBands:bands})};
 }
 if($("eqEnabled"))$("eqEnabled").onchange=()=>save({eqEnabled:$("eqEnabled").checked});
 if($("eqReset"))$("eqReset").onclick=()=>save({eqBands:Array(10).fill(0)});
 function paintSettings(){
   for(const k of extraKeys){if(!$(k))continue;$(k).value=Math.round(settings[k]*100);$(k+"Value").value=$(k).value+"%";$(k).disabled=({extraBass:"bass",extraReverb:"slowed",extraSpatial:"spatial"}[k]===settings.effect)}
   if($("eqEnabled"))$("eqEnabled").checked=settings.eqEnabled;
   eqInputs.forEach(({input,out},i)=>{input.value=settings.eqBands[i];out.value=settings.eqBands[i]+" dB";input.disabled=!settings.eqEnabled});
   for(const b of buttons){const active=b.dataset.effect===settings.effect;b.classList.toggle("active",active);b.setAttribute("aria-pressed",String(active))}
   $("intensity").value=Math.round(settings.intensity*100);$("intensityValue").value=Math.round(settings.intensity*100)+"%";
   $("intensity").disabled=!PROFILES[settings.effect].dsp;
   $("bassControls").hidden=settings.effect!=="bass";
   for(const k of ["bassStrength","tabVolume","hardstyleStrength"]){$(k).value=Math.round(settings[k]*100);$(k+"Value").value=Math.round(settings[k]*100)+"%";}
   $("effectHelp").textContent=help[settings.effect]+(PROFILES[settings.effect].dsp&&!["active","waiting","bypass"].includes(status.state)?" Подключите звук вкладки.":"");
   $("hardstyleControls").hidden=settings.effect!=="hardstyle";$("hardstyleKick").value=settings.hardstyleKick;$("hardstyleAuto").checked=settings.hardstyleAuto;
   $("lofiControls").hidden=settings.effect!=="lofi";$("spatialControls").hidden=settings.effect!=="spatial";$("manualControls").hidden=settings.effect!=="manual";
   $("lofiStyle").value=settings.lofiStyle;$("ambience").value=Math.round(settings.ambience*100);$("ambienceValue").value=Math.round(settings.ambience*100)+"%";$("ambience").disabled=settings.lofiStyle==="study";
   $("orbit").value=settings.orbitPeriod;$("orbitValue").value=settings.orbitPeriod+" с";
   $("manualRate").value=settings.manualRate;$("manualValue").value=settings.manualRate.toFixed(2)+"×";$("manualPitch").checked=settings.manualPitch;
 }
 // Read the current stored value, not the potentially outdated event payload.
 async function refreshSettings(){
   const read=++settingsRead;
   const data=await chrome.storage.local.get(KEY);
   if(read!==settingsRead||pendingWrites)return;
   settings=normalize(data[KEY]);paintSettings();
 }
 function save(patch){
   settingsRead++;pendingWrites++;settings=normalize({...settings,...patch});failure="";paintSettings();
   // Dispatch immediately: a popup may close while a previous command is queued.
   // The worker serializes patches against the latest stored configuration.
   const write=request("SETTINGS_PATCH",{patch,tabId:studio?null:(target??status.tabId)})
     .then(r=>{if(!r?.ok)throw Error(r?.error||"Не удалось сохранить настройки");})
     .catch(e=>{failure=e.message;paintStatus()})
     .finally(async()=>{pendingWrites--;if(!pendingWrites){try{await refreshSettings()}catch(e){failure=e.message;paintStatus()}void poll()}});
   writeQueue=Promise.all([writeQueue,write]).then(()=>{});
 }
 function meter(id,label,signal){
   const db=signal?.db;$(label).textContent=Number.isFinite(db)?db<=-120?"—∞ dB":db.toFixed(1)+" dB":"—";
   $(id).value=Number.isFinite(db)?Math.max(0,Math.min(1,(db+65)/65)):0;
 }
 const visualPanel=$("visualPanel"),canvas=$("spectrumCanvas");
 if(visualPanel){
   const sections=[...document.querySelectorAll("main > section")].filter(s=>s!==visualPanel&&!s.classList.contains("capture"));
   function tab(visual){visualPanel.hidden=!visual;sections.forEach(s=>s.hidden=visual);for(const [id,active] of [["soundTab",!visual],["visualTab",visual]]){$(id).classList.toggle("active",active);$(id).setAttribute("aria-pressed",String(active))}paintSpectrum()}
   $("soundTab").onclick=()=>tab(false);$("visualTab").onclick=()=>tab(true);
 }
 function paintSpectrum(){
   if(!canvas||visualPanel.hidden)return;
   const d=status.diagnostics,values=Array.isArray(d?.spectrum)&&status.tabId!=null&&d.hasSignal?d.spectrum:[];
   $("visualStatus").textContent=values.length?"Обработанный сигнал":status.tabId!=null?"Ожидается звук":"Подключите звук вкладки через значок расширения.";
   const ctx=canvas.getContext("2d"),w=canvas.width,h=canvas.height;ctx.clearRect(0,0,w,h);
   ctx.strokeStyle="#393249";for(let i=1;i<5;i++){ctx.beginPath();ctx.moveTo(0,h*i/5);ctx.lineTo(w,h*i/5);ctx.stroke()}
   const gradient=ctx.createLinearGradient(0,h,0,0);gradient.addColorStop(0,"#7952cc");gradient.addColorStop(1,"#69e7c0");ctx.fillStyle=gradient;
   for(let i=0;i<48;i++){const v=Math.max(0,Math.min(1,Number(values[i])||0)),bh=Math.max(2,v*(h-8));ctx.fillRect(i*w/48+2,h-bh,w/48-4,bh)}
 }
 function paintStatus(){
   paintSpectrum();
   const states={idle:"Захват отключён",starting:"Подключение…",stopping:"Остановка захвата…",active:"DSP обрабатывает звук",bypass:"Подключено · без фильтров",waiting:"Ожидается звук",suspended:"AudioContext приостановлен",error:"Ошибка подключения"};
   $("status").textContent=busy?"Выполняется подключение…":states[status.state]||"Неизвестный статус";
   $("dot").className="dot "+(status.state==="active"||status.state==="bypass"?"active":status.state==="error"?"error":status.state==="idle"?"":"waiting");
   const connected=status.tabId!=null,other=connected&&target!=null&&status.tabId!==target;
   if(studio)$("start").disabled=true;
   else $("start").disabled=busy||!target||connected;
   $("stop").disabled=busy||(!connected&&status.state!=="error");
   const d=status.diagnostics;
   $("detail").textContent=failure||status.error||(other?"Захватывается другая вкладка. Остановите её перед подключением.":status.state==="idle"?(studio?"Для запуска откройте значок расширения на нужной вкладке.":target?"Запустите трек и подключите DSP.":"Откройте обычную веб-страницу."):(status.message||"")+(d?.style?" · "+({study:"Study Beats",vinyl:"Dusty Vinyl",rainy:"Rainy Night"}[d.style]||d.style):""));
   if(d && d.effect!==settings.effect) $("detail").textContent += " · ВНИМАНИЕ: DSP получил другой пресет: "+d.effect;
   if(d?.kickRoute) $("detail").textContent += " · Hardstyle: "+(d.kickRoute==="worklet"?(d.kickSample?"ArcTis "+d.kickMode+" · доступно: "+d.kickAvailable.join(", "):d.kickState==="loading"?"Загрузка ArcTis…":"ArcTis недоступен · исходные удары"):"резервный DSP")+(Number.isFinite(d.kickHits)?" · обнаружено ударов: "+d.kickHits:"");
   if(d?.kickAnalysis&&settings.effect==="hardstyle") $("detail").textContent += " · Фаза: "+({intro:"вступление",build:"разгон",drop:"дроп",breakdown:"пауза"}[d.kickAnalysis.section]||"анализ")+" · Дропов: "+d.kickAnalysis.dropId+(Number.isFinite(d.kickAnalysis.bpm)?" · вход ≈ "+Math.round(d.kickAnalysis.bpm)+" BPM":" · анализ BPM");
   if(d&&Number.isFinite(d.masterGain)) $("detail").textContent += " · Выходной усилитель: "+Math.round(d.masterGain*100)+"%";
   meter("inputMeter","inDb",d?.input);meter("outputMeter","outDb",d?.output);
   const r=rateStatus?.effect===settings.effect?rateStatus:null;
   const desired=settings.effect==="hardstyle"&&settings.hardstyleAuto&&r?.adaptive&&Number.isFinite(r.requested)?r.requested:playback(settings).rate;
   const actual=r?.playing&&Number.isFinite(r.actual)?r.actual.toFixed(2)+"×":"—";
   const tempo=Number.isFinite(r?.observed)?" · ход трека ≈ "+r.observed.toFixed(2)+"×":"";
   const mismatch=r&&Number.isFinite(r.requested)&&Math.abs(r.requested-desired)>.001;
   const warning=mismatch?" · Старая таблица скорости: Ctrl+Shift+R":r?.playing&&Number.isFinite(r.actual)&&Math.abs(r.actual-desired)>.025?" · Скорость не применена":"";
   $("rateStatus").textContent=rateFailure||("Скорость: цель "+desired.toFixed(2)+"× · плеер "+actual+tempo+(r?.playing?"":r?" · ожидание воспроизведения":" · нет данных от плеера")+warning);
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
   if(polling||busy)return;polling=true;
   try{const r=await request("STATUS",{tabId:target??status.tabId});if(r?.status){status=r.status;rateStatus=r.rate||null;if(rateStatus)rateFailure="";}else if(!r?.ok)status={state:"error",error:r?.error||"Нет ответа от фонового процесса"}}
   catch(e){status={state:"error",error:e.message}}
   finally{polling=false;paintStatus()}
 }
 for(const b of buttons)b.addEventListener("click",()=>save({effect:b.dataset.effect}));
 for(const [id,key,mult,out,suffix] of [["hardstyleStrength","hardstyleStrength",100,"hardstyleStrengthValue","%"],["bassStrength","bassStrength",100,"bassStrengthValue","%"],["tabVolume","tabVolume",100,"tabVolumeValue","%"],["intensity","intensity",100,"intensityValue","%"],["ambience","ambience",100,"ambienceValue","%"],["orbit","orbitPeriod",1,"orbitValue"," с"],["manualRate","manualRate",1,"manualValue","×"]]){
   $(id).addEventListener("input",()=>{$(out).value=(id==="manualRate"?Number($(id).value).toFixed(2):$(id).value)+suffix});
   $(id).addEventListener("change",()=>save({[key]:Number($(id).value)/mult}));
 }
 $("hardstyleAuto").onchange=()=>save({hardstyleAuto:$("hardstyleAuto").checked});
 $("hardstyleKick").onchange=()=>save({hardstyleKick:$("hardstyleKick").value});
 $("lofiStyle").onchange=()=>save({lofiStyle:$("lofiStyle").value});$("manualPitch").onchange=()=>save({manualPitch:$("manualPitch").checked});
 $("studio")?.addEventListener("click",()=>chrome.runtime.openOptionsPage());
 $("start").onclick=async()=>{
   if(studio||busy||target==null)return;busy=true;failure="";paintStatus();
   try{await writeQueue;const r=await request("START",{tabId:target});if(r?.status)status=r.status;if(!r?.ok)throw Error(r?.error||"Не удалось подключиться")}
   catch(e){failure=e.message;status={state:"error",error:e.message,tabId:null}}
   finally{busy=false;paintStatus();void poll()}
 };
 $("stop").onclick=async()=>{if(busy)return;busy=true;failure="";paintStatus();try{const r=await request("STOP");if(!r?.ok)throw Error(r?.error||"Ошибка отключения");status=r.status}catch(e){failure=e.message}finally{busy=false;paintStatus();void poll()}};
 chrome.storage.onChanged.addListener((changes,area)=>{if(area==="local"&&changes[KEY]&&!pendingWrites)void refreshSettings().catch(e=>{failure=e.message;paintStatus()})});
 (async()=>{
   try{await refreshSettings();if(!studio){const [tab]=await chrome.tabs.query({active:true,currentWindow:true});if(isMusic(tab?.url))target=tab.id;}}
   catch(e){failure=e.message}
   paintSettings();paintStatus();await poll();void syncRate();setInterval(poll,650);
 })();
})();

