import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import process from 'node:process';
import { log } from 'node:console';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const [prior, next] = process.argv.slice(2);
assert.ok(prior && next && path.isAbsolute(prior) && path.isAbsolute(next));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function artifact(directory) {
  const metadata = JSON.parse(fs.readFileSync(path.join(directory, 'integrity.json'), 'utf8'));
  const files = fs.readdirSync(directory).filter(file => file.endsWith('.tgz'));
  assert.equal(files.length, 1);
  const file = path.join(directory, files[0]);
  assert.equal(hash(fs.readFileSync(file)), metadata.sha256);
  return { file, ...metadata };
}
const previous = artifact(prior), candidate = artifact(next);
assert.notEqual(previous.sha256, candidate.sha256, 'Expected distinct private builds');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'alexa-rollback-'));
const npm = process.env.npm_execpath;
assert.ok(npm, 'Run npm run package:rollback');
const exec = args => execFileSync(process.execPath, [npm, ...args], { cwd: temp, encoding: 'utf8', timeout: 120000, maxBuffer: 32 * 1024 * 1024 });
const cache = path.join(temp, 'cache');
const entry = path.join(temp, 'node_modules/alexa-cli/bin/alexa-cli.js');
const config = path.join(temp, 'config.json');
const sentinel = Buffer.from('{"synthetic":"configuration-not-to-be-touched"}\n');
const env = { ...process.env, ALEXA_CONFIG_PATH: config, ALEXA_PERMISSIONS: '', ALEXA_DIAGNOSTICS: 'off' };
function install(a) {
  exec(['install','--offline','--ignore-scripts','--no-audit','--no-fund','--package-lock=false','--cache',cache,a.file]);
  const version = spawnSync(process.execPath,[entry,'--version'],{cwd:temp,env,encoding:'utf8',timeout:30000});
  assert.equal(version.status,0);
  assert.equal(version.stdout.trim(),a.version);
  const denied = spawnSync(process.execPath,[entry,'getDevices'],{cwd:temp,env,encoding:'utf8',timeout:30000});
  assert.equal(denied.status,1);
  assert.equal(denied.stdout,'');
  assert.match(denied.stderr,/FORBIDDEN/);
  assert.deepEqual(fs.readFileSync(config),sentinel);
  const source = path.join(temp,'node_modules/alexa-cli/dist/src/cli.js');
  return hash(fs.readFileSync(source));
}
function remove() {
  exec(['uninstall','--offline','--ignore-scripts','--no-audit','--no-fund','--package-lock=false','--cache',cache,'alexa-cli']);
  assert.equal(fs.existsSync(entry),false);
  assert.deepEqual(fs.readFileSync(config),sentinel);
}
try {
  fs.writeFileSync(path.join(temp,'package.json'),JSON.stringify({name:'private-rollback-fixture',version:'0.0.0',private:true}));
  fs.writeFileSync(config,sentinel,{mode:0o600});
  const oldHash=install(previous);
  remove();
  const newHash=install(candidate);
  assert.notEqual(oldHash,newHash,'Expected actual compiled startup change');
  remove();
  assert.equal(install(previous),oldHash);
  remove();
  log(JSON.stringify({kind:'private_rollback_evidence',previous:previous.sha256,candidate:candidate.sha256,previousVersion:previous.version,candidateVersion:candidate.version,replacement:'passed',rollback:'passed',configPreserved:true,automaticMigration:false}));
} finally { fs.rmSync(temp,{recursive:true,force:true}); }
