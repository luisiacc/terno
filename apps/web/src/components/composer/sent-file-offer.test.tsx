// @vitest-environment jsdom
/**
 * Plan 434: the reply's "Proposal.pdf  Ana asked for this · sent Mar 12 · Attach ×" row (the owner's pick C1: its own row). One backend look per opened reply, none
 * without an ask or for mail that can't ask; Attach joins the file (fetching it first when it isn't on the device), the
 * chip's removal brings the line back, × puts it away, and focus goes back to the text only from the line itself.
 */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Account, Address, MessageDetail, SentFiles, ThreadDetail } from "@terno/core";
import type { AppSettings } from "@terno/core/rpc";

const { call, snackError } = vi.hoisted(() => ({ call: vi.fn(), snackError: vi.fn() }));
vi.mock("~/rpc/connection", () => ({ client: { call } }));
vi.mock("~/lib/snack", async (importOriginal) => ({ ...await importOriginal<typeof import("~/lib/snack")>(), snack: Object.assign(vi.fn(), { error: snackError }) }));
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
vi.stubGlobal("matchMedia", (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {} }));
const { SentFileOfferRow } = await import("./sent-file-offer");
const { useSentFileOffer, resetSentFileOffers, findPartAgain, readAsk, askerText } = await import("~/lib/sent-file-offer");
const { createDraft, editDraft, flushDraft, forgetDraft, setDraftTransport, useDrafts } = await import("~/lib/drafts");
const { replyFields } = await import("~/lib/compose-fields");
const { getApp, setApp } = await import("~/state/app");
const { useThreads } = await import("~/state/threads");
const { useAttachmentUploads } = await import("~/lib/attachments");
const { calendarDay } = await import("~/lib/format");

const me = { id: 1, email: "me@test.com", kind: "imap" } as Account;
const A = (name: string, email: string): Address => ({ name, email });
const ana = A("Ana Ruiz", "ana@test.com");
const ASSET = "00000000-0000-4000-8000-000000000001";
const file = { id: 40, filename: "Proposal_v3.pdf", mime: "application/pdf", size: 1200, contentId: null, assetId: ASSET };
/** when Ana wrote: after the file went to her */
const ASKED = Date.UTC(2026, 3, 1, 9);
const sentBefore = (over: Partial<SentFiles> = {}): SentFiles => ({ messageId: 30, threadId: 2, date: Date.UTC(2026, 2, 12, 10), recipients: [ana.email], files: [file], ...over });

function thread(body: string, o: Partial<MessageDetail> = {}, spam = false): ThreadDetail {
  return {
    thread: { id: 7, accountId: 1, subject: "plans", inSpam: spam, inTrash: false, inInbox: true },
    messages: [{ id: 3, accountId: 1, isSent: false, from: ana, replyTo: [], to: [A("Me", me.email)], cc: [], subject: "plans", date: ASKED, snippet: body, bodyText: body, attachments: [], listId: null, ...o }],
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
      {offer && d ? <SentFileOfferRow draftKey={draftKey} accountId={d.accountId} offer={offer} /> : null}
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
  // the chip, then who asked and when it went, then Attach (the × is named, not worded); the day as the app writes it, whatever
  // the year and time zone the test runs in (Codex's code review)
  const day = calendarDay(sentBefore().date);
  const when = "date" in day ? `sent ${day.date}` : day.day === "today" ? "sent today" : "sent yesterday";
  expect(line()?.textContent).toBe(`Proposal_v3.pdfAna asked for this · ${when} · Attach`);
  expect(host!.querySelector("[data-testid=compose-sent-file-open] [data-slot=chip]")?.textContent).toBe("Proposal_v3.pdf");
  // outlined: offered, not one of the draft's filled attachment chips (the owner, after rating round 3)
  expect(host!.querySelector("[data-testid=compose-sent-file-open] [data-slot=chip]")?.getAttribute("data-variant")).toBe("outline");
  expect(host!.querySelector("[data-testid=compose-sent-file-when]")?.textContent).toBe(`Ana asked for this · ${when}`);
  // a long address gives way, never the day: the name truncates in a box of its own (Codex's code review)
  const [who, dayPart] = [...host!.querySelector("[data-testid=compose-sent-file-when]")!.children];
  expect(who!.className).toContain("truncate");
  expect(dayPart!.className).toContain("shrink-0");
  expect(dayPart!.textContent).toContain(when);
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
});

