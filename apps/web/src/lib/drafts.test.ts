/**
 * The draft write lifecycle against a fake backend and fake timers: when
 * saves go out, what an answer applies to, revisions, errors and retries,
 * and what send/discard/flush wait for.
 */
import type { Draft } from "@terno/core/rpc";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/rpc/connection", () => ({ client: { call: () => Promise.reject(new Error("not in tests")) } }));

const { attachBody, bodyCheckpoint, copyDraft, createDraft, createDraftWithReceipt, draftsSaved, discardDraft, dropRemovedDrafts, draftForSend, draftSenderLocked, editDraft, fieldsOf, flushDraft, forgetDraft, fromServer, loadDrafts, markDraftMissing, materialize, recipients, restoreDiscarded, retainedBodyState, resumeDraft, retryDraft, setDraftChecks, setDraftUi, sendBody, sendHtml, setDraftTransport, threadDraftKey, useDrafts, validBodyCheckpoint, validRecipients } = await import("./drafts");
const { convertFields, newFields, replyFields } = await import("./compose-fields");

interface Pending {
  method: string;
  params: Record<string, unknown>;
  resolve(v: unknown): void;
  reject(e: unknown): void;
}
let calls: Pending[];
let stored: Map<number, Draft>;
let nextId: number;

/** Answers the oldest call as a real backend would. */
async function answer(ok = true) {
  const c = calls.shift()!;
  if (!ok) c.reject(new Error("disco lleno"));
  else if (c.method === "drafts.delete") {
    stored.delete(c.params.id as number);
    c.resolve({ ok: true });
  } else {
    const p = c.params as { id?: number; baseRevision?: number; bodyText: string };
    const prev = p.id !== undefined ? stored.get(p.id) : undefined;
    if (p.id !== undefined && !prev) c.resolve(null);
    else {
      const replace = prev && (p.baseRevision === undefined || p.baseRevision === prev.revision);
      const d = { ...(p as unknown as Draft), id: replace ? prev!.id : nextId++, revision: replace ? prev!.revision + 1 : 1, generation: replace ? prev!.generation : "synthetic-generation" } as Draft;
      stored.set(d.id, d);
      c.resolve(d);
    }
  }
  await vi.advanceTimersByTimeAsync(0);
}

const draft = () => createDraft({ ...newFields(1), toText: "Ana <ana@example.com>" });
const state = (key: string) => useDrafts.getState().drafts[key]!;

beforeEach(() => {
  vi.useFakeTimers();
  calls = [];
  stored = new Map();
  nextId = 10;
  useDrafts.setState({ drafts: {} });
  setDraftTransport((method, params) => new Promise((resolve, reject) => calls.push({ method, params: params as Record<string, unknown>, resolve, reject })), () => Date.now());
});
afterEach(() => vi.useRealTimers());

