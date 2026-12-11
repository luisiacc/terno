import type { Account } from "@terno/core";
import { expect, it } from "vitest";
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
