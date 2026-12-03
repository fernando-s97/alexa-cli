import assert from 'node:assert/strict';
import process from 'node:process';
import { log } from 'node:console';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { stageHostManifests } from './host-manifests.mjs';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
const npmEntry = process.env.npm_execpath;
assert.ok(npmEntry, 'Run via npm run package:verify');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'alexa-package-'));
const stage = path.join(temporary, 'stage');
const compiled = path.join(temporary, 'compiled');
const consumer = path.join(temporary, 'consumer');
const outputA = path.join(temporary, 'pack-a');
const outputB = path.join(temporary, 'pack-b');
const emptyCache = path.join(temporary, 'empty-cache');
const npm = (cwd, args) => execFileSync(process.execPath, [npmEntry, ...args], {
  cwd, encoding: 'utf8', timeout: 180000, maxBuffer: 32 * 1024 * 1024,
});
const sha256 = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const normalized = value => value.split(path.sep).join('/');
function writeJson(file, value) { fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n'); }

function inventory(directory) {
  const entries = new Map();
  function descend(parent) {
    const modules = path.join(parent, 'node_modules');
    if (!fs.existsSync(modules)) return;
    for (const item of fs.readdirSync(modules, { withFileTypes: true })) {
      if (item.name.startsWith('.')) continue;
      if (item.name.startsWith('@')) {
        for (const scoped of fs.readdirSync(path.join(modules, item.name))) visit(path.join(modules, item.name, scoped));
      } else visit(path.join(modules, item.name));
    }
  }
  function visit(location) {
    assert.ok(!fs.lstatSync(location).isSymbolicLink(), 'Unexpected symlink in runtime dependency tree');
    const manifest = JSON.parse(fs.readFileSync(path.join(location, 'package.json'), 'utf8'));
    const key = normalized(path.relative(directory, location));
    const expected = lock.packages[key];
    assert.ok(expected && expected.version === manifest.version, 'Runtime dependency differs from committed lock: ' + key);
    assert.notEqual(expected.dev, true, 'Development-only package in production tree: ' + key);
    const licenseFiles = fs.readdirSync(location).filter(name => /^(?:licen[cs]e|copying|notice|MIT_License)(?:[._-]|$)/i.test(name)).sort();
    const embedded = { 'cookie-signature@1.0.7': ['Readme.md','1621ed10d0b2f865eb8608e0474a356cf7a9737a384b6593b61b30a9f6e50366'],
      'isarray@1.0.0': ['README.md','ff138e683771b187f3629c383db72ee7d632009010a36d08e18e8d2a34222ec7'] }[manifest.name + '@' + manifest.version];
    if (embedded) {
      assert.equal(sha256(path.join(location, embedded[0])), embedded[1], 'Embedded license text changed');
      licenseFiles.push(embedded[0]);
    }
    // https@1.0.0 is metadata-only; Node resolves the built-in module, not this package.
    // Preserve its exact attribution metadata without inventing an absent ISC copyright notice.
    if (manifest.name === 'https' && manifest.version === '1.0.0') {
      assert.deepEqual(fs.readdirSync(location), ['package.json']);
      assert.equal(manifest.license, 'ISC');
    }
    entries.set(key, { name: manifest.name, version: manifest.version, license: expected.license ?? 'UNDECLARED', licenseFiles });
    descend(location);
  }
  descend(directory);
  return new Map([...entries].sort(([a], [b]) => a.localeCompare(b, 'en')));
}
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([name, value]) =>
  typeof value === 'string' && ['PATH', 'HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL'].includes(name.toUpperCase())));
const cliEnv = { ...cleanEnv, ALEXA_CONFIG_PATH: path.join(consumer, 'unconfigured.json'), ALEXA_DIAGNOSTICS: 'debug', ALEXA_DIAGNOSTICS_FORMAT: 'json' };
function checkPack(report) {
  assert.equal(report.name, pkg.name);
  assert.equal(report.version, pkg.version);
  assert.ok(report.files.length > 0);
  for (const file of report.files) {
    const name = file.path;
    assert.ok(name === 'package.json' || name === 'README.md' || name === 'bin/alexa-cli.js' ||
      ['LICENSE', 'SECURITY.md', 'PRIVACY.md', 'docs/commands.md', 'docs/troubleshooting.md', 'THIRD_PARTY_NOTICES.md'].includes(name) || /^dist\/src\/.+\.js$/.test(name) ||
      name.startsWith('node_modules/'), 'Unexpected packaged root content: ' + name);
  }
  assert.ok(report.files.some(file => file.path === 'dist/src/cli.js'));
  assert.ok(report.files.some(file => file.path === 'bin/alexa-cli.js'));
  assert.ok(report.files.some(file => file.path === 'THIRD_PARTY_NOTICES.md'));
  assert.ok(report.files.some(file => file.path === 'LICENSE'));
}

