import assert from 'node:assert/strict';
import { spawnSync } from 'child_process';
import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';
import test from 'node:test';
import { installNetworkGuard, ROOT } from './helpers';

installNetworkGuard();

void test('pins exact dependency versions and commits the lockfile', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
  };
  const overrides = (pkg as { overrides?: Record<string, string> }).overrides ?? {};
  for (const section of [pkg.dependencies, pkg.devDependencies, overrides]) {
    for (const [name, version] of Object.entries(section)) {
      assert.equal(version.includes('^'), false, name);
      assert.equal(version.includes('~'), false, name);
      if (name === 'typescript-native') {
        assert.match(version, /^npm:typescript@\d+\.\d+\.\d+$/, name);
      } else {
        assert.match(version, /^\d+\.\d+\.\d+/, name);
      }
    }
  }
  assert.match(pkg.devDependencies['@types/node'], /^22\./, 'Node typings must match the reference runtime major');
  assert.equal(pkg.dependencies['alexa-remote2'], '8.1.1');
  assert.equal(pkg.dependencies['alexa-cookie2'], '5.0.6');
  assert.equal(pkg.dependencies.https, '1.0.0');
  assert.equal(pkg.dependencies['@modelcontextprotocol/sdk'], '1.32.2');
  assert.equal(pkg.dependencies.zod, '4.6.7');
  assert.equal(pkg.dependencies.commander, '15.1.0');
  assert.equal(overrides.cookie, '0.7.2');

  const lockPath = path.join(ROOT, 'package-lock.json');
  assert.equal(fs.existsSync(lockPath), true);
  const lock = fs.readFileSync(lockPath, 'utf8');
  assert.match(lock, /"node_modules\/alexa-remote2"/);
  assert.match(lock, /"node_modules\/alexa-cookie2"/);
  assert.match(lock, /"version": "8\.1\.1"/);
  assert.match(lock, /"version": "5\.0\.6"/);
  assert.match(lock, /cookie-0\.7\.2\.tgz/);
  assert.doesNotMatch(lock, /cookie-0\.6\.0\.tgz/);
});

void test('native TypeScript 7 performs build and typecheck while lint retains the supported TypeScript 6 API', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
    scripts: Record<string, string>;
    devDependencies: Record<string, string>;
  };
  const compiler = 'node node_modules/typescript-native/bin/tsc';
  assert.equal(pkg.scripts.build, compiler + ' -p tsconfig.json');
  assert.equal(pkg.scripts.typecheck, pkg.scripts.build + ' --noEmit');
  assert.equal(pkg.scripts.watch, pkg.scripts.build + ' --watch');
  const version = spawnSync(process.execPath, [path.join(ROOT, 'node_modules/typescript-native/bin/tsc'), '--version'], {
    encoding: 'utf8',
    timeout: 20000,
  });
  assert.equal(version.status, 0, version.stderr);
  assert.equal(version.stdout.trim(), 'Version ' + pkg.devDependencies['typescript-native'].replace('npm:typescript@', ''));
  const lintCompiler = createRequire(path.join(ROOT, 'package.json'))('typescript') as { version: string };
  assert.equal(lintCompiler.version, pkg.devDependencies.typescript);
});

void test('the cookie override still parses cookie headers', () => {
  const cookie = createRequire(__filename)('cookie') as { parse: (header: string) => Record<string, string> };
  const parsed = cookie.parse('session-id=abc; csrf=def');
  assert.equal(parsed['session-id'], 'abc');
  assert.equal(parsed.csrf, 'def');
});

