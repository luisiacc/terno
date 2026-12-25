import type { WatchPhone } from "../phone";
import { vi } from "vitest";
import type { JoinBox } from "../joining";
import { rmSync } from "node:fs";
import type { DevicesState } from "@terno/core";
import type { MailStore } from "@terno/store";
import { deriveShareKeys, mlDsaWorkerMain, newRoot, type ShareKeys, type SignerPort } from "@terno/sync";
import { createNetworkPolicy } from "../../net-policy";
import { CloudClient } from "../../cloud/client";
import type { ShareAccess } from "../../cloud/pro";
import type { SecretCipher } from "../../core";
import { SecretAccess } from "../../secret-access";
import { DevicesService, type DevicesCalendar, type DevicesHost, type DevicesPro } from "../devices";
import { RecordsEngine, type HeldRecord } from "../engine";
import { KindRegistry, deviceAdapter, type KindAdapter, type LocalValue, type MailAccountRef, type RemoteChange } from "../kinds";
import { ShareTransport, TimeSync } from "../transport";
import type { FakeShare } from "./fake-share";
import { sqliteStore, type SqlMailStore } from "./sqlite.fixture";

/**
 * Plan 320's sync tests: a Mac (its own store and secrets) against a `FakeShare`, or (`testMac`) against any share
 * server, the real Worker in apps/cloud's tests included.
 */

export const ACCOUNT = "acct_12345678";
export const EMAIL = "ana@example.com";
const dirs: string[] = [];
const closers: (() => void)[] = [];

/** runs at `cleanup`, before the stores close (in reverse order of adding) */
export function onCleanup(close: () => void): void {
  closers.push(close);
}

export function cleanup(): void {
  // the services stop before their stores close
  for (const c of closers.splice(0).reverse()) c();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
}

export const yieldTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

export function openStore(): SqlMailStore {
  const { store, dir, close } = sqliteStore();
  dirs.push(dir);
  closers.push(close);
  return store;
}

/** no keychain in tests: the secret as text (as Dev's own plaintext cipher, without loading the backend's core) */
export const testCipher: SecretCipher = {
  encrypt: async (plain) => new TextEncoder().encode(`plain:${plain}`),
  decrypt: async (blob) => new TextDecoder().decode(blob).replace(/^plain:/, ""),
};

/**
 * A kind backed by a plain map standing for the app's own table: what's applied lands there (in the order it came),
 * `localValues` reads it, and `defaults` are values never pushed at a seed or a first join.
 */
export function memoryKind(kind: string, family: string | null, o: { defaults?: Record<string, unknown>; order?: number } = {}) {
  const table = new Map<string, unknown>();
  const applied: RemoteChange[] = [];
  const adapter: KindAdapter = {
    kind,
    family,
    order: o.order,
    isClear: (v) => v === null,
    applyRemote: async (c) => {
      applied.push(c);
      if (c.deleted) table.delete(c.key);
      else table.set(c.key, JSON.parse(c.value));
    },
    localValues: async (after, limit): Promise<LocalValue[]> =>
      [...table.keys()]
        .filter((k) => after === null || k > after)
        .sort()
        .slice(0, limit)
        .map((key) => ({ key, value: JSON.stringify(table.get(key)) })),
    differsFromDefault: (key, value) => !(o.defaults && key in o.defaults && JSON.stringify(o.defaults[key]) === value),
  };
  return { adapter, table, applied };
}

export async function shareKeys(): Promise<ShareKeys> {
  return deriveShareKeys(newRoot());
}

export function access(share: FakeShare, installId: string, o: { pro?: boolean } = {}): ShareAccess {
  const session = `sess-${installId}`;
  share.session(session, installId, o.pro ?? true);
  return { client: new CloudClient("https://share.test", share.fetch), accountId: ACCOUNT, email: EMAIL, installId, session, pro: o.pro ?? true };
}

/** A paired engine on its own store: the fake already knows the epoch's key and this install as a member. */
export async function engineOn(share: FakeShare, o: { install: string; keys: ShareKeys; kinds: KindAdapter[]; renewMail?: () => void; store?: SqlMailStore; now?: () => number; time?: TimeSync; held?: MailAccountRef[]; heldAccounts?: () => Promise<MailAccountRef[]>; logs?: unknown[][]; acct?: string; onHeld?: (records: readonly HeldRecord[]) => void }) {
  if (!share.verifyKey) {
    share.epoch = 1;
    share.verifyKey = o.keys.verifyKey;
  }
  share.devices.set(o.install, { addedAt: share.now(), seenAt: null });
  const store = o.store ?? openStore();
  const time = o.time ?? new TimeSync();
  const acc = access(share, o.install);
  const registry = new KindRegistry().register(deviceAdapter);
  for (const k of o.kinds) registry.register(k);
  const stopped: string[] = [];
  const engine = new RecordsEngine({
    acct: o.acct ?? ACCOUNT,
    installId: o.install,
    epoch: share.epoch,
    keys: o.keys,
    store: store.syncRecords,
    registry,
    time,
    transport: async () => new ShareTransport(acc, time, () => {}, o.now),
    heldAccounts: o.heldAccounts ?? (async () => o.held ?? []),
    renewMail: o.renewMail,
    stopped: (f) => void stopped.push(f.kind),
    now: o.now ?? Date.now,
    yieldTurn,
    log: (...args) => void o.logs?.push(args),
    ...(o.onHeld ? { held: o.onHeld } : {}),
  });
  closers.push(() => engine.stop());
  return { engine, store, time, stopped, registry };
}