describe("the draft writer", () => {
  it.each([undefined, false, true])("normalizes fresh source visibility before the first ACK (%s)", async (visible) => {
    const k = createDraft({ ...newFields(1), showSourceContext: visible });
    expect(state(k).showSourceContext).toBe(visible ?? false);
    expect(state(k).replyContext).toBeNull();
    await vi.advanceTimersByTimeAsync(1000); expect(calls).toHaveLength(0);
  });
  it.each([false, true])("copy ACK normalizes current context without replacing newer fields (new context %s)", async (changedContext) => {
    const k = draft(); editDraft(k, { threadId: 99, mode: "reply", inReplyToMessageId: 2, bodyText: "old" }); markDraftMissing(k);
    const copying = copyDraft(k); const pending = calls.shift()!;
    editDraft(k, { bodyText: "latest", toText: "exact unfinished@", ...(changedContext ? { threadId: 77, inReplyToMessageId: 3 } : {}) });
    const version = state(k).bodyVersion;
    pending.resolve({ ...pending.params, id: 50, generation: "copy", revision: 1, threadId: 1, inReplyToMessageId: 2 });
    await copying;
    expect(state(k)).toMatchObject({ key: k, bodyText: "latest", bodyVersion: version, toText: "exact unfinished@", threadId: changedContext ? 77 : 1, inReplyToMessageId: changedContext ? 3 : 2 });
    await answer();
  });
  it("keeps the sender fixed while editing a follow-up without locking ordinary drafts", () => {
    const { key, created } = createDraftWithReceipt({ ...newFields(1), mode: "reply", threadId: 7 }, true);
    expect(state(key)).toBe(created);
    expect(created.followup).toBe(true);
    expect(editDraft(key, { accountId: 2 })).toBe(false);
    expect(editDraft(key, { subject: "Checking in" })).toBe(true);
    expect(state(key).accountId).toBe(1);
    expect(fieldsOf(state(key))).not.toHaveProperty("followup");
    expect(editDraft(draft(), { accountId: 2 })).toBe(true);
  });
  it.each(["account", "assets", "unknown", "earlier unknown"] as const)("removal during copy releases only confirmed obsolete ownership: %s", async (outcome) => {
    const k = draft();
    editDraft(k, { bodyText: "exact work", ccText: "unfinished@", attachments: [{ assetId: "asset", filename: "x", mime: "text/plain", size: 0 }] });
    await vi.advanceTimersByTimeAsync(800); await answer();
    stored.delete(state(k).id!); editDraft(k, { subject: "latest" });
    await vi.advanceTimersByTimeAsync(800); await answer();
    if (outcome === "earlier unknown") {
      const first = copyDraft(k); calls.shift()!.reject(new Error("timeout")); await first;
    }
    const copying = copyDraft(k);
    editDraft(k, { attachments: [] });
    expect(draftSenderLocked(state(k))).toBe(true);
    calls.shift()!.reject(outcome === "unknown" ? new Error("timeout") : { code: "NOT_FOUND", details: { reason: outcome === "earlier unknown" ? "account" : outcome } });
    await copying;
    const uncertain = outcome === "unknown" || outcome === "earlier unknown";
    expect(draftSenderLocked(state(k))).toBe(uncertain);
    editDraft(k, { accountId: 2 });
    expect(state(k)).toMatchObject({ accountId: uncertain ? 1 : 2, bodyText: "exact work", ccText: "unfinished@", subject: "latest", attachments: [] });
    if (!uncertain) {
      const repaired = copyDraft(k); await answer(); await repaired;
      expect(state(k)).toMatchObject({ status: "saved", recovery: undefined, accountId: 2, bodyText: "exact work", ccText: "unfinished@" });
    }
  });
  it("keeps From locked if an attached save is in flight or the removal fails, until an empty revision is acknowledged", async () => {
    const key = draft();
    const ref = { assetId: "asset", filename: "x", mime: "text/plain", size: 0 };
    editDraft(key, { attachments: [ref] });
    await vi.advanceTimersByTimeAsync(800);
    editDraft(key, { attachments: [] });
    editDraft(key, { accountId: 2 });
    expect(state(key).accountId).toBe(1);
    await answer(); // Attached revision acknowledged, empty revision starts saving.
    expect(draftSenderLocked(state(key))).toBe(true);
    await answer(false);
    editDraft(key, { accountId: 2 });
    expect(state(key).accountId).toBe(1);
    retryDraft(key); await answer();
    expect(draftSenderLocked(state(key))).toBe(false);
    editDraft(key, { accountId: 2 });
    expect(state(key).accountId).toBe(2);
  });
  it("a draft Terno only prefilled is never saved; the first edit saves 800 ms after typing stops", async () => {
    const k = draft();
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls).toHaveLength(0);
    editDraft(k, { bodyText: "H" });
    await vi.advanceTimersByTimeAsync(500);
    editDraft(k, { bodyText: "Ho" });
    await vi.advanceTimersByTimeAsync(799);
    expect(calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.params.bodyText).toBe("Ho");
    expect(state(k).status).toBe("saving");
    await answer();
    expect(state(k)).toMatchObject({ status: "saved", id: 10, revision: 1 });
  });

  it("while typing continuously a save goes out at least every 5 s", async () => {
    const k = draft();
    for (let i = 0; i < 30; i++) {
      editDraft(k, { bodyText: "x".repeat(i + 1) });
      await vi.advanceTimersByTimeAsync(300);
    }
    // 9 s of typing: the 5 s ceiling fired at least once
    expect(calls.length).toBeGreaterThanOrEqual(1);
  });

  it("one save in flight at a time; edits during it are saved after it answers, on the revision it returned", async () => {
    const k = draft();
    editDraft(k, { bodyText: "uno" });
    await vi.advanceTimersByTimeAsync(800);
    editDraft(k, { bodyText: "uno dos" });
    await vi.advanceTimersByTimeAsync(800);
    expect(calls).toHaveLength(1); // the second waits for the first
    await answer();
    expect(state(k).status).toBe("saving"); // the newer text went out at once
    expect(calls[0]!.params).toMatchObject({ id: 10, baseRevision: 1, bodyText: "uno dos" });
    await answer();
    expect(state(k)).toMatchObject({ status: "saved", revision: 2 });
  });

  it("«guardado» only for the acknowledged revision; an answer goes to the draft it was sent for", async () => {
    const a = draft();
    const b = draft();
    editDraft(a, { bodyText: "para a" });
    await vi.advanceTimersByTimeAsync(800);
    editDraft(b, { bodyText: "para b" });
    editDraft(a, { bodyText: "para a, más" });
    await answer(); // a's first save
    expect(state(a).status).not.toBe("saved");
    expect(state(a).id).toBe(10);
    expect(state(b).id).toBeNull();
  });

  it("a failed save says so and retries after 1 s; the text stays", async () => {
    const k = draft();
    editDraft(k, { bodyText: "importante" });
    await vi.advanceTimersByTimeAsync(800);
    await answer(false);
    expect(state(k)).toMatchObject({ status: "error", bodyText: "importante" });
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toHaveLength(1);
    await answer();
    expect(state(k).status).toBe("saved");
  });

  it("flush cancels the debounce and waits for the save in flight and the one after it", async () => {
    const k = draft();
    editDraft(k, { bodyText: "a" });
    await vi.advanceTimersByTimeAsync(800);
    editDraft(k, { bodyText: "ab" });
    let flushed = false;
    void flushDraft(k).then(() => (flushed = true));
    await answer();
    expect(flushed).toBe(false);
    await answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(flushed).toBe(true);
    expect(stored.get(10)!.bodyText).toBe("ab");
  });

  it("discard waits for a save in flight, then deletes what it created (no orphan)", async () => {
    const k = draft();
    editDraft(k, { bodyText: "borrar" });
    await vi.advanceTimersByTimeAsync(800);
    const gone = discardDraft(k);
    await answer(); // the save creates id 10
    await answer(); // then the delete
    expect((await gone)?.bodyText).toBe("borrar");
    expect(stored.size).toBe(0);
    expect(useDrafts.getState().drafts[k]).toBeUndefined();
  });

  it("send gets the content after the save in flight answered, with its id", async () => {
    const k = draft();
    editDraft(k, { bodyText: "enviar" });
    await vi.advanceTimersByTimeAsync(800);
    const ready = draftForSend(k);
    await answer();
    expect(await ready).toMatchObject({ id: 10, bodyText: "enviar" });
    // nothing else is saved after it
    await vi.advanceTimersByTimeAsync(10_000);
    expect(calls).toHaveLength(0);
  });

  it("a terminal null retains the latest editor, recipient and asset work and never retries the old target", async () => {
    const k = draft();
    editDraft(k, { bodyText: "old" });
    await vi.advanceTimersByTimeAsync(800); await answer();
    stored.clear();
    editDraft(k, { bodyText: "submitted" });
    await vi.advanceTimersByTimeAsync(800);
    let text = "latest rich body";
    const read = vi.fn(() => ({ html: `<div><b>${text}</b></div>`, text }));
    const body = attachBody(k, read);
    body.changed();
    const attachments = [{ assetId: "asset", filename: "exact.bin", mime: "application/octet-stream", size: 3 }];
    editDraft(k, { toText: '"Pérez, Ana" <ana@example.com>, bob@', attachments, subject: "latest" });
    await answer();
    expect(state(k)).toMatchObject({ id: 10, recovery: { state: "missing" }, bodyText: text, toText: '"Pérez, Ana" <ana@example.com>, bob@', attachments, subject: "latest", canonical: true });
    expect(read).toHaveBeenCalledTimes(1);
    text += "!"; body.changed();
    const map = useDrafts.getState().drafts;
    text += "?"; body.changed();
    expect(useDrafts.getState().drafts).toBe(map);
    setDraftUi(k, "collapsed"); setDraftUi(k, "open");
    for (let i = 0; i < 3; i++) { resumeDraft(k); retryDraft(k); await flushDraft(k); }
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(0);
    expect(read).toHaveBeenCalledTimes(1);
    expect(await draftsSaved()).toBe(false);
    expect(await draftForSend(k)).toBeUndefined();
    expect(fieldsOf(state(k)).bodyText).toBe(text);
    body.dispose();
  });

  it("plan 433: a dismissal made while the first insert is out goes in the save after it", async () => {
    const k = draft(); editDraft(k, { bodyText: "I’ve attached the deck" });
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toHaveLength(1); expect(calls[0]!.params.checks).toBeNull();
    expect(setDraftChecks(k, { attachment: true })).toBe(true);
    await answer();
    expect(calls).toHaveLength(1); expect(calls[0]!.params).toMatchObject({ id: 10, checks: { attachment: true } });
    await answer();
    expect(state(k)).toMatchObject({ status: "saved", checks: { attachment: true } });
    expect(stored.get(10)?.checks).toEqual({ attachment: true });
  });

  it("keeps a missing outcome and dirty editor when the terminal read fails", async () => {
    const k = draft(); editDraft(k, { bodyText: "old" });
    await vi.advanceTimersByTimeAsync(800); await answer(); stored.clear();
    editDraft(k, { subject: "pending" }); await vi.advanceTimersByTimeAsync(800);
    let fails = true;
    const body = attachBody(k, () => { if (fails) throw new Error("read"); return { html: "<b>latest</b>", text: "latest" }; });
    body.changed(); await answer();
    expect(state(k).recovery?.state).toBe("missing");
    expect(await draftsSaved()).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000); expect(calls).toHaveLength(0);
    fails = false; const copying = copyDraft(k);
    expect(calls[0]?.params).toMatchObject({ bodyText: "latest", bodyHtml: "<b>latest</b>" });
    await answer(); await copying; body.dispose();
  });

  it.each(["null", "refused", "timeout"] as const)("records %s copy outcome despite a later failed body read", async (outcome) => {
    const k = draft(); editDraft(k, { bodyText: "old" }); markDraftMissing(k);
    const copying = copyDraft(k); const pending = calls.shift()!;
    let fails = true;
    const body = attachBody(k, () => { if (fails) throw new Error("read"); return { html: "<b>latest</b>", text: "latest" }; });
    body.changed();
    if (outcome === "null") pending.resolve(null);
    else pending.reject(outcome === "refused" ? { code: "NOT_FOUND", details: { reason: "account" } } : new Error("timeout"));
    await copying;
    expect(state(k).recovery?.state).toBe(outcome === "refused" ? "refused" : "unknown");
    expect(await draftsSaved()).toBe(false);
    fails = false; materialize(k); body.dispose();
    expect(state(k).bodyText).toBe("latest");
  });

  it.each(["replace", "forget", "body"] as const)("rejects a stale retained checkpoint after %s", (change) => {
    const k = draft(); let fails = true;
    const old = attachBody(k, () => { if (fails) throw new Error("read"); return { html: "<b>old</b>", text: "old" }; }); old.changed();
    old.dispose({ state: { exact: true }, version: state(k).bodyVersion, read: () => { if (fails) throw new Error("read"); return { html: "<b>old</b>", text: "old" }; } });
    const checkpoint = bodyCheckpoint(k)!; expect(validBodyCheckpoint(checkpoint)).toBe(true);
    const revision = state(k).localRev; old.changed(); old.reset(); old.dispose();
    expect(state(k).localRev).toBe(revision); expect(validBodyCheckpoint(checkpoint)).toBe(true);
    if (change === "forget") forgetDraft(k);
    else if (change === "replace") attachBody(k, () => ({ html: "<p>other</p>", text: "other" }));
    else { fails = false; editDraft(k, { bodyText: "replacement", bodyHtml: "<p>replacement</p>" }); }
    expect(validBodyCheckpoint(checkpoint)).toBe(false);
    expect(() => attachBody(k, () => ({ html: "", text: "" }), { checkpoint })).toThrow();
    forgetDraft(k);
  });

  it("releases a retained editor state on forget, even if its old handle cleans up later", () => {
    const k = draft(); const stateSnapshot = { document: "retained" };
    const source = attachBody(k, () => { throw new Error("read"); }); source.changed();
    source.dispose({ state: stateSnapshot, version: state(k).bodyVersion, read: () => ({ html: "<b>retained</b>", text: "retained" }) });
    expect(retainedBodyState(k, state(k).bodyVersion)).toBe(stateSnapshot);
    forgetDraft(k); source.dispose({ state: stateSnapshot, version: 0, read: () => ({ html: "", text: "" }) });
    expect(retainedBodyState(k, 0)).toBeUndefined();
  });

  it("does not automatically reread a failed source on edits or disposal", async () => {
    const k = draft(); let fails = true;
    const read = vi.fn(() => { if (fails) throw new Error("read"); return { html: "<b>latest</b>", text: "latest" }; });
    const body = attachBody(k, read); body.changed();
    expect(() => materialize(k)).toThrow("read");
    body.changed(); editDraft(k, { subject: "more" }); await vi.advanceTimersByTimeAsync(10_000);
    body.dispose(); expect(read).toHaveBeenCalledTimes(1); expect(calls).toHaveLength(0);
    expect(await draftsSaved()).toBe(false);
    fails = false; expect(materialize(k)?.bodyText).toBe("latest"); body.dispose();
  });

  it("ignores stale editor handles after ownership changes", async () => {
    const k = draft();
    const old = attachBody(k, () => ({ html: "<p>old</p>", text: "old" }));
    const current = attachBody(k, () => ({ html: "<b>current</b>", text: "current" }));
    current.changed(); const revision = state(k).localRev;
    old.changed(); old.reset(); old.dispose();
    expect(state(k).localRev).toBe(revision);
    const saved = flushDraft(k);
    expect(calls[0]?.params).toMatchObject({ bodyText: "current", bodyHtml: "<b>current</b>" });
    await answer(); await saved; current.dispose();
  });

  it("retains unread work across body disposal and replacement", async () => {
    const k = draft();
    const body = attachBody(k, () => { throw new Error("read"); });
    body.changed(); expect(() => body.dispose()).not.toThrow();
    expect(await draftsSaved()).toBe(false);
    const replacement = attachBody(k, () => ({ html: "<b>latest</b>", text: "latest" }));
    retryDraft(k); expect(calls[0]?.params.bodyText).toBe("latest");
    await answer(); replacement.dispose();
    expect(state(k).bodyText).toBe("latest");
  });

  it("releases discard arbitration after a failed read without deleting work", async () => {
    const k = draft(); let fails = true;
    const body = attachBody(k, () => { if (fails) throw new Error("read"); return { html: "<b>latest</b>", text: "latest" }; });
    body.changed(); await expect(discardDraft(k)).rejects.toThrow("read");
    expect(state(k)).toBeDefined(); expect(calls).toHaveLength(0);
    fails = false;
    expect((await discardDraft(k))?.bodyText).toBe("latest"); body.dispose();
  });

  async function missing() {
    const k = draft(); editDraft(k, { bodyText: "keep" });
    await vi.advanceTimersByTimeAsync(800); await answer(); stored.clear();
    editDraft(k, { subject: "gone" }); await vi.advanceTimersByTimeAsync(800); await answer();
    return k;
  }

  it("explicit copy deduplicates and merges acknowledgement into newer exact fields, then autosaves", async () => {
    const k = await missing();
    const before = state(k);
    const copying = copyDraft(k);
    const again = copyDraft(k);
    expect(again).toBe(copying);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.params.id).toBeUndefined();
    expect(state(k).recovery?.state).toBe("copying");
    editDraft(k, { toText: "  Ana <ana@example.com>, bob@", bodyText: "newest" });
    const version = state(k).bodyVersion;
    await answer();
    await copying;
    expect(state(k)).toMatchObject({ key: k, id: 11, bodyText: "newest", bodyVersion: version, toText: "  Ana <ana@example.com>, bob@", canonical: false });
    expect(state(k).recovery).toBeUndefined();
    expect(state(k).key).toBe(before.key);
    expect(calls[0]!.params).toMatchObject({ id: 11, baseRevision: 1, bodyText: "newest" });
    await answer(); expect(await draftsSaved()).toBe(true);
  });

  it.each([ [{ code: "BAD_REQUEST", details: { reason: "assets" } }, "refused"], [{ code: "TIMEOUT" }, "unknown"] ])("copy failure %j stays explicit without retry, send or lost work", async (error, expected) => {
    const k = await missing();
    const copy = copyDraft(k);
    calls.shift()!.reject(error); await copy;
    expect(state(k).recovery?.state).toBe(expected);
    expect(state(k).tooLong).toBe(false);
    editDraft(k, { bodyText: "more" }); setDraftUi(k, "collapsed");
    retryDraft(k); resumeDraft(k); await flushDraft(k);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls).toHaveLength(0); expect(await draftsSaved()).toBe(false);
    expect(await draftForSend(k)).toBeUndefined();
    expect(state(k).bodyText).toBe("more");
  });

  it("copy acknowledgement preserves a loading stand-in's body version, exact source and untrusted canonical state", async () => {
    const k = await missing();
    const read = vi.fn(() => ({ html: "<div>stored<img src=x></div><div>typed</div>", text: "stored\ntyped" }));
    const source = attachBody(k, read, { canonical: false }); source.changed();
    const version = state(k).bodyVersion;
    const copy = copyDraft(k); await answer(); await copy;
    expect(state(k)).toMatchObject({ bodyVersion: version, canonical: false, bodyText: "stored\ntyped", bodyHtml: "<div>stored<img src=x></div><div>typed</div>" });
    expect(read).toHaveBeenCalledTimes(1); source.dispose();
  });

  it("RPC size validation is a fixed size refusal, never a private exception or an uncertain create", async () => {
    const k = await missing();
    const copy = copyDraft(k);
    calls.shift()!.reject({ code: "BAD_REQUEST", details: [{ code: "too_big", path: ["bodyText"], message: "private storage details" }] }); await copy;
    expect(state(k).recovery).toEqual({ state: "refused", reason: "size" });
    await vi.advanceTimersByTimeAsync(30_000); expect(calls).toHaveLength(0);
  });

  it("an unknown earlier copy remains disclosed if a later explicit copy is refused", async () => {
    const k = await missing();
    let copy = copyDraft(k); calls.shift()!.reject({ code: "TIMEOUT" }); await copy;
    copy = copyDraft(k); calls.shift()!.reject({ code: "NOT_FOUND", details: { reason: "account" } }); await copy;
    expect(state(k).recovery).toMatchObject({ state: "unknown", reason: "account" });
    expect(await draftsSaved()).toBe(false);
    expect(await draftForSend(k)).toBeUndefined();
  });

  it("terminal reference removal releases obsolete From ownership, but pending and unknown copies retain it", async () => {
    const k = await missing();
    const ref = { assetId: "asset", filename: "x", mime: "text/plain", size: 0 };
    editDraft(k, { attachments: [ref] });
    editDraft(k, { attachments: [] }); expect(draftSenderLocked(state(k))).toBe(false);
    editDraft(k, { accountId: 2 }); expect(state(k).accountId).toBe(2);
    editDraft(k, { attachments: [ref] });
    const copy = copyDraft(k);
    editDraft(k, { attachments: [] }); expect(draftSenderLocked(state(k))).toBe(true);
    calls.shift()!.reject({ code: "TIMEOUT" }); await copy;
    editDraft(k, { accountId: 1 }); expect(state(k).accountId).toBe(2);
    expect(draftSenderLocked(state(k))).toBe(true);
  });

  it("discard settles one current copy, deletes its acknowledged identity and never schedules successors", async () => {
    const k = await missing();
    const copy = copyDraft(k); editDraft(k, { bodyText: "typed during copy" });
    const gone = discardDraft(k);
    await answer(); await copy;
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: "drafts.delete", params: { id: 11 } });
    await answer(); expect((await gone)?.bodyText).toBe("typed during copy");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls).toHaveLength(0); expect(stored.size).toBe(0);
  });

  it("a send waiting for terminal save refuses and keeps latest work", async () => {
    const k = await missing();
    expect(await draftForSend(k)).toBeUndefined();
    expect(state(k).bodyText).toBe("keep");
  });

});

