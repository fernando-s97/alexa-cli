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

void test('executable setup, browser callback and read-only CLI operation use external commands', { timeout: 120000 }, () => {
  const fixture = provisionFixture(false, false);
  const call = (args: string[], input?: string, fail = false) => spawnSync(process.execPath,
    ['-r', preload, entry, '--config', fixture.location, ...args],
    { cwd: ROOT, env: { ...process.env, ALEXA_PERMISSIONS: args[0] === 'setup' ? 'config:write' : args[0] === 'login' ? 'auth:login' : 'devices:read', ...(fail ? { ALEXA_TEST_LOGIN_FAIL: '1' } : {}) }, input, encoding: 'utf8', timeout: 30000 });
  try {
    const { schemaVersion, amazon, authentication, credentialStore } = fixture.configuration;
    const settings = { schemaVersion, amazon, authentication };
    const rejected = call(['setup'], JSON.stringify(fixture.configuration));
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, /INVALID_INPUT/);
    assert.equal(fs.existsSync(fixture.location), false);
    const setup = call(['setup'], JSON.stringify(settings));
    assert.equal(setup.status, 0, setup.stderr);
    assert.equal(JSON.parse(setup.stdout).state, 'credential_commands_required');
    assert.equal(fs.existsSync(fixture.storage), false);
    assert.match(call(['login']).stderr, /CREDENTIAL_COMMANDS_REQUIRED/);
    fs.writeFileSync(fixture.location, JSON.stringify({ ...settings, credentialStore }), { mode: 0o600 });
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

void test('executable stdio MCP discovers and authenticates against external command fixture', { timeout: 120000 }, async () => {
  const fixture = provisionFixture(true, false);
  const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => typeof e[1] === 'string'));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['-r', preload, entry, '--mcp', '--config', fixture.location],
    cwd: ROOT, env: { ...env, ALEXA_PERMISSIONS: 'auth:login,devices:read' }, stderr: 'pipe',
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

void test('stdio MCP settings tools answer invalid input with the shared JSON error and change nothing', { timeout: 120000 }, async () => {
  const fixture = provisionFixture(false, false);
  const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => typeof e[1] === 'string'));
  const transport = new StdioClientTransport({
    command: process.execPath, args: ['-r', preload, entry, '--mcp', '--config', fixture.location],
    cwd: ROOT, env: { ...env, ALEXA_PERMISSIONS: 'config:write' }, stderr: 'pipe',
  });
  const client = new Client({ name: 'settings-input-fixture', version: '1' });
  const { schemaVersion, amazon, authentication, credentialStore } = fixture.configuration;
  const settings = { schemaVersion, amazon, authentication };
  const invalid = [
    { ...settings, amazon: { ...amazon, region: 'SYNTHETIC-REGION.example' } },
    { ...settings, amazon: { ...amazon, 'SYNTHETIC-NESTED-KEY': 'SYNTHETIC-VALUE' } },
    { ...settings, authentication: { ...authentication, 'SYNTHETIC-NESTED-KEY': 1 } },
    { ...settings, authentication: { ...authentication, timeoutSeconds: 'SYNTHETIC-VALUE' } },
    { ...settings, credentialStore },
  ];
  const text = (result: Awaited<ReturnType<Client['callTool']>>) =>
    (result.content as { text?: string }[]).map(item => item.text ?? '').join('');
  const rejected = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, true, name);
    assert.equal(result.structuredContent, undefined, name);
    assert.deepEqual(JSON.parse(text(result)), { error: { code: 'INVALID_INPUT', message: 'Invalid operation input' } }, name);
    assert.doesNotMatch(text(result), /SYNTHETIC/, name);
  };
  try {
    await client.connect(transport);
    for (const configuration of invalid) {
      await rejected('validate_config', { configuration });
      await rejected('setup', { configuration });
    }
    await rejected('validate_config', { configuration: settings, 'SYNTHETIC-TOP-KEY': 'SYNTHETIC-VALUE' });
    await rejected('setup', { configuration: settings, 'SYNTHETIC-TOP-KEY': 'SYNTHETIC-VALUE' });
    assert.equal(fs.existsSync(fixture.location), false);
    const setup = await client.callTool({ name: 'setup', arguments: { configuration: settings } });
    assert.equal(setup.isError, undefined, text(setup));
    const status = await client.callTool({ name: 'get_config_status' });
    const revision = (status.structuredContent as { result: { revision: string } }).result.revision;
    const before = fs.readFileSync(fixture.location, 'utf8');
    for (const configuration of invalid) await rejected('configure', { expectedRevision: revision, configuration });
    await rejected('configure', { expectedRevision: revision, configuration: settings, 'SYNTHETIC-TOP-KEY': 'SYNTHETIC-VALUE' });
    assert.equal(fs.readFileSync(fixture.location, 'utf8'), before);
    const updated = await client.callTool({ name: 'configure', arguments: {
      expectedRevision: revision, configuration: { ...settings, authentication: { timeoutSeconds: 42 } } } });
    assert.equal(updated.isError, undefined, text(updated));
    assert.equal(JSON.parse(fs.readFileSync(fixture.location, 'utf8')).authentication.timeoutSeconds, 42);
  } finally { await client.close(); fixture.cleanup(); }
});

