// @vitest-environment jsdom
/**
 * Plan 434: the reply's "Proposal.pdf · You sent it to Ana on … · Attach" line. One backend look per opened reply, none
 * without an ask or for mail that can't ask; Attach joins the file (fetching it first when it isn't on the device), the
 * chip's removal brings the line back, × puts it away, and focus goes back to the text only from the line itself.
 */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Account, Address, MessageDetail, SentFiles, ThreadDetail } from "@terno/core";

const { call, snackError } = vi.hoisted(() => ({ call: vi.fn(), snackError: vi.fn() }));
vi.mock("~/rpc/connection", () => ({ client: { call } }));
vi.mock("~/lib/snack", async (importOriginal) => ({ ...await importOriginal<typeof import("~/lib/snack")>(), snack: Object.assign(vi.fn(), { error: snackError }) }));
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
vi.stubGlobal("matchMedia", (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {} }));
const { SentFileOfferLine } = await import("./sent-file-offer");
const { useSentFileOffer, resetSentFileOffers, findPartAgain, readAsk } = await import("~/lib/sent-file-offer");
const { ReplyOffers } = await import("./reply-offers");
const { createDraft, editDraft, flushDraft, forgetDraft, setDraftTransport, useDrafts } = await import("~/lib/drafts");
const { replyFields } = await import("~/lib/compose-fields");
const { getApp, setApp } = await import("~/state/app");
const { useThreads } = await import("~/state/threads");
const { useAttachmentUploads } = await import("~/lib/attachments");

const me = { id: 1, email: "me@test.com", kind: "imap" } as Account;
const A = (name: string, email: string): Address => ({ name, email });
const ana = A("Ana Ruiz", "ana@test.com");
const ASSET = "00000000-0000-4000-8000-000000000001";
const file = { id: 40, filename: "Proposal_v3.pdf", mime: "application/pdf", size: 1200, contentId: null, assetId: ASSET };
const sentBefore = (over: Partial<SentFiles> = {}): SentFiles => ({ messageId: 30, threadId: 2, date: Date.UTC(2026, 2, 12, 10), recipients: [ana.email], files: [file], ...over });

function thread(body: string, o: Partial<MessageDetail> = {}, spam = false): ThreadDetail {
  return {
    thread: { id: 7, accountId: 1, subject: "plans", inSpam: spam, inTrash: false, inInbox: true },
    messages: [{ id: 3, accountId: 1, isSent: false, from: ana, replyTo: [], to: [A("Me", me.email)], cc: [], subject: "plans", date: 0, snippet: body, bodyText: body, attachments: [], listId: null, ...o }],
  } as unknown as ThreadDetail;
}

let sent: SentFiles[];
let looks = 0;
beforeEach(() => {
  sent = [sentBefore()];
  looks = 0;
  call.mockImplementation(async (method: string, p: { only?: number }) => {
    if (method === "attachments.sentFiles") { if (!p.only) looks++; return { sent }; }
    if (method === "attachments.info") return { ...file, assetId: ASSET };
    return {};
  });
  setDraftTransport(async () => ({ id: 1, revision: 1 }));
});

let root: Root | null = null, host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null; host = null;
  for (const key of Object.keys(useDrafts.getState().drafts)) forgetDraft(key);
  resetSentFileOffers();
  useThreads.setState({ details: new Map() });
  call.mockReset();
  snackError.mockReset();
});

function Harness({ draftKey }: { draftKey: string }): ReactNode {
  const d = useDrafts((s) => s.drafts[draftKey]);
  const offer = useSentFileOffer(d, 7);
  return (
    <form data-testid="composer" data-draft-key={draftKey}>
      <div data-testid="body" tabIndex={-1} />
      {offer && d ? <SentFileOfferLine draftKey={draftKey} accountId={d.accountId} offer={offer} /> : null}
    </form>
  );
}

async function open(detail: ThreadDetail): Promise<string> {
  setApp({ accounts: [me], selectedId: 7, checked: new Set(), scope: null, draftFocus: null });
  useThreads.setState({ details: new Map([[7, detail]]) });
  const key = createDraft(replyFields("reply", detail, me));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => { root!.render(<Harness draftKey={key} />); });
  await act(async () => { await Promise.resolve(); });
  return key;
}

const line = () => host!.querySelector("[data-testid=compose-sent-file]");
const click = async (testId: string) => { await act(async () => { (host!.querySelector(`[data-testid=${testId}]`) as HTMLElement).click(); }); };

