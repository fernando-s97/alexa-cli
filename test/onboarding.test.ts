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
    const updated = cli(['config', 'update', '--expected-revision', revision], JSON.stringify(fixture.configuration));
    assert.equal(updated.status, 0, updated.stderr);
    const next = JSON.parse(updated.stdout).revision;
    assert.notEqual(next, revision);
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

void test('stdio MCP returns safe JSON for invalid arguments without touching configuration or credentials', async () => {
  const fixture = provisionFixture(false, false);
  const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => typeof e[1] === 'string'));
  const transport = new StdioClientTransport({
    command: process.execPath, args: ['-r', preload, entry, '--mcp', '--config', fixture.location],
    cwd: ROOT, env: { ...env, ALEXA_PERMISSIONS: 'config:write', ALEXA_DIAGNOSTICS: 'debug' }, stderr: 'pipe',
  });
  const client = new Client({ name: 'invalid-arguments-fixture', version: '1' });
  let diagnostics = '';
  transport.stderr?.on('data', chunk => { diagnostics += String(chunk); });
  try {
    await client.connect(transport);
    const unexpected = { SYNTHETIC_FIELD: 'SYNTHETIC_VALUE' };
    const malformed = structuredClone(fixture.configuration);
    Object.assign(malformed.credentialStore.read, unexpected);
    for (const name of ['setup', 'validate_config', 'configure']) {
      const revision = name === 'configure' ? { expectedRevision: '1' } : {};
      for (const [args, expected] of [
        [{ ...revision, configuration: fixture.configuration, ...unexpected }, 'INVALID_INPUT'],
        [{ ...revision, configuration: fixture.configuration, ['__proto__']: 'SYNTHETIC_VALUE' }, 'INVALID_INPUT'],
        [{ ...revision, configuration: { ...fixture.configuration, ['__proto__']: 'SYNTHETIC_VALUE' } }, 'INVALID_INPUT'],
        [{ ...revision, configuration: 'SYNTHETIC_VALUE' }, 'INVALID_INPUT'],
        [{ ...revision, configuration: malformed }, 'INVALID_CONFIG'],
      ] as const) {
        const failure = await client.callTool({ name, arguments: args });
        assert.equal(failure.isError, true);
        assert.equal(failure.structuredContent, undefined);
        assert.doesNotMatch(JSON.stringify(failure), /SYNTHETIC_FIELD|SYNTHETIC_VALUE/);
        assert.ok(Array.isArray(failure.content) && failure.content.length === 1);
        assert.equal(failure.content[0].type, 'text');
        assert.equal(JSON.parse(failure.content[0].text).error.code, expected);
      }
    }
    assert.equal(fs.existsSync(fixture.location), false);
    assert.equal(fs.existsSync(fixture.storage), false);
    assert.doesNotMatch(diagnostics, /SYNTHETIC_FIELD|SYNTHETIC_VALUE/);
    const valid = await client.callTool({ name: 'validate_config', arguments: { configuration: fixture.configuration } });
    assert.deepEqual(valid.structuredContent, { result: { state: 'valid' } });
  } finally { await client.close(); fixture.cleanup(); }
});

void test('stdio rejects a number outside the finite range before accessing a session', () => {
  const fixture = provisionFixture();
  try {
    // Use the wire representation. Stringifying the parsed number would turn it into null.
    const input = [
      '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"fixture","version":"1"}}}',
      '{"jsonrpc":"2.0","method":"notifications/initialized"}',
      '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"sendCommand","arguments":{"serialOrName":"fixture","command":"sample","value":1e309}}}',
    ].join('\n') + '\n';
    const result = spawnSync(process.execPath, ['-r', preload, entry, '--mcp', '--config', fixture.location], {
      cwd: ROOT, input, encoding: 'utf8', timeout: 30000,
      env: { ...process.env, ALEXA_PERMISSIONS: 'devices:command', ALEXA_DIAGNOSTICS: 'debug' },
    });
    assert.equal(result.status, 0, result.stderr);
    const reply = result.stdout.trim().split('\n').map(line => JSON.parse(line)).find(message => message.id === 2);
    assert.equal(reply.result.isError, true);
    assert.equal(reply.result.structuredContent, undefined);
    assert.equal(JSON.parse(reply.result.content[0].text).error.code, 'INVALID_INPUT');
    assert.match(result.stderr, /"operation":"sendCommand"/);
    assert.doesNotMatch(result.stderr, /"stage":"(?:config_read|credential_read|gateway)"/);
  } finally { fixture.cleanup(); }
});

