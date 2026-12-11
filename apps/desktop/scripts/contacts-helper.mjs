// Plan 328: the Mac's Contacts reader, Resources/bin/terno-contacts, is native/terno-contacts.swift: main runs it, so
// macOS credits Terno when it asks. macOS only, per Mac architecture (plan 359), at the app's minimum macOS. The packager compiles it beside the
// agents' bridge (electron-builder signs both with the app); a dev build compiles it into dist/native/ when swiftc
// exists (a cached copy per source, so a rebuild doesn't wait on swiftc), and otherwise has no Contacts source.
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { assertMacExecutable, MACOS_MIN } from "./mcp-bridge.mjs";
import { macArch } from "./release-assets.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const CONTACTS_SOURCE = join(root, "native/terno-contacts.swift");
/** the key macOS shows the prompt's reason from (and Spanish's es.lproj/InfoPlist.strings) */
export const USAGE_KEY = "NSContactsUsageDescription";
/** what `status` may print */
export const ACCESS = ["notDetermined", "denied", "restricted", "authorized"];

/** the Mac architecture this machine builds for by default (a dev build's reader runs here) */
const hostMacArch = () => (process.arch === "x64" ? "x64" : "arm64");

/** swiftc's arguments for the reader (`out`: the executable) for a Mac architecture (Node's name; the host's by default). */
export function contactsCompiler(out, arch = hostMacArch()) {
  return ["-O", "-target", `${macArch(arch).clang}-apple-macos${MACOS_MIN}`, "-o", out, CONTACTS_SOURCE];
}

/** Compiles the reader to `out` (stripped) for `arch`; returns `out`. */
export function buildContactsHelper(out, arch = hostMacArch()) {
  mkdirSync(dirname(out), { recursive: true });
  execFileSync("swiftc", contactsCompiler(out, arch), { stdio: "inherit" });
  execFileSync("strip", ["-x", out]);
  return out;
}

/**
 * A dev build's reader in `dist/native/terno-contacts`: compiled once per version of the source into node_modules'
 * cache and copied from there; null (no Contacts source in that run) off macOS or without swiftc.
 */
export function devContactsHelper(dist, { platform = process.platform } = {}) {
  if (platform !== "darwin") return null;
  if (spawnSync("swiftc", ["--version"], { stdio: "ignore" }).status !== 0) return null;
  const hash = createHash("sha256").update(readFileSync(CONTACTS_SOURCE)).update(MACOS_MIN).update(hostMacArch()).digest("hex").slice(0, 16);
  const cached = join(root, "node_modules/.cache/terno-native", `terno-contacts-${hash}`);
  if (!existsSync(cached)) buildContactsHelper(cached);
  const out = join(dist, "native/terno-contacts");
  mkdirSync(dirname(out), { recursive: true });
  copyFileSync(cached, out);
  return out;
}

/** Where an .app keeps the reader. */
export const macContactsPath = (app) => join(app, "Contents/Resources/bin/terno-contacts");

/** The prompt's reason in each language Terno ships, from the i18n catalog. */
export async function contactsUsage() {
  const repo = join(root, "../..");
  const en = (await import(join(repo, "packages/i18n/src/locales/en.ts"))).default;
  const es = (await import(join(repo, "packages/i18n/src/locales/es.ts"))).default;
  return { en: en["macos.contactsUsage"], es: es["macos.contactsUsage"] };
}

/** An InfoPlist.strings that translates the reason. */
export function infoPlistStrings(text) {
  return `"${USAGE_KEY}" = "${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}";\n`;
}

/**
 * The app's localizations: one `<lang>.lproj` per language Terno ships, English too. macOS picks an app's language from
 * the folders it has, in the order of the person's list, and Chromium (so the UI on "System") follows that choice: with
 * Spanish alone, an English-first Mac that also lists Spanish opened Terno in Spanish. Each folder holds the Contacts
 * prompt's reason in its language. Paths are relative to Contents/Resources.
 */
export function macLocalizations(usage) {
  return Object.entries(usage).map(([lang, text]) => ({ path: `${lang}.lproj/InfoPlist.strings`, strings: infoPlistStrings(text) }));
}

/** The usage reason an InfoPlist.strings file holds, as macOS reads it (unescaped; undefined when it has none). */
export function readUsage(file) {
  if (!existsSync(file)) return undefined;
  return JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", file], { encoding: "utf8" }))[USAGE_KEY];
}

/** Whether this Mac runs `arch`'s code: its own, or Intel's under Rosetta (plan 359) */
export function canRun(arch) {
  if (arch === hostMacArch()) return true;
  return arch === "x64" && spawnSync("arch", ["-x86_64", "/usr/bin/true"], { stdio: "ignore" }).status === 0;
}

/**
 * Throws unless the .app's reader is a thin `arch` executable signed like the bridge, runs (`status` prints a known
 * word, which never asks anything), and the app names why it asks in English and Spanish. On a Developer ID build
 * (`hardened`) the app's entitlements include the address book, which the hardened runtime needs for Contacts. An Intel
 * reader runs under Rosetta (a Mac without it throws rather than skip the run); an Intel Mac can't run an arm64 one.
 */
export function assertMacContacts(app, { signed, hardened, usage, arch }) {
  const reader = macContactsPath(app);
  assertMacExecutable(app, reader, { signed, hardened, arch });
  // an Intel Mac can never run Apple silicon code (releases build on Apple silicon, which runs both)
  let status = "not run on an Intel Mac";
  if (canRun(arch)) {
    status = execFileSync(reader, ["status"], { encoding: "utf8", timeout: 15_000 }).trim();
    if (!ACCESS.includes(status)) throw new Error(`${reader} status printed ${JSON.stringify(status)}`);
  } else if (arch === "x64") throw new Error(`this Mac can't run Intel code to check ${reader}: install Rosetta (softwareupdate --install-rosetta --agree-to-license)`);
  const info = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", join(app, "Contents/Info.plist")], { encoding: "utf8" }));
  if (info[USAGE_KEY] !== usage.en) throw new Error(`Info.plist's ${USAGE_KEY} isn't the catalog's: ${JSON.stringify(info[USAGE_KEY])}`);
  // every language's folder, English's included (without it macOS opens the app in the first other language listed)
  for (const [lang, text] of Object.entries(usage)) {
    const strings = join(app, `Contents/Resources/${lang}.lproj/InfoPlist.strings`);
    if (readUsage(strings) !== text) throw new Error(`${strings} doesn't hold ${USAGE_KEY} in ${lang}`);
  }
  if (hardened) {
    const entitlements = execFileSync("codesign", ["-d", "--entitlements", "-", "--xml", app], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    if (!entitlements.includes("com.apple.security.personal-information.addressbook")) throw new Error(`${app} lacks the address-book entitlement`);
  }
  console.log(`✓ ${reader}: runs (${status}), the reason in ${Object.keys(usage).join(", ")}${hardened ? ", the address-book entitlement" : ""}`);
}
