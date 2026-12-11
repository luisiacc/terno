import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeAll, describe, expect, it } from "vitest";
import { NO_AUTO, type DraftFields } from "./draft-fields";
import { DraftSession } from "./draft-session";
import type { RpcLike } from "./rpc";
import { emptyMessage, sendDraft } from "./send-draft";

const fields = (over: Partial<DraftFields> = {}): DraftFields => ({
  accountId: 1, threadId: null, mode: "new", toText: "ana@example.com", ccText: "", bccText: "", auto: NO_AUTO, subject: "Hi", subjectEdited: true,
  bodyText: "", bodyHtml: "", quotedText: "", includeQuote: false, inReplyToMessageId: null, forwardOfMessageId: null, uiState: "open", ...over,
});

/** a store that answers at once; `fail` names a method that fails */
function store(fail?: string) {
  const calls: [string, Record<string, unknown>][] = [];
  const rpc = {
    call: async (method: string, params: Record<string, unknown>) => {
      calls.push([method, params]);
      if (method === fail) throw new Error("offline");
      if (method === "drafts.save") return { id: 7, generation: "g1", revision: ((params.baseRevision as number | undefined) ?? 0) + 1 };
      if (method === "compose.hold") return { held: true };
      return {};
    },
  } as unknown as RpcLike;
  return { rpc, calls };
}

describe("a composer's Send (plan 377 §4)", () => {
  beforeAll(() => setLocale("en", en));

  it("stores the draft first, then holds it for the Undo window on the stored revision", async () => {
    const { rpc, calls } = store();
    const s = new DraftSession(rpc, fields());
    s.edit({ bodyText: "See you" });
    const out = await sendDraft(rpc, s, { holdSeconds: 10, signature: "Ana", now: () => 1_000 });
    expect(out).toEqual({ kind: "held", draftId: 7, goesAt: 11_000, windowMs: 10_000 });
    expect(calls.map((c) => c[0])).toEqual(["drafts.save", "compose.hold"]);
    expect(calls[1]![1]).toMatchObject({ draftId: 7, draftGeneration: "g1", draftRevision: 1, holdSeconds: 10, to: [{ email: "ana@example.com", name: "" }], authoredText: "See you" });
    expect(calls[1]![1].bodyText).toContain("Ana");
  });

  it("sends at once with Undo send off, and saves nothing after", async () => {
    const { rpc, calls } = store();
    const s = new DraftSession(rpc, fields());
    s.edit({ bodyText: "Now" });
    expect(await sendDraft(rpc, s, { holdSeconds: null, signature: "" })).toEqual({ kind: "sent" });
    s.edit({ bodyText: "Now!" });
    await s.flush();
    expect(calls.map((c) => c[0])).toEqual(["drafts.save", "compose.send"]);
  });

  it("sends nothing with nobody to send to, or a typed address that isn't one", async () => {
    const { rpc, calls } = store();
    const none = await sendDraft(rpc, new DraftSession(rpc, fields({ toText: "" })), { holdSeconds: null, signature: "" });
    expect(none.kind).toBe("problem");
    const bad = await sendDraft(rpc, new DraftSession(rpc, fields({ toText: "ana@" })), { holdSeconds: null, signature: "" });
    expect(bad).toMatchObject({ kind: "problem", field: "to" });
    expect(calls).toHaveLength(0);
  });

  it("says so when it couldn't be stored, or couldn't go", async () => {
    const unsaved = store("drafts.save");
    const a = new DraftSession(unsaved.rpc, fields());
    a.edit({ bodyText: "x" });
    expect(await sendDraft(unsaved.rpc, a, { holdSeconds: null, signature: "" })).toEqual({ kind: "unsaved", message: en["mobile.compose.unsaved"] });
    expect(unsaved.calls.some((c) => c[0] === "compose.send")).toBe(false);
    const down = store("compose.send");
    const b = new DraftSession(down.rpc, fields());
    b.edit({ bodyText: "x" });
    expect(await sendDraft(down.rpc, b, { holdSeconds: null, signature: "" })).toEqual({ kind: "failed", message: "Couldn’t send: offline" });
  });

  it("an empty message is one without text or a file; a forward never is", () => {
    expect(emptyMessage({ mode: "new", bodyText: "  " })).toBe(true);
    expect(emptyMessage({ mode: "forward", bodyText: "" })).toBe(false);
    expect(emptyMessage({ mode: "new", bodyText: "", attachments: [{ contentId: null } as never] })).toBe(false);
  });
});

describe("Astra's review of step 4", () => {
  beforeAll(() => setLocale("en", en));

  // 1: an edit made while Send stored the draft went unchecked, or was lost
  it("holds the draft still from the check to the answer, then thaws one that didn't go", async () => {
    let release!: () => void;
    const calls: [string, Record<string, unknown>][] = [];
    const rpc = {
      call: async (m: string, p: Record<string, unknown>) => {
        calls.push([m, p]);
        if (m === "drafts.save") {
          await new Promise<void>((r) => (release = r));
          return { id: 7, generation: "g1", revision: 1 };
        }
        throw new Error("offline");
      },
    } as unknown as RpcLike;
    const s = new DraftSession(rpc, fields());
    s.edit({ bodyText: "checked" });
    const sending = sendDraft(rpc, s, { holdSeconds: 5, signature: "" });
    await Promise.resolve();
    expect(s.edit({ toText: "ana@example.com, bo@" })).toBe(false);
    release();
    expect((await sending).kind).toBe("failed");
    expect(calls[1]![1]).toMatchObject({ to: [{ email: "ana@example.com", name: "" }], authoredText: "checked" });
    expect(s.edit({ bodyText: "again" })).toBe(true);
  });

  // 6: Send on a reply as it was prefilled stored nothing and said it couldn't
  it("stores an untouched reply first, then sends it", async () => {
    const { rpc, calls } = store();
    const s = new DraftSession(rpc, fields({ mode: "reply", auto: { to: ["ana@example.com"], cc: [], bcc: [] } }));
    expect(await sendDraft(rpc, s, { holdSeconds: null, signature: "" })).toEqual({ kind: "sent" });
    expect(calls.map((c) => c[0])).toEqual(["drafts.save", "compose.send"]);
  });

  // 11: a revision the store no longer has failed again on every Send, with no way to keep the text
  it("a stored revision gone elsewhere makes the draft one to keep as a copy", async () => {
    const rpc = {
      call: async (m: string) => (m === "drafts.save" ? { id: 7, generation: "g1", revision: 1 } : Promise.reject(Object.assign(new Error("gone"), { code: "STALE" }))),
    } as unknown as RpcLike;
    const s = new DraftSession(rpc, fields());
    s.edit({ bodyText: "x" });
    expect(await sendDraft(rpc, s, { holdSeconds: null, signature: "" })).toMatchObject({ kind: "unsaved" });
    expect(s.status).toBe("gone");
  });
});