describe("plan 434's revision: where AI is offered, a model reads the ask", () => {
  type Asked = { accountId: number; replyTo: number; threadId: number; asked: number; text: string; files: { messageId: number; partId: number }[] };
  let asked: Asked[];
  let answer: (p: Asked) => Promise<{ index: number | null }>;
  const offerAi = () => setApp({ settings: { ai: { provider: "fake", model: "demo", keys: {}, keyUnreadable: false, baseURL: null, preset: null, hasKey: false, keyConfirmed: true } } as unknown as AppSettings });
  beforeEach(() => {
    asked = [];
    answer = async () => ({ index: 0 });
    const base = call.getMockImplementation()!;
    call.mockImplementation(async (method: string, p: Asked & { only?: number }) => {
      if (method === "ai.fileAsk") { asked.push(p); return answer(p); }
      return base(method, p);
    });
    offerAi();
  });
  afterEach(() => setApp({ settings: null }));
  const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
  const kindError = (aiErrorKind: string) => Object.assign(new Error("x"), { details: { aiErrorKind } });

  it("an ask in French: one look, one call with the asker's words and the files by id, and the model's pick offered; typing asks nothing", async () => {
    const key = await open(thread("Bonjour Ana ici. Pourriez-vous me renvoyer la proposition ? Merci"));
    await settle();
    expect(asked).toEqual([{ accountId: 1, replyTo: 3, threadId: 7, asked: ASKED, text: "Bonjour Ana ici. Pourriez-vous me renvoyer la proposition ? Merci", files: [{ messageId: 30, partId: 40 }] }]);
    expect(line()?.textContent).toMatch(/^Proposal_v3\.pdfAna asked for this · sent .+ · Attach$/);
    await act(async () => { editDraft(key, { bodyText: "Voilà", bodyHtml: "<p>Voilà</p>" }); });
    expect(looks).toBe(1);
    expect(asked).toHaveLength(1);
  });

  it("the model's none offers nothing, though the rules would have; an answer that isn't one neither", async () => {
    answer = async () => ({ index: null });
    await open(thread("Could you send me the proposal again?"));
    await settle();
    expect(asked).toHaveLength(1);
    expect(line()).toBeNull();
    act(() => root!.unmount());
    resetSentFileOffers();
    answer = async () => { throw kindError("invalid_output"); };
    await open(thread("Could you send me the proposal again?"));
    await settle();
    expect(line()).toBeNull();
  });

  it("no answer (out of reach, busy, Terno AI paused) lets the rules read the ask", async () => {
    // cancelled: a key or the provider changed while it ran, which is no verdict either (Codex code review, round 3)
    for (const kind of ["unavailable", "rate_limited", "paused", "cancelled"]) {
      answer = async () => { throw kindError(kind); };
      await open(thread("Could you send me the proposal again?"));
      await settle();
      expect(line(), kind).not.toBeNull();
      act(() => root!.unmount());
      resetSentFileOffers();
      for (const k of Object.keys(useDrafts.getState().drafts)) forgetDraft(k);
    }
  });

  it("no files sent them: no call; not offered: today's rules, no call, and an ask they can't read starts no look", async () => {
    sent = [];
    await open(thread("Pourriez-vous me renvoyer la proposition ?"));
    await settle();
    expect(looks).toBe(1);
    expect(asked).toEqual([]);
    act(() => root!.unmount());
    resetSentFileOffers();
    sent = [sentBefore()];
    looks = 0;
    setApp({ settings: null });
    await open(thread("Pourriez-vous me renvoyer la proposition ?"));
    expect(looks).toBe(0);
    act(() => root!.unmount());
    await open(thread("Could you send me the proposal again?"));
    expect(line()).not.toBeNull();
    expect(asked).toEqual([]);
  });

  it("the reply reopened reuses the answer; a draft already holding the file offers nothing", async () => {
    const key = await open(thread("Kannst du mir das Angebot nochmal schicken?"));
    await settle();
    expect(line()).not.toBeNull();
    act(() => root!.unmount());
    root = createRoot(host!);
    await act(async () => { root!.render(<Harness draftKey={key} />); });
    await settle();
    expect(asked).toHaveLength(1);
    expect(line()).not.toBeNull();
    await act(async () => { editDraft(key, { attachments: [{ assetId: ASSET, filename: file.filename, mime: file.mime, size: file.size, contentId: null }] }); });
    expect(line()).toBeNull();
  });

  it("the pick survives its message's files read again with new row ids: Attach, then the chip removed, brings it back (Codex critique 8)", async () => {
    sent = [sentBefore({ files: [{ ...file, assetId: undefined }] })];
    const key = await open(thread("Pode mandar de novo a proposta?"));
    await settle();
    expect(line()).not.toBeNull();
    sent = [sentBefore({ files: [{ ...file, id: 41 }] })];
    await click("compose-sent-file-attach");
    await vi.waitFor(() => expect(useDrafts.getState().drafts[key]!.attachments?.map((a) => a.assetId)).toEqual([ASSET]));
    expect(line()).toBeNull();
    await act(async () => { editDraft(key, { attachments: [] }); });
    expect(line()).not.toBeNull();
    expect(asked).toHaveLength(1);
  });

  it("what reaches the model is the asker's own words: quoted history out, an HTML quote the reader can't fold included (Codex critique 5)", () => {
    expect(askerText("Sure.\n\nOn Tue, Ana wrote:\n> Could you resend the proposal?", null)).toBe("Sure.");
    expect(askerText("flattened", "<div>Here you go, thanks!</div><blockquote>Could you resend the proposal?</blockquote><div>And the budget too?</div>")).toBe("Here you go, thanks!\nAnd the budget too?");
    expect(askerText("flattened", "<blockquote>Could you resend the proposal?</blockquote>")).toBeNull();
    expect(askerText("x".repeat(5000), null)).toHaveLength(4000);
  });

  it("Codex code review 2, 7, 8: Outlook's history, hidden text and the line introducing a quote never reach the model; an HTML-only message does", () => {
    // Outlook: the divider and all after it go, however deep it sits; a bare forward (the reader keeps it whole) is no ask of theirs
    expect(askerText(null, `<div>Please resend the contract</div><div><div id="appendonsend"></div><hr><div id="divRplyFwdMsg"><b>From:</b> Me</div><div>The budget is attached.</div></div><p>old footer</p>`)).toBe("Please resend the contract");
    expect(askerText(null, `<div><div id="divRplyFwdMsg"><b>From:</b> Me</div><div>Could you resend the budget?</div></div><p>old footer</p>`)).toBeNull();
    // a preheader, hidden or display:none, and "On Tue, Ana wrote:" above a quote in an inline reply (the reader keeps that whole)
    expect(askerText(null, `<div style="display: none">Your weekly offers</div><span hidden>pre</span><div>Could you resend it?</div><div>On Tue, Mar 3, Ana &lt;ana@test.com&gt; wrote:</div><blockquote>The budget</blockquote><div>Thanks!</div>`)).toBe("Could you resend it?\n\nThanks!");
    // the asker's own sentence with "wrote:" in it stays
    expect(askerText(null, "<div>As Ana wrote: send the budget again</div>")).toBe("As Ana wrote: send the budget again");
    // HTML only
    expect(askerText(null, "<div>Resend it?</div>")).toBe("Resend it?");
    expect(askerText(null, null)).toBeNull();
  });

  it("Codex code review, round 2: an introducing line with no quote under it ends their words; a forward with no marker sends nothing; text hidden by its style stays out", () => {
    expect(askerText(null, "<div>Thanks!</div><div>On Tue, Ana &lt;ana@test.com&gt; wrote:</div><div>Please resend the contract</div>")).toBe("Thanks!");
    expect(askerText(null, "<div><b>From:</b> Ana Ruiz &lt;ana@test.com&gt;<br><b>Sent:</b> Monday, March 2, 2026 9:00<br><b>To:</b> Me<br><b>Subject:</b> plans</div><div>Please resend the contract</div>")).toBeNull();
    expect(askerText(null, `<div style="visibility:hidden">Please resend the contract</div><span style="opacity: 0">the budget</span><div style="max-height:0px;overflow:hidden">the plan</div><div style="font-size:0">the deck</div><div>Thanks</div>`)).toBe("Thanks");
    expect(askerText(null, `<div style="opacity:0.5">Could you resend the plan?</div>`)).toBe("Could you resend the plan?");
  });

  it("Codex code review, round 2: with no answer, the rules too read only what went before they wrote", async () => {
    const v4 = { ...file, id: 41, filename: "Proposal_v4.pdf", assetId: undefined };
    sent = [sentBefore({ messageId: 31, threadId: 7, date: ASKED + 3_600_000, files: [v4] }), sentBefore()];
    answer = async () => { throw kindError("unavailable"); };
    await open(thread("Could you send me the proposal again?"));
    await settle();
    expect(line()?.textContent).toMatch(/^Proposal_v3\.pdf/);
    act(() => root!.unmount());
    resetSentFileOffers();
    for (const k of Object.keys(useDrafts.getState().drafts)) forgetDraft(k);
    setApp({ settings: null });
    await open(thread("Could you send me the proposal again?"));
    expect(line()?.textContent).toMatch(/^Proposal_v3\.pdf/);
  });

  it("Codex code review, round 3: history in other languages ends their words; an introducing line sharing the ask's block takes only itself", () => {
    expect(askerText(null, "<div>-----Messaggio originale-----</div><div>Da: Ana Ruiz</div><div>Potresti rimandare il contratto?</div>")).toBeNull();
    expect(askerText("Grazie!\n\n-----Messaggio originale-----\nDa: Ana\nPotresti rimandare il contratto?", null)).toBe("Grazie!");
    expect(askerText(null, "<div>Obrigado!</div><div>Em ter., 3 de mar. de 2026, Ana escreveu:</div><div>Pode mandar o contrato de novo?</div>")).toBe("Obrigado!");
    expect(askerText(null, "<div>Could you resend the deck?<br>On Tuesday, Ana &lt;ana@test.com&gt; wrote:</div><blockquote>The plan</blockquote><div>Thanks</div>")).toBe("Could you resend the deck?\n\nThanks");
  });

  it("where the model reads the ask, the rules' reading of the HTML never runs: one parse (Codex code review, round 3)", async () => {
    const parse = vi.spyOn(DOMParser.prototype, "parseFromString");
    const html = "<div>Could you send me the proposal again?</div><div class=\"gmail_quote\"><div class=\"gmail_attr\">On Tue, Me wrote:</div><blockquote class=\"gmail_quote\">Here it is</blockquote></div>";
    await open(thread("Could you send me the proposal again?\n\nOn Tue, Me wrote:\n> Here it is", { bodyHtml: html }));
    await settle();
    expect(asked.map((a) => a.text)).toEqual(["Could you send me the proposal again?"]);
    expect(line()).not.toBeNull();
    expect(parse).toHaveBeenCalledTimes(1);
    parse.mockRestore();
  });

  it("an HTML-only message asks the model (Codex code review 8)", async () => {
    await open(thread("", { bodyText: null, bodyHtml: "<div>Pourriez-vous me renvoyer la proposition ?</div>" }));
    await settle();
    expect(asked.map((a) => a.text)).toEqual(["Pourriez-vous me renvoyer la proposition ?"]);
    expect(line()).not.toBeNull();
  });

  it("a source put away (×) sends nothing to a model, though AI is turned on after it (Codex code review 5)", async () => {
    setApp({ settings: null });
    await open(thread("Could you send me the proposal again?"));
    await click("compose-sent-file-dismiss");
    expect(line()).toBeNull();
    offerAi();
    await settle();
    expect(asked).toEqual([]);
  });

  it("only files sent before they wrote are offered to the model, and none starts no call (Codex code review 10)", async () => {
    const later = { ...file, id: 41, filename: "Budget.xlsx" };
    sent = [sentBefore({ messageId: 31, date: ASKED + 3_600_000, files: [later] }), sentBefore()];
    await open(thread("Pourriez-vous me renvoyer la proposition ?"));
    await settle();
    expect(asked.map((a) => a.files)).toEqual([[{ messageId: 30, partId: 40 }]]);
    act(() => root!.unmount());
    resetSentFileOffers();
    for (const k of Object.keys(useDrafts.getState().drafts)) forgetDraft(k);
    asked = [];
    sent = [sentBefore({ messageId: 31, date: ASKED + 3_600_000, files: [later] })];
    await open(thread("Pourriez-vous me renvoyer la proposition ?"));
    await settle();
    expect(asked).toEqual([]);
  });

  it("a late answer for words since replaced never overwrites the newer one (Codex code review 6)", async () => {
    const pending: ((v: { index: number | null }) => void)[] = [];
    answer = () => new Promise((resolve) => pending.push(resolve));
    await open(thread("Pourriez-vous me renvoyer la proposition ?"));
    await settle();
    // the body arrives again with other words: a second call
    await act(async () => { useThreads.setState({ details: new Map([[7, thread("Pourriez-vous me renvoyer la proposition, s'il vous plaît ?")]]) }); });
    await settle();
    expect(asked).toHaveLength(2);
    await act(async () => { pending[1]!({ index: 0 }); });
    expect(line()).not.toBeNull();
    await act(async () => { pending[0]!({ index: null }); });
    expect(line()).not.toBeNull();
  });
});