describe("drafts: helpers and restore", () => {
  it("saved recipients are what was typed, unfinished ones included; Terno's are marked; sending takes valid ones only", () => {
    expect(recipients('Ana <ana@example.com>, "Pérez, Luis" <luis@example.com>, bob@', ["ANA@example.com"])).toEqual([
      { name: "Ana", email: "ana@example.com", auto: true },
      { name: "Pérez, Luis", email: "luis@example.com" },
      { name: "", email: "bob@" },
    ]);
    expect(validRecipients("ana@example.com, bob@")).toEqual([{ name: "", email: "ana@example.com" }]);
  });

  it("an unfinished recipient is saved as typed, so it comes back", async () => {
    const k = draft();
    editDraft(k, { toText: "alice@example.com, bob@" });
    await vi.advanceTimersByTimeAsync(800);
    expect(calls[0]!.params.to).toEqual([
      { name: "", email: "alice@example.com" },
      { name: "", email: "bob@" },
    ]);
    await answer();
    expect(fromServer(stored.get(10)!).toText).toBe("alice@example.com, bob@");
  });

  it("what is sent is what the user wrote, then the kept quote, once", () => {
    expect(sendBody({ bodyText: "Sí, va.\n\n", quotedText: "> hola", includeQuote: true })).toBe("Sí, va.\n\n> hola");
    expect(sendBody({ bodyText: "Sí, va.", quotedText: "> hola", includeQuote: false })).toBe("Sí, va.");
    // the From account's signature goes between what is written and the quote, behind the "-- " line
    expect(sendBody({ bodyText: "Sí, va.\n", quotedText: "> hola", includeQuote: true }, "Luis\nAcme Studio\n\n")).toBe("Sí, va.\n\n-- \nLuis\nAcme Studio\n\n> hola");
    expect(sendBody({ bodyText: "", quotedText: "", includeQuote: false }, "Luis")).toBe("-- \nLuis");
    expect(sendBody({ bodyText: "Hola", quotedText: "", includeQuote: false }, "  \n")).toBe("Hola");
  });

  it("at startup every stored draft comes back; a conversation shows its most recent one", async () => {
    const base: Omit<Draft, "id" | "threadId" | "bodyText" | "updatedAt"> = { revision: 1, format: 2, accountId: 1, mode: "reply", to: [{ name: "Ana", email: "ana@example.com", auto: true }], cc: [], bcc: [], subject: "Re: x", subjectEdited: false, bodyHtml: "", quotedText: "> x", includeQuote: true, inReplyToMessageId: 3, forwardOfMessageId: null, uiState: "collapsed" };
    await loadDrafts(async () => [
      { ...base, id: 1, threadId: 7, bodyText: "viejo", updatedAt: 1 },
      { ...base, id: 2, threadId: 7, bodyText: "nuevo", updatedAt: 2 },
      { ...base, id: 3, threadId: null, mode: "new", bodyText: "suelto", updatedAt: 3 },
    ]);
    const drafts = useDrafts.getState().drafts;
    expect(Object.keys(drafts)).toHaveLength(3);
    expect(drafts[threadDraftKey(drafts, 7)!]!.bodyText).toBe("nuevo");
    expect(fromServer({ ...base, id: 9, threadId: 7, bodyText: "", updatedAt: 0 })).toMatchObject({ toText: "Ana <ana@example.com>", auto: { to: ["ana@example.com"], cc: [], bcc: [] }, uiState: "collapsed", status: "saved" });
  });
});

