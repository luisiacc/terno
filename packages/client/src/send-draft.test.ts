import { replySender, senders } from "./compose-fields";
import type { Account } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeAll, describe, expect, it } from "vitest";
import { NO_AUTO, type DraftFields } from "./draft-fields";
import { DraftSession } from "./draft-session";
import type { RpcLike } from "./rpc";
import { inertDom } from "@terno/richtext/inert-dom";
import { schemaHtml } from "@terno/richtext/parse";
import { asSent, changeFrom, emptyMessage, sendDraft, sendParts } from "./send-draft";
import type { ResolvedSignature } from "./signature-choice";

const fields = (over: Partial<DraftFields> = {}): DraftFields => ({
  accountId: 1, threadId: null, mode: "new", toText: "ana@example.com", ccText: "", bccText: "", auto: NO_AUTO, subject: "Hi", subjectEdited: true,
  bodyText: "", bodyHtml: "", quotedText: "", includeQuote: false, inReplyToMessageId: null, forwardOfMessageId: null, uiState: "open", ...over,
});

it("saves and sends from the fourth sender in one mailbox", async () => {
  const { rpc, calls } = store();
  const account = { id: 1, email: "owner@example.test", sendAs: ["a", "b", "c"].map((name) => ({ name, email: name + "@example.test", isDefault: false })) } as Account;
  const choice = senders([account])[3]!;
  const session = new DraftSession(rpc, fields({ bodyText: "Hi" }));
  expect(await changeFrom(session, choice.id, choice.sendAs)).toBe(true);
  expect(await sendDraft(rpc, session, { holdSeconds: null, signature: null })).toEqual({ kind: "sent" });
  for (const method of ["drafts.save", "compose.send"]) expect(calls.find(([m]) => m === method)?.[1]).toMatchObject({ accountId: 1, sendAs: "c@example.test" });
});

const raw = (text: string, html = "", images: string[] = []): ResolvedSignature => ({ id: "g_sig000000001", text, html, images, edited: false });
/** the phone's reading: the desktop's schema, with the inert DOM */
const readSchema = (html: string) => schemaHtml(html, inertDom);
const sig = (text: string, html = "", images: string[] = []) => asSent(raw(text, html, images), readSchema);

/** a store that answers at once; `fail` names a method that fails */
function store(fail?: string) {
  const calls: [string, Record<string, unknown>][] = [];
  const rpc = {
    call: async (method: string, params: Record<string, unknown>) => {
      calls.push([method, params]);
      if (method === fail) throw new Error("offline");
      if (method === "drafts.save") return { id: 7, generation: "g1", revision: ((params.baseRevision as number | undefined) ?? 0) + 1 };
      if (method === "compose.hold") return { held: true };
      if (method === "signatures.attach") return { assetId: `sig-${(params.hash as string).slice(0, 4)}`, filename: "signature.png", mime: "image/png", size: 900, contentId: `terno-sig-${params.hash as string}@terno` };
      return {};
    },
  } as unknown as RpcLike;
  return { rpc, calls };
}

