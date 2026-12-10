import { LOCALE_IDS } from "@terno/i18n";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const config = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../app.json"), "utf8"));

describe("app.json", () => {
  // without them iOS draws its own controls (the Search tab, Back, Cancel) in English beside translated labels
  it("declares every language Terno ships to iOS", () => {
    expect([...config.expo.ios.infoPlist.CFBundleLocalizations].sort()).toEqual([...LOCALE_IDS].sort());
  });
});
