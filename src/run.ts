import { parseArgv } from './argv';
import type { AuthorizationPolicy } from './authorization';
import { COMMAND_BY_NAME, commandHelp, rootHelp } from './commands';
import { coerce } from './coerce';
import { CliError, EXIT_AUTH, EXIT_ERROR, EXIT_OK, errorText } from './errors';
import { createOperationExecutor } from './execution';
import { login } from './login';
import { redact, secretsFromEnv } from './redact';
import type { Dependencies } from './types';

const GLOBAL_FLAGS = new Set(['amazon-page', 'accept-language']);
const LOGIN_FLAGS = new Set(['amazon-page', 'accept-language', 'timeout', 'proxy-port']);

export async function run(argv: readonly string[], deps: Dependencies, policy?: AuthorizationPolicy): Promise<number> {
  const secrets = secretsFromEnv(deps.env);
  const say = (message: string): void => {
    deps.stderr.write(`${redact(message, secrets)}\n`);
  };

  try {
    const parsed = parseArgv(argv);
    if (!parsed.command) {
      deps.stderr.write(rootHelp());
      return parsed.help ? EXIT_OK : EXIT_ERROR;
    }
    if (parsed.command === 'login') {
      rejectUnknownFlags(parsed.flags, LOGIN_FLAGS);
      if (parsed.help) {
        deps.stderr.write(
          'Usage: alexa-cli login [--amazon-page page] [--accept-language tag] [--proxy-port n] [--timeout ms]\n',
        );
        return EXIT_OK;
      }
      return await login({
        flags: parsed.flags,
        env: deps.env,
        stdout: deps.stdout,
        stderr: deps.stderr,
        stdoutIsTTY: deps.stdoutIsTTY,
        processStdout: deps.processStdout,
        alexaCookie: deps.alexaCookie,
      });
    }

    const command = COMMAND_BY_NAME.get(parsed.command);
    if (!command || !command.exposure.cli) throw new CliError(`unknown command ${parsed.command}`);
    if (parsed.help) {
      deps.stderr.write(commandHelp(command));
      return EXIT_OK;
    }

    rejectUnknownFlags(parsed.flags, new Set([...GLOBAL_FLAGS, ...command.params.map((item) => item.name)]));
    const input: Record<string, unknown> = {};
    for (const item of command.params) {
      const raw = parsed.flags.get(item.name);
      if (raw !== undefined) input[item.name] = coerce(raw, item.type, item.name);
    }
    const result = await createOperationExecutor(deps, parsed.flags, undefined, { transport: 'cli', policy }).execute(command.name, input);
    if (!result.ok) {
      say(result.message);
      return result.kind === 'authentication' ? EXIT_AUTH : EXIT_ERROR;
    }
    deps.stdout.write(`${result.json}\n`);
    return EXIT_OK;
  } catch (err) {
    say(errorText(err));
    return err instanceof CliError ? err.exitCode : EXIT_ERROR;
  }
}

function rejectUnknownFlags(flags: ReadonlyMap<string, string>, allowed: ReadonlySet<string>): void {
  for (const name of flags.keys()) {
    if (!allowed.has(name)) throw new CliError(`unknown option --${name}`);
  }
}

