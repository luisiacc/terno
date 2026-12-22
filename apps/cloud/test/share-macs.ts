/**
 * Plan 320: Macs of one Terno account against the real Worker. Each has its own store (SQLite or IndexedDB), secrets,
 * install and session, and the app's own Devices, records engine, transport and CloudClient; only Pro is played by the
 * test (its session, its Pro, its code sends), as `ProService` would.
 */
import { actsOn, categoriesOn, choicesOn, CloudClient, createMemoryJoinMailbox, memoryKind, openIdbStore, openStore, settingsOn, testMac, threadsOn, type KindAdapter, type MemoryJoinBoxes, type ShareAccess, type TestMacHost } from "@terno/backend/sync-testing";
import { install, lastCode, proAccount, signIn, type Harness, type Install } from "./harness";

/** the Worker's address as the harness dispatches to it */
const ORIGIN = "http://127.0.0.1:8789";
let networks = 0;

export type Mac = Awaited<ReturnType<typeof cloudMac>>;

/**
 * A Mac signed in to `email`'s Terno account (`first`: the account is bought here, so it has Pro), with a test record
 * kind ("note", family "notes", whose default `density` is never pushed) and the values given, and plan 348's per-sender
 * kinds on the app's own commands when asked (`choices`), and its settings kinds (`settings`), and its pins and reminders
 * on a Gmail account of `email`'s (`threads`), and plan 321's categories, filters and filings on it (`categories`), and plan 320 §6's acts on AI rows on it (`acts`).
 */
/** plan 320 §4.7: each test file's mailboxes, by address (a join's hidden messages), shared by its Macs */
export const joinBoxes: MemoryJoinBoxes = new Map();