export interface TestMacHost {
  live?: boolean;
  store: MailStore;
  name: string;
  /** the Terno account as signed in here now (null: signed out) */
  access(): Promise<ShareAccess | null>;
  /** Pro's own send of a sign-in code to the account's address */
  sendCode?(email?: string): Promise<{ email: string }>;
  /** a share route refused the session: Pro marks it signed out */
  sessionRefused?(session: string): Promise<void>;
  /** Pro asked for again */
  refreshPro?(): Promise<unknown>;
  kinds?: KindAdapter[];
  held?: MailAccountRef[];
  now?: () => number;
  /** plan 320 §4.7: the Pro mailbox here (none: a code instead), how many other installs are signed in, a window in front */
  joinMailbox?(email: string): Promise<JoinBox | null>;
  others?(): Promise<number | null>;
  watchPhone?: WatchPhone;
  /** plan 540 stage 3: the phone's wishes, and the other phones' heard */
  alerting?: Pick<DevicesHost, "alerts" | "alertingChanged">;
  mailPush?(): Promise<boolean>;
  inFront?(): boolean;
  /** plan 381: the phone behind other apps (Devices reaches nothing until its front) */
  away?(): boolean;
  /** plan 320, the one-code design (A): Pro's half of a device signing in by the code another device shows */
  device?: Pick<DevicesPro, "deviceIntent" | "preJoinFor" | "deviceCommitted" | "deviceSession">;
  /** the host's signing worker (the web's, the phone's) */
  signingWorker?(): SignerPort;
  /** plan 475 stage 5: the Terno calendar's records */
  calendar?: DevicesCalendar;
}

/**
 * Plan 475 stage 5: a Terno calendar's records on their own engine, as a memory kind (`calEvent`, holding what the server
 * refuses): Calendar on or off here (`on`), and what its engine said.
 */
export function memoryCalendar(o: { on?: boolean } = {}) {
  const events = memoryKind("calEvent", null);
  const adapter: KindAdapter = { ...events.adapter, holdRefused: true };
  const registry = new KindRegistry().register(adapter);
  const state = { on: o.on ?? true, engine: null as RecordsEngine | null, held: [] as readonly HeldRecord[], pulls: 0 };
  const calendar: DevicesCalendar = {
    registry,
    on: async () => state.on,
    running: (engine) => void (state.engine = engine),
    held: (records) => void (state.held = records),
    pulled: () => void state.pulls++,
  };
  return { calendar, table: events.table, applied: events.applied, state };
}

/**
 * Signing workers in this thread, each message a task away as a port's: `make` is a host's `signingWorker`, and
 * `stop()` has the newest say it stopped (`{ fault: true }`), its keys gone with it, and answer nothing more.
 */
export function signingWorkers() {
  const made: { stop(): void }[] = [];
  const make = vi.fn((): SignerPort => {
    const to = { host: [] as ((e: { data: unknown }) => void)[], worker: [] as ((e: { data: unknown }) => void)[] };
    let stopped = false;
    const end = (self: "host" | "worker", other: "host" | "worker"): SignerPort => ({
      postMessage: (value) => void setTimeout(() => !stopped && to[other].forEach((fn) => fn({ data: value }))),
      addEventListener: (_type, fn) => void to[self].push(fn),
    });
    mlDsaWorkerMain(end("worker", "host"));
    made.push({
      stop: () => {
        stopped = true;
        setTimeout(() => to.host.forEach((fn) => fn({ data: { fault: true } })));
      },
    });
    return end("host", "worker");
  });
  return { make, stop: () => made.at(-1)!.stop() };
}

/** WebCrypto without ML-DSA (the web's browsers, the phone), so keys go to the host's signing worker; undone by vi.restoreAllMocks */
export function noWebCryptoMlDsa(): void {
  const importKey = crypto.subtle.importKey.bind(crypto.subtle) as (...args: unknown[]) => Promise<unknown>;
  vi.spyOn(crypto.subtle, "importKey").mockImplementation(((...args: unknown[]) =>
    (args[2] as { name?: string }).name === "ML-DSA-65" ? Promise.reject(new DOMException("no", "NotSupportedError")) : importKey(...args)) as never);
}