it("a reply to “can you send me the proposal again?” offers the one file sent to the asker, from one look", async () => {
  const key = await open(thread("Hi! Could you send me the proposal again? Thanks"));
  expect(line()?.textContent).toMatch(/^Proposal_v3\.pdf · You sent it to Ana on .+ · Attach$/);
  expect(line()?.getAttribute("aria-label")).toBe("A file you sent before");
  expect(host!.querySelector("[data-testid=compose-sent-file-attach]")?.getAttribute("aria-label")).toBe("Attach Proposal_v3.pdf");
  // typing starts nothing
  await act(async () => { editDraft(key, { bodyText: "Sure, here", bodyHtml: "<p>Sure, here</p>" }); });
  await act(async () => { editDraft(key, { bodyText: "Sure, here it is", bodyHtml: "<p>Sure, here it is</p>" }); });
  expect(looks).toBe(1);
});

it("nothing is asked of the backend without an ask, or for mail that can't ask (Spam, a list's)", async () => {
  await open(thread("Thanks for the proposal, see you Tuesday"));
  expect(line()).toBeNull();
  act(() => root!.unmount());
  await open(thread("Could you send me the proposal again?", {}, true));
  act(() => root!.unmount());
  await open(thread("Could you send me the proposal again?", { listId: "team.example.com" }));
  expect(line()).toBeNull();
  expect(looks).toBe(0);
});

it("someone added to the reply keeps the line, and Attach still joins the file (the owner: “it should not disappear”)", async () => {
  const key = await open(thread("Could you send me the proposal again?"));
  expect(line()).not.toBeNull();
  await act(async () => { editDraft(key, { ccText: "bob@test.com" }); });
  expect(line()).not.toBeNull();
  await click("compose-sent-file-attach");
  await vi.waitFor(() => expect(useDrafts.getState().drafts[key]!.attachments?.map((a) => a.assetId)).toEqual([ASSET]));
  expect(snackError).not.toHaveBeenCalled();
});

it("Attach joins the file and goes; removing the chip brings the line back; focus returns to the text from the line", async () => {
  const key = await open(thread("Could you send me the proposal again?"));
  host!.querySelector<HTMLElement>("[data-testid=compose-sent-file-attach]")!.focus();
  await click("compose-sent-file-attach");
  await vi.waitFor(() => expect(useDrafts.getState().drafts[key]!.attachments?.map((a) => a.assetId)).toEqual([ASSET]));
  await vi.waitFor(() => expect(getApp().draftFocus).toMatchObject({ key, target: "body" }));
  expect(useAttachmentUploads.getState().keys.has(key)).toBe(false);
  expect(line()).toBeNull();
  await act(async () => { editDraft(key, { attachments: [] }); });
  expect(line()).not.toBeNull();
  expect(snackError).not.toHaveBeenCalled();
});

it("a file not on this device is asked of the mail server first; one that doesn't come says so in plain words", async () => {
  sent = [sentBefore({ files: [{ ...file, assetId: undefined }] })];
  const key = await open(thread("Could you resend the proposal? Mine got lost"));
  expect(line()).not.toBeNull();
  // the server never brings it: the part read again still has no bytes
  await click("compose-sent-file-attach");
  await vi.waitFor(() => expect(snackError).toHaveBeenCalledWith("Couldn’t get Proposal_v3.pdf from your mail server. Try again."));
  expect(call).toHaveBeenCalledWith("attachments.retry", { accountId: 1, messageId: 30 });
  expect(useDrafts.getState().drafts[key]!.attachments ?? []).toEqual([]);
  // it came this time: the part is found again (its row id changed) and joins
  sent = [sentBefore({ files: [{ ...file, id: 41 }] })];
  await click("compose-sent-file-attach");
  await vi.waitFor(() => expect(useDrafts.getState().drafts[key]!.attachments?.map((a) => a.assetId)).toEqual([ASSET]));
});

