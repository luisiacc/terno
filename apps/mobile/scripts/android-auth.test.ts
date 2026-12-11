import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const plugin = createRequire(import.meta.url)("../plugins/android-auth.js") as ((config: object) => object) & { addAuthFilter: (manifest: object, pkg: string, hash: string) => Manifest };
type Manifest = { manifest: { application: { activity: { $: Record<string, string>; "intent-filter"?: { data?: { $: Record<string, string> }[] }[] }[] }[] } };
const manifest = (): Manifest => ({ manifest: { application: [{ activity: [{ $: { "android:name": ".MainActivity" }, "intent-filter": [] }] }] } });

describe("plan 384 §5: Outlook's redirect on Android", () => {
  it("adds msauth://<package>/<hash> to the main activity once", () => {
    const m = plugin.addAuthFilter(plugin.addAuthFilter(manifest(), "dev.terno.mobile", "ab+c/d1E="), "dev.terno.mobile", "ab+c/d1E=");
    const filters = m.manifest.application[0]!.activity[0]!["intent-filter"]!;
    expect(filters).toHaveLength(1);
    expect(filters[0]!.data![0]!.$).toEqual({ "android:scheme": "msauth", "android:host": "dev.terno.mobile", "android:path": "/ab+c/d1E=" });
  });

  it("changes nothing until the owner's hash is set", () => {
    const config = { android: { package: "dev.terno.mobile" }, extra: { oauth: { androidSignatureHash: null } } };
    expect(plugin(config)).toBe(config);
  });
});
