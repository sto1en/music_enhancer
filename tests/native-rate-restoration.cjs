"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
function setup(){
  const timers=[];
  const w=vm.createContext({console,URL,document:{querySelectorAll:()=>[],addEventListener(){}},setInterval:fn=>{timers.push(fn);return timers.length}});
  vm.runInContext(`
    window=globalThis;window.addEventListener=()=>{};window.postMessage=()=>{};
    class Media {
      constructor(r=1,d=1,p=true){this.r=r;this.d=d;this.p=p;this.paused=true;this.ended=false;this.events={};this.currentTime=0}
      addEventListener(name,fn){this.events[name]=fn}
      get playbackRate(){return this.r}
      set playbackRate(v){this.r=v;this.events.ratechange?.()}
      get defaultPlaybackRate(){return this.d}
      set defaultPlaybackRate(v){this.d=v;this.r=v;this.events.ratechange?.()}
      get preservesPitch(){return this.p}
      set preservesPitch(v){this.p=v}
      play(){this.paused=false;return Promise.resolve()}
    }
    HTMLMediaElement=Media;Audio=Media;
  `,w);
  for(const name of ["settings.js","main-world.js"])vm.runInContext(fs.readFileSync(path.join(__dirname,"..",name),"utf8"),w,{filename:name});
  const run=code=>JSON.parse(JSON.stringify(vm.runInContext(code,w)));
  return {run,timers};
}
test("Original restores each player's native rate, default rate and pitch after multiple fixed presets",()=>{
  const {run}=setup();
  assert.deepEqual(run(`(()=>{
    const a=new Audio(.75,1.25,false),b=new Audio(1.75,1.5,true),c=__YM_RATE_CONTROL_V501__;
    const state=e=>[e.playbackRate,e.defaultPlaybackRate,e.preservesPitch];
    a.play();b.play();
    c.configure({effect:"nightcore"});const first=[state(a),state(b)];
    c.configure({effect:"slowed"});const second=[state(a),state(b)];
    c.configure({effect:"off"});return [first,second,[state(a),state(b)]];
  })()`),[[[1.3,1.25,false],[1.3,1.5,false]],[[.8,1.25,false],[.8,1.5,false]],[[.75,1.25,false],[1.75,1.5,true]]]);
});
test("Original restores rate on detached paused media first encountered through a defaultPlaybackRate write",()=>{
  const {run}=setup();
  assert.deepEqual(run(`(()=>{
    const c=__YM_RATE_CONTROL_V501__;c.configure({effect:"slowed"});
    const e=new HTMLMediaElement(.9,1.4,false);
    e.defaultPlaybackRate=1;
    const active=[e.playbackRate,e.defaultPlaybackRate,e.preservesPitch];
    c.configure({effect:"off"});return [active,[e.playbackRate,e.defaultPlaybackRate,e.preservesPitch]];
  })()`),[[.8,.8,false],[.9,1.4,false]]);
});
test("Original restores original pitch for a player first encountered through a native pitch setter",()=>{
  const {run}=setup();
  assert.deepEqual(run(`(()=>{
    const c=__YM_RATE_CONTROL_V501__;c.configure({effect:"nightcore"});
    const e=new HTMLMediaElement(.9,1.2,true);e.preservesPitch=true;
    const active=e.preservesPitch;c.configure({effect:"off"});
    return [active,e.playbackRate,e.defaultPlaybackRate,e.preservesPitch];
  })()`),[false,.9,1.2,true]);
});
test("Original does not overwrite later native settings and new activation takes a new snapshot",()=>{
  const {run}=setup();
  assert.deepEqual(run(`(()=>{
    const e=new Audio(1.5,1.2,false),c=__YM_RATE_CONTROL_V501__;e.play();
    c.configure({effect:"nightcore"});e.playbackRate=1;e.defaultPlaybackRate=1;e.preservesPitch=true;
    c.configure({effect:"off"});const first=[e.playbackRate,e.defaultPlaybackRate,e.preservesPitch];
    e.defaultPlaybackRate=1.6;e.playbackRate=.6;e.preservesPitch=true;
    c.configure({effect:"manual",manualRate:1.75,manualPitch:false});const active=e.playbackRate;
    c.configure({effect:"off"});c.configure({effect:"off"});
    return [first,active,[e.playbackRate,e.defaultPlaybackRate,e.preservesPitch]];
  })()`),[[1.5,1.2,false],1.75,[.6,1.6,true]]);
});
test("Original leaves a player untouched if the extension never managed it",()=>{
  const {run}=setup();
  assert.deepEqual(run(`(()=>{
    const c=__YM_RATE_CONTROL_V501__;c.configure({effect:"off"});
    const e=new Audio(.65,1.45,false);e.play();c.configure({effect:"off"});
    return [e.playbackRate,e.defaultPlaybackRate,e.preservesPitch];
  })()`),[.65,1.45,false]);
});
