import { CliError } from './errors';

export interface ParsedArgv {
  command?: string;
  flags: Map<string, string>;
  help: boolean;
}

export function parseArgv(argv: readonly string[]): ParsedArgv {
  const flags = new Map<string, string>();
  let command: string | undefined;
  let help = false;

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === undefined) continue;
    if (token === '--help' || token === '-h') {
      help = true;
      continue;
    }
    if (token.startsWith('--')) {
      const equals = token.indexOf('=');
      if (equals !== -1) {
        const name = token.slice(2, equals);
        flags.set(name, token.slice(equals + 1));
        continue;
      }
      const name = token.slice(2);
      const next = argv[index + 1];
      if (next === undefined || next.startsWith('--')) {
        throw new CliError(`missing value for --${name}`);
      }
      flags.set(name, next);
      index += 1;
      continue;
    }
    if (command) throw new CliError(`unexpected argument ${token}`);
    command = token;
  }

  return command === undefined ? { flags, help } : { command, flags, help };
}
