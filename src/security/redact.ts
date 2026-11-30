const SENSITIVE_KEY = /token|cookie|csrf|secret|password|frc|private|adp|map-md|login/i;
const MIN_SECRET_LENGTH = 8;
const SECRET_FIELD = /^(?:.*(?:cookie|csrf|password|private[_-]?key|refresh[_-]?token|access[_-]?token|adp[_-]?token|frc|map-md|client[_-]?secret|authorization))$/i;

export function collectSecrets(value: unknown, raw?: string): string[] {
  const found = new Set<string>();
  if (raw && raw.length >= MIN_SECRET_LENGTH) found.add(raw);
  walk(value, found);
  return [...found].sort((a, b) => b.length - a.length);
}

function walk(value: unknown, found: Set<string>, key?: string): void {
  if (typeof value === 'string') {
    if (key && SENSITIVE_KEY.test(key)) addSecret(found, value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) walk(item, found, key);
    return;
  }
  if (value && typeof value === 'object') {
    for (const [childKey, child] of Object.entries(value)) walk(child, found, childKey);
  }
}

function addSecret(found: Set<string>, value: string): void {
  if (value.length >= MIN_SECRET_LENGTH) found.add(value);
  for (const part of value.split(';')) {
    const separator = part.indexOf('=');
    const piece = (separator === -1 ? part : part.slice(separator + 1)).trim();
    if (piece.length >= MIN_SECRET_LENGTH) found.add(piece);
  }
}

export function redact(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) {
    if (secret.length < MIN_SECRET_LENGTH || !out.includes(secret)) continue;
    out = out.split(secret).join('[redacted]');
  }
  return out;
}

export function secretsFromEnv(env: NodeJS.ProcessEnv): string[] {
  const raw = env.ALEXA_REGISTRATION;
  if (!raw) return [];
  try {
    return collectSecrets(JSON.parse(raw), raw);
  } catch {
    return raw.length >= MIN_SECRET_LENGTH ? [raw] : [];
  }
}

/** Work on parsed JSON values, never replace bytes inside serialized JSON. */
export function redactJson(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === 'string') return redact(value, secrets);
  if (Array.isArray(value)) return value.map(item => redactJson(item, secrets));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
      redact(key, secrets),
      SECRET_FIELD.test(key) ? '[redacted]' : redactJson(item, secrets),
    ]));
  }
  return value;
}
