/**
 * Plan 326: spaces are kept on the backend, changed one edit at a time by id, each change announced with a newer
 * revision; a removed account leaves every space; "Use spaces" is off until turned on.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryTransportPair, RpcClient, type RpcError } from "@terno/core/rpc";
import type { SpacesSnapshot } from "@terno/core";
import { demoRegistry } from "@terno/mail";
import { afterEach, describe, expect, it } from "vitest";
import { Backend, plaintextCipher } from "./backend";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "terno-spaces-"));
  const backend = new Backend({ dbPath: join(dir, "terno.db"), version: "test", cipher: plaintextCipher, providers: demoRegistry, autoSync: false });
  await backend.store.ready;
  const ids: number[] = [];
  for (const name of ["work", "side", "home"]) ids.push((await backend.store.accounts.create({ kind: "imap", email: `${name}@example.test`, displayName: name, color: "brown", now: 1 })).account.id);
  const connect = () => {
    const [c, s] = createMemoryTransportPair();
    backend.connect(s, { clientId: `renderer-${Math.random()}`, origin: "renderer" });
    return new RpcClient(c);
  };
  const client = connect();
  const other = connect();
  const heard: SpacesSnapshot[] = [];
  other.on("spaces", (snapshot) => heard.push(snapshot));
  cleanups.push(async () => {
    client.close();
    other.close();
    await backend.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  });
  return { backend, client, ids, heard };
}

const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (error) {
    return (error as RpcError).code;
  }
  return null;
};

describe("spaces (plan 326)", () => {
  it("are off with none until made; each edit is kept, announced to every window and newer than the last", async () => {
    const { client, ids, heard } = await setup();
    const [work, side, home] = ids as [number, number, number];
    const start = (await client.call("app.bootstrap", {})).settings;
    expect([start.useSpaces, start.spaces]).toEqual([false, []]);
    await client.call("settings.update", { useSpaces: true });

    const made = await client.call("spaces.edit", { edit: { kind: "create", name: " Work ", accounts: [work, side, 999] } });
    expect(made.space).toMatchObject({ name: "Work", accounts: [work, side] });
    const id = made.space!.id;
    await client.call("spaces.edit", { edit: { kind: "create", name: "Home", accounts: [home] } });
    await client.call("spaces.edit", { edit: { kind: "account", id, accountId: side, on: false } });
    await client.call("spaces.edit", { edit: { kind: "move", id, to: 1 } });
    const settings = (await client.call("app.bootstrap", {})).settings;
    expect(settings.useSpaces).toBe(true);
    expect(settings.spaces.map((s) => [s.name, s.accounts])).toEqual([["Home", [home]], ["Work", [work]]]);
    await expect.poll(() => heard.length).toBe(4);
    expect(heard.map((h) => h.revision)).toEqual(heard.map((h) => h.revision).sort((a, b) => a - b));
    expect(new Set(heard.map((h) => h.revision)).size).toBe(4);
    expect(heard.at(-1)!.spaces).toEqual(settings.spaces);
  });

  it("refuses what it can't do, in words, and changes nothing", async () => {
    const { client, ids } = await setup();
    await client.call("spaces.edit", { edit: { kind: "create", name: "Work", accounts: [ids[0]!] } });
    expect(await refusal(client.call("spaces.edit", { edit: { kind: "create", name: "work", accounts: [] } }))).toBe("BAD_REQUEST");
    expect(await refusal(client.call("spaces.edit", { edit: { kind: "create", name: "  ", accounts: [] } }))).toBe("BAD_REQUEST");
    expect(await refusal(client.call("spaces.edit", { edit: { kind: "rename", id: "gone", name: "X" } }))).toBe("NOT_FOUND");
    expect((await client.call("app.bootstrap", {})).settings.spaces).toHaveLength(1);
  });

  it("a delete's Undo puts it back where it was", async () => {
    const { client, ids } = await setup();
    const a = (await client.call("spaces.edit", { edit: { kind: "create", name: "Work", accounts: [ids[0]!] } })).space!;
    await client.call("spaces.edit", { edit: { kind: "create", name: "Home", accounts: [ids[2]!] } });
    const gone = await client.call("spaces.edit", { edit: { kind: "delete", id: a.id } });
    expect(gone.snapshot.spaces.map((s) => s.name)).toEqual(["Home"]);
    const back = await client.call("spaces.edit", { edit: { kind: "restore", space: gone.space!, index: gone.index } });
    expect(back.snapshot.spaces.map((s) => [s.id, s.name])).toEqual([[a.id, "Work"], [expect.any(String), "Home"]]);
  });

  it("a removed account leaves every space, announced", async () => {
    const { client, ids, heard } = await setup();
    const [work, side] = ids as [number, number, number];
    await client.call("spaces.edit", { edit: { kind: "create", name: "Work", accounts: [work, side] } });
    await client.call("spaces.edit", { edit: { kind: "create", name: "Side", accounts: [side] } });
    await client.call("accounts.remove", { id: side });
    await expect.poll(() => heard.at(-1)?.spaces.map((s) => s.accounts)).toEqual([[work], []]);
    expect((await client.call("app.bootstrap", {})).settings.spaces.map((s) => s.accounts)).toEqual([[work], []]);
  });
});
