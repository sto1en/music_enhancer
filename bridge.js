(() => {
  "use strict";
  // The dev reload hook may reinject into the same isolated world.
  if(globalThis.__YM_BRIDGE_V512__)return;
  globalThis.__YM_BRIDGE_V512__=true;
  const {KEY,normalize}=YMSettings;
  let config=normalize(),loaded=false,lastReport=0;
  const send=()=>window.postMessage({type:"YM_V5_RATE_SETTINGS",config},"*");
  // Use the callback transport used by the confirmed-working Nightcore build.
  chrome.storage.local.get(KEY,d=>{if(chrome.runtime.lastError||loaded)return;config=normalize(d[KEY]);loaded=true;send()});
  chrome.storage.onChanged.addListener((changes,area)=>{if(area==="local"&&changes[KEY]){config=normalize(changes[KEY].newValue);loaded=true;send()}});
  window.addEventListener("message",e=>{
    if(e.source!==window||e.data?.type!=="YM_V5_RATE_STATUS")return;
    const s=e.data.status;
    if(s?.version!=="5.0.1"||Date.now()-lastReport<400)return;
    lastReport=Date.now();
    chrome.runtime.sendMessage({target:"YM_WORKER",type:"RATE_REPORT",status:s}).catch(()=>{});
  });
  // Retry initial delivery only until the MAIN controller acknowledges it.
  let acknowledged=false;
  window.addEventListener("message",e=>{if(e.source===window&&e.data?.type==="YM_V5_RATE_STATUS"&&e.data.status?.version==="5.0.1")acknowledged=true});
  setInterval(()=>{if(loaded&&!acknowledged)send()},2000);
})();