it("× puts the line away for this draft; someone who moved on keeps their place", async () => {
  await open(thread("Can you resend the W-9?"));
  sent = [];
  expect(line()).toBeNull();
  act(() => root!.unmount());
  resetSentFileOffers();
  sent = [sentBefore({ files: [{ ...file, filename: "W9 2026.pdf" }] })];
  const key = await open(thread("Can you resend the W-9?"));
  expect(line()).not.toBeNull();
  expect(host!.querySelector("[data-testid=compose-sent-file-dismiss]")?.getAttribute("aria-label")).toBe("Don’t suggest W9 2026.pdf");
  const elsewhere = document.createElement("input");
  document.body.append(elsewhere);
  elsewhere.focus();
  await click("compose-sent-file-dismiss");
  expect(line()).toBeNull();
  expect(getApp().draftFocus).toBeNull();
  expect(document.activeElement).toBe(elsewhere);
  elsewhere.remove();
  await act(async () => { editDraft(key, { bodyText: "x", bodyHtml: "<p>x</p>" }); });
  expect(line()).toBeNull();
  // the owner: it sticks: kept with the draft for the message that asked, so forgetting what's in memory (a restart) doesn't bring it back
  const source = useDrafts.getState().drafts[key]!.inReplyToMessageId!;
  expect(useDrafts.getState().drafts[key]!.checks?.sentFile).toEqual([source]);
  act(() => root!.unmount());
  resetSentFileOffers();
  root = createRoot(host!);
  await act(async () => { root!.render(<Harness draftKey={key} />); });
  await act(async () => { await Promise.resolve(); });
  expect(line()).toBeNull();
});

it("a part read again is found by what it is and its place among twins", () => {
  const twin = (id: number) => ({ ...file, id, assetId: undefined });
  expect(findPartAgain([{ ...twin(11), assetId: "b" }, { ...twin(12), assetId: "c" }], [twin(1), twin(2)], twin(2))?.assetId).toBe("c");
  expect(findPartAgain([{ ...twin(11), filename: "Other.pdf" }], [twin(1)], twin(1))).toBeUndefined();
});

