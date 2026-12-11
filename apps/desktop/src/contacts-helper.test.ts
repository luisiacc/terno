/**
 * Plan 328: the Contacts reader builds with swiftc and runs, reads only addresses and thumbnails, makes no network
 * request, and the app carries what macOS needs to ask. Only `status` is run: it never asks anything, and nothing here
 * reads anyone's Contacts.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ACCESS as MAIN_ACCESS } from "./contacts";
import { CONTACTS_SETTINGS_URL } from "./contacts-settings";
// @ts-expect-error a build script (plain JS)
import { ACCESS, buildContactsHelper, canRun, CONTACTS_SOURCE, contactsCompiler, contactsUsage, infoPlistStrings, macLocalizations, readUsage } from "../scripts/contacts-helper.mjs";
// @ts-expect-error a build script (plain JS)
import { MACOS_MIN, machoKind } from "../scripts/mcp-bridge.mjs";

const swift = process.platform === "darwin" && spawnSync("swiftc", ["--version"], { stdio: "ignore" }).status === 0;
const dir = mkdtempSync(join(tmpdir(), "terno-contacts-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("the Contacts reader (plan 328)", () => {
  it.skipIf(!swift)("builds for this Mac at the app's minimum macOS and answers status with a known word", { timeout: 180_000 }, () => {
    const out = buildContactsHelper(join(dir, "terno-contacts"));
    expect(spawnSync("file", ["-b", out], { encoding: "utf8" }).stdout.trim()).toBe(machoKind(process.arch));
    const status = spawnSync(out, ["status"], { encoding: "utf8", timeout: 15_000 });
    expect(status.status).toBe(0);
    expect(ACCESS).toContain(status.stdout.trim());
    const usage = spawnSync(out, [], { encoding: "utf8" });
    expect(usage.status).toBe(64);
  });

  // plan 359: the Intel app's reader, cross-compiled here; it runs under Rosetta where the Mac has it
  it.skipIf(!swift)("builds for both Mac architectures; the Intel one runs where this Mac can run Intel code", { timeout: 180_000 }, () => {
    for (const arch of ["arm64", "x64"]) {
      const out = buildContactsHelper(join(dir, `terno-contacts-${arch}`), arch);
      expect(spawnSync("file", ["-b", out], { encoding: "utf8" }).stdout.trim()).toBe(machoKind(arch));
      if (canRun(arch)) expect(ACCESS).toContain(spawnSync(out, ["status"], { encoding: "utf8", timeout: 15_000 }).stdout.trim());
    }
    expect(contactsCompiler("/x", "x64")).toContain(`x86_64-apple-macos${MACOS_MIN}`);
  });

  it("reads only each contact's addresses and thumbnail, and nothing goes to the network", () => {
    const source = readFileSync(CONTACTS_SOURCE, "utf8");
    expect(new Set(source.match(/CNContact\w+Key/g))).toEqual(new Set(["CNContactEmailAddressesKey", "CNContactImageDataAvailableKey", "CNContactThumbnailImageDataKey"]));
    for (const banned of ["URLSession", "URLRequest", "NSURLConnection", "Network", "CFSocket", "socket(", "CNContactGivenNameKey", "CNContactPhoneNumbersKey", "CNContactNoteKey", "CNContactImageDataKey"]) expect(source, banned).not.toContain(banned);
    expect(source).not.toMatch(/import\s+(?!Contacts|Foundation)\w+/);
  });

  it("main and the reader agree on the access words", () => {
    expect([...MAIN_ACCESS]).toEqual(ACCESS);
  });

  it("the app may ask: the address-book entitlement and the reason in English and Spanish, from the catalog", async () => {
    const plist = readFileSync(join(__dirname, "../resources/entitlements.mac.plist"), "utf8");
    expect(plist).toMatch(/<key>com\.apple\.security\.personal-information\.addressbook<\/key>\s*<true\/>/);
    const usage = await contactsUsage();
    expect(usage.en).toMatch(/Terno.*photos.*Mac/);
    expect(usage.es).toMatch(/Terno.*fotos.*Mac/);
    expect(infoPlistStrings('say "hi" \\ there')).toBe('"NSContactsUsageDescription" = "say \\"hi\\" \\\\ there";\n');
  });

  it("the app has a folder for every language it ships, English's too, so macOS opens it in the person's first (an English-first Mac listing Spanish opened it in Spanish)", async () => {
    const usage = await contactsUsage();
    const folders = macLocalizations(usage);
    expect(folders.map((f: { path: string }) => f.path)).toEqual(["en.lproj/InfoPlist.strings", "es.lproj/InfoPlist.strings"]);
    expect(folders[0]!.strings).toBe(infoPlistStrings(usage.en));
    expect(folders[1]!.strings).toBe(infoPlistStrings(usage.es));
  });

  it("the package check reads the reason as macOS does: quotes and backslashes round-trip, another key doesn't count (Codex review)", () => {
    const dir = mkdtempSync(join(tmpdir(), "terno-strings-"));
    try {
      const text = 'Terno shows "photos" \\ from Contacts';
      const file = join(dir, "InfoPlist.strings");
      writeFileSync(file, infoPlistStrings(text));
      expect(readUsage(file)).toBe(text);
      writeFileSync(file, `"CFBundleName" = "${text.replace(/["\\]/g, "\\$&")}";\n`);
      expect(readUsage(file)).toBeUndefined();
      expect(readUsage(join(dir, "missing.strings"))).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("Open Contacts settings opens Privacy & Security → Contacts", () => {
    expect(CONTACTS_SETTINGS_URL).toBe("x-apple.systempreferences:com.apple.preference.security?Privacy_Contacts");
  });
});
