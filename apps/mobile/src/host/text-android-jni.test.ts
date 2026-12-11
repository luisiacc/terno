import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * terno-text's Android side (modules/terno-text/cpp/TextAndroid.cpp) can't run here. JNI allows nothing but a few calls
 * while an exception is pending, and a failed allocation (NewByteArray, NewString, NewStringUTF) returns null with
 * OutOfMemoryError pending: so every call that can throw is followed by `threw(env)`, before its result goes anywhere
 * (Astra's review of plan 384, 6). This reads the calls in order, in the module's own functions.
 */
const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../modules/terno-text/cpp/TextAndroid.cpp"), "utf8");
const calls = source.slice(source.indexOf("bool supports("));

describe("terno-text on Android: JNI exceptions", () => {
  it("checks for an exception after every call that can throw, before any other call", () => {
    const tokens = [...calls.matchAll(/env->(\w+)\(|\bthrew\(env\)|\bstring\(env,|\bchars\(env,/g)].map((m) => m[1] ?? m[0]);
    const throwing = /^(Call\w+|New\w+|SetByteArrayRegion)$/;
    const unchecked = tokens.flatMap((t, i) => (throwing.test(t) && tokens[i + 1] !== "threw(env)" ? [`${t} then ${tokens[i + 1]}`] : []));
    expect(unchecked).toEqual([]);
  });

  it("clears the exception before testing an allocation's null (|| would skip it)", () => {
    expect(calls).not.toMatch(/if \(!\w+ \|\| threw\(env\)\)/);
    expect(source).toMatch(/jstring made = env->NewStringUTF\(s\);\s*return threw\(env\) \? nullptr : made;/);
  });
});
