(() => {
  "use strict";
  const KEY = "ymEnhancerSettingsV5";
  const PROFILES = Object.freeze({
    off: {name:"Оригинал",rate:1,pitch:true,dsp:false},
    nightcore: {name:"Nightcore",rate:1.30,pitch:false,dsp:false},
    slowed: {name:"Slowed + Reverb",rate:.80,pitch:false,dsp:true},
    lofi: {name:"Lo-Fi",rate:1,pitch:true,dsp:true},
    bass: {name:"Bass Boost",rate:1,pitch:true,dsp:true},
    spatial: {name:"8D Audio",rate:1,pitch:true,dsp:true},
    hardstyle: {name:"Hardstyle",rate:1.15,pitch:true,dsp:true},
    phonk: {name:"Brazilian Phonk",rate:1,pitch:true,dsp:true},
    kpop: {name:"K-Pop",rate:1,pitch:true,dsp:true},
    concert: {name:"Concert Hall",rate:1,pitch:true,dsp:true},
    telephone: {name:"Тест: телефон",rate:1,pitch:true,dsp:true},
    manual: {name:"Своя скорость",rate:1,pitch:true,dsp:false}
  });
  const EQ_FREQUENCIES=Object.freeze([31,62,125,250,500,1000,2000,4000,8000,16000]);
  const DEFAULTS = Object.freeze({effect:"off",intensity:.80,lofiStyle:"rainy",hardstyleKick:"20",hardstyleAuto:true,hardstyleStrength:1,ambience:.25,orbitPeriod:7,manualRate:1,manualPitch:true,bassStrength:1,tabVolume:1,extraBass:0,extraReverb:0,extraSpatial:0,eqEnabled:false,eqBands:Object.freeze(Array(10).fill(0))});
  const clamp=(n,min,max,fallback)=>typeof n==="number"&&Number.isFinite(n)?Math.min(max,Math.max(min,n)):fallback;
  function normalize(value={}){
    const v=value&&typeof value==="object"?value:{};
    const effect=Object.hasOwn(PROFILES,v.effect)?v.effect:"off";
    return {effect, intensity:clamp(v.intensity,0,1,.8),
      lofiStyle:["study","vinyl","rainy","random"].includes(v.lofiStyle)?v.lofiStyle:"rainy",
      hardstyleKick:["9","20","random"].includes(v.hardstyleKick)?v.hardstyleKick:"20",
      hardstyleAuto:v.hardstyleAuto!==false,hardstyleStrength:clamp(v.hardstyleStrength,0,2,1),
      ambience:clamp(v.ambience,0,1,.25),orbitPeriod:clamp(v.orbitPeriod,3,14,7),
      manualRate:clamp(v.manualRate,.5,2,1),manualPitch:v.manualPitch!==false,bassStrength:clamp(v.bassStrength,0,3,1),tabVolume:clamp(v.tabVolume,0,1.5,1),extraBass:clamp(v.extraBass,0,1,0),extraReverb:clamp(v.extraReverb,0,1,0),extraSpatial:clamp(v.extraSpatial,0,1,0),eqEnabled:v.eqEnabled===true,eqBands:EQ_FREQUENCIES.map((_,i)=>clamp(Array.isArray(v.eqBands)?v.eqBands[i]:0,-12,12,0))};
  }
  function playback(v){const c=normalize(v),p=PROFILES[c.effect];return c.effect==="manual"?{rate:c.manualRate,pitch:c.manualPitch,managed:true}:{rate:p.rate,pitch:p.pitch,managed:c.effect!=="off"}}
  // Estimate the player speed needed for a 155 BPM dance-tempo target.
  function hardstyleTempo(measuredBpm,actualRate){
    if(!Number.isFinite(measuredBpm)||measuredBpm<95||measuredBpm>190||!Number.isFinite(actualRate)||actualRate<.5||actualRate>2)return null;
    const target=Math.min(1.55,Math.max(.85,actualRate*155/measuredBpm));
    return Math.round(target*100)/100;
  }
  function isMusic(url){try{const u=new URL(url);return ["https:","http:"].includes(u.protocol)}catch{return false}}
  globalThis.YMSettings=Object.freeze({KEY,PROFILES,DEFAULTS,EQ_FREQUENCIES,normalize,playback,hardstyleTempo,isMusic});
})();