describe("Codex code review", () => {
  it("a preview isn't read for an ask: with no body yet, nothing is looked up", async () => {
    await open(thread("Thanks, got it. On Tue, Ana wrote: Could you resend the proposal?", { bodyText: null }));
    expect(line()).toBeNull();
    expect(looks).toBe(0);
  });

  it("a look that fails isn't kept: the reply's next opening looks again", async () => {
    call.mockImplementation(async (method: string) => {
      if (method === "attachments.sentFiles") { looks++; if (looks === 1) throw new Error("busy"); return { sent }; }
      return {};
    });
    await open(thread("Could you send me the proposal again?"));
    expect(line()).toBeNull();
    act(() => root!.unmount());
    host!.remove();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const key = Object.keys(useDrafts.getState().drafts)[0]!;
    await act(async () => { root!.render(<Harness draftKey={key} />); });
    await act(async () => { await Promise.resolve(); });
    expect(looks).toBe(2);
    expect(line()).not.toBeNull();
  });

  it("the name clicked on a file not on this device: once its bytes are asked for, the next click opens what came", async () => {
    sent = [sentBefore({ files: [{ ...file, assetId: undefined }] })];
    await open(thread("Could you send me the proposal again?"));
    const name = () => host!.querySelector("[data-testid=compose-sent-file-open]")!;
    expect(name().getAttribute("aria-label")).toMatch(/Unavailable offline/);
    sent = [sentBefore({ files: [{ ...file, id: 41 }] })];
    await click("compose-sent-file-open");
    await vi.waitFor(() => expect(name().getAttribute("aria-label")).toBe("Open Proposal_v3.pdf 1 KB"));
    expect(call).toHaveBeenCalledWith("attachments.retry", { accountId: 1, messageId: 30 });
  });

  it("a collapsed reply starts nothing", async () => {
    setApp({ accounts: [me], selectedId: 7, checked: new Set(), scope: null, draftFocus: null });
    const detail = thread("Could you send me the proposal again?");
    useThreads.setState({ details: new Map([[7, detail]]) });
    const key = createDraft({ ...replyFields("reply", detail, me), uiState: "collapsed" });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => { root!.render(<Harness draftKey={key} />); });
    expect(looks).toBe(0);
  });

  it("the first file waits for the draft as it was to be saved (its From with it), then joins in a save of its own", async () => {
    const saves: { attachments?: unknown[] }[] = [];
    // a store that answers each save with the draft it kept
    setDraftTransport(async (_m, p) => {
      saves.push(p as { attachments?: unknown[] });
      return { ...(p as object), id: 1, generation: "g", revision: saves.length, presentationThreadId: 7 };
    });
    const key = await open(thread("Could you send me the proposal again?"));
    await act(async () => { editDraft(key, { bodyText: "Sure", bodyHtml: "<p>Sure</p>" }); await flushDraft(key); });
    expect(useDrafts.getState().drafts[key]!.id).toBe(1);
    await act(async () => { editDraft(key, { bodyText: "Here", bodyHtml: "<p>Here</p>" }); });
    const before = saves.length;
    await click("compose-sent-file-attach");
    await vi.waitFor(() => expect(useDrafts.getState().drafts[key]!.attachments?.length).toBe(1));
    await vi.waitFor(() => expect(saves.length).toBe(before + 2));
    expect(saves[before]!.attachments ?? []).toEqual([]);
    expect(saves[before + 1]!.attachments).toHaveLength(1);
  });

  it("Attach stays focusable while files are being added", async () => {
    const key = await open(thread("Could you send me the proposal again?"));
    await act(async () => { useAttachmentUploads.setState({ keys: new Set([key]) }); });
    const attach = host!.querySelector("[data-testid=compose-sent-file-attach]")!;
    expect(attach.hasAttribute("disabled")).toBe(false);
    expect(attach.getAttribute("aria-disabled")).toBe("true");
    await act(async () => { useAttachmentUploads.setState({ keys: new Set() }); });
  });

  it("round 2: an HTML message's quoted history isn't read as its ask; its own words still are", () => {
    const flattened = "Thanks, I found it.\nOn Tue, Ana wrote:\nCould you resend the proposal?";
    expect(readAsk(flattened, '<div>Thanks, I found it.</div><div class="gmail_quote">On Tue, Ana wrote:<blockquote>Could you resend the proposal?</blockquote></div>')).toBeNull();
    expect(readAsk("Could you resend the proposal?\nOn Tue, I wrote: here", '<p>Could you resend the proposal?</p><div class="gmail_quote">On Tue, I wrote:<blockquote>here</blockquote></div>')).toEqual({ words: ["proposal"], kinds: [] });
    expect(readAsk("Could you resend the proposal?", "<p>Could you resend the proposal?</p>")).toEqual({ words: ["proposal"], kinds: [] });
  });

  it("round 2: the file line coming or going never remounts a focused “Add … to Cc”", async () => {
    const key = await open(thread("Could you send me the proposal again?"));
    const offerFor = () => ({ choice: { message: sentBefore(), file }, name: "Ana", source: 3, threadId: 7 });
    const bob = [A("Bob Lee", "bob@test.com")];
    const mount = document.createElement("div");
    document.body.append(mount);
    const r = createRoot(mount);
    await act(async () => { r.render(<ReplyOffers draftKey={key} accountId={1} ccAdds={bob} sentFile={null} />); });
    const cc = mount.querySelector<HTMLElement>("[data-testid=compose-cc-others]")!;
    cc.focus();
    await act(async () => { r.render(<ReplyOffers draftKey={key} accountId={1} ccAdds={bob} sentFile={offerFor()} />); });
    expect(mount.querySelector("[data-testid=compose-sent-file]")).not.toBeNull();
    expect(document.activeElement).toBe(cc);
    await act(async () => { r.render(<ReplyOffers draftKey={key} accountId={1} ccAdds={bob} sentFile={null} />); });
    expect(document.activeElement).toBe(cc);
    act(() => r.unmount());
    mount.remove();
  });
  it("the hairline follows “Add … to Cc” when it becomes another element (its tooltip gone): wrapped under the file, none (Codex's code review)", async () => {
    const key = await open(thread("Could you send me the proposal again?"));
    const offer = { choice: { message: sentBefore(), file }, name: "Ana", source: 3, threadId: 7 };
    const three = [A("Bob Lee", "bob@test.com"), A("Cara Diaz", "cara@test.com"), A("Dee Fox", "dee@test.com")];
    // the file's line ends at 20 px; Cc sits beside it, until its plain button sits under it
    let ccTop = 0;
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const id = this.dataset.testid;
      return (id === "compose-sent-file" ? { top: 0, bottom: 20, height: 20 } : id === "compose-cc-others" ? { top: ccTop, bottom: ccTop + 20, height: 20 } : { top: 0, bottom: 0, height: 0 }) as DOMRect;
    });
    const mount = document.createElement("div");
    document.body.append(mount);
    const r = createRoot(mount);
    await act(async () => { r.render(<div><ReplyOffers draftKey={key} accountId={1} ccAdds={three} sentFile={offer} /></div>); });
    expect(mount.querySelector("[data-testid=compose-cc-others]")!.hasAttribute("data-beside")).toBe(true);
    ccTop = 30;
    await act(async () => { r.render(<div><ReplyOffers draftKey={key} accountId={1} ccAdds={three.slice(0, 2)} sentFile={offer} /></div>); });
    expect(mount.querySelector("[data-testid=compose-cc-others]")!.hasAttribute("data-beside")).toBe(false);
    act(() => r.unmount());
    mount.remove();
    rect.mockRestore();
  });
});
