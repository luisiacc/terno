import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * terno-text's iOS side (modules/terno-text/cpp/TextApple.cpp) is plain C++ over CoreFoundation, which macOS has too: this
 * builds it with a small driver and holds its ISO-2022-JP to the desktop's decoder (Node's ICU), byte for byte, in both
 * modes (Astra's review of plan 384, 5). Macs only, where the app is built.
 */
const cpp = join(dirname(fileURLToPath(import.meta.url)), "../../modules/terno-text/cpp");
const DRIVER = String.raw`#include "TextPlatform.h"
#include <cstdio>
#include <iostream>
#include <string>
int main() {
  std::string line;
  while (std::getline(std::cin, line)) {
    std::string bytes;
    for (size_t i = 0; i + 1 < line.size(); i += 2) bytes += static_cast<char>(std::stoi(line.substr(i, 2), nullptr, 16));
    for (int fatal = 0; fatal < 2; fatal++) {
      std::u16string out;
      if (!terno::text::decode(reinterpret_cast<const uint8_t*>(bytes.data()), bytes.size(), "iso-2022-jp", fatal, out)) std::printf("null");
      else for (char16_t c : out) std::printf("%04x", static_cast<unsigned>(c));
      std::printf(fatal ? "\n" : " ");
    }
  }
}
`;

const hex = (bytes: readonly number[]) => bytes.map((x) => x.toString(16).padStart(2, "0")).join("");
const units = (s: string) => Array.from({ length: s.length }, (_, i) => s.charCodeAt(i).toString(16).padStart(4, "0")).join("");
function desktop(bytes: readonly number[]): string {
  const u = Uint8Array.from(bytes);
  let strict = "null";
  try {
    strict = units(new TextDecoder("iso-2022-jp", { fatal: true }).decode(u));
  } catch {}
  return `${units(new TextDecoder("iso-2022-jp").decode(u))} ${strict}`;
}

describe.runIf(process.platform === "darwin")("terno-text on iOS: ISO-2022-JP", () => {
  let dir = "";
  let driver = "";
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "terno-text-"));
    writeFileSync(join(dir, "driver.cpp"), DRIVER);
    driver = join(dir, "driver");
    execFileSync("clang++", ["-std=c++20", "-O1", `-I${cpp}`, join(dir, "driver.cpp"), join(cpp, "TextApple.cpp"), "-framework", "CoreFoundation", "-o", driver]);
  }, 60_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const run = (inputs: readonly (readonly number[])[]) => execFileSync(driver, { input: `${inputs.map(hex).join("\n")}\n`, maxBuffer: 1 << 26 }).toString().trimEnd().split("\n");

  const ESC_JIS = [0x1b, 0x24, 0x42];
  const NIHON = [...ESC_JIS, 0x46, 0x7c, 0x4b, 0x5c];

  it("a byte no state allows is an error: 日本 then 0xFF is 日本� and fails when fatal, as on the desktop", () => {
    expect(run([[...NIHON, 0xff]])).toEqual([`65e5672cfffd null`]);
    expect(run([[...NIHON, 0x1b, 0x28, 0x42]])).toEqual([`65e5672c 65e5672c`]);
  });

  it("keeps its shift past an error, and decodes escapes, Roman and katakana as the desktop does", () => {
    const cases = [
      [...NIHON, 0xff, 0x46, 0x7c, 0x1b, 0x28, 0x42, 0x41],
      [0x1b, 0x28, 0x4a, 0x5c, 0x7e],
      [0x1b, 0x28, 0x49, 0x31, 0x60],
      [0x1b, 0x28, 0x5a, 0x41],
      [0x1b, 0x28, 0x42, 0x1b, 0x28, 0x4a, 0x41],
      [...ESC_JIS, 0x46],
      [0x1b],
      [0x41, 0x0e, 0x42],
    ];
    expect(run(cases)).toEqual(cases.map(desktop));
  });

  it("looks up every JIS X 0208 pair as the desktop does, the rows the standard leaves empty included", () => {
    const cases: number[][] = [];
    for (let a = 0x21; a <= 0x7e; a++) {
      const row = [...ESC_JIS];
      for (let b = 0x21; b <= 0x7e; b++) row.push(a, b);
      cases.push(row);
    }
    const got = run(cases);
    cases.forEach((c, i) => expect(got[i], `row ${hex([c[3]!])}`).toBe(desktop(c)));
  });

  it("agrees with the desktop on any bytes", () => {
    let seed = 7;
    const rand = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    const alphabet = [...Array(256).keys(), 0x1b, 0x1b, 0x1b, 0x24, 0x28, 0x42, 0x4a, 0x49, 0x40];
    const cases = Array.from({ length: 5000 }, () => [...(rand(2) ? ESC_JIS : []), ...Array.from({ length: 1 + rand(16) }, () => alphabet[rand(alphabet.length)]!)]);
    const got = run(cases);
    const differ = cases.filter((c, i) => got[i] !== desktop(c)).map(hex);
    expect(differ).toEqual([]);
  });
});
