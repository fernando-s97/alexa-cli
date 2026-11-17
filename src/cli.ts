import { defaultDependencies } from './dependencies';
import { EXIT_ERROR } from './errors';
import { run } from './run';

run(process.argv.slice(2), defaultDependencies())
  .then((code) => {
    process.exit(code);
  })
  .catch(() => {
    process.stderr.write('Unexpected error\n');
    process.exit(EXIT_ERROR);
  });
