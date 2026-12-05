import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ROOT, provisionFixture, COOKIE_SENTINEL, REFRESH_SENTINEL } from './helpers';
import type { LoginDiagnostic, CredentialDiagnostic } from '../src/shared/diagnostics';

const entry = process.env.ALEXA_TEST_INSTALLED_ENTRY ?? path.join(ROOT, 'bin/alexa-cli.js');
const executionCwd = process.env.ALEXA_TEST_INSTALLED_CWD ?? ROOT;
const preload = path.join(ROOT, 'dist/test/onboarding-preload.js');
const privateOutput = 'SYNTHETIC-PRIVATE-PROVIDER-OUTPUT';
type Mode = 'reader-timeout' | 'reader-exit' | 'writer-uncertain';
function setup(mode: Mode) {
  const f = provisionFixture(false, false);
  const count = f.storage + '.writes';
  const readCount = f.storage + '.reads';
  const writer = [
    "const fs=require('node:fs');",
    "fs.writeFileSync(process.argv[1],fs.readFileSync(0),{mode:0o600});",
    "fs.appendFileSync(process.argv[2],'1');",
    mode === 'writer-uncertain' ? "process.stderr.write(process.argv[3]);process.exitCode=7;" : '',
  ].join('');
  const reader = [
    "const fs=require('node:fs');",
    "fs.appendFileSync(process.argv[3],'1');",
    "if(fs.existsSync(process.argv[1])){",
    mode === 'reader-timeout' ? "process.stderr.write(process.argv[2]);setInterval(()=>{},1000);" :
      mode === 'reader-exit' ? "process.stderr.write(process.argv[2]);process.exitCode=9;" :
      "process.stdout.write(fs.readFileSync(process.argv[1]));",
    "}",
  ].join('');
  f.configuration.credentialStore = {
    read: { command: process.execPath, args: ['-e', reader, f.storage, privateOutput, readCount], inheritEnv: [] },
    write: { command: process.execPath, args: ['-e', writer, f.storage, count, privateOutput], inheritEnv: [] },
  };
  fs.writeFileSync(f.location, JSON.stringify(f.configuration), { mode: 0o600 });
  const env = { ...process.env, ALEXA_DIAGNOSTICS: 'debug', ALEXA_DIAGNOSTICS_FORMAT: 'json', ALEXA_PERMISSIONS: 'auth:login,devices:read' };
  const cli = (args: string[]) => spawnSync(process.execPath, ['-r', preload, entry, '--config', f.location, ...args],
    { cwd: executionCwd, env, encoding: 'utf8', timeout: 50000 });
  return { ...f, env, cli, writes: () => fs.readFileSync(count, 'utf8').length,
    reads: () => fs.existsSync(readCount) ? fs.readFileSync(readCount, 'utf8').length : 0 };
}
function safe(value: string) {
  for (const secret of [privateOutput, COOKIE_SENTINEL, REFRESH_SENTINEL]) assert.equal(value.includes(secret), false);
}
function lastError(stderr: string): { code: string; diagnostic?: LoginDiagnostic } {
  const record = stderr.trim().split('\n').filter(line => line.startsWith('{"error":')).at(-1);
  assert.ok(record, 'structured CLI error missing');
  return (JSON.parse(record) as { error: { code: string; diagnostic?: LoginDiagnostic } }).error;
}
function readback(detail: LoginDiagnostic | undefined, reason: CredentialDiagnostic['reason']) {
  assert.equal(detail?.stage, 'post_write_readback');
  assert.equal(detail?.reason, 'readback_unavailable');
  assert.equal(detail?.cause?.operation, 'read');
  assert.equal(detail?.cause?.reason, reason);
  assert.equal(detail?.cause?.timeoutMs, 15000);
  assert.equal(detail?.writeDisposition, 'acknowledged');
  assert.ok(detail?.id);
  assert.ok(detail?.attemptId);
}

void test('real CLI subprocess: writer commits once and a reader timeout remains WRITE_UNCERTAIN', { timeout: 120000 }, () => {
  const f = setup('reader-timeout');
  try {
    const login = f.cli(['login']);
    assert.equal(login.status, 1, login.stderr);
    assert.equal(login.stdout, '');
    const error = lastError(login.stderr);
    assert.equal(error.code, 'WRITE_UNCERTAIN');
    readback(error.diagnostic, 'timeout');
    assert.ok((error.diagnostic?.cause?.elapsedMs ?? 0) >= 14000);
    assert.ok(fs.existsSync(f.storage));
    assert.equal(f.writes(), 1);
    safe(login.stdout + login.stderr);
  } finally { f.cleanup(); }
});

