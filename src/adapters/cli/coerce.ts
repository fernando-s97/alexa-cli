import { CliError } from '../../shared/errors';
import type { ParamType } from '../../application/operations/catalog';

export function coerce(raw: string, type: ParamType, flag: string): unknown {
  try {
    switch (type) {
      case 'text':
        return raw;
      case 'number':
        return coerceNumber(raw, flag);
      case 'boolean':
        return coerceBoolean(raw, flag);
      case 'json':
        return JSON.parse(raw);
      case 'jsonish':
        return coerceJsonish(raw);
      case 'value':
        return coerceValue(raw);
      default:
        return raw;
    }
  } catch (err) {
    if (err instanceof CliError) throw err;
    throw new CliError(`invalid value for --${flag}`);
  }
}

function coerceNumber(raw: string, flag: string): number {
  const value = Number(raw.trim());
  if (!Number.isFinite(value)) throw new CliError(`invalid value for --${flag}`);
  return value;
}

function coerceBoolean(raw: string, flag: string): boolean {
  const value = raw.trim();
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new CliError(`invalid value for --${flag}`);
}

function coerceJsonish(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return JSON.parse(trimmed);
  return raw;
}

export const STRING_VALUE_PREFIX = 'str:';

function coerceValue(raw: string): unknown {
  if (raw.startsWith(STRING_VALUE_PREFIX)) return raw.slice(STRING_VALUE_PREFIX.length);
  const trimmed = raw.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null') return null;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return JSON.parse(trimmed);
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  return raw;
}
