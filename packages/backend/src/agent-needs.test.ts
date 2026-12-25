/** Plan 299 through the real backend: what `needs_you` gives an agent, and what it leaves out. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { setSetting, sqlDb } from "@terno/db";
import { demoRegistry } from "@terno/mail";
import { msg, threadOf } from "@terno/store/conformance";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";

const NOW = new Date(2026, 10, 5, 9).getTime();
const DAY = 86_400_000;
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function setup(o: { provider?: "fake" | "none"; followups?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "terno-needs-"));
  const backend = new Backend({ dbPath: join(dir, "a.db"), version: "t", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, demoAi: true, now: () => NOW });
  await backend.store.ready;
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "r", origin: "renderer" });
  const client = new RpcClient(c);
  const [ac, as] = createMemoryTransportPair();
  backend.connect(as, { clientId: "agent", origin: "mcp" });
  const agent = new RpcClient(ac);
  const { account } = await backend.store.accounts.create({ kind: "gmail", email: "me@terno.test", displayName: "Me", color: "brown", now: 0 });
  if (o.provider !== "none") await client.call("settings.update", { ai: { provider: "fake", model: "demo" } });
  if (o.followups) await client.call("settings.update", { followups: { enabled: true } });
  cleanups.push(async () => {
    await backend.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  const raw = (backend.store as unknown as { db: { run(sql: string, ...a: unknown[]): unknown } }).db;
  let seq = 0;
  const me = { name: "Me", email: account.email };
  const from = async (name: string, email: string, waiting = true) => {
    const id = `m-${seq++}`;
    await backend.store.sync.ingest([msg({ accountId: account.id, date: NOW - DAY + seq, from: { name, email }, to: [me], subject: `From ${name}`, providerMsgId: id })], { applyFilters: false, now: NOW, classifier: null });
    const thread = await threadOf(backend.store, id);
    raw.run("UPDATE threads SET waiting_since = ?, has_sent = ? WHERE id = ?", waiting ? NOW - DAY + seq : null, waiting ? 1 : 0, thread);
    return thread;
  };
  const followup = (thread: number, kind: "awaiting" | "theirs", text: string, who: string, o: { due: number; dated?: boolean; state?: "open" | "due" }) =>
    raw.run(
      "INSERT INTO followups (thread_id, message_id, item, kind, text, person_name, person_email, sent_at, due_at, dated, state, created_at) VALUES (?, (SELECT id FROM messages WHERE thread_id = ? LIMIT 1), 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      thread, thread, kind, text, who, `${who.toLowerCase()}@needs.test`, NOW - 3 * DAY, o.due, o.dated ? 1 : 0, o.state ?? "open", NOW - 3 * DAY,
    );
  return { backend, client, agent, raw, from, followup };
}

describe("plan 299: what needs the user, for an agent", () => {
  it("conversations waiting on the user, the replies they wait for and what they're owed, Trash and Spam left out", async () => {
    const { agent, raw, from, followup } = await setup({ followups: true });
    const ana = await from("Ana", "ana@needs.test");
    const cara = await from("Cara", "cara@needs.test", false);
    followup(cara, "awaiting", "the signed contract", "Cara", { due: NOW + DAY });
    const dan = await from("Dan", "dan@needs.test", false);
    followup(dan, "theirs", "send the invoice by Monday", "Dan", { due: NOW - DAY, dated: true, state: "due" });
    const binned = await from("Eve", "eve@needs.test", false);
    followup(binned, "awaiting", "the keys", "Eve", { due: NOW + DAY });
    raw.run("UPDATE threads SET in_trash = 1, in_inbox = 0 WHERE id = ?", binned);
    const needs = await agent.call("agents.needsYou", {});
    expect(needs).toMatchObject({ whatMatters: true, followups: true });
    expect(needs.items.find((i) => i.threadId === ana)).toMatchObject({ kind: "needsReply", who: { email: "ana@needs.test" }, late: false });
    expect(needs.items.find((i) => i.threadId === cara)).toMatchObject({ kind: "awaitingReply", what: "the signed contract", who: { name: "Cara" }, dueAt: null, late: false });
    expect(needs.items.find((i) => i.threadId === dan)).toMatchObject({ kind: "theyOwe", what: "send the invoice by Monday", dueAt: NOW - DAY, late: true });
    expect(needs.items.some((i) => i.threadId === binned)).toBe(false);
  });

  it("says What matters and the follow-ups are off rather than answering an empty list as if nothing needed the user", async () => {
    const { agent, from, followup } = await setup({ provider: "none", followups: true });
    const cara = await from("Cara", "cara@needs.test", false);
    followup(cara, "awaiting", "the signed contract", "Cara", { due: NOW + DAY });
    expect(await agent.call("agents.needsYou", {})).toEqual({ whatMatters: false, followups: false, items: [] });
  });

  it("plan 559: checks followups without extra secret lookups, honors hideAi after agentItems(), and preserves strict boolean semantics", async () => {
    const { backend, agent, from, followup } = await setup({ provider: "none" });
    const db = sqlDb(backend.store);
    setSetting(db, "app", {
      localMailVersion: 1,
      ai: { provider: "fake", profiles: { fake: { model: "demo" } } },
      followups: { enabled: true, enabledAt: null, nudgeAfterDays: 3 },
    });
    const cara = await from("Cara", "cara@needs.test", false);
    followup(cara, "awaiting", "the signed contract", "Cara", { due: NOW + DAY });

    const secretNames: string[] = [];
    const origHas = backend.store.secrets.has.bind(backend.store.secrets);
    const sHas = vi.spyOn(backend.store.secrets, "has").mockImplementation((n) => {
      secretNames.push(n);
      return origHas(n);
    });
    const shown = await agent.call("agents.needsYou", {});
    sHas.mockRestore();
    expect(shown).toMatchObject({ whatMatters: true, followups: true });
    expect(shown.items.some((i) => i.threadId === cara)).toBe(true);
    // only today.agentItems() reads provider secrets (4 distinct names); agentNeeds' followups flag reads none
    expect(secretNames).toEqual(["ai:fake:apiKey", "ai:anthropic:apiKey", "ai:openai:apiKey", "ai:jev:apiKey"]);

    // Codex review #6: exercise agent-needs.ts's own readFeatureFlags with hideAi: true after today.agentItems() returns non-null
    const origAgentItems = backend.today.agentItems.bind(backend.today);
    const spyItems = vi.spyOn(backend.today, "agentItems").mockImplementationOnce(async () => {
      const items = await origAgentItems();
      setSetting(db, "app", {
        localMailVersion: 1,
        ai: { provider: "fake", profiles: { fake: { model: "demo" } } },
        followups: { enabled: true, enabledAt: null, nudgeAfterDays: 3 },
        hideAi: true,
      });
      return items;
    });
    const hiddenMidCall = await agent.call("agents.needsYou", {});
    spyItems.mockRestore();
    expect(hiddenMidCall).toEqual({ whatMatters: true, followups: false, items: [] });

    // Codex review #4: malformed followups values stay strictly boolean false
    for (const malformed of [null, { enabled: "false" }, {}]) {
      setSetting(db, "app", {
        localMailVersion: 1,
        ai: { provider: "fake", profiles: { fake: { model: "demo" } } },
        followups: malformed,
      });
      const res = await agent.call("agents.needsYou", {});
      expect(res.followups).toBe(false);
      expect(res.items).toEqual([]);
    }
  });
});
