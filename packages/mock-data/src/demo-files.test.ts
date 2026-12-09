/** plan 366: the demo's files are valid of their kind, so the OS's own app opens each. */
import { crc32, inflateSync } from "node:zlib";
import { opensInPlace } from "@terno/core";
import { describe, expect, it } from "vitest";
import { demoFiles, demoPdf, demoPng } from "./demo-files";

const text = (b: Uint8Array) => new TextDecoder().decode(b);

describe("the demo's files", () => {
  it("a PNG whose chunks check out and whose pixels inflate to its size", async () => {
    const png = await demoPng(5, 3, (x, y) => [x * 50, y * 80, 7]);
    const view = new DataView(png.buffer, png.byteOffset);
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const chunks: { type: string; data: Uint8Array }[] = [];
    for (let at = 8; at < png.length; ) {
      const length = view.getUint32(at);
      const type = text(png.subarray(at + 4, at + 8));
      const data = png.subarray(at + 8, at + 8 + length);
      // node's own CRC, not the encoder's (Codex review: it would agree with itself)
      expect(view.getUint32(at + 8 + length)).toBe(crc32(png.subarray(at + 4, at + 8 + length)));
      chunks.push({ type, data });
      at += 12 + length;
    }
    expect(chunks.map((c) => c.type)).toEqual(["IHDR", "IDAT", "IEND"]);
    const raw = inflateSync(chunks[1]!.data);
    expect(raw.length).toBe(3 * (1 + 5 * 3));
    // row 2, pixel 4: filter byte, then RGB
    expect([...raw.subarray(2 * 16 + 1 + 4 * 3, 2 * 16 + 1 + 5 * 3)]).toEqual([200, 160, 7]);
  });

  it("a big picture spans several stored blocks and still inflates whole, made between turns", async () => {
    let turns = 0;
    const png = await demoPng(480, 320, () => [1, 2, 3], async () => void turns++);
    // a turn every 16 rows and one after (Codex review: the whole photo at once held the backend ~38 ms)
    expect(turns).toBe(320 / 16);
    const view = new DataView(png.buffer, png.byteOffset);
    const idat = 8 + 25;
    expect(inflateSync(png.subarray(idat + 8, idat + 8 + view.getUint32(idat))).length).toBe(320 * (1 + 480 * 3));
  });

  it("a PDF whose cross-reference table points at each object", () => {
    const pdf = text(demoPdf(["Hello (world)", "Back\\slash"]));
    expect(pdf.startsWith("%PDF-1.4\n")).toBe(true);
    const xref = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(xref, xref + 4)).toBe("xref");
    const offsets = [...pdf.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    expect(offsets).toHaveLength(5);
    offsets.forEach((o, i) => expect(pdf.slice(o).startsWith(`${i + 1} 0 obj`)).toBe(true));
    expect(pdf).toContain("(Hello \\(world\\)) Tj");
  });

  it("opens all but the JSON in the OS's apps (that one is saved), and includes the names Windows can't hold as they are", async () => {
    const files = await demoFiles();
    expect(files.filter((f) => !opensInPlace(f.filename)).map((f) => f.filename)).toEqual(["Trip notes.json"]);
    expect(files.map((f) => f.filename)).toEqual(expect.arrayContaining(["CON.txt", "Quarterly report: Q3.pdf"]));
  });
});
