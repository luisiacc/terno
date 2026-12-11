import { subtle } from "./subtle";

/** The platform's CSPRNG (expo-crypto's, on the phone): fills an integer typed array in place. */
export interface RandomSource {
  getRandomValues<T extends ArrayBufferView>(array: T): T;
  randomUUID(): string;
}

const INTEGER_ARRAYS = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, BigInt64Array, BigUint64Array];

/**
 * Plan 376 §3: `globalThis.crypto` for an engine with none. What it already has stays (vitest's Node, a future Hermes);
 * what it lacks comes from `random` and `subtle.ts`. getRandomValues keeps WebCrypto's checks: integer arrays only,
 * 65,536 bytes at most.
 */
export function installCrypto(scope: { crypto?: Partial<Crypto> }, random: RandomSource): void {
  const crypto = (scope.crypto ??= {}) as Record<string, unknown>;
  crypto.getRandomValues ??= <T extends ArrayBufferView>(array: T): T => {
    if (!INTEGER_ARRAYS.some((type) => array instanceof type)) throw new DOMException("getRandomValues takes an integer array", "TypeMismatchError");
    if (array.byteLength > 65536) throw new DOMException("getRandomValues fills 65,536 bytes at most", "QuotaExceededError");
    return random.getRandomValues(array);
  };
  crypto.randomUUID ??= () => random.randomUUID();
  crypto.subtle ??= subtle;
}