export async function cloudMac(h: Harness, o: { email: string; name: string; store: "sqlite" | "idb"; first?: boolean; live?: boolean; notes?: Record<string, unknown>; choices?: boolean; settings?: boolean; threads?: boolean; categories?: boolean; acts?: boolean; kinds?: KindAdapter[]; mailbox?: "gmail" | "imap" | "graph" | null; faults?: { quitAfterKept?: boolean }; beforeStart?: (installId: string, accountId: string) => Promise<unknown>; inFront?: () => boolean; signedOut?: true; phone?: Pick<TestMacHost, "watchPhone" | "mailPush">; deviceFaults?: { loseSession?: number } }) {
  let ins: Install;
  let session: string | null;
  let accountId: string;
  if (o.signedOut) {
    // plan 320, the one-code design (A): a new install, signed in to nothing yet
    ins = await install(h);
    session = null;
    accountId = "";
  } else if (o.first) {
    const pro = await proAccount(h, o.email);
    ({ ins, session, accountId } = pro);
  } else {
    ins = await install(h);
    ({ session, accountId } = await signIn(h, ins, o.email));
  }
  // its own network, so the Worker's per-network limits never add up across a file's Macs
  const ip = `198.19.${Math.floor(++networks / 250)}.${networks % 250}`;
  // this Mac's network, for tests: the share routes it sent, and a request or a response lost (as the network fails)
  const net: { sent: string[]; heard: { route: string; status: number }[]; lose: ((route: string, at: "request" | "response") => boolean) | null } = { sent: [], heard: [], lose: null };
  const client = new CloudClient(o.live ? h.origin : ORIGIN, async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const route = url.pathname.replace(/^\/v1\/share\//, "");
    if (url.pathname.startsWith("/v1/share/")) net.sent.push(route);
    if (net.lose?.(route, "request")) throw new TypeError("fetch failed");
    const res = await h.fetch(`${url.pathname}${url.search}`, { ...init, headers: { ...(init?.headers as Record<string, string>), "cf-connecting-ip": ip } });
    // the Worker did its work; the answer never arrives
    if (net.lose?.(route, "response")) throw new TypeError("fetch failed");
    if (url.pathname.startsWith("/v1/share/")) net.heard.push({ route, status: res.status });
    return res;
  });
  /** plan 320 (A): the code join this Mac asked with its sign-in code, and its session token */
  let deviceJoin: { email: string; joinId: string; nN: string; token: string; accountId: string | null } | null = null;
  const deviceFaults = { loseSession: o.deviceFaults?.loseSession ?? 0 };
  const notes = memoryKind("note", "notes", { defaults: { density: "airy" } });
  for (const [k, v] of Object.entries(o.notes ?? {})) notes.table.set(k, v);
  const clock = { skew: 0 };
  /** tests: a quit after a hidden message's pointer is kept, before it's hidden */
  const faults = { quitAfterKept: o.faults?.quitAfterKept ?? false };
  const state = { pro: true };
  const access = async (): Promise<ShareAccess | null> => (session ? { client, accountId, email: o.email, installId: ins.id, session, pro: state.pro } : null);
  const store = o.store === "idb" ? await openIdbStore() : openStore();
  let records: () => ReturnType<typeof mac.devices.records> = () => null;
  const choices = choicesOn(store, () => records(), () => Date.now() + clock.skew);
  const settings = settingsOn(store, () => records());
  const threads = threadsOn(store, () => records(), () => Date.now() + clock.skew);
  const categories = categoriesOn(store, () => records(), () => Date.now() + clock.skew);
  const acts = actsOn(store, () => records(), () => Date.now() + clock.skew);
  const gmail = o.threads || o.categories || o.acts ? (await store.accounts.create({ kind: "gmail", email: o.email, displayName: o.name, color: "brown", now: 0 })).account : null;
  // plan 320, the one-code design (A): Pro's half, as `ProService` plays it (its kept join, token and session exchange)
  const devicePro = {
    deviceIntent: async () => (deviceJoin ? { client, install: { id: ins.id, secret: ins.secret }, email: deviceJoin.email, joinId: deviceJoin.joinId, nN: deviceJoin.nN } : null),
    preJoinFor: async (email: string) => (deviceJoin && deviceJoin.email === email ? { joinId: deviceJoin.joinId, nN: deviceJoin.nN } : null),
    deviceCommitted: async (joinId: string, acct: string) => {
      if (deviceJoin?.joinId !== joinId) return false;
      deviceJoin.accountId = acct;
      return true;
    },
    deviceSession: async () => {
      if (!deviceJoin?.accountId) throw new Error("no device join");
      const res = await h.post("/v1/auth/device", { email: deviceJoin.email, joinId: deviceJoin.joinId, token: deviceJoin.token }, ins.auth);
      // the Worker did its work; the answer never arrives (a quit, a lost connection)
      if (deviceFaults.loseSession > 0) {
        deviceFaults.loseSession--;
        throw new Error("lost");
      }
      if (res.status !== 200) throw new Error(`device session: ${res.status}`);
      const signed = (await res.json()) as { session: string; accountId: string };
      if (signed.accountId !== deviceJoin.accountId) throw new Error("another account");
      session = signed.session;
      accountId = signed.accountId;
      deviceJoin = null;
    },
  };
  const host: TestMacHost = {
    store,
    live: o.live,
    name: o.name,
    kinds: [notes.adapter, ...(o.choices ? choices.kinds : []), ...(o.settings ? settings.kinds : []), ...(o.threads ? threads.kinds : []), ...(o.categories ? categories.kinds : []), ...(o.acts ? acts.kinds : []), ...(o.kinds ?? [])],
    held: gmail ? [{ kind: gmail.kind, email: gmail.email }] : undefined,
    // a window in front (a code prompt opens only there, §4.7 item 5); every Mac's by default
    ...(o.inFront ? { inFront: o.inFront } : {}),
    ...o.phone,
    now: () => Date.now() + clock.skew,
    access,
    // §4.7: the Pro mailbox here (none: a code), how many other installs are signed in (as the server counts them)
    joinMailbox: async (email) => {
      if (o.mailbox === null) return null;
      const box = createMemoryJoinMailbox(email, { kind: o.mailbox ?? "gmail", boxes: joinBoxes });
      // a quit between a message's write (its pointer kept) and its hiding, as Gmail's insert then trash can be cut
      const write: typeof box.write = (raw, kept, signal) =>
        box.write(
          raw,
          async (ptr) => {
            await kept(ptr);
            if (!faults.quitAfterKept) return;
            // the app quits here: nothing of this Devices runs on
            running.devices.stop();
            throw new Error("quit");
          },
          signal,
        );
      return { kind: o.mailbox ?? "gmail", ...box, write };
    },
    others: async () =>
      (await h.db.prepare("SELECT COUNT(DISTINCT install_id) AS n FROM sessions WHERE account_id = ? AND install_id != ? AND revoked_at IS NULL AND expires_at > ?").bind(accountId, ins.id, Date.now()).first<{ n: number }>())?.n ?? 0,
    sendCode: async (email) => {
      const res = await h.post("/v1/auth/code", { email: email ?? o.email }, ins.auth);
      if (res.status !== 200) throw new Error(`code: ${res.status}`);
      return { email: email ?? o.email };
    },
    // as Pro does when the server refuses its session: signed out here until a code signs it in again
    sessionRefused: async (refused) => {
      if (session === refused) session = null;
    },
    // plan 320, the one-code design (A): Pro's half, as `ProService` plays it (its kept join, token and session exchange)
    device: devicePro,
  };
  const mac = testMac(host);
  let running = mac;
  records = () => mac.devices.records();
  await o.beforeStart?.(ins.id, accountId);
  await mac.devices.start();
  return {
    ...mac,
    net,
    /** the same Mac after a quit: a new Devices on its store and secrets (not started; the old one stopped first) */
    again() {
      mac.devices.stop();
      const next = testMac(host);
      running = next;
      records = () => next.devices.records();
      return next;
    },
    ins,
    accountId,
    notes,
    choices,
    settings,
    threads,
    categories,
    acts,
    gmail,
    clock,
    state,
    faults,
    get id() {
      return ins.id;
    },
    get session() {
      return session;
    },
    /** plan 320 (A): a start after a quit, as ProService.start does with a device join whose account is known */
    async resumeDevice(): Promise<void> {
      await devicePro.deviceSession();
      await running.devices.signedIn();
    },
    /** plan 320 (A): Restore purchase with `email`, whose mailbox isn't here: its code, asking a code join with it */
    async askCode(email: string): Promise<void> {
      const b64 = (n: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(n))).toString("base64url");
      deviceJoin = { email, joinId: b64(16), nN: b64(16), token: b64(32), accountId: null };
      const res = await h.post("/v1/auth/code", { email, device: { joinId: deviceJoin.joinId, nN: deviceJoin.nN } }, ins.auth);
      if (res.status !== 200) throw new Error(`code: ${res.status}`);
    },
    /** …or the email code instead: signed in by it, as Pro's verify then tells Devices */
    async verifyEmailCode(email: string): Promise<void> {
      const res = await h.post("/v1/auth/code/verify", { email, code: await lastCode(h, email) }, ins.auth);
      if (res.status !== 200) throw new Error(`verify: ${res.status}`);
      ({ session, accountId } = (await res.json()) as { session: string; accountId: string });
      await running.devices.signedIn();
    },
    deviceFaults,
    get accountIdNow() {
      return accountId;
    },
    /** a sign-in code for this session (step-up), sent and typed as the person would */
    async stepUp(): Promise<void> {
      await mac.devices.sendCode();
      await mac.devices.verifyCode(await lastCode(h, o.email));
    },
    /** signed in again with a code (the server ended the session) */
    async signInAgain(): Promise<void> {
      session = (await signIn(h, ins, o.email)).session;
      await mac.devices.signedIn();
    },
    /** the person's Sign out (`ProService.leave`): the server's session ends and unpairs, then Pro tells Devices */
    async signOut(): Promise<void> {
      // ProService's onSigningOut, while the session still holds (a join under way ends, A2)
      await mac.devices.leaving(accountId);
      const res = await h.post("/v1/auth/signout", { unpair: true }, `Session ${session}`);
      if (res.status !== 200) throw new Error(`signout: ${res.status}`);
      session = null;
      await mac.devices.signedOut(accountId);
    },
  };
}

