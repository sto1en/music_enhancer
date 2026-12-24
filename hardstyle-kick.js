/* Source-only kick transient processor. No oscillator, beat, or sample synthesis. */
(() => {
  "use strict";
  const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));
  class HardstyleKick {
    constructor(rate){
      this.fast=0;this.slow=0;this.lp=[0,0];this.sub=[0,0];this.attack=[0,0];this.dc=[0,0];
      this.lowA=1-Math.exp(-2*Math.PI*180/rate);
      this.subA=1-Math.exp(-2*Math.PI*28/rate);
      this.attackA=1-Math.exp(-2*Math.PI*1300/rate);
      this.satA=1-Math.exp(-2*Math.PI*650/rate);this.sat=[0,0];this.gate=0;this.gateA=1-Math.exp(-1/(rate*.004));
      this.dcA=1-Math.exp(-2*Math.PI*22/rate);
      this.fastUp=1-Math.exp(-1/(rate*.0015));this.fastDown=1-Math.exp(-1/(rate*.018));
      this.slowUp=1-Math.exp(-1/(rate*.055));this.slowDown=1-Math.exp(-1/(rate*.13));
      this.out=[0,0];
      // A finite, non-feedback delay of detected source transients only.
      this.rate=rate;this.clock=0;this.lastHit=-rate;this.armed=true;this.capture=0;this.hitCount=0;
      this.captureLength=Math.round(rate*.064);this.delay1=Math.round(rate*.10);this.delay2=Math.round(rate*.20);
      this.ringSize=Math.ceil(rate*.65);this.ring=[new Float32Array(this.ringSize),new Float32Array(this.ringSize)];this.weight=new Float32Array(this.ringSize);this.pos=0;this.inactive=true;this.silent=0;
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
      this.gate+=this.gateA*((this.silent<this.rate*.009?1:0)-this.gate);
      const active=i>0&&this.silent<this.rate*.025;
      if(!active&&!this.inactive){for(const b of this.ring)b.fill(0);this.weight.fill(0);this.capture=0;this.armed=true;this.lastHit=-this.rate;}
      this.inactive=!active;
      if(onset<.19)this.armed=true;
      if(active&&hasInput&&this.armed&&onset>.42&&this.fast>.007&&this.clock-this.lastHit>this.rate*.085){
        const interval=(this.clock-this.lastHit)/this.rate;
        // Adapt spacing to actual detected attacks, never a free-running beat clock.
        const spacing=interval>=.25&&interval<=.75?clamp(interval/3,.075,.19):.10;
        this.delay1=Math.round(this.rate*spacing);this.delay2=2*this.delay1;
        this.lastHit=this.clock;this.hitCount++;this.capture=this.captureLength;this.armed=false;
      }
      const elapsed=this.captureLength-this.capture;
      const envelope=this.capture>0?Math.sin(Math.PI*.5*Math.min(1,(elapsed+1)/(this.rate*.0025)))*Math.sin(Math.PI*.5*Math.min(1,this.capture/(this.rate*.012)))*Math.exp(-elapsed/(this.rate*.055)):0;
      const attackEnv=envelope*Math.exp(-elapsed/(this.rate*.012));
      const delayedWeight=clamp(this.weight[this.pos],0,1);this.weight[this.pos]=0;
      const a=(this.pos+this.delay1)%this.ringSize,b=(this.pos+this.delay2)%this.ringSize;
      if(active&&envelope>0){this.weight[a]+=envelope*.84;this.weight[b]+=envelope*.60;}
      // Crossfade in the bass band rather than superimposing competing low-frequency phases.
      const repeatGate=active?this.gate*(1-.80*envelope):0;
      const duck=delayedWeight*repeatGate*.75*i*i;
      for(let c=0;c<2;c++){
        const x=c===0?left:right,body=this.lp[c]-this.sub[c],click=this.attack[c]-this.lp[c];
        // Saturate and compress only the source kick band; leave its transient dynamic.
        const shaped=.46*Math.tanh(body*6);
        this.sat[c]+=this.satA*(shaped-this.sat[c]);
        this.dc[c]+=this.dcA*(this.sat[c]-this.dc[c]);
        const saturated=this.sat[c]-this.dc[c];
        // Steady bass is not the focus: harden the short attack more than its sustain.
        const kick=body*(1+.18*i+.70*envelope)+.9*envelope*(saturated-body);
        const punch=kick+.95*attackEnv*click;
        const ring=this.ring[c],echo=ring[this.pos];ring[this.pos]=0;
        if(active&&envelope>0){
          // Copy only the existing hit's short, filtered waveform. No synthesized kick or feedback.
          const fragment=(.5*body+.85*saturated)*envelope+.55*click*attackEnv;
          ring[a]+=fragment*.84;ring[b]+=fragment*.60;
        }
        const repeats=echo*repeatGate;
        const y=x+i*(punch-body)-duck*kick+i*i*repeats;
        // Soft ceiling leaves normal attacks untouched; no wideband gain pumping.
        const magnitude=Math.abs(y);this.out[c]=i===0?x:magnitude<=.86?y:Math.sign(y)*(.86+.13*Math.tanh((magnitude-.86)/.13));
      }
      if(this.capture>0)this.capture--;this.pos=(this.pos+1)%this.ringSize;this.clock++;
      return this.out;
    }
  }
  if(typeof module!=="undefined")module.exports={HardstyleKick};
  if(typeof registerProcessor==="function"){
    class KickProcessor extends AudioWorkletProcessor {
      static get parameterDescriptors(){return [{name:"intensity",defaultValue:0,minValue:0,maxValue:1,automationRate:"k-rate"}]}
      constructor(){super();this.kick=new HardstyleKick(sampleRate);this.reportAt=0}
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
