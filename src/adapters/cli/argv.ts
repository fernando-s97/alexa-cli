import { Command, CommanderError, Option } from 'commander';
import { createRequire } from 'node:module';
import { COMMANDS } from '../../application/operations/catalog';
import { CliError } from '../../shared/errors';

export interface ParsedArgv {
  command?: string;
  flags: Map<string, string>;
  help: boolean;
  helpText?: string;
  versionText?: string;
  format?: 'json' | 'pretty';
}

const packageVersion = (createRequire(__filename)('../../../../package.json') as { version: string }).version;

function optionKey(name: string): string {
  return name.replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());
}

function stringFlags(options: Record<string, unknown>, names: readonly string[]): Map<string, string> {
  return new Map(names.flatMap(name => {
    const value = options[optionKey(name)];
    return typeof value === 'string' ? [[name, value] as const] : [];
  }));
}

const GLOBAL = ['amazon-page', 'accept-language'];

export function parseArgv(argv: readonly string[]): ParsedArgv {
  let output = '';
  let errorOutput = '';
  let result: ParsedArgv = { flags: new Map(), help: false };
  const program = new Command()
    .name('alexa-cli')
    .description('Manage Alexa devices, routines, media, and smart home resources.')
    .version(packageVersion)
    .helpCommand(false)
    .showSuggestionAfterError(false)
    .exitOverride()
    .configureOutput({
      writeOut: value => { output += value; },
      writeErr: value => { errorOutput += value; },
    })
    .option('--amazon-page <page>', 'Amazon retail domain (default: amazon.com.br)')
    .option('--accept-language <tag>', 'Accept-Language tag (default: pt-BR)')
    .addHelpText('after', '\nMCP server: alexa-cli --mcp (or alexa-cli mcp)')
    .option('--json', 'Machine-readable JSON (default)')
    .addOption(new Option('--output-format <format>', 'Output format').choices(['json', 'pretty']));

  const collect = (command: Command, names: readonly string[]): void => {
    const global = program.opts();
    const format = global.outputFormat === 'pretty' && !global.json ? 'pretty' : 'json';
    const flags = stringFlags({ ...global, ...command.opts() }, [...GLOBAL, ...names]);
    result = { command: command.name(), flags, help: false, format };
  };

  program.command('login')
    .description('Explicitly generate registration through a loopback browser login')
    .option('--timeout <ms>', 'Login timeout in milliseconds')
    .option('--proxy-port <port>', 'Local login proxy port')
    .action((_options, command: Command) => collect(command, ['timeout', 'proxy-port']));
  for (const operation of COMMANDS) {
    if (!operation.exposure.cli) continue;
    const command = program.command(operation.name).description(operation.description);
    for (const param of operation.params) {
      command.option(`--${param.name} <${param.type}>`, param.required ? 'Required' : 'Optional');
    }
    command.action((_options, selected: Command) => collect(selected, operation.params.map(param => param.name)));
  }

  // Commander accepts a following long option as a required option's value.
  // Preserve the previous grammar: a long-option-shaped value requires =.
  for (let i = 0; i < argv.length - 1; i++) {
    const token = argv[i];
    if (token.startsWith('--') && !token.includes('=') &&
      !['--help', '--version', '--json'].includes(token) && argv[i + 1].startsWith('--')) {
      throw new CliError(`missing value for ${token}`);
    }
  }
  try {
    program.parse([...argv], { from: 'user' });
  } catch (err) {
    if (err instanceof CommanderError) {
      if (err.code === 'commander.helpDisplayed' || err.code === 'commander.help') {
        return { ...result, help: err.exitCode === 0, helpText: output || program.helpInformation() };
      }
      if (err.code === 'commander.version') return { ...result, versionText: output };
      throw new CliError(errorOutput.trim() || err.message);
    }
    throw err;
  }
  if (!result.command) return { ...result, helpText: program.helpInformation() };
  return result;
}
