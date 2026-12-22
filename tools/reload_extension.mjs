#!/usr/bin/env node
/**
 * Reloads an unpacked MV3 extension via CDP and reinjects content scripts.
 * Usage: node reload_extension.mjs --port=9223 [--extension-id=...] [--dev-build-dir=...]
 */
import http from 'node:http';

const args = Object.fromEntries(process.argv.slice(2).map(a => {
  const m = a.match(/^--([^=]+)=(.*)$/); return m ? [m[1], m[2]] : [a.replace(/^--/,''), true];
}));
const PORT = Number(args.port || 9223);
const WANT_ID = args['extension-id'] || null;
const DEV_BUILD_DIR = args['dev-build-dir'] || null;

function getJson(pathname) {
  return new Promise((resolve, reject) => {
    const req = http.get({hostname:'127.0.0.1', port:PORT, path:pathname, timeout:2000}, res => {
      let data=''; res.on('data', c=>data+=c); res.on('end', ()=>{ try{resolve(JSON.parse(data))}catch(e){reject(new Error('Bad JSON from '+pathname+': '+data.slice(0,200)))} });
    });
    req.on('timeout', ()=>{ req.destroy(); reject(new Error('timeout')); });
    req.on('error', reject);
  });
}

class CDP {
  constructor(wsUrl) { this.wsUrl = wsUrl; this.id = 0; this.pending = new Map(); this.ws = null; }
  async open() {
    const ws = new WebSocket(this.wsUrl);
    this.ws = ws;
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, {once:true});
      ws.addEventListener('error', (e)=>reject(new Error('WS error: '+(e.message||'connect failed'))), {once:true});
    });
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data));
      if (msg.id && this.pending.has(msg.id)) { this.pending.get(msg.id)(msg); this.pending.delete(msg.id); }
    });
    return this;
  }
  call(method, params={}, sessionId) {
    const id = ++this.id;
    const payload = {id, method, params};
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const t = setTimeout(()=>{ this.pending.delete(id); reject(new Error('timeout '+method)); }, 5000);
      this.pending.set(id, (msg)=>{ clearTimeout(t); if (msg.error) reject(new Error(method+': '+msg.error.message)); else resolve(msg.result); });
      this.ws.send(JSON.stringify(payload));
    });
  }
  close() { try { this.ws?.close(); } catch {} }
}

async function evaluate(session, cdp, expression, sessionId) {
  const r = await cdp.call('Runtime.evaluate', {expression, awaitPromise:true, returnByValue:true}, sessionId);
  if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.text || JSON.stringify(r.exceptionDetails.exception||{})));
  return r.result ? r.result.value : undefined;
}

