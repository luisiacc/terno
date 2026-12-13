import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

/**
 * Plan 441: a newsletter's title in the bundled Newsreader, unless its subject has a letter or mark the font doesn't draw
 * (the system serif then); and the file the build embeds is the face the style names: a wrong name shows the system font
 * with no error, so its names, weight, coverage and licence are read from the file itself.
 */
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
const { LETTERS, TITLE_FAMILY, titleFont } = await import("./title-font");
const { FONT_NOTICES, noticeBlocks } = await import("./font-notices");

const APP = join(import.meta.dirname, "../..");

describe("titleFont", () => {
  it.each([
    ["English", "Compile Weekly: Tallow 4 drops its config file"],
    ["Spanish", "¿Un mapa que sí cabe en el «mostrador»? Año nuevo, ñandú"],
    ["Vietnamese, precomposed", "Bản tin tuần: Hà Nội"],
    ["Vietnamese, with combining marks", "Bản tin tuần: Hà Nội".normalize("NFD")],
    ["digits, currency and dashes", "Issue #212 — €40 off, 3–5 days"],
    ["digits of another script", "Newsletter ١٢"],
    ["emoji", "Weekend reads 📚✨"],
    ["emoji with variation selectors and a keycap", "Weekend reads ❤️ · Travel ✈️ · 1️⃣ picks"],
    ["an empty subject", ""],
  ])("sets %s in Newsreader, its weight in the file", (_, subject) => {
    const { style, bundled } = titleFont(subject);
    expect(bundled).toBe(true);
    expect(style).toEqual({ fontFamily: TITLE_FAMILY, fontSize: 25, lineHeight: 31, letterSpacing: -0.25 });
  });

  it.each([
    ["Greek", "Εβδομαδιαίο δελτίο"],
    ["Cyrillic", "Еженедельный обзор"],
    ["Chinese", "本周简报"],
    ["Arabic", "النشرة الأسبوعية"],
    ["English with one Cyrillic word", "This week in Москва"],
    ["a Latin letter Newsreader lacks", "De ĳsbaan"],
    ["a letter of no one script", "Issue ー"],
    ["marks composing to a letter Newsreader lacks", "Pare\u0304\u0300"],
    ["a mark Newsreader lacks, on a letter it draws", "x\u0305 marks"],
  ])("keeps %s in the system serif", (_, subject) => {
    const { style, bundled } = titleFont(subject);
    expect(bundled).toBe(false);
    expect(style).toMatchObject({ fontFamily: "ui-serif", fontSize: 24, fontWeight: "500" });
  });
});

/** the tables of a TrueType file: tag → [offset, length] */
function tables(b: Buffer) {
  const out = new Map<string, [number, number]>();
  for (let i = 0, n = b.readUInt16BE(4); i < n; i++) {
    const r = 12 + i * 16;
    out.set(b.toString("latin1", r, r + 4), [b.readUInt32BE(r + 8), b.readUInt32BE(r + 12)]);
  }
  return out;
}

/** a name record, Windows Unicode English */
function nameOf(b: Buffer, at: number, id: number) {
  const count = b.readUInt16BE(at + 2);
  const strings = at + b.readUInt16BE(at + 4);
  for (let i = 0; i < count; i++) {
    const r = at + 6 + i * 12;
    if (b.readUInt16BE(r) === 3 && b.readUInt16BE(r + 2) === 1 && b.readUInt16BE(r + 4) === 0x409 && b.readUInt16BE(r + 6) === id) {
      const s = b.subarray(strings + b.readUInt16BE(r + 10), strings + b.readUInt16BE(r + 10) + b.readUInt16BE(r + 8));
      return Buffer.from(s).swap16().toString("utf16le");
    }
  }
  return null;
}

/** the code points the Windows Unicode cmap subtables map to a glyph (formats 4 and 12; glyph 0 is .notdef, not one) */
function covered(b: Buffer, at: number) {
  const cps = new Set<number>();
  for (let i = 0, n = b.readUInt16BE(at + 2); i < n; i++) {
    const r = at + 4 + i * 8;
    const [platform, encoding] = [b.readUInt16BE(r), b.readUInt16BE(r + 2)];
    if (platform !== 3 || (encoding !== 1 && encoding !== 10)) continue;
    const sub = at + b.readUInt32BE(r + 4);
    const format = b.readUInt16BE(sub);
    if (format === 12) {
      for (let g = 0, groups = b.readUInt32BE(sub + 12); g < groups; g++) {
        const gr = sub + 16 + g * 12;
        const [start, end, glyph] = [b.readUInt32BE(gr), b.readUInt32BE(gr + 4), b.readUInt32BE(gr + 8)];
        for (let c = start; c <= end; c++) if (glyph + (c - start) !== 0) cps.add(c);
      }
    } else if (format === 4) {
      const segs = b.readUInt16BE(sub + 6) / 2;
      const ends = sub + 14;
      const starts = ends + segs * 2 + 2;
      const deltas = starts + segs * 2;
      const offsets = deltas + segs * 2;
      for (let s = 0; s < segs; s++) {
        const [start, end] = [b.readUInt16BE(starts + s * 2), b.readUInt16BE(ends + s * 2)];
        const delta = b.readUInt16BE(deltas + s * 2);
        const offset = b.readUInt16BE(offsets + s * 2);
        for (let c = start; c <= end && c !== 0xffff; c++) {
          let glyph: number;
          if (offset === 0) glyph = (c + delta) & 0xffff;
          else {
            const g = b.readUInt16BE(offsets + s * 2 + offset + (c - start) * 2);
            glyph = g === 0 ? 0 : (g + delta) & 0xffff;
          }
          if (glyph !== 0) cps.add(c);
        }
      }
    }
  }
  return cps;
}

