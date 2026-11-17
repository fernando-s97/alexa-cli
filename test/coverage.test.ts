import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import AlexaRemote from 'alexa-remote2';
import { METHOD_ALLOWLIST } from '../src/allowlist';
import { COMMANDS } from '../src/commands';
import { installNetworkGuard, ROOT } from './helpers';

installNetworkGuard();

function libraryMethods(): string[] {
  const proto = AlexaRemote.prototype as object;
  return Object.getOwnPropertyNames(proto).filter((name) => {
    if (name === 'constructor') return false;
    const descriptor = Object.getOwnPropertyDescriptor(proto, name);
    return typeof descriptor?.value === 'function';
  });
}

test('enumerates alexa-remote2 public methods and fails if a method has no command', () => {
  const methods = libraryMethods();
  const commands = new Set(COMMANDS.map((command) => command.name));
  const allowlist = new Set(Object.keys(METHOD_ALLOWLIST));
  const missing = methods.filter((name) => !commands.has(name) && !allowlist.has(name));
  const extra = [...commands].filter((name) => !methods.includes(name));
  const overlap = [...commands].filter((name) => allowlist.has(name));

  assert.deepEqual(missing, [], `public methods without a command or allowlist entry: ${missing.join(', ')}`);
  assert.deepEqual(extra, [], `commands that are not library methods: ${extra.join(', ')}`);
  assert.deepEqual(overlap, [], `commands that are also allowlisted: ${overlap.join(', ')}`);
  assert.equal(new Set(COMMANDS.map((command) => command.name)).size, COMMANDS.length);

  const source = fs.readFileSync(path.join(ROOT, 'src/allowlist.ts'), 'utf8');
  const lines = source.split('\n');
  for (const [name, reason] of Object.entries(METHOD_ALLOWLIST)) {
    assert.equal(reason.trim().length > 0, true, `${name} needs a reason`);
    const index = lines.findIndex((line) => new RegExp(`^\\s+${name}:`).test(line));
    assert.equal(index > 0, true, `${name} is missing from the allowlist source`);
    const previous = lines.slice(Math.max(0, index - 3), index).join('\n');
    assert.match(previous, /\/\//, `${name} needs a comment explaining why it is excluded`);
  }
});
