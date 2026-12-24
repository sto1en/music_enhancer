/* Source-triggered one-shot kick replacement. No free-running beat, oscillator or feedback. */
(() => {
  "use strict";
  const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));
  // Analysis only: no synthetic rhythm is scheduled. Existing input events remain the source.
  class HardstyleAnalysis {
    constructor(rate){
      this.rate=rate;this.reset();
    }
    reset(){
      this.count=0;this.sum=0;this.lowSum=0;this.elapsed=0;this.fast=0;this.base=0;this.lowBase=0;
      this.section="intro";this.dropId=0;this.dropAt=-100;this.quiet=0;this.silence=0;this.last=null;this.intervals=[];
      this.bpm=null;this.confidence=0;this.prevFast=0;
    }
    onset(clock){
      const t=clock/this.rate;
      if(this.last!==null){
        const dt=t-this.last;
        if(dt>=.22&&dt<=1.05){
          // Fold subdivisions and sparse hits into a plausible dance-tempo range.
          let b=60/dt;while(b<95)b*=2;while(b>190)b/=2;
          this.intervals.push(b);if(this.intervals.length>16)this.intervals.shift();
          if(this.intervals.length>=6){
            let best=null,score=0;
            for(const candidate of this.intervals){
              const cluster=this.intervals.filter(x=>Math.abs(x-candidate)<=candidate*.065);
              if(cluster.length>score){best=cluster;score=cluster.length;}
            }
            this.confidence=score/this.intervals.length;
            this.bpm=this.confidence>=.65?best.reduce((a,b)=>a+b,0)/best.length:null;
          }
        }
        if(dt<.22)return;
      }
      this.last=t;
    }
    sample(peak,low){
      this.sum+=peak*peak;this.lowSum+=low*low;
      if(++this.count<Math.round(this.rate*.05))return;
      const e=Math.sqrt(this.sum/this.count),l=Math.sqrt(this.lowSum/this.count);
      this.sum=0;this.lowSum=0;this.count=0;this.elapsed+=.05;
      if(e<.0002){
        this.silence+=.05;
        if(this.silence>=.6){if(this.section!=="breakdown"){this.section="breakdown";this.intervals=[];this.bpm=null;this.confidence=0;this.last=null;}this.fast*=.9;}
        return;
      }
      this.silence=0;
      if(this.elapsed<.1||this.base===0){this.base=e;this.lowBase=l;this.fast=e;}
      this.fast+=.22*(e-this.fast);
      const ratio=this.fast/Math.max(.003,this.base),bassRatio=l/Math.max(.003,this.lowBase);
      const rise=this.fast>this.prevFast*1.14;
      if(this.elapsed>1.2&&this.elapsed-this.dropAt>2.5&&ratio>1.7&&bassRatio>1.2&&rise){
        this.section="drop";this.dropAt=this.elapsed;this.dropId++;this.quiet=0;
      }else if(this.elapsed-this.dropAt>1.5){
        this.quiet=ratio<.58?this.quiet+.05:0;
        if(this.quiet>.5)this.section="breakdown";
        else if(this.section!=="drop"&&ratio>1.2)this.section="build";
        else if(this.section==="breakdown"&&ratio>.85)this.section="intro";
        else if(this.section==="build"&&ratio<.9)this.section="intro";
      }
      this.prevFast=this.fast;
      this.base+=.012*(e-this.base);this.lowBase+=.012*(l-this.lowBase);
    }
    get strength(){return {intro:.72,build:.88,drop:1.0,breakdown:.48}[this.section]||.72}
    report(){return {bpm:this.bpm,confidence:this.confidence,section:this.section,dropId:this.dropId};}
  }
  // Snap eligibility to a drop-relative timing grid without scheduling new sounds.
  class DropHitGate {
    constructor(rate){
      this.rate=rate;this.beat=rate*60/155;this.reset();
    }
    reset(){this.anchor=null;this.last=null;this.slot=-1;}
    drop(clock){
      // A real hit immediately before the detector fires is already the drop anchor.
      const recent=this.last!==null&&clock-this.last<=this.rate*.18;
      this.anchor=recent?this.last:null;this.slot=recent?0:-1;
    }
    accept(clock,inDrop,locked){
      if(this.last!==null&&clock-this.last<this.rate*.22)return false;
      if(!inDrop||!locked){this.last=clock;this.anchor=null;this.slot=-1;return true;}
      if(this.anchor===null){this.anchor=clock;this.last=clock;this.slot=0;return true;}
      const position=(clock-this.anchor)/this.beat,slot=Math.round(position);
      if(slot>this.slot&&Math.abs(position-slot)<=.32){
        this.slot=slot;this.last=clock;return true;
      }
      // If the original rhythm changes, re-anchor at an actual transient rather than creating a hit.
      if(this.last!==null&&clock-this.last>this.beat*1.65){this.anchor=clock;this.slot=0;this.last=clock;return true;}
      return false;
    }
  }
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
      this.captureLength=Math.round(rate*.06);this.analysis=new HardstyleAnalysis(rate);this.dropGate=new DropHitGate(rate);this.adaptive=false;this.strength=1;this.wasActive=false;this.lastCandidate=-rate;this.lastDrop=0;
    }
    setStrength(value){this.strength=clamp(Number.isFinite(value)?value:1,0,2);}
    setAdaptive(enabled){this.adaptive=!!enabled;this.analysis.reset();this.dropGate.reset();this.lastDrop=0;this.lastCandidate=-this.rate;}
    setSamples(samples){this.samples={"9":samples?.["9"]?.length?samples["9"]:null,"20":samples?.["20"]?.length?samples["20"]:null};}
    setMode(mode){if(mode===this.mode)return;this.mode=mode;this.pos=-1;this.previous=-1;this.shot=null;this.previousShot=null;this.fade=0;}
    chooseShot(){
      if(this.mode!=="random")return this.samples[this.mode]||null;
      const available=Object.values(this.samples).filter(Boolean);
      return available.length?available[Math.floor(Math.random()*available.length)]:null;
    }
    sample(left,right,intensity){
      const i=clamp(Number.isFinite(intensity)?intensity:0,0,1),mix=i*this.strength;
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
      if(this.adaptive&&i>0){
        this.analysis.sample(Math.max(Math.abs(left),Math.abs(right)),detected);
        if(this.analysis.dropId!==this.lastDrop){this.lastDrop=this.analysis.dropId;this.dropGate.drop(this.clock);}
      }else if(this.wasActive&&i===0){this.analysis.reset();this.dropGate.reset();this.lastDrop=0;this.lastCandidate=-this.rate;}
      this.wasActive=i>0;
      this.gate+=this.gateA*((active?1:0)-this.gate);
      if(!active){if(this.adaptive&&this.silent>=this.rate*.6)this.dropGate.reset();this.pos=-1;this.previous=-1;this.shot=null;this.previousShot=null;this.capture=0;this.fade=0;this.armed=true;}
      if(onset<.19)this.armed=true;
      const candidate=active&&hasInput&&this.armed&&onset>.40&&this.fast>.007&&this.clock-this.lastCandidate>this.rate*.09;
      if(candidate){this.lastCandidate=this.clock;this.armed=false;if(this.adaptive)this.analysis.onset(this.clock);}
      // Prefer one clean existing hit over competing closely spaced hits; never invent missing beats.
      const selected=candidate&&(this.adaptive?this.dropGate.accept(this.clock,this.analysis.section==="drop",this.analysis.confidence>=.72&&Math.abs((this.analysis.bpm||0)-155)<=12):this.clock-this.lastHit>this.rate*.09);
      if(selected){
        this.lastHit=this.clock;this.hitCount++;this.capture=this.captureLength;this.armed=false;
        const nextShot=this.chooseShot();
        if(nextShot){
          if(this.pos>=0&&this.shot){this.previous=this.pos;this.previousShot=this.shot;this.previousLevel=this.level;this.fade=this.fadeLength;}
          this.shot=nextShot;this.pos=0;
          // Scale a fixed recorded one-shot to the source impact, not to an independent rhythm.
          this.level=clamp(.27+this.fast*3.1,.28,.68)*(this.adaptive?this.analysis.strength:1);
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
      const target=replacing ? Math.min(.95,.79*mix) : 0;
      this.duck+=(target-this.duck)*(target>this.duck?this.duckUp:this.duckDown);
      for(let c=0;c<2;c++){
        const x=c===0?left:right,body=this.lp[c]-this.sub[c],click=this.attack[c]-this.lp[c];
        // No delayed copies of original bass. With no sample, retain a dry source-only transient effect.
        const y=(this.shot||this.duck>1e-4)?x-this.lp[c]*this.duck+sample*mix*this.gate:x+mix*envelope*(.7*body+.48*click);
        const magnitude=Math.abs(y);this.out[c]=mix===0?x:magnitude<=.86?y:Math.sign(y)*(.86+.13*Math.tanh((magnitude-.86)/.13));
      }
      if(this.capture>0)this.capture--;this.clock++;
      return this.out;
    }
  }
  if(typeof module!=="undefined")module.exports={HardstyleKick,HardstyleAnalysis,DropHitGate};
  if(typeof registerProcessor==="function"){
    class KickProcessor extends AudioWorkletProcessor {
      static get parameterDescriptors(){return [{name:"intensity",defaultValue:0,minValue:0,maxValue:1,automationRate:"k-rate"}]}
      constructor(options){super();this.kick=new HardstyleKick(sampleRate,options?.processorOptions?.kickSample);this.reportAt=0;
        if(this.port)this.port.onmessage=e=>{const m=e.data;if(m?.type==="samples")this.kick.setSamples(m.samples);if(m?.type==="mode")this.kick.setMode(m.mode);if(m?.type==="adaptive")this.kick.setAdaptive(m.enabled);if(m?.type==="strength")this.kick.setStrength(m.value);};
      }
      process(inputs,outputs,parameters){
        const src=inputs[0],dst=outputs[0];if(!dst?.length)return true;
        const l=src?.[0],r=src?.[1]||l,i=parameters.intensity[0];
        for(let n=0;n<dst[0].length;n++){
          const a=this.kick.sample(l?.[n]||0,r?.[n]||0,i);
          dst[0][n]=a[0];if(dst[1])dst[1][n]=a[1];
        }
        if(this.port&&this.kick.clock>=this.reportAt){this.reportAt=this.kick.clock+Math.round(sampleRate*.5);this.port.postMessage({hits:this.kick.hitCount,analysis:this.kick.adaptive?this.kick.analysis.report():null})}
        return true;
      }
    }
    registerProcessor("me-hardstyle-kick",KickProcessor);
  }
})();

