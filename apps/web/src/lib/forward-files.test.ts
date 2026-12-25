/**
 * Plan 60: a forward opens whatever the state of its original’s files, and the
 * missing ones are asked for again (three tries) and join the draft as they come.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Account, AttachmentRef, MessageDetail, ThreadDetail } from "@terno/core";
import type { DraftInput } from "@terno/store";
import { t } from "@terno/i18n";
const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("~/rpc/connection", () => ({ client: { call: (method: string, params: unknown) => method === "drafts.sourceContext" ? Promise.resolve({ threadId: 7, accountId: 1 }) : rpc(method, params) } }));
import { removeDraftAttachment } from "@terno/client/forward-attachments";
const { openCompose, sendDraft } = await import("./compose");
const { clearEmptySend, useEmptySend } = await import("./send-problem");
const { useAttachmentUploads } = await import("./attachments");
const { replyFields } = await import("./compose-fields");
const { createDraft, editDraft, flushDraft, forgetDraft, setDraftTransport, useDrafts } = await import("./drafts");
const { setApp } = await import("~/state/app");
const { useThreads } = await import("~/state/threads");
const { resetSnacks } = await import("./snack");
const { FORWARD_FILE_DELAYS, FORWARD_SEND_WAIT_MS, fetchForwardFiles, forwardFilesHeld, resetForwardFiles, retryForwardFiles, setForwardOpenProbe, useForwardFiles } = await import("./forward-files");

const account = { id: 1, email: "source@test.com" } as Account;
const other = { id: 2, email: "other@test.com" } as Account;
const ref: AttachmentRef = { assetId: "asset-1", filename: "report.pdf", mime: "application/pdf", size: 10, contentId: null };
function thread(patch: Partial<MessageDetail> = {}): ThreadDetail {
  return { thread: { id: 7, accountId: 1, subject: "source" }, messages: [{ id: 3, accountId: 1, isSent: false, from: { name: "Sender", email: "sender@test.com" }, to: [], cc: [], subject: "source", date: 0, bodyText: "source", hasAttachments: true, attachmentState: "pending", attachments: [], ...patch }] } as ThreadDetail;
}
const captured = (r: AttachmentRef = ref) => thread({ attachmentState: "complete", attachments: [{ id: 1, ...r }] });
const notCaptured = (r: AttachmentRef = ref) => thread({ attachmentState: "unavailable", attachments: [{ id: 1, filename: r.filename, mime: r.mime, size: r.size }] });

/** the backend: what threads.get answers (changeable), every info confirming */
function backend(initial: ThreadDetail) {
  let current = initial;
  rpc.mockImplementation(async (method: string, p: { assetId?: string }) => {
    if (method === "threads.get") return current;
    if (method === "attachments.info") {
      const part = current.messages.flatMap((m) => m.attachments).find((a) => a.assetId === p.assetId);
      return part ? { assetId: p.assetId!, filename: part.filename, mime: part.mime, size: part.size, contentId: part.contentId ?? null } : { ...ref, assetId: p.assetId! };
    }
    return { ok: true };
  });
  useThreads.setState({ details: new Map([[7, initial]]) });
  setApp({ accounts: [account, other], selectedId: 7, checked: new Set(), scope: null, draftShown: null, draftFocus: null });
  setDraftTransport(async (_method, p) => ({ ...(p as DraftInput), id: 9, generation: "generation", revision: 1, updatedAt: 0 }));
  return { set: (d: ThreadDetail) => { current = d; } };
}
const retries = () => rpc.mock.calls.filter(([method]) => method === "attachments.retry").length;
const theDraft = () => Object.values(useDrafts.getState().drafts)[0]!;
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

afterEach(() => { vi.useRealTimers(); resetForwardFiles(); clearEmptySend(useEmptySend.getState().key ?? ""); for (const key of Object.keys(useDrafts.getState().drafts)) forgetDraft(key); rpc.mockReset(); resetSnacks(); });

