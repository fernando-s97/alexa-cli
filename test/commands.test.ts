import assert from 'node:assert/strict';
import test from 'node:test';
import { COMMANDS, type ParamType } from '../src/application/operations/catalog';
import { EXIT_AUTH, EXIT_ERROR, EXIT_OK, isAuthError } from '../src/shared/errors';
import { run } from '../src/adapters/cli/run';
import {
  COOKIE_SENTINEL,
  createHarness,
  installNetworkGuard,
  PRIVATE_KEY_SENTINEL,
  REFRESH_SENTINEL,
  registrationEnv,
} from './helpers';

installNetworkGuard();

function sample(type: ParamType): string {
  switch (type) {
    case 'text':
      return 'sample';
    case 'number':
      return '3';
    case 'boolean':
      return 'true';
    case 'json':
      return '{"a":1}';
    case 'jsonish':
      return 'Kitchen';
    case 'value':
      return 'Hello';
    default:
      return 'sample';
  }
}

function expected(type: ParamType): unknown {
  switch (type) {
    case 'text':
      return 'sample';
    case 'number':
      return 3;
    case 'boolean':
      return true;
    case 'json':
      return { a: 1 };
    case 'jsonish':
      return 'Kitchen';
    case 'value':
      return 'Hello';
    default:
      return 'sample';
  }
}

function userArgs(args: unknown[]): unknown[] {
  return args.filter((arg) => typeof arg !== 'function');
}

test('invokes each library method with the same parameter names', async () => {
  for (const command of COMMANDS) {
    const harness = createHarness();
    const argv = [command.name];
    for (const item of command.params) argv.push(`--${item.name}`, sample(item.type));
    const code = await run(argv, harness.deps);
    assert.equal(code, EXIT_OK, command.name + ': ' + harness.stderr.text());
    const call = harness.fake.calls.find((entry) => entry.name === command.name);
    assert.ok(call, command.name);
    assert.deepEqual(
      userArgs(call.args),
      command.params.map((item) => expected(item.type)),
      command.name,
    );
    const stdout = harness.stdout.text();
    assert.equal(stdout.includes(REFRESH_SENTINEL), false);
    assert.equal(JSON.parse(stdout) !== undefined, true);
  }
});

test('covers speak, textCommand, routines, lists, volume, and do not disturb', async () => {
  const speak = createHarness();
  assert.equal(
    await run(
      ['sendSequenceCommand', '--serialOrName', 'Kitchen', '--command', 'speak', '--value', 'Hello'],
      speak.deps,
    ),
    EXIT_OK,
  );
  assert.deepEqual(userArgs(speak.fake.calls.find((call) => call.name === 'sendSequenceCommand')?.args ?? []), [
    'Kitchen',
    'speak',
    'Hello',
  ]);

  const textCommand = createHarness();
  assert.equal(
    await run(
      ['sendSequenceCommand', '--serialOrName', 'Kitchen', '--command', 'textCommand', '--value', 'what time is it'],
      textCommand.deps,
    ),
    EXIT_OK,
  );
  assert.deepEqual(
    userArgs(textCommand.fake.calls.find((call) => call.name === 'sendSequenceCommand')?.args ?? []),
    ['Kitchen', 'textCommand', 'what time is it'],
  );

  const volume = createHarness();
  assert.equal(
    await run(['sendCommand', '--serialOrName', 'Kitchen', '--command', 'volume', '--value', '20'], volume.deps),
    EXIT_OK,
  );
  assert.deepEqual(userArgs(volume.fake.calls.find((call) => call.name === 'sendCommand')?.args ?? []), [
    'Kitchen',
    'volume',
    20,
  ]);

  const dnd = createHarness();
  assert.equal(
    await run(['setDoNotDisturb', '--serialOrName', 'Kitchen', '--enabled', 'false'], dnd.deps),
    EXIT_OK,
  );
  assert.deepEqual(userArgs(dnd.fake.calls.find((call) => call.name === 'setDoNotDisturb')?.args ?? []), [
    'Kitchen',
    false,
  ]);

  const routines = createHarness();
  assert.equal(await run(['getAutomationRoutines', '--limit', '20'], routines.deps), EXIT_OK);
  assert.deepEqual(userArgs(routines.fake.calls.find((call) => call.name === 'getAutomationRoutines')?.args ?? []), [
    20,
  ]);
  assert.equal(
    await run(
      ['executeAutomationRoutine', '--serialOrName', 'Kitchen', '--routine', 'Good night'],
      routines.deps,
    ),
    EXIT_OK,
  );
  assert.deepEqual(
    userArgs(routines.fake.calls.find((call) => call.name === 'executeAutomationRoutine')?.args ?? []),
    ['Kitchen', 'Good night'],
  );

  const lists = createHarness();
  assert.equal(await run(['getListsV2'], lists.deps), EXIT_OK);
  assert.equal(
    await run(['addListItem', '--listId', 'shopping', '--options', '{"value":"milk"}'], lists.deps),
    EXIT_OK,
  );
  assert.deepEqual(userArgs(lists.fake.calls.find((call) => call.name === 'addListItem')?.args ?? []), [
    'shopping',
    { value: 'milk' },
  ]);
});

