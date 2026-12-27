// @vitest-environment jsdom
/** Plan 580: a conversation List draws before its click: nothing it does by itself happens until it's opened. */
import { act, Activity } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Account, MessageDetail, ThreadDetail } from "@terno/core";

const calls = vi.hoisted(() => [] as string[]);
vi.mock("~/rpc/connection", () => ({ client: { call: (m: string) => (calls.push(m), Promise.resolve({})), on: () => () => {}, connectionVersion: 1 } }));
HTMLElement.prototype.scrollIntoView = () => {};
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.stubGlobal("matchMedia", (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {} }));

beforeAll(async () => { await import("./reader"); }, 120_000);
const { Unopened } = await import("~/state/drawn-ahead");
const { useThreads } = await import("~/state/threads");
const { setApp, getApp } = await import("~/state/app");
const { useAppearance } = await import("~/lib/appearance");
const { PaneBoundary } = await import("./diag/error-boundary");
const { messageFocusTarget } = await import("~/lib/focus-message");

const message = (o: Partial<MessageDetail>): MessageDetail => ({
  id: 501, threadId: 50, accountId: 1, from: { name: "Ana", email: "ana@example.test" }, replyTo: [], to: [{ name: "Me", email: "me@example.test" }], cc: [],
  subject: "Budget", date: Date.UTC(2026, 9, 10), snippet: "", bodyText: "Plain", bodyHtml: null, bodyState: "partial", attachmentState: "complete", isRead: false, isStarred: false,
  isSent: false, hasAttachments: false, isSpam: false, isTrash: false, isDraft: false, rfcMessageId: "<a@test>", references: [], listId: null, attachments: [], ...o,
});
const thread = (messages: MessageDetail[]): ThreadDetail => ({
  thread: { id: 50, accountId: 1, subject: "Budget", snippet: "", lastDate: 1000, fromName: "Ana", fromEmail: "ana@example.test", messageCount: messages.length, unread: true, starred: false, hasAttachments: false, categoryIds: [], person: true, waitingSince: null, inInbox: true, inTrash: false, inSpam: false },
  messages,
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  calls.length = 0;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  useAppearance.setState({ layout: "list", motionMs: 0 });
  setApp({ accounts: [{ id: 1, kind: "imap", email: "me@example.test", displayName: "Me", signatureNew: null, signatureReply: null, color: "brown" } as Account], accountId: 1, selectedId: null, readerOpen: false, settings: null });
  // (the list's own, for the account set above)
  calls.length = 0;
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  useThreads.setState({ details: new Map(), gone: new Set(), version: 0 });
});

/** As App's ListPage draws it: unseen, then opened. */
async function show(opened: boolean) {
  const { Reader } = await import("./reader");
  if (opened) setApp({ selectedId: 50, readerOpen: true });
  await act(async () => root.render(
    <Activity mode={opened ? "visible" : "hidden"}><div data-unopened={!opened || undefined}><Unopened value={!opened}><Reader ahead={opened ? null : 50} /></Unopened></div></Activity>,
  ));
}

it("drawn ahead it asks for nothing, takes no focus and answers no lookup; opened, it's the same page, which then reads", async () => {
  useThreads.setState({ details: new Map([[50, thread([message({})])]]), gone: new Set(), version: 1 });
  await show(false);
  const subject = host.querySelector("#reader-subject")!;
  expect(subject.textContent).toContain("Budget");
  expect(calls).toEqual([]);
  expect(getApp().selectedId).toBeNull();
  expect(document.activeElement).toBe(document.body);
  expect(messageFocusTarget(501)).toBeNull();
  await show(true);
  expect(host.querySelector("#reader-subject")).toBe(subject);
  // (its body wasn't all here: downloaded now it's open)
  expect(calls).toContain("reader.hydrate");
  expect(messageFocusTarget(501)).not.toBeNull();
});

it("a mail whose pictures load by themselves has no document until it's opened; one that asks has its own from the start", async () => {
  const mail = message({ bodyState: "full", bodyText: null, bodyHtml: '<p>Hi <img src="https://tracker.test/p.gif"></p>' });
  const frame = () => host.querySelector("iframe")!;
  useThreads.setState({ details: new Map([[50, thread([mail])]]), gone: new Set(), version: 1 });
  setApp({ settings: { remoteImages: "always" } as never });
  await show(false);
  expect(frame().getAttribute("srcdoc")).toBeNull();
  await show(true);
  expect(frame().getAttribute("srcdoc")).toContain("img-src data: cid: https: http:");
  await act(async () => root.render(null));
  setApp({ settings: { remoteImages: "ask" } as never, selectedId: null, readerOpen: false });
  await show(false);
  const doc = frame().getAttribute("srcdoc")!;
  expect(doc).toContain("img-src data: cid:;");
  await show(true);
  // the same document, so its frame never loads again
  expect(frame().getAttribute("srcdoc")).toBe(doc);
});

it("a conversation that failed to draw unseen isn't what another one opened in its place shows", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const Body = ({ id }: { id: number }) => { if (id === 1) throw new Error("broken"); return <p>conversation {id}</p>; };
  const draw = (id: number, mode: "hidden" | "visible") => act(async () => root.render(<Activity mode={mode}><PaneBoundary area="reader" resetKey={id}><Body id={id} /></PaneBoundary></Activity>));
  await draw(1, "hidden");
  await draw(2, "visible");
  expect(host.textContent).toBe("conversation 2");
  vi.restoreAllMocks();
});