it("tries three times on the schedule, then offers Try again, which tries three more", async () => {
  vi.useFakeTimers();
  backend(notCaptured());
  await openCompose("forward", 7);
  const key = theDraft().key;
  await vi.advanceTimersByTimeAsync(0);
  expect(retries()).toBe(1);
  expect(useForwardFiles.getState()[key]).toEqual({ status: "fetching", names: ["report.pdf"] });
  await vi.advanceTimersByTimeAsync(FORWARD_FILE_DELAYS[1] - 1);
  expect(retries()).toBe(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(retries()).toBe(2);
  await vi.advanceTimersByTimeAsync(FORWARD_FILE_DELAYS[2]);
  expect(retries()).toBe(3);
  await flush();
  expect(useForwardFiles.getState()[key]).toEqual({ status: "failed", names: ["report.pdf"] });
  // nothing more on its own: idle means idle
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(retries()).toBe(3);
  retryForwardFiles(key);
  await vi.waitFor(() => expect(retries()).toBe(4));
  await flush();
  expect(useForwardFiles.getState()[key]?.status).toBe("fetching");
});

it("a file captured meanwhile (the open conversation refetched) joins without waiting for the next try", async () => {
  vi.useFakeTimers();
  backend(notCaptured());
  await openCompose("forward", 7);
  const key = theDraft().key;
  await vi.waitFor(() => expect(retries()).toBe(1));
  await flush();
  useThreads.setState({ details: new Map([[7, captured()]]) });
  await vi.waitFor(() => expect(useDrafts.getState().drafts[key]!.attachments).toEqual([ref]));
  await vi.waitFor(() => expect(useForwardFiles.getState()[key]).toBeUndefined());
  // done: no second try
  await vi.advanceTimersByTimeAsync(60_000);
  expect(retries()).toBe(1);
});

it("a file the user removed never comes back, even on Forward again", async () => {
  const server = backend(notCaptured());
  await openCompose("forward", 7);
  const key = theDraft().key;
  server.set(captured());
  await vi.waitFor(() => expect(useDrafts.getState().drafts[key]!.attachments).toEqual([ref]));
  editDraft(key, { attachments: [] });
  useThreads.setState({ details: new Map([[7, { ...captured() }]]) });
  await openCompose("forward", 7);
  await flush();
  expect(useDrafts.getState().drafts[key]!.attachments).toEqual([]);
});

it("a discarded draft stops the tries and forgets the status", async () => {
  vi.useFakeTimers();
  backend(notCaptured());
  await openCompose("forward", 7);
  const key = theDraft().key;
  await vi.waitFor(() => expect(retries()).toBe(1));
  forgetDraft(key);
  expect(useForwardFiles.getState()[key]).toBeUndefined();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(retries()).toBe(1);
});

it("on another From it waits, says which account brings the files, and goes on once From is that account", async () => {
  backend(notCaptured());
  const key = createDraft({ ...replyFields("reply", thread(), account), accountId: 2 });
  editDraft(key, { bodyText: "mine" });
  await openCompose("forward", 7);
  expect(useDrafts.getState().drafts[key]).toMatchObject({ mode: "forward", accountId: 2 });
  await vi.waitFor(() => expect(useForwardFiles.getState()[key]).toEqual({ status: "account", account: "source@test.com" }));
  expect(retries()).toBe(0);
  editDraft(key, { accountId: 1 });
  await vi.waitFor(() => expect(retries()).toBe(1));
  expect(useForwardFiles.getState()[key]).toEqual({ status: "fetching", names: ["report.pdf"] });
});

it("files too large for one message say so and stop", async () => {
  const big = { ...ref, size: 30 * 1024 * 1024 };
  const server = backend(notCaptured(big));
  rpc.mockImplementation(async (method: string) => method === "threads.get" ? captured(big) : method === "attachments.info" ? big : { ok: true });
  server.set(captured(big));
  await openCompose("forward", 7);
  const key = theDraft().key;
  await vi.waitFor(() => expect(useForwardFiles.getState()[key]).toEqual({ status: "tooLarge" }));
  expect(useDrafts.getState().drafts[key]!.attachments).toEqual([]);
});

it("a send in flight holds the files back; a send that didn't go lets them join", async () => {
  vi.useFakeTimers();
  backend(notCaptured());
  await openCompose("forward", 7);
  const key = theDraft().key;
  await vi.waitFor(() => expect(retries()).toBe(1));
  await flush();
  useDrafts.setState((s) => ({ drafts: { ...s.drafts, [key]: { ...s.drafts[key]!, sending: true } } }));
  useThreads.setState({ details: new Map([[7, captured()]]) });
  await flush();
  expect(useDrafts.getState().drafts[key]!.attachments).toEqual([]);
  useDrafts.setState((s) => ({ drafts: { ...s.drafts, [key]: { ...s.drafts[key]!, sending: false } } }));
  await vi.waitFor(() => expect(useDrafts.getState().drafts[key]!.attachments).toEqual([ref]));
});

it("two drafts forwarding the same original share one capture retry", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  backend(notCaptured());
  rpc.mockImplementation(async (method: string) => { if (method === "threads.get") return notCaptured(); if (method === "attachments.retry") await gate; return { ok: true }; });
  await openCompose("forward", 7);
  const first = theDraft().key;
  const second = createDraft({ ...replyFields("forward", thread(), account) });
    fetchForwardFiles(second, { threadId: 7, messageId: 3, accountId: 1 });
  await vi.waitFor(() => expect(retries()).toBe(1));
  await flush();
  expect(retries()).toBe(1);
  release();
  expect(first).not.toBe(second);
});

// Codex review: tries that ran out keep nothing alive (no watchers, no thread held); the status stays until the draft goes
it("after the last try nothing keeps watching, and a discarded draft leaves nothing behind", async () => {
  vi.useFakeTimers();
  backend(notCaptured());
  await openCompose("forward", 7);
  const key = theDraft().key;
  await vi.advanceTimersByTimeAsync(FORWARD_FILE_DELAYS[1] + FORWARD_FILE_DELAYS[2] + 1);
  await flush();
  expect(useForwardFiles.getState()[key]?.status).toBe("failed");
  expect(forwardFilesHeld()).toEqual({ sessions: 0, sources: 1, offered: 1, watching: true });
  forgetDraft(key);
  expect(useForwardFiles.getState()[key]).toBeUndefined();
  expect(forwardFilesHeld()).toEqual({ sessions: 0, sources: 0, offered: 0, watching: false });
});

