import { SIGNATURE_IMAGE_MAX, type Account } from "@terno/core";
import { describe, expect, it } from "vitest";
import type { RpcLike } from "./rpc";
import { signatureAttachments, signatureBackend, snippetBackend, unstagedPictures } from "./signature-list";

const recorder = () => {
  const calls: [string, unknown][] = [];
  const rpc = { call: async (method: string, params: unknown) => (calls.push([method, params]), method === "signatures.delete" ? { cleared: [] } : { id: "x" }), on: () => () => {} } as unknown as RpcLike;
  return { rpc, calls };
};

it("a deleted signature comes back with restore, and only to the defaults still empty", async () => {
  const { rpc, calls } = recorder();
  const accounts = [{ id: 1, signatureNew: null, signatureReply: "g_other0000001" }, { id: 2, signatureNew: null, signatureReply: null }] as unknown as Account[];
  const set: [number, string, string][] = [];
  const backend = signatureBackend(rpc, { accounts: () => accounts, setDefault: async (a, f, id) => set.push([a, f, id]) });
  await backend.restore("g_sig000000001", { name: "Work", html: "", text: "Luis" }, [
    { accountId: 1, kind: "new" },
    { accountId: 1, kind: "reply" },
    { accountId: 3, kind: "new" },
  ]);
  expect(calls).toEqual([["signatures.save", { name: "Work", html: "", text: "Luis", id: "g_sig000000001", base: null, restore: true }]]);
  expect(set).toEqual([[1, "signatureNew", "g_sig000000001"]]);
});

it("plan 504: one started from a draft is its From's on its first save only; one started in Settings is nobody's", async () => {
  const { rpc, calls } = recorder();
  const fields = { name: "Work", html: "", text: "Luis" };
  const backend = signatureBackend(rpc, { accounts: () => [], setDefault: async () => {}, startedFrom: (id) => (id === "g_a" ? { accountId: 2, sendAs: null } : id === "g_b" ? { accountId: 2, sendAs: "studio@x.test" } : undefined) });
  await backend.save("g_a", fields, null, false);
  await backend.save("g_a", fields, 5, false);
  await backend.save("g_b", fields, null, false);
  await backend.save("g_c", fields, null, false);
  expect(calls.map(([, p]) => p)).toEqual([
    { ...fields, id: "g_a", base: null, forAccount: 2 },
    { ...fields, id: "g_a", base: 5 },
    { ...fields, id: "g_b", base: null, forAccount: 2, forAlias: "studio@x.test" },
    { ...fields, id: "g_c", base: null },
  ]);
});

it("saves over another device's only when asked to", async () => {
  const { rpc, calls } = recorder();
  const snippets = snippetBackend(rpc);
  const fields = { name: "Intro", bodyHtml: "", bodyText: "Hi", subject: "", to: "", cc: "", bcc: "" };
  await snippets.save("s_1", fields, 4, false);
  await snippets.save("s_1", fields, 4, true);
  expect(calls.map(([, p]) => (p as { force?: boolean }).force)).toEqual([undefined, true]);
});

describe("where a signature is used (plan 382: the phone's list too)", () => {
  it("names each account by what it's used for there", async () => {
    const { setLocale } = await import("@terno/i18n");
    setLocale("en", (await import("@terno/i18n/locales/en")).default);
    const { usedFor } = await import("./signature-list");
    const accounts = [
      { id: 1, email: "a@x.test", signatureNew: "g_1", signatureReply: "g_1" },
      { id: 2, email: "b@x.test", signatureNew: "g_1", signatureReply: null },
      { id: 3, email: "c@x.test", signatureNew: null, signatureReply: "g_2" },
    ] as never;
    expect(usedFor({ id: "g_1" } as never, accounts)).toBe("New messages and replies · a@x.test · New messages · b@x.test");
    expect(usedFor({ id: "g_3" } as never, accounts)).toBeNull();
  });
});

describe("a signature's pictures as a draft's files (plan 351 revision 3, shared with the phone: plan 385 §5)", () => {
  const sig = { id: "g_sig000000001", html: "", text: "", images: ["a".repeat(32), "b".repeat(32)], edited: false };
  const ref = (hash: string) => ({ assetId: `x${hash[0]}`, filename: "signature", mime: "image/png", size: 10, contentId: `terno-sig-${hash}@terno` });

  it("stages each picture the draft doesn't have yet; one already its file (a send undone) is kept", async () => {
    const calls: [string, unknown][] = [];
    const rpc = { call: async (m: string, p: { hash: string }) => (calls.push([m, p]), ref(p.hash)) } as unknown as RpcLike;
    const added = await signatureAttachments(rpc, 3, sig, [ref("a".repeat(32))]);
    expect(calls).toEqual([["signatures.attach", { accountId: 3, hash: "b".repeat(32) }]]);
    expect(added.map((r) => r.contentId)).toEqual([`terno-sig-${"b".repeat(32)}@terno`]);
    expect(await signatureAttachments(rpc, 3, null, [])).toEqual([]);
  });

  it("Astra's code review of plan 385 §5, 4: a picture that can't be staged takes back what this attempt made, never the draft's own", async () => {
    const three = { ...sig, images: ["a".repeat(32), "b".repeat(32), "c".repeat(32), "b".repeat(32)] };
    const calls: [string, unknown][] = [];
    const rpc = {
      call: async (m: string, p: { hash?: string }) => {
        calls.push([m, p]);
        if (m === "signatures.attach" && p.hash === "c".repeat(32)) throw new Error("gone");
        return m === "signatures.attach" ? ref(p.hash!) : { ok: true };
      },
    } as unknown as RpcLike;
    await expect(signatureAttachments(rpc, 3, three, [ref("a".repeat(32))])).rejects.toThrow("gone");
    expect(calls).toEqual([
      ["signatures.attach", { accountId: 3, hash: "b".repeat(32) }],
      ["signatures.attach", { accountId: 3, hash: "c".repeat(32) }],
      ["attachments.discard", { accountId: 3, assetId: "xb" }],
    ]);
    // a picture shown twice is one file
    calls.length = 0;
    const twice = await signatureAttachments(rpc, 3, { ...sig, images: ["b".repeat(32), "b".repeat(32)] }, []);
    expect(twice).toHaveLength(1);
  });

  it("counts the pictures not yet staged at their known size, else the largest a picture can be", () => {
    const counted = unstagedPictures(sig, [ref("a".repeat(32))], (h) => (h === "z" ? 1 : undefined));
    expect(counted).toEqual([{ assetId: `signature-${"b".repeat(32)}`, filename: "signature", mime: "image/png", size: SIGNATURE_IMAGE_MAX, contentId: `terno-sig-${"b".repeat(32)}@terno` }]);
    expect(unstagedPictures(sig, [], () => 5).map((r) => r.size)).toEqual([5, 5]);
  });
});
