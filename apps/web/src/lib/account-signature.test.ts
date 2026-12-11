// @vitest-environment jsdom
import { signatureImageCid, type Account, type Signature, type ThreadDetail } from "@terno/core";
import type { Draft } from "@terno/core/rpc";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("~/rpc/connection", () => ({ client: rpc }));
// plan 392: a reopened forward's Send reads its original first (all its files here: nothing owed)
vi.mock("~/state/threads", async (original) => ({ ...(await original<typeof import("~/state/threads")>()), invalidateThreads: vi.fn(), loadThread: vi.fn(async () => detail) }));
const { sendDraft } = await import("./compose");
const { createDraft, editDraft, flushDraft, forgetDraft, fromServer, nothingWritten, setDraftTransport, useDrafts } = await import("./drafts");
const { newFields, replyFields } = await import("./compose-fields");
const { chooseSignature, resolveSignature, useSignatures } = await import("./signatures");
const { emptyMessage } = await import("./drafts");
const { setApp } = await import("~/state/app");

/** Plan 351: one list for every account; each account names its defaults, each draft may choose its own. */
const HASH = "0123456789abcdef0123456789abcdef";
const sig = (id: string, name: string, text: string, html = `<div>${text}</div>`): Signature => ({ id, name, text, html, createdAt: 1, updatedAt: 1 });
const work = sig("g_work00001", "Work", "Signature A");
const home = sig("g_home00001", "Home", "Signature B", "<div><b>Signature B</b></div>");
const logo = sig("g_logo00001", "Logo", "Luis", `<div>Luis</div><div><img src="cid:${signatureImageCid(HASH)}" alt="" width="120"></div>`);
const a = { id: 1, email: "a@example.test", signatureNew: work.id, signatureReply: work.id } as Account;
const b = { id: 2, email: "b@example.test", signatureNew: home.id, signatureReply: null } as Account;
const detail = { thread: { id: 7, subject: "Source" }, messages: [{ id: 3, isSent: false, from: { name: "Sender", email: "sender@example.test" }, to: [{ name: "", email: a.email }], cc: [], subject: "Source", date: 0, bodyText: "Original source", snippet: "", accountId: 1, attachmentState: "complete", attachments: [] }] } as unknown as ThreadDetail;

beforeEach(() => {
  useDrafts.setState({ drafts: {} });
  setApp({ accounts: [a, b] });
  useSignatures.setState({ list: [home, logo, work] });
  rpc.call.mockReset();
});
afterEach(() => { for (const key of Object.keys(useDrafts.getState().drafts)) forgetDraft(key); setDraftTransport(async () => null); });

const sent = () => rpc.call.mock.calls.find(([method]) => method === "compose.send")![1];

it("a draft follows its From account's default for its kind, live; its own choice wins; one deleted since is none", () => {
  const accounts = [a, b];
  expect(resolveSignature({ accountId: 1, mode: "new" }, accounts, [work, home])?.text).toBe("Signature A");
  expect(resolveSignature({ accountId: 2, mode: "new" }, accounts, [work, home])?.text).toBe("Signature B");
  // b has none for replies, and a forward is a reply's kind
  expect(resolveSignature({ accountId: 2, mode: "forward" }, accounts, [work, home])).toBeNull();
  expect(resolveSignature({ accountId: 2, mode: "new", signature: { id: work.id } }, accounts, [work, home])?.text).toBe("Signature A");
  expect(resolveSignature({ accountId: 1, mode: "new", signature: { id: null } }, accounts, [work, home])).toBeNull();
  expect(resolveSignature({ accountId: 1, mode: "new", signature: { id: work.id, html: "<div>Today</div>", text: "Today" } }, accounts, [])).toMatchObject({ text: "Today", edited: true });
  expect(resolveSignature({ accountId: 1, mode: "new", signature: { id: "g_deleted01" } }, accounts, [work, home])).toBeNull();
  expect(resolveSignature({ accountId: 1, mode: "new" }, accounts, [home])).toBeNull();
});

