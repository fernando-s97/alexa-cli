import { parseArgv } from './argv';
import type { AuthorizationPolicy } from './authorization';
import { COMMAND_BY_NAME } from './commands';
import { coerce } from './coerce';
import { CliError, EXIT_AUTH, EXIT_ERROR, EXIT_OK, errorText } from './errors';
import { createOperationExecutor } from './execution';
import { login } from './login';
import { redact, secretsFromEnv } from './redact';
import type { Dependencies } from './types';

export async function run(argv: readonly string[], deps: Dependencies, policy?: AuthorizationPolicy): Promise<number> {
  const secrets = secretsFromEnv(deps.env);
  const say = (message: string): void => {
    deps.stderr.write(`${redact(message, secrets)}\n`);
  };

  try {
    const parsed = parseArgv(argv);
    if (parsed.versionText !== undefined) {
      deps.stdout.write(parsed.versionText);
      return EXIT_OK;
    }
    if (parsed.helpText !== undefined) {
      deps.stderr.write(parsed.helpText);
      return parsed.help ? EXIT_OK : EXIT_ERROR;
    }
    if (parsed.command === 'login') {
      if (parsed.format === 'pretty') throw new CliError('login only supports protected JSON output');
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

    const command = parsed.command === undefined ? undefined : COMMAND_BY_NAME.get(parsed.command);
    if (!command || !command.exposure.cli) throw new CliError(`unknown command ${parsed.command}`);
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
    const output = parsed.format === 'pretty' ? JSON.stringify(JSON.parse(result.json), null, 2) : result.json;
    deps.stdout.write(`${output}\n`);
    return EXIT_OK;
  } catch (err) {
    say(errorText(err));
    return err instanceof CliError ? err.exitCode : EXIT_ERROR;
  }
}

