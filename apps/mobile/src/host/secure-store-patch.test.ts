import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Plan 384 §1 (plan 376, Astra's review of step 3, point 2): Android's expo-secure-store dropped `commit()`'s answer, so the
 * install's key could be "saved" and lost, and every secret sealed under it orphaned. patches/expo-secure-store@58.0.4.patch
 * makes a failed commit throw, which `mobileCipher` already turns into a failed open (cipher.test.ts). The Kotlin can't run
 * here: this checks the installed module is the patched one.
 */
describe("expo-secure-store on Android", () => {
  it("throws when SharedPreferences doesn't write the value", () => {
    const dir = dirname(createRequire(import.meta.url).resolve("expo-secure-store/package.json"));
    const kotlin = readFileSync(join(dir, "android/src/main/java/expo/modules/securestore/SecureStoreModule.kt"), "utf8");
    const calls = kotlin.split("\n").filter((line) => /\bsaveEncryptedItem\(/.test(line) && !/private fun/.test(line));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/if \(!saveEncryptedItem\(/);
    expect(kotlin).toMatch(/throw WriteException\("Could not save the value/);
  });
});
