import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { frame } from "@terno/cloud-protocol";

/** Plan 320 §1.2, §4.6, §5.1: opaque names under K_index, 32 bytes each. The server sees them, never what they name. */

const mac = (kIndex: Uint8Array, msg: Uint8Array): Uint8Array => hmac(sha256, kIndex, msg);

/** an address as every device writes it: trimmed and lowercased (no Unicode normalization) */
export const normalizeAddress = (address: string): string => address.trim().toLowerCase();

/** which mail account a record is about (provider kind included: Gmail and IMAP for one mailbox are two accounts) */
export function holdsToken(kIndex: Uint8Array, providerKind: string, address: string): Uint8Array {
  return mac(kIndex, frame("terno/acct/v1", providerKind, normalizeAddress(address)));
}

/** plan 321 §5: an address alone, for the forward home every connection of that mailbox shares */
export function addressToken(kIndex: Uint8Array, address: string): Uint8Array {
  return mac(kIndex, frame("terno/addr/v1", normalizeAddress(address)));
}

/** a record's id: its kind (never containing "/", so never one of the domains above) and its stable key */
export function recordId(kIndex: Uint8Array, kind: string, stableKey: string): Uint8Array {
  return mac(kIndex, frame(kind, stableKey));
}

/** a shared answer's key: the route (upstream and model) and the canonical first request (§1.2) */
export function callKey(kIndex: Uint8Array, route: string, canonicalFirstRequest: string): Uint8Array {
  return mac(kIndex, frame("terno/call/v1", route, canonicalFirstRequest));
}

/** HMAC keys for `callKeyAsync`, by the K_index they were imported from (one import per epoch's keys) */
const hmacKeys = new WeakMap<Uint8Array, Promise<Awaited<ReturnType<typeof crypto.subtle.importKey>>>>();

/**
 * `callKey` through WebCrypto: the same bytes, off the event loop (a 20k-character prompt is ~40 KB to hash on every
 * background task, plan 320 §11's perf gate).
 */
export async function callKeyAsync(kIndex: Uint8Array, route: string, canonicalFirstRequest: string): Promise<Uint8Array> {
  let key = hmacKeys.get(kIndex);
  if (!key) {
    key = crypto.subtle.importKey("raw", new Uint8Array(kIndex), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    hmacKeys.set(kIndex, key);
  }
  const msg = frame("terno/call/v1", route, canonicalFirstRequest);
  return new Uint8Array(await crypto.subtle.sign("HMAC", await key, new Uint8Array(msg)));
}

/**
 * JSON with every object's keys sorted (by UTF-16 code units, as `Array.prototype.sort` does) and no whitespace; strings
 * as given, no Unicode normalization. Otherwise as `JSON.stringify` (`toJSON` honoured, undefined members dropped, in
 * arrays null). A non-finite number or a bigint throws: it has no JSON of its own and would collide with null.
 */
export function canonicalJson(value: unknown): string {
  const out = canonical(value);
  if (out === undefined) throw new TypeError("canonicalJson: nothing to encode");
  return out;
}

function canonical(value: unknown): string | undefined {
  if (value !== null && typeof value === "object" && typeof (value as { toJSON?: unknown }).toJSON === "function") value = (value as { toJSON: () => unknown }).toJSON();
  if (value === null) return "null";
  switch (typeof value) {
    case "string":
    case "boolean":
      return JSON.stringify(value);
    case "number":
      if (!Number.isFinite(value)) throw new TypeError("canonicalJson: a number must be finite");
      return JSON.stringify(value);
    case "bigint":
      throw new TypeError("canonicalJson: bigint");
    case "object":
      if (Array.isArray(value)) return `[${value.map((v) => canonical(v) ?? "null").join(",")}]`;
      return `{${Object.keys(value as object)
        .sort()
        .flatMap((k) => {
          const v = canonical((value as Record<string, unknown>)[k]);
          return v === undefined ? [] : [`${JSON.stringify(k)}:${v}`];
        })
        .join(",")}}`;
    default:
      return undefined;
  }
}