it("forwards opened and finished again and again keep nothing once their drafts go", async () => {
  backend(captured());
  for (let i = 0; i < 5; i++) {
    await openCompose("forward", 7);
    const key = theDraft().key;
    await vi.waitFor(() => expect(forwardFilesHeld().sessions).toBe(0));
    forgetDraft(key);
  }
  expect(forwardFilesHeld()).toEqual({ sessions: 0, sources: 0, offered: 0, watching: false });
});

it("plan 487: a saved forward without body text keeps its sender on conversion to a reply", async () => {
  const alias = { name: "Studio", email: "studio@test.com", isDefault: false };
  const detail = thread({ to: [{ name: "Me", email: account.email }], hasAttachments: false, attachmentState: "complete" });
  backend(detail);
  setApp({ accounts: [{ ...account, sendAs: [alias] }] });
  const key = createDraft({ ...replyFields("forward", detail, account), sendAs: alias.email, toText: "reader@test.com" });
  useDrafts.setState((s) => ({ drafts: { ...s.drafts, [key]: { ...s.drafts[key]!, localRev: 0, savedRev: 0, status: "saved", senderChosen: true } } }));
  await openCompose("reply", 7);
  expect(useDrafts.getState().drafts[key]).toMatchObject({ mode: "reply", sendAs: alias.email });
});

it("a forward of an original with no files never asks for its account in From", async () => {
  backend(thread({ attachmentState: "complete", hasAttachments: false, attachments: [] }));
  const key = createDraft({ ...replyFields("reply", thread(), account), accountId: 2 });
  editDraft(key, { bodyText: "mine" });
  await openCompose("forward", 7);
  expect(useDrafts.getState().drafts[key]).toMatchObject({ mode: "forward", accountId: 2 });
  await vi.waitFor(() => expect(forwardFilesHeld().sessions).toBe(0));
  expect(useForwardFiles.getState()[key]).toBeUndefined();
  expect(retries()).toBe(0);
});

it("the size note goes when the draft stops being that forward", async () => {
  const big = { ...ref, size: 30 * 1024 * 1024 };
  // not on the device at open; the retry brings it, too large to join
  backend(notCaptured(big));
  rpc.mockImplementation(async (method: string) => method === "threads.get" ? captured(big) : method === "attachments.info" ? big : { ok: true });
  await openCompose("forward", 7);
  const key = theDraft().key;
  await vi.waitFor(() => expect(useForwardFiles.getState()[key]).toEqual({ status: "tooLarge" }));
  editDraft(key, { mode: "reply", forwardOfMessageId: null, inReplyToMessageId: 3 });
  expect(useForwardFiles.getState()[key]).toBeUndefined();
});

// Codex review round 2: the last try's own refetch starts the check; the try waits for it instead of giving up under it
it("a file the last try's refetch brings joins even while its check is still running", async () => {
  vi.useFakeTimers();
  backend(notCaptured());
  let tries = 0, release!: () => void;
  const confirmed = new Promise<void>((r) => { release = r; });
  rpc.mockImplementation(async (method: string) => {
    if (method === "attachments.retry") { tries++; return { ok: true }; }
    if (method === "threads.get") { const d = tries >= 3 ? captured() : notCaptured(); useThreads.setState({ details: new Map([[7, d]]) }); return d; }
    if (method === "attachments.info") { await confirmed; return ref; }
    return { ok: true };
  });
  await openCompose("forward", 7);
  const key = theDraft().key;
  await vi.advanceTimersByTimeAsync(FORWARD_FILE_DELAYS[1] + FORWARD_FILE_DELAYS[2] + 1);
  expect(tries).toBe(3);
  expect(useForwardFiles.getState()[key]?.status).toBe("fetching");
  release();
  await vi.waitFor(() => expect(useDrafts.getState().drafts[key]!.attachments).toEqual([ref]));
  await vi.waitFor(() => expect(useForwardFiles.getState()[key]).toBeUndefined());
});

// Codex review round 3: files confirmed while an open held them back join on the next keystroke; the save that
// adoption makes notifies synchronously, and the look it starts must wait instead of re-entering
it("adopting into a saved forward on a keystroke doesn't re-enter itself", async () => {
  backend(captured());
  let blocked = true;
  setForwardOpenProbe(() => blocked);
  try {
    const key = createDraft(replyFields("forward", captured(), account, { forwardRefs: [] }));
    editDraft(key, { bodyText: "saved first" });
    await flushDraft(key);
    fetchForwardFiles(key, { threadId: 7, messageId: 3, accountId: 1 });
    await vi.waitFor(() => expect(rpc.mock.calls.filter(([method]) => method === "attachments.info").length).toBeGreaterThan(0));
    await vi.waitFor(() => expect(useForwardFiles.getState()[key]?.status).toBe("fetching"));
    expect(useDrafts.getState().drafts[key]!.attachments).toEqual([]);
    blocked = false;
    editDraft(key, { bodyText: "typing" });
    await vi.waitFor(() => expect(useDrafts.getState().drafts[key]!.attachments).toEqual([ref]));
    expect(useDrafts.getState().drafts[key]!.bodyText).toBe("typing");
  } finally { setForwardOpenProbe(() => false); }
});