void test('documents install, login, examples, and exit codes', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  assert.match(readme.replace(/\r\n/g, '\n'), /```sh\nnpm ci\nnpm run build\n```/);
  assert.match(readme, /external credential store/i);
  assert.match(readme, /config status/);
  assert.match(readme, /config validate/);
  assert.match(readme, /config update/);
  assert.match(readme, /get_auth_status/);
  assert.match(readme, /cancel_login/);
  assert.match(readme, /ALEXA_CONFIG_PATH/);
  assert.doesNotMatch(readme, /ALEXA_REGISTRATION/);
  assert.match(readme, /str:20/);
  assert.match(readme, /amazon\.com\.br/);
  assert.match(readme, /pt-BR/);
  assert.match(readme, /speak/);
  assert.match(readme, /textCommand/);
  assert.match(readme, /\|\s*0\s*\|\s*Success/);
  assert.match(readme, /\|\s*2\s*\|\s*Authentication expired or invalid/);
  assert.match(readme, /\|\s*1\s*\|\s*Any other error/);
});

void test('CI runs lint, typecheck, and tests with npm ci --ignore-scripts', () => {
  const workflow = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  assert.match(workflow, /pull_request:/);
  assert.match(workflow, /permissions:\s*\n\s*contents:\s*read/);
  assert.match(workflow, /actions\/checkout@[0-9a-f]{40}/);
  assert.match(workflow, /actions\/setup-node@[0-9a-f]{40}/);
  assert.doesNotMatch(workflow, /actions\/(?:checkout|setup-node)@v/);
  assert.match(workflow, /npm ci --ignore-scripts/);
  assert.match(workflow, /npm run lint/);
  assert.match(workflow, /npm run typecheck/);
  assert.match(workflow, /npm test/);
});

void test('Dependabot upgrades alexa-remote2 and alexa-cookie2 in separate pull requests', () => {
  const config = fs.readFileSync(path.join(ROOT, '.github/dependabot.yml'), 'utf8');
  assert.match(config, /package-ecosystem:\s*npm/);
  const remote = config.indexOf('alexa-remote2:');
  const cookie = config.indexOf('alexa-cookie2:');
  const other = config.indexOf('other-dependencies:');
  assert.equal(remote > 0, true);
  assert.equal(cookie > remote, true);
  assert.equal(other > cookie, true);
  assert.match(config.slice(remote, cookie), /patterns:\s*\n\s*- alexa-remote2/);
  assert.match(config.slice(cookie, other), /patterns:\s*\n\s*- alexa-cookie2/);
  assert.match(config.slice(other), /exclude-patterns:[\s\S]*alexa-remote2[\s\S]*alexa-cookie2/);
  assert.match(config.slice(other), /exclude-patterns:[\s\S]*typescript[\s\S]*typescript-eslint[\s\S]*@types\/node/);
  assert.match(config, /dependency-name: "@types\/node"[\s\S]*">=23\.0\.0"/);
});

void test('source does not couple to a secret manager or persist secrets locally', () => {
  const files = sourceFiles(path.join(ROOT, 'src'));
  const source = files.map(name => fs.readFileSync(name, 'utf8')).join('\n');
  assert.doesNotMatch(source, /bitwarden|@bitwarden|keytar|aws-sdk|@aws-sdk|secret-manager|1password/i);
  const outsideConfigurationRepository = files.filter(name => name !== path.join(ROOT, 'src', 'infrastructure', 'configuration', 'file-repository.ts'))
    .map(name => fs.readFileSync(name, 'utf8')).join('\n');
  assert.doesNotMatch(outsideConfigurationRepository, /writeFile|appendFile|createWriteStream/);
  assert.doesNotMatch(source, /createServer|SSEServerTransport|StreamableHTTPServerTransport/);
  assert.equal(source.includes('.refreshAlexaCookie('), false);
  assert.match(source, /StdioServerTransport/);
});

void test('the executable help text does not touch the network', () => {
  const env = { ...process.env };
  delete env.ALEXA_CONFIG_PATH;
  const result = spawnSync(process.execPath, [path.join(ROOT, 'bin/alexa-cli.js'), '--help'], {
    encoding: 'utf8',
    env,
    timeout: 20000,
  });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /getDevices/);
  assert.match(result.stderr, /login/);
});

function sourceFiles(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts') ? [full] : [];
  });
}

