/* Source-triggered one-shot kick replacement. No free-running beat, oscillator or feedback. */
(() => {
  "use strict";
  const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));
  class HardstyleKick {
    constructor(rate,shot=null){
      this.rate=rate;this.samples={"9":null,"20":shot?.length?shot:null};this.mode="20";this.shot=null;this.previousShot=null;this.pos=-1;this.previous=-1;this.previousLevel=0;this.fade=0;
      this.level=0;this.duck=0;this.gate=0;this.silent=0;
      this.fast=0;this.slow=0;this.lp=[0,0];this.sub=[0,0];this.attack=[0,0];
      this.lowA=1-Math.exp(-2*Math.PI*180/rate);
      this.subA=1-Math.exp(-2*Math.PI*28/rate);
      this.attackA=1-Math.exp(-2*Math.PI*1300/rate);
      this.fastUp=1-Math.exp(-1/(rate*.0015));this.fastDown=1-Math.exp(-1/(rate*.018));
      this.slowUp=1-Math.exp(-1/(rate*.055));this.slowDown=1-Math.exp(-1/(rate*.13));
      this.duckUp=1-Math.exp(-1/(rate*.0025));this.duckDown=1-Math.exp(-1/(rate*.018));
      this.gateA=1-Math.exp(-1/(rate*.004));this.fadeLength=Math.max(1,Math.round(rate*.006));
      this.out=[0,0];this.clock=0;this.lastHit=-rate;this.armed=true;this.hitCount=0;this.capture=0;
      this.captureLength=Math.round(rate*.06);
    }
    setSamples(samples){this.samples={"9":samples?.["9"]?.length?samples["9"]:null,"20":samples?.["20"]?.length?samples["20"]:null};}
    setMode(mode){if(mode===this.mode)return;this.mode=mode;this.pos=-1;this.previous=-1;this.shot=null;this.previousShot=null;this.fade=0;}
    chooseShot(){
      if(this.mode!=="random")return this.samples[this.mode]||null;
      const available=Object.values(this.samples).filter(Boolean);
      return available.length?available[Math.floor(Math.random()*available.length)]:null;
    }
    sample(left,right,intensity){
      const i=clamp(Number.isFinite(intensity)?intensity:0,0,1);
      let detected=0;
      for(let c=0;c<2;c++){
        const x=c===0?left:right;this.lp[c]+=this.lowA*(x-this.lp[c]);this.sub[c]+=this.subA*(this.lp[c]-this.sub[c]);this.attack[c]+=this.attackA*(x-this.attack[c]);
        detected=Math.max(detected,Math.abs(this.lp[c]-this.sub[c]));
      }
      this.fast+=(detected-this.fast)*(detected>this.fast?this.fastUp:this.fastDown);
      this.slow+=(detected-this.slow)*(detected>this.slow?this.slowUp:this.slowDown);
      const onset=clamp((this.fast-1.10*this.slow)/(.012+.85*this.slow),0,1)*clamp((this.fast-.003)/.012,0,1);
      const hasInput=Math.max(Math.abs(left),Math.abs(right))>1e-6;
      this.silent=hasInput?0:this.silent+1;
      const active=i>0&&this.silent<this.rate*.025;
      this.gate+=this.gateA*((active?1:0)-this.gate);
      if(!active){this.pos=-1;this.previous=-1;this.shot=null;this.previousShot=null;this.capture=0;this.fade=0;this.armed=true;}
      if(onset<.19)this.armed=true;
      if(active&&hasInput&&this.armed&&onset>.40&&this.fast>.007&&this.clock-this.lastHit>this.rate*.09){
        this.lastHit=this.clock;this.hitCount++;this.capture=this.captureLength;this.armed=false;
        const nextShot=this.chooseShot();
        if(nextShot){
          if(this.pos>=0&&this.shot){this.previous=this.pos;this.previousShot=this.shot;this.previousLevel=this.level;this.fade=this.fadeLength;}
          this.shot=nextShot;this.pos=0;
          // Scale a fixed recorded one-shot to the source impact, not to an independent rhythm.
          this.level=clamp(.27+this.fast*3.1,.28,.68);
        }else{this.shot=null;this.pos=-1;this.previousShot=null;this.previous=-1;this.fade=0;}
      }
      let sample=0;
      if(this.pos>=0&&this.shot){
        sample=this.shot[this.pos]*this.level;
        if(++this.pos>=this.shot.length)this.pos=-1;
      }
      if(this.previous>=0&&this.previousShot&&this.fade>0){
        sample+=this.previousShot[this.previous]*this.previousLevel*(this.fade/this.fadeLength);
        this.previous++;this.fade--;
        if(this.previous>=this.previousShot.length||this.fade===0)this.previous=-1;
      }
      const elapsed=this.captureLength-this.capture;
      const envelope=this.capture>0?Math.sin(Math.PI*.5*Math.min(1,(elapsed+1)/(this.rate*.002)))*Math.exp(-elapsed/(this.rate*.032)):0;
      const replacing=this.shot&&(this.pos>=0||this.previous>=0);
      const target=replacing ? .79*i : 0;
      this.duck+=(target-this.duck)*(target>this.duck?this.duckUp:this.duckDown);
      for(let c=0;c<2;c++){
        const x=c===0?left:right,body=this.lp[c]-this.sub[c],click=this.attack[c]-this.lp[c];
        // No delayed copies of original bass. With no sample, retain a dry source-only transient effect.
        const y=(this.shot||this.duck>1e-4)?x-this.lp[c]*this.duck+sample*i*this.gate:x+i*envelope*(.7*body+.48*click);
        const magnitude=Math.abs(y);this.out[c]=i===0?x:magnitude<=.86?y:Math.sign(y)*(.86+.13*Math.tanh((magnitude-.86)/.13));
      }
      if(this.capture>0)this.capture--;this.clock++;
      return this.out;
    }
  }
  if(typeof module!=="undefined")module.exports={HardstyleKick};
  if(typeof registerProcessor==="function"){
    class KickProcessor extends AudioWorkletProcessor {
      static get parameterDescriptors(){return [{name:"intensity",defaultValue:0,minValue:0,maxValue:1,automationRate:"k-rate"}]}
      constructor(options){super();this.kick=new HardstyleKick(sampleRate,options?.processorOptions?.kickSample);this.reportAt=0;
        if(this.port)this.port.onmessage=e=>{const m=e.data;if(m?.type==="samples")this.kick.setSamples(m.samples);if(m?.type==="mode")this.kick.setMode(m.mode);};
      }
      process(inputs,outputs,parameters){
        const src=inputs[0],dst=outputs[0];if(!dst?.length)return true;
        const l=src?.[0],r=src?.[1]||l,i=parameters.intensity[0];
        for(let n=0;n<dst[0].length;n++){
          const a=this.kick.sample(l?.[n]||0,r?.[n]||0,i);
          dst[0][n]=a[0];if(dst[1])dst[1][n]=a[1];
        }
        if(this.port&&this.kick.clock>=this.reportAt){this.reportAt=this.kick.clock+Math.round(sampleRate*.5);this.port.postMessage({hits:this.kick.hitCount})}
        return true;
      }
    }
    registerProcessor("me-hardstyle-kick",KickProcessor);
  }
})();

