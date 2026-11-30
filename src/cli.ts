import { defaultDependencies } from './dependencies';
import { EXIT_ERROR } from './errors';
import { startMcp } from './mcp';
import { run } from './run';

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
