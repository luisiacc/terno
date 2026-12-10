/** Plan 369 (Codex review): a thread longer than the match limit, its words sparse, never reads as every match. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildAskSearch } from "@terno/core";
import { msg, threadOf, withAccounts } from "@terno/store/conformance";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, SqlMailStore } from "./index";
import { searchMessagesIn } from "./search";
import { copyMigrated } from "./test/helpers";

const NOW = Date.UTC(2026, 10, 5, 12);
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("matching inside found threads", () => {
  it("a limit reached before the words are checked says more may match, whatever came through", async () => {
    const dir = mkdtempSync(join(tmpdir(), "terno-ask-matching-"));
    dirs.push(dir);
    const store = new SqlMailStore(openDatabase(copyMigrated(join(dir, "mail.db"))));
    const [accountId] = await withAccounts(store, 1);
    // receipts only in the newest and the oldest of five
    const words = ["zzreceipt one", "nothing", "nothing", "nothing", "zzreceipt two"];
    const messages = words.map((bodyText, i) => msg({ accountId: accountId!, subject: "Flat", providerMsgId: `t-${i}`, rfcMessageId: `t-${i}@x.test`, inReplyTo: i ? `t-${i - 1}@x.test` : null, references: i ? [`t-${i - 1}@x.test`] : [], date: NOW - 86_400_000 * (10 - i), bodyText }));
    await store.sync.ingest(messages, { applyFilters: false, now: NOW, classifier: null });
    const thread = await threadOf(store, "t-0");
    const search = buildAskSearch({ terms: ["zzreceipt"] }, NOW)!;
    const cut = searchMessagesIn(store.db, search, JSON.stringify([thread]), new Map(), 3);
    expect(cut.ids).toHaveLength(1);
    expect(cut.cut).toBe(true);
    const whole = searchMessagesIn(store.db, search, JSON.stringify([thread]), new Map(), 10);
    expect(whole.ids).toHaveLength(2);
    expect(whole.cut).toBe(false);
    await store.close();
  });
});
