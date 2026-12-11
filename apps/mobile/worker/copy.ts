/**
 * Plan 376 step 5 (Neon's review, 4): what crosses into or out of a worklet runtime goes as new arrays. Worklets keeps
 * what it serialized by identity, so an array sent twice would arrive with its first bytes; plain objects and arrays
 * are rebuilt around the copies. Used on both sides: the port (host/worker-port.ts) and the workers (serve.ts).
 */
export function copied<T>(value: T): T {
  if (ArrayBuffer.isView(value)) {
    const view = value as unknown as { constructor: new (source: unknown) => T };
    return value instanceof DataView ? (new DataView(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength)) as T) : new view.constructor(value);
  }
  if (value instanceof ArrayBuffer) return value.slice(0) as T;
  if (Array.isArray(value)) return value.map(copied) as T;
  if (value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) out[key] = copied(item);
    return out as T;
  }
  return value;
}