/** A Mac with Devices on its own store and secrets, talking to whatever server its access names. */
export function testMac(o: TestMacHost) {
  const secrets = new SecretAccess(testCipher, o.store);
  const pro: DevicesPro = {
    available: true,
    shareAccess: () => o.access(),
    sendCode: o.sendCode ?? (async (email) => ({ email: email ?? EMAIL })),
    codeUsed: () => {},
    shareSessionRefused: o.sessionRefused ?? (async () => {}),
    ...(o.refreshPro ? { refresh: o.refreshPro } : {}),
    ...(o.others ? { others: o.others } : {}),
    ...o.device,
  };
  const registry = new KindRegistry().register(deviceAdapter);
  for (const k of o.kinds ?? []) registry.register(k);
  const states: DevicesState[] = [];
  const devices = new DevicesService({
    store: o.store,
    secrets,
    pro,
    registry,
    heldAccounts: async () => o.held ?? [],
    deviceName: () => o.name,
    emit: (s) => void states.push(s),
    now: o.now ?? Date.now,
    yieldTurn,
    log: () => {},
    ...(o.joinMailbox ? { joinMailbox: o.joinMailbox } : {}),
    watchPhone: o.watchPhone,
    ...o.alerting,
    mailPush: o.mailPush,
    inFront: o.inFront ?? (() => true),
    recordsSocket: o.live ? createNetworkPolicy({}).recordsSocket : undefined,
    ...(o.away ? { away: o.away } : {}),
    ...(o.signingWorker ? { signingWorker: o.signingWorker } : {}),
    ...(o.calendar ? { calendar: o.calendar } : {}),
  });
  closers.push(() => devices.stop());
  return { devices, pro, store: o.store, secrets, states, last: () => states.at(-1)! };
}

/**
 * A Mac with Devices: its own store and secrets, signed in to the one Terno account of a `FakeShare`. `ahead`: its clock
 * runs this far past the server's. `again()`: the same Mac after a quit (a new Devices on its store and secrets).
 */
export function macOn(share: FakeShare, o: { alerting?: TestMacHost["alerting"]; watchPhone?: TestMacHost["watchPhone"]; mailPush?: TestMacHost["mailPush"]; install: string; name: string; kinds?: KindAdapter[]; held?: MailAccountRef[]; pro?: boolean; ahead?: number; others?: () => Promise<number | null>; inFront?: () => boolean; away?: () => boolean; refreshSignsOut?: boolean; refreshFails?: { on: boolean }; signingWorker?: () => SignerPort; calendar?: DevicesCalendar }) {
  let acc = access(share, o.install, { pro: o.pro });
  let signedIn = true;
  const refreshes: number[] = [];
  const sessionsRefused: string[] = [];
  const store = openStore();
  const host = (kinds = o.kinds): TestMacHost => ({ store, alerting: o.alerting, watchPhone: o.watchPhone, mailPush: o.mailPush, name: o.name, kinds, held: o.held, now: () => share.now() + (o.ahead ?? 0), access: async () => (signedIn ? acc : null), refreshPro: async () => {
      refreshes.push(share.now());
      // the server had ended this Mac's session (a lost-or-stolen removal): Pro's refresh is where it learns so
      if (o.refreshSignsOut) signedIn = false;
      if (o.refreshFails?.on) throw new Error("unreachable");
    }, sessionRefused: async (session) => void sessionsRefused.push(session), ...(o.others ? { others: o.others } : {}), ...(o.inFront ? { inFront: o.inFront } : {}), ...(o.away ? { away: o.away } : {}), ...(o.signingWorker ? { signingWorker: o.signingWorker } : {}), ...(o.calendar ? { calendar: o.calendar } : {}) });
  const mac = testMac(host());
  return {
    ...mac,
    access: acc,
    refreshes,
    sessionsRefused,
    signOut: () => {
      signedIn = false;
    },
    /** signed in again: the same account and install under a new session */
    signInAgain: (session: string) => {
      share.session(session, o.install, o.pro ?? true);
      acc = { ...acc, session };
      signedIn = true;
    },
    again: (kinds?: KindAdapter[]) => testMac(host(kinds)),
  };
}

type FakeMac = Pick<ReturnType<typeof testMac>, "devices" | "last">;

/** polls `check` until it holds (a background step's result), else throws with what was there */
export async function until<T>(check: () => T | null | undefined | false, what: () => unknown, ms = 8_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const got = check();
    if (got) return got;
    if (Date.now() > end) throw new Error(`not yet: ${JSON.stringify(what())}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

/**
 * Plan 320 §4.7 item 5, code mode against a `FakeShare`: N steps up (a fresh sign-in on the Worker; the fake's code) and
 * asks a code join; O hears it (a knock) and shows the code by itself (in front). The code, once O shows it.
 */
export async function codeShown(o: FakeMac, n: FakeMac): Promise<string> {
  await n.devices.verifyCode("123456");
  await n.devices.useCode();
  o.devices.knock({ wait: false });
  return until(() => {
    const p = o.last().pairing;
    return p?.role === "opener" && p.phase === "showing" && p.code;
  }, () => [o.last().pairing, n.last().joining]);
}

/** …and N types it: N's state once it's joined (the account's first device bootstraps at the commit; it needs a step-up) */
export async function joinWithCode(o: FakeMac, n: FakeMac): Promise<DevicesState> {
  return n.devices.enterCode(await codeShown(o, n));
}
