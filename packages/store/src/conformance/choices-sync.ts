import { DATED_MUTES_MAX } from "@terno/core";
import { describe, expect, it } from "vitest";
import type { MailStore } from "../mail-store";
import type { SyncChange } from "../sync-records";

const NOW = Date.UTC(2026, 11, 7, 12);
const ACCT = "acct-a";
const hlc = (n: number) => `${NOW.toString(36).padStart(10, "0")}.${n.toString(36).padStart(4, "0")}.i1`;
let n = 0;
const change = (kind: string, key: string, value: unknown): SyncChange => {
  const at = hlc(++n);
  const v = JSON.stringify(value);
  return { acct: ACCT, mirror: [{ kind, key, hlc: at, deleted: false, value: v, holds: "" }], outbox: [{ kind, key, hlc: at, payload: JSON.stringify({ v, d: false, h: "" }) }], state: [{ k: "clock", v: at }], now: NOW };
};

/**
 * Plan 348: each command that changes a per-sender or per-choice value takes the records layer's write for it and commits
 * it in its own transaction, only when it changed something (a mute already there, a full list, a rule already set push
 * nothing). The same in both stores.
 */
export function defineChoicesSyncConformance(fresh: () => Promise<MailStore>): void {
  describe("per-sender choices write their sync records with the change (plan 348)", () => {
    const queued = async (s: MailStore) => (await s.syncRecords.outbox.next(ACCT, 100)).map((e) => `${e.kind}:${e.key}`);

    it("mutes, Shows, person rules and dismissed offers: the record with the change, nothing when nothing changed", async () => {
      const s = await fresh();
      const key = "ana@shop.test";
      expect(await s.dated.mutes.add({ on: "sender", key, name: "Ana", at: NOW }, change("senderVis", key, { vis: "muted" }))).toBe("added");
      expect(await s.dated.mutes.add({ on: "sender", key, name: "Ana", at: NOW }, change("senderVis", key, { vis: "muted", again: true }))).toBe("already");
      expect(JSON.parse((await s.syncRecords.get(ACCT, "senderVis", key))!.value)).toEqual({ vis: "muted" });
      expect(await s.dated.mutes.remove("kind", "pay", change("mute", "pay", { on: false }))).toBeNull();
      expect(await s.syncRecords.get(ACCT, "mute", "pay")).toBeNull();
      // a Show ends the mute in the same command, and its record goes with it
      const shown = await s.today.shown.add({ id: "s1", email: "Ana@Shop.test", name: "Ana", at: NOW }, change("senderVis", key, { vis: "shown" }));
      expect(shown !== "full" && shown.added?.key).toBe(key);
      expect(JSON.parse((await s.syncRecords.get(ACCT, "senderVis", key))!.value)).toEqual({ vis: "shown" });
      expect((await s.today.shown.remove(key, "other-id", undefined, change("senderVis", key, { vis: "none" }))).removed).toBeNull();
      expect((await s.today.shown.remove(key, "s1", undefined, change("senderVis", key, { vis: "none" }))).removed?.key).toBe(key);
      const rule = { id: "r1", email: "bob@x.test", name: "Bob", person: true, at: NOW };
      expect(await s.facts.rules.set(rule, change("person", "bob@x.test", { rule: "person" }))).toMatchObject({ set: { key: "bob@x.test" } });
      expect(await s.facts.rules.set({ ...rule, id: "r2" }, change("person", "bob@x.test", { rule: "person", again: true }))).toMatchObject({ set: null });
      expect((await s.facts.rules.restore("bob@x.test", "nope", null, change("person", "bob@x.test", { rule: "none" }))).restored).toBe(false);
      expect(JSON.parse((await s.syncRecords.get(ACCT, "person", "bob@x.test"))!.value)).toEqual({ rule: "person" });
      expect((await s.facts.rules.remove("bob@x.test", undefined, change("person", "bob@x.test", { rule: "none" }))).removed?.id).toBe("r1");
      await s.learning.dismiss("from:news@x.test", NOW, change("offerDismissed", "from:news@x.test", { dismissed: true }));
      expect(await s.learning.dismissed()).toEqual([{ key: "from:news@x.test", at: NOW }]);
      expect(await queued(s)).toEqual(["senderVis:ana@shop.test", "person:bob@x.test", "offerDismissed:from:news@x.test"]);
    });

    it("a full list writes no record; a settings update writes its record, and none when it throws", async () => {
      const s = await fresh();
      for (let i = 0; i < DATED_MUTES_MAX; i++) expect(await s.dated.mutes.add({ on: "sender", key: `s${i}@x.test`, name: "", at: NOW + i })).toBe("added");
      expect(await s.dated.mutes.add({ on: "kind", key: "pay", name: "", at: NOW }, change("mute", "pay", { on: true }))).toBe("full");
      expect(await s.syncRecords.get(ACCT, "mute", "pay")).toBeNull();
      expect(await s.settings.update<string[], number>("list", [], (v) => ({ value: [...v, "a"], result: v.length + 1 }), change("notNewsletter", "a@x.test", { on: true }))).toBe(1);
      await expect(s.settings.update<string[], number>("list", [], () => { throw new Error("stale"); }, change("notNewsletter", "b@x.test", { on: true }))).rejects.toThrow("stale");
      expect(await s.settings.get("list", [])).toEqual(["a"]);
      expect(await queued(s)).toEqual(["notNewsletter:a@x.test"]);
    });
  });
}