it.each(["new", "reply", "replyAll", "forward"] as const)("%s keeps authored fields across From switches, save/reopen and Send, with the signature of the account it goes from", async (mode) => {
  const fields = mode === "new" ? newFields(1) : replyFields(mode, detail, a, { forwardRefs: [] });
  const originalQuote = fields.quotedText;
  const key = createDraft({ ...fields, toText: "to@example.test", auto: { to: [], cc: [], bcc: [] }, bodyText: "Authored Signature A", bodyHtml: "<p>Authored <strong>Signature A</strong></p>" });
  let saved!: Draft;
  setDraftTransport(async (_method, params) => { saved = { ...(params as object), id: 42, generation: "generation", revision: 1, updatedAt: 0 } as Draft; return saved; });
  for (const accountId of [2, 1, 2]) expect(editDraft(key, { accountId })).toBe(true);
  await flushDraft(key);
  expect(saved).toMatchObject({ accountId: 2, bodyText: "Authored Signature A", signature: null });
  const reopened = fromServer(saved);
  forgetDraft(key);
  useDrafts.setState({ drafts: { [reopened.key]: reopened } });
  rpc.call.mockResolvedValue({ opId: "queued", threadId: 7 });
  expect(await sendDraft(reopened.key)).toBe(true);
  // b's new-message signature; none for its replies and forwards
  const signed = mode === "new";
  expect(sent().bodyText).toBe(`Authored Signature A${signed ? "\n\n-- \nSignature B" : ""}${originalQuote ? `\n\n${originalQuote}` : ""}`);
  const body = new DOMParser().parseFromString(sent().bodyHtml, "text/html").body.innerHTML;
  // the HTML has the signature as made (its bold), without a visible "-- "
  expect(body.startsWith(`<div>Authored <b>Signature A</b></div>${signed ? "<div><br></div><div><div><b>Signature B</b></div></div>" : ""}`)).toBe(true);
  expect(body).not.toContain("-- <br>");
});

it("a draft's own edited copy goes as written; none sends none; a chosen one is the user's work", async () => {
  const key = createDraft({ ...newFields(1), toText: "to@example.test", bodyText: "Hi", bodyHtml: "<p>Hi</p>" });
  expect(nothingWritten({ ...useDrafts.getState().drafts[key]!, toText: "", bodyText: "", bodyHtml: "" })).toBe(true);
  editDraft(key, { signature: { id: null } });
  expect(nothingWritten({ ...useDrafts.getState().drafts[key]!, toText: "", bodyText: "", bodyHtml: "" })).toBe(false);
  editDraft(key, { signature: { id: work.id, html: "<div>Signature A, <i>today</i></div>", text: "Signature A, today" } });
  setDraftTransport(async (_method, params) => ({ ...(params as object), id: 44, generation: "g", revision: 1, updatedAt: 0 }));
  rpc.call.mockResolvedValue({ opId: "queued", threadId: 7 });
  expect(await sendDraft(key)).toBe(true);
  expect(sent().bodyText).toBe("Hi\n\n-- \nSignature A, today");
  expect(new DOMParser().parseFromString(sent().bodyHtml, "text/html").body.innerHTML).toBe("<div>Hi</div><div><br></div><div><div>Signature A, <i>today</i></div></div>");
});

it("a plain body under a rich signature goes as HTML too", async () => {
  const key = createDraft({ ...newFields(2), toText: "to@example.test", bodyText: "Plain\nlines", bodyHtml: "" });
  setDraftTransport(async (_method, params) => ({ ...(params as object), id: 45, generation: "g", revision: 1, updatedAt: 0 }));
  rpc.call.mockResolvedValue({ opId: "queued", threadId: 7 });
  expect(await sendDraft(key)).toBe(true);
  expect(sent().bodyText).toBe("Plain\nlines\n\n-- \nSignature B");
  expect(new DOMParser().parseFromString(sent().bodyHtml, "text/html").body.innerHTML).toBe("<div>Plain</div><div>lines</div><div><br></div><div><div><b>Signature B</b></div></div>");
});

it("a signature's picture becomes one of the draft's files before it goes, and goes as an inline part; with none chosen it stays behind", async () => {
  const ref = { assetId: "asset-1", filename: "signature.png", mime: "image/png", size: 10, contentId: signatureImageCid(HASH) };
  const key = createDraft({ ...newFields(1), toText: "to@example.test", bodyText: "Hi", bodyHtml: "<p>Hi</p>", signature: { id: logo.id } });
  setDraftTransport(async (_method, params) => ({ ...(params as object), id: 46, generation: "g", revision: 1, updatedAt: 0 }));
  rpc.call.mockImplementation(async (method: string) => (method === "signatures.attach" ? ref : { opId: "queued", threadId: 7 }));
  expect(await sendDraft(key)).toBe(true);
  expect(rpc.call).toHaveBeenCalledWith("signatures.attach", { accountId: 1, hash: HASH });
  expect(sent().attachments).toEqual([ref]);
  expect(sent().bodyHtml).toContain(`src="cid:${signatureImageCid(HASH)}"`);

  rpc.call.mockReset();
  const other = createDraft({ ...newFields(1), toText: "to@example.test", bodyText: "Hi", bodyHtml: "<p>Hi</p>", signature: { id: null }, attachments: [ref] });
  setDraftTransport(async (_method, params) => ({ ...(params as object), id: 47, generation: "g", revision: 1, updatedAt: 0 }));
  rpc.call.mockResolvedValue({ opId: "queued", threadId: 7 });
  expect(await sendDraft(other)).toBe(true);
  expect(rpc.call).not.toHaveBeenCalledWith("signatures.attach", expect.anything());
  expect(sent().attachments).toEqual([]);
});