void test('real CLI subprocess: uncertain writer with matching readback verifies without replay', { timeout: 120000 }, () => {
  const f = setup('writer-uncertain');
  try {
    const login = f.cli(['login']);
    assert.equal(login.status, 0, login.stderr);
    const result = JSON.parse(login.stdout) as { state: string; writeDisposition?: string; writeDiagnostic?: CredentialDiagnostic };
    assert.equal(result.state, 'ready');
    assert.equal(result.writeDisposition, 'uncertain');
    assert.equal(result.writeDiagnostic?.reason, 'nonzero_exit');
    assert.equal(result.writeDiagnostic?.exitCode, 7);
    assert.equal(result.writeDiagnostic?.dispatch, 'possibly_dispatched');
    assert.equal(f.writes(), 1);
    assert.equal(f.cli(['getDevices']).status, 0);
    assert.equal(f.writes(), 1);
    safe(login.stdout + login.stderr);
  } finally { f.cleanup(); }
});

void test('real stdio MCP: committed write, failing reader, independent read-only CLI status and safe diagnostics', { timeout: 120000 }, async () => {
  const f = setup('reader-exit');
  const env = Object.fromEntries(Object.entries(f.env).filter((e): e is [string, string] => typeof e[1] === 'string'));
  const transport = new StdioClientTransport({ command: process.execPath,
    args: ['-r', preload, entry, '--mcp', '--config', f.location], cwd: executionCwd, env, stderr: 'pipe' });
  const client = new Client({ name: 'diagnostic-acceptance', version: '1' });
  let stderr = '';
  try {
    await client.connect(transport);
    transport.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8'); });
    const started = await client.callTool({ name: 'login' });
    const attempt = (started.structuredContent as { result?: { id?: string } } | undefined)?.result?.id;
    assert.ok(attempt);
    let result: { state?: string; error?: string; diagnostic?: LoginDiagnostic } | undefined;
    const deadline = Date.now() + 30000;
    do {
      const status = await client.callTool({ name: 'get_auth_status', arguments: { attemptId: attempt } });
      result = (status.structuredContent as { result?: typeof result } | undefined)?.result;
      if (result?.state === 'failed') break;
      await new Promise(resolve => setTimeout(resolve, 50));
    } while (Date.now() < deadline);
    assert.equal(result?.state, 'failed');
    assert.equal(result?.error, 'WRITE_UNCERTAIN');
    readback(result?.diagnostic, 'nonzero_exit');
    assert.equal(result?.diagnostic?.cause?.exitCode, 9);
    assert.equal(result?.diagnostic?.attemptId, attempt);
    const cli = f.cli(['auth', 'status']);
    assert.equal(cli.status, 0, cli.stderr);
    assert.equal(JSON.parse(cli.stdout).credentials, 'unavailable');
    assert.equal(f.writes(), 1);
    // The local operator removes the commands from the private file. Status without the attempt ID still
    // reports the uncertain write, and no reader runs.
    const settingsOnly = { schemaVersion: f.configuration.schemaVersion, amazon: f.configuration.amazon,
      authentication: f.configuration.authentication };
    fs.writeFileSync(f.location, JSON.stringify(settingsOnly), { mode: 0o600 });
    const reads = f.reads();
    const global = await client.callTool({ name: 'get_auth_status' });
    const kept = (global.structuredContent as { result?: { configuration?: string; attempt?: typeof result } } | undefined)?.result;
    assert.equal(kept?.configuration, 'credential_commands_required');
    assert.deepEqual(kept?.attempt, result);
    const unprovisioned = f.cli(['auth', 'status']);
    assert.equal(unprovisioned.status, 0, unprovisioned.stderr);
    assert.equal(JSON.parse(unprovisioned.stdout).configuration, 'credential_commands_required');
    assert.equal(f.reads(), reads);
    assert.equal(f.writes(), 1);
    safe(JSON.stringify([started, result, global]) + cli.stdout + cli.stderr + unprovisioned.stdout + unprovisioned.stderr + stderr);
  } finally { await client.close(); f.cleanup(); }
});