export const settle = async (check: () => boolean, what: () => unknown, ms = 20_000) => {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error(`not yet: ${JSON.stringify(what())}`);
    await new Promise((r) => setTimeout(r, 50));
  }
};

/**
 * §4.7: N, signed in with O signed in, joins by itself: through the Pro mailbox when both hold it (its sign-in mail
 * knocks on O, O answers; the account's first time, it bootstraps and seeds first), else with the code O shows by itself
 * (N types it, as the person would). Resolves once each names the other.
 */
export async function pair(O: Mac, N: Mac, o: { code?: (code: string) => string; members?: Mac[] } = {}): Promise<void> {
  await N.devices.signedIn();
  O.devices.knock();
  const until = Date.now() + 30_000;
  let typed: string | null = null;
  while (N.last().status !== "paired") {
    if (Date.now() > until) throw new Error(`not joined: ${JSON.stringify([N.last().joining, O.last().pairing])}`);
    // the code shows on whichever member opened it first (§4.7 item 5)
    const shown = [O, ...(o.members ?? [])].map((m) => m.last().pairing).find((p) => p?.role === "opener" && p.phase === "showing") ?? O.last().pairing;
    if (N.last().joining?.phase === "code" && shown?.role === "opener" && shown.phase === "showing" && shown.code && shown.code !== typed) {
      typed = shown.code;
      await N.devices.enterCode(o.code ? o.code(shown.code) : shown.code).catch(() => {});
      continue;
    }
    if (N.last().joining?.phase === "code" && !shown?.code) O.devices.knock({ wait: false });
    await new Promise((r) => setTimeout(r, 100));
  }
  // as "Added" was: each names the other (their device records pulled), so what follows sees both
  for (;;) {
    await Promise.all([O.devices.records()?.pull(), N.devices.records()?.pull()]);
    const [a, b] = [await O.devices.state(), await N.devices.state()];
    if (a.devices.some((d) => d.installId === N.id && d.name) && b.devices.some((d) => d.installId === O.id && d.name)) return;
    if (Date.now() > until) throw new Error(`not named: ${JSON.stringify([a.devices, b.devices])}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** the Worker's log lines for a share route, as `{ route, status }`, from `from` on */
export function routesLogged(h: Harness, from = 0): { route: string; status: number }[] {
  return h.logs
    .slice(from)
    .map((l) => JSON.parse(l) as { route: string; status: number })
    .filter((l) => l.route.startsWith("POST /v1/share/"))
    .map((l) => ({ route: l.route.replace("POST /v1/share/", ""), status: l.status }));
}
