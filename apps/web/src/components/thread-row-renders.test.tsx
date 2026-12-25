// @vitest-environment jsdom
/**
 * Plan 297's Codex review: what's owed and a preview's reason are read by the row's date and preview, so a follow-up's
 * change or a reason's renders that leaf alone, never ThreadRow (the list's render counts).
 */
import type { FollowupRow, ThreadSummary } from "@terno/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.mock("~/rpc/connection", () => ({ client: { call: vi.fn(async () => ({})), on: () => () => {} } }));
const renders: Record<string, number> = {};
vi.mock("~/lib/render-probe", () => ({ renderProbe: (name: string) => void (renders[name] = (renders[name] ?? 0) + 1), regressions: {}, exposeForTests() {} }));

const { ThreadRow } = await import("./thread-row");
const { useApp } = await import("~/state/app");
const { useFollowups } = await import("~/state/followups");
const { useActionRows } = await import("~/state/action-preview");

const thread: ThreadSummary = { id: 9, accountId: 1, subject: "Halden renewal", snippet: "Both changes are fine", lastDate: Date.UTC(2026, 10, 20, 9), fromName: "Tom Becker", fromEmail: "tom@halden.example", messageCount: 3, unread: false, starred: false, hasAttachments: false, categoryIds: [] };
const promise = (dueAt: number) => ({ id: 1, threadId: 9, messageId: 1, rfcMessageId: null, item: 0, kind: "promise", text: "send the signed contract", quote: null, personName: "Priya Nair", personEmail: "priya@halden.example", sentAt: Date.UTC(2026, 10, 19, 9), dueAt, dated: true, deferredUntil: null, state: "open", inboxState: "none", closedReason: null, closedAt: null, notifiedAt: null, fromScan: false, revision: 1, model: null, provider: null, createdAt: 0 }) as FollowupRow;

it("a follow-up's day and a preview's reason render the leaf that shows them, never the row", async () => {
  useApp.setState({ followups: true });
  useFollowups.setState({ byThread: new Map([[9, [promise(Date.UTC(2026, 10, 24, 9))]]]) });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ThreadRow thread={thread} top={0} height={72} compact={false} showAccount={false} icons={false} layout="avatar" />));
  const date = () => host.querySelector("[data-testid=row-date]")!;
  const was = date().getAttribute("data-due-at");
  const rows = renders.ThreadRow ?? 0;
  expect(rows).toBeGreaterThan(0);

  // the follow-up moves to another day: its date says so, the row isn't drawn again
  await act(async () => useFollowups.setState({ byThread: new Map([[9, [promise(Date.UTC(2026, 10, 26, 9))]]]) }));
  expect(date().getAttribute("data-due-at")).not.toBe(was);
  expect(renders.ThreadRow).toBe(rows);

  // in a sentence's preview, the reason it's shown comes in front of its words, the row isn't drawn again
  await act(async () => useApp.setState({ followups: false, actionPreview: "archive" }));
  const previewing = renders.ThreadRow!;
  await act(async () => useActionRows.setState({ tags: new Map([[9, "leftOut"]]) }));
  expect(host.querySelector("[data-testid=row-why]")?.textContent).toBe("Didn’t fit");
  expect(renders.ThreadRow).toBe(previewing);
  act(() => root.unmount());
  host.remove();
});

it("plan 549: desktop ThreadRow does not re-render when accounts syncState changes (it never relied on accounts events for dates)", async () => {
  const baseAccount = { id: 1, kind: "imap" as const, email: "me@example.test", displayName: "Me", color: "brown" as const, senderName: "Me", signatureNew: null, signatureReply: null, syncWindowDays: null, syncState: { status: "idle" as const, syncedSince: null, bodiesPending: 0, lastError: null, lastSyncAt: 1000 } };
  useApp.setState({ accounts: [baseAccount], followups: false, actionPreview: null });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ThreadRow thread={thread} top={0} height={72} compact={false} showAccount icons={false} layout="avatar" />));
  const before = renders.ThreadRow ?? 0;
  expect(before).toBeGreaterThan(0);

  // Sync-state updates (status -> syncing -> idle with new lastSyncAt) must not re-render ThreadRow
  await act(async () => useApp.setState({ accounts: [{ ...baseAccount, syncState: { ...baseAccount.syncState, status: "syncing" } }] }));
  await act(async () => useApp.setState({ accounts: [{ ...baseAccount, syncState: { ...baseAccount.syncState, status: "idle", lastSyncAt: 41_000 } }] }));
  expect(renders.ThreadRow).toBe(before);
  act(() => root.unmount());
  host.remove();
});
