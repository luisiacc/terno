// Astra's review of plan 384, 1: nothing of Terno's leaves the phone in Android's backups. The mailbox (mail/terno.db in
// the files directory) holds mail and local-only data, and SecureStore's preferences hold the key the secrets are sealed
// under: neither goes to Google Drive or to a new phone. `allowBackup` false stops cloud and adb backups; Android 12 and
// later still copy an app's data in a device-to-device transfer unless its extraction rules exclude it, so every domain
// is excluded there too. A new phone signs in again (expo.ts, secureKeyStore).
const { join } = require("node:path");
const { mkdirSync, writeFileSync } = require("node:fs");

const RULES = "@xml/terno_data_extraction_rules";
/** every place an app keeps data, in credential- and device-protected storage */
const DOMAINS = ["root", "file", "database", "sharedpref", "external", "device_root", "device_file", "device_database", "device_sharedpref"];

/** the rules' file: each domain excluded from cloud backup and from device transfer */
function extractionRulesXml() {
  const excluded = DOMAINS.map((d) => `    <exclude domain="${d}" path="."/>`).join("\n");
  return `<?xml version="1.0" encoding="utf-8"?>\n<data-extraction-rules>\n  <cloud-backup>\n${excluded}\n  </cloud-backup>\n  <device-transfer>\n${excluded}\n  </device-transfer>\n</data-extraction-rules>\n`;
}

/** the application element with backups off and the rules named, replacing any other library's */
function withoutBackup(manifest) {
  const app = manifest.manifest.application?.[0];
  if (!app) throw new Error("android-backup: no application in the manifest");
  app.$["android:allowBackup"] = "false";
  app.$["android:fullBackupContent"] = "false";
  app.$["android:dataExtractionRules"] = RULES;
  return manifest;
}

function withAndroidBackup(config) {
  const { withAndroidManifest, withDangerousMod } = require("expo/config-plugins");
  const written = withDangerousMod({ ...config, android: { ...config.android, allowBackup: false } }, [
    "android",
    (c) => {
      const dir = join(c.modRequest.platformProjectRoot, "app/src/main/res/xml");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "terno_data_extraction_rules.xml"), extractionRulesXml());
      return c;
    },
  ]);
  return withAndroidManifest(written, (c) => {
    c.modResults = withoutBackup(c.modResults);
    return c;
  });
}

module.exports = withAndroidBackup;
module.exports.extractionRulesXml = extractionRulesXml;
module.exports.DOMAINS = DOMAINS;
