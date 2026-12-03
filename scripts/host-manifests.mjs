import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { URL } from 'node:url';
import process from 'node:process';
import { log } from 'node:console';

const pluginSchema = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json';
const mcpSchema = 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json';
const agySchema = 'https://antigravity.google/schemas/v1/plugin.json';
const registrySchema = 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json';
const repo = 'https://github.com/fernando-s97/alexa-cli';
const entry = 'server/bin/alexa-cli.js';
const description = 'Unofficial local Alexa CLI and MCP; operator-controlled credentials and permissions.';
const name = 'alexa-cli';
const author = { name: 'Alexa CLI project contributors' };
const launch = (root, portable = false) => ({ ...(portable ? { type: 'stdio' } : {}),
  command: 'node', args: [root + '/' + entry, '--mcp'], env: { ALEXA_PERMISSIONS: '' } });
const write = (dir, name, value) => {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
};
const mapping = server => ({ mcpServers: { alexa: server } });
export function generateHostManifests(version, minimum) {
  const common = { name, version, description, author };
  const manual = mapping({ command: '/absolute/path/to/node', args: ['/absolute/path/to/bin/alexa-cli.js', '--mcp'],
    env: { ALEXA_PERMISSIONS: 'devices:read' } });
  const configurable = { type: 'string', title: 'Explicit permissions', description: 'Comma-separated capabilities; empty denies all Alexa operations. Never grant config:write to an agent.', required: false, default: '' };
  return {
    openai: { 'plugin.json': { $schema: pluginSchema, ...common, repository: repo },
      'mcp.json': { $schema: mcpSchema, ...mapping({ ...launch('${PLUGIN_ROOT}', true), cwd: '${PLUGIN_ROOT}' }) } },
    cursor: { '.cursor-plugin/plugin.json': { ...common, repository: repo },
      'mcp.json': mapping(launch('${CURSOR_PLUGIN_ROOT}')) },
    claude: { '.claude-plugin/plugin.json': { ...common, repository: repo,
      userConfig: { permissions: configurable } },
      '.mcp.json': mapping({ ...launch('${CLAUDE_PLUGIN_ROOT}'), env: { ALEXA_PERMISSIONS: '${user_config.permissions}' } }) },
    antigravity: { 'plugin.json': { $schema: agySchema, ...common },
      'mcp_config.json': mapping(launch('${PLUGIN_ROOT}')) },
    mcpb: { 'manifest.json': { manifest_version: '0.3', ...common, license: 'Apache-2.0', tools_generated: true,
      server: { type: 'node', entry_point: entry,
        mcp_config: { ...launch('${__dirname}'), env: { ALEXA_PERMISSIONS: '${user_config.permissions}' } } },
      user_config: { permissions: configurable }, compatibility: { platforms: ['darwin', 'win32'], runtimes: { node: minimum } } } },
    manual: { 'cursor.mcp.json': manual, 'claude-desktop.mcp.json': manual, 'vscode.mcp.json': { servers: { alexa: { type: 'stdio', ...manual.mcpServers.alexa } } } },
    registry: { 'server.json': { $schema: registrySchema, name: 'io.github.fernando-s97/alexa-cli', description,
      version, repository: { url: repo, source: 'github' }, websiteUrl: repo } },
  };
}

/** Private folder rehearsal; no host installation or publishing. All bundles reuse the exact installed tree. */
export function stageHostManifests(destination, installed, version, minimum) {
  const manifests = generateHostManifests(version, minimum);
  for (const [host, files] of Object.entries(manifests)) {
    const dir = path.join(destination, host);
    for (const [filename, value] of Object.entries(files)) write(dir, filename, value);
    if (!['manual', 'registry'].includes(host)) {
      fs.cpSync(installed, path.join(dir, 'server'), { recursive: true, dereference: true });
      assert.ok(fs.existsSync(path.join(dir, entry)));
      for (const file of ['README.md', 'LICENSE']) {
        fs.copyFileSync(path.join(installed, file), path.join(dir, file));
      }
    }
  }
  return manifests;
}

// Official schema snapshots are retrieved only during an explicit validation invocation.
// The exact schema bytes are hashed in CI evidence. This uses the existing locked SDK's
// AJV 8 dependency, not a dynamically installed validator; no schema remote references fetched.
export async function validateOfficialSchemas(manifests) {
  const require = createRequire(import.meta.url);
  const sdkRequire = createRequire(require.resolve('@modelcontextprotocol/sdk/server/mcp.js'));
  const Ajv2020 = sdkRequire('ajv/dist/2020').default;
  const Ajv7 = sdkRequire('ajv').default;
  const addFormats = sdkRequire('ajv-formats').default;
  const checks = [[pluginSchema, manifests.openai['plugin.json']], [mcpSchema, manifests.openai['mcp.json']],
    [agySchema, manifests.antigravity['plugin.json']], [registrySchema, manifests.registry['server.json']]];
  for (const [url, value] of checks) {
    const response = await globalThis.fetch(url, { redirect: 'error', signal: globalThis.AbortSignal.timeout(20000) });
    assert.ok(response.ok, 'Official schema unavailable: ' + url);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.ok(bytes.length < 1024 * 1024, 'Unexpected schema size');
    const schema = JSON.parse(bytes.toString('utf8'));
    const Validator = schema.$schema?.includes('draft-07') ? Ajv7 : Ajv2020;
    const ajv = new Validator({ strict: false, allErrors: true });
    addFormats(ajv);
    const validate = ajv.compile(schema);
    assert.ok(validate(value), url + ': ' + ajv.errorsText(validate.errors));
    log(JSON.stringify({ kind: 'host_schema_evidence', url, sha256: createHash('sha256').update(bytes).digest('hex') }));
  }
}

if (process.argv[2] === '--validate') {
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  await validateOfficialSchemas(generateHostManifests(pkg.version, pkg.engines.node));
}
