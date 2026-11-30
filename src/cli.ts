import { defaultDependencies } from './bootstrap/dependencies';
import { EXIT_ERROR } from './shared/errors';
import { startMcp } from './adapters/mcp/server';
import { run } from './adapters/cli/run';

const argv = process.argv.slice(2);
if (argv.length === 1 && (argv[0] === '--mcp' || argv[0] === 'mcp')) {
  startMcp(defaultDependencies()).catch(() => {
    process.stderr.write('Unexpected error\n');
    process.exit(EXIT_ERROR);
  });
} else {
  run(argv, defaultDependencies())
    .then((code) => {
      process.exit(code);
    })
    .catch(() => {
      process.stderr.write('Unexpected error\n');
      process.exit(EXIT_ERROR);
    });
}