describe("a composer's Send (plan 397 §4)", () => {
  beforeAll(() => setLocale("en", en));

  it("stores the draft first, then holds it for the Undo window on the stored revision", async () => {
    const { rpc, calls } = store();
    const s = new DraftSession(rpc, fields());
    s.edit({ bodyText: "See you" });
    const out = await sendDraft(rpc, s, { holdSeconds: 10, signature: sig("Ana"), now: () => 1_000 });
    expect(out).toEqual({ kind: "held", draftId: 7, goesAt: 11_000, windowMs: 10_000 });
    expect(calls.map((c) => c[0])).toEqual(["drafts.save", "compose.hold"]);
    expect(calls[1]![1]).toMatchObject({ draftId: 7, draftGeneration: "g1", draftRevision: 1, holdSeconds: 10, to: [{ email: "ana@example.com", name: "" }], authoredText: "See you" });
    expect(calls[1]![1].bodyText).toContain("Ana");
  });

  it("sends at once with Undo send off, and saves nothing after", async () => {
    const { rpc, calls } = store();
    const s = new DraftSession(rpc, fields());
    s.edit({ bodyText: "Now" });
    expect(await sendDraft(rpc, s, { holdSeconds: null, signature: null })).toEqual({ kind: "sent" });
    s.edit({ bodyText: "Now!" });
    await s.flush();
    expect(calls.map((c) => c[0])).toEqual(["drafts.save", "compose.send"]);
  });

  it("sends nothing with nobody to send to, or a typed address that isn't one", async () => {
    const { rpc, calls } = store();
    const none = await sendDraft(rpc, new DraftSession(rpc, fields({ toText: "" })), { holdSeconds: null, signature: null });
    expect(none.kind).toBe("problem");
    const bad = await sendDraft(rpc, new DraftSession(rpc, fields({ toText: "ana@" })), { holdSeconds: null, signature: null });
    expect(bad).toMatchObject({ kind: "problem", field: "to" });
    expect(calls).toHaveLength(0);
  });

  it("says so when it couldn't be stored, or couldn't go", async () => {
    const unsaved = store("drafts.save");
    const a = new DraftSession(unsaved.rpc, fields());
    a.edit({ bodyText: "x" });
    expect(await sendDraft(unsaved.rpc, a, { holdSeconds: null, signature: null })).toEqual({ kind: "unsaved", message: en["mobile.compose.unsaved"] });
    expect(unsaved.calls.some((c) => c[0] === "compose.send")).toBe(false);
    const down = store("compose.send");
    const b = new DraftSession(down.rpc, fields());
    b.edit({ bodyText: "x" });
    expect(await sendDraft(down.rpc, b, { holdSeconds: null, signature: null })).toEqual({ kind: "failed", message: "Couldn’t send: offline" });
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
    const sending = sendDraft(rpc, s, { holdSeconds: 5, signature: null });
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
    expect(await sendDraft(rpc, s, { holdSeconds: null, signature: null })).toEqual({ kind: "sent" });
    expect(calls.map((c) => c[0])).toEqual(["drafts.save", "compose.send"]);
  });

  // 11: a revision the store no longer has failed again on every Send, with no way to keep the text
  it("a stored revision gone elsewhere makes the draft one to keep as a copy", async () => {
    const rpc = {
      call: async (m: string) => (m === "drafts.save" ? { id: 7, generation: "g1", revision: 1 } : Promise.reject(Object.assign(new Error("gone"), { code: "STALE" }))),
    } as unknown as RpcLike;
    const s = new DraftSession(rpc, fields());
    s.edit({ bodyText: "x" });
    expect(await sendDraft(rpc, s, { holdSeconds: null, signature: null })).toMatchObject({ kind: "unsaved" });
    expect(s.status).toBe("gone");
  });
});

describe("plan 385 §5: the phone sends a signature as the desktop does", () => {
  beforeAll(() => setLocale("en", en));
  const hash = "c".repeat(32);
  const logo = `<div>Ana</div><div><img src="cid:terno-sig-${hash}@terno" alt="" width="240" style="max-width:100%;height:auto"></div>`;

  it("sends the signature's HTML with its picture as the draft's own inline file, staged before the last save", async () => {
    const { rpc, calls } = store();
    const s = new DraftSession(rpc, fields());
    s.edit({ bodyText: "See you\n" });
    expect(await sendDraft(rpc, s, { holdSeconds: null, signature: sig("Ana", logo, [hash]) })).toEqual({ kind: "sent" });
    expect(calls.map((c) => c[0])).toEqual(["drafts.save", "signatures.attach", "drafts.save", "compose.send"]);
    expect(calls[1]![1]).toEqual({ accountId: 1, hash });
    // the draft owns the picture: its last save names it, and the send is fenced by that save's revision
    expect(calls[2]![1].attachments).toEqual([expect.objectContaining({ contentId: `terno-sig-${hash}@terno` })]);
    const sent = calls[3]![1];
    expect(sent).toMatchObject({ draftRevision: 2, attachments: [expect.objectContaining({ contentId: `terno-sig-${hash}@terno` })] });
    expect(sent.bodyText).toBe("See you\n\n-- \nAna");
    // the HTML: the words, then the signature without its "-- " line, its picture by content id
    expect(sent.bodyHtml).toContain("<div>See you</div>");
    expect(sent.bodyHtml).toContain(`<div>${logo}</div>`);
    expect(sent.bodyHtml).not.toContain("-- ");
  });

  it("after Undo send, the picture the held send left is used again, never staged twice", async () => {
    const { rpc, calls } = store();
    const kept = { assetId: "sig-cccc", filename: "signature.png", mime: "image/png", size: 900, contentId: `terno-sig-${hash}@terno` };
    const s = new DraftSession(rpc, fields({ bodyText: "Again", attachments: [kept] }), { id: 7, generation: "g1", revision: 3 });
    s.edit({ bodyText: "Again!" });
    expect((await sendDraft(rpc, s, { holdSeconds: 5, signature: sig("Ana", logo, [hash]) })).kind).toBe("held");
    expect(calls.map((c) => c[0])).toEqual(["drafts.save", "compose.hold"]);
    expect(calls[1]![1].attachments).toEqual([kept]);
  });

  it("a picture that can't be staged stops the send and says so; the draft can be edited again", async () => {
    const { rpc, calls } = store("signatures.attach");
    const s = new DraftSession(rpc, fields());
    s.edit({ bodyText: "x" });
    const out = await sendDraft(rpc, s, { holdSeconds: null, signature: sig("", logo, [hash]) });
    expect(out).toMatchObject({ kind: "failed", message: expect.stringContaining(en["signatures.error.imageMissing"]) });
    expect(calls.some((c) => c[0] === "compose.send")).toBe(false);
    expect(s.edit({ bodyText: "y" })).toBe(true);
  });

  it("a plain signature (text alone) sends text alone, as before; another signature's picture left on the draft isn't sent", () => {
    const stale = { assetId: "old", filename: "signature.png", mime: "image/png", size: 1, contentId: `terno-sig-${"d".repeat(32)}@terno` };
    const parts = sendParts(fields({ bodyText: "Hi", attachments: [stale] }), sig("Ana"));
    expect(parts).toEqual({ bodyText: "Hi\n\n-- \nAna", bodyHtml: undefined, attachments: [] });
    expect(sendParts(fields({ bodyText: "", attachments: [stale] }), sig("", logo, [hash])).attachments).toEqual([]);
  });
});

