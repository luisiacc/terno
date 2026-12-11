import type { FileSource } from "@terno/client/attachment-stage";
import { newFields } from "@terno/client/compose-fields";
import { DraftSession } from "@terno/client/draft-session";
import type { RpcLike } from "@terno/client/rpc";
import { MAX_ATTACHMENT_BYTES, type Account } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { attachToDraft, type AttachTo } from "./attach";

beforeAll(() => setLocale("en", en));

const file = (name: string, bytes: Uint8Array | number, mime = ""): FileSource => {
  const data = typeof bytes === "number" ? new Uint8Array(0) : bytes;
  const size = typeof bytes === "number" ? bytes : bytes.length;
  return { name, mime, size, slice: async (s, e) => data.slice(s, e) };
};

function engine(o: { fail?: string } = {}) {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  let n = 0;
  const rpc = {
    call: vi.fn(async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      if (method === o.fail) throw new Error(`${method} failed`);
      if (method === "attachments.create") return { assetId: `a${++n}`, filename: params.filename, mime: params.mime, size: params.size, contentId: null };
      if (method === "drafts.save") return { id: 9, generation: "g", revision: 1 };
      return {};
    }),
    on: () => () => {},
  } as unknown as RpcLike;
  return { rpc, of: (m: string) => calls.filter((c) => c.method === m) };
}

const outlook = [{ id: 1, kind: "microsoft", email: "me@acme.studio" }] as Account[];
const gmail = [{ id: 1, kind: "gmail", email: "me@gmail.com" }] as Account[];
const target = (rpc: RpcLike, accounts: readonly Account[], over: Partial<AttachTo> = {}) => {
  const session = new DraftSession(rpc, newFields(1));
  return { session, to: { rpc, session, accounts, signature: null, open: () => true, yieldTo: async () => {}, ...over } as AttachTo };
};