describe("plan 299: a draft an agent deleted", () => {
  it("leaves this window when it holds it as saved; an edited or sending copy stays", async () => {
    const base: Omit<Draft, "id" | "threadId" | "bodyText" | "updatedAt"> = { revision: 1, format: 2, accountId: 1, mode: "new", to: [], cc: [], bcc: [], subject: "x", subjectEdited: false, bodyHtml: "", quotedText: "", includeQuote: false, inReplyToMessageId: null, forwardOfMessageId: null, uiState: "collapsed" };
    await loadDrafts(async () => [1, 2, 3].map((id) => ({ ...base, id, threadId: null, bodyText: `d${id}`, updatedAt: id })));
    const keyOf = (id: number) => Object.values(useDrafts.getState().drafts).find((d) => d.id === id)!.key;
    useDrafts.setState((s) => ({ drafts: { ...s.drafts, [keyOf(2)]: { ...s.drafts[keyOf(2)]!, localRev: s.drafts[keyOf(2)]!.savedRev + 1 }, [keyOf(3)]: { ...s.drafts[keyOf(3)]!, sending: true } } }));
    dropRemovedDrafts([1, 2, 3]);
    expect(Object.values(useDrafts.getState().drafts).map((d) => d.id).sort()).toEqual([2, 3]);
    // (Codex code review #7) a list asked for before the delete doesn't bring it back; one after it lets the id go
    await loadDrafts(async () => [1, 2, 3].map((id) => ({ ...base, id, threadId: null, bodyText: `d${id}`, updatedAt: id })));
    expect(Object.values(useDrafts.getState().drafts).map((d) => d.id).sort()).toEqual([2, 3]);
    await loadDrafts(async () => [2, 3].map((id) => ({ ...base, id, threadId: null, bodyText: `d${id}`, updatedAt: id })));
    await loadDrafts(async () => [1, 2, 3].map((id) => ({ ...base, id, threadId: null, bodyText: `d${id}`, updatedAt: id })));
    expect(Object.values(useDrafts.getState().drafts).map((d) => d.id).sort()).toEqual([1, 2, 3]);
  });
});