it("Codex code review 3: a signature's picture made a file for the send isn't a message: Send still asks", () => {
  const ref = { assetId: "asset-1", filename: "signature.png", mime: "image/png", size: 10, contentId: signatureImageCid(HASH) };
  const key = createDraft({ ...newFields(1), toText: "to@example.test", bodyText: "", bodyHtml: "", attachments: [ref] });
  expect(emptyMessage(useDrafts.getState().drafts[key]!)).toBe(true);
  editDraft(key, { attachments: [ref, { ...ref, assetId: "asset-2", filename: "real.pdf", contentId: null }] });
  expect(emptyMessage(useDrafts.getState().drafts[key]!)).toBe(false);
});

it("Codex code review 8: choosing another signature lets go of the pictures a send made files of, unless it names them", () => {
  const ref = { assetId: "asset-1", filename: "signature.png", mime: "image/png", size: 10, contentId: signatureImageCid(HASH) };
  const file = { assetId: "asset-2", filename: "real.pdf", mime: "application/pdf", size: 10 };
  const d = { accountId: 1, mode: "new" as const, attachments: [ref, file] };
  expect(chooseSignature(d, null, [a, b], [work, logo])).toEqual({ signature: { id: null }, attachments: [file] });
  expect(chooseSignature(d, logo.id, [a, b], [work, logo])).toEqual({ signature: { id: logo.id } });
});

it("Codex code review 2, Gemini review: a signature whose pictures changed while Send saved the draft stops that Send; the next one sends them", async () => {
  const other = "fedcba9876543210fedcba9876543210";
  const logo2 = sig("g_logo00001", "Logo", "Luis", `<div><img src="cid:${signatureImageCid(other)}"></div>`);
  const key = createDraft({ ...newFields(1), toText: "to@example.test", bodyText: "Hi", bodyHtml: "<p>Hi</p>", signature: { id: logo.id } });
  // the save Send waits for: meanwhile another window changed the logo
  setDraftTransport(async (_method, params) => { useSignatures.setState({ list: [home, logo2, work] }); return { ...(params as object), id: 48, generation: "g", revision: 1, updatedAt: 0 } as Draft; });
  rpc.call.mockImplementation(async (method: string, p: { hash?: string }) => (method === "signatures.attach" ? { assetId: `asset-${p.hash}`, filename: "signature.png", mime: "image/png", size: 10, contentId: signatureImageCid(p.hash!) } : { opId: "queued", threadId: 7 }));
  expect(await sendDraft(key)).toBe(false);
  expect(rpc.call.mock.calls.some(([method]) => method === "compose.send")).toBe(false);
  setDraftTransport(async (_method, params) => ({ ...(params as object), id: 48, generation: "g", revision: 2, updatedAt: 0 }) as Draft);
  expect(await sendDraft(key)).toBe(true);
  expect(sent().bodyHtml).toContain(signatureImageCid(other));
  expect(sent().attachments).toEqual(expect.arrayContaining([expect.objectContaining({ contentId: signatureImageCid(other) })]));
});

it("Astra review: an imported signature's data: pictures are read from its HTML (no network), within 4 MB", async () => {
  const { dataPictureUrls, dataUrlBlob } = await import("./signatures");
  const png = "data:image/png;base64,iVBORw0KGgo=";
  expect(dataPictureUrls(`<img src="${png}"><img src="${png}"><img src="data:image/svg+xml;base64,PHN2Zy8+"><img src="https://x.test/a.png">`)).toEqual([png, "data:image/svg+xml;base64,PHN2Zy8+"]);
  // one it can't read is counted as left out (Gemini review), never read
  expect(dataUrlBlob("data:image/svg+xml;base64,PHN2Zy8+")).toBeNull();
  expect(dataUrlBlob("data:image/png;charset=utf-8;base64,iVBORw0KGgo=")!.type).toBe("image/png");
  const blob = dataUrlBlob(png)!;
  expect(blob.type).toBe("image/png");
  expect(new Uint8Array(await blob.arrayBuffer()).slice(0, 4)).toEqual(new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
  expect(dataUrlBlob("data:image/jpg;base64,/9j/")!.type).toBe("image/jpeg");
  expect(dataUrlBlob("data:text/html;base64,PGI+")).toBeNull();
});

it("Codex code review round 2 #4: Send on an empty draft asks before its signature's pictures become files", async () => {
  const key = createDraft({ ...newFields(1), toText: "to@example.test", bodyText: "", bodyHtml: "", signature: { id: logo.id } });
  setDraftTransport(async (_method, params) => ({ ...(params as object), id: 49, generation: "g", revision: 1, updatedAt: 0 }) as Draft);
  rpc.call.mockResolvedValue({ opId: "queued", threadId: 7 });
  expect(await sendDraft(key)).toBe(false);
  expect(rpc.call).not.toHaveBeenCalledWith("signatures.attach", expect.anything());
  expect(useDrafts.getState().drafts[key]!.attachments ?? []).toEqual([]);
});
