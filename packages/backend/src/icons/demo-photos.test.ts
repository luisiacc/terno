/** Plan 328 §4: the written demo's faces go through the same lines, checks and store as a real Mac's Contacts. */
import { describe, expect, it } from "vitest";
import { FACE_JPEG } from "../test/contacts-fixtures";
import { ContactPhotos } from "./contact-photos";
import { DemoContactPhotos, type FaceFiles } from "./demo-photos";

const face = Buffer.from(FACE_JPEG, "base64");

function files(names: Record<string, Uint8Array | null>): FaceFiles {
  return { list: async () => Object.keys(names), read: async (n) => names[n] ?? null };
}

async function listed(source: DemoContactPhotos) {
  const photos = new ContactPhotos(source, { on: async () => true, turnOff: async () => {}, changed: () => {}, yieldTurn: async () => {} });
  await photos.start();
  await photos.settled();
  return photos;
}

describe("DemoContactPhotos", () => {
  it("one contact per <address>.jpg, granted without asking, nothing to watch", async () => {
    const source = new DemoContactPhotos(files({ "niamh.gallagher@proton.me.jpg": face, "Bo@Example.com.JPG": face, "README.md": new Uint8Array([1]), ".DS_Store": new Uint8Array([0]), "not-an-address.jpg": face }));
    expect(await source.status()).toBe("authorized");
    expect(await source.request()).toBe("authorized");
    const photos = await listed(source);
    expect(photos.store.ref("niamh.gallagher@proton.me")).toMatchObject({ photo: true, px: 40 });
    expect(photos.store.ref("bo@example.com")).toMatchObject({ photo: true });
    expect(photos.store.ref("not-an-address")).toBeNull();
    // the same picture is held once
    expect(photos.store.size).toBe(1);
  });

  it("a missing or empty folder is no faces; a broken file is skipped", async () => {
    expect((await listed(new DemoContactPhotos(files({})))).store.size).toBe(0);
    const photos = await listed(new DemoContactPhotos(files({ "a@example.com.jpg": new Uint8Array([1, 2, 3]), "b@example.com.jpg": null })));
    expect(photos.store.size).toBe(0);
  });
});