void test('independent CLI and running MCP share authoritative configuration and external credentials', { timeout: 120000 }, async () => {
  const fixture = provisionFixture(true, false);
  const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => typeof e[1] === 'string'));
  // A former registration ingress must not silently bypass the configured store.
  const obsolete = { ...env, ALEXA_PERMISSIONS: 'auth:login,devices:read', ALEXA_REGISTRATION: JSON.stringify({ localCookie: 'session=synthetic; csrf=synthetic', csrf: 'synthetic' }) };
  const cli = (args: string[], input?: string) => spawnSync(process.execPath,
    ['-r', preload, entry, '--config', fixture.location, ...args],
    { cwd: ROOT, env: { ...obsolete, ...(args[0] === 'config' && args[1] === 'update' ? { ALEXA_PERMISSIONS: 'config:write' } : {}) }, input, encoding: 'utf8', timeout: 30000 });
  const client = new Client({ name: 'shared-store-fixture', version: '1' });
  const transport = new StdioClientTransport({
    command: process.execPath, args: ['-r', preload, entry, '--mcp', '--config', fixture.location],
    cwd: ROOT, env: obsolete, stderr: 'pipe',
  });
  try {
    await client.connect(transport);
    const names = (await client.listTools()).tools.map(t => t.name).sort();
    const absent = cli(['getDevices']);
    assert.equal(absent.status, 2);
    assert.match(absent.stderr, /CREDENTIAL_MISSING/);
    const missing = await client.callTool({ name: 'getDevices' });
    assert.equal(missing.isError, true);
    assert.match(JSON.stringify(missing.content), /CREDENTIAL_MISSING/);
    assert.equal(fs.existsSync(fixture.storage), false);

    const login = cli(['login']);
    assert.equal(login.status, 0, login.stderr);
    assert.equal(JSON.parse(login.stdout).state, 'ready');
    assert.equal(fs.existsSync(fixture.storage), true);
    assert.doesNotMatch(login.stdout + login.stderr, new RegExp(REFRESH_SENTINEL));
    const before = await client.callTool({ name: 'getDevices' });
    assert.deepEqual(before.structuredContent, { result: { method: 'getDevices' } });

    const cliStatus = cli(['config', 'status']);
    assert.equal(cliStatus.status, 0, cliStatus.stderr);
    const revision = JSON.parse(cliStatus.stdout).revision;
    const beforeConfig = fs.readFileSync(fixture.location, 'utf8');
    const { schemaVersion, amazon, authentication } = fixture.configuration;
    const settings = { schemaVersion, amazon, authentication: { ...authentication, timeoutSeconds: 42 } };
    const goodWiring = fixture.configuration.credentialStore;
    assert.ok(goodWiring);
    for (const credentialStore of [
      { ...goodWiring, read: { ...goodWiring.read, command: path.resolve(fixture.location, '..', 'untrusted-reader') } },
      { ...goodWiring, write: { ...goodWiring.write, args: ['SYNTHETIC-ALTERED-ARGS'] } },
      { ...goodWiring, write: { ...goodWiring.write, inheritEnv: ['SYNTHETIC_OTHER_ENV'] } },
    ]) {
      const input = { ...settings, credentialStore };
      const denied = cli(['config', 'update', '--expected-revision', revision], JSON.stringify(input));
      assert.equal(denied.status, 1);
      assert.match(denied.stderr, /INVALID_INPUT/);
      assert.equal(denied.stdout, '');
      for (const sentinel of [REFRESH_SENTINEL, COOKIE_SENTINEL]) assert.equal(denied.stderr.includes(sentinel), false);
      assert.equal(fs.readFileSync(fixture.location, 'utf8'), beforeConfig);
    }
    const updated = cli(['config', 'update', '--expected-revision', revision], JSON.stringify(settings));
    assert.equal(updated.status, 0, updated.stderr);
    const next = JSON.parse(updated.stdout).revision;
    assert.notEqual(next, revision);
    assert.deepEqual(JSON.parse(fs.readFileSync(fixture.location, 'utf8')).credentialStore, fixture.configuration.credentialStore);
    const mcpStatus = await client.callTool({ name: 'get_config_status' });
    const observed = (mcpStatus.structuredContent as { result?: { revision: string } } | undefined)?.result;
    assert.equal(observed?.revision, next);
    assert.deepEqual((await client.callTool({ name: 'getDevices' })).structuredContent, { result: { method: 'getDevices' } });

    fs.rmSync(fixture.storage);
    const revoked = await client.callTool({ name: 'getDevices' });
    assert.equal(revoked.isError, true);
    assert.equal(revoked.structuredContent, undefined);
    assert.match(JSON.stringify(revoked.content), /CREDENTIAL_MISSING/);
    assert.equal(cli(['login']).status, 0);
    assert.deepEqual((await client.callTool({ name: 'getDevices' })).structuredContent, { result: { method: 'getDevices' } });
    assert.deepEqual((await client.listTools()).tools.map(t => t.name).sort(), names);
  } finally { await client.close(); fixture.cleanup(); }
});