void test('CLI and MCP share complete configuration under the same isolated configuration grant', { timeout: 120000 }, async () => {
  const fixture = provisionFixture(false, false);
  const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => typeof e[1] === 'string'));
  const launch = (permission: string) => ({ ...env, ALEXA_PERMISSIONS: permission });
  const cli = (args: string[], permission = '', input?: unknown) => spawnSync(process.execPath,
    ['-r', preload, entry, '--config', fixture.location, ...args], {
      cwd: ROOT, env: launch(permission), input: input === undefined ? undefined : JSON.stringify(input),
      encoding: 'utf8', timeout: 30000,
    });
  const connect = async (permission: string) => {
    const client = new Client({ name: 'shared-config-grant-fixture', version: '1' });
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: ['-r', preload, entry, '--mcp', '--config', fixture.location],
      cwd: ROOT, env: launch(permission), stderr: 'pipe',
    }));
    return client;
  };
  const configResult = (result: Awaited<ReturnType<Client['callTool']>>) =>
    (result.structuredContent as { result?: { state: string; revision: string } } | undefined)?.result;
  const client = await connect('config:write');
  let reader: Client | undefined;
  try {
    reader = await connect('');
    const validateCli = cli(['config', 'validate'], '', fixture.configuration);
    assert.equal(validateCli.status, 0, validateCli.stderr);
    const validateMcp = await reader.callTool({ name: 'validate_config', arguments: { configuration: fixture.configuration } });
    assert.deepEqual(configResult(validateMcp), JSON.parse(validateCli.stdout));
    assert.equal(fs.existsSync(fixture.location), false);
    const initial = await client.callTool({ name: 'setup', arguments: { configuration: fixture.configuration } });
    assert.equal(initial.isError, undefined);
    const created = configResult(initial);
    assert.ok(created);
    const cliStatus = cli(['config', 'status']);
    assert.equal(cliStatus.status, 0, cliStatus.stderr);
    assert.deepEqual(JSON.parse(cliStatus.stdout), created);

    const originalStore = fixture.configuration.credentialStore;
    const cliConfiguration = { ...fixture.configuration, credentialStore: {
      ...originalStore, read: { ...originalStore.read, inheritEnv: ['SYNTHETIC_PROVIDER_MODE'] },
    } };
    const args = ['config', 'update', '--expected-revision', created.revision];
    const noCliGrant = cli(args, '', cliConfiguration);
    assert.equal(noCliGrant.status, 1);
    assert.match(noCliGrant.stderr, /FORBIDDEN/);
    const noMcpGrant = await reader.callTool({ name: 'configure',
      arguments: { expectedRevision: created.revision, configuration: cliConfiguration } });
    assert.equal(noMcpGrant.isError, true);
    assert.match(JSON.stringify(noMcpGrant.content), /FORBIDDEN/);
    assert.deepEqual(JSON.parse(fs.readFileSync(fixture.location, 'utf8')).credentialStore, originalStore);

    const updated = cli(args, 'config:write', cliConfiguration);
    assert.equal(updated.status, 0, updated.stderr);
    const viaCli = JSON.parse(updated.stdout) as typeof created;
    assert.notEqual(viaCli.revision, created.revision);
    assert.deepEqual(configResult(await client.callTool({ name: 'get_config_status' })), viaCli);

    const mcpConfiguration = { ...cliConfiguration, credentialStore: {
      ...cliConfiguration.credentialStore,
      write: { ...originalStore.write, inheritEnv: ['SYNTHETIC_PROVIDER_MODE'] },
    } };
    const changed = await client.callTool({ name: 'configure',
      arguments: { expectedRevision: viaCli.revision, configuration: mcpConfiguration } });
    assert.equal(changed.isError, undefined);
    const viaMcp = configResult(changed);
    assert.ok(viaMcp);
    assert.notEqual(viaMcp.revision, viaCli.revision);
    const finalStatus = cli(['config', 'status']);
    assert.equal(finalStatus.status, 0, finalStatus.stderr);
    assert.deepEqual(JSON.parse(finalStatus.stdout), viaMcp);
    assert.deepEqual(JSON.parse(fs.readFileSync(fixture.location, 'utf8')).credentialStore, mcpConfiguration.credentialStore);

    const login = await client.callTool({ name: 'login' });
    assert.equal(login.isError, true);
    assert.match(JSON.stringify(login.content), /FORBIDDEN/);
    const deniedCliLogin = cli(['login'], 'config:write');
    assert.equal(deniedCliLogin.status, 1);
    assert.match(deniedCliLogin.stderr, /FORBIDDEN/);
    assert.equal(fs.existsSync(fixture.storage), false);
    for (const reply of [initial, changed, configResult(await reader.callTool({ name: 'get_config_status' }))]) {
      assert.doesNotMatch(JSON.stringify(reply), /SYNTHETIC_PROVIDER_MODE/);
    }
  } finally { await Promise.all([client.close(), reader?.close()]); fixture.cleanup(); }
});
