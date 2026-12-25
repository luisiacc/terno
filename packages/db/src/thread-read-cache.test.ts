import { describe, expect, it, vi } from "vitest";
import { BODY_PART_UNITS, type StoredThreadDetail } from "@terno/store";
import { ingestMessages } from "./ingest";
import { SqlMailStore } from "./sql-store";
import { readThread, readThreadSnapshot, isCurrentStamp } from "./thread-read-cache";
import { bodyReadReferences, withBodySelection } from "./body-parts";
import { msg, testDb, withAccounts } from "./test/helpers";

function fakeDetail(id: number, bodySize = 10, newsletterFrom: string | null = null): StoredThreadDetail {
  return {
    thread: {
      id,
      accountId: 1,
      subject: `Thread ${id}`,
      snippet: "hi",
      lastDate: 1000,
      fromName: "Ana",
      fromEmail: "ana@example.com",
      messageCount: 1,
      unread: false,
      starred: false,
      hasAttachments: false,
      categoryIds: [1],
      person: true,
      waitingSince: null,
      inInbox: true,
      inTrash: false,
      inSpam: false,
    },
    messages: [
      {
        id: id * 10,
        threadId: id,
        accountId: 1,
        from: { name: "Ana", email: "ana@example.com" },
        replyTo: [{ name: "Reply", email: "reply@example.com" }],
        to: [{ name: "Me", email: "me@example.com" }],
        cc: [{ name: "Cc", email: "cc@example.com" }],
        subject: `Thread ${id}`,
        date: 1000,
        snippet: "hi",
        bodyText: "x".repeat(bodySize),
        bodyHtml: null,
        bodyState: "full",
        attachmentState: "complete",
        isRead: true,
        isStarred: false,
        isSent: false,
        hasAttachments: false,
        isSpam: false,
        isTrash: false,
        isDraft: false,
        rfcMessageId: `<m${id}@test>`,
        references: ["<r1@test>"],
        listId: null,
        attachments: [],
      },
    ],
    newsletterFrom,
  };
}