describe("Astra's code review of plan 385 §5", () => {
  beforeAll(() => setLocale("en", en));
  const hash = "c".repeat(32);
  const other = "e".repeat(32);
  const cid = (h: string) => `terno-sig-${h}@terno`;
  const picture = (h: string) => `<div><img src="cid:${cid(h)}" alt="" width="240" style="max-width:100%;height:auto"></div>`;

  /** a store that keeps one draft as the real ones do: no account change while the stored draft or the save holds files */
  function strictStore() {
    const calls: [string, Record<string, unknown>][] = [];
    let row: { accountId: number; attachments: unknown[]; revision: number } | null = null;
    const rpc = {
      call: async (method: string, p: Record<string, unknown>) => {
        calls.push([method, p]);
        if (method === "drafts.save") {
          const files = (p.attachments as unknown[] | undefined) ?? row?.attachments ?? [];
          if (row && row.accountId !== p.accountId && (row.attachments.length || files.length)) throw Object.assign(new Error("unavailable"), { code: "BAD_REQUEST" });
          row = { accountId: p.accountId as number, attachments: files, revision: (row?.revision ?? 0) + 1 };
          return { id: 7, generation: "g1", revision: row.revision };
        }
        return { ok: true };
      },
    } as unknown as RpcLike;
    return { rpc, calls, row: () => row };
  }

  it("an alias switch with an old signature image can't leave Send using the previous address", async () => {
    const { rpc, calls } = store();
    const image = { assetId: "sig-cccc", filename: "signature.png", mime: "image/png", size: 900, contentId: cid(hash) };
    const file = { assetId: "f1", filename: "a.pdf", mime: "application/pdf", size: 9, contentId: null };
    const s = new DraftSession(rpc, fields({ bodyText: "Undone", attachments: [file, image] }));
    const switching = changeFrom(s, 1, "desk@example.test");
    expect(s.fields).toMatchObject({ sendAs: "desk@example.test", attachments: [file] });
    expect(await switching).toBe(true);
    expect(await sendDraft(rpc, s, { holdSeconds: null, signature: null })).toMatchObject({ kind: "sent" });
    expect(calls.find(([m]) => m === "compose.send")?.[1]).toMatchObject({ sendAs: "desk@example.test", attachments: [file] });
  });

  // 1: after Undo send, another From made the draft one no store would keep
  it("1: another From after Undo send lets the old signature's pictures go under the old account first, then changes account", async () => {
    const kept = { assetId: "sig-cccc", filename: "signature.png", mime: "image/png", size: 900, contentId: cid(hash) };
    const { rpc, calls, row } = strictStore();
    const s = new DraftSession(rpc, fields({ bodyText: "Undone", attachments: [kept] }));
    s.materialize();
    expect(await s.flush()).toBe(true);
    expect(await changeFrom(s, 2)).toBe(true);
    expect(await s.flush()).toBe(true);
    const saves = calls.filter((c) => c[0] === "drafts.save").map((c) => [c[1].accountId, c[1].attachments]);
    expect(saves).toEqual([[1, [kept]], [1, []], [2, []]]);
    expect(row()).toMatchObject({ accountId: 2, attachments: [] });
    // the way it was: the account changed with the picture still stored, and every save after was refused
    const before = strictStore();
    const b = new DraftSession(before.rpc, fields({ bodyText: "Undone", attachments: [kept] }));
    b.materialize();
    await b.flush();
    b.edit({ accountId: 2 });
    expect(await b.flush()).toBe(false);
  });

  it("1: a draft's own files keep From, and one that couldn't be stored changes nothing", async () => {
    const file = { assetId: "f1", filename: "a.pdf", mime: "application/pdf", size: 9, contentId: null };
    const { rpc } = strictStore();
    const s = new DraftSession(rpc, fields({ bodyText: "x", attachments: [file, { assetId: "sig-cccc", filename: "signature.png", mime: "image/png", size: 900, contentId: cid(hash) }] }));
    const down = { call: async () => Promise.reject(new Error("offline")) } as unknown as RpcLike;
    const offline = new DraftSession(down, fields({ bodyText: "x", attachments: [{ assetId: "sig-cccc", filename: "signature.png", mime: "image/png", size: 900, contentId: cid(hash) }] }));
    expect(await changeFrom(offline, 2)).toBe(false);
    expect(offline.fields.accountId).toBe(1);
    s.materialize();
    await s.flush();
    expect(await changeFrom(s, 1)).toBe(true);
    expect(s.fields.attachments).toHaveLength(2);
    expect(await changeFrom(s, 2)).toBe(false);
    expect(s.fields).toMatchObject({ accountId: 1, attachments: [file, expect.anything()] });
  });

  // 2: stored HTML went out as it was
  it("2: the signature goes as the schema reads it; a picture only markup outside it names is never staged or sent", async () => {
    const html = `<div>Ana <a href="javascript:alert(1)">call</a></div><div><img src="https://tracker.example/p.gif"></div><script>alert(1)</script>${picture(hash)}<noscript>${picture(other)}</noscript>`;
    const { rpc, calls } = store();
    const s = new DraftSession(rpc, fields());
    s.edit({ bodyText: "Hi" });
    expect(await sendDraft(rpc, s, { holdSeconds: null, signature: sig("Ana", html, [hash, other]) })).toEqual({ kind: "sent" });
    expect(calls.filter((c) => c[0] === "signatures.attach").map((c) => c[1].hash)).toEqual([hash]);
    const sent = calls.find((c) => c[0] === "compose.send")![1];
    expect(sent.bodyHtml).not.toMatch(/javascript|tracker|script|alert|noscript/);
    expect(sent.bodyHtml).toContain(`src="cid:${cid(hash)}"`);
    expect(sent.bodyHtml).not.toContain(other);
    expect(sent.attachments).toEqual([expect.objectContaining({ contentId: cid(hash) })]);
    expect(sig("Ana", html, [hash, other])?.images).toEqual([hash]);
    // the editor's own HTML is what it was; HTML that can't be read goes as none
    const own = raw("Ana", `<div>Ana</div>${picture(hash)}`, [hash]);
    expect(asSent(own, readSchema)).toBe(own);
    expect(asSent(own, () => { throw new Error("too deep"); })).toMatchObject({ text: "Ana", html: "", images: [] });
  });

  // 4: a send whose pictures couldn't all be staged left files behind on every retry
  it("4: files staged for a send that the draft couldn't take go again", async () => {
    const calls: [string, Record<string, unknown>][] = [];
    let s!: DraftSession;
    const rpc = {
      call: async (method: string, p: Record<string, unknown>) => {
        calls.push([method, p]);
        if (method === "drafts.save") return { id: 7, generation: "g1", revision: 1 };
        // the composer closed while the picture was made
        if (method === "signatures.attach") s.sent();
        return { assetId: "sig-cccc", filename: "signature.png", mime: "image/png", size: 900, contentId: cid(hash) };
      },
    } as unknown as RpcLike;
    s = new DraftSession(rpc, fields());
    s.edit({ bodyText: "x" });
    expect(await sendDraft(rpc, s, { holdSeconds: null, signature: sig("", `<div>A</div>${picture(hash)}`, [hash]) })).toMatchObject({ kind: "failed", message: en["attachments.unavailable"] });
    expect(calls.map((c) => c[0])).toEqual(["drafts.save", "signatures.attach", "attachments.discard"]);
    expect(calls[2]![1]).toEqual({ accountId: 1, assetId: "sig-cccc" });
  });
});

