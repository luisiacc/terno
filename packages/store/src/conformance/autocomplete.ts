import { afterEach, describe, expect, it } from "vitest";
import { Autocomplete } from "../autocomplete/service";
import { CONTACTS_SNAPSHOT } from "../autocomplete/contacts";
import { sealSnapshot } from "../instant/snapshot";
import { SliceClock } from "../instant/slices";
import { SENT_SIZE_MAX, SENT_TEXT_MAX } from "../autocomplete-source";
import { RevisionError } from "../search";
import type { MailStore } from "../mail-store";
import type { PlatformFiles } from "../platform";
import { ingest, msg, withAccounts } from "./fixtures";

/** A snapshot relabelled as another format (as an older build wrote it), sealed again. */
async function asFormat(bytes: Uint8Array, format: number): Promise<Uint8Array> {
  const out = bytes.slice();
  const length = new DataView(out.buffer, out.byteOffset).getUint32(4, true);
  const header = new TextDecoder().decode(out.subarray(12, 12 + length));
  const patched = header.replace(`"format":${CONTACTS_SNAPSHOT.format},`, `"format":${format},`);
  if (patched === header || patched.length !== header.length) throw new Error("unexpected snapshot header");
  out.set(new TextEncoder().encode(patched), 12);
  return sealSnapshot(out, new SliceClock({}));
}

/** Snapshots in memory: what a host's files do, without a disk. */
export function memoryFiles(): PlatformFiles & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  return {
    files,
    read: async (p) => files.get(p)?.slice() ?? null,
    replace: async (p, b) => void files.set(p, b.slice()),
    remove: async (p) => void files.delete(p),
  };
}

export interface AutocompleteHarness {
  /** a fresh store whose source has a snapshot base (a file path, or a name with files) */
  open(): Promise<MailStore>;
  reopen(store: MailStore): Promise<MailStore>;
}

const yieldNow = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * Autocomplete's source and service over a store (plan 18): what each engine
 * serves (headers, removals, spam senders, sent text) and that the service
 * built on it builds, follows commits, restores and resets.
 */
