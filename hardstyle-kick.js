/* Source-only kick transient processor. No oscillator, beat, or sample synthesis. */
(() => {
  "use strict";
  const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));
  class HardstyleKick {
    constructor(rate){
      this.fast=0;this.slow=0;this.lp=[0,0];this.sub=[0,0];this.attack=[0,0];this.dc=[0,0];
      this.lowA=1-Math.exp(-2*Math.PI*180/rate);
      this.subA=1-Math.exp(-2*Math.PI*28/rate);
      this.attackA=1-Math.exp(-2*Math.PI*950/rate);
      this.dcA=1-Math.exp(-2*Math.PI*22/rate);
      this.fastUp=1-Math.exp(-1/(rate*.0025));this.fastDown=1-Math.exp(-1/(rate*.027));
      this.slowUp=1-Math.exp(-1/(rate*.055));this.slowDown=1-Math.exp(-1/(rate*.13));
      this.out=[0,0];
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
      for(let c=0;c<2;c++){
        const x=c===0?left:right,body=this.lp[c]-this.sub[c],click=this.attack[c]-this.lp[c];
        // Saturate and compress only the source kick band; leave its transient dynamic.
        const shaped=.34*Math.tanh(body*10)+.10*Math.tanh(body*28);
        this.dc[c]+=this.dcA*(shaped-this.dc[c]);
        const kick=(shaped-this.dc[c])*(1+1.30*onset);
        const y=x+i*(kick-body+.65*onset*click-.08*(x-body));
        // Soft ceiling leaves normal attacks untouched; no wideband gain pumping.
        const a=Math.abs(y);this.out[c]=i===0?x:a<=.86?y:Math.sign(y)*(.86+.13*Math.tanh((a-.86)/.13));
      }
      return this.out;
    }
  }
  if(typeof module!=="undefined")module.exports={HardstyleKick};
  if(typeof registerProcessor==="function"){
    class KickProcessor extends AudioWorkletProcessor {
      static get parameterDescriptors(){return [{name:"intensity",defaultValue:0,minValue:0,maxValue:1,automationRate:"k-rate"}]}
      constructor(){super();this.kick=new HardstyleKick(sampleRate)}
      process(inputs,outputs,parameters){
        const src=inputs[0],dst=outputs[0];if(!dst?.length)return true;
        const l=src?.[0],r=src?.[1]||l,i=parameters.intensity[0];
        for(let n=0;n<dst[0].length;n++){
          const a=this.kick.sample(l?.[n]||0,r?.[n]||0,i);
          dst[0][n]=a[0];if(dst[1])dst[1][n]=a[1];
        }
        return true;
      }
    }
    registerProcessor("me-hardstyle-kick",KickProcessor);
  }
})();
