/**
 * Plan 320 §1.1, §1.3, §9: the call cache in AiService. Which clients share (Terno AI, background, declared by the
 * caller), a hit used without the model or the limiter, and each job's last look on a hit. Pro is faked at its seam;
 * Devices' way in is the in-memory object's.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAi, fakeTransport, type AiOptions, type DatedInput, type ModelTransport, type ProviderConfig } from "@terno/ai";
import type { AiCredential } from "@terno/cloud-protocol";
import { demoRegistry } from "@terno/mail";
import { deriveShareKeys } from "@terno/sync";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import type { ProAccess } from "./pro/types";
import { FakeCalls } from "./sync/testing/fake-calls";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
});

/** Pro on, with the user's yes: Terno AI runs every job */
class OnPro implements ProAccess {
  pro = true;
  isPro = () => this.pro;
  managedConsent = () => this.pro;
  relayOrigin = () => "http://127.0.0.1:9";
  sessionGeneration = () => 0;
  aiCredential = async (): Promise<AiCredential> => ({ token: `relay-credential-${"x".repeat(32)}`, expiresAt: Date.now() + 3_600_000 });
  pausedUntil = () => null;
  noteHint(): void {}
  notePaused(): void {}
  onChange(): () => void {
    return () => {};
  }
}

const input: DatedInput = {
  text: "Your electricity bill is due 2026-03-20. Thanks for being a customer.",
  subject: "Your March bill",
  from: { name: "City Power", automated: true },
  reader: { name: "Nora Quill", addressed: "to" },
  to: ["Nora Quill"],
  cc: [],
  receivedAt: "Monday, 2 March 2026, 11:00",
  zone: "America/New_York",
  open: [],
  language: "en",
};

