// @vitest-environment jsdom
/**
 * Plan 579: with one row checked (x) and the cursor moved on (j), the reader's buttons act on the conversation it shows;
 * the keys are the selection's (x, j, x, e is how several are archived).
 */
import { act } from "react";
import { expect, it } from "vitest";
import type { ThreadSummary } from "@terno/core";
import { gate, setup } from "./app-harness";

const row = (id: number, over: Partial<ThreadSummary> = {}) => ({ id, accountId: 1, subject: `S${id}`, unread: false, starred: false, categoryIds: [], inInbox: true, inTrash: false, inSpam: false, ...over }) as unknown as ThreadSummary;
const acted = () => gate.call.mock.calls.filter(([m]) => m === "threads.act").map(([, p]) => p as { threadIds: number[]; action: string });

/** 7 open in the reader, 8 checked alone */
async function shownBesideChecked() {
  const h = await setup("split", true);
  const { useList, listKey } = await import("~/state/list");
  await act(async () => {
    useList.setState({ key: listKey(), itemsKey: listKey(), items: [row(8), row(7), row(9)], index: new Map([[8, 0], [7, 1], [9, 2]]) });
    h.app.setApp({ checked: new Set([8]) });
  });
  gate.call.mockClear();
  return h;
}

it.each([["action-archive", "archive"], ["action-trash", "trash"], ["action-spam", "spam"], ["action-star", "star"], ["action-unread", "markUnread"]])("%s acts on the conversation shown, not the row checked, which stays checked", async (button, action) => {
  const h = await shownBesideChecked();
  try {
    if (button === "action-unread") await act(async () => h.host.querySelector<HTMLElement>("[data-testid=action-more]")!.click());
    await act(async () => document.querySelector<HTMLElement>(`[data-testid=${button}]`)!.click());
    expect(acted()).toEqual([{ threadIds: [7], action }]);
    expect([...h.app.getApp().checked]).toEqual([8]);
  } finally { await h.cleanup(); }
});

it("Move to Inbox too", async () => {
  const h = await shownBesideChecked();
  try {
    const trashed = { ...h.detail, thread: { ...h.detail.thread, inTrash: true, inInbox: false } };
    const { useList } = await import("~/state/list");
    await act(async () => {
      h.useThreads.setState({ details: new Map([[7, trashed]]) });
      useList.setState((s) => ({ items: s.items.map((t) => (t.id === 7 ? row(7, { inTrash: true, inInbox: false }) : t)) }));
    });
    await act(async () => h.host.querySelector<HTMLElement>("[data-testid=action-inbox]")!.click());
    expect(acted()).toEqual([{ threadIds: [7], action: "moveToInbox" }]);
  } finally { await h.cleanup(); }
});

it("the keys stay the selection's, and the buttons don't offer them meanwhile", async () => {
  const h = await shownBesideChecked();
  const keys = (id: string) => h.host.querySelector(`[data-testid=${id}]`)!.getAttribute("data-shortcut");
  const buttons = ["action-archive", "action-trash", "action-spam", "action-star", "action-pin"];
  try {
    expect(buttons.map(keys)).toEqual(buttons.map(() => null));
    await act(async () => h.app.setApp({ checked: new Set([7]) }));
    for (const b of buttons) expect(keys(b)).toBeTruthy();
    await act(async () => h.app.setApp({ checked: new Set([8]) }));
    const { act: triage } = await import("~/lib/actions");
    await act(async () => void triage("archive"));
    expect(acted()).toEqual([{ threadIds: [8], action: "archive" }]);
  } finally { await h.cleanup(); }
});
