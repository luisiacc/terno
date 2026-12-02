/**
 * Plan 328 revision 2: an oversized address book. Ten thousand contacts with 12 KB thumbnails (more than the bounds
 * allow) are listed between other work: no stretch without a yield exceeds the backend's slice budget, the store holds
 * at most its bounds, and a screenful of lookups is answered from memory.
 */
import { describe, expect, it } from "vitest";
import { contactLine, FACE_JPEG } from "../test/contacts-fixtures";
import { ContactPhotos, MAX_PHOTOS, MAX_TOTAL_BYTES, type ContactPhotoSource } from "./contact-photos";

const CONTACTS = 10_000;
const BATCH = 50;
/** the backend's slice budget (core.ts sliceBudgetMs) */
const BUDGET_MS = 8;

function thumbnail(n: number): string {
  const pad = Buffer.alloc(12_000);
  pad.writeUInt32BE(n);
  return Buffer.concat([Buffer.from(FACE_JPEG, "base64"), pad]).toString("base64");
}

describe("an oversized address book (plan 328)", () => {
  it(`lists ${CONTACTS.toLocaleString("en")} contacts within the slice budget and the store's bounds`, async () => {
    const lines = Array.from({ length: CONTACTS }, (_, i) => contactLine([`person${i}@example.com`, `p${i}@work.example`], thumbnail(i)));
    const source: ContactPhotoSource = {
      status: async () => "authorized",
      request: async () => "authorized",
      list: async (each) => {
        for (let i = 0; i < lines.length; i += BATCH) await each(lines.slice(i, i + BATCH));
      },
      watch: () => () => {},
    };
    let longest = 0;
    let since = performance.now();
    const photos = new ContactPhotos(source, {
      on: async () => true,
      turnOff: async () => {},
      changed: () => {},
      yieldTurn: async () => {
        longest = Math.max(longest, performance.now() - since);
        await new Promise((r) => setImmediate(r));
        since = performance.now();
      },
    });
    const started = performance.now();
    await photos.start();
    await photos.settled();
    const total = performance.now() - started;
    expect(photos.store.size).toBeLessThanOrEqual(MAX_PHOTOS);
    expect(photos.store.bytes).toBeLessThanOrEqual(MAX_TOTAL_BYTES);
    expect(longest).toBeLessThanOrEqual(BUDGET_MS);
    expect(total).toBeLessThan(3_000);

    const emails = Array.from({ length: 200 }, (_, i) => `person${i * 7}@example.com`);
    const t = performance.now();
    for (let run = 0; run < 20; run++) for (const e of emails) photos.store.ref(e);
    expect((performance.now() - t) / 20).toBeLessThanOrEqual(2);
  });
});
