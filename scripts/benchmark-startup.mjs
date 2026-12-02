import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import process from 'node:process';
import { log } from 'node:console';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entry = path.join(root, 'bin/alexa-cli.js');
const load = createRequire(import.meta.url);
const { provisionFixture } = load('../dist/test/helpers.js');
const preload = path.join(root, 'dist/test/onboarding-preload.js');
const fixture = provisionFixture();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alexa-benchmark-'));
const samples = 7;
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([name, value]) =>
  typeof value === 'string' && ['PATH','HOME','USERPROFILE','LOCALAPPDATA','APPDATA','SYSTEMROOT','WINDIR','TEMP','TMP','TMPDIR','LANG','LC_ALL'].includes(name.toUpperCase())));
const safe = { ...cleanEnv, ALEXA_CONFIG_PATH: path.join(dir, 'missing.json'), ALEXA_PERMISSIONS: '', ALEXA_DIAGNOSTICS: 'off' };
function stats(values) {
  const ordered = [...values].sort((a,b)=>a-b);
  return { samples: values.map(v=>Math.round(v*10)/10), medianMs: Math.round(ordered[Math.floor(ordered.length/2)]*10)/10,
    maxMs: Math.round(ordered.at(-1)*10)/10 };
}
function cli(args, env, synthetic = false) {
  const start = performance.now();
  const child = spawnSync(process.execPath, [...(synthetic ? ['-r', preload] : []), entry, ...args],
    { cwd: root, env, encoding: 'utf8', timeout: 30000 });
  assert.equal(child.status, 0, 'CLI benchmark failed');
  return performance.now()-start;
}
async function mcp(env, synthetic) {
  const start = performance.now();
  const transport = new StdioClientTransport({ command: process.execPath,
    args: [...(synthetic ? ['-r', preload] : []), entry, '--mcp'], cwd: root, env, stderr: 'pipe' });
  const client = new Client({ name: 'startup-benchmark', version: '1' });
  try {
    await client.connect(transport);
    const initialize = performance.now()-start;
    const t = performance.now(); const tools = await client.listTools(); const discovery = performance.now()-t;
    assert.ok(tools.tools.some(tool=>tool.name==='getDevices'));
    const timings = [];
    if(synthetic) for(let n=0;n<3;n++){
      const began=performance.now();
      const result=await client.callTool({name:'getDevices'});
      assert.equal(result.isError,undefined);
      timings.push(performance.now()-began);
    }
    return { initialize, discovery, timings };
  } finally { await client.close(); }
}
try {
  const measurements = { version: [], help: [], discovery: [], initialize: [], cliRead: [],
    firstRead: [], warmRead: [], debugFirstRead: [], debugWarmRead: [] };
  const read = { ...safe, ALEXA_CONFIG_PATH: fixture.location, ALEXA_PERMISSIONS: 'devices:read' };
  for(let i=0;i<samples;i++){
    measurements.version.push(cli(['--version'],safe));
    measurements.help.push(cli(['--help'],safe));
    const plain=await mcp(safe,false); measurements.initialize.push(plain.initialize); measurements.discovery.push(plain.discovery);
    measurements.cliRead.push(cli(['getDevices'],read,true));
    for(const debug of (i%2 ? [true,false] : [false,true])){
      const r=await mcp({...read,ALEXA_DIAGNOSTICS:debug?'debug':'off'},true);
      (debug?measurements.debugFirstRead:measurements.firstRead).push(r.timings[0]);
      (debug?measurements.debugWarmRead:measurements.warmRead).push(...r.timings.slice(1));
    }
  }
  log(JSON.stringify({kind:'startup_benchmark',revision:process.env.ALEXA_BENCHMARK_REVISION??'unspecified',
    platform:process.platform,arch:process.arch,node:process.versions.node,
    results:Object.fromEntries(Object.entries(measurements).map(([key,v])=>[key,stats(v)]))}));
} finally { fixture.cleanup(); fs.rmSync(dir,{recursive:true,force:true}); }