test('value coercion keeps numbers booleans and null, and str: forces a string', async () => {
  const cases: { raw: string; expected: unknown }[] = [
    { raw: '20', expected: 20 },
    { raw: 'true', expected: true },
    { raw: 'null', expected: null },
    { raw: 'str:20', expected: '20' },
    { raw: 'str:true', expected: 'true' },
    { raw: 'str:null', expected: 'null' },
  ];
  for (const item of cases) {
    const harness = createHarness();
    assert.equal(
      await run(
        ['sendCommand', '--serialOrName', 'Kitchen', '--command', 'volume', '--value', item.raw],
        harness.deps,
      ),
      EXIT_OK,
    );
    assert.deepEqual(userArgs(harness.fake.calls.find((call) => call.name === 'sendCommand')?.args ?? []), [
      'Kitchen',
      'volume',
      item.expected,
    ]);
  }
});

test('writes JSON to stdout and exits 0', async () => {
  const harness = createHarness();
  const code = await run(['getDevices'], harness.deps);
  assert.equal(code, EXIT_OK);
  assert.deepEqual(JSON.parse(harness.stdout.text()), { method: 'getDevices' });
  assert.equal(harness.stderr.text(), '');
});

test('exits 2 when authentication is expired or invalid', async () => {
  const harness = createHarness();
  harness.fake.handlers.set('getDevices', (_args, callback) => {
    callback?.(new Error(`401 Unauthorized ${REFRESH_SENTINEL}`));
  });
  const code = await run(['getDevices'], harness.deps);
  assert.equal(code, EXIT_AUTH);
  assert.equal(harness.stdout.text(), '');
  assert.match(harness.stderr.text(), /Authentication expired or invalid/);
  assert.equal(harness.stderr.text().includes(REFRESH_SENTINEL), false);
  assert.equal(harness.stderr.text().includes(COOKIE_SENTINEL), false);
  assert.equal(harness.stderr.text().includes(PRIVATE_KEY_SENTINEL), false);
});

test('exits 1 on other errors', async () => {
  const harness = createHarness();
  harness.fake.handlers.set('getMedia', (_args, callback) => {
    callback?.(new Error(`Unknown Device ${REFRESH_SENTINEL}`));
  });
  const code = await run(['getMedia', '--serialOrName', 'Kitchen'], harness.deps);
  assert.equal(code, EXIT_ERROR);
  assert.equal(harness.stdout.text(), '');
  assert.match(harness.stderr.text(), /Unknown Device/);
  assert.equal(harness.stderr.text().includes(REFRESH_SENTINEL), false);
});

test('defaults to amazon.com.br and pt-BR', async () => {
  const harness = createHarness();
  harness.fake.handlers.set('getEndpoints', (_args, callback) => {
    callback?.(null, { websiteApiUrl: 'https://alexa.amazon.com.br' });
  });
  assert.equal(await run(['getCards'], harness.deps), EXIT_OK);
  assert.equal(harness.fake.session._options.amazonPage, 'amazon.com.br');
  assert.equal(harness.fake.session._options.acceptLanguage, 'pt-BR');
  assert.equal(harness.fake.session.baseUrl, 'alexa.amazon.com.br');
  assert.equal(harness.fake.session._options.cookieRefreshInterval, 0);
  assert.equal(harness.fake.session._options.logger, undefined);
});

