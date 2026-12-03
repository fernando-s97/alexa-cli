import console from 'node:console';
import { randomUUID } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';

const fixture = join(tmpdir(), 'alexa-stat-' + randomUUID());
writeFileSync(fixture, 'fixture', { flag: 'wx', mode: 0o600 });

try {
  const fd = openSync(fixture, 'r');

  try {
    const byPath = lstatSync(fixture);
    const byHandle = fstatSync(fd);
    const deviceEqual = byPath.dev === byHandle.dev;
    const inodeEqual = byPath.ino === byHandle.ino;

    console.log(JSON.stringify({
      node: process.versions.node,
      uv: process.versions.uv,
      platform: process.platform,
      deviceEqual,
      inodeEqual,
    }));

    if (!deviceEqual || !inodeEqual) process.exitCode = 1;
  } finally {
    closeSync(fd);
  }
} finally {
  rmSync(fixture, { force: true });
}
