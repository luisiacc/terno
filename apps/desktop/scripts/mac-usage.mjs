// Why Terno asks macOS for something (Contacts, plan 328; the microphone, plan 587): the prompts' reasons in each
// language, from the i18n catalog, into Info.plist and each language's InfoPlist.strings, and the entitlements the
// hardened runtime needs before macOS asks at all.
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "../../..");

/** Info.plist's key, the catalog's string and the entitlement, one per thing asked for */
export const MAC_ASKS = [
  { key: "NSContactsUsageDescription", string: "macos.contactsUsage", entitlement: "com.apple.security.personal-information.addressbook" },
  { key: "NSMicrophoneUsageDescription", string: "macos.microphoneUsage", entitlement: "com.apple.security.device.audio-input" },
];

/** The reasons in each language Terno ships: { en: { NSContacts…: "…" }, es: … }. */
export async function macUsage() {
  const reasons = async (lang) => {
    const strings = (await import(join(repo, `packages/i18n/src/locales/${lang}.ts`))).default;
    return Object.fromEntries(MAC_ASKS.map(({ key, string }) => [key, strings[string]]));
  };
  return { en: await reasons("en"), es: await reasons("es") };
}

/** An InfoPlist.strings that translates the reasons. */
export function infoPlistStrings(reasons) {
  return Object.entries(reasons)
    .map(([key, text]) => `"${key}" = "${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}";\n`)
    .join("");
}

/**
 * The app's localizations: one `<lang>.lproj` per language Terno ships, English too. macOS picks an app's language from
 * the folders it has, in the order of the person's list, and Chromium (so the UI on "System") follows that choice: with
 * Spanish alone, an English-first Mac that also lists Spanish opened Terno in Spanish. Each folder holds the prompts'
 * reasons in its language. Paths are relative to Contents/Resources.
 */
export function macLocalizations(usage) {
  return Object.entries(usage).map(([lang, reasons]) => ({ path: `${lang}.lproj/InfoPlist.strings`, strings: infoPlistStrings(reasons) }));
}

const plist = (file) => JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", file], { encoding: "utf8" }));

/** The reason an InfoPlist.strings file holds for `key`, as macOS reads it (unescaped; undefined when it has none). */
export function readUsage(file, key) {
  return existsSync(file) ? plist(file)[key] : undefined;
}

/**
 * Throws unless the app names why it asks for each thing, in Info.plist and in every language's folder, English's
 * included (without it macOS opens the app in the first other language listed), and a Developer ID build (`hardened`)
 * has their entitlements.
 */
export function assertMacUsage(app, { hardened, usage }) {
  const info = plist(join(app, "Contents/Info.plist"));
  const entitlements = hardened ? execFileSync("codesign", ["-d", "--entitlements", "-", "--xml", app], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) : null;
  for (const { key, entitlement } of MAC_ASKS) {
    if (info[key] !== usage.en[key]) throw new Error(`Info.plist's ${key} isn't the catalog's: ${JSON.stringify(info[key])}`);
    for (const [lang, reasons] of Object.entries(usage)) {
      const strings = join(app, `Contents/Resources/${lang}.lproj/InfoPlist.strings`);
      if (readUsage(strings, key) !== reasons[key]) throw new Error(`${strings} doesn't hold ${key} in ${lang}`);
    }
    if (entitlements !== null && !entitlements.includes(entitlement)) throw new Error(`${app} lacks ${entitlement}`);
  }
  console.log(`✓ ${app}: why it asks for Contacts and the microphone, in ${Object.keys(usage).join(", ")}${hardened ? ", and the entitlements" : ""}`);
}