// Codex review round 4: a part that couldn't be confirmed before a retry is asked about again after it
it("a file that couldn't be confirmed before the last retry is confirmed after it", async () => {
  vi.useFakeTimers();
  backend(captured());
  let tries = 0;
  rpc.mockImplementation(async (method: string) => {
    if (method === "attachments.retry") { tries++; return { ok: true }; }
    if (method === "threads.get") return captured();
    if (method === "attachments.info") { if (tries < 3) throw new Error("not stored yet"); return ref; }
    return { ok: true };
  });
  const key = createDraft(replyFields("forward", captured(), account, { forwardRefs: [] }));
  fetchForwardFiles(key, { threadId: 7, messageId: 3, accountId: 1 });
  await vi.advanceTimersByTimeAsync(FORWARD_FILE_DELAYS[1] + FORWARD_FILE_DELAYS[2] + 1);
  expect(tries).toBe(3);
  await vi.waitFor(() => expect(useDrafts.getState().drafts[key]!.attachments).toEqual([ref]));
  expect(useForwardFiles.getState()[key]).toBeUndefined();
});

// Codex review round 5: a check begun before the last retry that fails after it doesn't hide the file from the next check
it("a stale failed check from before the last retry doesn't keep the file out", async () => {
  vi.useFakeTimers();
  backend(notCaptured());
  let tries = 0, infos = 0, releaseRetry!: () => void, failFirst!: () => void;
  const retryGate = new Promise<void>((r) => { releaseRetry = r; });
  rpc.mockImplementation(async (method: string) => {
    if (method === "attachments.retry") { tries++; if (tries === 3) await retryGate; return { ok: true }; }
    if (method === "threads.get") return tries >= 3 ? captured() : notCaptured();
    if (method === "attachments.info") { if (++infos === 1) await new Promise<void>((_, reject) => { failFirst = () => reject(new Error("not yet")); }); return ref; }
    return { ok: true };
  });
  const key = createDraft(replyFields("forward", notCaptured(), account, { forwardRefs: [] }));
  fetchForwardFiles(key, { threadId: 7, messageId: 3, accountId: 1 });
  await vi.advanceTimersByTimeAsync(FORWARD_FILE_DELAYS[1] + FORWARD_FILE_DELAYS[2] + 1);
  expect(tries).toBe(3);
  // a refetch lands while the last retry runs: its check starts (and will fail late)
  useThreads.setState({ details: new Map([[7, captured()]]) });
  await vi.waitFor(() => expect(infos).toBe(1));
  releaseRetry();
  await flush();
  failFirst();
  await vi.waitFor(() => expect(useDrafts.getState().drafts[key]!.attachments).toEqual([ref]));
  expect(useForwardFiles.getState()[key]).toBeUndefined();
});

it("From changed during the last retry waits for the original's account instead of giving up", async () => {
  vi.useFakeTimers();
  backend(notCaptured());
  let tries = 0, releaseRetry!: () => void;
  const retryGate = new Promise<void>((r) => { releaseRetry = r; });
  rpc.mockImplementation(async (method: string) => {
    if (method === "attachments.retry") { tries++; if (tries === 3) await retryGate; return { ok: true }; }
    if (method === "threads.get") return tries >= 3 ? captured() : notCaptured();
    if (method === "attachments.info") return ref;
    return { ok: true };
  });
  const key = createDraft(replyFields("forward", notCaptured(), account, { forwardRefs: [] }));
  fetchForwardFiles(key, { threadId: 7, messageId: 3, accountId: 1 });
  await vi.advanceTimersByTimeAsync(FORWARD_FILE_DELAYS[1] + FORWARD_FILE_DELAYS[2] + 1);
  expect(tries).toBe(3);
  editDraft(key, { accountId: 2 });
  releaseRetry();
  await vi.waitFor(() => expect(useForwardFiles.getState()[key]).toEqual({ status: "account", account: "source@test.com" }));
  await flush();
  expect(useForwardFiles.getState()[key]?.status).toBe("account");
  editDraft(key, { accountId: 1 });
  await vi.waitFor(() => expect(useDrafts.getState().drafts[key]!.attachments).toEqual([ref]));
});

it("names the files in English and Spanish", async () => {
  expect(t("compose.forwardFiles.failed", { count: 1, names: "report.pdf" })).toBe("Couldn’t get report.pdf, so this forward won’t include it.");
  expect(t("compose.forwardFiles.failed", { count: 2, names: "a.pdf and b.pdf" })).toBe("Couldn’t get a.pdf and b.pdf, so this forward won’t include them.");
});

