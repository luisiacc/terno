/**
 * The service over a scripted source (plan 18): a commit carrying thousands
 * of new people is applied in slices, with merges and caps inside (Codex
 * review: it was applied in one go, the delta growing far past its
 * threshold).
 */
import { describe, expect, it } from "vitest";
import type { AutocompleteSource, ContactBatch, ContactMessage } from "../autocomplete-source";
import type { Revision } from "../search";
import { Autocomplete } from "./service";

const rev = (seq: number): Revision => ({ epoch: "e", seq });

function source(batch: () => ContactMessage[]): AutocompleteSource & { commit(): void } {
  let head = 0;
  return {
    snapshotBase: null,
    identity: "scripted",
    head: async () => rev(head),
    changes: async (after, through): Promise<ContactBatch[]> => (through.seq > after.seq ? [{ from: after, to: through, messages: batch(), removed: [], spamSenders: [] }] : []),
    beginBuild: async () => ({ from: rev(head), messages: async function* () {}, release: async () => {} }),
    sentTexts: async () => [],
    commit: () => void head++,
  };
}

describe("the service", () => {
  it("applies a commit of 12,000 new people in slices, the delta near its threshold", async () => {
    const people: ContactMessage[] = Array.from({ length: 12_000 }, (_, i) => ({ id: i + 1, accountId: 1, date: Date.UTC(2026, 0, 1), sent: false, spam: false, draft: false, trash: false, from: { name: `Person ${i} Surname${i}`, email: `p${i}.someone@x${i % 50}.io` }, to: [], cc: [], bcc: [] }));
    const src = source(() => people);
    let maxDelta = 0;
    const ac = new Autocomplete({
      source: src,
      settleMs: 0,
      platform: {
        yield: async () => {
          maxDelta = Math.max(maxDelta, (ac as unknown as { contacts: { deltaSize: number } | null }).contacts?.deltaSize ?? 0);
          await new Promise((r) => setTimeout(r, 0));
        },
      },
    });
    await ac.warm();
    src.commit();
    ac.notify();
    await ac.idle();
    expect(ac.suggestRecipients("person 11999").items).toHaveLength(1);
    // without slicing: one stretch for all 12,000 and a delta of ~60,000 tokens
    expect(maxDelta).toBeLessThan(4096 + 64 * 8);
    await ac.close();
  });

  it("holds the contact cap while it applies such a commit, not only after (codex review, round 2)", async () => {
    const people: ContactMessage[] = Array.from({ length: 12_000 }, (_, i) => ({ id: i + 1, accountId: 1, date: Date.UTC(2026, 0, 1) + i, sent: false, spam: false, draft: false, trash: false, from: { name: `Person ${i}`, email: `p${i}@x${i % 50}.io` }, to: [], cc: [], bcc: [] }));
    const src = source(() => people);
    let maxSize = 0;
    const ac = new Autocomplete({
      source: src,
      settleMs: 0,
      contactCaps: { maxContacts: 1000, maxBytes: 64 * 1024 * 1024 },
      platform: {
        yield: async () => {
          maxSize = Math.max(maxSize, (ac as unknown as { contacts: { size: number } | null }).contacts?.size ?? 0);
          await new Promise((r) => setTimeout(r, 0));
        },
      },
    });
    await ac.warm();
    src.commit();
    ac.notify();
    await ac.idle();
    expect(maxSize).toBeLessThanOrEqual(1000 + 64);
    await ac.close();
  });

  it("plan 316: recipients don't wait for an earlier version's ghost text snapshot to go, but idle, reset and close do (codex review)", async () => {
    let finish!: () => void;
    const removing = new Promise<void>((r) => (finish = r));
    const removed: string[] = [];
    const files = {
      read: async () => null,
      replace: async () => {},
      remove: async (path: string) => {
        if (path.endsWith(".phrases")) await removing;
        removed.push(path);
      },
    };
    const ac = new Autocomplete({ source: { ...source(() => []), snapshotBase: "/mail" }, settleMs: 0, platform: { yield: async () => new Promise((r) => setTimeout(r, 0)), files } });
    await ac.warm();
    expect(ac.suggestRecipients("a").ready).toBe(true);
    let settled = 0;
    const idling = ac.idle().then(() => settled++);
    const closing = ac.close().then(() => settled++);
    await new Promise((r) => setTimeout(r, 20));
    expect(settled, "neither comes back before the old snapshot is gone").toBe(0);
    finish();
    await Promise.all([idling, closing]);
    expect(removed).toContain("/mail.phrases");
    expect(settled).toBe(2);
  });

  it("reset() removes snapshots and resolves instead of hanging once the background loop enters disabled", async () => {
    const removed: string[] = [];
    const files = {
      read: async () => null,
      replace: async () => {},
      remove: async (path: string) => void removed.push(path),
    };
    const failing: AutocompleteSource = {
      ...source(() => []),
      snapshotBase: "/mail",
      beginBuild: async () => {
        throw new Error("boom");
      },
    };
    const ac = new Autocomplete({ source: failing, settleMs: 0, platform: { yield: async () => new Promise((r) => setTimeout(r, 0)), files } });
    await ac.warm();
    expect(ac.gaveUp).toBe(true);
    await ac.reset();
    expect(removed).toContain("/mail.contacts");
    expect(removed).toContain("/mail.phrases");
    await ac.close();
  });

  it("reset() queued while the fourth failing build is in flight resolves when the loop disables", async () => {
    let attempts = 0;
    let rejectFourth!: (err: Error) => void;
    let fourthStarted!: () => void;
    const fourthReady = new Promise<void>((r) => (fourthStarted = r));
    const removed: string[] = [];
    const files = {
      read: async () => null,
      replace: async () => {},
      remove: async (path: string) => void removed.push(path),
    };
    const failing: AutocompleteSource = {
      ...source(() => []),
      snapshotBase: "/mail",
      beginBuild: async () => {
        attempts++;
        if (attempts < 4) throw new Error(`boom ${attempts}`);
        fourthStarted();
        return await new Promise<never>((_res, rej) => (rejectFourth = rej));
      },
    };
    const ac = new Autocomplete({ source: failing, settleMs: 0, platform: { yield: async () => new Promise((r) => setTimeout(r, 0)), files } });
    const warming = ac.warm();
    await fourthReady;
    const resetting = ac.reset();
    rejectFourth(new Error("boom 4"));
    await Promise.all([warming, resetting]);
    expect(ac.gaveUp).toBe(true);
    expect(removed).toContain("/mail.contacts");
    expect(removed).toContain("/mail.phrases");
    await ac.close();
  });
});
