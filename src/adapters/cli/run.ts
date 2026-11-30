import { parseArgv } from './argv';
import { installDiagnosticRouting, type DiagnosticRouting } from '../stdio/diagnostics';
import type { AuthorizationPolicy } from '../../security/authorization';
import { COMMAND_BY_NAME } from '../../application/operations/catalog';
import { coerce } from './coerce';
import { CliError, EXIT_AUTH, EXIT_ERROR, EXIT_OK, errorText } from '../../shared/errors';
import { createOperationExecutor } from '../../bootstrap/execution';
import { login } from '../../infrastructure/alexa/login';
import { redact, secretsFromEnv } from '../../security/redact';
import type { Dependencies } from '../../infrastructure/alexa/types';

export async function run(argv: readonly string[], deps: Dependencies, policy?: AuthorizationPolicy): Promise<number> {
  const secrets = secretsFromEnv(deps.env);
  let routing: DiagnosticRouting | undefined;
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
    // Only the real executable owns global process streams; fixture/embedding streams stay untouched.
    if (deps.stdout === process.stdout && deps.stderr === process.stderr) routing = installDiagnosticRouting(secrets);
    const result = await createOperationExecutor(deps, parsed.flags, undefined, { transport: 'cli', policy }).execute(command.name, input);
    if (!result.ok) {
      say(result.message);
      return result.kind === 'authentication' ? EXIT_AUTH : EXIT_ERROR;
    }
    const output = parsed.format === 'pretty' ? JSON.stringify(JSON.parse(result.json), null, 2) : result.json;
    (routing?.output ?? deps.stdout).write(`${output}\n`);
    return EXIT_OK;
  } catch (err) {
    say(errorText(err));
    return err instanceof CliError ? err.exitCode : EXIT_ERROR;
  } finally {
    if (routing) await routing.finish();
  }
}

