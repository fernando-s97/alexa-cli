import type { z } from 'zod';
import { CliError } from '../../shared/errors';
import type { CommandSpec } from './catalog';

export function inputShape(command: CommandSpec): Record<string, z.ZodType> {
  return command.input.shape;
}

export function validateInput(command: CommandSpec, input: Record<string, unknown>): Record<string, unknown> {
  for (const item of command.params) {
    if (item.required && !Object.prototype.hasOwnProperty.call(input, item.name)) {
      throw new CliError(`missing --${item.name}`);
    }
  }
  const parsed = command.input.safeParse(input);
  if (!parsed.success) throw new CliError('invalid command input');
  return parsed.data;
}