async function start(o: { pro?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "terno-ai-share-"));
  const built: AiOptions[] = [];
  const optionsOf = new Map<unknown, AiOptions>();
  /** what reached the model, through the limiter */
  const asked: string[] = [];
  const backend = new Backend({
    dbPath: join(dir, "u.db"),
    version: "t",
    cipher: plaintextCipher,
    providers: demoRegistry,
    autoSync: false,
    proAccess: Object.assign(new OnPro(), { pro: o.pro ?? true }),
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    aiFactory: (config: ProviderConfig, options: AiOptions) => {
      built.push(options);
      const inner = fakeTransport();
      const counted: ModelTransport = { complete: (req) => (asked.push(req.output), inner.complete(req)) };
      const ai = createAi(config, { ...options, transport: counted });
      optionsOf.set(ai, options);
      return ai;
    },
  });
  await backend.store.ready;
  cleanups.push(async () => {
    await backend.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  const calls = new FakeCalls();
  const keys = await deriveShareKeys(new Uint8Array(32).fill(3));
  const access = vi.spyOn(backend.devices, "aiShare").mockImplementation(async () => ({ acct: "acct_12345678", transport: calls.transport("inst_aaaaaaaa"), keys, epoch: 1, stopped: new AbortController().signal, refused: () => {} }));
  return { backend, built, optionsOf, asked, calls, access };
}

describe("plan 320 §1.1: which clients share", () => {
  it("only Terno AI's background clients whose caller declared it; a person's never; the user's own key never", async () => {
    const t = await start();
    await t.backend.aiService.forTask("dated", { foreground: false, share: true });
    expect(t.built.at(-1)!.share).toBeDefined();
    for (const o of [{ foreground: false }, { foreground: true, share: true }]) {
      await t.backend.aiService.forTask("summary", o);
      expect(t.built.at(-1)!.share, JSON.stringify(o)).toBeUndefined();
    }
    // the cached clients keep the two apart
    const shared = await t.backend.aiService.forTask("followup", { foreground: false, share: true });
    expect(await t.backend.aiService.forTask("followup", { foreground: false })).not.toBe(shared);

    const own = await start({ pro: false });
    await own.backend.aiService.forTask("dated", { foreground: false, share: true }).catch(() => null);
    expect(own.built.every((b) => b.share === undefined)).toBe(true);
  });
});

describe("plan 320 §1.3: a hit in AiService", () => {
  it("the first device asks the model and stores the answer; the same request again is a hit: no model, no limiter permit", async () => {
    const t = await start();
    const ai = await t.backend.aiService.forTask("dated", { foreground: false, share: true });
    const first = await ai.readDates(input);
    expect(t.asked).toHaveLength(1);
    await vi.waitFor(() => expect([...t.calls.rows.values()].map((r) => r.state)).toEqual(["stored"]));
    const usage = await t.backend.store.settings.get("ai:usage:managed", null);
    expect(await ai.readDates(input)).toEqual(first);
    expect(t.asked).toHaveLength(1);
    // nothing reserved or spent for the hit
    expect(await t.backend.store.settings.get("ai:usage:managed", null)).toEqual(usage);
    expect(t.calls.routes()).toEqual(["calls/claim", "calls/put", "calls/claim"]);
  });

  it("Clear AI data says whether the shared answers went (A8): one the object can't take now is kept for the account and sent when sharing settles", async () => {
    const t = await start();
    const clear = () => t.backend.server.invoke("ai.summaries.clear", {}, { clientId: "r", origin: "renderer" });
    t.calls.refuse.set("clear", { kind: "unreachable" });
    expect(await clear()).toEqual({ ok: true, shared: "pending" });
    expect(await t.backend.store.syncRecords.state.get("acct_12345678", "calls:clearPending")).toBe("1");
    t.calls.refuse.delete("clear");
    await t.backend.callShare.resume();
    expect(await t.backend.store.syncRecords.state.get("acct_12345678", "calls:clearPending")).toBeNull();
    expect(await clear()).toEqual({ ok: true, shared: "cleared" });
    t.access.mockResolvedValue(null);
    expect(await clear()).toEqual({ ok: true });
  });

  it("not paired, the switch off or not Pro (Devices gives no way in): nothing is asked of the object", async () => {
    const t = await start();
    t.access.mockResolvedValue(null);
    const ai = await t.backend.aiService.forTask("dated", { foreground: false, share: true });
    await ai.readDates(input);
    expect(t.asked).toHaveLength(1);
    expect(t.calls.sent).toEqual([]);
  });

  it("each job's last look: the dated reader's and the words' for dated, the digest's, the follow-ups'; a summary's never runs Reply ready's", async () => {
    const t = await start();
    const b = t.backend;
    const looks = { dated: vi.spyOn(b.dated, "holdingUp"), words: vi.spyOn(b.words.worker, "holdingUp"), digest: vi.spyOn(b.today, "holdingUp"), followup: vi.spyOn(b.followups, "holdingUp"), reply: vi.spyOn(b.replies, "holdingUp") };
    const mayApply = async (job: "dated" | "digest" | "followup" | "summary", signal?: AbortSignal) => {
      return t.optionsOf.get(await b.aiService.forTask(job, { foreground: false, share: true }))!.share!.mayApply(signal);
    };
    expect(await mayApply("summary")).toBe(true);
    expect(looks.reply).not.toHaveBeenCalled();
    expect(looks.dated).not.toHaveBeenCalled();
    expect(await mayApply("dated")).toBe(true);
    expect(looks.dated).toHaveBeenCalledOnce();
    expect(looks.words).toHaveBeenCalledOnce();
    await mayApply("digest");
    expect(looks.digest).toHaveBeenCalledOnce();
    await mayApply("followup");
    expect(looks.followup).toHaveBeenCalledOnce();
    expect(looks.reply).not.toHaveBeenCalled();
    // a look that stopped the call (the source went to Spam meanwhile) refuses it
    const stop = new AbortController();
    looks.dated.mockImplementationOnce(async () => stop.abort());
    expect(await mayApply("dated", stop.signal)).toBe(false);
  });
});
