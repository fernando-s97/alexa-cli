import { defaultDependencies } from './bootstrap/dependencies';
import { EXIT_ERROR, OperationError } from './shared/errors';

function mcpInvocation(argv: readonly string[]): { configPath?: string } | undefined {
  const args = [...argv];
  let configPath: string | undefined;
  const consumeConfig = () => {
    if (args[0] === '--config') {
      args.shift();
      const value = args.shift();
      if (!value || value.startsWith('--')) throw new OperationError('Invalid MCP configuration argument', 'INVALID_INPUT');
      configPath = value;
    } else if (args[0]?.startsWith('--config=')) {
      configPath = args.shift()!.slice('--config='.length);
    }
  };
  if (args[0] === '--config' || args[0]?.startsWith('--config=')) {
    const markerIndex = args[0] === '--config' ? 2 : 1;
    if (!['mcp', '--mcp'].includes(args[markerIndex])) return undefined;
    consumeConfig();
  }
  if (!['mcp', '--mcp'].includes(args[0])) return undefined;
  args.shift();
  if (configPath === undefined) consumeConfig();
  if (args.length || configPath === '') throw new OperationError('Invalid MCP arguments', 'INVALID_INPUT');
  return { configPath };
}

const flushAndExit = async (code: number): Promise<void> => {
  await Promise.all([process.stdout, process.stderr].map(stream => new Promise<void>(resolve => {
    stream.write('', () => resolve());
  })));
  process.exit(code);
};
async function main() {
  const argv = process.argv.slice(2);
  const mcp = mcpInvocation(argv);
  if (mcp) {
    const { startMcp } = await import('./adapters/mcp/server.js');
    await startMcp(defaultDependencies(), mcp.configPath);
  } else {
    const { run } = await import('./adapters/cli/run.js');
    await flushAndExit(await run(argv, defaultDependencies()));
  }
}
void main().catch(() => {
  process.stderr.write('Application startup failed\n');
  void flushAndExit(EXIT_ERROR);
});
