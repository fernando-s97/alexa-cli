/** Shared application input limit after framing, before recursive schema validation or effects. */
export function isBoundedInput(input: unknown): boolean {
  const stack: { value: unknown; depth: number }[] = [{ value: input, depth: 0 }];
  let nodes = 0, bytes = 0;
  const ancestors: object[] = [];
  while (stack.length) {
    const { value, depth } = stack.pop()!;
    if (++nodes > 20000 || depth > 32) return false;
    bytes += 8;
    if (typeof value === 'number' && !Number.isFinite(value)) return false;
    if (typeof value === 'string') bytes += Buffer.byteLength(value);
    else if (value !== null && typeof value === 'object') {
      // An in-memory MCP client may reuse an object in sibling arguments.
      // Count each occurrence as on the wire, rejecting cycles on the active path.
      ancestors.length = depth;
      if (ancestors.includes(value)) return false;
      ancestors.push(value);
      const keys = Object.keys(value);
      if (keys.length + stack.length + nodes > 20000) return false;
      for (const key of keys) {
        // Record parsers may silently discard this own key.
        if (key === '__proto__') return false;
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
