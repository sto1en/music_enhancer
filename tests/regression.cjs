"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const root=path.join(__dirname,"..");
let count=0;
function check(name,fn){return Promise.resolve().then(fn).then(()=>{count++;console.log("PASS",name)},e=>{console.error("FAIL",name,e);process.exitCode=1;throw e})}
function load(w,file){vm.runInContext(fs.readFileSync(path.join(root,file),"utf8"),w,{filename:file})}
function sandbox(extra={}){const w=vm.createContext({console,URL,setTimeout,clearTimeout,setInterval,clearInterval,...extra});load(w,"settings.js");return w}
class Param{constructor(v=0){this.value=v}cancelScheduledValues(){}setTargetAtTime(v){this.value=v}}
class AudioNode{
 constructor(ctx,type){this.kind=type;this.ctx=ctx;this.edges=[];this.fftSize=2048;for(const k of ["gain","frequency","Q","pan","threshold","ratio","attack","release","knee"])this[k]=new Param();ctx.nodes.push(this)}
 connect(x){this.edges.push(x);return x}disconnect(){this.edges=[]}start(){this.started=true}stop(){this.stopped=true}getFloatTimeDomainData(a){a.fill(this===this.ctx.analysers[0]?this.ctx.inputValue:this.ctx.outputValue)}
 getFloatFrequencyData(a){a.fill(-120);const gain=this===this.ctx.analysers[0]?0:(this.ctx.testBassDelta||0);a[5]=-30+gain;a[40]=-30}
}
class AudioContext{
 constructor(){this.sampleRate=44100;this.state="running";this.currentTime=1;this.nodes=[];this.analysers=[];this.destination=new AudioNode(this,"destination");this.inputValue=0;this.outputValue=0}
 createAnalyser(){const n=new AudioNode(this,"Analyser");this.analysers.push(n);return n}
 createBuffer(c,n){const arrays=Array.from({length:c},()=>new Float32Array(n));return{getChannelData:i=>arrays[i]}}
 createMediaStreamSource(){return new AudioNode(this,"MediaStreamSource")}
 resume(){this.state="running";return Promise.resolve()}close(){this.state="closed";return Promise.resolve()}
}
for(const type of ["Gain","BiquadFilter","WaveShaper","DynamicsCompressor","Convolver","StereoPanner","Oscillator","BufferSource"])AudioContext.prototype["create"+type]=function(){return new AudioNode(this,type)};
function reachable(from,to,visited=new Set()){if(from===to)return true;if(visited.has(from))return false;visited.add(from);return !!from.edges?.some(n=>reachable(n,to,visited))}
const run=async()=>{
 const w=sandbox();load(w,"dsp-engine.js");
 const S=w.YMSettings,D=w.YMDSP;
 const {HardstyleKick,HardstyleAnalysis,DropHitGate}=require("../hardstyle-kick.js");
 await check("Hardstyle detects build, drop and breakdown without retriggering sustained energy",()=>{
   const detector=new HardstyleAnalysis(1000);
   const feed=(seconds,energy,bass)=>{for(let n=0;n<seconds*1000;n++)detector.sample(energy,bass);};
   feed(3,.03,.008);assert.equal(detector.report().section,"intro");
   feed(1,.045,.012);assert.equal(detector.report().section,"build");
   feed(.4,.22,.13);assert.equal(detector.report().section,"drop");assert.equal(detector.report().dropId,1);
   feed(3,.22,.13);assert.equal(detector.report().dropId,1);
   feed(1,.015,.003);assert.equal(detector.report().section,"breakdown");
   feed(2,.035,.01);feed(.5,.3,.2);assert.equal(detector.report().dropId,2);
   feed(1,0,0);assert.equal(detector.report().section,"breakdown");assert.equal(detector.report().dropId,2);
   detector.reset();assert.equal(detector.report().dropId,0);
 });
 await check("Hardstyle BPM estimator and target speed use measured source events",()=>{
   const detector=new HardstyleAnalysis(1000);
   for(let j=0;j<12;j++)detector.onset(j*480);
   assert.ok(Math.abs(detector.report().bpm-125)<.01);
   assert.equal(detector.report().confidence,1);
   assert.equal(S.hardstyleTempo(125,1),1.24);
   assert.equal(S.hardstyleTempo(155,1.15),1.15);
   assert.equal(S.hardstyleTempo(95,1.5),1.55);
   assert.equal(S.hardstyleTempo(null,1),null);
 });
 await check("Drop timing accepts existing on-grid hits and never double-triggers a recent drop anchor",()=>{
   const gate=new DropHitGate(1000);
   assert.equal(gate.accept(1000,false,false),true);
   gate.drop(1070);
   assert.equal(gate.accept(1100,true,true),false);
   assert.equal(gate.accept(1230,true,true),false);
   assert.equal(gate.accept(1390,true,true),true);
   assert.equal(gate.accept(1550,true,true),false);
   assert.equal(gate.accept(1775,true,true),true);
   assert.equal(gate.accept(2450,true,true),true);
   gate.reset();assert.equal(gate.accept(4000,true,true),true);
 });
 await check("Independent kick strength clamps and zero strength preserves original samples",()=>{
   const p=new HardstyleKick(48000,new Float32Array(400).fill(.25));
   p.setStrength(-1);assert.equal(p.strength,0);
   for(const x of [-1,-.4,0,.4,1])assert.deepEqual(p.sample(x,-x,1),[x,-x]);
   p.setStrength(3);assert.equal(p.strength,2);
   assert.equal(S.normalize({hardstyleStrength:2.5}).hardstyleStrength,2);
   assert.equal(S.normalize({hardstyleStrength:0}).hardstyleStrength,0);
   assert.equal(S.normalize().hardstyleStrength,1);
 });
 await check("Hardstyle processor preserves silence and exact zero-intensity bypass",()=>{
   const p=new HardstyleKick(48000);
   for(let j=0;j<1000;j++)assert.deepEqual(p.sample(0,0,1),[0,0]);
   for(const x of [-1,-.2,0,.2,1])assert.deepEqual(p.sample(x,-x,0),[x,-x]);
 });
 await check("Hardstyle source-only fallback strengthens a transient without independent output",()=>{
   for(const rate of [44100,48000,96000]){
     const p=new HardstyleKick(rate);let dry=0,wet=0;
     for(let j=0;j<rate*.12;j++){const x=.08*Math.sin(2*Math.PI*75*j/rate)*Math.exp(-j/(rate*.035));const y=p.sample(x,x,1)[0];dry+=x*x;wet+=y*y;assert.ok(Number.isFinite(y)&&Math.abs(y)<=1)}
     assert.ok(wet>dry*1.1);for(let j=0;j<rate;j++)assert.equal(p.sample(0,0,1).every(Number.isFinite),true);
   }
 });
 await check("Hardstyle processor retains high-frequency detail and bounds extreme input",()=>{
   const p=new HardstyleKick(48000);let dry=0,wet=0;
   for(let j=0;j<4800;j++){const x=.1*Math.sin(2*Math.PI*5000*j/48000),y=p.sample(x,-x,1);assert.ok(Math.abs(y[0]+y[1])<1e-8);dry+=x*x;wet+=y[0]*y[0]}
   assert.ok(wet/dry>.5&&wet/dry<1.6);
   for(let j=0;j<4800;j++)assert.ok(p.sample(j%2?1:-1,1,1).every(x=>Number.isFinite(x)&&Math.abs(x)<=1));
 });
 await check("ArcTis modes use only requested loaded one-shots",()=>{
   const p=new HardstyleKick(48000),a=new Float32Array([.1]),b=new Float32Array([.2]);p.setSamples({"9":a,"20":b});
   assert.equal(p.chooseShot(),b);p.setMode("9");assert.equal(p.chooseShot(),a);
   p.setMode("random");for(let j=0;j<20;j++)assert.ok([a,b].includes(p.chooseShot()));
   p.setSamples({"9":a});p.setMode("20");assert.equal(p.chooseShot(),null);
   p.setMode("random");assert.equal(p.chooseShot(),a);
   assert.equal(S.normalize({hardstyleKick:"bogus"}).hardstyleKick,"20");
   assert.equal(S.normalize({hardstyleKick:"9"}).hardstyleKick,"9");
 });
 await check("Hardstyle one-shot plays only from source attacks, ducks bass, stops on silence and bypass",()=>{
   const rate=48000,fixture=new Float32Array(5000).fill(.25),p=new HardstyleKick(rate,fixture);
   for(let j=0;j<5000;j++)assert.deepEqual(p.sample(0,0,1),[0,0]);
   assert.equal(p.hitCount,0);let detected=false,ducked=false;
   for(let j=0;j<rate*.18;j++){const x=.002+(.13*Math.sin(2*Math.PI*75*j/rate)*Math.exp(-j/(rate*.020)));p.sample(x,x,1);if(p.pos>=0)detected=true;if(p.duck>.25)ducked=true}
   assert.equal(p.hitCount,1);assert.ok(detected&&ducked);assert.equal(p.pos,-1);
   const q=new HardstyleKick(rate,fixture);for(let j=0;j<rate*.025;j++)q.sample(.13*Math.sin(2*Math.PI*75*j/rate),.1,1);
   assert.ok(q.pos>=0);assert.deepEqual(q.sample(.1,.1,0),[.1,.1]);assert.equal(q.pos,-1);
   const r=new HardstyleKick(rate,fixture);for(let j=0;j<rate*.02;j++)r.sample(.13*Math.sin(2*Math.PI*75*j/rate),.1,1);
   for(let j=0;j<rate*.04;j++)r.sample(0,0,1);assert.equal(r.pos,-1);
 });
 await check("Hardstyle profile avoids attack-crushing wideband compressor",()=>{const p=D.profileParameters({effect:"hardstyle",intensity:1});assert.equal(p.kick,1);assert.equal(p.comp,0);assert.equal(p.drive,0);assert.ok(p.preamp>.8);assert.equal(D.profileParameters({effect:"hardstyle",intensity:0}).kick,0)});

 await check("Fixed profile speeds",()=>{for(const [effect,rate,pitch] of [["off",1,true],["nightcore",1.3,false],["slowed",.8,false],["lofi",1,true],["bass",1,true],["spatial",1,true],["hardstyle",1.15,true]]){const p=S.playback({effect,manualRate:1.75});assert.equal(p.rate,rate);assert.equal(p.pitch,pitch)}});
 await check("Invalid profile and non-finite settings sanitized",()=>{assert.equal(S.normalize({effect:"not-a-profile"}).effect,"off");assert.equal(S.normalize({intensity:NaN}).intensity,.8);assert.equal(S.normalize({orbitPeriod:999}).orbitPeriod,14);assert.equal(S.isMusic("https://example.com/"),true);assert.equal(S.isMusic("edge://settings/"),false)});
 await check("Phone has strongly audible target filter",()=>{const p=D.profileParameters({effect:"telephone"});assert.equal(p.hp,480);assert.equal(p.lp,2800);assert.equal(p.bypass,false)});
 await check("Five profiles have explicit distinct settings",()=>{assert.equal(D.profileParameters({effect:"nightcore"}).bypass,true);assert.ok(D.profileParameters({effect:"slowed"}).wet>.3);assert.ok(D.profileParameters({effect:"bass"}).low>7);assert.ok(D.profileParameters({effect:"spatial"}).pan>.5);assert.ok(D.profileParameters({effect:"lofi"}).lp<12000)});
 await check("Zero intensity is bypass in all DSP profiles",()=>{for(const effect of ["telephone","slowed","lofi","bass","spatial"])assert.equal(D.profileParameters({effect,intensity:0}).bypass,true)});
 const ctx=new AudioContext(),source=ctx.createMediaStreamSource(),dsp=D.create(ctx,source);
 await check("Both meters are on the connected output path",()=>{assert.ok(reachable(source,ctx.analysers[0]));assert.ok(reachable(ctx.analysers[0],ctx.analysers[1]));assert.ok(reachable(ctx.analysers[1],ctx.destination))});
 await check("Silence reports no input/output signal",()=>{const d=dsp.tick();assert.equal(d.hasSignal,false);assert.equal(d.outputSignal,false);assert.equal(d.noiseActive,false)});
 await check("Signal meters read real analyser values rather than configured flags",()=>{ctx.inputValue=.1;ctx.outputValue=.05;let d=dsp.tick();assert.ok(d.hasSignal&&d.outputSignal);assert.ok(d.input.db>-21&&d.input.db<-19);ctx.outputValue=0;assert.equal(dsp.tick().outputSignal,false)});
 await check("Bass: dedicated shelf/peaking controls, no extra compressor, measured spectral delta",()=>{
   const p=D.profileParameters({effect:"bass",intensity:.8});assert.ok(p.low>=12&&p.lowHz===190&&p.midHz===115&&p.mid>3&&p.comp===0);
   ctx.testBassDelta=8;ctx.inputValue=.1;ctx.outputValue=.1;dsp.apply({effect:"bass"});assert.ok(Math.abs(dsp.tick().bassDeltaDb-8)<.01);
   const filters=ctx.nodes.filter(n=>n.kind==="BiquadFilter");
   assert.equal(filters.find(n=>n.type==="lowshelf").frequency.value,190);
   assert.equal(filters.find(n=>n.type==="peaking").frequency.value,115);
   dsp.apply({effect:"lofi"});assert.equal(filters.find(n=>n.type==="lowshelf").frequency.value,105);
   assert.equal(filters.find(n=>n.type==="peaking").frequency.value,1200);assert.equal(dsp.tick().bassDeltaDb,null);
 });
 await check("Bass control preserves baseline and scales",()=>{const p=x=>D.profileParameters({effect:"bass",bassStrength:x});assert.equal(p(1).low,14.4);assert.ok(p(3).low>p(1).low);assert.equal(p(0).bypass,true)});
 await check("Master volume works without retuning or disconnecting",()=>{dsp.apply({effect:"spatial"});const rev=dsp.tick().revision;const master=ctx.nodes.find(n=>n.kind==="Gain"&&n.edges.includes(ctx.destination));for(const v of [0,.5,1,1.5]){dsp.apply({effect:"spatial",tabVolume:v});assert.equal(master.gain.value,v);assert.equal(dsp.tick().revision,rev);assert.ok(reachable(source,ctx.destination))}});
 await check("Repeated config does not rebuild or retune graph",()=>{dsp.apply({effect:"bass"});const rev=dsp.tick().revision,n=ctx.nodes.length;dsp.apply({effect:"bass"});assert.equal(dsp.tick().revision,rev);assert.equal(ctx.nodes.length,n)});
 await check("Lo-Fi ambience is gated and stops after leaving preset",()=>{ctx.inputValue=.1;dsp.apply({effect:"lofi",lofiStyle:"rainy",ambience:.5});assert.equal(dsp.tick().noiseActive,true);dsp.apply({effect:"bass"});assert.equal(dsp.tick().noiseActive,false);assert.ok(ctx.nodes.filter(n=>n.kind==="BufferSource").every(n=>n.stopped));dsp.apply({effect:"lofi",lofiStyle:"study",ambience:1});assert.equal(dsp.tick().noiseActive,false)});
 await check("Noise silences after music stops",()=>{dsp.apply({effect:"lofi",lofiStyle:"vinyl",ambience:1});ctx.inputValue=.2;ctx.currentTime=10;assert.ok(dsp.tick().noiseActive);ctx.currentTime=11;ctx.inputValue=0;assert.equal(dsp.tick().noiseActive,false)});
 await check("Random Lo-Fi advances without recreating capture",()=>{ctx.currentTime=20;dsp.apply({effect:"lofi",lofiStyle:"random"});const prev=dsp.tick().style;ctx.currentTime=60;assert.notEqual(dsp.tick().style,prev)});
 await check("All preset transitions keep original graph and no exceptions",()=>{for(let k=0;k<6;k++)for(const effect of Object.keys(S.PROFILES)){dsp.apply({effect,lofiStyle:"study"});assert.equal(dsp.tick().effect,effect);assert.ok(reachable(source,ctx.destination))}});
 await check("New styles apply fixed speed and do not enable ambience",()=>{for(const effect of ["hardstyle","phonk","kpop","concert"]){assert.equal(S.playback({effect}).rate,effect==="hardstyle"?1.15:1);assert.equal(S.playback({effect}).pitch,true);dsp.apply({effect,intensity:1});assert.equal(dsp.tick().bypass,false);assert.equal(dsp.tick().noiseActive,false);assert.ok(reachable(source,ctx.destination));dsp.apply({effect,intensity:0});assert.equal(dsp.tick().bypass,true)}});
 await check("Hardstyle fallback is active only in Hardstyle",()=>{dsp.apply({effect:"hardstyle",intensity:1});assert.equal(dsp.tick().kickRoute,"native");dsp.apply({effect:"nightcore"});assert.equal(dsp.tick().kickRoute,null);assert.equal(dsp.tick().bypass,true)});
 await check("Hardstyle worklet route switches cleanly and falls back on processor failure",()=>{
   class Worklet extends AudioNode{constructor(ctx,name){super(ctx,name);this.parameters=new Map([["intensity",new Param()]])}}
   const ws=sandbox({AudioWorkletNode:Worklet});load(ws,"dsp-engine.js");
   const c=new AudioContext(),s=c.createMediaStreamSource(),d=ws.YMDSP.create(c,s);
   const node=c.nodes.find(n=>n.kind==="me-hardstyle-kick"),wet=node.edges[0];
   d.apply({effect:"hardstyle",intensity:1});assert.equal(wet.gain.value,1);assert.equal(node.parameters.get("intensity").value,1);assert.equal(d.tick().kickRoute,"worklet");
   d.apply({effect:"slowed"});assert.equal(wet.gain.value,0);assert.equal(node.parameters.get("intensity").value,0);assert.equal(d.tick().kickRoute,null);
   d.apply({effect:"hardstyle",intensity:.5});node.onprocessorerror();assert.equal(wet.gain.value,0);assert.equal(d.tick().kickRoute,"native");assert.ok(reachable(s,c.destination));d.dispose();
 });
 await check("Worklet registers real processor and renders source samples",()=>{
   let Processor;
   const vmw=vm.createContext({sampleRate:48000,AudioWorkletProcessor:class{},registerProcessor:(name,p)=>{assert.equal(name,"me-hardstyle-kick");Processor=p}});
   load(vmw,"hardstyle-kick.js");
   const p=new Processor(),src=[new Float32Array(128).fill(.05)],dst=[new Float32Array(128),new Float32Array(128)];
   assert.equal(p.process([src],[dst],{intensity:[0]}),true);assert.deepEqual(dst[0],src[0]);assert.deepEqual(dst[1],src[0]);
   p.process([src],[dst],{intensity:[1]});assert.ok(dst[0].some((v,j)=>Math.abs(v-src[0][j])>.01));assert.deepEqual(dst[0],dst[1]);
 });
 await check("ArcTis downloads only on Hardstyle, decodes and passes correct sample bank to worklet",async()=>{
   let handler,worklet,downloads=[];
   const track={readyState:"live",stop(){this.readyState="ended"},addEventListener(){}};
   class Context extends AudioContext{
     constructor(){super();this.audioWorklet={addModule:async()=>{}}}
     async decodeAudioData(){
       const values=new Float32Array(68000);values.fill(.4,100,17000);
       return {sampleRate:44100,getChannelData:()=>values};
     }
   }
   class Worklet extends AudioNode{
      constructor(ctx,name){super(ctx,name);this.parameters=new Map([["intensity",new Param()]]);this.messages=[];this.port={postMessage:m=>this.messages.push(m)};worklet=this}
   }
   const ws=sandbox({AudioContext:Context,AudioWorkletNode:Worklet,AbortController,fetch:async(url,options)=>{downloads.push([url,options.credentials]);return {ok:true,arrayBuffer:async()=>new ArrayBuffer(16)}},
     navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[track],getAudioTracks:()=>[track]})}},
     chrome:{runtime:{id:"ext",getURL:p=>p,onMessage:{addListener:fn=>handler=fn}}},setInterval:()=>1,clearInterval(){}});
   load(ws,"dsp-engine.js");load(ws,"offscreen.js");
   const send=(type,data={})=>new Promise(resolve=>handler({target:"YM_OFFSCREEN",type,...data},{id:"ext"},resolve));
   await send("START",{tabId:1,streamId:"mock",settings:{effect:"bass"}});assert.equal(downloads.length,0);
   await send("CONFIG",{settings:{effect:"hardstyle",hardstyleKick:"9"}});
   await new Promise(r=>setTimeout(r,10));
   assert.equal(downloads.length,2);assert.ok(downloads.every(([url,cred])=>url.startsWith("https://cdn.freesound.org/previews/")&&cred==="omit"));
   assert.ok(worklet.messages.some(m=>m.type==="mode"&&m.mode==="9"));
   const samples=worklet.messages.filter(m=>m.type==="samples").at(-1).samples;
   assert.ok(samples["9"].length>15000&&samples["9"].length<17000&&samples["20"].length>15000);
   assert.equal(samples["9"].at(-1),0);
   const r=await send("STATUS");assert.equal(r.status.diagnostics.kickSample,true);
   await send("CONFIG",{settings:{effect:"hardstyle",hardstyleKick:"20"}});assert.equal(downloads.length,2);
   await send("STOP");
 });
 await check("EQ defaults and clamps invalid bands",()=>{assert.equal(S.normalize().eqEnabled,false);assert.equal(S.normalize().eqBands.length,10);assert.equal(S.normalize({eqBands:[99,-99,NaN]}).eqBands.join(","),"12,-12,0,0,0,0,0,0,0,0")});
 await check("EQ independent of preset and bypass restored",()=>{dsp.apply({effect:"nightcore",eqEnabled:true,eqBands:[6]});assert.equal(dsp.tick().bypass,false);assert.equal(ctx.nodes.filter(n=>n.type==="peaking").at(-10).gain.value,6);assert.equal(S.playback({effect:"nightcore",eqEnabled:true}).rate,1.3);dsp.apply({effect:"nightcore",eqEnabled:false,eqBands:[6]});assert.equal(dsp.tick().bypass,true);assert.ok(reachable(source,ctx.destination))});
 await check("Disposal disconnects and stops all source nodes",()=>{dsp.dispose();assert.equal(source.edges.length,0);assert.ok(ctx.nodes.filter(n=>n.started).every(n=>n.stopped));assert.equal(dsp.tick(),null)});
 // MAIN world: native player mock tests detached elements without createMediaElementSource.
 const events={};const main=sandbox({document:{querySelectorAll:()=>[],addEventListener(){}},location:{origin:"https://music.yandex.ru"},setInterval:()=>1,performance:{now:()=>1000}});
 vm.runInContext(`window=globalThis;window.addEventListener=(type,fn)=>window.handler=fn;window.postMessage=()=>{};class Media{constructor(){this.r=1;this.d=1;this.paused=true;this.preservesPitch=true;this.events={};this.currentTime=0}addEventListener(name,fn){this.events[name]=fn}get playbackRate(){return this.r}set playbackRate(v){this.r=v}get defaultPlaybackRate(){return this.d}set defaultPlaybackRate(v){this.d=v}play(){this.paused=false;return Promise.resolve()}};HTMLMediaElement=Media;Audio=Media;`,main);
 load(main,"main-world.js");
 await check("Detached media Nightcore → Bass resets speed and pitch",async()=>{const r=await vm.runInContext(`(async()=>{const el=new HTMLMediaElement();await el.play();const send=c=>handler({source:window,data:{type:"YM_V5_RATE_SETTINGS",config:c}});send({effect:"nightcore"});const a=[el.playbackRate,el.preservesPitch];el.playbackRate=1;send({effect:"bass"});const b=[el.playbackRate,el.preservesPitch];send({effect:"off"});el.playbackRate=1.1;return [a,b,el.playbackRate]})()`,main);assert.deepEqual(JSON.parse(JSON.stringify(r)),[[1.3,false],[1,true],1.1])});
 await check("Hardstyle tempo persists against player resets and does not leak to other presets",async()=>{
   const r=await vm.runInContext(`(async()=>{const el=new HTMLMediaElement();await el.play();const send=c=>handler({source:window,data:{type:"YM_V5_RATE_SETTINGS",config:c}});send({effect:"hardstyle"});el.playbackRate=1;const a=[el.playbackRate,el.preservesPitch];send({effect:"nightcore"});const b=[el.playbackRate,el.preservesPitch];send({effect:"hardstyle"});const c=[el.playbackRate,el.preservesPitch];send({effect:"bass"});return [a,b,c,[el.playbackRate,el.preservesPitch]]})()`,main);
   assert.deepEqual(JSON.parse(JSON.stringify(r)),[[1.15,true],[1.3,false],[1.15,true],[1,true]]);
 });
 await check("Adaptive Hardstyle speed is transient and resets when disabled",async()=>{
   const r=await vm.runInContext(`(async()=>{const el=new HTMLMediaElement();await el.play();const c=window.__YM_RATE_CONTROL_V501__;c.configure({effect:"hardstyle"});const a=c.setHardstyleRate(1.24);el.playbackRate=1;const held=el.playbackRate;c.configure({effect:"hardstyle",hardstyleAuto:false});const b=el.playbackRate;c.configure({effect:"nightcore"});return [a.requested,a.adaptive,held,b,el.playbackRate]})()`,main);
   assert.deepEqual(JSON.parse(JSON.stringify(r)),[1.24,true,1.24,1.15,1.3]);
 });
 await check("Direct MAIN configure sees new detached Audio and maintains Slowed rate after site reset",async()=>{
   const r=await vm.runInContext(`(async()=>{const el=new Audio();await el.play();const c=window.__YM_RATE_CONTROL_V501__;c.configure({effect:"slowed"});el.playbackRate=1;el.events.ratechange();const status=c.configure({effect:"slowed"});return [el.playbackRate,el.preservesPitch,status.actual,status.requested,status.playing]})()`,main);
   assert.deepEqual(JSON.parse(JSON.stringify(r)),[.8,false,.8,.8,true]);
 });
 await check("Direct configuration never claims that an unobserved speed is measured",()=>{
   const blank=sandbox({document:{querySelectorAll:()=>[],addEventListener(){}},setInterval:()=>1});
   vm.runInContext('window=globalThis;window.addEventListener=()=>{};window.postMessage=()=>{};HTMLMediaElement=class {};HTMLMediaElement.prototype.play=function(){}',blank);load(blank,"main-world.js");
   const r=vm.runInContext('window.__YM_RATE_CONTROL_V501__.configure({effect:"nightcore"})',blank);assert.equal(r.requested,1.3);assert.equal(r.actual,null);assert.equal(r.observed,null);assert.equal(r.playing,false);
 });
 // Bridge callback storage transport + rate report, including stale initialization.
 let callback,storageListener,bridgeMessage,heartbeat,sent=[],reported=[];
 const bridge=sandbox({Date:class extends Date{static now(){return 2000}},setInterval:fn=>{heartbeat=fn;return 1},
   chrome:{storage:{local:{get:(key,cb)=>callback=cb},onChanged:{addListener:fn=>storageListener=fn}},
   runtime:{sendMessage:async msg=>{reported.push(msg)}}}});
 vm.runInContext('window=globalThis;window.postMessage=(m)=>sent.push(m);window.addEventListener=(name,fn)=>{if(name==="message"&&!bridgeMessage)bridgeMessage=fn}',Object.assign(bridge,{sent,bridgeMessage:null}));
 load(bridge,"bridge.js");
 await check("Bridge loads saved rate using callback and propagates changed profile",()=>{
   callback({[S.KEY]:{effect:"nightcore"}});assert.equal(sent.at(-1).config.effect,"nightcore");
   storageListener({[S.KEY]:{newValue:{effect:"slowed"}}},"local");assert.equal(sent.at(-1).config.effect,"slowed");
   heartbeat();assert.equal(sent.at(-1).config.effect,"slowed");
 });
 await check("Bridge ignores delayed initial read and duplicate injection",()=>{
   storageListener({[S.KEY]:{newValue:{effect:"bass"}}},"local");
   callback({[S.KEY]:{effect:"slowed"}});assert.equal(sent.at(-1).config.effect,"bass");
   const before=sent.length;load(bridge,"bridge.js");assert.equal(sent.length,before);
 });
 await check("Bridge forwards actual MAIN report separately from settings",()=>{
   vm.runInContext('bridgeMessage({source:window,data:{type:"YM_V5_RATE_STATUS",status:{version:"5.0.1",actual:.8,requested:.8}}})',bridge);
   assert.equal(reported.at(-1).status.actual,.8);
 });
 // Offscreen lifecycle: runtime transport and media track mocks.
 let handler, stream, contexts=[], rejectCapture=false, rejectContext=false, monitorFn=null, now=1000;
 const newStream=()=>{const track={readyState:"live",stop(){this.readyState="ended"},addEventListener(type,fn){this.ended=fn}};return{track,getTracks:()=>[track],getAudioTracks:()=>[track]}};
 const off=sandbox({AudioContext:class extends AudioContext{constructor(){if(rejectContext)throw Error("context denied");super();contexts.push(this)}},Date:class extends Date{static now(){return now}},navigator:{mediaDevices:{getUserMedia:async()=>{if(rejectCapture)throw Error("denied");return stream=newStream()}}},chrome:{runtime:{id:"ext",onMessage:{addListener:fn=>handler=fn}}},setInterval:(fn)=>{monitorFn=fn;return 1},clearInterval(){monitorFn=null}});
 load(off,"dsp-engine.js");load(off,"offscreen.js");
 const send=(type,data={})=>new Promise(resolve=>handler({target:"YM_OFFSCREEN",type,...data},{id:"ext"},resolve));
 await check("Offscreen start returns waiting, never falsely active for zero signal",async()=>{const r=await send("START",{tabId:8,streamId:"token",settings:{effect:"telephone"}});assert.equal(r.ok,true);assert.equal(r.status.state,"waiting");assert.equal(r.status.tabId,8)});
 await check("Duplicate capture cannot replace existing audio session",async()=>{const r=await send("START",{tabId:8,streamId:"token2"});assert.equal(r.ok,false);assert.equal(contexts.length,1);assert.equal(stream.track.readyState,"live")});
 await check("Configure effect when capture exists without restarting stream",async()=>{contexts[0].inputValue=.1;contexts[0].outputValue=.1;const r=await send("CONFIG",{settings:{effect:"bass"}});assert.equal(r.status.state,"active");assert.equal(r.status.effect,"bass");assert.equal(contexts.length,1)});
 await check("Nightcore bypass remains connected with audible input/output",async()=>{const r=await send("CONFIG",{settings:{effect:"nightcore"}});assert.equal(r.status.state,"bypass")});
 await check("Stop releases every track and closes AudioContext",async()=>{const r=await send("STOP");assert.equal(r.status.state,"idle");assert.equal(stream.track.readyState,"ended");assert.equal(contexts[0].state,"closed")});
 await check("Signal with sustained silent output releases capture instead of trapping sound",async()=>{const r=await send("START",{tabId:8,streamId:"token3",settings:{effect:"telephone"}});assert.equal(r.ok,true);const c=contexts.at(-1);c.inputValue=.1;c.outputValue=0;monitorFn();now+=3000;monitorFn();await new Promise(r=>setTimeout(r,5));assert.equal((await send("STATUS")).status.state,"error");assert.equal(stream.track.readyState,"ended");assert.equal(c.state,"closed")});
 await check("AudioContext construction failure immediately releases acquired track",async()=>{rejectContext=true;const r=await send("START",{tabId:8,streamId:"token4"});assert.equal(r.ok,false);assert.equal(stream.track.readyState,"ended");rejectContext=false});
 await check("Capture failure returns error, no active state",async()=>{rejectCapture=true;const r=await send("START",{tabId:8,streamId:"bad"});assert.equal(r.ok,false);assert.equal(r.status.state,"error");assert.equal(r.status.tabId,null)});
 // Worker tests with fake offscreen transport, including queued operations.
 let message,onRemoved,onUpdated,onChanged,doc=false,captured=null,starts=0,stops=0,configs=0,stored={effect:"telephone"},installed=false,legacy=false,injects=0;
 const url=p=>"chrome-extension://ext/"+p;
 const cw=sandbox({clients:{matchAll:async()=>[]},chrome:{runtime:{id:"ext",getURL:url,getContexts:async()=>doc?[{}]:[],onMessage:{addListener:f=>message=f},sendMessage:async msg=>{
   if(msg.type==="STATUS")return{ok:true,status:captured||{state:"idle",tabId:null}};
   if(msg.type==="START"){starts++;captured={state:"waiting",tabId:msg.tabId,effect:msg.settings.effect};return{ok:true,status:captured}}
   if(msg.type==="STOP"){stops++;captured=null;return{ok:true,status:{state:"idle",tabId:null}}}
   if(msg.type==="CONFIG"){configs++;if(captured)captured.effect=msg.settings.effect;return{ok:true,status:captured}}
 }},scripting:{executeScript:async o=>{
   if(o.files){installed=true;injects++;return [{}]}
   if(typeof o.args[0]==="number"||o.args[0]===null)return [{result:{version:"5.0.1",effect:"hardstyle",adaptive:o.args[0]!==null,requested:o.args[0]??1.15,actual:o.args[0]??1.15,playing:true,mediaCount:1}}];
   return [{result:legacy?{oldHook:true}:installed?{status:{version:"5.0.1",effect:o.args[0].effect,actual:o.args[0].effect==="nightcore"?1.3:.8,requested:o.args[0].effect==="nightcore"?1.3:.8,playing:true,mediaCount:1}}:{oldHook:false}}]
 }},offscreen:{createDocument:async()=>{doc=true},closeDocument:async()=>{doc=false;captured=null}},tabs:{get:async id=>({id,url:id===99?"edge://settings/":"https://music.yandex.ru/"}),onRemoved:{addListener:f=>onRemoved=f},onUpdated:{addListener:f=>onUpdated=f}},storage:{local:{get:async()=>({[S.KEY]:stored}),set:async data=>{stored=data[S.KEY];onChanged({[S.KEY]:{newValue:stored}},"local")}},onChanged:{addListener:f=>onChanged=f}},tabCapture:{getCapturedTabs:async()=>[],getMediaStreamId:async()=> "token"}},importScripts:()=>{}});
 load(cw,"service-worker.js");
 const ask=(type,data={},page="popup.html")=>new Promise(resolve=>message({target:"YM_WORKER",type,...data},{id:"ext",url:url(page)},resolve));
 await check("Worker rejects capture from Studio and restricted tab",async()=>{assert.equal((await ask("START",{tabId:1},"studio.html")).ok,false);assert.equal((await ask("START",{tabId:99})).ok,false);assert.equal(starts,0)});
 await check("Worker bootstraps missing MAIN hook and returns actual speed without capture",async()=>{
   stored={effect:"nightcore"};let r=await ask("RATE_SYNC",{tabId:1});assert.equal(r.ok,true);assert.equal(r.rate.actual,1.3);assert.equal(injects,1);assert.equal(starts,0);
   stored={effect:"slowed"};r=await ask("RATE_SYNC",{tabId:1});assert.equal(r.rate.actual,.8);assert.equal(injects,1);
 });
 await check("Worker does not wrap legacy hooks twice; requests refresh",async()=>{legacy=true;const r=await ask("RATE_SYNC",{tabId:1});assert.equal(r.ok,false);assert.match(r.error,/Ctrl[+]Shift[+]R/);assert.equal(injects,1);legacy=false});
 await check("Worker uses active child-frame rate and ignores restricted URL",async()=>{
   const sendReport=(url,actual)=>message({target:"YM_WORKER",type:"RATE_REPORT",status:{version:"5.0.1",effect:"slowed",actual,requested:.8,observed:.8,playing:true,mediaCount:1}},{id:"ext",url,tab:{id:1},frameId:2},()=>{});
   sendReport("https://music.yandex.ru/",.8);sendReport("edge://settings/",3);
   assert.equal((await ask("STATUS",{tabId:1})).rate.actual,.8);
 });
 await check("Worker serializes concurrent Start and reuses same tab stream",async()=>{const [a,b]=await Promise.all([ask("START",{tabId:1}),ask("START",{tabId:1})]);assert.ok(a.ok&&b.ok);assert.equal(starts,1)});
 await check("Worker rejects capturing a second tab without stopping first",async()=>{assert.equal((await ask("START",{tabId:2})).ok,false);assert.equal(stops,0)});
 await check("Unrelated tab closure does not stop capture",async()=>{onRemoved(77);await new Promise(r=>setTimeout(r,5));assert.equal(stops,0)});
 await check("Settings update through worker without restarting capture",async()=>{stored={effect:"lofi"};onChanged({[S.KEY]:{newValue:stored}},"local");await new Promise(r=>setTimeout(r,5));assert.equal(configs,1);assert.equal(starts,1);assert.equal((await ask("STATUS")).status.effect,"lofi")});
 await check("Captured tab navigation away releases capture",async()=>{onUpdated(1,{url:"edge://settings/"});await new Promise(r=>setTimeout(r,5));assert.equal(doc,false);assert.equal(stops,1)});
 await check("Serialized settings patches preserve preset and other controls across popup and studio",async()=>{
   stored={effect:"slowed",tabVolume:1};
   const replies=await Promise.all([ask("SETTINGS_PATCH",{patch:{effect:"bass"}}),ask("SETTINGS_PATCH",{patch:{tabVolume:1.35}},"studio.html"),ask("SETTINGS_PATCH",{patch:{effect:"nightcore"}})]);
   assert.ok(replies.every(r=>r.ok));assert.equal(stored.effect,"nightcore");assert.equal(stored.tabVolume,1.35);
   const result=await ask("SETTINGS_PATCH",{patch:{intensity:.4,unexpected:1}});assert.equal(result.settings.effect,"nightcore");assert.equal(stored.intensity,.4);assert.equal(stored.unexpected,undefined);
 });
 await check("Popup keeps selected preset across a delayed initial read and stale storage event",async()=>{
   let initialResolve, listener, saved={effect:"slowed",tabVolume:1}, reads=0;
   const node=()=>({value:"",hidden:false,disabled:false,checked:false,textContent:"",active:false,
     classList:{toggle(name,active){this.owner.active=active}},setAttribute(){},addEventListener(name,fn){this[name]=fn}});
   const create=()=>{const el=node();el.classList.owner=el;return el};
   const elements=new Map(),buttons=["slowed","bass","nightcore"].map(effect=>Object.assign(create(),{dataset:{effect}}));
   const absent=new Set(["customPresets","extraBass","extraReverb","extraSpatial","eqBands","eqEnabled","eqReset","visualPanel","spectrumCanvas"]);
   const document={body:{classList:{contains:()=>false}},getElementById:id=>{if(absent.has(id))return null;if(!elements.has(id))elements.set(id,create());return elements.get(id)},querySelectorAll:s=>s==="[data-effect]"?buttons:[]};
   const ui=sandbox({document,fetch:async()=>({ok:false}),setInterval:()=>1,
     chrome:{runtime:{getManifest:()=>({version:"5.1.2"}),getURL:p=>p,sendMessage:async msg=>{
       if(msg.type==="SETTINGS_PATCH"){saved=S.normalize({...saved,...msg.patch});return {ok:true,settings:saved}}
       return {ok:true,status:{state:"idle",tabId:null}};
     }},tabs:{query:async()=>[{id:1,url:"https://example.com/"}]},storage:{local:{get:()=>++reads===1?new Promise(r=>{initialResolve=r}):Promise.resolve({[S.KEY]:saved})},onChanged:{addListener:fn=>listener=fn}}}});
   load(ui,"ui.js");
   buttons[1].click();buttons[2].click();
   assert.equal(buttons[2].active,true);
   initialResolve({[S.KEY]:{effect:"slowed"}});
   await new Promise(r=>setTimeout(r,10));
   assert.equal(saved.effect,"nightcore");assert.equal(buttons[2].active,true);
   listener({[S.KEY]:{newValue:{effect:"slowed"}}},"local");
   await new Promise(r=>setTimeout(r,10));
   assert.equal(buttons[2].active,true);
 });
 await check("Worker applies adaptive tempo only to a live Hardstyle capture and holds it between drops",async()=>{
   doc=true;captured={state:"active",tabId:1,effect:"hardstyle"};stored={effect:"hardstyle"};
   message({target:"YM_WORKER",type:"RATE_REPORT",status:{version:"5.0.1",effect:"hardstyle",actual:1.15,requested:1.15,playing:true,mediaCount:1}},{id:"ext",url:"https://example.com/",tab:{id:1},frameId:0},()=>{});
   const analysis={bpm:125,confidence:.95,dropId:1,section:"drop"};
   const r=await ask("HARDSTYLE_ANALYSIS",{tabId:1,analysis},"offscreen.html");
   assert.equal(r.ok,true);assert.equal(r.rate,1.43);
   const next=await ask("HARDSTYLE_ANALYSIS",{tabId:1,analysis:{...analysis,bpm:170}},"offscreen.html");
   assert.equal(next.rate,1.43);
   assert.equal((await ask("HARDSTYLE_ANALYSIS",{tabId:2,analysis},"offscreen.html")).ok,false);
   await ask("STOP");assert.equal(doc,false);
 });
 await check("Stale settings table is not reported as successfully synced",async()=>{stored={effect:"hardstyle"};const r=await ask("RATE_SYNC",{tabId:1});assert.equal(r.ok,false);assert.match(r.error,/Ctrl[+]Shift[+]R/)});
 await check("Updater preserves verified pending state on mismatched reload confirmation",async()=>{
   const elements={};let reloads=0;
   const document={getElementById:id=>elements[id]??=( {textContent:"",disabled:false,addEventListener(name,fn){this[name]=fn}} )};
   const pending={ok:true,online:true,queued:false,state:{version:"5.1.6",lastTest:"PASS",status:"updated on disk (reload pending)",lastUpdate:"new"}};
   const w=sandbox({document,setInterval:()=>1,chrome:{runtime:{getManifest:()=>({version:"5.1.5"}),reload:()=>reloads++,sendNativeMessage:async(host,msg)=>msg.action==="reloaded"?{ok:false,error:"Reload confirmation does not match the verified build"}:pending}}});
   vm.runInContext(fs.readFileSync(path.join(root,"updater-ui.js"),"utf8").replace("__ME_BUILD_AT__","old-build"),w);
   await new Promise(r=>setTimeout(r,5));assert.equal(elements.updateNow.disabled,false);assert.match(elements.updateStatus.textContent,/перезагрузка/);assert.match(elements.updateDetail.textContent,/5.1.5.*5.1.6/);elements.updateNow.click();assert.equal(reloads,1);
 });
 console.log("Total:",count,"passed. Mock integration tests; not a real Edge audio render.");
};
run().catch(()=>process.exitCode=1);

