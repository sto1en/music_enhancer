"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {spawnSync} = require("node:child_process");
const exe = path.resolve(process.argv[2]);
const home = path.dirname(exe);
const root = fs.mkdtempSync(path.join(os.tmpdir(),"me-updater-"));
const origin = "chrome-extension://oidgjkcoilgcbpbmmpeclbhkapepdkjp/";
const config = path.join(home,"host-config.json");
assert.ok(!fs.existsSync(config), "Test executable must be in an isolated folder");
function request(data, caller = origin, lengthOverride) {
  const b = Buffer.from(JSON.stringify(data));
  const l = Buffer.alloc(4);
  l.writeUInt32LE(lengthOverride ?? b.length);
  const p = spawnSync(exe,[caller],{input:Buffer.concat([l,b]),timeout:5000});
  assert.equal(p.status,0,p.stderr?.toString());
  assert.equal(p.stdout.readUInt32LE(0),p.stdout.length-4);
  return JSON.parse(p.stdout.subarray(4));
}
try {
  fs.writeFileSync(config,JSON.stringify({tools:root,origin}));
  const cmd = path.join(root,"command.txt");
  assert.equal(request({action:"status"}).online,false);
  assert.equal(request({action:"update"}).ok,false);
  fs.writeFileSync(path.join(root,"state.json"),JSON.stringify({version:"5.1.1",lastCommit:"abc",status:"watching"}));
  assert.equal(request({action:"status"}).online,true);
  assert.equal(request({action:"update"}, "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/").ok,false);
  assert.equal(request({action:"execute",command:"quit"}).ok,false);
  assert.equal(request({action:"update"},origin,20000).ok,false);
  assert.equal(fs.existsSync(cmd),false);
  assert.equal(request({action:"update",path:"other",command:"quit"}).queued,true);
  assert.equal(fs.readFileSync(cmd,"utf8"),"update");
  fs.writeFileSync(cmd,"pause");
  assert.equal(request({action:"update"}).queued,true);
  assert.equal(fs.readFileSync(cmd,"utf8"),"pause");
  console.log("Native host: origin, protocol, offline state, command allowlist and queue tests passed");
} finally {
  fs.rmSync(config,{force:true});
  fs.rmSync(root,{recursive:true,force:true});
}