describe("thread-read-cache & batch body selection (plan 360)", () => {
  it("keeps multiple threads warm in an LRU, returns caller-owned copies, and evicts past capacity", () => {
    const db = testDb();
    let loads = 0;
    const load = (id: number) => () => {
      loads++;
      return fakeDetail(id);
    };

    const a = readThread(db, 1, load(1))!;
    const b = readThread(db, 2, load(2))!;
    expect(loads).toBe(2);

    // Mutating returned containers must never contaminate cached entries
    a.thread.categoryIds.push(999);
    a.messages[0]!.references.push("<mutated>");
    a.messages[0]!.bodyText = null;
    b.messages[0]!.to.push({ name: "X", email: "x@test" });

    // Both 1 and 2 remain warm in the LRU
    const a2 = readThread(db, 1, load(1))!;
    const b2 = readThread(db, 2, load(2))!;
    expect(loads).toBe(2);
    expect(a2.thread.categoryIds).toEqual([1]);
    expect(a2.messages[0]!.references).toEqual(["<r1@test>"]);
    expect(a2.messages[0]!.bodyText).toBe("xxxxxxxxxx");
    expect(b2.messages[0]!.to).toHaveLength(1);

    // Loading 16 more evicts the oldest (1 and 2)
    for (let id = 3; id <= 18; id++) readThread(db, id, load(id));
    expect(loads).toBe(18);
    // 18 is hot, 1 was evicted
    readThread(db, 18, load(18));
    expect(loads).toBe(18);
    readThread(db, 1, load(1));
    expect(loads).toBe(19);
  });

  it("readThreadSnapshot loads oversized (> 16 MiB) threads once without caching, and invalidates on concurrent write", () => {
    const db = testDb();
    const [accountId] = withAccounts(db, 1);

    // Oversized thread (> 16 MiB): not cached, but snapshot is still valid for the immediate selection tx
    let loads = 0;
    const huge = readThreadSnapshot(db, 1, () => {
      loads++;
      return fakeDetail(1, 9_000_000); // 18 MB in UTF-16 bytes -> exceeds 16 MiB cap
    });
    expect(loads).toBe(1);
    expect(huge.valid).toBe(true);
    expect(huge.stamp).not.toBeNull();
    expect(isCurrentStamp(db, huge.stamp!)).toBe(true);
    // Because it wasn't cached, a subsequent readThread loads again
    readThreadSnapshot(db, 1, () => {
      loads++;
      return fakeDetail(1, 10);
    });
    expect(loads).toBe(2);

    // Concurrent write during load() invalidates the snapshot even when detail is non-null
    const midWrite = readThreadSnapshot(db, 99, () => {
      ingestMessages(db, [msg({ accountId: accountId!, subject: "Mid-read write" })]);
      return fakeDetail(99);
    });
    expect(midWrite.valid).toBe(false);
    expect(midWrite.stamp).toBeNull();
  });

  it("SqlMailStore.threads.get isolates bodyFormat='parts' from hydrated reads and batches multi-message body_heads", async () => {
    const db = testDb();
    const store = new SqlMailStore(db);
    const [accountId] = withAccounts(db, 1);

    const bigText = "A".repeat(BODY_PART_UNITS + 4096);
    const bigHtml = `<p>${"B".repeat(BODY_PART_UNITS + 4096)}</p>`;
    await store.sync.ingest(
      [
        msg({ accountId: accountId!, providerThreadId: "t-multi", rfcMessageId: "<m1@test>", date: 1000, bodyText: "small 1", bodyHtml: "<p>small 1</p>" }),
        msg({ accountId: accountId!, providerThreadId: "t-multi", rfcMessageId: "<m2@test>", inReplyTo: "<m1@test>", date: 2000, bodyText: bigText, bodyHtml: bigHtml }),
        msg({ accountId: accountId!, providerThreadId: "t-multi", rfcMessageId: "<m3@test>", inReplyTo: "<m2@test>", date: 3000, bodyText: "small 3", bodyHtml: null }),
      ],
      { applyFilters: false, now: 5000, classifier: null },
    );
    const threadId = (await store.threads.list({ view: "all", limit: 10 })).items[0]!.id;

    // Read in parts mode first, then default hydrated mode, then parts mode again (alternating on a warm LRU entry)
    const asParts1 = (await store.threads.get(threadId, { bodyFormat: "parts" }))!;
    expect(asParts1.messages).toHaveLength(3);
    expect(asParts1.messages[0]!.bodyText).toBe("small 1");
    expect(asParts1.messages[1]!.bodyText).toBeNull();
    expect(asParts1.messages[1]!.bodyHtml).toBeNull();
    expect(asParts1.messages[1]!.bodyReference).toBeDefined();

    // Mutate returned message array & nested fields
    asParts1.messages[0]!.bodyText = "MUTATED";
    asParts1.messages[0]!.references.push("<mutated>");

    const hydrated = (await store.threads.get(threadId))!;
    expect(hydrated.messages[0]!.bodyText).toBe("small 1");
    expect(hydrated.messages[0]!.references).toEqual([]);
    expect(hydrated.messages[1]!.bodyText).toBe(bigText);
    expect(hydrated.messages[1]!.bodyHtml).toBe(bigHtml);
    expect(hydrated.messages[1]!.bodyReference).toBeUndefined();

    const asParts2 = (await store.threads.get(threadId, { bodyFormat: "parts" }))!;
    expect(asParts2.messages[1]!.bodyText).toBeNull();
    expect(asParts2.messages[1]!.bodyReference).toBeDefined();

    // Batch lookup returns exact refs for mixed inline + external part messages, including duplicate IDs
    const ids = hydrated.messages.map((m) => m.id);
    const batch = bodyReadReferences(db, ids);
    expect(batch.size).toBe(1);
    expect(batch.has(ids[1]!)).toBe(true);
    const seen = await withBodySelection(
      db,
      () => ({ value: null, ids: [ids[0]!, ids[1]!, ids[1]!, ids[2]!] }),
      async (_, refs) => [...refs.keys()],
    );
    expect(seen).toEqual([ids[1]!]);
  });

  it("enforces single materialization for oversized threads and 1 batched body_heads query through SqlMailStore.threads.get (Codex #8)", async () => {
    const db = testDb();
    const store = new SqlMailStore(db);
    const [accountId] = withAccounts(db, 1);

    // 1) Multi-message thread (10 messages): 1 batched body_heads query via db.all, 0 per-message db.get queries
    await store.sync.ingest(
      Array.from({ length: 10 }, (_, i) =>
        msg({
          accountId: accountId!,
          providerThreadId: "t-ten",
          rfcMessageId: `<ten-${i}@test>`,
          inReplyTo: i > 0 ? `<ten-${i - 1}@test>` : null,
          date: 1000 + i * 100,
          bodyText: `msg ${i}`,
          bodyHtml: null,
        }),
      ),
      { applyFilters: false, now: 5000, classifier: null },
    );
    const tenId = (await store.threads.list({ view: "all", limit: 10 })).items[0]!.id;
    let bodyHeadGets = 0;
    let bodyHeadAlls = 0;
    const origGet = db.get.bind(db);
    const origAll = db.all.bind(db);
    const getSpy = vi.spyOn(db, "get").mockImplementation((sql, ...args) => {
      if (sql.includes("body_heads")) bodyHeadGets++;
      return origGet(sql, ...args);
    });
    const allSpy = vi.spyOn(db, "all").mockImplementation((sql, ...args) => {
      if (sql.includes("body_heads")) bodyHeadAlls++;
      return origAll(sql, ...args);
    });
    try {
      const got = await store.threads.get(tenId);
      expect(got?.messages).toHaveLength(10);
      expect(bodyHeadGets).toBe(0);
      expect(bodyHeadAlls).toBe(1);
    } finally {
      getSpy.mockRestore();
      allSpy.mockRestore();
    }

    // 2) Oversized (> 16 MiB) inline thread: SqlMailStore.threads.get runs message materialization ONCE (not twice)
    const bigBody = "雪".repeat(3 * 2 ** 20);
    await store.sync.ingest(
      Array.from({ length: 3 }, (_, i) =>
        msg({
          accountId: accountId!,
          providerThreadId: "t-huge",
          rfcMessageId: `<huge-${i}@test>`,
          inReplyTo: i > 0 ? `<huge-${i - 1}@test>` : null,
          date: 9000 + i * 100,
          bodyText: "small",
          bodyHtml: null,
        }),
      ),
      { applyFilters: false, now: 10_000, classifier: null },
    );
    const hugeId = (await store.threads.list({ view: "all", limit: 10 })).items[0]!.id;
    db.run("UPDATE message_bodies SET body_text = ? WHERE message_id IN (SELECT id FROM messages WHERE thread_id = ?)", bigBody, hugeId);
    let materializations = 0;
    const matSpy = vi.spyOn(db, "all").mockImplementation((sql, ...args) => {
      if (sql.includes("FROM messages m LEFT JOIN message_bodies b")) materializations++;
      return origAll(sql, ...args);
    });
    try {
      const got = await store.threads.get(hugeId);
      expect(got?.messages).toHaveLength(3);
      expect(got!.messages[0]!.bodyText!.length).toBe(bigBody.length);
      expect(materializations).toBe(1);
    } finally {
      matSpy.mockRestore();
    }
  });

  it("preserves newsletterFrom across cache hits and invalidates when newsletter columns change (plan 561)", async () => {
    const db = testDb();
    const store = new SqlMailStore(db);
    const [accountId] = withAccounts(db, 1);

    // 1) Unit check on thread-read-cache copy() preserving both non-null and null newsletterFrom
    let loads = 0;
    const warmNews = readThread(db, 10, () => { loads++; return fakeDetail(10, 10, "digest@paper.com"); })!;
    const warmPlain = readThread(db, 11, () => { loads++; return fakeDetail(11, 10, null); })!;
    expect(warmNews.newsletterFrom).toBe("digest@paper.com");
    expect(warmPlain.newsletterFrom).toBeNull();
    expect(readThread(db, 10, () => { loads++; return fakeDetail(10, 10, "wrong@x.com"); })!.newsletterFrom).toBe("digest@paper.com");
    expect(readThread(db, 11, () => { loads++; return fakeDetail(11, 10, "wrong@x.com"); })!.newsletterFrom).toBeNull();
    expect(loads).toBe(2);

    // 2) Full SqlMailStore.threads.get round-trip: cached hit keeps newsletterFrom, fact update invalidates cache
    await store.sync.ingest(
      [msg({ accountId: accountId!, providerMsgId: "n1", from: { name: "Paper", email: "Digest+Week@Paper.com" }, listId: "<paper.com>", date: 1000 })],
      { applyFilters: false, now: 2000, classifier: null },
    );
    const threadId = (await store.threads.list({ view: "all", limit: 10 })).items[0]!.id;
    expect((await store.threads.get(threadId))!.newsletterFrom).toBe("digest@paper.com");
    // Second read hits LRU cache and preserves newsletterFrom
    expect((await store.threads.get(threadId))!.newsletterFrom).toBe("digest@paper.com");

    // Mutating newsletter / newsletter_from bumps SQLite total_changes and invalidates the cache
    db.run("UPDATE threads SET newsletter = 1, newsletter_from = 'updated@paper.com' WHERE id = ?", threadId);
    expect((await store.threads.get(threadId))!.newsletterFrom).toBe("updated@paper.com");

    db.run("UPDATE threads SET newsletter = 1, newsletter_from = NULL WHERE id = ?", threadId);
    expect((await store.threads.get(threadId))!.newsletterFrom).toBeNull();

    db.run("UPDATE threads SET newsletter = 1, newsletter_from = '' WHERE id = ?", threadId);
    expect((await store.threads.get(threadId))!.newsletterFrom).toBe("");

    db.run("UPDATE threads SET newsletter = 0, newsletter_from = 'stale@paper.com' WHERE id = ?", threadId);
    expect((await store.threads.get(threadId))!.newsletterFrom).toBeNull();

    // Non-STRICT SQLite BLOB in TEXT column is normalized to an immutable string (Codex review #1)
    db.run("UPDATE threads SET newsletter = 1, newsletter_from = X'41' WHERE id = ?", threadId);
    const blobFirst = (await store.threads.get(threadId))!.newsletterFrom;
    const blobSecond = (await store.threads.get(threadId))!.newsletterFrom;
    expect(typeof blobFirst).toBe("string");
    expect(blobSecond).toBe(blobFirst);
  });
});