describe("plan 379 §8: files picked on the phone go into its draft", () => {
  it("stages each file, then the draft takes them and is saved", async () => {
    const e = engine();
    const { session, to } = target(e.rpc, outlook);
    const result = await attachToDraft(to, [file("plan.pdf", new Uint8Array([1, 2, 3]), "application/pdf"), file("IMG_1.jpg", new Uint8Array([4]))]);
    expect(result).toEqual({ added: 2, problem: null });
    expect(session.fields.attachments?.map((a) => [a.filename, a.mime])).toEqual([["plan.pdf", "application/pdf"], ["IMG_1.jpg", "application/octet-stream"]]);
    expect(e.of("attachments.seal")).toHaveLength(2);
    await session.flush();
    expect(e.of("drafts.save").at(-1)!.params.attachments).toHaveLength(2);
  });

  it("on Gmail, a file Gmail won't send is left out and said; the rest go in", async () => {
    const e = engine();
    const { session, to } = target(e.rpc, gmail);
    const result = await attachToDraft(to, [file("setup.exe", new Uint8Array(10)), file("notes.txt", new TextEncoder().encode("hi"))]);
    expect(result.added).toBe(1);
    expect(result.problem).toMatch(/setup\.exe/);
    expect(session.fields.attachments?.map((a) => a.filename)).toEqual(["notes.txt"]);
  });

  it("a file mail can't carry is named with the limit, and nothing is stored", async () => {
    const e = engine();
    const { session, to } = target(e.rpc, outlook);
    const result = await attachToDraft(to, [file("film.mov", MAX_ATTACHMENT_BYTES + 1)]);
    expect(result.added).toBe(0);
    expect(result.problem).toMatch(/film\.mov/);
    expect(e.of("attachments.create")).toHaveLength(0);
    expect(session.fields.attachments ?? []).toEqual([]);
  });

  it("files that together are past what a message carries are refused before anything is stored", async () => {
    const e = engine();
    const { to } = target(e.rpc, outlook);
    const half = Math.floor(MAX_ATTACHMENT_BYTES * 0.6);
    const result = await attachToDraft(to, [file("a.bin", half), file("b.bin", half)]);
    expect(result).toEqual({ added: 0, problem: expect.stringMatching(/too large|too big/i) });
    expect(e.of("attachments.create")).toHaveLength(0);
  });

  it("a composer closed while they're stored takes none, and what was stored is discarded", async () => {
    const e = engine();
    let open = true;
    const { session, to } = target(e.rpc, outlook, { open: () => open });
    const run = attachToDraft(to, [file("a.txt", new Uint8Array([1])), file("b.txt", new Uint8Array([2]))]);
    open = false;
    const result = await run;
    expect(result.added).toBe(0);
    expect(result.problem).toMatch(/./);
    expect(session.fields.attachments ?? []).toEqual([]);
    expect(e.of("attachments.discard").length).toBe(e.of("attachments.create").length);
  });

  it("a draft moved to another account meanwhile takes none", async () => {
    const e = engine();
    const { session, to } = target(e.rpc, [...outlook, { id: 2, kind: "microsoft", email: "b@acme.studio" } as Account]);
    const run = attachToDraft(to, [file("a.txt", new Uint8Array([1]))]);
    session.edit({ accountId: 2 });
    expect((await run).added).toBe(0);
    expect(e.of("attachments.discard")).toHaveLength(e.of("attachments.create").length);
  });

  it("a failure while storing says so and leaves the draft as it was", async () => {
    const e = engine({ fail: "attachments.append" });
    const { session, to } = target(e.rpc, outlook);
    const result = await attachToDraft(to, [file("a.txt", new Uint8Array([1]))]);
    expect(result).toEqual({ added: 0, problem: "attachments.append failed" });
    expect(session.fields.attachments ?? []).toEqual([]);
    expect(e.of("attachments.discard")).toHaveLength(1);
  });

  it("an account that's gone says so", async () => {
    const e = engine();
    const { to } = target(e.rpc, []);
    expect((await attachToDraft(to, [file("a.txt", new Uint8Array([1]))])).problem).toMatch(/no longer connected/);
  });

  it("a Gmail copy that can't be read is said by name, never thrown (Astra's review of step 4)", async () => {
    const e = engine();
    const { to } = target(e.rpc, gmail);
    const broken: FileSource = { name: "scan.pdf", mime: "", size: 10, slice: async () => { throw new Error("gone"); } };
    const result = await attachToDraft(to, [broken]);
    expect(result).toEqual({ added: 0, problem: expect.stringMatching(/scan\.pdf/) });
  });

  it("a size check the person typed through is checked again; a draft that never holds still is refused (Astra's review of step 4)", async () => {
    const e = engine();
    const long = "x".repeat(20_000);
    let edits = 0;
    const once = target(e.rpc, outlook, { yieldTo: async () => { if (edits++ === 0) once.session.edit({ bodyText: long + "y" }); } });
    once.session.edit({ bodyText: long });
    expect((await attachToDraft(once.to, [file("a.txt", new Uint8Array([1]))])).added).toBe(1);
    const restless = target(e.rpc, outlook, { yieldTo: async () => void restless.session.edit({ bodyText: restless.session.fields.bodyText + "z" }) });
    restless.session.edit({ bodyText: long });
    const refused = await attachToDraft(restless.to, [file("a.txt", new Uint8Array([1]))]);
    expect(refused.added).toBe(0);
  });

  // plan 385 §5: Send carries the signature's HTML and pictures, so the size check counts them
  it("counts the signature's HTML and its pictures: one not yet the draft's file is counted at its largest", async () => {
    const hash = "c".repeat(32);
    const html = `<div>Ana</div><div><img src="cid:terno-sig-${hash}@terno" alt="" style="max-width:100%;height:auto"></div>`;
    const signature = { id: "g_sig000000001", text: "Ana", html, images: [hash], edited: false };
    // near the limit: the words go twice (text and HTML part); a 256 KB picture tips it over
    const body = "x".repeat(9_500_000);
    const e = engine();
    const waiting = target(e.rpc, outlook, { signature });
    waiting.session.edit({ bodyText: body });
    expect(await attachToDraft(waiting.to, [file("a.txt", new Uint8Array([1]))])).toEqual({ added: 0, problem: expect.stringMatching(/too large|too big/i) });
    expect(e.of("attachments.create")).toHaveLength(0);
    // the same picture already the draft's file (a send undone) is counted at its own size
    const staged = target(e.rpc, outlook, { signature });
    staged.session.edit({ bodyText: body, attachments: [{ assetId: "s1", filename: "signature.png", mime: "image/png", size: 900, contentId: `terno-sig-${hash}@terno` }] });
    expect((await attachToDraft(staged.to, [file("a.txt", new Uint8Array([1]))])).added).toBe(1);
  });
});