test('flags and env override amazon page and language', async () => {
  const fromEnv = createHarness({
    env: {
      ...registrationEnv(),
      ALEXA_AMAZON_PAGE: 'amazon.co.uk',
      ALEXA_ACCEPT_LANGUAGE: 'en-GB',
    },
  });
  assert.equal(await run(['getUsersMe'], fromEnv.deps), EXIT_OK);
  assert.equal(fromEnv.fake.session._options.amazonPage, 'amazon.co.uk');
  assert.equal(fromEnv.fake.session._options.acceptLanguage, 'en-GB');
  assert.equal(fromEnv.fake.session.baseUrl, 'alexa.amazon.co.uk');

  const fromFlag = createHarness({
    env: {
      ...registrationEnv(),
      ALEXA_AMAZON_PAGE: 'amazon.de',
      ALEXA_ACCEPT_LANGUAGE: 'de-DE',
    },
  });
  assert.equal(
    await run(['--amazon-page', 'amazon.com', '--accept-language', 'en-US', 'getHousehold'], fromFlag.deps),
    EXIT_OK,
  );
  assert.equal(fromFlag.fake.session._options.amazonPage, 'amazon.com');
  assert.equal(fromFlag.fake.session._options.acceptLanguage, 'en-US');

  const fromRegistration = createHarness({
    env: registrationEnv({ amazonPage: 'amazon.com.mx' }),
  });
  assert.equal(await run(['getUsersMe'], fromRegistration.deps), EXIT_OK);
  assert.equal(fromRegistration.fake.session._options.amazonPage, 'amazon.com.mx');
  assert.equal(fromRegistration.fake.session.baseUrl, 'alexa.amazon.com.mx');
});

test('does not refresh or rotate credentials', async () => {
  const harness = createHarness({ env: registrationEnv({ logger: 'must-not-be-used' }) });
  assert.equal(await run(['getDevices'], harness.deps), EXIT_OK);
  const blocked = harness.fake.calls.filter((call) =>
    call.name === 'refreshCookie' || call.name === 'generateCookie' || call.name === 'init',
  );
  assert.deepEqual(blocked, []);
  assert.equal(
    harness.cookieCalls.some((call) => call.name === 'refreshAlexaCookie'),
    false,
  );
  assert.equal(harness.fake.session._options.logger, undefined);
  assert.equal(harness.fake.session._options.cookieRefreshInterval, 0);
});

test('does not treat incidental 401 text as an auth failure', () => {
  assert.equal(isAuthError(new Error('port 4010 closed')), false);
  assert.equal(isAuthError(new Error('401 Unauthorized')), true);
  assert.equal(isAuthError(Object.assign(new Error('nope'), { statusCode: 401 })), true);
  assert.equal(isAuthError(new Error('Cookie invalid, Renew unsuccessful')), true);
  assert.equal(isAuthError(new Error('no csrf found')), true);
});

test('getEndpoints 401 exits 2 before other commands run', async () => {
  const harness = createHarness();
  harness.fake.handlers.set('getEndpoints', (_args, callback) => {
    callback?.(new Error('401 Unauthorized'));
  });
  assert.equal(await run(['getDevices'], harness.deps), EXIT_AUTH);
  assert.equal(
    harness.fake.calls.some((call) => call.name === 'prepare' || call.name === 'getDevices'),
    false,
  );
});

