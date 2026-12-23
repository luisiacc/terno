import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** Plan 540 stage 3: what prebuild makes of the notification extension (`plugins/notice-extension.js`). */
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const plugin = createRequire(import.meta.url)("../plugins/notice-extension.js") as { infoPlist: (c: object) => Record<string, unknown>; SOURCES: string[] };
const app = "$(AppIdentifierPrefix)dev.terno.mobile";

describe("the notification extension in the generated project", () => {
  it("shares one Keychain group with the app, whose own group stays first so its secrets never go to the extension's", () => {
    const out = execFileSync(join(root, "node_modules/.bin/expo"), ["config", "--type", "introspect", "--json"], { cwd: root, env: { ...process.env, CI: "1" }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const { entitlements, infoPlist } = JSON.parse(out).ios;
    expect(entitlements["keychain-access-groups"]).toEqual([app, `${app}.notice`]);
    expect(entitlements["aps-environment"]).toBe("development");
    expect(infoPlist.TernoNoticeGroup).toBe(`${app}.notice`);
  }, 30_000);

  it("has the app's version, its own group's name, and the class iOS starts", () => {
    const plist = plugin.infoPlist({ name: "Terno", version: "1.2.3", ios: { bundleIdentifier: "dev.terno.mobile", buildNumber: "7" } });
    expect(plist).toMatchObject({ CFBundleShortVersionString: "1.2.3", CFBundleVersion: "7", TernoNoticeGroup: `${app}.notice`, NSExtension: { NSExtensionPointIdentifier: "com.apple.usernotifications.service", NSExtensionPrincipalClass: "$(PRODUCT_MODULE_NAME).NotificationService" } });
  });
});
