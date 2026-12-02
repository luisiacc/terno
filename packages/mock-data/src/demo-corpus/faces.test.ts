/** Plan 328 §4: the written demo mailbox's faces, one small JPEG per person in world.json and nothing else. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEMO_CORPUS_DIR, readCorpusSources } from "./node";

const FACES = join(DEMO_CORPUS_DIR, "faces");
const { people } = readCorpusSources(DEMO_CORPUS_DIR).sources.world;
const files = readdirSync(FACES).filter((f) => !f.startsWith("."));

/** The frame's size and the markers before it, read from a baseline or progressive JPEG's segments. */
function jpegInfo(bytes: Buffer): { width: number; height: number; markers: number[] } | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const markers: number[] = [];
  for (let i = 2; i + 4 <= bytes.length; ) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1]!;
    markers.push(marker);
    const length = bytes.readUInt16BE(i + 2);
    // SOF0–SOF15, except DHT (C4), JPG (C8) and DAC (CC)
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: bytes.readUInt16BE(i + 5), width: bytes.readUInt16BE(i + 7), markers };
    i += 2 + length;
  }
  return null;
}

describe("the demo's faces (plan 328)", () => {
  it("has a face for every person, and none for an address that isn't one", () => {
    const expected = people.map((p) => `${p.email.toLowerCase()}.jpg`).sort();
    expect([...files].sort()).toEqual(expected);
  });

  it("keeps each a 256 px JPEG under 40 KB with no metadata", () => {
    for (const f of files) {
      const bytes = readFileSync(join(FACES, f));
      expect(bytes.length, f).toBeLessThan(40 * 1024);
      const info = jpegInfo(bytes);
      expect(info, f).toMatchObject({ width: 256, height: 256 });
      // no EXIF/XMP (APP1), ICC (APP2), Photoshop (APP13) or comment segments: only JFIF's APP0
      expect(info!.markers.filter((m) => (m >= 0xe1 && m <= 0xef) || m === 0xfe), f).toEqual([]);
    }
  });
});
