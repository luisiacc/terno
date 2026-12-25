/**
 * Plan 68 (Codex R17): a provider's catalog of 10,000 folders, names of 225 characters sharing a long prefix, becomes
 * the folder list within a small part of a frame on the backend's loop (no sort there: the sidebar draws by name).
 */
import { FOLDER_NAME_MAX } from "@terno/core";
import { expect, it } from "vitest";
import { labelFolders } from "./gmail-api";
import { addAll, customFolders, journalUnion, mailboxIds, partitionKnown, reconcileMessages, sortForgotten, storedIds } from "./imap";

const prefix = "Proyectos y clientes de la oficina central — ".repeat(5);
const name = (i: number) => `${prefix}${String((i * 7919) % 10_000).padStart(5, "0")}`.slice(-FOLDER_NAME_MAX);
const best = (fn: () => unknown) => {
  fn();
  const runs = [0, 1, 2].map(() => {
    const t0 = performance.now();
    fn();
    return performance.now() - t0;
  });
  return Math.min(...runs);
};

it("Gmail: 10,000 long labels in under 8 ms", () => {
  const labels = Array.from({ length: 10_000 }, (_, i) => ({ id: `Label_${i}`, name: name(i), type: "user" }));
  expect(labelFolders(labels)).toHaveLength(10_000);
  expect(best(() => labelFolders(labels))).toBeLessThan(8);
});

it("IMAP: 10,000 long folders in under 8 ms", () => {
  type Listed = Parameters<typeof customFolders>[0][number];
  const list = Array.from({ length: 10_000 }, (_, i) => ({ path: name(i), name: name(i), delimiter: "/", flags: new Set<string>(), listed: true, subscribed: true }) as unknown as Listed);
  expect(customFolders(list, {})).toHaveLength(10_000);
  expect(best(() => customFolders(list, {}))).toBeLessThan(8);
});

it("Codex R33: 50,000 copies just written are looked up again without holding the loop a frame", async () => {
  const keys = Array.from({ length: 50_000 }, (_, i) => `nomid:key#A:1:${i}`);
  const rows = new Map(keys.map((k, i) => [k, { id: i + 1 }]));
  // a synchronous store behind a resolved promise (as SQLite's is): no turn of its own
  const lookup = async (key: string) => {
    let spin = 0;
    for (let j = 0; j < 3000; j++) spin += j;
    return spin >= 0 ? rows.get(key) : undefined;
  };
  const stall = async () => {
    let last = performance.now();
    let worst = 0;
    const tick = setInterval(() => {
      const now = performance.now();
      worst = Math.max(worst, now - last);
      last = now;
    }, 1);
    const ids = await storedIds(keys, lookup);
    clearInterval(tick);
    worst = Math.max(worst, performance.now() - last);
    expect(ids).toHaveLength(50_000);
    return worst;
  };
  await stall();
  expect(Math.min(await stall(), await stall(), await stall())).toBeLessThan(16);
});

it("Codex R42: a reset's 500,000 ids gathered into its sets without holding the loop a frame", async () => {
  const located = Array.from({ length: 500_000 }, (_, i) => i + 1);
  const pending = Array.from({ length: 200_000 }, (_, i) => 2 * i + 1);
  const stall = async () => {
    let last = performance.now();
    let worst = 0;
    const tick = setInterval(() => {
      const now = performance.now();
      worst = Math.max(worst, now - last);
      last = now;
    }, 1);
    const ids = new Set<number>();
    await addAll(ids, pending);
    await addAll(ids, located);
    const journaled = new Set<number>();
    await addAll(journaled, pending);
    await addAll(journaled, ids);
    clearInterval(tick);
    worst = Math.max(worst, performance.now() - last);
    expect(ids.size).toBe(500_000);
    expect(journaled.size).toBe(500_000);
    return worst;
  };
  await stall();
  expect(Math.min(await stall(), await stall(), await stall())).toBeLessThan(16);
});

it("Codex R44: a big expunge's 500,000 ids journaled onto 200,000 without holding the loop a frame", async () => {
  const journaled = Array.from({ length: 200_000 }, (_, i) => 2 * i + 1);
  const ids = Array.from({ length: 500_000 }, (_, i) => i + 1);
  const stall = async () => {
    let last = performance.now();
    let worst = 0;
    const tick = setInterval(() => {
      const now = performance.now();
      worst = Math.max(worst, now - last);
      last = now;
    }, 1);
    const next = await journalUnion(journaled, ids);
    clearInterval(tick);
    worst = Math.max(worst, performance.now() - last);
    expect(next).toHaveLength(500_000);
    return worst;
  };
  await stall();
  expect(Math.min(await stall(), await stall(), await stall())).toBeLessThan(16);
  expect(await journalUnion([1, 2], [2, 1])).toBeNull();
});

it("Codex R46: 10,000 IMAP folders nested twenty levels deep under shared groups within a frame (most of it the 210,000 names drawn)", () => {
  type Listed = Parameters<typeof customFolders>[0][number];
  const levels = Array.from({ length: 20 }, (_, i) => `Nivel ${String(i).padStart(2, "0")} de la jerarquía común`);
  const parents = levels.join("/");
  // the twenty shared levels are groups (\Noselect), each kept: something real is under it
  const groups = levels.map((_, i) => ({ path: levels.slice(0, i + 1).join("/"), name: levels[i]!, delimiter: "/", flags: new Set(["\\Noselect"]), listed: true, subscribed: true }) as unknown as Listed);
  const leaves = Array.from({ length: 9_980 }, (_, i) => ({ path: `${parents}/Hoja ${i}`, name: `Hoja ${i}`, delimiter: "/", flags: new Set<string>(), listed: true, subscribed: true }) as unknown as Listed);
  const list = [...groups, ...leaves];
  const out = customFolders(list, {});
  expect(out).toHaveLength(10_000);
  expect(out.filter((f) => !f.selectable)).toHaveLength(20);
  expect(best(() => customFolders(list, {}))).toBeLessThan(16);
});

