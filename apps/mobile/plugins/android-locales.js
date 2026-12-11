// Plan 383, Astra's review 10: Android (13 and later) lists a language for each app in its Settings only for an app that
// declares the ones it has (`android:localeConfig`, its res/xml/locales_config.xml): Terno's, as app.json gives them.
const { join } = require("node:path");
const { mkdirSync, writeFileSync } = require("node:fs");

/** the declaration's file: one `<locale>` per language Terno ships */
function localesXml(locales) {
  const lines = locales.map((l) => `  <locale android:name="${l}"/>`);
  return `<?xml version="1.0" encoding="utf-8"?>\n<locale-config xmlns:android="http://schemas.android.com/apk/res/android">\n${lines.join("\n")}\n</locale-config>\n`;
}

function withAndroidLocales(config, { locales }) {
  const { withAndroidManifest, withDangerousMod } = require("expo/config-plugins");
  const written = withDangerousMod(config, [
    "android",
    (c) => {
      const dir = join(c.modRequest.platformProjectRoot, "app/src/main/res/xml");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "locales_config.xml"), localesXml(locales));
      return c;
    },
  ]);
  return withAndroidManifest(written, (c) => {
    const app = c.modResults.manifest.application?.[0];
    if (app) app.$["android:localeConfig"] = "@xml/locales_config";
    return c;
  });
}

module.exports = withAndroidLocales;
module.exports.localesXml = localesXml;