describe("plan 449: Send later from the phone", () => {
  beforeAll(() => setLocale("en", en));

  it("schedules on the stored revision, held for nothing, Don't send if they reply only when asked", async () => {
    const { rpc, calls } = store();
    const s = new DraftSession(rpc, fields());
    s.edit({ bodyText: "Tomorrow, then" });
    expect(await sendDraft(rpc, s, { holdSeconds: 10, signature: null, now: () => 1_000, later: { at: 90_000 } })).toEqual({ kind: "scheduled", draftId: 7, at: 90_000, unlessReply: false });
    expect(calls.map((c) => c[0])).toEqual(["drafts.save", "compose.schedule"]);
    expect(calls[1]![1]).toMatchObject({ draftId: 7, draftGeneration: "g1", draftRevision: 1, sendAt: 90_000, authoredText: "Tomorrow, then" });
    expect(calls[1]![1]).not.toHaveProperty("unlessReply");
    expect(calls[1]![1]).not.toHaveProperty("holdSeconds");
    const r = store();
    const reply = new DraftSession(r.rpc, fields({ mode: "reply", threadId: 3, inReplyToMessageId: 9 }));
    reply.edit({ bodyText: "Yes" });
    expect(await sendDraft(r.rpc, reply, { holdSeconds: null, signature: null, now: () => 1_000, later: { at: 90_000, unlessReply: true } })).toMatchObject({ kind: "scheduled", unlessReply: true });
    expect(r.calls[1]![1]).toMatchObject({ unlessReply: true });
  });

  it("Codex 2: a time gone by is refused before anything is stored, and again if it passed while storing", async () => {
    const { rpc, calls } = store();
    const s = new DraftSession(rpc, fields());
    s.edit({ bodyText: "x" });
    expect(await sendDraft(rpc, s, { holdSeconds: null, signature: null, now: () => 5_000, later: { at: 5_000 } })).toEqual({ kind: "failed", message: "Pick a time in the future." });
    expect(calls).toHaveLength(0);
    let clock = 1_000;
    const slow = { call: async (m: string, p: Record<string, unknown>) => { clock = 6_000; return rpc.call(m as never, p as never); } } as unknown as RpcLike;
    const t2 = new DraftSession(slow, fields());
    t2.edit({ bodyText: "x" });
    expect(await sendDraft(slow, t2, { holdSeconds: null, signature: null, now: () => clock, later: { at: 5_000 } })).toEqual({ kind: "failed", message: "Pick a time in the future." });
    expect(calls.map((c) => c[0])).toEqual(["drafts.save"]);
    // thawed: it can be edited and sent again
    expect(t2.edit({ bodyText: "y" })).toBe(true);
  });

  it("a refusal thaws the draft and says it couldn't schedule, with the backend's why", async () => {
    const { rpc } = store("compose.schedule");
    const s = new DraftSession(rpc, fields());
    s.edit({ bodyText: "x" });
    expect(await sendDraft(rpc, s, { holdSeconds: null, signature: null, now: () => 1_000, later: { at: 90_000 } })).toEqual({ kind: "failed", message: "Couldn’t schedule: offline" });
    expect(s.edit({ bodyText: "y" })).toBe(true);
  });
});

