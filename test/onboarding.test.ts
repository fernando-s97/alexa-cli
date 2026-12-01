import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ROOT, REFRESH_SENTINEL, COOKIE_SENTINEL, provisionFixture } from './helpers';

const entry = path.join(ROOT, 'bin/alexa-cli.js');
const preload = path.join(ROOT, 'dist/test/onboarding-preload.js');

test('executable setup, browser callback and read-only CLI operation use external commands', { timeout: 120000 }, () => {
  const fixture = provisionFixture(false, false);
  const call = (args: string[], input?: string, fail = false) => spawnSync(process.execPath,
    ['-r', preload, entry, '--config', fixture.location, ...args],
    { cwd: ROOT, env: { ...process.env, ...(fail ? { ALEXA_TEST_LOGIN_FAIL: '1' } : {}) }, input, encoding: 'utf8', timeout: 30000 });
  try {
    const setup = call(['setup'], JSON.stringify(fixture.configuration));
    assert.equal(setup.status, 0, setup.stderr);
    assert.equal(fs.existsSync(fixture.storage), false);
    const login = call(['login']);
    assert.equal(login.status, 0, login.stderr);
    assert.equal(JSON.parse(login.stdout).state, 'ready');
    assert.match(login.stderr, /127\.0\.0\.1:4321/);
    const devices = call(['getDevices']);
    assert.equal(devices.status, 0, devices.stderr);
    assert.deepEqual(JSON.parse(devices.stdout), { method: 'getDevices' });
    const previous = fs.readFileSync(fixture.storage, 'utf8');
    const failed = call(['login'], undefined, true);
    assert.notEqual(failed.status, 0);
    assert.equal(fs.readFileSync(fixture.storage, 'utf8'), previous);
    for (const result of [setup, login, devices, failed]) {
      assert.equal((result.stdout + result.stderr).includes(REFRESH_SENTINEL), false);
      assert.equal((result.stdout + result.stderr).includes(COOKIE_SENTINEL), false);
    }
  } finally { fixture.cleanup(); }
});

test('executable stdio MCP discovers and authenticates against external command fixture', { timeout: 120000 }, async () => {
  const fixture = provisionFixture(true, false);
  const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => typeof e[1] === 'string'));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['-r', preload, entry, '--mcp', '--config', fixture.location],
    cwd: ROOT, env, stderr: 'pipe',
  });
  const client = new Client({ name: 'onboarding-mcp-fixture', version: '0.0.0' });
  try {
    await client.connect(transport);
    const names = async () => (await client.listTools()).tools.map(t => t.name).sort();
    const before = await names();
    assert.ok(before.includes('login'));
    assert.ok(before.includes('getDevices'));
    const missing = await client.callTool({ name: 'getDevices' });
    assert.equal(missing.isError, true);
    assert.equal(missing.structuredContent, undefined);
    const login = await client.callTool({ name: 'login' });
    assert.notEqual(login.isError, true);
    const attempt = (login.structuredContent as { result?: { id: string } } | undefined)?.result;
    assert.ok(attempt?.id);
    let ready = false;
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      const status = await client.callTool({ name: 'get_auth_status', arguments: { attemptId: attempt.id } });
      const state = (status.structuredContent as { result?: { state?: string } } | undefined)?.result?.state;
      if (state === 'ready') { ready = true; break; }
      if (state === 'failed' || state === 'cancelled' || state === 'expired') break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(ready, true);
    const devices = await client.callTool({ name: 'getDevices' });
    assert.deepEqual(devices.structuredContent, { result: { method: 'getDevices' } });
    assert.equal(JSON.stringify(devices).includes(REFRESH_SENTINEL), false);
    assert.deepEqual(await names(), before);
  } finally { await client.close(); fixture.cleanup(); }
});
