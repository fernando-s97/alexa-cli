import process from 'node:process';
import catalog from '../dist/src/application/operations/catalog.js';

const lines = [
  '# Command reference',
  '',
  'Generated from the canonical operation registry. Do not edit manually.',
  '',
  'All operations below are available through the CLI and MCP by default. CLI names and MCP tool names are identical. Required arguments have no suffix; optional arguments end with `?`.',
  '',
  '| Operation | Permission | Parameters |',
  '| --- | --- | --- |',
  ...catalog.COMMANDS.filter(operation => operation.exposure.cli && operation.exposure.mcp).map(operation => {
    const params = operation.params.map(param =>
      '\x60--' + param.name + ' <' + param.type + '>' + (param.required ? '' : '?') + '\x60',
    ).join(', ') || 'None';
    return '| \x60' + operation.name + '\x60 | \x60' + operation.access.permission + '\x60 | ' + params + ' |';
  }),
  '',
  'Regenerate after changing the registry:',
  '',
  '\x60\x60\x60sh',
  'npm run build',
  'node scripts/command-reference.mjs > docs/commands.md',
  '\x60\x60\x60',
  '',
];
process.stdout.write(lines.join('\n'));
