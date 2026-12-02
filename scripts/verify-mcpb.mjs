import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { log } from 'node:console';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [artifact, tool, extracted] = process.argv.slice(2);
assert.ok([artifact, tool, extracted].every(value => value && path.isAbsolute(value)));
const manifestPath = path.join(artifact, 'hosts/mcpb/manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const directory = path.dirname(manifestPath);
const archive = path.join(artifact, 'alexa-cli-' + manifest.version + '.mcpb');
const toolVersion = execFileSync(process.execPath, [tool, '--version'], { encoding: 'utf8' }).trim();
assert.equal(toolVersion, '2.1.2');
for (const args of [['validate', manifestPath], ['pack', directory, archive], ['info', archive]]) {
  execFileSync(process.execPath, [tool, ...args], { cwd: directory, stdio: 'inherit', timeout: 120000 });
}
const digest = createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
// Standard-library ZIP inspection; reject traversal, duplicates, links, excessive expansion.
// No host or arbitrary scripts execute during extraction.
execFileSync('python3', ['-c', String.raw`
import os, stat, sys, zipfile
from pathlib import Path, PurePosixPath
archive, dest, source = map(Path, sys.argv[1:])
assert not dest.exists()
with zipfile.ZipFile(archive) as z:
    seen = set()
    total = 0
    for item in z.infolist():
        name = item.filename
        p = PurePosixPath(name)
        assert not p.is_absolute() and '..' not in p.parts and '\\' not in name
        assert name not in seen and not stat.S_ISLNK(item.external_attr >> 16)
        seen.add(name)
        total += item.file_size
        assert total <= 128 * 1024 * 1024 and len(seen) <= 20000
    assert 'manifest.json' in seen and 'server/bin/alexa-cli.js' in seen
    z.extractall(dest)
for file in source.rglob('*'):
    if file.is_file():
        relative = file.relative_to(source)
        if any(part in {'.bin', '.cache', '.DS_Store'} for part in relative.parts):
            continue
        actual = dest / relative
        assert actual.is_file() and actual.read_bytes() == file.read_bytes(), str(relative)
`, archive, extracted, directory], { stdio: 'inherit', timeout: 120000 });
const entry = path.join(extracted, manifest.server.entry_point);
const config = path.join(extracted, 'unconfigured.json');
const env = Object.fromEntries(Object.entries(process.env).filter(([name, value]) =>
  typeof value === 'string' && ['PATH', 'HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL'].includes(name.toUpperCase())));
const transport = new StdioClientTransport({ command: process.execPath, args: [entry, '--mcp'],
  cwd: extracted, env: { ...env, ALEXA_CONFIG_PATH: config, ALEXA_PERMISSIONS: '' }, stderr: 'pipe' });
const client = new Client({ name: 'private-mcpb-archive', version: '1' });
try {
  await client.connect(transport);
  const list = await client.listTools();
  assert.ok(list.tools.some(t => t.name === 'login'));
  const denied = await client.callTool({ name: 'getDevices' });
  assert.equal(denied.isError, true);
  assert.match(JSON.stringify(denied.content), /FORBIDDEN/);
  assert.equal(fs.existsSync(config), false);
} finally { await client.close(); }
log(JSON.stringify({kind:'mcpb_archive_evidence', version:manifest.version, toolVersion, sha256:digest,
  bytes:fs.statSync(archive).size, archive:'official pack', extractedLaunch:'passed', signed:false,
  realHost:'not tested', publication:false}));
