/** Shared application input limit, before recursive Zod validation or effects.
 * Before it, MCP only frames messages, requires tool arguments to be an object and copies them as JSON. */
export function isBoundedInput(input: unknown): boolean {
  const stack: { value: unknown; depth: number }[] = [{ value: input, depth: 0 }];
  let nodes = 0, bytes = 0;
  const seen = new WeakSet<object>();
  while (stack.length) {
    const { value, depth } = stack.pop()!;
    if (++nodes > 20000 || depth > 32) return false;
    bytes += 8;
    if (typeof value === 'string') bytes += Buffer.byteLength(value);
    else if (value !== null && typeof value === 'object') {
      if (seen.has(value)) return false;
      seen.add(value);
      const keys = Object.keys(value);
      if (keys.length + stack.length + nodes > 20000) return false;
      for (const key of keys) {
        bytes += Buffer.byteLength(key);
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (!descriptor || !('value' in descriptor)) return false;
        stack.push({ value: descriptor.value as unknown, depth: depth + 1 });
      }
    }
    if (bytes > 1024 * 1024) return false;
  }
  return true;
}
