/**
 * Plan 320 §4.6 item 3, §11 "Accounts on different devices": the prompts' own addresses are every device's accounts and
 * this Mac's, read from plan 348's account records, while `ownAddresses` (facts, the categorizer, People) stays this
 * device's. The followups store's half is in the conformance suite (`alsoOwn`).
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAi, type AiOptions, type Completion, type CompletionRequest, type ProviderConfig } from "@terno/ai";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { demoRegistry } from "@terno/mail";
import { msg } from "@terno/store/conformance";
import type { SummarySources } from "@terno/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import { promptIdentity, readerAddressed } from "./prompt-identity";
import { withIdentity } from "./summaries";
import { FakeShare } from "./sync/testing/fake-share";
import { cleanup, macOn } from "./sync/testing/fixtures";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
  await cleanup();
});

const me = { name: "Me", email: "me@terno.test" };
/** the person's other mailbox: an account another of their devices holds, not this one */
const work = { name: "Me", email: "Me+news@Work.example" };

describe("the prompts' own set", () => {
  it("is this Mac's accounts and every device's, as address keys", async () => {
    const store = { accounts: { list: async () => [{ email: "Me@Terno.test" }] } } as never;
    expect([...(await promptIdentity(store, async () => ["me+news@work.example", "me@terno.test"]))].sort()).toEqual(["me@terno.test", "me@work.example"]);
  });

  it("widens where the reader is addressed, never narrows it", () => {
    const to = [{ name: "", email: "me@work.example" }];
    const cc = [{ name: "", email: "me@terno.test" }];
    expect(readerAddressed({ to, cc, readerIn: "cc" }, new Set(["me@work.example"]))).toBe("to");
    expect(readerAddressed({ to, cc, readerIn: "to" }, new Set())).toBe("to");
    expect(readerAddressed({ to: [], cc, readerIn: "none" }, new Set(["me@terno.test"]))).toBe("cc");
  });

  it("a summary's sources: mail from any device's mailbox is the reader's own", () => {
    const m = (fromEmail: string, own: boolean) => ({ fromEmail, own }) as SummarySources["messages"][number];
    const sources = { ownEmails: ["me@terno.test"], messages: [m("ana@x.test", false), m("Me@Work.example", false), m("me@terno.test", true)] } as unknown as SummarySources;
    const wide = withIdentity(sources, new Set(["me@terno.test", "me@work.example"]));
    expect(wide.messages.map((x) => x.own)).toEqual([false, true, true]);
    expect(wide.ownEmails).toEqual(["me@terno.test", "me@work.example"]);
    // nothing to widen: the same object
    expect(withIdentity(sources, new Set(["me@terno.test"]))).toBe(sources);
  });
});

describe("Devices: every device's accounts from the account records", () => {
  it("reads the addresses of plan 348's acct records in the mirror, none before pairing, again after a pull", async () => {
    const share = new FakeShare();
    const o = macOn(share, { install: "inst_oooooooo", name: "Studio" });
    const n = macOn(share, { install: "inst_nnnnnnnn", name: "Laptop" });
    await o.devices.start();
    await n.devices.start();
    expect(await n.devices.memberAddresses()).toEqual([]);
    await o.devices.add().catch(() => null);
    await o.devices.verifyCode("123456");
    await n.devices.join((await o.devices.add()).pairing!.code!);
    const acct = n.access.accountId;
    const row = (key: string, deleted = false) => ({ kind: "acct", key, hlc: "000001765100000:000000:inst_oooooooo", deleted, value: "\"x\"", holds: "" });
    await n.store.syncRecords.put(acct, [row("me@work.example displayName"), row("me@work.example color"), row("old@gone.example displayName", true)], Date.now());
    expect(await n.devices.memberAddresses()).toEqual(["me@work.example"]);
  });
});

describe("the dated reader asks with the prompts' own set", () => {
  it("mail to the person's other mailbox, copying this one, reads as addressed to them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "terno-identity-"));
    const requests: CompletionRequest[] = [];
    const factory = (config: ProviderConfig, options: AiOptions) =>
      createAi(config, { ...options, transport: { complete: async (req): Promise<Completion> => (requests.push(req), { text: JSON.stringify({ items: [], settled: [], moved: [], replaced: [] }), stop: "end" }) } });
    const backend = new Backend({ dbPath: join(dir, "d.db"), version: "t", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, demoAi: true, aiFactory: factory });
    await backend.store.ready;
    cleanups.push(async () => {
      await backend.stop();
      rmSync(dir, { recursive: true, force: true });
    });
    const [c, s] = createMemoryTransportPair();
    backend.connect(s, { clientId: "r", origin: "renderer" });
    const client = new RpcClient(c);
    const { account } = await backend.store.accounts.create({ kind: "gmail", email: me.email, displayName: "Me", color: "brown", now: 0 });
    await client.call("settings.update", { ai: { provider: "fake", model: "demo" } });
    await client.call("settings.update", { dated: { enabled: true } });
    const members = vi.spyOn(backend.devices, "memberAddresses").mockResolvedValue([work.email]);
    const lucia = { name: "Lucía Romero", email: "lucia@studio.test" };
    const read = async (providerMsgId: string) => {
      const m = msg({ accountId: account.id, from: lucia, to: [work], cc: [me], isSent: false, inInbox: true, isRead: false, date: Date.now() - 1000, subject: "Contract", bodyText: "Could you send me the signed contract by Friday? Thanks!", providerMsgId });
      await backend.ingestSliced([m], true, undefined, undefined, undefined, undefined, undefined, true);
      backend.dated.wake();
      await expect.poll(() => backend.store.dated.marks.count()).toBe(0);
      return JSON.stringify(requests.at(-1)!.messages);
    };
    expect(await read("a")).toContain("The reader is one of the people it's addressed to.");
    expect(members).toHaveBeenCalled();
    // this Mac's own view alone: only copied
    members.mockResolvedValue([]);
    expect(await read("b")).toContain("The reader is only copied on it (Cc), not addressed.");
  });
});
