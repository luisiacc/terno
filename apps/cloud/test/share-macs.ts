/**
 * Plan 320: Macs of one Terno account against the real Worker. Each has its own store (SQLite or IndexedDB), secrets,
 * install and session, and the app's own Devices, records engine, transport and CloudClient; only Pro is played by the
 * test (its session, its Pro, its code sends), as `ProService` would.
 */
import { actsOn, categoriesOn, choicesOn, CloudClient, memoryKind, openIdbStore, openStore, settingsOn, testMac, threadsOn, type KindAdapter, type ShareAccess } from "@terno/backend/sync-testing";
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
export async function cloudMac(h: Harness, o: { email: string; name: string; store: "sqlite" | "idb"; first?: boolean; notes?: Record<string, unknown>; choices?: boolean; settings?: boolean; threads?: boolean; categories?: boolean; acts?: boolean; kinds?: KindAdapter[] }) {
  let ins: Install;
  let session: string | null;
  let accountId: string;
  if (o.first) {
    const pro = await proAccount(h, o.email);
    ({ ins, session, accountId } = pro);
  } else {
    ins = await install(h);
    ({ session, accountId } = await signIn(h, ins, o.email));
  }
  // its own network, so the Worker's per-network limits never add up across a file's Macs
  const ip = `198.19.${Math.floor(++networks / 250)}.${networks % 250}`;
  const client = new CloudClient(ORIGIN, (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    return h.fetch(`${url.pathname}${url.search}`, { ...init, headers: { ...(init?.headers as Record<string, string>), "cf-connecting-ip": ip } });
  });
  const notes = memoryKind("note", "notes", { defaults: { density: "airy" } });
  for (const [k, v] of Object.entries(o.notes ?? {})) notes.table.set(k, v);
  const clock = { skew: 0 };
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
  const mac = testMac({
    store,
    name: o.name,
    kinds: [notes.adapter, ...(o.choices ? choices.kinds : []), ...(o.settings ? settings.kinds : []), ...(o.threads ? threads.kinds : []), ...(o.categories ? categories.kinds : []), ...(o.acts ? acts.kinds : []), ...(o.kinds ?? [])],
    held: gmail ? [{ kind: gmail.kind, email: gmail.email }] : undefined,
    now: () => Date.now() + clock.skew,
    access,
    sendCode: async (email) => {
      const res = await h.post("/v1/auth/code", { email: email ?? o.email }, ins.auth);
      if (res.status !== 200) throw new Error(`code: ${res.status}`);
      return { email: email ?? o.email };
    },
    // as Pro does when the server refuses its session: signed out here until a code signs it in again
    sessionRefused: async (refused) => {
      if (session === refused) session = null;
    },
  });
  records = () => mac.devices.records();
  await mac.devices.start();
  return {
    ...mac,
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
    get id() {
      return ins.id;
    },
    get session() {
      return session;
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
      const res = await h.post("/v1/auth/signout", { unpair: true }, `Session ${session}`);
      if (res.status !== 200) throw new Error(`signout: ${res.status}`);
      session = null;
      await mac.devices.signedOut(accountId);
    },
  };
}

/** O adds N with the 6-digit code (CPace over the real pair/* routes); resolves once O says "Added" */
export async function pair(O: Mac, N: Mac): Promise<void> {
  const shown = await O.devices.add();
  const code = shown.pairing?.code;
  if (!code) throw new Error(`no code: ${JSON.stringify(shown)}`);
  const joined = await N.devices.join(code);
  if (joined.status !== "paired") throw new Error(`join: ${JSON.stringify(joined)}`);
  const until = Date.now() + 15_000;
  while (O.last().pairing?.phase !== "added") {
    if (Date.now() > until) throw new Error(`not added: ${JSON.stringify(O.last().pairing)}`);
    await new Promise((r) => setTimeout(r, 50));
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
