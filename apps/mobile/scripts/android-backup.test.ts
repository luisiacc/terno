import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const plugin = createRequire(import.meta.url)("../plugins/android-backup.js") as { extractionRulesXml: () => string; DOMAINS: string[] };

/** the manifest prebuild would write, every plugin of app.json applied (Expo's own introspection, nothing written) */
function introspectedApplication(): Record<string, string> {
  const out = execFileSync(join(root, "node_modules/.bin/expo"), ["config", "--type", "introspect", "--json"], {
    cwd: root,
    env: { ...process.env, CI: "1" },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  return JSON.parse(out)._internal.modResults.android.manifest.manifest.application[0].$;
}

describe("Astra's review of plan 384 (1): Android backs up nothing of Terno's", () => {
  it("turns backups off and names the extraction rules in the generated manifest", () => {
    const app = introspectedApplication();
    expect(app["android:allowBackup"]).toBe("false");
    expect(app["android:fullBackupContent"]).toBe("false");
    expect(app["android:dataExtractionRules"]).toBe("@xml/terno_data_extraction_rules");
  }, 30_000);

  it("excludes every domain, the mailbox's files and SecureStore's preferences among them, from cloud backup and device transfer", () => {
    const xml = plugin.extractionRulesXml();
    expect(xml).not.toContain("<include");
    for (const section of ["cloud-backup", "device-transfer"]) {
      const body = xml.match(new RegExp(`<${section}>([\\s\\S]*?)</${section}>`))![1]!;
      const excluded = [...body.matchAll(/<exclude domain="(\w+)" path="\."\/>/g)].map((m) => m[1]);
      expect(excluded).toEqual(plugin.DOMAINS);
      expect(excluded).toEqual(expect.arrayContaining(["file", "sharedpref", "database", "device_file"]));
    }
  });
});
