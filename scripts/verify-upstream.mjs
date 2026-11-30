import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import console from 'node:console';

const reviewed = {
  'alexa-remote2': {
    version: '8.1.1',
    files: {
      'alexa-remote.js': 'f90b5e6105792016d695cb59137348d937e3f780',
      'alexa-http2push.js': '1535b29d1307ece7e4f9ea780f1280fe445131ef',
      'alexa-wsmqtt.js': 'b2cbdfd1915198a629a188a11564be1e63e067d9',
    },
  },
  'alexa-cookie2': {
    version: '5.0.6',
    files: {
      'alexa-cookie.js': 'a307a85a546b9f53bccddd8c1fdae67c3ec6e431',
      'lib/proxy.js': '8d459a153288c5a43d29af399e88f15fa800e88a',
    },
  },
  commander: {
    version: '15.1.0',
    files: {
      'index.js': 'e98559dfd2b960744f1d60697f32fcfc931d6b79',
      'lib/argument.js': '6da521d9fcc11a52508fd57d856ff0b14396b7e8',
      'lib/command.js': 'c57ea3a7e916213ad6ec003143c4bd8b363417d7',
      'lib/error.js': 'd00f874b4e1fc56e75ea808febddd2c73d10f76b',
      'lib/help.js': 'd39a5876240bed23f473e25fdad74aa99217f9f1',
      'lib/option.js': 'ff8886ad95b89552b0787e2830c666b69ac88d12',
      'lib/suggestSimilar.js': '19930064dcc6e12e4ecdb648b098a687a6087f62',
    },
  },
};

for (const [name, expected] of Object.entries(reviewed)) {
  const base = path.join('node_modules', name);
  const manifest = JSON.parse(fs.readFileSync(path.join(base, 'package.json'), 'utf8'));
  assert.equal(manifest.version, expected.version, name + ': review and update pinned evidence');
  for (const [file, sha] of Object.entries(expected.files)) {
    const bytes = fs.readFileSync(path.join(base, file));
    const actual = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
    assert.equal(actual, sha, name + '/' + file + ': source blob mismatch');
  }
  console.log(name + '@' + expected.version + ': ' + Object.keys(expected.files).length + ' source blobs verified');
}
