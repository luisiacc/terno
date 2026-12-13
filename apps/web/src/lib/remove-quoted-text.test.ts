/**
 * The UI rating: Remove quoted text is a step Undo in the text takes back first (outside-step.ts). Codex's code review:
 * never once people were added since, who'd get the history it was removed to keep from them.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Account, Address, ThreadDetail } from "@terno/core";

const { loadThread, details } = vi.hoisted(() => ({ loadThread: vi.fn(), details: new Map<number, ThreadDetail>() }));
vi.mock("~/state/threads", () => ({ loadThread, invalidateThreads: vi.fn(), useThreads: { getState: () => ({ details }), subscribe: () => () => {} } }));
vi.mock("~/rpc/connection", () => ({ client: { call: async () => null } }));
const { removeQuotedText } = await import("./compose");
const { replyFields } = await import("./compose-fields");
const { createDraft, editDraftRecipients, forgetDraft, useDrafts } = await import("./drafts");
const { registerController } = await import("~/components/composer/controller");
const { takeOutsideStep } = await import("~/components/composer/outside-step");

const me = { id: 1, email: "me@test.com" } as Account;
const A = (name: string, email: string): Address => ({ name, email });
const ana = A("Ana", "ana@test.com");
const detail = { thread: { id: 7, accountId: 1, subject: "plans" }, messages: [{ id: 3, accountId: 1, isSent: false, from: ana, replyTo: [], to: [A("Me", me.email)], cc: [], subject: "plans", date: 0, bodyText: "hi", attachments: [] }] } as unknown as ThreadDetail;
const doc = {};
let off = () => {};

const reply = () => {
  const key = createDraft(replyFields("reply", detail, me));
  off = registerController(key, { docToken: () => doc, stepBetween: () => {} } as never);
  return key;
};
const quoted = (key: string) => useDrafts.getState().drafts[key]!.includeQuote;

beforeEach(() => { details.set(7, detail); loadThread.mockImplementation(async (id: number) => details.get(id)); });
afterEach(() => { off(); for (const key of Object.keys(useDrafts.getState().drafts)) forgetDraft(key); details.clear(); });

it("Undo in the text brings the quote back while the text and the recipients are as they were", () => {
  const key = reply();
  expect(removeQuotedText(key)).toBe(true);
  expect(quoted(key)).toBe(false);
  expect(takeOutsideStep(key, doc)).toBe(true);
  expect(quoted(key)).toBe(true);
});

it("someone added since: Undo leaves the quote out, and is the text's own", () => {
  const key = reply();
  removeQuotedText(key);
  editDraftRecipients(key, "cc", "Dan <dan@outside.example>", []);
  expect(takeOutsideStep(key, doc)).toBe(false);
  expect(quoted(key)).toBe(false);
});
