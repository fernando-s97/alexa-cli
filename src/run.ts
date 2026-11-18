import { parseArgv } from './argv';
import { COMMAND_BY_NAME, commandHelp, rootHelp, type CommandSpec } from './commands';
import { coerce } from './coerce';
import { resolveEndpoint } from './config';
import { AuthExpiredError, CliError, EXIT_AUTH, EXIT_ERROR, EXIT_OK, errorText, isAuthError } from './errors';
import { login } from './login';
import { collectSecrets, redact } from './redact';
import { openSession, parseRegistration } from './session';
import type { AlexaSession, Dependencies } from './types';

const GLOBAL_FLAGS = new Set(['amazon-page', 'accept-language']);
const LOGIN_FLAGS = new Set(['amazon-page', 'accept-language', 'timeout', 'proxy-port']);

export async function run(argv: readonly string[], deps: Dependencies): Promise<number> {
  let secrets: string[] = [];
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
        alexaCookie: deps.alexaCookie,
      });
    }

    const command = COMMAND_BY_NAME.get(parsed.command);
    if (!command) throw new CliError(`unknown command ${parsed.command}`);
    if (parsed.help) {
      deps.stderr.write(commandHelp(command));
      return EXIT_OK;
    }

    rejectUnknownFlags(parsed.flags, new Set([...GLOBAL_FLAGS, ...command.params.map((item) => item.name)]));
    const registrationRaw = deps.env.ALEXA_REGISTRATION;
    const registration = parseRegistration(registrationRaw);
    secrets = collectSecrets(registration, registrationRaw);
    const endpoint = resolveEndpoint(parsed.flags, deps.env, registration);
    const alexa = await openSession(
      deps.createAlexaRemote,
      registration,
      endpoint.amazonPage,
      endpoint.acceptLanguage,
    );
    const result = await invoke(alexa, command, parsed.flags);
    writeJson(deps.stdout, result, secrets);
    return EXIT_OK;
  } catch (err) {
    if (err instanceof AuthExpiredError || isAuthError(err)) {
      say('Authentication expired or invalid');
      return EXIT_AUTH;
    }
    say(errorText(err));
    return err instanceof CliError ? err.exitCode : EXIT_ERROR;
  }
}

function rejectUnknownFlags(flags: ReadonlyMap<string, string>, allowed: ReadonlySet<string>): void {
  for (const name of flags.keys()) {
    if (!allowed.has(name)) throw new CliError(`unknown option --${name}`);
  }
}

async function invoke(
  alexa: AlexaSession,
  command: CommandSpec,
  flags: ReadonlyMap<string, string>,
): Promise<unknown> {
  const fn = alexa[command.name];
  if (typeof fn !== 'function') throw new CliError(`method ${command.name} is not available`);

  const before: unknown[] = [];
  const after: unknown[] = [];
  const leading = command.params.filter((item) => !item.afterCallback);
  let lastProvided = -1;
  leading.forEach((item, index) => {
    if (flags.has(item.name)) lastProvided = index;
  });
  for (const item of command.params) {
    if (item.required && !flags.has(item.name)) throw new CliError(`missing --${item.name}`);
  }
  for (let index = 0; index <= lastProvided; index += 1) {
    const item = leading[index];
    if (!item) continue;
    const raw = flags.get(item.name);
    before.push(raw === undefined ? undefined : coerce(raw, item.type, item.name));
  }
  for (const item of command.params) {
    if (!item.afterCallback || !flags.has(item.name)) continue;
    const raw = flags.get(item.name);
    if (raw === undefined) continue;
    after.push(coerce(raw, item.type, item.name));
  }

  if (command.sync) return (fn as (...args: unknown[]) => unknown).call(alexa, ...before);

  return new Promise((resolve, reject) => {
    let settled = false;
    const callback = (...args: unknown[]): void => {
      if (settled) return;
      settled = true;
      if (command.authentication) {
        const authenticated = args[0];
        const err = args[1];
        if (authenticated === true && !err) resolve(true);
        else if (err && !isAuthError(err) && authenticated !== false) reject(err);
        else reject(new AuthExpiredError());
        return;
      }
      const err = args[0];
      if (err) reject(err);
      else resolve(args[1]);
    };
    (fn as (...args: unknown[]) => unknown).call(alexa, ...before, callback, ...after);
  });
}

function writeJson(stdout: NodeJS.WritableStream, value: unknown, secrets: readonly string[]): void {
  let json: string;
  try {
    json = JSON.stringify(value === undefined ? null : value);
  } catch {
    throw new CliError('result could not be encoded as JSON');
  }
  stdout.write(`${redact(json, secrets)}\n`);
}