describe("converting a draft to another mode keeps what the user wrote", () => {
  const me = { id: 1, email: "luis@acme.studio" } as import("@terno/core").Account;
  const yuki = { name: "Yuki", email: "yuki@acme.studio" };
  const lucas = { name: "Lucas", email: "lucas@acme.studio" };
  const detail = {
    thread: { id: 7, subject: "Propuesta" },
    messages: [{ id: 3, isSent: false, from: yuki, to: [{ name: "Luis", email: "luis@acme.studio" }, lucas], cc: [], subject: "Propuesta", date: 0, bodyText: "Hola", snippet: "Hola", attachments: [] }],
  } as unknown as import("@terno/core").ThreadDetail;

  it("reply → reply-all adds the others to Cc; the body and a typed recipient stay; the subject regenerates unless edited", () => {
    const reply = { ...replyFields("reply", detail, me), bodyText: "Mi texto", toText: "Yuki <yuki@acme.studio>, Extra <extra@example.com>" };
    const all = convertFields(reply, "replyAll", detail, me);
    expect(all.bodyText).toBe("Mi texto");
    expect(all.toText).toContain("extra@example.com");
    expect(all.ccText).toContain("lucas@acme.studio");
    expect(all.subject).toBe("Re: Propuesta");
    expect(convertFields({ ...reply, subject: "Mío", subjectEdited: true }, "forward", detail, me).subject).toBe("Mío");
  });

  it("→ forward clears what Terno filled in, swaps the threading and the quote", () => {
    const all = convertFields({ ...replyFields("replyAll", detail, me), bodyText: "x" }, "forward", detail, me);
    expect(all.toText).toBe("");
    expect(all.ccText).toBe("");
    expect(all).toMatchObject({ mode: "forward", inReplyToMessageId: null, forwardOfMessageId: 3 });
    expect(all.quotedText).toContain("Forwarded message");
  });

  it("a recipient the user typed is theirs in that field: reply → add Lucas to Para → reply-all → forward keeps Lucas", () => {
    const reply = replyFields("reply", detail, me);
    const typed = { ...reply, toText: `${reply.toText}, Lucas <lucas@acme.studio>`, bodyText: "x" };
    const all = convertFields(typed, "replyAll", detail, me);
    // Lucas is already in Para (typed): reply-all doesn't add him to Cc again
    expect(all.toText).toContain("lucas@acme.studio");
    expect(all.ccText).not.toContain("lucas@acme.studio");
    const fwd = convertFields(all, "forward", detail, me);
    expect(fwd.toText).toBe("Lucas <lucas@acme.studio>");
    expect(fwd.ccText).toBe("");
  });

  it("reply-all → reply drops only the untouched auto recipients", () => {
    const all = { ...replyFields("replyAll", detail, me), ccText: "Lucas <lucas@acme.studio>, Mía <mia@example.com>" };
    const back = convertFields(all, "reply", detail, me);
    expect(back.ccText).toBe("Mía <mia@example.com>");
  });
});

