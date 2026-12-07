/**
 * Plan 320 (§0, §11): Stage 0's request vectors. One small mailbox, taken by a device on SQLite and one on IndexedDB with
 * other ids (accounts made in another order, after one that's gone; the mail in another order) and timestamps tied where a
 * device could otherwise pick by its own ids: each shared job's first requests must be byte for byte the same on both
 * (`canonicalRequest`), and the same as the committed vectors in `__vectors__/` (a future client, a phone, passes them too).
 */
import { afterEach, describe, expect, it } from "vitest";
import { canonicalRequest } from "@terno/ai";
import type { MockDataset, MockMessage } from "@terno/mock-data";
import { HOUR, MIN, openDevice, type CallRecord, type Device } from "./test/stage0.fixture";

const DAY0 = Date.UTC(2026, 10, 10, 7, 0);
const ana = { name: "Ana Ruiz", email: "ana@studio.test" };
const ben = { name: "Ben Okafor", email: "ben@studio.test" };
const me = { name: "Luis Cordero", email: "luis@acme.test" };

let n = 0;
function mail(o: Partial<MockMessage> & Pick<MockMessage, "from" | "subject" | "date" | "bodyText">): MockMessage {
  const id = `v${++n}`;
  return { accountIndex: 0, providerMsgId: id, providerThreadId: null, rfcMessageId: `<${id}@vectors.test>`, inReplyTo: null, references: [], to: [me], cc: [], bcc: [], snippet: o.bodyText.slice(0, 80), bodyHtml: null, bodyState: "full", listId: null, bulk: false, isRead: false, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 2000, attachments: [], tag: "work", tags: ["work"], ...o };
}

/**
 * A conversation whose first two messages arrive at the same millisecond (a reply's "before" and the summary's order are
 * then the ids' to decide), your reply promising, their answer promising back; and three newsletters, two tied.
 */
function dataset(): MockDataset {
  const t0 = DAY0 - 3 * HOUR;
  const thread = { providerThreadId: "t-review" };
  const ask = mail({ ...thread, from: ana, to: [me, ben], subject: "Quarterly review", date: t0, bodyText: "Hi Luis,\n\nCould you send me the deck by Friday? We present to the board on Monday morning, and I would like a day to go through the numbers with Ben before then. The new pricing slide matters most: the last version still had the old tiers, and the team in Leeds asked twice whether the regional discount survives the change. If it does, say so on the slide itself, not only in the notes.\n\nAna" });
  const room = mail({ ...thread, from: ben, to: [me, ana], subject: "Re: Quarterly review", date: t0, inReplyTo: null, bodyText: "Hi both,\n\nI'll book the room for Thursday at 3 and send the invite tomorrow.\n\nBen" });
  const promise = mail({ ...thread, from: me, to: [ana, ben], subject: "Re: Quarterly review", date: t0 + 30 * MIN, isSent: true, inInbox: false, isRead: true, bodyText: "Thanks both.\n\nI'll send the deck on Thursday morning, and I'll call Ben tomorrow about the numbers.\n\nLuis" });
  const back = mail({ ...thread, from: ana, to: [me], subject: "Re: Quarterly review", date: t0 + 90 * MIN, inReplyTo: promise.rfcMessageId, references: [promise.rfcMessageId], bodyText: "Perfect, thank you.\n\nI'll review it on Friday and get back to you with notes by Monday.\n\nAna" });
  const letter = (from: string, subject: string, date: number) => mail({ from: { name: from, email: `news@${from.toLowerCase().replace(/\W+/g, "")}.test` }, subject, date, listId: `<${from.toLowerCase().replace(/\W+/g, "")}.list>`, bulk: true, tag: "newsletter", tags: ["newsletter"], bodyText: `${subject}.\n\nThis week: why small teams ship faster, and what that means for planning.\n\nUnsubscribe at any time.` });
  return {
    accounts: [{ kind: "gmail", email: me.email, displayName: "Acme", color: "blue", ownerName: me.name, weight: 1 }],
    categories: [],
    messages: [ask, room, promise, back, letter("Margin Notes", "On writing briefs", t0 - HOUR), letter("Field Guide", "Planning in small teams", t0 - HOUR), letter("The Weekly Line", "Three tools we dropped", t0 - 2 * HOUR)],
  };
}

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
      await expect(`${list.map((r) => JSON.stringify(JSON.parse(r), null, 1)).join("\n\n")}\n`).toMatchFileSnapshot(`__vectors__/${schema}.txt`);
    }
  }, 120_000);
});
