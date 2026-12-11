import type { RpcLike } from "@terno/client/rpc";
import type { Account } from "@terno/core";
import { describe, expect, it, vi } from "vitest";
import { composer, type Closed } from "./composer";

const accounts = [{ id: 1, email: "me@acme.studio" }] as Account[];
const store = () => {
  const calls: string[] = [];
  const rpc = { call: vi.fn(async (m: string) => (calls.push(m), m === "drafts.save" ? { id: 9, generation: "g", revision: 1 } : {})) } as unknown as RpcLike;
  return { rpc, calls };
};

describe("the phone's composer (plan 377 §4)", () => {
  it("keeps a written draft when it's pulled down; one with nothing in it just goes", async () => {
    const said: Closed[] = [];
    composer.sayWith((c) => said.push(c));
    const { rpc, calls } = store();
    expect(composer.open(rpc, { kind: "new" }, accounts)).toBe(true);
    const open = composer.current()!;
    open.session.edit({ bodyText: "Hola" });
    await composer.close(open);
    expect(composer.current()).toBeNull();
    expect(calls).toEqual(["drafts.save"]);
    composer.open(rpc, { kind: "new" }, accounts);
    await composer.close(composer.current()!);
    expect(said).toEqual(["kept", "discarded"]);
  });

  it("opening another keeps the first one's draft; nothing opens without an account", async () => {
    const said: Closed[] = [];
    composer.sayWith((c) => said.push(c));
    const { rpc, calls } = store();
    composer.open(rpc, { kind: "new" }, accounts);
    composer.current()!.session.edit({ bodyText: "first" });
    composer.open(rpc, { kind: "new", to: "ana@example.com" }, accounts);
    await vi.waitFor(() => expect(said).toEqual(["kept"]));
    expect(calls).toEqual(["drafts.save"]);
    expect(composer.current()!.session.fields.toText).toBe("ana@example.com");
    expect(composer.open(rpc, { kind: "new" }, [])).toBe(false);
    await composer.discard(composer.current()!);
    expect(said).toEqual(["kept", "deleted"]);
  });
});
