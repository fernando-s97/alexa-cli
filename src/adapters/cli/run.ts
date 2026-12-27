import { Command, CommanderError, Option } from 'commander';
import { packageVersion } from '../../shared/version';
import { COMMANDS } from '../../application/operations/catalog';
import { administrativeFailure } from '../../application/administration/operations';
import { MAX_CONFIGURATION_BYTES } from '../../application/configuration/contract';
import { createApplicationRuntime, type RuntimeOptions } from '../../bootstrap/runtime';
import { EXIT_AUTH, EXIT_ERROR, EXIT_OK, OperationError } from '../../shared/errors';
import { coerce } from './coerce';
import { installQuietOutput } from '../stdio/output';
import { errorPayload } from '../stdio/errors';
import { diagnosticSink } from '../stdio/observability';
import type { Dependencies } from '../../infrastructure/alexa/types';
import type { ExecutionResult } from '../../application/executor';

type Parsed = { operation?: string; input: Record<string, unknown>; configurationInput?: boolean;
  configPath?: string; pretty?: boolean; help?: string; version?: string };

function parse(argv: readonly string[]): Parsed {
  let stdout = '', stderr = '';
  let result: Parsed = { input: {} };
  const program = new Command().name('alexa-cli').description('Local Alexa CLI and MCP application')
    .version(packageVersion).helpCommand(false).showSuggestionAfterError(false).exitOverride()
    .configureOutput({ writeOut: value => { stdout += value; }, writeErr: value => { stderr += value; } })
    .option('--config <absolute-path>', 'Select the application configuration file')
    .option('--json', 'Machine-readable JSON (default)')
    .addOption(new Option('--output-format <format>', 'Output format').choices(['json', 'pretty']))
    .addHelpText('after', '\nMCP: alexa-cli --mcp [--config <absolute-path>]');
  const select = (operation: string, input: Record<string, unknown> = {}, configurationInput = false) => {
    const global = program.opts();
    result = { operation, input, configurationInput, configPath: global.config,
      pretty: global.outputFormat === 'pretty' && !global.json };
  };
  program.command('setup').description('Read complete nonsecret configuration JSON from stdin')
    .action(() => select('setup', {}, true));
  const config = program.command('config').description('Inspect and replace configuration');
  config.command('status').action(() => select('get_config_status'));
  config.command('validate').description('Validate JSON from stdin').action(() => select('validate_config', {}, true));
  config.command('update').requiredOption('--expected-revision <revision>').description('Replace using JSON from stdin')
    .action((opts: { expectedRevision: string }) => select('configure', { expectedRevision: opts.expectedRevision }, true));
  program.command('login').description('Start explicit browser login, persist and verify credentials')
    .option('--device-name <name>', 'Label for the new Amazon registration (default: local machine name)')
    .action((opts: { deviceName?: string }) => select('login', opts.deviceName === undefined ? {} : { deviceName: opts.deviceName }));
  const auth = program.command('auth').description('Inspect authentication state');
  auth.command('status').action(() => select('get_auth_status'));
  for (const operation of COMMANDS) {
    if (!operation.exposure.cli) continue;
    const command = program.command(operation.name).description(operation.description);
    for (const param of operation.params) command.option('--' + param.name + ' <' + param.type + '>', param.required ? 'Required' : 'Optional');
    command.action((opts: Record<string, unknown>) => {
      const input: Record<string, unknown> = {};
      for (const param of operation.params) {
        const key = param.name.replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());
        if (typeof opts[key] === 'string') input[param.name] = coerce(opts[key] as string, param.type, param.name);
      }
      select(operation.name, input);
    });
  }
  try { program.parse([...argv], { from: 'user' }); }
  catch (error) {
    if (error instanceof CommanderError) {
      if (error.code === 'commander.helpDisplayed' || error.code === 'commander.help') return { input: {}, help: stdout || program.helpInformation() };
      if (error.code === 'commander.version') return { input: {}, version: stdout };
      // Commander may echo arbitrary argv; do not echo untrusted input.
      void stderr;
      throw new OperationError('Invalid command input', 'INVALID_INPUT');
    }
    throw error;
  }
  return result.operation ? result : { input: {}, help: program.helpInformation() };
}

