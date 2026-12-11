import { signaturePictureHash } from "@terno/client/signature-image";
import type { SignaturePicture } from "@terno/client/signature-choice";
import { describe, expect, it, vi } from "vitest";

vi.mock("expo-file-system", () => ({ File: class {}, Paths: { cache: { uri: "file:///cache/" } } }));
vi.mock("expo-image-manipulator", () => ({ ImageManipulator: {}, SaveFormat: { PNG: "png", JPEG: "jpeg" } }));
vi.mock("expo-image-picker", () => ({ launchImageLibraryAsync: vi.fn(), UIImagePickerPreferredAssetRepresentationMode: { Current: "current" } }));

import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
setLocale("en", en);
const { addSignaturePicture } = await import("./add-signature-picture");
const { EditedValue } = await import("./edited-value");

const png = (n: number) => Buffer.from([0x89, 0x50, 0x4e, 0x47, n]).toString("base64");
const ready = (n: number) => ({ base64: png(n), mime: "image/png", width: 400, height: 100 });
const hashOf = (n: number) => signaturePictureHash(new Uint8Array(Buffer.from(png(n), "base64")));
const tooMany = en["signatures.picture.tooMany"].replace("{max}", "6");

async function page(have: number) {
  const pictures: SignaturePicture[] = [];
  for (let n = 0; n < have; n++) pictures.push({ hash: await hashOf(n), width: null });
  const value = new EditedValue({ text: "Ana", pictures });
  const puts: string[] = [];
  const seeds: string[] = [];
  const add = (o: { pick?: number; put?: () => Promise<void> } = {}) =>
    addSignaturePicture({
      asked: value.later(),
      pictures: () => value.current.pictures,
      pick: async () => ready(o.pick ?? 9),
      put: async (b64) => {
        puts.push(b64);
        await o.put?.();
        return { hash: await signaturePictureHash(new Uint8Array(Buffer.from(b64, "base64"))), mime: "image/png" };
      },
      seed: (hash) => seeds.push(hash),
    });
  return { value, puts, seeds, add };
}

describe("Astra's code review of plan 385 §5: a picture added under a signature's text", () => {
  // 7: at six different pictures, one already in it couldn't be added again (its hash wasn't known yet)
  it("7: at six different pictures, one already in it goes in again; a seventh different one never goes up", async () => {
    const p = await page(6);
    expect(await p.add({ pick: 2 })).toBeNull();
    expect(p.value.current.pictures.map((x) => x.hash)).toHaveLength(7);
    expect(p.value.current.pictures[6]).toEqual({ hash: await hashOf(2), width: 240 });
    expect(await p.add({ pick: 9 })).toBe(tooMany);
    expect(p.puts).toEqual([png(2)]);
  });

  // 5: the upload ran, and its result or error showed, after the editing session ended
  it("5: nothing goes up, and nothing is added or said, once the editing session that asked has ended", async () => {
    const left = await page(1);
    const asking = left.add({ pick: 3 });
    left.value.end();
    expect(await asking).toBeNull();
    expect(left.puts).toEqual([]);

    const theirs = await page(1);
    const uploading = theirs.add({ pick: 3, put: async () => theirs.value.replace({ text: "Theirs", pictures: [] }) });
    expect(await uploading).toBeNull();
    expect(theirs.seeds).toEqual([]);
    expect(theirs.value.current).toEqual({ text: "Theirs", pictures: [] });

    const failed = await page(1);
    const failing = failed.add({
      put: async () => {
        failed.value.end();
        throw Object.assign(new Error("No room left for pictures."), { code: "BAD_REQUEST" });
      },
    });
    expect(await failing).toBeNull();
    // while it's still asked for, the backend's words are said as they are
    const live = await page(1);
    expect(await live.add({ put: async () => Promise.reject(Object.assign(new Error("No room left for pictures."), { code: "BAD_REQUEST" })) })).toBe("No room left for pictures.");
  });
});
