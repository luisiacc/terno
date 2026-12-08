// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, expect, it, vi } from "vitest";
import type { Account, MessageDetail, ThreadDetail } from "@terno/core";

const counts = vi.hoisted(() => ({ Message: 0, Conversation: 0 }));
const rpcCall = vi.hoisted(() => vi.fn().mockResolvedValue({}));
vi.mock("~/lib/render-probe", () => ({
  renderProbe: (name: string) => {
    if (name === "Message") counts.Message++;
    else if (name === "Conversation") counts.Conversation++;
  },
  regressions: {},
  exposeForTests: () => {},
}));
vi.mock("~/rpc/connection", () => ({ client: { call: rpcCall, on: () => () => {}, connectionVersion: 1 } }));
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
HTMLElement.prototype.scrollIntoView = () => {};
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.stubGlobal("matchMedia", (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {} }));

beforeAll(async () => { await import("./reader"); }, 120_000);

function makeMessage(id: number, isRead: boolean): MessageDetail {
  return {
    id,
    threadId: 50,
    accountId: 1,
    from: { name: `Sender ${id}`, email: `s${id}@example.test` },
    replyTo: [],
    to: [{ name: "Me", email: "me@example.test" }],
    cc: [],
    subject: "Long thread",
    date: Date.UTC(2026, 9, 10) + id * 3_600_000,
    snippet: `Snippet ${id}`,
    bodyText: `Plain body ${id}`,
    bodyHtml: null,
    bodyState: "full",
    attachmentState: "complete",
    isRead,
    isStarred: false,
    isSent: false,
    hasAttachments: false,
    isSpam: false,
    isTrash: false,
    isDraft: false,
    rfcMessageId: `<m${id}@test>`,
    references: [],
    listId: null,
    attachments: [],
  };
}

it("toggling one message among visible rows renders only that Message (plan 360, Codex #10)", async () => {
  const { Reader } = await import("./reader");
  const { useThreads } = await import("~/state/threads");
  const { setApp } = await import("~/state/app");
  const { useAppearance } = await import("~/lib/appearance");
  const account = { id: 1, kind: "imap", email: "me@example.test", displayName: "Me", signatureNew: null, signatureReply: null, color: "brown" } as Account;
  // Alternate unread/read so no 4-collapsed run forms (all 10 rows stay visible)
  const messages = Array.from({ length: 10 }, (_, i) => makeMessage(i + 1, i % 2 === 0 && i < 9));
  const detail: ThreadDetail = {
    thread: { id: 50, accountId: 1, subject: "Long thread", snippet: "Snippet 10", lastDate: messages[9]!.date, fromName: "Sender 10", fromEmail: "s10@example.test", messageCount: 10, unread: true, starred: false, hasAttachments: false, categoryIds: [], person: true, waitingSince: null, inInbox: true, inTrash: false, inSpam: false },
    messages,
  };
  useAppearance.setState({ layout: "split", motionMs: 0 });
  useThreads.setState({ details: new Map([[50, detail]]), gone: new Set(), version: 1 });
  setApp({ accounts: [account], selectedId: 50, accountId: 1, checked: new Set(), scope: null, draftFocus: null, draftShown: null, dialog: null, fatal: null });

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Reader />));
    const toggles = host.querySelectorAll<HTMLButtonElement>("[data-testid=message-toggle]");
    expect(toggles.length).toBe(10);
    // Reset counter after initial mount
    counts.Message = 0;
    // Toggle message #1 (collapsed -> expanded) without crossing any 4-collapsed run threshold
    await act(async () => toggles[0]!.click());
    expect(counts.Message).toBe(1);
    expect(toggles[0]!.getAttribute("aria-expanded")).toBe("true");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    useThreads.setState({ details: new Map(), gone: new Set(), version: 0 });
  }
});

