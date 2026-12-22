(() => {
 "use strict";
 const rate=44100,length=rate*3,base={intensity:1,ambience:0};
 function rms(a,from,to){let sum=0;for(let i=from;i<to;i++)sum+=a[i]*a[i];return Math.sqrt(sum/Math.max(1,to-from))}
 function amplitude(a,hz,from,to){let re=0,im=0;for(let i=from;i<to;i++){const angle=2*Math.PI*hz*i/rate;re+=a[i]*Math.cos(angle);im+=a[i]*Math.sin(angle)}return 2*Math.hypot(re,im)/(to-from)}
 async function render(settings,pulse=false){
   const ctx=new OfflineAudioContext(2,length,rate),src=ctx.createBufferSource(),buf=ctx.createBuffer(2,length,rate);
   for(let c=0;c<2;c++){const a=buf.getChannelData(c);for(let n=0;n<a.length;n++){
     const t=n/rate;
     a[n]=pulse?(t<.65?.09*Math.sin(2*Math.PI*800*t)*Math.sin(Math.PI*t/.65):0):.075*Math.sin(2*Math.PI*100*t)+.06*Math.sin(2*Math.PI*1000*t)+.05*Math.sin(2*Math.PI*9000*t);
   }}
   src.buffer=buf;const dsp=YMDSP.create(ctx,src);dsp.apply({...base,...settings});src.start();const rendered=await ctx.startRendering();dsp.dispose();return [rendered.getChannelData(0),rendered.getChannelData(1)];
 }
 async function run(){
   const result=[];
   const check=(name,ok,details)=>result.push({name,ok:!!ok,details});
   const original=await render({effect:"off"}),tel=await render({effect:"telephone"}),bass=await render({effect:"bass",intensity:.8}),lofi=await render({effect:"lofi",lofiStyle:"vinyl"}),spatial=await render({effect:"spatial",orbitPeriod:3}),slow=await render({effect:"slowed"},true);
   const from=rate,to=rate*2,amp=(a,f)=>amplitude(a[0],f,from,to);
   const dry=amp(original,100);
   check("Оригинал: прозрачный маршрут",Math.abs(dry-.075)<.005,"100 Hz: "+dry.toFixed(4));
   const native=YMSettings.playback({effect:"nightcore"});
   check("Nightcore: конфигурация скорости",native.rate===1.3&&!native.pitch,"1.30×, сохранение высоты отключено; живой плеер не проверен");
   check("Телефон: бас и верх отрезаны",amp(tel,100)<amp(original,100)*.3&&amp(tel,9000)<amp(original,9000)*.35&&amp(tel,1000)>.005,"100 Hz: "+amp(tel,100).toFixed(4)+"; 9 kHz: "+amp(tel,9000).toFixed(4));
   const bassRatio=(amp(bass,100)/amp(bass,1000))/(amp(original,100)/amp(original,1000));
   const absoluteBass=amp(bass,100)/amp(original,100);
   check("Bass Boost: усиление низа, не только ослабление середины",bassRatio>2&&absoluteBass>1.4,"100 Hz: "+absoluteBass.toFixed(2)+"×; низ/середина: "+bassRatio.toFixed(2)+"×");
   const slowNative=YMSettings.playback({effect:"slowed"});
   check("Slowed: конфигурация скорости",slowNative.rate===.8&&!slowNative.pitch,"0.80×; живой плеер проверяется отдельно");
   const lofiRatio=amp(lofi,9000)/amp(original,9000);
   check("Lo-Fi: ослабление верхних частот",lofiRatio<.65,"9 kHz: "+lofiRatio.toFixed(2)+"×");
   const tail=rms(slow[0],Math.round(rate*1.1),Math.round(rate*1.6));
   check("Slowed: хвост реверберации",tail>.00005,"RMS после окончания тестового сигнала: "+tail.toFixed(6));
   const diff1=rms(spatial[0],rate/2,rate)-rms(spatial[1],rate/2,rate),diff2=rms(spatial[0],2*rate,2.5*rate)-rms(spatial[1],2*rate,2.5*rate);
   check("8D: смена стороны стереопанорамы",diff1*diff2<0&&Math.abs(diff1)>.006&&Math.abs(diff2)>.006,"Разница каналов: "+diff1.toFixed(4)+" / "+diff2.toFixed(4));
   return result;
 }
 globalThis.YMSelftest={run};
 const button=document.getElementById("selftest"),output=document.getElementById("selftestResults");
 if(button&&output)button.addEventListener("click",async()=>{
   button.disabled=true;output.textContent="Рендерим тестовый сигнал локально…";
   try{const results=await run();output.replaceChildren();for(const t of results){const row=document.createElement("div");row.className="testrow";const name=document.createElement("strong"),d=document.createElement("small");name.textContent=(t.ok?"✓ ":"✕ ")+t.name;name.className=t.ok?"success":"failure";d.textContent=t.details;row.append(name,d);output.append(row)}}
   catch(e){output.textContent="Ошибка самотеста: "+e.message}finally{button.disabled=false}
 });
})();