void test('application and security layers do not depend on transport or infrastructure', () => {
  for (const layer of ['application', 'security', 'shared']) {
    for (const file of sourceFiles(path.join(ROOT, 'src', layer))) {
      const source = fs.readFileSync(file, 'utf8');
      assert.doesNotMatch(source, /from\s+['"][^'"]*(?:infrastructure|adapters|bootstrap|alexa-remote2|alexa-cookie2|@modelcontextprotocol\/sdk|commander)[^'"]*['"]/, file);
      assert.doesNotMatch(source, /process\.(?:env|stdout|stderr|exit)\b/, file);
    }
  }
});

void test('inbound adapters do not import the concrete Alexa invocation or session implementation', () => {
  for (const file of sourceFiles(path.join(ROOT, 'src', 'adapters'))) {
    const source = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /from\s+['"][^'"]*(?:alexa-remote2|alexa-cookie2|infrastructure\/alexa\/(?:gateway|session-manager|session|invoke))['"]/, file);
  }
});

void test('generated command reference is synchronized with the registry', () => {
  const generated = spawnSync(process.execPath, [path.join(ROOT, 'scripts/command-reference.mjs')], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 20000,
  });
  assert.equal(generated.status, 0, generated.stderr);
  // Git may check out Markdown as CRLF on Windows; compare exact content after normalizing line endings only.
  const normalizeEol = (value: string): string => value.replace(/\r\n/g, '\n');
  assert.equal(normalizeEol(generated.stdout), normalizeEol(fs.readFileSync(path.join(ROOT, 'docs/commands.md'), 'utf8')));
});

void test('Node minimum is the exact CI reference', () => {
  const reference = fs.readFileSync(path.join(ROOT, '.nvmrc'), 'utf8').trim();
  assert.match(reference, /^22\.\d+\.\d+$/);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { engines: { node: string } };
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8')) as {
    packages: Record<string, { engines?: { node?: string } }>;
  };
  assert.equal(pkg.engines.node, '>=' + reference);
  assert.equal(lock.packages[''].engines?.node, pkg.engines.node);
  const npmrc = fs.readFileSync(path.join(ROOT, '.npmrc'), 'utf8');
  assert.doesNotMatch(npmrc, /^\s*engine-strict\s*=\s*true\s*$/mi);
  assert.match(npmrc, /^ignore-scripts=true\s*$/m);
  const ci = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  assert.equal((ci.match(/node-version-file: \.nvmrc/g) ?? []).length, 2);
  assert.equal((ci.match(/Verify exact reference runtime in CI/g) ?? []).length, 2);
  assert.doesNotMatch(ci, /node-version:/);
  const rollback = fs.readFileSync(path.join(ROOT, '.github/workflows/wp9-acceptance.yml'), 'utf8');
  assert.equal((rollback.match(/node-version-file: \.nvmrc/g) ?? []).length, 1);
  assert.doesNotMatch(rollback, /node-version:|^ {2}minimum:/m);
});

void test('V1 source has no legacy credential ingress or raw export adapter', () => {
  const files = sourceFiles(path.join(ROOT, 'src'));
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    // Only deliberate rejection of the old environment name is permitted.
    if (file.endsWith(path.join('configuration', 'contract.ts')) ||
        file.endsWith(path.join('credentials', 'command-store.ts'))) continue;
    assert.doesNotMatch(source, /ALEXA_REGISTRATION|ALEXA_AMAZON_PAGE|ALEXA_PROXY_PORT|ALEXA_ACCEPT_LANGUAGE|stdoutIsTTY|EnvironmentCredentialProvider/, file);
  }
  for (const obsolete of ['bootstrap/execution.ts', 'infrastructure/alexa/login.ts',
    'infrastructure/alexa/config.ts', 'infrastructure/credentials/environment-provider.ts',
    'adapters/cli/argv.ts', 'adapters/stdio/diagnostics.ts']) {
    assert.equal(fs.existsSync(path.join(ROOT, 'src', obsolete)), false, obsolete);
  }
});