test('help and usage do not require a credential or call Amazon', async () => {
  const help = createHarness({ env: {} });
  assert.equal(await run(['--help'], help.deps), EXIT_OK);
  assert.match(help.stderr.text(), /getDevices/);
  assert.match(help.stderr.text(), /login/);
  assert.equal(help.stdout.text(), '');
  assert.deepEqual(help.fake.calls, []);

  const commandHelp = createHarness({ env: {} });
  assert.equal(await run(['sendSequenceCommand', '--help'], commandHelp.deps), EXIT_OK);
  assert.match(commandHelp.stderr.text(), /--command/);
  assert.deepEqual(commandHelp.fake.calls, []);

  const missing = createHarness({ env: {} });
  assert.equal(await run(['getDevices'], missing.deps), EXIT_AUTH);
  assert.match(missing.stderr.text(), /Credential registration is missing/);
  assert.equal(missing.stdout.text(), '');
  assert.deepEqual(missing.fake.calls, []);

  const invalid = createHarness({ env: { ALEXA_REGISTRATION: `${REFRESH_SENTINEL} {` } });
  assert.equal(await run(['getDevices'], invalid.deps), EXIT_AUTH);
  assert.match(invalid.stderr.text(), /Credential registration is invalid/);
  assert.equal(invalid.stderr.text().includes(REFRESH_SENTINEL), false);
  assert.equal(invalid.stdout.text(), '');
});

test('Commander preserves equals syntax, boolean false, globals and JSON by default', async () => {
  const harness = createHarness();
  assert.equal(await run([
    '--amazon-page=amazon.com', 'setDoNotDisturb', '--serialOrName=Kitchen', '--enabled=false',
  ], harness.deps), 0);
  assert.deepEqual(userArgs(harness.fake.calls.find(call => call.name === 'setDoNotDisturb')?.args ?? []), ['Kitchen', false]);
  assert.equal(harness.fake.session._options.amazonPage, 'amazon.com');
  assert.deepEqual(JSON.parse(harness.stdout.text()), { method: 'setDoNotDisturb' });
});

test('Commander help, version, invalid flags and pretty output have no unintended side effects', async () => {
  const version = createHarness({ env: {} });
  assert.equal(await run(['--version'], version.deps), 0);
  assert.match(version.stdout.text(), /^\d+\.\d+\.\d+\n$/);
  assert.deepEqual(version.fake.calls, []);
  const invalid = createHarness();
  assert.equal(await run(['getDevices', '--bogus', 'value'], invalid.deps), 1);
  assert.deepEqual(invalid.fake.calls, []);
  const missing = createHarness();
  assert.equal(await run(['getMedia', '--serialOrName', '--amazon-page', 'amazon.com'], missing.deps), 1);
  assert.deepEqual(missing.fake.calls, []);
  const pretty = createHarness();
  assert.equal(await run(['getDevices', '--output-format', 'pretty'], pretty.deps), 0);
  assert.equal(pretty.stdout.text(), '{\n  "method": "getDevices"\n}\n');
});

test('the global output option does not shadow the Alexa clock format parameter', async () => {
  const harness = createHarness();
  assert.equal(await run(['setClockTimeFormatSetting', '--serialOrName', 'Kitchen', '--format', '24h', '--output-format', 'pretty'], harness.deps), 0);
  assert.deepEqual(userArgs(harness.fake.calls.find(call => call.name === 'setClockTimeFormatSetting')?.args ?? []), ['Kitchen', '24h']);
});

test('missing command returns the legacy nonzero exit code without opening a session', async () => {
  const harness = createHarness({ env: {} });
  assert.equal(await run([], harness.deps), 1);
  assert.match(harness.stderr.text(), /getDevices/);
  assert.deepEqual(harness.fake.calls, []);
});

test('executable routes noisy upstream diagnostics away from JSON stdout and masks split secrets', async () => {
  const { spawnSync } = await import('node:child_process');
  const path = await import('node:path');
  const { ROOT } = await import('./helpers.js');
  const result = spawnSync(process.execPath, [
    '-r', path.join(ROOT, 'dist/test/fake-alexa-preload.js'),
    path.join(ROOT, 'bin/alexa-cli.js'), 'getDevices',
  ], { env: { ...process.env, ...registrationEnv() }, encoding: 'utf8', timeout: 10000 });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { method: 'getDevices' });
  assert.match(result.stderr, /SETUP-DIRECT/);
  assert.match(result.stderr, /SPLIT-SECRET:\[redacted\]/);
  assert.match(result.stderr, /SETUP-WARN/);
  assert.equal(result.stderr.includes(REFRESH_SENTINEL), false);
});