async function readConfiguration(input: AsyncIterable<string | Uint8Array>): Promise<unknown> {
  const chunks: Buffer[] = [];
  let length = 0;
  try {
    for await (const chunk of input) {
      const bytes = Buffer.from(chunk);
      length += bytes.length;
      if (length > MAX_CONFIGURATION_BYTES) throw new Error('limit');
      chunks.push(bytes);
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch { throw new OperationError('Configuration input must be bounded UTF-8 JSON', 'INVALID_CONFIG'); }
}

export async function run(argv: readonly string[], deps: Dependencies,
                            options: Omit<RuntimeOptions, 'transport' | 'configPath'> = {},
                            stdin: AsyncIterable<string | Uint8Array> = process.stdin): Promise<number> {
  let routing: ReturnType<typeof installQuietOutput> | undefined;
  let runtime: ReturnType<typeof createApplicationRuntime> | undefined;
  let signalHandler: (() => void) | undefined;
  const out = (value: string) => (routing?.output ?? deps.stdout).write(value);
  const say = (value: string) => (routing?.diagnostic ?? deps.stderr).write(value);
  const failure = (result: Extract<ExecutionResult, { ok: false }>) => {
    say(JSON.stringify(errorPayload(result)) + '\n');
    return result.kind === 'authentication' ? EXIT_AUTH : EXIT_ERROR;
  };
  try {
    const parsed = parse(argv);
    if (parsed.version !== undefined) { out(parsed.version); return EXIT_OK; }
    if (parsed.help !== undefined) { say(parsed.help); return EXIT_OK; }
    if (!parsed.operation) throw new OperationError('Operation is required', 'INVALID_INPUT');
    if (parsed.configurationInput) parsed.input.configuration = await readConfiguration(stdin);
    if (deps.stdout === process.stdout && deps.stderr === process.stderr) routing = installQuietOutput();
    runtime = createApplicationRuntime(deps, { ...options, configPath: parsed.configPath, transport: 'cli',
      observationSink: options.observationSink ?? diagnosticSink(deps.env, routing?.diagnostic ?? deps.stderr) });
    if (parsed.operation === 'login') {
      const owned = runtime;
      signalHandler = () => { void owned.shutdown().catch(() => undefined); };
      process.once('SIGINT', signalHandler);
      process.once('SIGTERM', signalHandler);
    }
    const result = await runtime.execute(parsed.operation, parsed.input);
    if (!result.ok) return failure(result);
    let value: unknown = JSON.parse(result.json);
    if (parsed.operation === 'login') {
      const started = value as { id: string; url?: string };
      if (started.url) say('Open ' + started.url + ' in your browser.\n');
      const completed = await runtime.waitForLogin(started.id);
      if (completed.state !== 'ready') {
        const failed = administrativeFailure(completed.error ?? (completed.state === 'expired' ? 'TIMEOUT' : 'LOGIN_CANCELLED'), completed.diagnostic, completed.cleanupDiagnostic);
        if (!failed.ok) return failure(failed);
      }
      value = completed;
    }
    out(JSON.stringify(value, null, parsed.pretty ? 2 : undefined) + '\n');
    return EXIT_OK;
  } catch (err) {
    const result = administrativeFailure(err instanceof OperationError ? err.code : 'INTERNAL_ERROR', err instanceof OperationError ? err.diagnostic : undefined);
    return result.ok ? EXIT_ERROR : failure(result);
  } finally {
    if (signalHandler) {
      process.off('SIGINT', signalHandler);
      process.off('SIGTERM', signalHandler);
    }
    try { await runtime?.shutdown(); } finally { await routing?.finish(); }
  }
}