describe("plan 392: Send and a forward's files", () => {
  const sends = () => rpc.mock.calls.filter(([method]) => method === "compose.send" || method === "compose.hold");
  async function forward(detail: ThreadDetail) {
    const b = backend(detail);
    await openCompose("forward", 7);
    const key = theDraft().key;
    editDraft(key, { toText: "ana@example.test" });
    return { ...b, key };
  }

  it("waits while the files are coming (Attaching files…), then sends with them", async () => {
    vi.useFakeTimers();
    const { key } = await forward(notCaptured());
    await vi.waitFor(() => expect(retries()).toBe(1));
    await flush();
    const going = sendDraft(key);
    await flush();
    expect(useEmptySend.getState()).toMatchObject({ key, reason: "attaching" });
    expect(sends()).toEqual([]);
    useThreads.setState({ details: new Map([[7, captured()]]) });
    expect(await going).toBe(true);
    expect(useEmptySend.getState().key).toBeNull();
    expect(sends()).toHaveLength(1);
    expect((sends()[0]![1] as { attachments?: AttachmentRef[] }).attachments).toEqual([ref]);
  });

  it("files that couldn't come ask Send without the attachments?, and the next Send is the answer", async () => {
    vi.useFakeTimers();
    const { key } = await forward(notCaptured());
    await vi.advanceTimersByTimeAsync(FORWARD_FILE_DELAYS[1] + FORWARD_FILE_DELAYS[2]);
    await flush();
    expect(useForwardFiles.getState()[key]?.status).toBe("failed");
    expect(await sendDraft(key)).toBe(false);
    expect(useEmptySend.getState()).toMatchObject({ key, reason: "files" });
    expect(sends()).toEqual([]);
    expect(await sendDraft(key)).toBe(true);
    expect(sends()).toHaveLength(1);
  });

  it("Cancel while attaching sends nothing, and a forward whose files are in sends at once", async () => {
    vi.useFakeTimers();
    const { key } = await forward(notCaptured());
    await vi.waitFor(() => expect(retries()).toBe(1));
    await flush();
    const going = sendDraft(key);
    await flush();
    expect(useEmptySend.getState().reason).toBe("attaching");
    clearEmptySend(key);
    expect(await going).toBe(false);
    expect(sends()).toEqual([]);
    expect(useDrafts.getState().drafts[key]?.sending).toBeFalsy();
    resetForwardFiles();
    forgetDraft(key);

    const ready = await forward(captured());
    await vi.waitFor(() => expect(useDrafts.getState().drafts[ready.key]!.attachments).toEqual([ref]));
    expect(await sendDraft(ready.key)).toBe(true);
    expect(sends()).toHaveLength(1);
  });

  it.each([{ toText: "someone-else@example.test" }, { sendAs: "studio@example.test" }])("changing %o while Send waits cancels that Send", async (patch) => {
    vi.useFakeTimers();
    const { key } = await forward(notCaptured());
    await vi.waitFor(() => expect(retries()).toBe(1));
    await flush();
    const going = sendDraft(key);
    await flush();
    expect(useEmptySend.getState().reason).toBe("attaching");
    editDraft(key, patch);
    expect(await going).toBe(false);
    expect(sends()).toEqual([]);
    expect(useEmptySend.getState().key).toBeNull();
  });

  it("a forward made into a reply while Send waits goes nowhere, though its tries end first (round 2 #1)", async () => {
    vi.useFakeTimers();
    const { key } = await forward(notCaptured());
    // written: no other question would stop it
    editDraft(key, { bodyText: "See the report below." });
    await vi.waitFor(() => expect(retries()).toBe(1));
    await flush();
    const going = sendDraft(key);
    await flush();
    // the forward's tries are told first (they stop: nothing owed), the Send's watch after
    useDrafts.setState((s) => ({ drafts: { ...s.drafts, [key]: { ...s.drafts[key]!, mode: "reply", forwardOfMessageId: null } } }));
    expect(await going).toBe(false);
    expect(sends()).toEqual([]);
  });

  it("Cancel reaches a Send still looking at the original after a reload, and a file added meanwhile stops it (round 2 #4, #7)", async () => {
    vi.useFakeTimers();
    const { key } = await forward(captured());
    await vi.waitFor(() => expect(useDrafts.getState().drafts[key]!.attachments).toEqual([ref]));
    resetForwardFiles();
    useThreads.setState({ details: new Map() });
    let read!: () => void;
    let reading = new Promise<void>((r) => { read = r; });
    rpc.mockImplementation(async (method: string, p: { assetId?: string }) => {
      if (method === "threads.get") { await reading; return captured(); }
      if (method === "attachments.info") return { ...ref, assetId: p.assetId! };
      return { ok: true };
    });
    // the row shows at once, before the original is read
    const cancelled = sendDraft(key);
    await flush();
    expect(useEmptySend.getState()).toMatchObject({ key, reason: "attaching" });
    clearEmptySend(key);
    read();
    expect(await cancelled).toBe(false);
    expect(sends()).toEqual([]);

    // again, with a file of the person's still going up when the original's are all there
    resetForwardFiles();
    useThreads.setState({ details: new Map() });
    reading = new Promise<void>((r) => { read = r; });
    const going = sendDraft(key);
    await flush();
    useAttachmentUploads.setState((s) => ({ keys: new Set([...s.keys, key]) }));
    read();
    expect(await going).toBe(false);
    expect(sends()).toEqual([]);
    useAttachmentUploads.setState((s) => ({ keys: new Set([...s.keys].filter((k) => k !== key)) }));
  });

  it("files found too large while Send waits are asked about, never sent without (Codex code review #6)", async () => {
    const big = { ...ref, size: 30 * 1024 * 1024 };
    const server = backend(captured(big));
    // the file's check is still out when Send is pressed (nothing said about the files yet)
    let checked!: () => void;
    const checking = new Promise<void>((r) => { checked = r; });
    let infos = 0;
    rpc.mockImplementation(async (method: string) => {
      if (method === "threads.get") return captured(big);
      // the open's own check finds it not ready; the tries' check answers once released
      if (method === "attachments.info") { if (infos++ === 0) throw new Error("not ready"); await checking; return big; }
      return { ok: true };
    });
    server.set(captured(big));
    await openCompose("forward", 7);
    const key = theDraft().key;
    editDraft(key, { toText: "ana@example.test" });
    await flush();
    expect(useForwardFiles.getState()[key]).toBeUndefined();
    const going = sendDraft(key);
    await flush();
    checked();
    expect(await going).toBe(false);
    expect(useForwardFiles.getState()[key]).toEqual({ status: "tooLarge" });
    expect(useEmptySend.getState()).toMatchObject({ key, reason: "files" });
    expect(sends()).toEqual([]);
  });

  it("an original whose capture found no files sends at once; one never captured has its files looked for, whatever it says (after landing, Codex review #1)", async () => {
    const { key } = await forward(thread({ hasAttachments: false, attachmentState: "complete", attachments: [] }));
    await vi.waitFor(() => expect(forwardFilesHeld().sessions).toBe(0));
    expect(await sendDraft(key)).toBe(true);
    expect(sends()).toHaveLength(1);
    expect(retries()).toBe(0);
    resetForwardFiles();
    forgetDraft(key);

    // IMAP says "has attachments" only of parts marked so: an inline PDF still comes, so nothing is assumed
    const { key: other } = await forward(thread({ hasAttachments: false, attachmentState: "pending", attachments: [], bodyState: "full", bodyHtml: "<p>source</p>" }));
    await vi.waitFor(() => expect(retries()).toBe(1));
    expect(useForwardFiles.getState()[other]?.status).toBe("fetching");
  });

  /** a forward opened with the capture retry never answering (it may take two minutes, three times over) */
  async function hanging() {
    backend(notCaptured());
    rpc.mockImplementation(async (method: string, p: { assetId?: string }) => {
      if (method === "threads.get") return notCaptured();
      if (method === "attachments.info") return { ...ref, assetId: p.assetId! };
      if (method === "attachments.retry") return new Promise(() => {});
      return { ok: true };
    });
    await openCompose("forward", 7);
    const key = theDraft().key;
    editDraft(key, { toText: "ana@example.test" });
    await vi.waitFor(() => expect(retries()).toBe(1));
    await flush();
    return key;
  }

  it("files that never settle hold Send no longer than its bound, then Send without the attachments? (after landing)", async () => {
    vi.useFakeTimers();
    const key = await hanging();
    const going = sendDraft(key);
    await flush();
    expect(useEmptySend.getState()).toMatchObject({ key, reason: "attaching" });
    await vi.advanceTimersByTimeAsync(FORWARD_SEND_WAIT_MS - 1);
    expect(useEmptySend.getState().reason).toBe("attaching");
    await vi.advanceTimersByTimeAsync(1);
    expect(await going).toBe(false);
    // asked once the wait ended, not by a press (the row puts focus on its Cancel)
    expect(useEmptySend.getState()).toMatchObject({ key, reason: "files", waited: true });
    expect(sends()).toEqual([]);
    expect(await sendDraft(key)).toBe(true);
    expect(sends()).toHaveLength(1);
  });

  it("put away just as the bound passes, the wait asks nothing (after landing, Codex review #4)", async () => {
    vi.useFakeTimers();
    const key = await hanging();
    const going = sendDraft(key);
    await flush();
    // the bound's timer and Cancel in the same turn, before the wait resumes
    vi.advanceTimersByTime(FORWARD_SEND_WAIT_MS);
    clearEmptySend(key);
    expect(await going).toBe(false);
    expect(useEmptySend.getState().key).toBeNull();
    expect(sends()).toEqual([]);
  });

  it("the bound and Cancel reach a Send whose look at the original hasn't answered, and that look starts nothing late (after landing, Codex review #6)", async () => {
    vi.useFakeTimers();
    const { key } = await forward(notCaptured());
    await vi.waitFor(() => expect(retries()).toBe(1));
    await flush();
    let read!: () => void;
    const reading = () => new Promise<void>((r) => { read = r; });
    let blocked = reading();
    rpc.mockImplementation(async (method: string, p: { assetId?: string }) => {
      if (method === "threads.get") { await blocked; return notCaptured(); }
      if (method === "attachments.info") return { ...ref, assetId: p.assetId! };
      return { ok: true };
    });
    // a reload: this device forgets the forward's files
    resetForwardFiles();
    useThreads.setState({ details: new Map() });
    const timed = sendDraft(key);
    await flush();
    await vi.advanceTimersByTimeAsync(FORWARD_SEND_WAIT_MS);
    expect(await timed).toBe(false);
    expect(useEmptySend.getState()).toMatchObject({ key, reason: "files" });
    read();
    await flush();

    clearEmptySend(key);
    resetForwardFiles();
    useThreads.setState({ details: new Map() });
    blocked = reading();
    const cancelled = sendDraft(key);
    await flush();
    clearEmptySend(key);
    // answered while the original is still being read
    expect(await cancelled).toBe(false);
    read();
    await flush();
    expect(forwardFilesHeld().sessions).toBe(0);
    expect(sends()).toEqual([]);
  });

  it("starting the tries over while Send waits never lets it go without the files (after landing, Codex review #2)", async () => {
    backend(captured());
    let checked!: () => void;
    const checking = new Promise<void>((r) => { checked = r; });
    let infos = 0;
    rpc.mockImplementation(async (method: string, p: { assetId?: string }) => {
      if (method === "threads.get") return captured();
      // the open's own check finds it not ready; the tries' checks answer once released
      if (method === "attachments.info") { if (infos++ === 0) throw new Error("not ready"); await checking; return { ...ref, assetId: p.assetId! }; }
      return { ok: true };
    });
    await openCompose("forward", 7);
    const key = theDraft().key;
    editDraft(key, { toText: "ana@example.test" });
    await flush();
    // nothing said about the files yet: the check is out
    expect(useForwardFiles.getState()[key]).toBeUndefined();
    const going = sendDraft(key);
    await flush();
    expect(useEmptySend.getState().reason).toBe("attaching");
    retryForwardFiles(key);
    await flush();
    expect(sends()).toEqual([]);
    expect(useEmptySend.getState().reason).toBe("attaching");
    checked();
    expect(await going).toBe(true);
    expect((sends()[0]![1] as { attachments?: AttachmentRef[] }).attachments).toEqual([ref]);
  });

  it("Send without the attachments? answers for the original it was asked about, never for another the draft forwards now (after landing, Codex review #3)", async () => {
    vi.useFakeTimers();
    const { key } = await forward(notCaptured());
    await vi.advanceTimersByTimeAsync(FORWARD_FILE_DELAYS[1] + FORWARD_FILE_DELAYS[2]);
    await flush();
    expect(await sendDraft(key)).toBe(false);
    expect(useEmptySend.getState()).toMatchObject({ key, reason: "files", forwardOf: 3 });
    // the draft now forwards another message (converted in place), its files not known here
    useDrafts.setState((s) => ({ drafts: { ...s.drafts, [key]: { ...s.drafts[key]!, forwardOfMessageId: 4 } } }));
    expect(await sendDraft(key)).toBe(false);
    expect(sends()).toEqual([]);
    expect(useEmptySend.getState()).toMatchObject({ key, reason: "files", forwardOf: 4 });
  });

  it("Try again after the files couldn't come: Send waits for the new try, never asks at once (after landing, round 2 #3)", async () => {
    vi.useFakeTimers();
    const { key } = await forward(notCaptured());
    await vi.advanceTimersByTimeAsync(FORWARD_FILE_DELAYS[1] + FORWARD_FILE_DELAYS[2]);
    await flush();
    expect(useForwardFiles.getState()[key]?.status).toBe("failed");
    retryForwardFiles(key);
    const going = sendDraft(key);
    await flush();
    expect(useEmptySend.getState()).toMatchObject({ key, reason: "attaching" });
    useThreads.setState({ details: new Map([[7, captured()]]) });
    expect(await going).toBe(true);
    expect((sends()[0]![1] as { attachments?: AttachmentRef[] }).attachments).toEqual([ref]);
  });

  it("a question after a timed-out forward's is asked as by a press, nothing of the wait carried over (after landing, round 2 #6)", async () => {
    vi.useFakeTimers();
    const key = await hanging();
    const going = sendDraft(key);
    await flush();
    await vi.advanceTimersByTimeAsync(FORWARD_SEND_WAIT_MS);
    expect(await going).toBe(false);
    expect(useEmptySend.getState()).toMatchObject({ key, reason: "files", waited: true });
    // Send on another draft, written nothing: its question replaces this one whole
    const blank = createDraft({ ...replyFields("reply", notCaptured(), account), toText: "ana@example.test", quotedText: "" });
    expect(await sendDraft(blank)).toBe(false);
    expect(useEmptySend.getState()).toMatchObject({ key: blank, reason: "empty", waited: false });
  });

  it("after a reload, an original that can't be looked at is asked about (Codex code review #5)", async () => {
    vi.useFakeTimers();
    const { key } = await forward(notCaptured());
    await vi.waitFor(() => expect(retries()).toBe(1));
    await flush();
    // a reload: this device forgets the forward's files; the conversation can't be read now
    resetForwardFiles();
    useThreads.setState({ details: new Map() });
    rpc.mockImplementation(async (method: string) => { if (method === "threads.get") throw new Error("offline"); return { ok: true }; });
    expect(await sendDraft(key)).toBe(false);
    expect(useEmptySend.getState()).toMatchObject({ key, reason: "files" });
    expect(sends()).toEqual([]);
  });

  it("plan 545: a removed original file stays removed across reload, recapture with a new assetId, and while a pending sibling is adopted", async () => {
    const sibling: AttachmentRef = { assetId: "22222222-2222-4222-8222-222222222222", filename: "slides.pdf", mime: "application/pdf", size: 900, contentId: null };
    const bothCaptured = (): ThreadDetail => ({
      ...captured(),
      messages: [{ ...captured().messages[0]!, attachments: [{ id: 1, ...ref }, { id: 2, ...sibling }] }],
    });
    const onePending = (): ThreadDetail => ({
      ...captured(),
      messages: [{ ...captured().messages[0]!, attachmentState: "pending", attachments: [{ id: 1, ...ref }, { id: 2, filename: sibling.filename, mime: sibling.mime, size: sibling.size }] }],
    });
    const server = backend(onePending());
    await openCompose("forward", 7);
    const key = theDraft().key;
    editDraft(key, { toText: "ana@example.test", bodyText: "FYI" });
    await vi.waitFor(() => expect(useDrafts.getState().drafts[key]!.attachments).toEqual([ref]));
    // Remove report.pdf via the shared chip-removal helper
    editDraft(key, removeDraftAttachment(useDrafts.getState().drafts[key]!, ref.assetId, { sourceParts: onePending().messages[0]!.attachments }));
    expect(useDrafts.getState().drafts[key]!.attachments).toEqual([]);
    expect(useDrafts.getState().drafts[key]!.forwardExcluded).toEqual([expect.objectContaining({ assetId: ref.assetId, filename: ref.filename })]);
    // Simulate reload: clear forward-files memory and thread cache; original also recaptures report.pdf with a brand-new assetId while sibling finishes capturing
    resetForwardFiles();
    useThreads.setState({ details: new Map() });
    const recaptured: ThreadDetail = {
      ...bothCaptured(),
      messages: [{ ...bothCaptured().messages[0]!, attachments: [{ id: 1, ...ref, assetId: "99999999-9999-4999-8999-999999999999" }, { id: 2, ...sibling }] }],
    };
    server.set(recaptured);
    expect(await sendDraft(key)).toBe(true);
    // Excluded report.pdf must NOT be sent, while uncaptured sibling slides.pdf WAS adopted and sent
    expect((sends()[0]![1] as { attachments?: AttachmentRef[] }).attachments).toEqual([sibling]);
  });

  it("plan 545: a pre-migration legacy forward (forwardExcluded === null) fails closed on Send instead of silently re-attaching missing originals", async () => {
    const server = backend(captured());
    const key = createDraft({ ...replyFields("forward", captured(), account, { forwardRefs: [] }), toText: "ana@example.test", bodyText: "Sending without file", forwardExcluded: null });
    server.set(captured());
    expect(await sendDraft(key)).toBe(false);
    expect(useEmptySend.getState()).toMatchObject({ key, reason: "files" });
    expect(useDrafts.getState().drafts[key]!.attachments).toEqual([]);
    expect(sends()).toEqual([]);
  });

  it("plan 545: removing a chip while Send waits cancels Send via fileEditRev", async () => {
    vi.useFakeTimers();
    const { key } = await forward(notCaptured());
    editDraft(key, { bodyText: "See attached" });
    await vi.waitFor(() => expect(retries()).toBe(1));
    await flush();
    const going = sendDraft(key);
    await flush();
    expect(useEmptySend.getState().reason).toBe("attaching");
    editDraft(key, { attachments: [] });
    expect(await going).toBe(false);
    expect(sends()).toEqual([]);
  });

  it("plan 545: a restored cross-account forward (threadId === null) resolves its original via drafts.sourceContext", async () => {
    const server = backend(captured());
    const key = createDraft({ ...replyFields("forward", captured(), account, { forwardRefs: [] }), threadId: null, toText: "ana@example.test", bodyText: "FYI", forwardExcluded: [{ assetId: ref.assetId, filename: ref.filename, mime: ref.mime, size: ref.size }] });
    server.set(captured());
    expect(await sendDraft(key)).toBe(true);
    expect((sends()[0]![1] as { attachments?: AttachmentRef[] }).attachments).toEqual([]);
  });

  it("plan 545 (Codex #1 & #2): manual-upload tracking is per-draft bounded and conversion preserves removal-only work with Undo", async () => {
    const { manualAttachmentIds } = await import("./attachments");
    const { removeDraftAttachment } = await import("@terno/client/forward-attachments");
    const { runUndo, useSnack } = await import("./snack");
    const { composeLanding } = await import("./compose");
    const detail = captured();
    const server = backend(detail);
    server.set(detail);
    // Per-draft manualAttachmentIds is empty for a new forward draft (even if another draft uploaded the same assetId earlier)
    const key = createDraft({ ...replyFields("forward", detail, account, { forwardRefs: [ref] }), forwardExcluded: [] });
    expect(manualAttachmentIds(key).size).toBe(0);
    // Remove the only attachment, reset localRev to simulate reload, and convert to Reply
    const removed = removeDraftAttachment(useDrafts.getState().drafts[key]!, ref.assetId, { manualAssetIds: manualAttachmentIds(key), sourceParts: [ref] });
    editDraft(key, removed);
    useDrafts.setState((s) => ({ drafts: { ...s.drafts, [key]: { ...s.drafts[key]!, localRev: 0, savedRev: 0 } } }));
    useSnack.setState({ undo: null, current: null });
    await composeLanding("reply", detail.thread.id);
    const undo = useSnack.getState().undo;
    expect(undo).not.toBeNull();
    // Undoing conversion restores the forward with its exclusion intact
    await runUndo(undo!);
    const restored = useDrafts.getState().drafts[key]!;
    expect(restored.mode).toBe("forward");
    expect(restored.forwardExcluded).toHaveLength(1);
    expect(restored.attachments).toEqual([]);
  });
});
