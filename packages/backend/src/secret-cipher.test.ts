import { expect, it } from "vitest";
import { aesGcmSecretCipher } from "./secret-cipher";

const key = () => crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);

it("seals a secret as [version, iv, ciphertext+tag] and opens it again", async () => {
  const cipher = aesGcmSecretCipher(await key());
  const sealed = await cipher.encrypt("refresh-token ñ");
  expect(sealed[0]).toBe(1);
  expect(sealed.length).toBe(1 + 12 + new TextEncoder().encode("refresh-token ñ").length + 16);
  expect(await cipher.decrypt(sealed)).toBe("refresh-token ñ");
});

it("a fresh IV each time, and another key or a changed byte doesn't open it", async () => {
  const cipher = aesGcmSecretCipher(await key());
  const a = await cipher.encrypt("same");
  const b = await cipher.encrypt("same");
  expect(a.subarray(1, 13)).not.toEqual(b.subarray(1, 13));
  await expect(aesGcmSecretCipher(await key()).decrypt(a)).rejects.toThrow();
  const changed = a.slice();
  changed[20]! ^= 1;
  await expect(cipher.decrypt(changed)).rejects.toThrow();
  await expect(cipher.decrypt(new Uint8Array([2, ...a.subarray(1)]))).rejects.toThrow("Unknown secret format");
});

it("opens a secret held in a view into a larger buffer", async () => {
  const cipher = aesGcmSecretCipher(await key());
  const sealed = await cipher.encrypt("x");
  const big = new Uint8Array(sealed.length + 8);
  big.set(sealed, 4);
  expect(await cipher.decrypt(big.subarray(4, 4 + sealed.length))).toBe("x");
});
