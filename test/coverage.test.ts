import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import AlexaRemote from 'alexa-remote2';
import { METHOD_ALLOWLIST } from '../src/infrastructure/alexa/allowlist';
import { COMMANDS } from '../src/application/operations/catalog';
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

void test('enumerates alexa-remote2 public methods and fails if a method has no command', () => {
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

  const source = fs.readFileSync(path.join(ROOT, 'src/infrastructure/alexa/allowlist.ts'), 'utf8');
  const lines = source.split('\n');
  for (const [name, reason] of Object.entries(METHOD_ALLOWLIST)) {
    assert.equal(reason.trim().length > 0, true, `${name} needs a reason`);
    const index = lines.findIndex((line) => new RegExp(`^\\s+${name}:`).test(line));
    assert.equal(index > 0, true, `${name} is missing from the allowlist source`);
    const previous = lines.slice(Math.max(0, index - 3), index).join('\n');
    assert.match(previous, /\/\//, `${name} needs a comment explaining why it is excluded`);
  }

  for (const command of COMMANDS) {
    const method = (AlexaRemote.prototype as unknown as Record<string, unknown>)[command.name];
    assert.equal(typeof method, 'function', command.name);
    assert.deepEqual(
      command.params.map((item) => item.name),
      signatureParams(method),
      `${command.name} parameters differ from the library signature`,
    );
  }
});

function signatureParams(fn: unknown): string[] {
  const source = Function.prototype.toString.call(fn);
  const open = source.indexOf('(');
  let depth = 0;
  let end = -1;
  for (let index = open; index < source.length; index += 1) {
    const character = source[index];
    if (character === '(') depth += 1;
    else if (character === ')') {
      depth -= 1;
      if (depth === 0) {
        end = index;
        break;
      }
    }
  }
  const inside = source.slice(open + 1, end);
  return inside
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => part.replace(/=[\s\S]*$/, '').trim())
    .filter((name) => name !== 'callback');
}
