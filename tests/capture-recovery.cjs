"use strict";
const assert=require("node:assert/strict"),test=require("node:test");
const fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const root=path.join(__dirname,".."),read=f=>fs.readFileSync(path.join(root,f),"utf8");
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}};
const never=()=>new Promise(()=>{});
const tick=()=>new Promise(r=>setImmediate(r));
const ext=p=>"chrome-extension://ext/"+p;
function worker(opts={}){
 let listener,onChanged,doc=!!opts.doc,captures=(opts.captures||[]).slice(),starts=0,stops=0,closes=0,gets=0;
 let snapshot=opts.snapshot||{state:"idle",tabId:null},hanging=new Set(opts.hanging||[]);
 const w=vm.createContext({console,URL,importScripts:()=>{},setTimeout:(fn,ms)=>setTimeout(fn,Math.max(1,Math.min(ms,8))),clearTimeout,
  chrome:{runtime:{id:"ext",getURL:ext,getContexts:async()=>doc?[{}]:[],onMessage:{addListener:f=>listener=f},sendMessage:async msg=>{
   if(msg.type==="START"){starts++;captures=[{tabId:msg.tabId,status:"pending"}];if(hanging.has("START"))return never();captures=[{tabId:msg.tabId,status:"active"}];snapshot={state:"waiting",tabId:msg.tabId};return {ok:true,status:snapshot}}
   if(msg.type==="STOP"){stops++;if(hanging.has("STOP"))return never();snapshot={state:"idle",tabId:null};if(!opts.sticky&&!opts.delayed)captures=[];return {ok:true,status:snapshot}}
   if(hanging.has(msg.type))return never();
   return {ok:true,status:snapshot};
  }},storage:{local:{get:async()=>({ymEnhancerSettingsV5:{effect:"telephone"}})},onChanged:{addListener:f=>onChanged=f}},tabs:{get:async id=>({id,url:"https://example.test/"}),onRemoved:{addListener(){}},onUpdated:{addListener(){}}},
  offscreen:{createDocument:async()=>{doc=true},closeDocument:async()=>{closes++;doc=false;snapshot={state:"idle",tabId:null};if(!opts.sticky&&!opts.delayed)captures=[]}},
  tabCapture:{getMediaStreamId:async()=>"token",getCapturedTabs:async()=>{gets++;if(opts.captureApiFails)return Promise.reject(Error("API unavailable"));if(!doc&&opts.delayed&&gets>=opts.delayed)captures=[];return captures.slice()}}}});
 vm.runInContext(read("settings.js"),w);vm.runInContext(read("service-worker.js"),w);
 const ask=(type,data={})=>{const wait=deferred();listener({target:"YM_WORKER",type,...data},{id:"ext",url:ext("popup.html")},wait.resolve);
  return Promise.race([wait.promise,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error("Worker never replied: "+type)),2000);wait.promise.finally(()=>clearTimeout(timer))})])};
 return {ask,change:()=>onChanged({ymEnhancerSettingsV5:{newValue:{effect:"bass"}}},"local"),hanging,counts:()=>({starts,stops,closes,gets}),captured:()=>captures.slice(),setCaptures:a=>{captures=a}};
}
test("hung STATUS identifies active tab; rejected START never stops it",async()=>{
 const w=worker({doc:true,captures:[{tabId:7,status:"active"}],hanging:["STATUS"]});
 const r=await w.ask("STATUS",{tabId:8});assert.equal(r.status.state,"error");assert.equal(r.status.tabId,7);assert.equal(r.status.needsStop,true);
 assert.equal((await w.ask("START",{tabId:8})).ok,false);
 assert.equal(w.counts().starts,0);assert.equal(w.counts().stops,0);assert.equal(w.counts().closes,0);
});
test("missing offscreen with pending browser capture is not idle",async()=>{
 const w=worker({captures:[{tabId:7,status:"pending"}]});
 const r=await w.ask("STATUS");assert.equal(r.status.tabId,7);assert.equal(r.status.needsStop,true);
 assert.equal((await w.ask("START",{tabId:8})).ok,false);assert.equal(w.counts().starts,0);
});
test("hung STOP falls back to close; confirms release before success",async()=>{
 const w=worker({doc:true,captures:[{tabId:7,status:"active"}],hanging:["STOP"]});
 const r=await w.ask("STOP");assert.equal(r.ok,true);assert.equal(r.status.state,"idle");assert.equal(w.counts().closes,1);
 assert.equal(w.captured().length,0);
});
test("STOP response/close without browser release fails honestly",async()=>{
 const w=worker({doc:true,captures:[{tabId:7,status:"active"}],sticky:true});
 let r=await w.ask("STOP");assert.equal(r.ok,false);assert.equal(r.status.tabId,7);assert.equal(r.status.needsStop,true);
 w.setCaptures([{tabId:7,status:"stopped"}]);r=await w.ask("STOP");assert.equal(r.ok,true);assert.equal(r.status.state,"idle");
});
test("STOP allows short delay for browser registry to release capture",async()=>{
 const w=worker({doc:true,captures:[{tabId:7,status:"active"}],delayed:3});
 const r=await w.ask("STOP");assert.equal(r.ok,true);assert.equal(w.counts().gets,3);assert.equal(w.captured().length,0);
});
test("hung CONFIG cannot block following STOP",async()=>{
 const w=worker({doc:true,captures:[{tabId:7,status:"active"}],hanging:["CONFIG"]});w.change();
 assert.equal((await w.ask("STOP")).ok,true);
});
test("hung START releases pending stream and permits next user START",async()=>{
 const w=worker({hanging:["START"]});let r=await w.ask("START",{tabId:7});assert.equal(r.ok,false);assert.equal(w.captured().length,0);assert.equal(w.counts().closes,1);
 w.hanging.delete("START");r=await w.ask("START",{tabId:8});assert.equal(r.ok,true);assert.equal(r.status.tabId,8);
});
test("unavailable capture registry never reports false idle or successful STOP",async()=>{
 const w=worker({captureApiFails:true});
 assert.equal((await w.ask("STATUS")).status.needsStop,true);
 assert.equal((await w.ask("START",{tabId:8})).ok,false);
 assert.equal((await w.ask("STOP")).ok,false);assert.equal(w.counts().starts,0);
});
function popup(status){
 const nodes=new Map(),polls=[],sent=[];let interval;
 const node=id=>{if(!nodes.has(id))nodes.set(id,{value:"",checked:false,disabled:false,textContent:"",className:"",classList:{toggle(){}},addEventListener(){},setAttribute(){}});return nodes.get(id)};
 let statusCalls=0;
 const w=vm.createContext({console,URL,document:{body:{classList:{contains:()=>false}},getElementById:node,querySelectorAll:()=>[]},
  setInterval:fn=>{interval=fn},chrome:{tabs:{query:async()=>[{id:8,url:"https://example.test/"}]},
   storage:{local:{get:async()=>({}),set:async()=>{}},onChanged:{addListener(){}}},
   runtime:{sendMessage:async m=>{sent.push(m);if(m.type==="STATUS"){if(!statusCalls++)return {ok:true,status};const d=deferred();polls.push(d);return d.promise}if(m.type==="STOP")return {ok:true,status:{state:"idle",tabId:null}};if(m.type==="START")return {ok:true,status:{state:"waiting",tabId:8}};return {ok:true}}}}});
 vm.runInContext(read("settings.js"),w);vm.runInContext(read("ui.js"),w);
 return {node,polls,sent,ready:async()=>{for(let i=0;i<5;i++)await tick();assert.ok(interval)},poll:()=>interval()};
}
test("popup with unknown capture disables Start but leaves Stop recoverable",async()=>{
 const p=popup({state:"error",tabId:null,needsStop:true,error:"Unknown capture"});await p.ready();
 assert.equal(p.node("start").disabled,true);assert.equal(p.node("stop").disabled,false);
 await p.node("start").onclick();assert.equal(p.sent.some(m=>m.type==="START"),false);
 await p.node("stop").onclick();assert.equal(p.sent.some(m=>m.type==="STOP"),true);
});
test("late status poll cannot relock popup after successful Stop",async()=>{
 const p=popup({state:"waiting",tabId:8});await p.ready();
 const polling=p.poll();await tick();assert.equal(p.polls.length,1);
 await p.node("stop").onclick();
 p.polls[0].resolve({ok:true,status:{state:"waiting",tabId:8}});await polling;
 assert.equal(p.node("status").textContent,"Захват отключён");
 assert.equal(p.node("start").disabled,false);assert.equal(p.node("stop").disabled,true);
});
