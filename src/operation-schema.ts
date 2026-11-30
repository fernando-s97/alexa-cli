import { z } from 'zod';
import { CliError } from './errors';
import type { CommandSpec, ParamType } from './commands';

// Shared by the MCP descriptor and the application execution boundary.
export function inputShape(command: CommandSpec): Record<string, z.ZodType> {
  const shape: Record<string, z.ZodType> = {};
  for (const item of command.params) {
    const schema = schemaFor(item.type);
    shape[item.name] = item.required ? schema : schema.optional();
  }
  return shape;
}

function schemaFor(type: ParamType): z.ZodType {
  switch (type) {
    case 'text':
      return z.string();
    case 'number':
      return z.number();
    case 'boolean':
      return z.boolean();
    case 'json':
      return z.union([z.record(z.string(), z.json()), z.array(z.json())]);
    case 'jsonish':
      return z.union([z.string(), z.record(z.string(), z.json()), z.array(z.json())]);
    case 'value':
      return z.union([
        z.string(),
        z.number(),
        z.boolean(),
        z.null(),
        z.record(z.string(), z.json()),
        z.array(z.json()),
      ]);
    default:
      return z.string();
  }
}

export function validateInput(command: CommandSpec, input: Record<string, unknown>): Record<string, unknown> {
  for (const item of command.params) {
    if (item.required && !Object.prototype.hasOwnProperty.call(input, item.name)) {
      throw new CliError(`missing --${item.name}`);
    }
  }
  const parsed = z.strictObject(inputShape(command)).safeParse(input);
  if (!parsed.success) throw new CliError('invalid command input');
  return parsed.data;
}
