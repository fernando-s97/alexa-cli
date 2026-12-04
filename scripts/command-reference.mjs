import process from 'node:process';
import catalog from '../dist/src/application/operations/catalog.js';
import administration from '../dist/src/application/administration/operations.js';

const cli = {
  "setup": "`setup`",
  "get_config_status": "`config status`",
  "validate_config": "`config validate`",
  "configure": "`config update --expected-revision REVISION`",
  "login": "`login [--device-name <name>]`",
  "get_auth_status": "`auth status`",
  "cancel_login": "Ctrl-C during CLI login"
};

const lines = [
  '# Command reference',
  '',
  'Generated from the canonical operation registry. Do not edit manually.',
  '',
  'Administrative capabilities are available without an Alexa session. Functional operations require a verified session. Required arguments have no suffix; optional arguments end with `?`.',
  '',
  "## Administration",
  "",
  "| MCP tool | Permission | CLI |",
  "| --- | --- | --- |",
  ...administration.ADMIN_COMMANDS.map(operation => '| `'+operation.name+'` | `'+operation.permission+'` | '+cli[operation.name]+' |'),
  "",
  "Configuration JSON for setup/validate/update is read from CLI stdin or supplied as MCP configuration input. MCP attempt status/cancel uses attemptId.",
  "",
  "## Alexa operations",
  "",
  "CLI command names and MCP tool names below are identical.",
  "",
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
