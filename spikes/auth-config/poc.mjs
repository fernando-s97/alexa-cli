import process from 'node:process';
import { Buffer } from 'node:buffer';
import { setTimeout, clearTimeout } from 'node:timers';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, readFile, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { posix, win32, join } from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

// Isolated synthetic model. No SDK, production code, Amazon or real secret manager.
function resolvePath(platform, home, env = {}, override) {
  const p = platform === 'win32' ? win32 : posix;
  const explicit = override ?? env.ALEXA_CONFIG_PATH;
  if (explicit !== undefined) { if (!p.isAbsolute(explicit)) throw Error('INVALID_CONFIG_PATH'); return explicit; }
  const base = platform === 'win32' ? env.LOCALAPPDATA : platform === 'darwin' ? p.join(home, 'Library/Application Support') : p.isAbsolute(env.XDG_CONFIG_HOME || '') ? env.XDG_CONFIG_HOME : p.join(home, '.config');
  if (!base || !p.isAbsolute(base)) throw Error('INVALID_CONFIG_PATH');
  return p.join(base, 'alexa-cli', 'config.json');
}
function run(args, input = '', timeout = 1000, limit = 32768) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { shell: false, stdio: ['pipe','pipe','pipe'] });
    const chunks = []; let size = 0, failure; let errSize = 0;
    const abort = code => { failure ||= code; child.kill('SIGKILL'); };
    const timer = setTimeout(() => abort('TIMEOUT'), timeout);
    child.stdout.on('data', b => { size += b.length; if (size > limit) abort('OUTPUT_LIMIT'); else chunks.push(b); });
    child.stderr.on('data', b => { errSize += b.length; if (errSize > limit) abort('OUTPUT_LIMIT'); });
    child.stdin.on('error', () => {});
    child.on('error', () => { failure ||= 'SPAWN_FAILED'; });
    child.on('close', code => { clearTimeout(timer); if (failure || code !== 0) reject(Error(failure || 'STORE_FAILED')); else resolve(Buffer.concat(chunks).toString('utf8')); });
    child.stdin.end(input);
  });
}
const registration = { cookie: 'SYNTHETIC_ONLY', opaque: 'x'.repeat(8192) };
const encode = JSON.stringify(registration);
const writeCode = "const fs=require('node:fs');fs.writeFileSync(process.argv[1],fs.readFileSync(0));process.stdout.write('ignored');";
const readCode = "process.stdout.write(require('node:fs').readFileSync(process.argv[1]));";

await test('SP-01: path rules and atomic replacement (Linux filesystem; other OS path simulation)', async () => {
  assert.equal(resolvePath('linux','/home/a',{XDG_CONFIG_HOME:'relative'}),'/home/a/.config/alexa-cli/config.json');
  assert.equal(resolvePath('linux','/home/a',{XDG_CONFIG_HOME:'/etc/a'}),'/etc/a/alexa-cli/config.json');
  assert.equal(resolvePath('darwin','/Users/a'),'/Users/a/Library/Application Support/alexa-cli/config.json');
  assert.equal(resolvePath('win32','C:\\Users\\a',{LOCALAPPDATA:'C:\\Users\\a\\AppData\\Local'}),'C:\\Users\\a\\AppData\\Local\\alexa-cli\\config.json');
  assert.equal(resolvePath('linux','/a',{ALEXA_CONFIG_PATH:'/env.json'},'/flag.json'),'/flag.json');
  assert.throws(()=>resolvePath('linux','/a',{ALEXA_CONFIG_PATH:'relative'}),/INVALID_CONFIG_PATH/);
  const d=await mkdtemp(join(tmpdir(),'alexa-config-')); try { const dir=join(d,'config'); await mkdir(dir,{mode:0o700}); const target=join(dir,'config.json'); const temp=join(dir,'tmp'); await writeFile(target,'{"version":0}',{mode:0o600}); await writeFile(temp,'{"version":1}',{mode:0o600,flag:'wx'}); await rename(temp,target); assert.equal(JSON.parse(await readFile(target,'utf8')).version,1); } finally { await rm(d,{recursive:true,force:true}); }
});
await test('SP-02: bounded stdin/stdout fixture roundtrip; literal argv, failure and limits', async () => {
  const d=await mkdtemp(join(tmpdir(),'alexa-store-')); try { const path=join(d,'store.json'); await run(['-e',writeCode,path],encode); assert.deepEqual(JSON.parse(await run(['-e',readCode,path])),registration); assert.equal(await run(['-e','process.stdout.write(process.argv[1])','$(echo injected); & |']), '$(echo injected); & |'); await assert.rejects(run(['-e','process.stderr.write("SYNTHETIC_ONLY");process.exit(7)']),e=>e.message==='STORE_FAILED'); await assert.rejects(run(['-e','setInterval(()=>{},1000)'],'',80),/TIMEOUT/); await assert.rejects(run(['-e','process.stdout.write("x".repeat(10000))'],'',1000,128),/OUTPUT_LIMIT/); } finally { await rm(d,{recursive:true,force:true}); }
});
await test('SP-03/04/05: shared guard, stable discovery, failed write and expiry (abstract model, not SDK/CLI)', async () => {
  let configured=false, durable=false, active=false, effects=0, pending; const catalog=['setup','login','get_auth_status','getDevices']; const list=()=>[...catalog];
  const execute=()=>{if(!configured)return 'CONFIGURATION_REQUIRED'; if(!active)return 'AUTHENTICATION_REQUIRED';effects++;return 'OK';};
  function login(write) { if(pending)return pending; const p=(async()=>{await write();durable=true;active=true;return 'AUTHENTICATED';})(); pending=p; p.finally(()=>{if(pending===p)pending=undefined;}).catch(()=>{}); return p; }
  assert.equal(execute(),'CONFIGURATION_REQUIRED');configured=true;assert.equal(execute(),'AUTHENTICATION_REQUIRED');await assert.rejects(login(async()=>{throw Error('WRITE_FAILED');}));assert.equal(durable,false);assert.equal(effects,0);
  let writes=0;const a=login(async()=>{writes++;await new Promise(r=>setTimeout(r,10));});const b=login(async()=>{writes++;});assert.equal(a,b);await a;assert.equal(writes,1);assert.equal(execute(),'OK');active=false;assert.equal(execute(),'AUTHENTICATION_REQUIRED');assert.deepEqual(list(),catalog);assert.equal(effects,1);
});
await test('SP-07: loopback mock callback, per-attempt nonce and shutdown', async () => {
  const id=randomUUID(); let completed=false; const server=createServer((req,res)=>{if(req.url!==`/complete/${id}`){res.writeHead(403).end();return;}completed=true;res.writeHead(200).end('ok');});
  await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);}); try { const addr=server.address();assert.equal(addr.address,'127.0.0.1');const base=`http://127.0.0.1:${addr.port}`;assert.equal((await globalThis.fetch(base+'/complete/wrong')).status,403);assert.equal(completed,false);assert.equal((await globalThis.fetch(base+'/complete/'+id)).status,200);assert.equal(completed,true); } finally { await new Promise((r,j)=>server.close(e=>e?j(e):r())); } assert.equal(server.listening,false);
});
