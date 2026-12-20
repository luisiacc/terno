import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bytesBase64, signatureImageCid, type Signature } from "@terno/core";
import { createMemoryTransportPair, RpcClient, type RpcError } from "@terno/core/rpc";
import type { MailProvider, ProviderContext, ProviderRegistry, ProviderSignature } from "@terno/mail";
import { afterEach, describe, expect, it } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import type { IconRequest, IconResponse, IconTransport } from "./icons/transport";
import { fetchSignature, imageUrls, pickSignature } from "./signature-import";
import { restorePending } from "./import";
import { legacyId, sniffImage } from "./signatures";

const NOW = Date.UTC(2026, 11, 7, 12);
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6]);
const errorOf = (p: Promise<unknown>) => p.then(() => null, (e: RpcError) => e);

function start(dir = mkdtempSync(join(tmpdir(), "terno-signatures-")), o: { sendAs?: ProviderSignature[]; identities?: MailProvider["sendAs"] } = {}) {
  const executed: string[] = [];
  let context: ProviderContext;
  const registry: ProviderRegistry = {
    create: (ctx): MailProvider => {
      context = ctx;
      return {
        async verify() {},
        async sync() {},
        async execute(op) { executed.push(op.kind); },
        async close() {},
        ...(o.identities && { sendAs: o.identities }),
        ...(o.sendAs ? { signatures: async () => o.sendAs! } : {}),
      };
    },
    async verifyImap() {},
    connectGmail: () => Promise.reject(new Error("no gmail here")),
  };
  const backend = new Backend({ dbPath: join(dir, "u.db"), version: "t", cipher: plaintextCipher, providers: registry, now: () => NOW, autoSync: false, openExternal: async () => {}, googleClients: { preferred: "id.apps.googleusercontent.com", clients: [{ clientId: "id.apps.googleusercontent.com", clientSecret: "" }] } });
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "r", origin: "renderer" });
  const client = new RpcClient(c);
  const [mc, ms] = createMemoryTransportPair();
  backend.connect(ms, { clientId: "m", origin: "mcp" });
  const mcp = new RpcClient(mc);
  const stop = async () => backend.stop();
  cleanups.push(async () => {
    await stop();
    rmSync(dir, { recursive: true, force: true });
  });
  return { backend, client, mcp, dir, stop, executed, providerContext: () => context };
}

const imap = (email: string) => ({
  email,
  displayName: "Luis Cordero",
  imap: { host: "imap.fastmail.com", port: 993, secure: true, user: email },
  smtp: { host: "smtp.fastmail.com", port: 465, secure: true, user: email },
  password: `pw-${email}`,
});
const sig = (id: string, name: string, text: string, html = `<div>${text}</div>`) => ({ id, base: null, name, html, text });