it("collapses runs of 4+ read messages into one disclosure and reveals them on click (Codex #10)", async () => {
  const { Reader } = await import("./reader");
  const { useThreads } = await import("~/state/threads");
  const { setApp } = await import("~/state/app");
  const { useAppearance } = await import("~/lib/appearance");
  const account = { id: 1, kind: "imap", email: "me@example.test", displayName: "Me", signatureNew: null, signatureReply: null, color: "brown" } as Account;
  const messages = Array.from({ length: 6 }, (_, i) => makeMessage(i + 1, i < 5));
  const detail: ThreadDetail = {
    thread: { id: 50, accountId: 1, subject: "Folded thread", snippet: "Snippet 6", lastDate: messages[5]!.date, fromName: "Sender 6", fromEmail: "s6@example.test", messageCount: 6, unread: false, starred: false, hasAttachments: false, categoryIds: [], person: true, waitingSince: null, inInbox: true, inTrash: false, inSpam: false },
    messages,
  };
  useAppearance.setState({ layout: "split", motionMs: 0 });
  useThreads.setState({ details: new Map([[50, detail]]), gone: new Set(), version: 1 });
  setApp({ accounts: [account], selectedId: 50, accountId: 1, checked: new Set(), scope: null, draftFocus: null, draftShown: null, dialog: null, fatal: null });

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Reader />));
    const more = host.querySelector<HTMLButtonElement>("[data-testid=more-messages]");
    expect(more).not.toBeNull();
    expect(host.querySelectorAll("[data-testid=message]").length).toBe(1);
    await act(async () => more!.click());
    expect(host.querySelector("[data-testid=more-messages]")).toBeNull();
    expect(host.querySelectorAll("[data-testid=message]").length).toBe(6);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    useThreads.setState({ details: new Map(), gone: new Set(), version: 0 });
  }
});

it("flushes an armed 40 ms rapid-step hydration timer immediately when explicitly opening the same row (Codex code review #4)", async () => {
  const { Reader } = await import("./reader");
  const { clearRapidSelection, markRapidSelection, useThreads } = await import("~/state/threads");
  const { setApp } = await import("~/state/app");
  const { useAppearance } = await import("~/lib/appearance");
  const account = { id: 1, kind: "imap", email: "me@example.test", displayName: "Me", signatureNew: null, signatureReply: null, color: "brown" } as Account;
  const partial: ThreadDetail = {
    thread: { id: 77, accountId: 1, subject: "Header only", snippet: "", lastDate: 1000, fromName: "Ana", fromEmail: "ana@example.test", messageCount: 1, unread: true, starred: false, hasAttachments: false, categoryIds: [], person: true, waitingSince: null, inInbox: true, inTrash: false, inSpam: false },
    messages: [{ ...makeMessage(771, false), threadId: 77, bodyState: "partial", bodyText: null }],
  };
  const calls: string[] = [];
  rpcCall.mockReset();
  rpcCall.mockImplementation(async (method: string) => {
    calls.push(method);
    if (method === "threads.get") return partial;
    if (method === "reader.hydrate") return { changed: true };
    return {};
  });

  vi.useFakeTimers();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    useAppearance.setState({ layout: "split", motionMs: 0 });
    useThreads.setState({ details: new Map(), gone: new Set(), version: 0 });
    markRapidSelection(77);
    setApp({ accounts: [account], selectedId: 77, accountId: 1, checked: new Set(), scope: null, draftFocus: null, draftShown: null, dialog: null, fatal: null });
    await act(async () => root.render(<Reader />));
    // Timer is armed for 40 ms: neither threads.get nor reader.hydrate has fired yet
    expect(calls).not.toContain("threads.get");
    expect(calls).not.toContain("reader.hydrate");

    // Explicit Enter/click on the SAME row clears rapid selection and flushes hydration immediately before advancing timers
    await act(async () => {
      clearRapidSelection();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(calls).toContain("threads.get");
    expect(calls).toContain("reader.hydrate");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
    useThreads.setState({ details: new Map(), gone: new Set(), version: 0 });
    rpcCall.mockReset().mockResolvedValue({});
  }
});