it("Codex R46: a sweep's 500,000 stored locations split against the server's without holding the loop a frame", async () => {
  const known = Array.from({ length: 500_000 }, (_, i) => ({ uid: i + 1, message_id: i + 1, flags: "[]" }));
  const server = new Set(Array.from({ length: 250_000 }, (_, i) => 2 * i + 1));
  const stall = async () => {
    let last = performance.now();
    let worst = 0;
    const tick = setInterval(() => {
      const now = performance.now();
      worst = Math.max(worst, now - last);
      last = now;
    }, 1);
    const r = await partitionKnown(known, server);
    clearInterval(tick);
    worst = Math.max(worst, performance.now() - last);
    expect(r.gone).toHaveLength(250_000);
    expect(r.stillThere).toHaveLength(250_000);
    expect(r.byUid.size).toBe(500_000);
    return worst;
  };
  await stall();
  expect(Math.min(await stall(), await stall(), await stall())).toBeLessThan(16);
});

it("Codex R49: reconciling 50,000 messages (a renamed folder's) never holds the loop a frame", async () => {
  const ids = Array.from({ length: 50_000 }, (_, i) => i + 1);
  // synchronous stores behind resolved promises (as SQLite's are), a chunk of 500 costing what its reads do
  const spin = (n: number) => {
    let x = 0;
    for (let j = 0; j < n; j++) x += j;
    return x >= 0;
  };
  const deps = {
    of: async (chunk: number[]) => (spin(300_000) ? chunk.map((id) => ({ message_id: id, mailbox: "A", flags: "[]" })) : []),
    providerIds: async (chunk: number[]) => new Map(chunk.map((id) => [id, `k${id}`] as const)),
    state: () => ({ isRead: false }) as never,
    updateFlags: async () => void spin(200_000),
    removeMessages: async () => {},
  };
  const stall = async () => {
    let last = performance.now();
    let worst = 0;
    const tick = setInterval(() => {
      const now = performance.now();
      worst = Math.max(worst, now - last);
      last = now;
    }, 1);
    await reconcileMessages(ids, deps);
    clearInterval(tick);
    return Math.max(worst, performance.now() - last);
  };
  await stall();
  expect(Math.min(await stall(), await stall(), await stall())).toBeLessThan(16);
});

it("Codex R52: the sync cursor at its largest (every journal full) is written and read back within a frame", () => {
  const ids = (n: number, from: number) => Array.from({ length: n }, (_, i) => from + i);
  const cursor = { mailboxes: { INBOX: { uidvalidity: 1, uidnext: 2 } }, unlocated: ids(200_000, 1), orphans: ids(100_000, 300_000), resetPending: { A: ids(100_000, 500_000), B: ids(100_000, 700_000) }, overflow: true };
  expect(best(() => JSON.parse(JSON.stringify(cursor)))).toBeLessThan(16);
});

it("Codex code review round 11 #4: a deleted folder's million places gathered and sorted out without holding the loop past the slicer's budget", async () => {
  const N = 1_000_000;
  // the store's pages of places, by uid, as SQLite's and IndexedDB's are read
  const locations = {
    inMailbox: async () => [] as { message_id: number }[],
    inMailboxPage: async (_m: string, _v: number, after: number, limit: number) => Array.from({ length: Math.max(0, Math.min(limit, N - after)) }, (_, i) => ({ message_id: after + i + 1, uid: after + i + 1 })),
  };
  // a third placed elsewhere too, a few held or local: most are removed, the rest's places just go
  const read = {
    unresolved: async (chunk: readonly number[]) => chunk.filter((id) => id % 97 === 0),
    of: async (chunk: readonly number[]) => chunk.map((id) => ({ message_id: id, mailbox: id % 3 === 0 ? "Other" : "Work" })),
    providerIds: async (chunk: readonly number[]) => new Map(chunk.map((id) => [id, id % 101 === 0 ? `local:${id}` : `k${id}`] as const)),
  };
  let sorted: Awaited<ReturnType<typeof sortForgotten>> | null = null;
  const stall = async () => {
    let last = performance.now();
    let worst = 0;
    const tick = setInterval(() => {
      const now = performance.now();
      worst = Math.max(worst, now - last);
      last = now;
    }, 1);
    const ids = await mailboxIds(locations, "Work", 7);
    sorted = await sortForgotten(ids, "Work", (id) => id % 2 === 0, read);
    clearInterval(tick);
    return Math.max(worst, performance.now() - last);
  };
  await stall();
  const { only, kept, rest } = sorted!;
  expect(only.length + kept.length + rest.length).toBe(N);
  expect(rest[0]).toBe(3);
  expect(kept[0]).toBe(2);
  expect(only[0]).toBe(1);
  expect(Math.min(await stall(), await stall())).toBeLessThan(16);
}, 120_000);