describe("the editor's body (plan 16)", () => {
  /** a stand-in editor: its document is a string; reads are counted */
  function editor(k: string, initial = "") {
    let doc = initial;
    const reads = { n: 0 };
    const body = attachBody(k, () => {
      reads.n++;
      return { html: doc ? `<div><b>${doc}</b></div>` : "", text: doc };
    });
    return {
      reads,
      body,
      type(text: string) {
        doc += text;
        body.changed();
      },
    };
  }

  it("typing marks the draft dirty without serializing; the save serializes once, from the same document as its revision", async () => {
    const k = draft();
    const ed = editor(k);
    ed.type("H");
    const after = useDrafts.getState().drafts;
    for (const ch of "ola") ed.type(ch);
    expect(ed.reads.n).toBe(0);
    // one revision covers the keystrokes until the save: the store isn't touched per key (nothing re-renders)
    expect(useDrafts.getState().drafts).toBe(after);
    expect(state(k)).toMatchObject({ localRev: 1, status: "dirty", bodyText: "" });
    await vi.advanceTimersByTimeAsync(800);
    expect(ed.reads.n).toBe(1);
    expect(calls[0]!.params).toMatchObject({ bodyText: "Hola", bodyHtml: "<div><b>Hola</b></div>" });
    // typing while that save is in flight: the next save carries it (and serializes again, once)
    ed.type(" Ana");
    await answer();
    expect(calls[0]!.params).toMatchObject({ bodyText: "Hola Ana", bodyHtml: "<div><b>Hola Ana</b></div>" });
    expect(ed.reads.n).toBe(2);
    await answer();
    expect(state(k)).toMatchObject({ status: "saved", canonical: true, bodyHtml: "<div><b>Hola Ana</b></div>" });
  });

  it("a snapshot of the fields (a conversion and its undo) and a send see what the editor has, not the last save", async () => {
    const k = draft();
    const ed = editor(k);
    ed.type("Sí");
    expect(fieldsOf(state(k))).toMatchObject({ bodyText: "Sí", bodyHtml: "<div><b>Sí</b></div>" });
    ed.type(" va");
    const sending = draftForSend(k);
    await answer();
    expect((await sending)!.bodyHtml).toBe("<div><b>Sí va</b></div>");
  });

  it("a body set from elsewhere bumps bodyVersion (the editor reloads); the same body doesn't", () => {
    const k = draft();
    const ed = editor(k);
    ed.type("uno");
    const v = state(k).bodyVersion;
    editDraft(k, { bodyText: "uno", bodyHtml: "<div><b>uno</b></div>", subject: "x" });
    expect(state(k).bodyVersion).toBe(v);
    editDraft(k, { bodyText: "otro", bodyHtml: "" });
    expect(state(k)).toMatchObject({ bodyVersion: v + 1, bodyText: "otro", bodyHtml: "", canonical: false });
    // and the editor's stale document doesn't overwrite it at the next save
    expect(fieldsOf(state(k)).bodyText).toBe("otro");
  });

  it("unmounting writes what the editor has; a discarded draft comes back formatted; a source of a deleted draft does nothing", async () => {
    const k = draft();
    const ed = editor(k);
    ed.type("Hola");
    ed.body.dispose();
    expect(state(k).bodyHtml).toBe("<div><b>Hola</b></div>");
    const ed2 = editor(k, "Hola");
    ed2.type("!");
    const gone = await discardDraft(k);
    expect(gone!.bodyHtml).toBe("<div><b>Hola!</b></div>");
    expect(useDrafts.getState().drafts[k]).toBeUndefined();
    ed2.type("?");
    ed2.body.dispose();
    expect(useDrafts.getState().drafts[k]).toBeUndefined();
    const back = restoreDiscarded(gone!);
    expect(state(back)).toMatchObject({ bodyText: "Hola!", bodyHtml: "<div><b>Hola!</b></div>" });
  });

  it("a failed save blocks Send and retains what was typed meanwhile", async () => {
    const k = draft();
    const ed = editor(k);
    ed.type("A");
    await vi.advanceTimersByTimeAsync(800);
    expect(calls[0]!.params.bodyText).toBe("A");
    const sending = draftForSend(k);
    ed.type("B");
    await answer(false);
    expect(await sending).toBeUndefined();
    expect(materialize(k)!.bodyText).toBe("AB");
  });

  it("Codex review 2: a source that isn't the schema's (a stand-in over a stored body) leaves the draft untrusted", () => {
    const k = draft();
    const body = attachBody(k, () => ({ html: "<div>stored<img src=x></div><div>more</div>", text: "stored\nmore" }), { canonical: false });
    body.changed();
    expect(fieldsOf(state(k)).bodyHtml).toContain("<img");
    expect(state(k).canonical).toBe(false);
  });

  it("a save refused as invalid (too long) says so and doesn't retry by itself; Retry tries again", async () => {
    const k = draft();
    editDraft(k, { bodyText: "x" });
    await vi.advanceTimersByTimeAsync(800);
    const c = calls.shift()!;
    c.reject(Object.assign(new Error("too big"), { code: "BAD_REQUEST" }));
    await vi.advanceTimersByTimeAsync(0);
    expect(state(k)).toMatchObject({ status: "error", tooLong: true });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls).toHaveLength(0);
    retryDraft(k);
    expect(calls).toHaveLength(1);
  });

  it("the HTML sent: the written part (trailing empty lines dropped), the signature (plan 351: its HTML, no visible dashes), then the quote as nested blockquotes", () => {
    const html = sendHtml("<div><b>Sí</b></div><div><br></div><div><br></div>", { quotedText: "El lunes, Ana escribió:\n> hola", includeQuote: true }, "<div>Luis</div><div><i>Acme</i></div><div><br></div>");
    expect(html).toBe(
      '<!DOCTYPE html><html><head><meta http-equiv="Content-Type" content="text/html; charset=utf-8"></head><body><div><b>Sí</b></div><div><br></div><div><div>Luis</div><div><i>Acme</i></div></div><div><br></div><div>El lunes, Ana escribió:</div><blockquote style="margin:0 0 0 0.8ex;border-left:2px solid #ccc;padding-left:1ex"><div>hola</div></blockquote></body></html>',
    );
    expect(sendHtml("<div>x</div>", { quotedText: "> q", includeQuote: false })).not.toContain("blockquote");
  });
});

it("does not acknowledge a saved revision whose reply baseline changed", async () => {
  const k = createDraft({ ...newFields(1), mode: "reply", inReplyToMessageId: 3, replyContext: { subject: "Original", sourceId: 3, sourceAccountId: 1, contextId: "original" }, toText: "to@example.test" });
  editDraft(k, { bodyText: "keep authored text" });
  const flushing = flushDraft(k);
  const call = calls.shift()!;
  call.resolve({ ...call.params, id: 10, generation: "saved", revision: 1, replyContext: { subject: "Wrong", sourceId: 3, sourceAccountId: 1, contextId: "other" } });
  await flushing;
  expect(state(k)).toMatchObject({ id: 10, generation: "saved", revision: 1, status: "error", savedRev: 0, bodyText: "keep authored text", replyContext: { subject: "Original", contextId: "original" } });
});