describe("the bundled face", () => {
  const plugin = createRequire(import.meta.url)(join(APP, "plugins/fonts.js")) as ((c: object) => unknown) & { FONTS: string[] };
  const app = JSON.parse(readFileSync(join(APP, "app.json"), "utf8")) as { expo: { plugins: unknown[] } };
  const file = plugin.FONTS.find((f) => f.endsWith(`/${TITLE_FAMILY}.ttf`));
  const font = readFileSync(join(APP, file ?? "missing"));
  const t = tables(font);

  it("is built in by app.json's fonts plugin, its file named for the family (Android's lookup)", () => {
    expect(app.expo.plugins).toContain("./plugins/fonts");
    expect(file).toBe(`./assets/fonts/${TITLE_FAMILY}.ttf`);
  });

  it("goes, through expo-font's plugin found in expo's install, into UIAppFonts and Android's assets/fonts (Astra's code review, 3)", async () => {
    type Mod = (c: object) => Promise<{ modResults: { UIAppFonts?: string[] } }>;
    const config = plugin({ name: "Terno", slug: "terno" }) as { mods: { ios: { infoPlist: Mod }; android: { dangerous: Mod } } };
    const request = (platform: string, modName: string, root: string) => ({ projectRoot: APP, platformProjectRoot: root, platform, modName, introspect: false });
    const plist = await config.mods.ios.infoPlist({ ...config, modResults: {}, modRequest: request("ios", "infoPlist", join(APP, "ios")) });
    expect(plist.modResults.UIAppFonts).toEqual([`${TITLE_FAMILY}.ttf`]);
    const android = mkdtempSync(join(tmpdir(), "terno-fonts-"));
    try {
      await config.mods.android.dangerous({ ...config, modResults: {}, modRequest: request("android", "dangerous", android) });
      expect(readdirSync(join(android, "app/src/main/assets/fonts"))).toEqual([`${TITLE_FAMILY}.ttf`]);
    } finally {
      rmSync(android, { recursive: true, force: true });
    }
  });

  it("is one static TrueType face whose PostScript name is the family (iOS's lookup), at Medium", () => {
    expect(font.readUInt32BE(0)).toBe(0x00010000);
    expect(t.has("fvar")).toBe(false);
    const name = t.get("name")![0];
    expect(nameOf(font, name, 6)).toBe(TITLE_FAMILY);
    expect(nameOf(font, name, 1)).toBe("Newsreader Title");
    expect(nameOf(font, name, 0)).toMatch(/^Copyright 2020 The Newsreader Project Authors/);
    expect(nameOf(font, name, 13)).toMatch(/SIL Open Font License, Version 1\.1/);
    expect(font.readUInt16BE(t.get("OS/2")![0] + 4)).toBe(500);
  });

  it("has every letter the Latin test promises: printable ASCII, Latin-1 and Latin Extended-A", () => {
    const cps = covered(font, t.get("cmap")![0]);
    const missing: string[] = [];
    const want = (from: number, to: number, skip: number[] = []) => {
      for (let c = from; c <= to; c++) if (!skip.includes(c) && !cps.has(c)) missing.push(c.toString(16));
    };
    want(0x20, 0x7e);
    want(0xa0, 0xff);
    // all of Extended-A but Ĳ ĳ and ŉ (deprecated), which Newsreader doesn't draw; iOS and Android find them elsewhere
    want(0x100, 0x17e, [0x132, 0x133, 0x149]);
    want(0x20ac, 0x20ac);
    expect(missing).toEqual([]);
  });

  it("draws exactly the letters and marks titleFont trusts it with (LETTERS)", () => {
    const drawn = [...covered(font, t.get("cmap")![0])].filter((c) => /[\p{L}\p{M}]/u.test(String.fromCodePoint(c))).sort((a, b) => a - b);
    const trusted = LETTERS.split(" ").flatMap((r) => {
      const [from, to = from] = r.split("-").map((x) => parseInt(x, 16));
      return Array.from({ length: to! - from! + 1 }, (_, i) => from! + i);
    });
    expect(trusted).toEqual(drawn);
  });

  it("ships its licence in full, word for word, for Settings → About → Fonts", () => {
    expect(FONT_NOTICES.map((f) => f.name)).toEqual(["Newsreader"]);
    expect(FONT_NOTICES[0]!.license).toBe(readFileSync(join(APP, "assets/fonts/OFL.txt"), "utf8").trimEnd());
  });

  it("reflows it for the page into paragraphs under their headings, every word kept, only the rules of dashes gone", () => {
    const license = FONT_NOTICES[0]!.license;
    const blocks = noticeBlocks(license);
    const words = (s: string) => s.split(/\s+/).filter((w) => w !== "" && !/^-{3,}$/.test(w));
    expect(words(blocks.map((b) => `${b.heading ?? ""} ${b.text}`).join(" "))).toEqual(words(license));
    expect(blocks.map((b) => b.heading).filter(Boolean)).toEqual(["PREAMBLE", "DEFINITIONS", "PERMISSION & CONDITIONS", "TERMINATION", "DISCLAIMER"]);
    expect(blocks.find((b) => b.heading === "PREAMBLE")!.text).toMatch(/^The goals of the Open Font License \(OFL\) are to stimulate worldwide development of/);
    expect(blocks.some((b) => b.text.includes("\n"))).toBe(false);
  });
});