async function findExtensionTarget() {
  const list = await getJson('/json/list');
  // Prefer service worker target
  const candidates = list.filter(t => t.type === 'service_worker' && /chrome-extension:\/\/[a-p]{32}\//.test(t.url));
  for (const t of candidates) {
    const id = (t.url.match(/chrome-extension:\/\/([a-p]{32})\//) || [])[1];
    if (WANT_ID && id !== WANT_ID) continue;
    return { target: t, extensionId: id };
  }
  // Any extension page
  const pages = list.filter(t => /chrome-extension:\/\/[a-p]{32}\//.test(t.url||''));
  for (const t of pages) {
    const id = (t.url.match(/chrome-extension:\/\/([a-p]{32})\//) || [])[1];
    if (WANT_ID && id !== WANT_ID) continue;
    return { target: t, extensionId: id, isPage: true };
  }
  return null;
}

async function main() {
  let version;
  try { version = await getJson('/json/version'); }
  catch (e) {
    console.log(JSON.stringify({ok:false, error:'Cannot connect to Edge CDP on port '+PORT+'. Is Edge launched with --remote-debugging-port='+PORT+'? ('+e.message+')'}));
    process.exit(2);
  }

  const found = await findExtensionTarget();
  if (!found) {
    console.log(JSON.stringify({ok:false, error:'No Music Enhancer extension target found. Open the extension popup once or make sure Edge was started with --load-extension="'+(DEV_BUILD_DIR||'')+'".', hint:'Open edge://extensions and ensure the dev build is loaded, then click the extension icon once.'}));
    process.exit(3);
  }

  const { target, extensionId } = found;
  const browserWs = version.webSocketDebuggerUrl;
  if (!browserWs) {
    console.log(JSON.stringify({ok:false, error:'No browser webSocketDebuggerUrl', extensionId}));
    process.exit(4);
  }

  const cdp = new CDP(browserWs);
  await cdp.open();
  try {
    // Attach to the extension target
    const {sessionId} = await cdp.call('Target.attachToTarget', {targetId: target.id, flatten: true});
    await cdp.call('Runtime.enable', {}, sessionId);

    // Confirm it's Music Enhancer
    let name = null;
    try {
      name = await evaluate(null, cdp, `(function(){ try { return chrome.runtime.getManifest().name; } catch(e){ return String(e); } })()`, sessionId);
    } catch(e) { name = null; }

    if (name && name !== 'Music Enhancer') {
      // not ours; if user specified id trust it, else fail
      if (!WANT_ID) {
        console.log(JSON.stringify({ok:false, error:'Found extension "'+name+'" ('+extensionId+') but expected Music Enhancer. Pass --extension-id to target the right one.', extensionId}));
        process.exit(5);
      }
    }

    // Ask SW to reinject content scripts before reload (best effort - SW may be target)
    try {
      await evaluate(null, cdp, `(async function(){ try { if (typeof __meReinjectMusicTabs === 'function') await __meReinjectMusicTabs(); } catch(e){} return true; })()`, sessionId);
    } catch {}

    // Reload the extension
    try {
      await evaluate(null, cdp, `(function(){ setTimeout(()=>{ try{ chrome.runtime.reload(); }catch(e){ console.error(e); } }, 100); return 'reloading'; })()`, sessionId);
    } catch (e) {
      // reload kills the context - this error is expected
      const msg = String(e.message||e);
      if (!/target|session|context|close|disconnect/i.test(msg)) {
        // real error
        console.log(JSON.stringify({ok:false, error:'reload eval failed: '+msg, extensionId, name}));
        process.exit(6);
      }
    }

    // Give it a moment, then try to wake the new SW by opening popup target via browser
    await new Promise(r=>setTimeout(r,800));

    // Wake SW by creating a dummy extension page target then closing it
    let reinjected = false;
    try {
      // Try to find the new SW
      const list2 = await getJson('/json/list');
      const sw2 = list2.find(t => t.type === 'service_worker' && t.url.includes('chrome-extension://'+extensionId+'/'));
      if (sw2) {
        const {sessionId: sid2} = await cdp.call('Target.attachToTarget', {targetId: sw2.id, flatten: true});
        await cdp.call('Runtime.enable', {}, sid2);
        try {
          const r = await evaluate(null, cdp, `(async function(){ try { if (typeof __meReinjectMusicTabs==='function') return await __meReinjectMusicTabs(); return {ok:false,error:'no hook'}; } catch(e){ return {ok:false,error:String(e&&e.message||e)}; } })()`, sid2);
          reinjected = r;
        } catch {}
      } else {
        // Wake by navigating a created target to extension page (popup)
        try {
          const {targetId} = await cdp.call('Target.createTarget', {url: 'chrome-extension://'+extensionId+'/popup.html', newWindow: false, background: true});
          await new Promise(r=>setTimeout(r,1000));
          // reinject via the popup page context
          const list3 = await getJson('/json/list');
          const popup = list3.find(t => t.url.includes('chrome-extension://'+extensionId+'/popup.html'));
          if (popup) {
            const {sessionId: sid3} = await cdp.call('Target.attachToTarget', {targetId: popup.id, flatten: true});
            await cdp.call('Runtime.enable', {}, sid3);
            try {
              // Ask worker to reinject via messaging
              await evaluate(null, cdp, `(async()=>{ try{ await chrome.runtime.sendMessage({target:'YM_DEV',type:'DEV_REINJECT'}); return true;}catch(e){return String(e);} })()`, sid3);
              reinjected = {ok:true, via:'popup'};
            } catch {}
            try { await cdp.call('Target.closeTarget', {targetId}); } catch {}
          }
        } catch(e) {
          // ignore
        }
      }
    } catch {}

    console.log(JSON.stringify({ok:true, extensionId, name, reloaded:true, reinjected}));
  } finally {
    cdp.close();
  }
}

main().catch(e => { console.log(JSON.stringify({ok:false, error:String(e.message||e), stack:String(e.stack||'')})); process.exit(1); });
