// Plan 387: node:crypto's createHash, the one part imapflow uses (a message's stable id, MD5 of path:uidValidity:uid,
// nothing secret), on @noble/hashes.
import { md5, sha1 } from "@noble/hashes/legacy.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

const HASHES = { md5, sha1, sha256 } as const;

export function createHash(algorithm: string) {
  const hash = HASHES[algorithm.toLowerCase() as keyof typeof HASHES];
  if (!hash) throw new Error(`createHash: ${algorithm} isn't available on the phone`);
  const parts: Uint8Array[] = [];
  const self = {
    update(data: string | Uint8Array) {
      parts.push(typeof data === "string" ? utf8ToBytes(data) : data);
      return self;
    },
    digest(encoding?: "hex") {
      const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of parts) {
        all.set(p, at);
        at += p.length;
      }
      const out = hash(all);
      if (encoding === "hex") return bytesToHex(out);
      if (encoding) throw new Error(`createHash: digest(${encoding}) isn't available on the phone`);
      return out;
    },
  };
  return self;
}

export default { createHash };
