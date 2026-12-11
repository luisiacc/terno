/**
 * Plan 320 (§0, §11): Stage 0's request vectors. One small mailbox, taken by a device on SQLite and one on IndexedDB with
 * other ids (accounts made in another order, after one that's gone; the mail in another order) and timestamps tied where a
 * device could otherwise pick by its own ids: each shared job's first requests must be byte for byte the same on both
 * (`canonicalRequest`), and the same as the committed vectors in `__vectors__/` (a future client, a phone, passes them too).
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { canonicalRequest } from "@terno/ai";
import { nodePlatform, nodeSqliteDriver } from "@terno/db";
import type { MockDataset } from "@terno/mock-data";
import { VECTORS_DAY0 as DAY0, VECTORS_ZONE, vectorsMailbox as dataset } from "./request-vectors/mailbox";
import { checkSharedRequests, sharedRequestVectors, vectorsText } from "./request-vectors/run";
import { HOUR, MIN, openDevice, type CallRecord, type Device } from "./test/stage0.fixture";

const devices: Device[] = [];
afterEach(async () => {
  for (const d of devices.splice(0)) await d.stop();
});

/** One device takes the mailbox live, oldest first or not, reads it, and prepares the next morning's digest; its first requests by job. */
async function requestsOf(engine: "sqlite" | "idb", data: MockDataset, o: { reversed: boolean }): Promise<Map<string, string[]>> {
  const clock = { now: DAY0 - 6 * HOUR };
  const calls: CallRecord[] = [];
  const requests: { schema: string; canonical: string }[] = [];
  const d = await openDevice(data, { name: engine, engine, clock, calls, onRequest: (r) => requests.push({ schema: r.schema?.name ?? "?", canonical: canonicalRequest(r) }) });
  devices.push(d);
  // ids that differ from the other device's: an account made and removed first, and the mail in another order
  if (o.reversed) {
    const { account } = await d.backend.store.accounts.create({ kind: "imap", email: "old@elsewhere.test", displayName: "Old", color: "brown", now: clock.now });
    await d.backend.store.accounts.remove(account.id);
  }
  const live = o.reversed ? [...data.messages].reverse() : data.messages;
  clock.now = DAY0 - 1 * HOUR;
  await d.ingest(live, { live: true });
  await d.settle();
  // the digest's morning
  clock.now = DAY0 + 1 * HOUR + 5 * MIN;
  await d.settle();
  const by = new Map<string, string[]>();
  for (const r of requests) by.set(r.schema, [...(by.get(r.schema) ?? []), r.canonical]);
  for (const list of by.values()) list.sort();
  return by;
}

describe("shared jobs' first requests (plan 320 §0)", () => {
  it("are byte-identical on SQLite and IndexedDB, whatever the ids and the order the mail came in, and match the vectors", async () => {
    const data = dataset();
    const a = await requestsOf("sqlite", data, { reversed: false });
    const b = await requestsOf("idb", data, { reversed: true });
    // every shared job asked something here
    expect([...a.keys()].sort()).toEqual(expect.arrayContaining(["dated_mail", "newsletter_digest", "sent_mail", "their_mail", "thread_summary"]));
    expect([...b.keys()].sort()).toEqual([...a.keys()].sort());
    for (const [schema, list] of a) {
      expect.soft(b.get(schema), schema).toEqual(list);
      await expect(vectorsText(list)).toMatchFileSnapshot(`__vectors__/${schema}.txt`);
    }
  }, 120_000);

  it("plan 384: the portable runner (the phone's, with nothing of Node) asks the same, on either order", async () => {
    const files = Object.fromEntries(["dated_mail", "newsletter_digest", "sent_mail", "their_mail", "thread_summary"].map((schema) => [schema, readFileSync(join(import.meta.dirname, "__vectors__", `${schema}.txt`), "utf8")]));
    const dir = mkdtempSync(join(tmpdir(), "terno-vectors-"));
    // the reader's zone, as the phone's check asks of the device
    const zone = process.env.TZ;
    process.env.TZ = VECTORS_ZONE;
    try {
      for (const reversed of [false, true]) {
        const got = await sharedRequestVectors({ driver: nodeSqliteDriver, path: join(dir, `${reversed}.db`), platform: nodePlatform, reversed });
        expect(checkSharedRequests(got, files), `reversed: ${reversed}`).toEqual([]);
      }
      // a check that notices: one request changed
      const got = await sharedRequestVectors({ driver: nodeSqliteDriver, path: join(dir, "again.db"), platform: nodePlatform });
      got.sent_mail = got.sent_mail!.map((r) => r.replace("deck", "slides"));
      expect(checkSharedRequests(got, files)).toEqual(["sent_mail: differs"]);
    } finally {
      process.env.TZ = zone;
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