it("distinguishes a Gmail alias and a native SMTP address with the same spelling", () => {
  const email = "support@example.test";
  const native = { id: "bbccbbaa-1111-4111-8111-123456789abc", name: "Desk", email };
  const account = { id: 7, email: "owner@example.test", nativeSenders: [native] } as Account;
  const message = { to: [{ email }], cc: [] } as unknown as import("@terno/core").MessageDetail;
  expect(replySender(account, message)).toBe("smtp:" + native.id + ":" + email);
  account.sendAs = [{ isDefault: true, name: "Alias", email }];
  const choices = senders([account]);
  expect(new Set(choices.map((a) => a.label)).size).toBe(3);
  expect(replySender(account, message)).toBe(email);
  account.defaultSender = choices[2]!.sendAs!;
  expect(replySender(account, message)).toBe(account.defaultSender);
});

it("replies from a unique shared alias and falls back to the chosen default on ambiguous forwards", () => {
  const desk = { id: crypto.randomUUID(), name: "Desk", email: "desk@brand.test" };
  const help = { id: crypto.randomUUID(), name: "Help", email: "help@brand.test", connectionId: desk.id };
  const account = { id: 7, email: "owner@example.test", nativeSenders: [help, desk], defaultSender: "smtp:" + desk.id + ":" + desk.email } as Account;
  const message = { to: [{ email: "list@brand.test" }], cc: [{ email: "HELP@brand.test" }] } as unknown as import("@terno/core").MessageDetail;
  expect(replySender(account, message)).toBe("smtp:" + help.id + ":" + help.email);
  expect(replySender(account, { ...message, to: [desk] })).toBe(account.defaultSender);
  expect(replySender(account, { ...message, cc: [] })).toBe(account.defaultSender);
});
