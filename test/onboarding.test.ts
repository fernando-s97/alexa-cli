import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ROOT, REFRESH_SENTINEL, COOKIE_SENTINEL, registrationEnv } from './helpers';

const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8').replace(/\r\n/g, '\n');

function snippet(name: string): string {
  const match = new RegExp('<!-- onboarding:' + name + ' -->\\n' + '\x60\x60\x60[^\\n]*\\n([\\s\\S]*?)\\n' + '\x60\x60\x60\\n<!-- /onboarding:' + name + ' -->').exec(readme);
  assert.ok(match, 'missing executable onboarding snippet: ' + name);
  return match[1];
}

const shells = process.platform === 'win32'
  ? [{ executable: 'pwsh', args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command'], name: 'powershell' }]
  : (process.platform === 'darwin' ? ['bash', 'zsh'] : ['bash']).map(executable => ({
      executable, args: ['-c'], name: 'posix',
    }));

for (const shell of shells) {
  test('README onboarding succeeds and masks fixture registration in ' + shell.executable, () => {
    const result = spawnSync(shell.executable, [...shell.args, snippet(shell.name)], {
      cwd: ROOT,
      env: { ...process.env, ...registrationEnv(), NODE_OPTIONS: '--require=./dist/test/onboarding-preload.js' },
      encoding: 'utf8',
      timeout: 20000,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, result.stderr);
    const lines = result.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line));
    assert.deepEqual(lines, [true, { method: 'getDevices' }]);
    assert.match(result.stderr, /127\.0\.0\.1:4321/);
    for (const secret of [REFRESH_SENTINEL, COOKIE_SENTINEL]) {
      assert.equal(result.stdout.includes(secret), false);
      assert.equal(result.stderr.includes(secret), false);
    }
  });

  test('README failed login clears stale registration and never invokes operations in ' + shell.executable, () => {
    const probe = shell.name === 'powershell'
      ? '\nif (Test-Path Env:ALEXA_REGISTRATION) { exit 42 } else { exit 0 }'
      : '\nif [ "${ALEXA_REGISTRATION+x}" = x ]; then exit 42; else exit 0; fi';
    const result = spawnSync(shell.executable, [...shell.args, snippet(shell.name) + probe], {
      cwd: ROOT,
      env: { ...process.env, ...registrationEnv(), ALEXA_TEST_LOGIN_FAIL: '1', NODE_OPTIONS: '--require=./dist/test/onboarding-preload.js' },
      encoding: 'utf8',
      timeout: 20000,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), '');
    assert.match(result.stderr, /Login failed; retry before continuing/);
    assert.doesNotMatch(result.stderr, /CALL-getDevices|CALL-checkAuthentication/);
    assert.equal(result.stderr.includes(REFRESH_SENTINEL), false);
  });
}

test('README absolute-path MCP configuration discovers tools and authenticates against the fixture', { timeout: 20000 }, async () => {
  type Template = { mcpServers: { alexa: { command: string; args: string[]; env?: unknown } } };
  for (const name of ['mcp-posix', 'mcp-windows']) {
    const template = (JSON.parse(snippet(name)) as Template).mcpServers.alexa;
    assert.equal(template.args.length, 2);
    assert.equal(template.args[1], '--mcp');
    assert.equal(template.env, undefined);
    assert.match(template.args[0], /bin\/alexa-cli\.js$/);
    assert.ok(template.command);
  }
  const template = (JSON.parse(snippet(process.platform === 'win32' ? 'mcp-windows' : 'mcp-posix')) as Template).mcpServers.alexa;
  const registration = registrationEnv().ALEXA_REGISTRATION;
  assert.ok(registration);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(ROOT, 'bin/alexa-cli.js'), ...template.args.slice(1)],
    cwd: ROOT,
    env: { ALEXA_REGISTRATION: registration, NODE_OPTIONS: '--require=./dist/test/onboarding-preload.js' },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'onboarding-mcp-fixture', version: '0.0.0' });
  try {
    await client.connect(transport);
    const listed = await client.listTools();
    assert.ok(listed.tools.some(tool => tool.name === 'getDevices'));
    assert.ok(listed.tools.some(tool => tool.name === 'checkAuthentication'));
    assert.ok(!listed.tools.some(tool => tool.name === 'login'));
    const auth = await client.callTool({ name: 'checkAuthentication', arguments: {} });
    assert.deepEqual(auth.structuredContent, { result: true });
    const devices = await client.callTool({ name: 'getDevices', arguments: {} });
    assert.deepEqual(devices.structuredContent, { result: { method: 'getDevices' } });
    assert.equal(JSON.stringify(devices).includes(REFRESH_SENTINEL), false);
  } finally {
    await client.close();
  }
});
