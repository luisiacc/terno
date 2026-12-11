import type { Account } from "@terno/core";
import { describe, expect, it } from "vitest";
import type { RpcLike } from "./rpc";
import { signatureBackend, snippetBackend } from "./signature-list";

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