try {
  for (const dir of [stage, consumer, outputA, outputB, emptyCache]) fs.mkdirSync(dir, { recursive: true });
  // Clean compile independent of checkout dist, never execute package lifecycle scripts.
  execFileSync(process.execPath, [path.join(root, 'node_modules/typescript-native/bin/tsc'), '-p', path.join(root, 'tsconfig.json'), '--outDir', compiled],
    { cwd: root, stdio: 'inherit', timeout: 120000 });
  fs.copyFileSync(path.join(root, 'package.json'), path.join(stage, 'package.json'));
  fs.copyFileSync(path.join(root, 'package-lock.json'), path.join(stage, 'package-lock.json'));
  npm(stage, ['ci', '--omit=dev', '--offline', '--ignore-scripts', '--no-audit', '--no-fund']);
  const staged = inventory(stage);
  log(JSON.stringify({ kind: 'license_review_inventory', missing: [...staged].filter(([, value]) => !value.licenseFiles.length).map(([key, value]) => ({ path: key, ...value })) }));
  assert.deepEqual([...staged].filter(([, value]) => !value.licenseFiles.length).map(([key]) => key), ['node_modules/https'], 'Unexpected dependency without license text; review required');
  for (const name of Object.keys(pkg.dependencies)) assert.ok(staged.has('node_modules/' + name), 'Missing bundled direct dependency');
  fs.mkdirSync(path.join(stage, 'bin'));
  fs.mkdirSync(path.join(stage, 'dist'));
  fs.mkdirSync(path.join(stage, 'docs'));
  fs.copyFileSync(path.join(root, 'bin/alexa-cli.js'), path.join(stage, 'bin/alexa-cli.js'));
  fs.chmodSync(path.join(stage, 'bin/alexa-cli.js'), 0o755);
  fs.cpSync(path.join(compiled, 'src'), path.join(stage, 'dist/src'), { recursive: true });
  fs.copyFileSync(path.join(root, 'README.md'), path.join(stage, 'README.md'));
  fs.copyFileSync(path.join(root, 'docs/commands.md'), path.join(stage, 'docs/commands.md'));
  for (const file of ['LICENSE', 'SECURITY.md', 'PRIVACY.md', 'docs/troubleshooting.md']) fs.copyFileSync(path.join(root, file), path.join(stage, file));
  const notices = ['# Third-party dependency inventory', '', 'Project license: Apache-2.0. Third-party components retain their own licenses. The following text is copied from the exact installed runtime packages; missing upstream notices require review.', '',
    '| Package path | Version | Declared license | Included license/notice filenames |', '| --- | --- | --- | --- |',
    ...[...staged].map(([key, value]) => '| ' + key + ' | ' + value.version + ' | ' + value.license + ' | ' + (value.licenseFiles.join(', ') || 'Review required') + ' |'),
    '', '## Original license and notice texts', '',
    ...[...staged].flatMap(([key, value]) => value.licenseFiles.flatMap(file => {
      const location = path.join(stage, key, file);
      if (!fs.statSync(location).isFile()) return [];
      return ['---', '', key + '@' + value.version + ' / ' + file, '', fs.readFileSync(location, 'utf8'), ''];
    })),
    '', '## Metadata-only dependency exception', '',
    'https@1.0.0 declares ISC and contains only package.json; it ships no implementation. Node uses its built-in https module. Original metadata follows; no absent copyright/license text has been invented.', '',
    fs.readFileSync(path.join(stage, 'node_modules/https/package.json'), 'utf8'),
    '', 'This inventory is not a legal conclusion; the metadata-only exception and redistribution rights remain subject to final review.', ''].join('\n');
  fs.writeFileSync(path.join(stage, 'THIRD_PARTY_NOTICES.md'), notices);
  // The audited runtime tree is bundled: consumer npm overrides cannot silently replace it.
  // private=true remains intentional; this is a local/private rehearsal, not npm publishing.
  const manifest = { name: pkg.name, version: pkg.version, private: true, license: pkg.license, description: pkg.description,
    bin: pkg.bin, engines: pkg.engines, dependencies: pkg.dependencies, bundleDependencies: Object.keys(pkg.dependencies),
    files: ['bin/alexa-cli.js', 'dist/src', 'docs/commands.md', 'docs/troubleshooting.md', 'SECURITY.md', 'PRIVACY.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md'] };
  writeJson(path.join(stage, 'package.json'), manifest);
  const dry = JSON.parse(npm(stage, ['pack', '--dry-run', '--json', '--offline', '--ignore-scripts', '--pack-destination', outputA]))[0];
  checkPack(dry);
  const a = JSON.parse(npm(stage, ['pack', '--json', '--offline', '--ignore-scripts', '--pack-destination', outputA]))[0];
  const b = JSON.parse(npm(stage, ['pack', '--json', '--offline', '--ignore-scripts', '--pack-destination', outputB]))[0];
  checkPack(a); checkPack(b);
  const archiveA = path.join(outputA, a.filename), archiveB = path.join(outputB, b.filename);
  const digest = sha256(archiveA);
  assert.equal(digest, sha256(archiveB), 'Two packs of same staged tree must be byte-identical');
  assert.equal(a.integrity, b.integrity);
  writeJson(path.join(consumer, 'package.json'), { name: 'private-package-verification', version: '0.0.0', private: true });
  npm(consumer, ['install', '--offline', '--cache', emptyCache, '--ignore-scripts', '--no-audit', '--no-fund', '--package-lock=false', archiveA]);
  const installed = path.join(consumer, 'node_modules', pkg.name);
  assert.equal(fs.readFileSync(path.join(installed, 'LICENSE'), 'utf8'), fs.readFileSync(path.join(root, 'LICENSE'), 'utf8'));
  assert.equal(fs.readFileSync(path.join(installed, 'THIRD_PARTY_NOTICES.md'), 'utf8'), notices);
  const actual = inventory(installed);
  assert.deepEqual(actual, staged, 'Installed bundled tree must match the audited production staging tree');
  const entry = path.join(installed, 'bin/alexa-cli.js');
  const shim = path.join(consumer, 'node_modules', '.bin', process.platform === 'win32' ? 'alexa-cli.cmd' : 'alexa-cli');
  assert.ok(fs.existsSync(shim), 'npm did not install executable shim');
  const cli = args => spawnSync(process.execPath, [entry, ...args], { cwd: consumer, env: cliEnv, encoding: 'utf8', timeout: 30000 });
  const version = cli(['--version']);
  assert.equal(version.status, 0); assert.equal(version.stdout.trim(), pkg.version);
  const help = cli(['--help']);
  assert.equal(help.status, 0); assert.equal(help.stdout, ''); assert.match(help.stderr, /getDevices/);
  const denied = cli(['getDevices']);
  assert.equal(denied.status, 1); assert.equal(denied.stdout, ''); assert.match(denied.stderr, /FORBIDDEN/);
  assert.equal(fs.existsSync(cliEnv.ALEXA_CONFIG_PATH), false);
  const status = cli(['config', 'status']);
  assert.equal(status.status, 0);
  assert.deepEqual(JSON.parse(status.stdout), { state: 'missing' });
  // Pinned SDK client talking to installed executable over real stdio, no optional capabilities.
  const transport = new StdioClientTransport({ command: process.execPath, args: [entry, '--mcp'], cwd: consumer, env: cliEnv, stderr: 'pipe' });
  const client = new Client({ name: 'private-package-verification', version: '1' });
  try {
    await client.connect(transport);
    const list = await client.listTools();
    assert.ok(list.tools.some(tool => tool.name === 'login'));
    assert.ok(list.tools.some(tool => tool.name === 'getDevices'));
    const result = await client.callTool({ name: 'getDevices' });
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent, undefined);
    assert.match(JSON.stringify(result.content), /FORBIDDEN/);
    assert.equal(fs.existsSync(cliEnv.ALEXA_CONFIG_PATH), false);
  } finally { await client.close(); }
  // The fixture preload remains outside the tarball. Only Amazon and the external
  // provider are synthetic; all application modules execute from the installed tree.
  execFileSync(process.execPath, ['--test', path.join(root, 'dist/test/credential-diagnostics-acceptance.test.js')], {
    cwd: consumer, env: { ...cleanEnv, ALEXA_TEST_INSTALLED_ENTRY: entry, ALEXA_TEST_INSTALLED_CWD: consumer },
    stdio: 'inherit', timeout: 180000,
  });
  const hosts = path.join(temporary, 'host-staging');
  const manifests = stageHostManifests(hosts, installed, pkg.version, pkg.engines.node);
  // Resolve only the documented host tokens against the isolated staging root.
  // This tests local stdio launch, not the real host's expansion implementation/UI.
  const launches = {
    openai: manifests.openai['mcp.json'].mcpServers.alexa,
    cursor: manifests.cursor['mcp.json'].mcpServers.alexa,
    claude: manifests.claude['.mcp.json'].mcpServers.alexa,
    antigravity: manifests.antigravity['mcp_config.json'].mcpServers.alexa,
    mcpb: manifests.mcpb['manifest.json'].server.mcp_config,
  };
  for (const [host, candidate] of Object.entries(launches)) {
    const directory = path.join(hosts, host);
    const args = candidate.args.map(arg => arg.replace(/^\$\{(?:PLUGIN_ROOT|CURSOR_PLUGIN_ROOT|CLAUDE_PLUGIN_ROOT|__dirname)\}/, directory));
    assert.equal(path.normalize(args[0]), path.join(directory, 'server/bin/alexa-cli.js'));
    const client = new Client({ name: 'private-host-launch-fixture', version: '1' });
    const transport = new StdioClientTransport({ command: process.execPath, args, cwd: directory,
      env: { ...cliEnv, ALEXA_PERMISSIONS: '' }, stderr: 'pipe' });
    try {
      await client.connect(transport);
      const list = await client.listTools();
      assert.ok(list.tools.some(tool => tool.name === 'login'));
      const denied = await client.callTool({ name: 'getDevices' });
      assert.equal(denied.isError, true);
      assert.match(JSON.stringify(denied.content), /FORBIDDEN/);
    } finally { await client.close(); }
  }
  // Optional explicit local-only export: require a new absolute directory.
  // Never publish, upload, overwrite, or include the synthetic consumer/configuration.
  if (process.env.ALEXA_PRIVATE_ARTIFACT_DIR) {
    const destination = process.env.ALEXA_PRIVATE_ARTIFACT_DIR;
    assert.ok(path.isAbsolute(destination) && !fs.existsSync(destination), 'Artifact destination must be a new absolute directory');
    fs.mkdirSync(destination, { mode: 0o700 });
    fs.copyFileSync(archiveA, path.join(destination, a.filename), fs.constants.COPYFILE_EXCL);
    fs.cpSync(hosts, path.join(destination, 'hosts'), { recursive: true, errorOnExist: true, force: false });
    writeJson(path.join(destination, 'integrity.json'), { sha256: digest, integrity: a.integrity, version: pkg.version });
  }
  npm(consumer, ['uninstall', '--offline', '--cache', emptyCache, '--ignore-scripts', '--no-audit', '--no-fund', '--package-lock=false', pkg.name]);
  assert.equal(fs.existsSync(installed), false);
  assert.equal(fs.existsSync(shim), false);
  log(JSON.stringify({ kind: 'private_package_evidence', version: pkg.version, node: process.versions.node,
    platform: process.platform, arch: process.arch, sha256: digest, integrity: a.integrity, bytes: a.size,
    unpackedBytes: a.unpackedSize, files: a.files.length, runtimePackages: staged.size,
    missingLicenseFileReview: [...staged.values()].filter(value => !value.licenseFiles.length).length,
    repeatedPack: 'identical', offlineInstall: 'passed', cli: 'passed', stdioMcp: 'passed', installedDiagnostics: 'passed', stagedHostLaunch: 'passed', uninstall: 'passed' }));
} finally { fs.rmSync(temporary, { recursive: true, force: true }); }
