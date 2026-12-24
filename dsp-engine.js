(() => {
  "use strict";
  const {normalize,EQ_FREQUENCIES}=YMSettings;
  const LOFI={
    study:{hp:65,lp:5500,low:1.8,mid:0,high:-3,drive:.05,wet:.08,noise:"off"},
    vinyl:{hp:85,lp:3600,low:3,mid:1.5,high:-6,drive:.20,wet:.13,noise:"vinyl"},
    rainy:{hp:65,lp:4500,low:2,mid:-1,high:-4,drive:.09,wet:.23,noise:"rain"}
  };
  function profileParameters(settings,actualStyle){
    const c=normalize(settings),i=c.intensity;
    const p={bypass:true,hp:20,lp:22000,low:0,lowHz:105,mid:0,midHz:1200,midQ:.9,high:0,drive:0,wet:0,pan:0,period:c.orbitPeriod,noise:"off",noiseLevel:0,preamp:1,comp:0,kick:0};
    if(i){
    if(c.effect==="hardstyle")Object.assign(p,{bypass:false,hp:24,high:1.2*i,preamp:1-.12*i,kick:i});
    if(c.effect==="phonk")Object.assign(p,{bypass:false,hp:25,low:11*i,lowHz:70,mid:4*i,midHz:900,midQ:1.1,high:-3*i,drive:.48*i,preamp:Math.pow(10,-12*i/20),comp:.32*i});
    if(c.effect==="kpop")Object.assign(p,{bypass:false,hp:35,low:2*i,lowHz:110,mid:4*i,midHz:2500,midQ:.75,high:3*i,wet:.06*i,preamp:Math.pow(10,-5*i/20),comp:.28*i});
    if(c.effect==="concert")Object.assign(p,{bypass:false,low:1.5*i,high:-2*i,wet:.72*i,preamp:1-.15*i,hall:true});
    if(c.effect==="telephone")Object.assign(p,{bypass:false,hp:480,lp:2800,mid:5,high:-4,low:-8,preamp:.8,comp:.15});
    if(c.effect==="slowed")Object.assign(p,{bypass:false,lp:17500-i*7000,low:i*2,high:-i*2.5,wet:.47*i,preamp:.92,comp:.12});
    if(c.effect==="bass"&&c.bassStrength>0){const b=i*c.bassStrength;Object.assign(p,{bypass:false,hp:28,low:Math.min(36,18*b),lowHz:190,mid:Math.min(10,5*b),midHz:115,midQ:.85,high:-1*i,preamp:Math.pow(10,-Math.min(18,7*b)/20),comp:0});}
    if(c.effect==="spatial")Object.assign(p,{bypass:false,pan:Math.min(1,i*1.25),wet:0,preamp:1});
    if(c.effect==="lofi"){
      const s=LOFI[actualStyle||c.lofiStyle]||LOFI.rainy;
      Object.assign(p,{bypass:false,hp:20+(s.hp-20)*i,lp:22000+(s.lp-22000)*i,low:s.low*i,mid:s.mid*i,high:s.high*i,drive:s.drive*i,wet:s.wet*i,noise:s.noise,noiseLevel:c.ambience*i,preamp:.85,comp:.38*i});
    }
    }
    if(c.extraBass>0&&c.effect!=="bass"){p.bypass=false;p.low+=12*c.extraBass;p.preamp*=Math.pow(10,-6*c.extraBass/20)}
    if(c.extraReverb>0&&c.effect!=="slowed"){p.bypass=false;p.wet=Math.max(p.wet,.47*c.extraReverb)}
    if(c.extraSpatial>0&&c.effect!=="spatial"){p.bypass=false;p.pan=Math.max(p.pan,c.extraSpatial)}
    return p;
  }
  function randomGenerator(seed=0x5acf3a21){return ()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)/4294967296}}
  function impulse(ctx,hall=false){
    const rate=ctx.sampleRate,len=Math.floor(rate*(hall?3.8:2.6)),b=ctx.createBuffer(2,len,rate),rnd=randomGenerator();
    for(let c=0;c<2;c++){const a=b.getChannelData(c);let smooth=0;
      for(let j=0;j<len;j++){const t=j/rate,white=rnd()*2-1;smooth=.72*smooth+.28*white;a[j]=t<.022?0:(smooth*.65+white*.35)*Math.exp(-t*(hall?1.9:2.7));if(hall){for(const [delay,level] of [[.035,.25],[.061,.17],[.089,.12]])if(j===Math.floor(rate*(delay+c*.004)))a[j]+=level;}}
    }
    return b;
  }
  function noiseBuffer(ctx,style){
    const rate=ctx.sampleRate,len=rate*10,b=ctx.createBuffer(2,len,rate),rnd=randomGenerator(style==="rain"?56732:5531);
    for(let c=0;c<2;c++){const a=b.getChannelData(c);let smooth=0,crackle=0;for(let n=0;n<len;n++){
      const w=rnd()*2-1;smooth=.91*smooth+.09*w;
      if(style==="vinyl"&&rnd()<.00017)crackle=(rnd()*2-1)*.45;
      crackle*=.965;
      const fade=Math.min(1,n/(rate*.025),(len-1-n)/(rate*.025));
      a[n]=(style==="rain"?(w*.09+smooth*.30):w*.012+smooth*.028+crackle)*fade;
    }}
    return b;
  }
  function curve(drive){
    if(drive<=0)return null;
    const a=new Float32Array(4096),k=1+drive*6;
    for(let j=0;j<a.length;j++){const x=j*2/(a.length-1)-1;a[j]=Math.tanh(x*k)/Math.tanh(k)}
    return a;
  }
  function stats(node,buffer){node.getFloatTimeDomainData(buffer);let sum=0,peak=0;for(const x of buffer){sum+=x*x;peak=Math.max(peak,Math.abs(x))}const rms=Math.sqrt(sum/buffer.length);return {rms,peak,db:rms>1e-8?20*Math.log10(rms):-160}}
  function create(ctx,source,kickSample=null){
    const gain=(v)=>{const n=ctx.createGain();n.gain.value=v;return n};
    const filter=(type,frequency,Q=.707)=>{const n=ctx.createBiquadFilter();n.type=type;n.frequency.value=frequency;n.Q.value=Q;return n};
    const input=ctx.createAnalyser(),output=ctx.createAnalyser();input.fftSize=2048;output.fftSize=2048;
    const bypass=gain(1),effect=gain(0),pre=gain(1),hp=filter("highpass",20),low=filter("lowshelf",105),mid=filter("peaking",1200,.9),high=filter("highshelf",5200),lp=filter("lowpass",Math.min(ctx.sampleRate*.48,22000)),drive=ctx.createWaveShaper();drive.oversample="2x";
    const comp=ctx.createDynamicsCompressor();comp.threshold.value=0;comp.ratio.value=1;comp.attack.value=.012;comp.release.value=.15;comp.knee.value=12;
    const direct=gain(1),rev=ctx.createConvolver(),wet=gain(0),pan=ctx.createStereoPanner(),osc=ctx.createOscillator(),depth=gain(0);
    const roomIR=impulse(ctx);let hallIR=null;rev.buffer=roomIR;rev.normalize=true;osc.type="sine";osc.frequency.value=1/7;pan.pan.value=0;
    const limiter=ctx.createDynamicsCompressor();limiter.threshold.value=-2;limiter.knee.value=0;limiter.ratio.value=18;limiter.attack.value=.003;limiter.release.value=.10;
    const noiseFilter=filter("lowpass",5200),noiseGain=gain(0);
    source.connect(input);
    const mix=gain(1),eqDry=gain(1),eqWet=gain(0),eqPre=gain(1);
    input.connect(bypass);bypass.connect(mix);
    const normalIn=gain(1),hardIn=gain(0),kickBand=gain(0),kickHP=filter("highpass",30),kickLP=filter("lowpass",180),kickDrive=ctx.createWaveShaper();kickDrive.oversample="4x";kickDrive.curve=curve(.95);
    input.connect(normalIn);normalIn.connect(pre);
    input.connect(kickHP);kickHP.connect(kickLP);kickLP.connect(kickDrive);kickDrive.connect(kickBand);kickBand.connect(pre);
    let hardNode=null,hardBroken=false,kickHits=null,kickState="idle",kickAvailable=[],kickRequestMode="20",kickAdaptive=false,kickAnalysis=null,kickStrength=1;
    try{if(typeof AudioWorkletNode==="function"){hardNode=new AudioWorkletNode(ctx,"me-hardstyle-kick",{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[2],channelCount:2,channelCountMode:"explicit",processorOptions:{kickSample}});input.connect(hardNode);hardNode.connect(hardIn);hardIn.connect(pre);if(hardNode.port)hardNode.port.onmessage=e=>{if(Number.isFinite(e.data?.hits))kickHits=e.data.hits;kickAnalysis=e.data?.analysis||null};hardNode.onprocessorerror=()=>{hardBroken=true;if(!disposed)tune()}}}catch{hardNode=null}
    pre.connect(hp);hp.connect(low);low.connect(mid);mid.connect(high);high.connect(lp);lp.connect(drive);drive.connect(comp);
    comp.connect(direct);direct.connect(pan);comp.connect(rev);rev.connect(wet);wet.connect(pan);
    noiseFilter.connect(noiseGain);noiseGain.connect(pan);
    osc.connect(depth);depth.connect(pan.pan);osc.start();
    pan.connect(limiter);limiter.connect(effect);effect.connect(mix);
    const eqFilters=EQ_FREQUENCIES.map(hz=>filter("peaking",Math.min(hz,ctx.sampleRate*.45),1.4));
    mix.connect(eqDry);eqDry.connect(output);mix.connect(eqPre);let tail=eqPre;for(const band of eqFilters){tail.connect(band);tail=band}tail.connect(eqWet);eqWet.connect(output);
    const master=gain(1);output.connect(master);master.connect(ctx.destination);
    const inBuffer=new Float32Array(input.fftSize),outBuffer=new Float32Array(output.fftSize);
    const inSpectrum=new Float32Array(input.fftSize/2),outSpectrum=new Float32Array(output.fftSize/2);
    function bassRatio(node,buffer){
      if(typeof node.getFloatFrequencyData!=="function")return null;
      node.getFloatFrequencyData(buffer);
      let bass=0,mid=0;
      for(let j=1;j<buffer.length;j++){
        const hz=j*ctx.sampleRate/node.fftSize,energy=Math.pow(10,buffer[j]/10);
        if(hz>=50&&hz<=190)bass+=energy;
        if(hz>=400&&hz<=2000)mid+=energy;
      }
      return bass>1e-10&&mid>1e-10?10*Math.log10(bass/mid):null;
    }
    let config=normalize(),params=profileParameters(config),style="rainy",noiseSource=null,noiseKind="off",lastMusic=0,randomAt=0,appliedRevision=0,lastInput=null,lastOutput=null,disposed=false,noiseActive=false;
    const set=(p,v,t=.045)=>{const now=ctx.currentTime;p.cancelScheduledValues(now);p.setTargetAtTime(v,now,t)};
    function changeNoise(kind){
      if(kind===noiseKind)return;
      if(noiseSource){try{noiseSource.stop()}catch{}noiseSource.disconnect();noiseSource=null}
      noiseKind=kind;set(noiseGain.gain,0,.015);noiseActive=false;
      if(kind!=="off"){noiseSource=ctx.createBufferSource();noiseSource.buffer=noiseBuffer(ctx,kind);noiseSource.loop=true;noiseSource.connect(noiseFilter);noiseSource.start();set(noiseFilter.frequency,kind==="rain"?5000:3600)}
    }
    const chooseStyle=()=>{const choices=Object.keys(LOFI).filter(x=>x!==style);return choices[Math.floor(Math.random()*choices.length)]};
    function tune(){
      params=profileParameters(config,style);
      set(hp.frequency,params.hp);set(lp.frequency,Math.min(ctx.sampleRate*.48,params.lp));set(low.frequency,params.lowHz);set(low.gain,params.low);set(mid.frequency,params.midHz);set(mid.Q,params.midQ);set(mid.gain,params.mid);set(high.gain,params.high);
      const worklet=!!(hardNode&&!hardBroken),i=params.kick;
      set(limiter.threshold,i?-1:-2);set(limiter.release,i ? .075 : .10);
      set(normalIn.gain,worklet&&i?0:1);set(hardIn.gain,worklet&&i?1:0);set(kickBand.gain,worklet?0:.65*i*Math.min(1.5,config.hardstyleStrength));
      if(hardNode&&!hardBroken){
        set(hardNode.parameters.get("intensity"),i,.012);
        const adaptive=config.effect==="hardstyle"&&config.hardstyleAuto;
        if(adaptive!==kickAdaptive){kickAdaptive=adaptive;kickAnalysis=null;hardNode.port?.postMessage({type:"adaptive",enabled:adaptive});}
        if(kickStrength!==config.hardstyleStrength){kickStrength=config.hardstyleStrength;hardNode.port?.postMessage({type:"strength",value:kickStrength});}
        if(kickRequestMode!==config.hardstyleKick){kickRequestMode=config.hardstyleKick;hardNode.port?.postMessage({type:"mode",mode:kickRequestMode});}
      }
      set(pre.gain,params.preamp);drive.curve=curve(params.drive);
      set(comp.threshold,params.comp?-14-params.comp*20:0);set(comp.ratio,1+params.comp*3);
      const ir=params.hall?(hallIR??=impulse(ctx,true)):roomIR;if(rev.buffer!==ir)rev.buffer=ir;
      set(wet.gain,params.wet);set(direct.gain,1-params.wet*.2);set(depth.gain,params.pan);set(osc.frequency,1/params.period);
      set(effect.gain,params.bypass?0:1);set(bypass.gain,params.bypass?1:0);
      changeNoise(params.noiseLevel>0?params.noise:"off");appliedRevision++;
    }
    function apply(value){
      if(disposed)throw Error("DSP disposed");
      const next=normalize(value);
      if(JSON.stringify(next)===JSON.stringify(config)&&appliedRevision)return;
      const enteringRandom=next.effect==="lofi"&&next.lofiStyle==="random"&&(config.effect!=="lofi"||config.lofiStyle!=="random");
      const volumeOnly=appliedRevision&&Object.keys(next).every(k=>k==="tabVolume"||JSON.stringify(next[k])===JSON.stringify(config[k]));
      config=next;
      set(master.gain,config.tabVolume,.025);
      if(volumeOnly)return;
      const eqActive=config.eqEnabled&&config.eqBands.some(v=>v!==0);
      eqFilters.forEach((band,i)=>set(band.gain,config.eqBands[i]));
      set(eqPre.gain,Math.pow(10,-Math.max(0,...config.eqBands)/20));
      set(eqDry.gain,eqActive?0:1);set(eqWet.gain,eqActive?1:0);
      if(config.effect==="lofi"&&config.lofiStyle==="random"){
        if(enteringRandom){style=chooseStyle();randomAt=ctx.currentTime+18+Math.random()*17}
      }else{style=config.lofiStyle==="random"?"rainy":config.lofiStyle;randomAt=0}
      tune();
    }
    function setKickSamples(samples,state){
      if(disposed||!hardNode||hardBroken)return;
      kickAvailable=Object.keys(samples).filter(k=>samples[k]?.length);
      kickState=state;
      hardNode.port?.postMessage({type:"samples",samples});
    }
    function spectrum(){
      if(typeof output.getFloatFrequencyData!=="function")return [];
      output.getFloatFrequencyData(outSpectrum);
      return Array.from({length:48},(_,i)=>{
        const lo=Math.max(1,Math.floor(30*Math.pow(16000/30,i/48)*output.fftSize/ctx.sampleRate));
        const hi=Math.min(outSpectrum.length,Math.max(lo+1,Math.ceil(30*Math.pow(16000/30,(i+1)/48)*output.fftSize/ctx.sampleRate)));
        let peak=-100;for(let j=lo;j<hi;j++)if(Number.isFinite(outSpectrum[j]))peak=Math.max(peak,outSpectrum[j]);
        return Math.max(0,Math.min(1,(peak+90)/70));
      });
    }
    function tick(){
      if(disposed)return null;
      lastInput=stats(input,inBuffer);lastOutput=stats(output,outBuffer);
      if(lastInput.rms>0.00015)lastMusic=ctx.currentTime;
      const audible=lastInput.rms>0.00005, recent=lastMusic>0&&ctx.currentTime-lastMusic<.6;
      if(randomAt&&ctx.currentTime>=randomAt){style=chooseStyle();randomAt=ctx.currentTime+18+Math.random()*17;tune()}
      const nextNoise=!!(recent&&params.noiseLevel>0&&noiseKind!=="off");
      if(nextNoise!==noiseActive||nextNoise){
        noiseActive=nextNoise;set(noiseGain.gain,noiseActive?params.noiseLevel*.22:0,.12);
      }
      let bassDeltaDb=null;
      if(config.effect==="bass"&&audible){const a=bassRatio(input,inSpectrum),b=bassRatio(output,outSpectrum);if(a!==null&&b!==null)bassDeltaDb=b-a}
      return {spectrum:spectrum(),context:ctx.state,tabVolume:config.tabVolume,masterGain:master.gain.value,effect:config.effect,kickRoute:params.kick?(hardNode&&!hardBroken?"worklet":"native"):null,kickHits:params.kick&&hardNode&&!hardBroken?kickHits:null,kickSample:!!(params.kick&&hardNode&&!hardBroken&&(config.hardstyleKick==="random"?kickAvailable.length:kickAvailable.includes(config.hardstyleKick))),kickAvailable,kickState,kickAnalysis:params.kick&&kickAdaptive?kickAnalysis:null,kickMode:config.hardstyleKick,bassDeltaDb,bassShelfDb:config.effect==="bass"?params.low:null,style:config.effect==="lofi"?style:null,eqEnabled:config.eqEnabled,bypass:params.bypass&&!(config.eqEnabled&&config.eqBands.some(v=>v!==0)),input:lastInput,output:lastOutput,hasSignal:audible,outputSignal:lastOutput.rms>0.00005,noiseActive,revision:appliedRevision};
    }
    function dispose(){
      if(disposed)return;disposed=true;
      try{osc.stop()}catch{};if(noiseSource)try{noiseSource.stop()}catch{};
      for(const node of [source,input,output,master,mix,eqDry,eqWet,eqPre,...eqFilters,bypass,effect,normalIn,hardIn,kickHP,kickLP,kickDrive,kickBand,hardNode,pre,hp,low,mid,high,lp,drive,comp,direct,rev,wet,pan,osc,depth,limiter,noiseFilter,noiseGain,noiseSource])try{node?.disconnect()}catch{}
    }
    apply(config);
    return {apply,tick,dispose,setKickSamples};
  }
  globalThis.YMDSP=Object.freeze({create,profileParameters});
})();