export function defineAutocompleteConformance(name: string, harness: AutocompleteHarness): void {
  const open: MailStore[] = [];
  const services: Autocomplete[] = [];
  const fresh = async () => {
    const s = await harness.open();
    open.push(s);
    return s;
  };
  const service = (store: MailStore, files: PlatformFiles, o: Partial<ConstructorParameters<typeof Autocomplete>[0]> = {}) => {
    const a = new Autocomplete({ source: store.autocomplete, platform: { yield: yieldNow, files }, settleMs: 0, now: () => NOW, ...o });
    services.push(a);
    return a;
  };
  afterEach(async () => {
    for (const a of services.splice(0)) await a.close();
    for (const s of open.splice(0)) if (s.isOpen) await s.close();
  });

  const NOW = Date.UTC(2026, 9, 22);
  const ana = { name: "Ana Martínez", email: "ana@acme.studio" };
  const bob = { name: "Bob Stone", email: "bob@stone.io" };

  describe(`autocomplete conformance: ${name}`, () => {
    it("serves headers in id order under a lease, and only learnable sent text", async () => {
      const store = await fresh();
      const [a] = await withAccounts(store, 1);
      await ingest(store, [
        msg({ accountId: a!, providerMsgId: "r1", from: bob, to: [{ name: "Me", email: "me0@example.com" }], cc: [ana], date: NOW - 1000 }),
        msg({ accountId: a!, providerMsgId: "s1", from: { name: "Me", email: "me0@example.com" }, to: [ana], isSent: true, inInbox: false, bodyText: "Let me know if you have any questions.", date: NOW - 900 }),
        msg({ accountId: a!, providerMsgId: "s2", from: { name: "Me", email: "me0@example.com" }, to: [bob], isSent: true, inInbox: false, bodyText: "x".repeat(SENT_TEXT_MAX + 5000), date: NOW - 800 }),
        msg({ accountId: a!, providerMsgId: "d1", from: { name: "Me", email: "me0@example.com" }, to: [bob], isSent: true, isDraft: true, inInbox: false, bodyText: "a draft", date: NOW - 700 }),
        msg({ accountId: a!, providerMsgId: "sp", from: { name: "Prize", email: "win@prize.biz" }, isSpam: true, inInbox: false, date: NOW - 600 }),
      ]);
      const lease = await store.autocomplete.beginBuild();
      const all = [];
      for await (const page of lease.messages()) all.push(...page);
      await lease.release();
      expect(all.map((m) => m.id)).toEqual(all.map((m) => m.id).sort((x, y) => x - y));
      expect(all).toHaveLength(5);
      const r1 = all.find((m) => m.from.email === bob.email)!;
      expect(r1).toMatchObject({ sent: false, spam: false, draft: false, trash: false, accountId: a });
      expect(r1.cc).toEqual([ana]);
      expect(all.find((m) => m.from.email === "win@prize.biz")!.spam).toBe(true);
      expect(all.filter((m) => m.draft)).toHaveLength(1);
      const sent = await store.autocomplete.sentTexts(all.map((m) => m.id));
      // drafts and received mail aren't the user's sent text; huge bodies come cut
      expect(sent.map((s) => s.text.slice(0, 10))).toEqual(["Let me kno", "xxxxxxxxxx"]);
      expect(sent[1]!.text.length).toBe(SENT_TEXT_MAX);
      expect(sent[0]!.to).toEqual([ana]);
      expect((await store.autocomplete.sentTexts([r1.id, sent[1]!.id])).map((s) => s.id)).toEqual([sent[1]!.id]);
    });

    it("changes carry new and removed messages and the senders of conversations marked as spam", async () => {
      const store = await fresh();
      const [a] = await withAccounts(store, 1);
      const start = await store.autocomplete.head();
      await ingest(store, [msg({ accountId: a!, providerMsgId: "n1", from: bob })]);
      const head1 = await store.autocomplete.head();
      const b1 = (await store.autocomplete.changes(start, head1, 100)).flatMap((b) => b.messages);
      expect(b1.map((m) => m.from.email)).toContain(bob.email);
      const id = b1.find((m) => m.from.email === bob.email)!.id;
      const thread = (await store.debug.snapshot()).messages.find((m) => m.id === id)!.threadId;
      await store.threads.act({ threadIds: [thread], action: "spam", signal: null, now: NOW });
      const head2 = await store.autocomplete.head();
      const b2 = await store.autocomplete.changes(head1, head2, 100);
      expect(b2.flatMap((b) => b.spamSenders)).toContain(bob.email);
      await store.sync.remove([id]);
      const head3 = await store.autocomplete.head();
      expect((await store.autocomplete.changes(head2, head3, 100)).flatMap((b) => b.removed)).toContain(id);
    });

    it("plan 446: headers say what's in Trash, in a build and in changes; Ask's lookup leaves out who's only there, recipients don't (Codex review)", async () => {
      const store = await fresh();
      const [a] = await withAccounts(store, 1);
      const tess = { name: "Tess Deleted", email: "tess@gone.test" };
      await ingest(store, [
        msg({ accountId: a!, providerMsgId: "t1", from: tess, isTrash: true, inInbox: false, date: NOW - 1000 }),
        msg({ accountId: a!, providerMsgId: "r1", from: bob, date: NOW - 900 }),
      ]);
      const lease = await store.autocomplete.beginBuild();
      const all = [];
      for await (const page of lease.messages()) all.push(...page);
      await lease.release();
      expect(all.find((m) => m.from.email === tess.email)!.trash).toBe(true);
      expect(all.find((m) => m.from.email === bob.email)!.trash).toBe(false);
      const ac = service(store, memoryFiles());
      await ac.warm();
      expect(ac.lookupPeople("tess")).toMatchObject({ state: "ready", exact: [], suggested: [] });
      expect(ac.suggestRecipients("tess").items).toEqual([tess]);
      expect(ac.lookupPeople("bob stone").exact).toEqual([{ ...bob, accounts: [a] }]);
      // and as changes: a message stored in Trash after the build
      const tom = { name: "Tom Gone", email: "tom@gone.test" };
      const head1 = await store.autocomplete.head();
      await ingest(store, [msg({ accountId: a!, providerMsgId: "t2", from: tom, isTrash: true, inInbox: false, date: NOW - 800 })]);
      const served = (await store.autocomplete.changes(head1, await store.autocomplete.head(), 100)).flatMap((b) => b.messages);
      expect(served.find((m) => m.from.email === tom.email)?.trash).toBe(true);
      ac.notify();
      await ac.idle();
      expect(ac.lookupPeople("tom gone").exact).toEqual([]);
      expect(ac.suggestRecipients("tom").items).toEqual([tom]);
    });

    it("the service builds, follows commits and sends, restores from its snapshot and resets", async () => {
      const files = memoryFiles();
      let store = await fresh();
      const [a] = await withAccounts(store, 1);
      await ingest(store, [
        msg({ accountId: a!, providerMsgId: "r1", from: bob, date: NOW - 5000 }),
        // plan 228: someone's To names your address after them
        msg({ accountId: a!, providerMsgId: "r0", from: bob, to: [{ name: "Dianela Mompie", email: "me0@example.com" }], date: NOW - 6000 }),
        ...[1, 2, 3, 4].map((i) => msg({ accountId: a!, providerMsgId: `s${i}`, from: { name: "Me", email: "me0@example.com" }, to: [ana], isSent: true, inInbox: false, bodyText: "Let me know if you have any questions.", date: NOW - 4000 + i })),
      ]);
      let ac = service(store, files);
      ac.setOwn([{ email: "me0@example.com", name: "Me Zero" }]);
      await ac.warm();
      expect(ac.suggestRecipients("an").items).toEqual([ana]);
      expect(ac.suggestRecipients("b").items).toEqual([bob]);
      // own addresses: hidden unless typed in full, and then by the account's name (plan 228)
      expect(ac.suggestRecipients("me0").items).toEqual([]);
      expect(ac.suggestRecipients("me0@example.com").items).toEqual([{ name: "Me Zero", email: "me0@example.com" }]);
      // a commit after warm: caught up after notify
      await ingest(store, [msg({ accountId: a!, providerMsgId: "r2", from: { name: "Carla Ruiz", email: "carla@ruiz.mx" }, date: NOW - 100 })]);
      ac.notify();
      await ac.idle();
      expect(ac.suggestRecipients("carla").items).toEqual([{ name: "Carla Ruiz", email: "carla@ruiz.mx" }]);
      // a send: the recipient is now someone written to, above people who only wrote
      await store.compose.queueSend({ accountId: a!, to: [{ name: "Bea Bustos", email: "bea@bustos.cl" }], cc: [], bcc: [], subject: "Hi", bodyText: "Let me know if you have any questions.", recordReply: false, now: NOW });
      ac.notify();
      await ac.idle();
      expect(ac.suggestRecipients("b").items.map((h) => h.email)).toEqual(["bea@bustos.cl", bob.email]);
      // close writes the snapshot; a reopened store restores instead of building
      await ac.close();
      expect([...files.files.keys()].some((k) => k.endsWith(".contacts"))).toBe(true);
      expect([...files.files.keys()].some((k) => k.endsWith(".phrases"))).toBe(false);
      store = await harness.reopen(store);
      open.push(store);
      ac = service(store, files);
      ac.setOwn([{ email: "me0@example.com", name: "Me Zero" }]);
      await ac.warm();
      expect(ac.report.contacts.restore).toBeDefined();
      expect(ac.report.contacts.build).toBeUndefined();
      expect(ac.suggestRecipients("b").items.map((h) => h.email)).toEqual(["bea@bustos.cl", bob.email]);
      expect(ac.suggestRecipients("me0@example.com").items).toEqual([{ name: "Me Zero", email: "me0@example.com" }]);
      // commits while it was closed come through the log
      await ingest(store, [msg({ accountId: a!, providerMsgId: "r3", from: { name: "Dora Díaz", email: "dora@diaz.mx" }, date: NOW - 50 })]);
      ac.notify();
      await ac.idle();
      expect(ac.suggestRecipients("dora").items).toHaveLength(1);
      // an account removed: the index and its snapshot go, a warm session rebuilds
      await ac.reset();
      expect([...files.files.keys()]).toEqual([]);
      await ac.idle();
      expect(ac.suggestRecipients("dora").items).toHaveLength(1);
    });

    it("a snapshot of another database, or a damaged one, is rebuilt", async () => {
      const files = memoryFiles();
      const store = await fresh();
      const [a] = await withAccounts(store, 1);
      await ingest(store, [msg({ accountId: a!, providerMsgId: "r1", from: bob })]);
      const ac = service(store, files);
      await ac.warm();
      await ac.close();
      for (const [k, v] of files.files) {
        const bad = v.slice();
        bad[bad.length - 3]! ^= 0xff;
        files.files.set(k, bad);
      }
      const again = service(store, files);
      await again.warm();
      expect(again.report.contacts.build).toBeDefined();
      expect(again.suggestRecipients("bob").items).toEqual([bob]);
    });

    it("an older contacts snapshot (before plan 228) is rebuilt once: your address by your name, then restored", async () => {
      const files = memoryFiles();
      let store = await fresh();
      const [a] = await withAccounts(store, 1);
      const me = { email: "me0@example.com", name: "Me Zero" };
      await ingest(store, [
        // their To names you after them, more often than you've sent anything
        ...[1, 2, 3].map((i) => msg({ accountId: a!, providerMsgId: `r${i}`, from: bob, to: [{ name: "Dianela Mompie", email: me.email }], date: NOW - 5000 + i })),
        msg({ accountId: a!, providerMsgId: "s1", from: { name: "Me", email: me.email }, to: [ana], isSent: true, inInbox: false, date: NOW - 4000 }),
      ]);
      let ac = service(store, files);
      ac.setOwn([me]);
      await ac.warm();
      await ac.close();
      // the snapshot as format 5 wrote it (same sections; the format is what tells the tiers apart)
      const key = [...files.files.keys()].find((k) => k.endsWith(".contacts"))!;
      files.files.set(key, await asFormat(files.files.get(key)!, 5));
      store = await harness.reopen(store);
      open.push(store);
      ac = service(store, files);
      ac.setOwn([me]);
      await ac.warm();
      expect(ac.report.contacts.build, "rebuilt, not restored").toBeDefined();
      expect(ac.suggestRecipients(me.email).items).toEqual([me]);
      await ac.close();
      store = await harness.reopen(store);
      open.push(store);
      ac = service(store, files);
      ac.setOwn([me]);
      await ac.warm();
      expect(ac.report.contacts.restore).toBeDefined();
      expect(ac.report.contacts.build).toBeUndefined();
      expect(ac.suggestRecipients(me.email).items).toEqual([me]);
      // the alias you sent from: by your own From, never by their To, after the restore too
      await ingest(store, [msg({ accountId: a!, providerMsgId: "r9", from: bob, to: [{ name: "Dianela Mompie", email: "me.alias@example.com" }], date: NOW - 50 }), msg({ accountId: a!, providerMsgId: "s9", from: { name: "Me Alias", email: "me.alias@example.com" }, to: [ana], isSent: true, inInbox: false, date: NOW - 40 })]);
      ac.notify();
      await ac.idle();
      expect(ac.suggestRecipients("me.alias@example.com").items).toEqual([{ name: "Me Alias", email: "me.alias@example.com" }]);
    });

    it("oversized sent mail isn't read as sent text (codex review)", async () => {
      const store = await fresh();
      const [a] = await withAccounts(store, 1);
      const me = { name: "Me", email: "me0@example.com" };
      await ingest(store, [
        ...[1, 2, 3, 4].map((i) => msg({ accountId: a!, providerMsgId: `s${i}`, from: me, to: [ana], isSent: true, inInbox: false, bodyText: "Let me know if you have any questions.", date: NOW - 4000 + i })),
        // a forward with a big attachment: never served
        msg({ accountId: a!, providerMsgId: "big", from: me, to: [bob], isSent: true, inInbox: false, bodyText: "Quarterly figures enclosed as promised.", size: SENT_SIZE_MAX + 1, date: NOW - 100 }),
      ]);
      // the ids from headers only (a snapshot of the store reads bodies)
      const lease = await store.autocomplete.beginBuild();
      const ids: number[] = [];
      for await (const page of lease.messages()) ids.push(...page.map((m) => m.id));
      await lease.release();
      expect(ids).toHaveLength(5);
      const texts = (await store.autocomplete.sentTexts(ids)).map((t) => t.text);
      expect(texts.filter((t) => t.startsWith("Let me know"))).toHaveLength(4);
      expect(texts.some((t) => t.startsWith("Quarterly"))).toBe(false);
    });

    it("plan 316: warming deletes the ghost text model's snapshot an earlier version left; the contacts' stays", async () => {
      const files = memoryFiles();
      let store = await fresh();
      const [a] = await withAccounts(store, 1);
      await ingest(store, [msg({ accountId: a!, providerMsgId: "r1", from: bob })]);
      const first = service(store, files);
      await first.warm();
      await first.close();
      const base = store.autocomplete.snapshotBase!;
      expect(base).not.toBeNull();
      files.files.set(`${base}.phrases`, new Uint8Array([1, 2, 3]));
      store = await harness.reopen(store);
      open.push(store);
      const ac = service(store, files);
      await ac.warm();
      await ac.idle();
      expect(files.files.has(`${base}.phrases`)).toBe(false);
      expect(files.files.has(`${base}.contacts`)).toBe(true);
      expect(ac.report.contacts.restore).toBeDefined();
      expect(ac.suggestRecipients("bob").items).toEqual([bob]);
    });

    it("a snapshot the log no longer reaches is dropped and rebuilt, once (codex review)", async () => {
      const files = memoryFiles();
      const store = await fresh();
      const [a] = await withAccounts(store, 1);
      await ingest(store, [msg({ accountId: a!, providerMsgId: "r1", from: bob })]);
      const first = service(store, files);
      await first.warm();
      await first.close();
      const snapshotAt = await store.autocomplete.head();
      await ingest(store, [msg({ accountId: a!, providerMsgId: "r2", from: ana })]);
      // the log pruned past the snapshot: any replay from it is a gap
      let restoresTried = 0;
      const source = {
        ...store.autocomplete,
        snapshotBase: store.autocomplete.snapshotBase,
        identity: store.autocomplete.identity,
        changes: async (after: typeof snapshotAt, through: typeof snapshotAt, max: number) => {
          if (after.seq <= snapshotAt.seq) {
            restoresTried++;
            throw new RevisionError("gap", "pruned");
          }
          return store.autocomplete.changes(after, through, max);
        },
      };
      const ac = new Autocomplete({ source, platform: { yield: yieldNow, files }, settleMs: 0, now: () => NOW });
      services.push(ac);
      await ac.warm();
      expect(ac.report.contacts.build).toBeDefined();
      expect(ac.suggestRecipients("ana").items).toEqual([ana]);
      expect(restoresTried).toBeLessThanOrEqual(2);
    });

    it("nothing runs before the first warm", async () => {
      const store = await fresh();
      const [a] = await withAccounts(store, 1);
      const files = memoryFiles();
      const ac = service(store, files);
      ac.notify();
      await ingest(store, [msg({ accountId: a!, providerMsgId: "r1", from: bob })]);
      ac.notify();
      await new Promise((r) => setTimeout(r, 30));
      expect(ac.report.state).toBe("cold");
      expect(ac.suggestRecipients("bob")).toEqual({ items: [], ready: false });
    });
  });
}
