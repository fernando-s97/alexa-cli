import { createRequire } from 'node:module';
/** Single version source for CLI, MCP handshake and package manifests. */
export const packageVersion = (createRequire(__filename)('../../../package.json') as { version: string }).version;