describe("plan 351: signatures", () => {
  it("plan 487: a pending identity lookup leaves primary mail delivery available", async () => {
    let release!: () => void;
    let started!: () => void;
    const reading = new Promise<void>((resolve) => { started = resolve; });
    const held = new Promise<void>((resolve) => { release = resolve; });
    const { backend, client, executed } = start(undefined, { identities: async () => { started(); await held; return []; } });
    await backend.ready;
    const { account } = await backend.store.accounts.create({ email: "work@example.test", kind: "gmail", displayName: "Work", color: "brown", now: NOW });
    const refresh = client.call("accounts.refreshSendAs", { id: account.id });
    await reading;
    try {
      await client.call("compose.send", { accountId: account.id, to: [{ name: "", email: "reader@example.test" }], subject: "Test", bodyText: "Hi" });
      await backend.runWorker();
      expect(executed).toContain("send");
    } finally {
      release();
      await refresh;
    }
  });

  it("a confirmed revocation supersedes a slow address refresh", async () => {
    const alias = { email: "help@example.test", isDefault: true, name: "Desk" };
    let started!: () => void;
    let release!: () => void;
    const reading = new Promise<void>((resolve) => { started = resolve; });
    const held = new Promise<void>((resolve) => { release = resolve; });
    const { backend, providerContext } = start(undefined, { identities: async () => { started(); await held; return [alias]; } });
    await backend.ready;
    const { account: { id } } = await backend.store.accounts.create({ email: "work@example.test", kind: "gmail", displayName: "Work", color: "brown", now: NOW });
    await backend.store.accounts.update(id, { sendAs: [alias] });
    const read = backend.refreshSendAs(id);
    await reading;
    try {
      await providerContext().sendAsChanged!([]);
    } finally {
      release();
      await read;
    }
    expect((await backend.store.accounts.get(id))?.sendAs).toEqual([]);
  });

  it("plan 487: refresh owns the verified list, preserves choices and blocks a revoked alias without deleting its draft", async () => {
    const alias = { email: "support@example.test", isDefault: false, name: "Support" };
    let list = [alias];
    const { backend, client } = start(undefined, { identities: async () => list });
    await backend.ready;
    const { account: { id } } = await backend.store.accounts.create({ email: "work@example.test", kind: "gmail", displayName: "Work", color: "brown", now: NOW });
    await client.call("accounts.refreshSendAs", { id });
    const s = sig("g_work0001", "Work", "Regards");
    await client.call("signatures.save", s);
    const choice = { email: alias.email, mode: "new" as const, id: s.id };
    expect((await client.call("accounts.update", { id, aliasSignature: choice })).aliasSignatures).toEqual([choice]);
    const body = { accountId: id, sendAs: alias.email, to: [{ name: "Reader", email: "reader@example.test" }], subject: "Example", bodyText: "Hi" };
    const d = (await client.call("drafts.save", body))!;
    list = [];
    await client.call("accounts.refreshSendAs", { id });
    await expect(client.call("compose.send", { ...body, draftId: d.id, draftRevision: d.revision, draftGeneration: d.generation })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect((await backend.store.drafts.list())[0]?.send_as).toBe(alias.email);
    list = [{ ...alias, email: alias.email.toUpperCase() }];
    await client.call("accounts.refreshSendAs", { id });
    await client.call("accounts.update", { id, aliasSignature: choice });
    await backend.assertGmailSendable(id, [], alias.email);
    expect((await backend.store.accounts.get(id))?.aliasSignatures).toEqual([choice]);
    expect((await client.call("drafts.save", { ...body, id: d.id, generation: d.generation, sendAs: null }))?.sendAs).toBeNull();
  });

  it("plan 487: an alias import never fills the primary signature or falls back to it, and default choices require a verified address", async () => {
    const alias = { name: "Studio", email: "studio@example.test", isDefault: false };
    const primary = { email: "me@example.test", primary: true, html: "Personal" };
    const sendAs = [primary, { email: alias.email, primary: false, html: "Studio" }];
    const { backend, client } = start(undefined, { sendAs });
    await backend.ready;
    const { account: { id } } = await backend.store.accounts.create({ email: primary.email, kind: "gmail", displayName: "Me", color: "brown", now: NOW });
    await backend.store.accounts.update(id, { sendAs: [alias] });
    await expect(client.call("accounts.update", { id, defaultSender: "missing@example.test" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect((await client.call("accounts.update", { id, defaultSender: alias.email })).defaultSender).toBe(alias.email);
    expect((await client.call("accounts.update", { id, defaultSender: null })).defaultSender).toBeUndefined();
    const fetch = () => client.call("signatures.fetchFrom", { accountId: id, sendAs: alias.email });
    expect((await fetch())?.html).toBe("Studio");
    const saved = await client.call("signatures.save", { ...sig("g_studio01", "Studio", "Studio"), forAccount: id, forAlias: alias.email });
    const account = await backend.store.accounts.get(id);
    expect(account).toMatchObject({ signatureNew: null, signatureReply: null });
    expect(account?.aliasSignatures).toEqual(["new", "reply"].map((mode) => ({ email: alias.email, mode, id: saved.id })));
    sendAs.pop();
    expect(await fetch()).toBeNull();
  });

  it("the first one made is the only account's (new and replies); an account added later starts blank; defaults name only signatures there are", async () => {
    const { client } = start();
    const a = await client.call("accounts.addImap", imap("luis@work.test"));
    const events: Signature[][] = [];
    client.on("signatures", (list) => events.push(list));
    const work = await client.call("signatures.save", sig("g_work0001", "Work", "Luis · Acme"));
    expect(work).toMatchObject({ id: "g_work0001", name: "Work", text: "Luis · Acme", createdAt: NOW, updatedAt: NOW });
    const b = await client.call("accounts.addImap", imap("luis@home.test"));
    await client.call("signatures.save", sig("g_home0001", "Home", "Luis"));
    const accounts = (await client.call("app.bootstrap", {})).accounts;
    expect(accounts.find((x) => x.id === a.id)).toMatchObject({ signatureNew: "g_work0001", signatureReply: "g_work0001" });
    expect(accounts.find((x) => x.id === b.id)).toMatchObject({ signatureNew: null, signatureReply: null });
    expect((await client.call("signatures.list", {})).map((s) => s.name)).toEqual(["Home", "Work"]);
    expect(events.at(-1)!.map((s) => s.id)).toEqual(["g_home0001", "g_work0001"]);
    await client.call("accounts.update", { id: b.id, signatureNew: "g_home0001", signatureReply: null });
    expect(((await client.call("app.bootstrap", {})).accounts).find((x) => x.id === b.id)).toMatchObject({ signatureNew: "g_home0001", signatureReply: null });
    expect(await errorOf(client.call("accounts.update", { id: b.id, signatureNew: "g_nothere01" }))).toMatchObject({ code: "BAD_REQUEST" });
  });

  it("plan 504: with several accounts the first one is nobody's until used: made from a draft, or picked in one by an address with none of its own", async () => {
    const { backend, client } = start();
    const a = await client.call("accounts.addImap", imap("luis@work.test"));
    const b = await client.call("accounts.addImap", imap("luis@home.test"));
    const defaults = async (id: number) => {
      const x = (await client.call("app.bootstrap", {})).accounts.find((x) => x.id === id)!;
      return [x.signatureNew, x.signatureReply];
    };
    await client.call("signatures.save", sig("g_work0001", "Work", "Luis · Acme"));
    expect([await defaults(a.id), await defaults(b.id)]).toEqual([[null, null], [null, null]]);
    // picked in a draft of one account: that one keeps it, the other stays blank
    await client.call("signatures.use", { id: "g_work0001", accountId: a.id });
    expect([await defaults(a.id), await defaults(b.id)]).toEqual([["g_work0001", "g_work0001"], [null, null]]);
    // made from the other's draft
    await client.call("signatures.save", { ...sig("g_home0001", "Home", "Luis"), forAccount: b.id });
    expect([await defaults(a.id), await defaults(b.id)]).toEqual([["g_work0001", "g_work0001"], ["g_home0001", "g_home0001"]]);
    // an address that chose (one default, the other None on purpose) keeps its choice: the pick is that message's
    await client.call("accounts.update", { id: a.id, signatureReply: null });
    await client.call("signatures.use", { id: "g_home0001", accountId: a.id });
    expect(await defaults(a.id)).toEqual(["g_work0001", null]);
    // one there isn't changes nothing
    await client.call("accounts.update", { id: b.id, signatureNew: null, signatureReply: null });
    await client.call("signatures.use", { id: "g_nothere01", accountId: b.id });
    expect(await defaults(b.id)).toEqual([null, null]);
    // Codex code review 6: defaults another device set, their signature still on its way, aren't taken for none
    await backend.store.accounts.update(b.id, { signatureNew: "g_coming001", signatureReply: "g_coming001" });
    await client.call("signatures.use", { id: "g_home0001", accountId: b.id });
    expect(await defaults(b.id)).toEqual(["g_coming001", "g_coming001"]);
  });

  it("plan 504, Codex code review 4: a signature saved while a new one gets its account isn't lost from the list told last", async () => {
    const { backend, client } = start();
    const a = await client.call("accounts.addImap", imap("luis@work.test"));
    const events: Signature[][] = [];
    client.on("signatures", (list) => events.push(list));
    const update = backend.store.accounts.update;
    let release!: () => void;
    let reached!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const waiting = new Promise<void>((r) => { reached = r; });
    backend.store.accounts.update = async (...args) => {
      reached();
      await gate;
      return update.apply(backend.store.accounts, args);
    };
    const first = client.call("signatures.save", { ...sig("g_work0001", "Work", "Luis"), forAccount: a.id });
    await waiting;
    await client.call("signatures.save", { ...sig("g_home0001", "Home", "Luis"), restore: true });
    release();
    await first;
    backend.store.accounts.update = update;
    expect(events.at(-1)!.map((s) => s.id)).toEqual(["g_home0001", "g_work0001"]);
    expect((await client.call("signatures.list", {})).map((s) => s.id)).toEqual(["g_home0001", "g_work0001"]);
  });

  it("plan 504: an alias remembers apart from its account, and only one the account has", async () => {
    const { backend, client } = start();
    await backend.ready;
    const alias = { name: "Studio", email: "studio@example.test", isDefault: false };
    const { account: { id } } = await backend.store.accounts.create({ email: "me@example.test", kind: "gmail", displayName: "Me", color: "brown", now: NOW });
    await backend.store.accounts.update(id, { sendAs: [alias] });
    // Codex code review 3: one account with an alias is two addresses, so one made in Settings is nobody's yet
    await client.call("signatures.save", sig("g_studio01", "Studio", "Studio"));
    expect(await backend.store.accounts.get(id)).toMatchObject({ signatureNew: null, signatureReply: null });
    await client.call("signatures.use", { id: "g_studio01", accountId: id, sendAs: "other@example.test" });
    expect((await backend.store.accounts.get(id))?.aliasSignatures ?? []).toEqual([]);
    await client.call("signatures.use", { id: "g_studio01", accountId: id, sendAs: alias.email });
    const account = await backend.store.accounts.get(id);
    expect(account).toMatchObject({ signatureNew: null, signatureReply: null });
    expect(account?.aliasSignatures).toEqual(["new", "reply"].map((mode) => ({ email: alias.email, mode, id: "g_studio01" })));
  });

  it("Codex code review 1, 11: an Undo's save makes no defaults; an import's makes its account's empty slots only", async () => {
    const { client } = start();
    const a = await client.call("accounts.addImap", imap("luis@work.test"));
    const b = await client.call("accounts.addImap", imap("luis@home.test"));
    await client.call("signatures.save", { ...sig("g_work0001", "Work", "Luis"), restore: true });
    for (const x of (await client.call("app.bootstrap", {})).accounts) expect(x).toMatchObject({ signatureNew: null, signatureReply: null });
    await client.call("accounts.update", { id: b.id, signatureNew: "g_work0001" });
    await client.call("signatures.save", { ...sig("g_gmail0001", "Gmail", "L"), forAccount: b.id });
    const after = (await client.call("app.bootstrap", {})).accounts;
    expect(after.find((x) => x.id === a.id)).toMatchObject({ signatureNew: null, signatureReply: null });
    expect(after.find((x) => x.id === b.id)).toMatchObject({ signatureNew: "g_work0001", signatureReply: "g_gmail0001" });
  });

  it("saves are optimistic as snippets' are, and a delete clears the defaults that named it (what Undo puts back)", async () => {
    const { client } = start();
    const a = await client.call("accounts.addImap", imap("luis@work.test"));
    const saved = await client.call("signatures.save", sig("g_work0001", "Work", "Luis"));
    expect(await errorOf(client.call("signatures.save", { ...sig("g_work0001", "Work", "Luis C."), base: saved.updatedAt - 1 }))).toMatchObject({ code: "STALE" });
    const next = await client.call("signatures.save", { ...sig("g_work0001", "Work", "Luis C."), base: saved.updatedAt });
    expect(next.updatedAt).toBeGreaterThan(saved.updatedAt);
    expect(await client.call("signatures.delete", { id: "g_work0001" })).toEqual({ cleared: [{ accountId: a.id, kind: "new" }, { accountId: a.id, kind: "reply" }] });
    expect(((await client.call("app.bootstrap", {})).accounts)[0]).toMatchObject({ signatureNew: null, signatureReply: null });
    expect(await client.call("signatures.list", {})).toEqual([]);
  });

  it("keeps pictures by their bytes (one for the same bytes), refuses what isn't an image, and refuses a signature naming one it hasn't", async () => {
    const { client } = start();
    const a = await client.call("accounts.addImap", imap("luis@work.test"));
    const { hash, mime } = await client.call("signatures.putImage", { dataBase64: bytesBase64(PNG) });
    expect(mime).toBe("image/png");
    expect((await client.call("signatures.putImage", { dataBase64: bytesBase64(PNG) })).hash).toBe(hash);
    expect(await client.call("signatures.image", { hash })).toEqual({ mime: "image/png", dataBase64: bytesBase64(PNG) });
    expect(await errorOf(client.call("signatures.putImage", { dataBase64: bytesBase64(new TextEncoder().encode("<svg/>")) }))).toMatchObject({ code: "BAD_REQUEST" });
    const img = (h: string) => `<div>Luis</div><div><img src="cid:${signatureImageCid(h)}" alt="" width="120"></div>`;
    expect(await errorOf(client.call("signatures.save", sig("g_logo0001", "Logo", "Luis", img("0".repeat(32)))))).toMatchObject({ code: "BAD_REQUEST" });
    await client.call("signatures.save", sig("g_logo0001", "Logo", "Luis", img(hash)));
    // §2.6: an attachment of the account's own, sealed, with the picture's content id
    const ref = await client.call("signatures.attach", { accountId: a.id, hash });
    expect(ref).toMatchObject({ mime: "image/png", size: PNG.length, contentId: signatureImageCid(hash), filename: "signature.png" });
    expect(await client.call("attachments.read", { accountId: a.id, assetId: ref.assetId, index: 0 })).toEqual({ dataBase64: bytesBase64(PNG) });
  });

  it("a draft keeps its own signature choice; an agent's save never sets one", async () => {
    const { client, mcp } = start();
    await client.call("settings.update", { agents: { enabled: true, access: "organize" } });
    const a = await client.call("accounts.addImap", imap("luis@work.test"));
    const d = (await client.call("drafts.save", { accountId: a.id, to: [], subject: "Hi", bodyText: "x", signature: { id: null } }))!;
    expect(d.signature).toEqual({ id: null });
    const edited = (await client.call("drafts.save", { id: d.id, generation: d.generation, accountId: a.id, to: [], subject: "Hi", bodyText: "x", signature: { id: "g_work0001", html: "<div>Luis, today</div>", text: "Luis, today" } }))!;
    expect(edited.signature).toEqual({ id: "g_work0001", html: "<div>Luis, today</div>", text: "Luis, today" });
    // absent keeps it
    expect((await client.call("drafts.save", { id: d.id, generation: d.generation, accountId: a.id, to: [], subject: "Hi", bodyText: "y" }))!.signature).toEqual(edited.signature);
    const agents = (await mcp.call("drafts.save", { id: d.id, generation: d.generation, accountId: a.id, to: [], subject: "Hi", bodyText: "z", signature: { id: null } }))!;
    expect(agents.signature).toEqual(edited.signature);
    // null: the account's default again
    expect((await client.call("drafts.save", { id: d.id, generation: d.generation, accountId: a.id, to: [], subject: "Hi", bodyText: "y", signature: null }))!.signature).toBeNull();
  });

  it("an agent's send gets the signature for its kind, from the backend", async () => {
    const { client, mcp, backend } = start();
    await client.call("settings.update", { agents: { enabled: true, access: "send" } });
    const a = await client.call("accounts.addImap", imap("luis@work.test"));
    await client.call("signatures.save", sig("g_work0001", "Work", "Luis\nAcme"));
    await client.call("accounts.update", { id: a.id, signatureReply: null });
    const r = await mcp.call("compose.send", { accountId: a.id, to: [{ name: "", email: "ana@x.test" }], cc: [], bcc: [], subject: "Hi", bodyText: "Hello.\n" });
    expect((await backend.store.threads.get(r.threadId))!.messages.at(-1)!.bodyText).toBe("Hello.\n\n-- \nLuis\nAcme");
  });

  it("an old plain-text signature joins the list once at start, as both defaults, and leaves the account's preferences", async () => {
    const first = start();
    const a = await first.client.call("accounts.addImap", imap("luis@work.test"));
    const config = (await first.backend.store.accounts.config<Record<string, unknown>>(a.id))!.config;
    await first.backend.store.accounts.setProviderConfig(a.id, { ...config, signature: "Luis <ceo>\n\nAcme & Co" });
    await first.stop();
    const again = start(first.dir);
    await again.client.call("app.bootstrap", {});
    const list = await again.client.call("signatures.list", {});
    expect(list).toEqual([expect.objectContaining({ id: legacyId("luis@work.test"), name: "luis@work.test", text: "Luis <ceo>\n\nAcme & Co", html: "<div>Luis &lt;ceo&gt;</div><div><br></div><div>Acme &amp; Co</div>" })]);
    expect(((await again.client.call("app.bootstrap", {})).accounts)[0]).toMatchObject({ signatureNew: legacyId("luis@work.test"), signatureReply: legacyId("luis@work.test") });
    expect((await again.backend.store.accounts.config<Record<string, unknown>>(a.id))!.config).not.toHaveProperty("signature");
  });

  it("plan 487: import distinguishes drafts by alias and restores signature choices without granting permission to send", async () => {
    const one = start();
    const two = start();
    await Promise.all([one.backend.ready, two.backend.ready]);
    const gmail = { email: "owner@example.test", kind: "gmail" as const, displayName: "Work", color: "brown" as const, now: NOW };
    const { account } = await one.backend.store.accounts.create(gmail);
    const dest = (await two.backend.store.accounts.create(gmail)).account;
    const alias = { email: "help@brand.test", name: "Team", isDefault: false };
    await one.backend.store.accounts.update(account.id, { sendAs: [alias] });
    await one.client.call("signatures.save", { ...sig("g_teamsig1", "Team", "Team"), forAccount: account.id, forAlias: alias.email });
    const draft = { accountId: account.id, to: [{ name: "", email: "guest@example.test" }], subject: "Letter", bodyText: "Hi" };
    await one.client.call("drafts.save", draft);
    await one.client.call("drafts.save", { ...draft, sendAs: alias.email });
    const data = await one.client.call("app.export", {});
    expect((await two.client.call("app.import", { data })).drafts).toBe(2);
    const recased = { ...data, drafts: data.drafts.map((d) => ({ ...d, sendAs: d.sendAs?.toUpperCase() })) };
    expect((await two.client.call("app.import", { data: recased })).drafts).toBe(0);
    expect((await two.backend.store.drafts.list()).map((d) => d.send_as)).toEqual(expect.arrayContaining([null, alias.email]));
    const restored = await two.backend.store.accounts.get(dest.id);
    expect(restored?.aliasSignatures).toContainEqual({ email: alias.email, mode: "new", id: "g_teamsig1" });
    expect(restored?.sendAs ?? []).toEqual([]);
    await expect(two.client.call("compose.send", { ...draft, accountId: dest.id, sendAs: alias.email })).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const later = start();
    const waiting = await later.client.call("app.import", { data });
    expect(waiting.pending.drafts).toBe(2);
    const backup = await later.client.call("app.export", {});
    expect(backup.drafts).toHaveLength(2);
    expect(backup.drafts.find((d) => d.sendAs)?.sendAs).toBe(alias.email);
    expect(backup.signatureDefaults).toEqual(data.signatureDefaults);
    const sales = { email: "sales@brand.test", mode: "new" as const, id: "g_teamsig1" };
    const additional = { ...data, signatureDefaults: [{ email: gmail.email, new: null, reply: null, aliases: [sales] }] };
    await later.client.call("app.import", { data: additional });
    const combined = [...restored!.aliasSignatures!, sales];
    expect((await later.client.call("app.export", {})).signatureDefaults[0]?.aliases).toEqual(combined);
    const { account: linked } = await later.backend.store.accounts.create(gmail);
    await restorePending(later.backend);
    expect((await later.backend.store.drafts.list()).map((d) => d.send_as)).toEqual(expect.arrayContaining([null, alias.email]));
    const after = await later.backend.store.accounts.get(linked.id);
    expect(after?.aliasSignatures).toEqual(combined);
    expect(after?.sendAs ?? []).toEqual([]);
  });

  it("export carries the signatures, their pictures and the defaults; an import adds them where they aren't", async () => {
    const one = start();
    const a = await one.client.call("accounts.addImap", imap("luis@work.test"));
    const { hash } = await one.client.call("signatures.putImage", { dataBase64: bytesBase64(PNG) });
    await one.client.call("signatures.save", sig("g_logo0001", "Logo", "Luis", `<div><img src="cid:${signatureImageCid(hash)}"></div>`));
    const file = await one.client.call("app.export", {});
    expect(file.signatures).toHaveLength(1);
    expect(Object.keys(file.signatureImages)).toEqual([hash]);
    expect(file.signatureDefaults).toEqual([{ email: a.email, new: "g_logo0001", reply: "g_logo0001" }]);
    const two = start();
    const b = await two.client.call("accounts.addImap", imap("luis@work.test"));
    const result = await two.client.call("app.import", { data: file });
    expect(result.signatures).toBe(1);
    expect(await two.client.call("signatures.image", { hash })).toEqual({ mime: "image/png", dataBase64: bytesBase64(PNG) });
    expect(((await two.client.call("app.bootstrap", {})).accounts).find((x) => x.id === b.id)).toMatchObject({ signatureNew: "g_logo0001", signatureReply: "g_logo0001" });
  });

  it("signatures are the app's: an agent can't list or change them, and its bootstrap has none", async () => {
    const { client, mcp } = start();
    await client.call("signatures.save", sig("g_work0001", "Work", "Luis"));
    expect(await errorOf(mcp.call("signatures.list", {}))).toMatchObject({ code: "FORBIDDEN" });
    expect(await errorOf(mcp.call("signatures.save", sig("g_x0000001", "X", "x")))).toMatchObject({ code: "FORBIDDEN" });
    expect((await mcp.call("app.bootstrap", {})).signatures).toBeUndefined();
    expect((await client.call("app.bootstrap", {})).signatures).toHaveLength(1);
  });
});

describe("plan 351: importing from Gmail", () => {
  const transport = (pages: Record<string, IconResponse>): IconTransport & { asked: string[] } => {
    const asked: string[] = [];
    return {
      asked,
      async get(r: IconRequest) {
        asked.push(r.url.href);
        return pages[r.url.href] ?? { status: 404, location: null, bytes: null, tooLarge: false };
      },
    };
  };
  const provider = (list: ProviderSignature[]): MailProvider => ({ async verify() {}, async sync() {}, async execute() {}, async close() {}, signatures: async () => list });

  it("picks the account's own address (none when it has none: never an alias's), else the primary one", () => {
    const list = [
      { email: "alias@x.test", html: "<b>Alias</b>", primary: false },
      { email: "me@x.test", html: "", primary: true },
      { email: "Luis@X.test", html: "<b>Mine</b>", primary: false },
    ];
    expect(pickSignature(list, "luis@x.test")?.html).toBe("<b>Mine</b>");
    // Astra review: the primary address has none; the alias's work signature isn't taken for it
    expect(pickSignature(list, "me@x.test")).toBeNull();
    expect(pickSignature([{ email: "p@x.test", html: "<b>P</b>", primary: true }], "unlisted@x.test")?.html).toBe("<b>P</b>");
    expect(pickSignature([{ email: "a@x.test", html: " ", primary: true }], "a@x.test")).toBeNull();
  });

  it("never asks a private address written as the host, at the start or after a redirect (Astra review)", async () => {
    const t = transport({
      "https://a.test/logo.png": { status: 302, location: "https://10.0.0.7/logo.png", bytes: null, tooLarge: false },
      "https://10.0.0.7/logo.png": { status: 200, location: null, bytes: PNG, tooLarge: false },
    });
    const html = `<img src="https://a.test/logo.png"><img src="https://[::1]/x.png"><img src="https://127.0.0.1/y.png">`;
    const r = await fetchSignature({ provider: provider([{ email: "l@x.test", html, primary: true }]), email: "l@x.test", transport: t, signal: new AbortController().signal });
    expect(r).toMatchObject({ images: [], skipped: 3 });
    expect(t.asked).toEqual(["https://a.test/logo.png"]);
  });

  it("names each picture's URL once, entities read", () => {
    expect(imageUrls(`<img src="https://a.test/1.png?x=1&amp;y=2"><img alt='' src='https://a.test/1.png?x=1&y=2'><img src=https://b.test/2.gif>`)).toEqual(["https://a.test/1.png?x=1&y=2", "https://b.test/2.gif"]);
  });

  it("reads an <img>'s own src as a browser does (Gemini review): never data-src, a > in a quoted alt, numeric references, spaces trimmed", () => {
    expect(imageUrls(`<img data-src="https://lazy.test/x.png" alt="A > B" src=" https://a.test/logo.png?a=1&#38;b=2&#x26;c=3 ">`)).toEqual(["https://a.test/logo.png?a=1&b=2&c=3"]);
  });

  it("fetches https pictures through the transport (redirects each through it), and counts the ones it couldn't bring", async () => {
    const t = transport({
      "https://a.test/logo.png": { status: 301, location: "/real.png", bytes: null, tooLarge: false },
      "https://a.test/real.png": { status: 200, location: null, bytes: PNG, tooLarge: false },
      "https://a.test/page.html": { status: 200, location: null, bytes: new TextEncoder().encode("<html>"), tooLarge: false },
      "https://a.test/huge.png": { status: 200, location: null, bytes: null, tooLarge: true },
    });
    const html = `<div>Luis</div><img src="https://a.test/logo.png"><img src="http://a.test/plain.png"><img src="https://a.test/page.html"><img src="https://a.test/huge.png">`;
    const r = await fetchSignature({ provider: provider([{ email: "luis@x.test", html, primary: true }]), email: "luis@x.test", transport: t, signal: new AbortController().signal });
    expect(r).toEqual({ html, images: [{ url: "https://a.test/logo.png", mime: "image/png", dataBase64: bytesBase64(PNG) }], skipped: 3 });
    expect(t.asked).not.toContain("http://a.test/plain.png");
  });

  it("with no transport (the web) the pictures are left out and counted; with no signature, null; a provider without any refuses", async () => {
    const html = `<div>Luis</div><img src="https://a.test/logo.png">`;
    expect(await fetchSignature({ provider: provider([{ email: "l@x.test", html, primary: true }]), email: "l@x.test", transport: null, signal: new AbortController().signal })).toEqual({ html, images: [], skipped: 1 });
    expect(await fetchSignature({ provider: provider([]), email: "l@x.test", transport: null, signal: new AbortController().signal })).toBeNull();
    await expect(fetchSignature({ provider: { async verify() {}, async sync() {}, async execute() {}, async close() {} }, email: "l@x.test", transport: null, signal: new AbortController().signal })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("knows the four picture types by their bytes", () => {
    expect(sniffImage(PNG)).toBe("image/png");
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffImage(new TextEncoder().encode("GIF89a"))).toBe("image/gif");
    expect(sniffImage(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]))).toBe("image/webp");
    expect(sniffImage(new TextEncoder().encode("<svg"))).toBeNull();
  });
});
