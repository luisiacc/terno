/**
 * Plan 353: Add … to Cc on a reply. The people go in Cc as Terno's own; nothing else changes, the mode and where the draft
 * lives included; Undo takes out only what it still owns, and waits out a send.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Account, Address, ThreadDetail } from "@terno/core";

const { loadThread, details } = vi.hoisted(() => ({ loadThread: vi.fn(), details: new Map<number, ThreadDetail>() }));
vi.mock("~/state/threads", () => ({ loadThread, invalidateThreads: vi.fn(), useThreads: { getState: () => ({ details }), subscribe: () => () => {} } }));
vi.mock("~/rpc/connection", () => ({ client: { call: async (method: string) => (method === "drafts.sourceContext" ? { threadId: 7, accountId: 1 } : null) } }));
const { ccOthers, openCompose } = await import("./compose");
const { replyAllAdds, replyFields } = await import("./compose-fields");
const { createDraft, editDraft, editDraftRecipients, forgetDraft, markSending, useDrafts } = await import("./drafts");
const { setApp } = await import("~/state/app");
const { runUndo, useSnack } = await import("./snack");

const me = { id: 1, email: "me@test.com" } as Account;
const A = (name: string, email: string): Address => ({ name, email });
const ana = A("Ana", "ana@test.com"), bob = A("Bob", "bob@test.com"), cara = A("Cara", "cara@test.com");
const detail = { thread: { id: 7, accountId: 1, subject: "plans" }, messages: [{ id: 3, accountId: 1, isSent: false, from: ana, replyTo: [], to: [A("Me", me.email), bob], cc: [cara], subject: "plans", date: 0, bodyText: "hi", attachments: [] }] } as unknown as ThreadDetail;

const draft = (key: string) => useDrafts.getState().drafts[key]!;
const reply = () => {
  const key = createDraft(replyFields("reply", detail, me));
  setApp({ accounts: [me], selectedId: 7, checked: new Set(), scope: null, draftShown: { threadId: 7, key }, draftFocus: null });
  return key;
};
const adds = (key: string) => replyAllAdds(draft(key), detail, [me.email]);
const undo = () => runUndo(useSnack.getState().undo!);

beforeEach(() => { details.set(7, detail); loadThread.mockImplementation(async (id: number) => details.get(id)); });
afterEach(() => { for (const key of Object.keys(useDrafts.getState().drafts)) forgetDraft(key); details.clear(); vi.clearAllMocks(); });

it("adds the others to Cc as Terno's; the mode, To, the quote and the text stay", () => {
  const key = reply();
  editDraft(key, { bodyText: "Sure.", includeQuote: false });
  expect(ccOthers(key, adds(key))).toBe(true);
  expect(draft(key)).toMatchObject({ mode: "reply", toText: expect.stringContaining("ana@test.com"), bodyText: "Sure.", includeQuote: false, auto: { cc: ["bob@test.com", "cara@test.com"] } });
  expect(draft(key).ccText).toMatch(/bob@test\.com.*cara@test\.com/);
  expect(adds(key)).toEqual([]);
});

it("keeps what was typed in Cc, exactly, and adds after it", () => {
  const key = reply();
  editDraftRecipients(key, "cc", "Dee <dee@test.com>", []);
  ccOthers(key, adds(key));
  expect(draft(key).ccText.startsWith("Dee <dee@test.com>, ")).toBe(true);
});

it("Undo takes out only the people still Terno's: one typed back in by hand stays", async () => {
  const key = reply();
  ccOthers(key, adds(key));
  const added = useSnack.getState().undo;
  // Bob's chip removed, then typed back in: the editor makes him the person's own
  editDraftRecipients(key, "cc", "Cara <cara@test.com>, Bob <bob@test.com>", ["bob@test.com"]);
  useSnack.setState({ undo: added });
  await undo();
  expect(draft(key)).toMatchObject({ ccText: "Bob <bob@test.com>", auto: { cc: [] } });
});

it("Undo while the draft is sending refuses, and stays ready for later", async () => {
  const key = reply();
  ccOthers(key, adds(key));
  const pending = useSnack.getState().undo!;
  markSending(key, true);
  await expect(undo()).rejects.toThrow(/can’t change/);
  expect(pending.state).toBe("ready");
  expect(draft(key).auto.cc).toEqual(["bob@test.com", "cara@test.com"]);
});

it("where the draft lives stays: a pinned reply's expired placement isn't reset (Codex's second code review)", () => {
  const key = reply();
  useDrafts.setState((s) => ({ drafts: { ...s.drafts, [key]: { ...s.drafts[key]!, presentationExpired: true, departedThreadId: 7, presentationEpoch: 4 } } }));
  ccOthers(key, adds(key));
  expect(draft(key)).toMatchObject({ presentationExpired: true, departedThreadId: 7, presentationEpoch: 4 });
});

it("a afterwards: a Reply all with each of them once", async () => {
  const key = reply();
  ccOthers(key, adds(key));
  await openCompose("replyAll", 7);
  expect(draft(key).mode).toBe("replyAll");
  expect(draft(key).ccText.match(/bob@test\.com/g)).toHaveLength(1);
});

it("nothing past what Cc can hold: it says so and leaves the draft as it was", () => {
  const key = reply();
  editDraftRecipients(key, "cc", Array.from({ length: 999 }, (_, i) => `p${i}@test.com`).join(", "), []);
  const before = draft(key);
  expect(ccOthers(key, adds(key))).toBe(false);
  expect(draft(key)).toBe(before);
  expect(useSnack.getState().current?.message).toBe("Cc can hold up to 1,000 people. Remove some first.");
});

it("nothing for a draft that's sending, or no longer a Reply", () => {
  const key = reply();
  markSending(key, true);
  expect(ccOthers(key, [bob])).toBe(false);
  markSending(key, false);
  editDraft(key, { mode: "forward" });
  expect(ccOthers(key, [bob])).toBe(false);
});
