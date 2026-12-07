import { addressToken, holdsToken, ROOT_BYTES, type ShareKeys } from "@terno/sync";
import { devicesListResponse, devicesRemoveResponse, fromBase64Url, signOutOthersResponse, startOverResponse, stepUpVerifyResponse, toBase64Url, type DevicesListResponse, type HomeView, type ShareMeta } from "@terno/cloud-protocol";
import { DEVICES_UNAVAILABLE, type DevicesState, type DevicesStatus, type DeviceView, type PairingFailure, type PairingView } from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import type { MailStore } from "@terno/store";
import type { ShareAccess } from "../cloud/pro";
import type { SecretAccess } from "../secret-access";
import type { SliceBudget } from "../slicer";
import { RecordsEngine } from "./engine";
import { rootName, ShareKeyring } from "./keys";
import { DEVICE_KIND, readDeviceRecord, type KindRegistry, type MailAccountRef } from "./kinds";
import { joinPairing, OpenerPairing, PairingFailed } from "./pairing";
import { ShareTransport, TimeSync, type MetaListener, type ShareFailure } from "./transport";

/**
 * Plan 320 §3.5, §4.3–4.4: Settings → My Account → Devices, and the records engine it runs. Per Terno account (the one
 * signed in here): whether this Mac is paired and in which epoch, its two switches (per device, never synced), adding a
 * device on either side, step-up, removing another device (lost or stolen: a new key), Start over, and signing out
 * (its key, queue, mirror and state go). One device creates and sends nothing (Decision 7): until a second device is
 * added there's no engine, no timer and no request.
 */

/** sync_state's key for this Mac's own standing with the account (never synced) */
const LOCAL_KEY = "devices";
/** the opener waits this long after its commit for the new device's own record ("Added") */
const ADDED_WAIT_MS = 60_000;
/** …pulling soon after the commit (the new device writes its record within a moment), then backing off to every 2 s */
const ADDED_POLL_FIRST_MS = 250;
const ADDED_POLL_MS = 2_000;
/** a commit whose device record hasn't shown is looked for again when Devices opens, for this long */
const PENDING_ADDED_MS = 24 * 60 * 60_000;
const CLEAR_PAGE = 1_000;

type Switches = DevicesState["switches"];

/** what this Mac keeps about itself and the account */
interface Local {
  /** the epoch whose `R` this Mac holds (set at the bootstrap, a join, or an epoch it started) */
  epoch: number | null;
  /** a second device was added (or this one joined): the engine runs */
  paired: boolean;
  switches: Switches;
  /** a standing the server told us, kept so a restart doesn't ask again: until Add this device */
  stopped: "gone" | "setUpElsewhere" | "removed" | null;
  /** the device this Mac committed, until its own record shows */
  pendingAdded: { installId: string; until: number } | null;
}

const NO_LOCAL: Local = { epoch: null, paired: false, switches: { shareAiWork: false, syncSettings: false }, stopped: null, pendingAdded: null };

export interface DevicesPro {
  /** this build sells Pro (a server is configured) */
  readonly available: boolean;
  shareAccess(): Promise<ShareAccess | null>;
  sendCode(email?: string): Promise<{ email: string }>;
  codeUsed(): void;
  shareSessionRefused(session: string): Promise<void>;
}

export interface DevicesHost {
  store: Pick<MailStore, "syncRecords" | "secrets">;
  secrets: SecretAccess;
  pro: DevicesPro;
  registry: KindRegistry;
  /** the mail accounts this Mac holds (their `holds` and address tokens) */
  heldAccounts(): Promise<MailAccountRef[]>;
  /** this Mac's name, as other devices list it */
  deviceName(): string;
  /** to every window of the user's (never an agent) */
  emit(state: DevicesState): void;
  /** plan 321: the forward homes of this Mac's addresses, from each pull */
  homes?(homes: HomeView[]): void;
  now(): number;
  yieldTurn(): Promise<void>;
  budget?: SliceBudget;
  log(level: "info" | "warn", message: string, extra?: unknown): void;
}

export class DevicesService {
  private readonly keyring: ShareKeyring;
  private readonly time = new TimeSync();
  private acct: string | null = null;
  private local: Local = NO_LOCAL;
  private access: ShareAccess | null = null;
  private status: DevicesStatus = "unavailable";
  private engine: RecordsEngine | null = null;
  private listed: DevicesListResponse | null = null;
  private names = new Map<string, string>();
  private pairing: PairingView | null = null;
  private pairingAbort: AbortController | null = null;
  /** ends this Mac's pairing on the server too (`pair/cancel`), once it has one there */
  private pairingCancel: (() => Promise<void>) | null = null;
  private stepUpUntil: number | null = null;
  private aloneUntil: number | null = null;
  private emitted = "";
  /** every change to this Mac's standing, one at a time */
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly host: DevicesHost) {
    this.keyring = new ShareKeyring(host.secrets, host.store);
  }

  // ───────────────────────────── what other parts call ─────────────────────────────

  /** the records engine while this Mac syncs (plans 348 and 321 ask it for their changes); null otherwise */
  records(): RecordsEngine | null {
    return this.engine && !this.engine.stopped ? this.engine : null;
  }

  /** "Share AI work between devices" is on and this Mac is paired (the call cache's gate) */
  sharesAiWork(): boolean {
    return this.status === "paired" && this.local.switches.shareAiWork;
  }

  /** the call cache's local guard (§3.3): past the day's limit, unshared until `until` (null: sharing again); Devices says so */
  localGuard(until: number | null): void {
    this.aloneUntil = until;
    this.publish();
  }

  /** plan 321: what the last pull said about this Mac's addresses' forward homes */
  homes(): readonly HomeView[] {
    return this.engine?.homes() ?? [];
  }

  /** Plan 320 §4.5: before a sync pass ingests new mail (a no-op unless syncing and the last pull is over 30 s old). */
  beforeIngest(): Promise<void> {
    return this.records()?.beforeIngest() ?? Promise.resolve();
  }

  /** …and before a body that arrived runs body filters (asked only when such a filter exists) */
  beforeBodyFilters(hasBodyFilters: () => Promise<boolean>): Promise<void> {
    return this.records()?.beforeBodyFilters(hasBodyFilters) ?? Promise.resolve();
  }

  /** start, wake, a window to the front: a pull while syncing (nothing otherwise) */
  wake(): void {
    void this.records()?.pull();
  }

  // ───────────────────────────── standing ─────────────────────────────

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.chain.then(work, work);
    this.chain = run.catch(() => {});
    return run;
  }

  async start(): Promise<void> {
    await this.refresh();
  }

  /** Reads where this Mac stands (Pro, the account, its key) and runs the engine or not. No request of its own. */
  refresh(): Promise<void> {
    return this.serial(() => this.settle());
  }

  private async settle(): Promise<void> {
    if (!this.host.pro.available) return this.become("unavailable");
    const access = await this.host.pro.shareAccess();
    this.access = access;
    if (!access) {
      this.stopEngine();
      this.acct = null;
      this.local = NO_LOCAL;
      return this.become("signedOut");
    }
    if (access.accountId !== this.acct) {
      this.stopEngine();
      this.acct = access.accountId;
      this.local = await this.readLocal(access.accountId);
      this.listed = null;
      this.names.clear();
      this.stepUpUntil = null;
    }
    const local = this.local;
    if (local.stopped) {
      this.stopEngine();
      return this.become(local.stopped);
    }
    if (!access.pro) {
      this.stopEngine();
      return this.become(local.paired ? "lapsed" : "notPro");
    }
    if (!local.paired || local.epoch === null) return this.become("off");
    const keys = await this.keyring.keys(access.accountId, local.epoch);
    if (!keys) {
      // the key is gone (a keychain reset): this Mac pairs again
      this.stopEngine();
      return this.become("removed");
    }
    if (local.switches.syncSettings && !this.records()) {
      this.engine = this.makeEngine(access, local.epoch, keys);
      await this.engine.start();
    } else if (!local.switches.syncSettings) this.stopEngine();
    return this.become("paired");
  }

  private become(status: DevicesStatus): void {
    this.status = status;
    this.publish();
  }

  /** the windows hear a change (never twice the same) */
  private publish(): DevicesState {
    const state = this.view();
    const key = JSON.stringify(state);
    if (key !== this.emitted) {
      this.emitted = key;
      this.host.emit(state);
    }
    return state;
  }

  private view(): DevicesState {
    if (this.status === "unavailable") return DEVICES_UNAVAILABLE;
    const self = this.access?.installId ?? null;
    const devices: DeviceView[] = (this.listed?.devices ?? [])
      .map((d) => ({ installId: d.installId ?? null, name: d.installId ? (this.names.get(d.installId) ?? null) : null, addedAt: d.addedAt, seenAt: d.seenAt, self: !!d.installId && d.installId === self }))
      .sort((a, b) => a.addedAt - b.addedAt);
    return {
      status: this.status,
      account: this.access?.email ?? null,
      self: { installId: self, name: this.host.deviceName() },
      devices,
      switches: this.local.switches,
      pairing: this.pairing,
      stepUpUntil: this.stepUpUntil !== null && this.stepUpUntil > this.host.now() ? this.stepUpUntil : null,
      restoreUntil: this.records()?.restoreUntil() ?? null,
      notAdded: this.records()?.notAdded() ?? [],
      aloneUntil: this.aloneUntil !== null && this.aloneUntil > this.host.now() ? this.aloneUntil : null,
    };
  }

  private async readLocal(acct: string): Promise<Local> {
    const raw = await this.host.store.syncRecords.state.get(acct, LOCAL_KEY);
    if (!raw) return NO_LOCAL;
    try {
      const v = JSON.parse(raw) as Partial<Local>;
      return {
        epoch: typeof v.epoch === "number" && v.epoch >= 1 ? v.epoch : null,
        paired: v.paired === true,
        switches: { shareAiWork: v.switches?.shareAiWork === true, syncSettings: v.switches?.syncSettings === true },
        stopped: v.stopped === "gone" || v.stopped === "setUpElsewhere" || v.stopped === "removed" ? v.stopped : null,
        pendingAdded: v.pendingAdded && typeof v.pendingAdded.installId === "string" && typeof v.pendingAdded.until === "number" ? v.pendingAdded : null,
      };
    } catch {
      return NO_LOCAL;
    }
  }

  private async saveLocal(acct: string, local: Local): Promise<void> {
    await this.host.store.syncRecords.state.set(acct, [{ k: LOCAL_KEY, v: JSON.stringify(local) }]);
    if (acct === this.acct) this.local = local;
  }

  // ───────────────────────────── the engine ─────────────────────────────

  private makeEngine(access: ShareAccess, epoch: number, keys: ShareKeys): RecordsEngine {
    const acct = access.accountId;
    const engine: RecordsEngine = new RecordsEngine({
      acct,
      installId: access.installId,
      epoch,
      keys,
      store: this.host.store.syncRecords,
      registry: this.host.registry,
      time: this.time,
      transport: () => this.transport((meta) => this.checkEpoch(meta)),
      heldAccounts: () => this.host.heldAccounts(),
      stopped: (failure) => void this.engineStopped(engine, failure),
      homes: (homes) => this.host.homes?.(homes),
      deviceSeen: (installId, value) => this.deviceSeen(installId, value),
      pulled: () => void this.publish(),
      now: () => this.host.now(),
      yieldTurn: () => this.host.yieldTurn(),
      budget: this.host.budget,
      log: (level, message, extra) => this.host.log(level, message, extra),
    });
    return engine;
  }

  private stopEngine(): void {
    this.engine?.stop();
    this.engine = null;
  }

  /** a transport as the account signed in now (Pro needed for anything but the reads Devices makes) */
  private async transport(listen: MetaListener): Promise<ShareTransport | null> {
    const access = await this.host.pro.shareAccess();
    if (!access || access.accountId !== this.acct) return null;
    return new ShareTransport(access, this.time, listen, () => this.host.now());
  }

  /** Devices' own calls: their `seq` may tell the engine another device wrote */
  private async ownTransport(): Promise<ShareTransport> {
    const t = await this.transport((meta) => {
      this.checkEpoch(meta);
      this.records()?.noteSeq(meta.seq);
    });
    if (!t) throw new RpcError("BAD_REQUEST", L("errors.cloud.notSignedIn"));
    return t;
  }

  /** another epoch than this Mac's: sharing was set up again elsewhere (§4.4); never adopted automatically */
  private checkEpoch(meta: ShareMeta): void {
    const newer = () => this.local.epoch !== null && meta.epoch > this.local.epoch && this.local.paired && !this.local.stopped;
    // looked at again in turn: an epoch this Mac is starting itself is its own by then
    if (newer()) void this.serial(async () => (newer() ? this.stopWith("setUpElsewhere") : undefined));
  }

  private async engineStopped(engine: RecordsEngine, failure: ShareFailure): Promise<void> {
    if (engine !== this.engine) return;
    this.host.log("info", `records sync stopped (${failure.kind})`);
    switch (failure.kind) {
      case "gone":
        return this.serial(() => this.stopWith("gone"));
      case "notMember":
        return this.serial(async () => {
          if (this.local.paired && !this.local.stopped) await this.stopWith(this.notMemberWhy(failure.epoch));
        });
      case "badSignature":
        return this.serial(() => this.stopWith("setUpElsewhere"));
      case "signedOut":
        if (this.access) await this.host.pro.shareSessionRefused(this.access.session).catch(() => {});
        return this.refresh();
      default:
        // Pro ended: kept as it is; Pro's change starts it again
        this.engine = null;
        return this.refresh();
    }
  }

  /** §4.4: refused as not a member: removed (the account's epoch is still this Mac's), or set up again elsewhere (a newer one) */
  private notMemberWhy(epoch: number | null): "removed" | "setUpElsewhere" {
    return epoch !== null && this.local.epoch !== null && epoch > this.local.epoch ? "setUpElsewhere" : "removed";
  }

  private async stopWith(stopped: NonNullable<Local["stopped"]>): Promise<void> {
    this.stopEngine();
    if (this.acct) await this.saveLocal(this.acct, { ...this.local, stopped });
    this.become(stopped);
  }

  private deviceSeen(installId: string, value: string): void {
    const v = readDeviceRecord(value);
    if (v) this.names.set(installId, v.name);
    const pending = this.local.pendingAdded;
    if (pending?.installId === installId) {
      if (this.pairing?.role === "opener") this.pairing = { ...this.pairing, phase: "added", added: v?.name ?? null };
      if (this.acct) void this.saveLocal(this.acct, { ...this.local, pendingAdded: null });
    }
    this.publish();
  }

  // ───────────────────────────── Devices opening ─────────────────────────────

  /** Devices opened: the server's list and a pull while this Mac has a key (nothing for one device, Decision 7). */
  async state(): Promise<DevicesState> {
    await this.refresh();
    if (this.status === "paired" || this.status === "lapsed" || this.status === "setUpElsewhere" || this.status === "removed") {
      await this.serial(() => this.list()).catch(() => {});
      void this.records()
        ?.pull()
        .then(() => this.readNames())
        .then(() => this.publish(), () => {});
    }
    return this.publish();
  }

  /** the account's devices and their names (from their sealed records) */
  private async list(): Promise<void> {
    const t = await this.ownTransport();
    const res = await t.call("devices/list", {}, devicesListResponse);
    if (!res.ok) {
      if (res.failure.kind === "notMember" && this.local.paired && !this.local.stopped) await this.stopWith(this.notMemberWhy(res.failure.epoch));
      if (res.failure.kind === "gone") await this.stopWith("gone");
      return;
    }
    this.listed = res.value;
    // no share object any more (deleted long after Pro ended): stopped for good, never "removed"
    if (this.local.paired && !this.local.stopped && !res.value.initialized) await this.stopWith("gone");
    else if (this.local.paired && !this.local.stopped && !res.value.member) await this.stopWith(this.notMemberWhy(res.value.epoch));
    await this.readNames();
  }

  private async readNames(): Promise<void> {
    if (!this.acct) return;
    let after: string | null = null;
    for (;;) {
      const page = await this.host.store.syncRecords.listByKind(this.acct, DEVICE_KIND, after, 200);
      for (const r of page) {
        const v = r.deleted ? null : readDeviceRecord(r.value);
        if (v) this.names.set(r.key, v.name);
      }
      if (page.length < 200) break;
      after = page.at(-1)!.key;
    }
    const pending = this.local.pendingAdded;
    if (pending && this.acct) {
      if (this.names.has(pending.installId)) this.deviceSeen(pending.installId, (await this.host.store.syncRecords.get(this.acct, DEVICE_KIND, pending.installId))?.value ?? "null");
      else if (pending.until <= this.host.now()) await this.saveLocal(this.acct, { ...this.local, pendingAdded: null });
    }
  }

  // ───────────────────────────── step-up ─────────────────────────────

  /** a sign-in code to the Terno account's address (Pro's own send, so its watch fills the field) */
  async sendCode(): Promise<{ email: string }> {
    const access = this.access ?? (await this.host.pro.shareAccess());
    if (!access) throw new RpcError("BAD_REQUEST", L("errors.cloud.notSignedIn"));
    return this.host.pro.sendCode(access.email);
  }

  /** the code, verified for this session (step-up): no new session, so Pro and AI work go on */
  async verifyCode(code: string): Promise<DevicesState> {
    const t = await this.ownTransport();
    const res = await t.auth("/v1/auth/step-up/verify", { code }, stepUpVerifyResponse);
    if (!res.ok) throw codeError(res.failure);
    this.host.pro.codeUsed();
    this.stepUpUntil = res.value.until;
    return this.publish();
  }

  /** after a failed try: every other session of the account ends (step-up) */
  async signOutOthers(): Promise<{ ended: number }> {
    const t = await this.ownTransport();
    const res = await t.auth("/v1/auth/signout-others", {}, signOutOthersResponse);
    if (!res.ok) throw shareError(res.failure);
    return res.value;
  }

  // ───────────────────────────── Add a device (the opener) ─────────────────────────────

  /** Opens a pairing and shows its code; the steps, the first upload and the commit go on in the background. */
  add(): Promise<DevicesState> {
    return this.serial(async () => {
      await this.settle();
      if (this.status !== "off" && this.status !== "paired") throw new RpcError("BAD_REQUEST", L(this.status === "notPro" || this.status === "lapsed" ? "errors.devices.needsPro" : this.status === "signedOut" ? "errors.cloud.notSignedIn" : this.status === "gone" ? "errors.devices.stopped" : "errors.devices.addThisFirst"));
      this.cancelOwnPairing();
      const access = this.access!;
      const acct = access.accountId;
      const t = await this.ownTransport();
      // §4.3 step 0: the first time, R is made and stored before the call that registers it
      const bootstrap = this.local.epoch === null;
      const epoch = this.local.epoch ?? 1;
      const keys = (await this.keyring.keys(acct, epoch)) ?? (bootstrap ? await this.keyring.create(acct, epoch) : null);
      if (!keys) throw new RpcError("BAD_REQUEST", L("errors.devices.addThisFirst"));
      const abort = new AbortController();
      const flow = new OpenerPairing({
        transport: t,
        accountId: acct,
        epoch,
        keys,
        bootstrap,
        root: () => this.root(acct, epoch),
        joined: () => this.pairingStep({ phase: "entering" }),
        beforeCommit: () => this.beforeCommit(access, epoch, keys),
        now: () => this.host.now(),
        signal: abort.signal,
      });
      try {
        await flow.open();
      } catch (error) {
        const share = error instanceof PairingFailed ? error.share : undefined;
        if (share?.kind === "alreadyInitialized") {
          // another device set the account up first: this R was never registered
          await this.keyring.drop(acct, epoch);
          throw shareError(share);
        }
        throw share ? shareError(share) : error;
      }
      if (bootstrap) await this.saveLocal(acct, { ...this.local, epoch: 1, stopped: null });
      this.pairingAbort = abort;
      this.pairingCancel = () => flow.cancel();
      this.pairing = { role: "opener", phase: "showing", code: flow.code, until: flow.until, added: null, failure: null };
      void flow.run().then(
        (installN) => this.committed(abort, access, epoch, keys, installN),
        (error: unknown) => this.pairingFailed(abort, error),
      );
      return this.publish();
    });
  }

  /** N's confirmation checked out: the first time, this Mac's families are seeded before the commit (§5.4) */
  private async beforeCommit(access: ShareAccess, epoch: number, keys: ShareKeys): Promise<boolean> {
    this.pairingStep({ phase: "adding", code: null });
    if (this.local.paired) return true;
    const engine = this.makeEngine(access, epoch, keys);
    try {
      for (const family of this.host.registry.families().keys()) if ((await engine.seed(family, "local")) === "failed") return false;
      return true;
    } finally {
      engine.stop();
    }
  }

  private async committed(abort: AbortController, access: ShareAccess, epoch: number, keys: ShareKeys, installN: string): Promise<void> {
    if (abort.signal.aborted) return;
    const acct = access.accountId;
    await this.serial(async () => {
      if (this.acct !== acct) return;
      const first = !this.local.paired;
      await this.saveLocal(acct, { ...this.local, epoch, paired: true, stopped: null, switches: first ? { shareAiWork: true, syncSettings: true } : this.local.switches, pendingAdded: { installId: installN, until: this.host.now() + PENDING_ADDED_MS } });
      this.pairingStep({ phase: "waiting" });
      await this.settle();
      // this Mac's own name, once it shares the account with another device
      await this.writeOwnRecord(access, epoch, keys);
    });
    // §4.3 step 6: "Added" once N's sealed record appears; given up after a minute (Devices opening looks again)
    const until = this.host.now() + ADDED_WAIT_MS;
    let poll = ADDED_POLL_FIRST_MS;
    while (!abort.signal.aborted && this.local.pendingAdded?.installId === installN && this.host.now() < until) {
      await this.records()?.pull();
      if (this.local.pendingAdded?.installId !== installN) break;
      await new Promise((resolve) => setTimeout(resolve, poll));
      poll = Math.min(ADDED_POLL_MS, poll * 2);
    }
    this.pairingDone(abort);
  }

  private async writeOwnRecord(access: ShareAccess, epoch: number, keys: ShareKeys): Promise<void> {
    const engine = this.records() ?? this.makeEngine(access, epoch, keys);
    if (await this.host.store.syncRecords.get(access.accountId, DEVICE_KIND, access.installId)) return;
    await engine.writeLocal(DEVICE_KIND, access.installId, { value: { name: this.host.deviceName(), addedAt: this.host.now() } });
    if (engine !== this.engine) {
      // the switch is off here: the record still goes, once
      await engine.push();
      engine.stop();
    }
  }

  private pairingFailed(abort: AbortController, error: unknown): void {
    this.pairingDone(abort);
    if (abort.signal.aborted && !(error instanceof PairingFailed)) return;
    const failure: PairingFailure = error instanceof PairingFailed ? error.failure : "unreachable";
    if (!(error instanceof PairingFailed)) this.host.log("warn", "adding a device failed", error instanceof Error ? error.name : error);
    if (this.pairing) this.pairing = { ...this.pairing, phase: "failed", code: null, failure };
    this.publish();
  }

  private pairingStep(step: Partial<PairingView>): void {
    if (!this.pairing) return;
    this.pairing = { ...this.pairing, ...step };
    this.publish();
  }

  /** Cancel, on either side: this Mac's side ends and its code is spent; the server ends it too, so the other side hears it at once. */
  cancelPairing(): DevicesState {
    const cancel = this.pairingCancel;
    this.cancelOwnPairing();
    this.pairing = null;
    cancel?.().catch(() => {});
    return this.publish();
  }

  /** this pairing finished (added or failed): nothing of it is left to cancel */
  private pairingDone(abort: AbortController): void {
    if (this.pairingAbort !== abort) return;
    this.pairingAbort = null;
    this.pairingCancel = null;
  }

  private cancelOwnPairing(): void {
    this.pairingAbort?.abort();
    this.pairingAbort = null;
    this.pairingCancel = null;
  }

  private async root(acct: string, epoch: number): Promise<Uint8Array> {
    const blob = await this.host.store.secrets.get(rootName(acct, epoch));
    const root = blob ? fromBase64Url(await this.host.secrets.open(rootName(acct, epoch), blob, "other")) : null;
    if (!root || root.length !== ROOT_BYTES) throw new PairingFailed("unreachable");
    return root;
  }

  // ───────────────────────────── Add this device (the joiner) ─────────────────────────────

  /** The code from the other device: this Mac joins, keeps `R`, writes its own record and takes the account's settings. */
  async join(code: string): Promise<DevicesState> {
    await this.refresh();
    if (this.status === "signedOut") throw new RpcError("BAD_REQUEST", L("errors.cloud.notSignedIn"));
    if (this.status === "notPro" || this.status === "lapsed") throw new RpcError("BAD_REQUEST", L("errors.devices.needsPro"));
    this.cancelOwnPairing();
    const access = this.access!;
    const acct = access.accountId;
    const abort = new AbortController();
    this.pairingAbort = abort;
    this.pairing = { role: "joiner", phase: "joining", code: null, until: null, added: null, failure: null };
    this.publish();
    let committed: { epoch: number; root: Uint8Array };
    try {
      const bound = (cancel: () => Promise<void>) => {
        if (this.pairingAbort === abort) this.pairingCancel = cancel;
      };
      committed = await joinPairing(code, { transport: await this.ownTransport(), accountId: acct, bound, now: () => this.host.now(), signal: abort.signal });
    } catch (error) {
      // the person's Cancel (or another Add) isn't a failure: the answer is where this Mac stands now
      if (abort.signal.aborted) return this.publish();
      this.pairingFailed(abort, error);
      throw pairingError(error);
    }
    try {
      await this.serial(() => this.joined(access, committed.epoch, committed.root));
    } catch (error) {
      this.host.log("warn", "a device couldn't keep its key", error instanceof Error ? error.name : error);
      this.pairingFailed(abort, new PairingFailed("notAdded"));
      throw new RpcError("UNAVAILABLE", L("errors.devices.notAdded"));
    } finally {
      committed.root.fill(0);
    }
    this.pairingDone(abort);
    this.pairing = { role: "joiner", phase: "added", code: null, until: null, added: this.host.deviceName(), failure: null };
    await this.list().catch(() => {});
    return this.publish();
  }

  private async joined(access: ShareAccess, epoch: number, root: Uint8Array): Promise<void> {
    const acct = access.accountId;
    const previous = this.local.epoch;
    const old = previous !== null && previous !== epoch ? await this.keyring.keys(acct, previous) : null;
    // the key first: nothing else happens unless it's kept
    const keys = await this.keyring.keep(acct, epoch, root);
    this.stopEngine();
    await this.saveLocal(acct, { epoch, paired: true, stopped: null, pendingAdded: null, switches: { shareAiWork: true, syncSettings: true } });
    const engine = this.makeEngine(access, epoch, keys);
    // a Mac that held another epoch's records pulls from the start and sends what the new one lacks (§4.4)
    if (previous !== null && previous !== epoch) await engine.rejoin(old);
    await this.keyring.forget(acct, epoch);
    this.engine = engine;
    await engine.writeLocal(DEVICE_KIND, access.installId, { value: { name: this.host.deviceName(), addedAt: this.host.now() } });
    await engine.start();
    this.become("paired");
  }

  // ───────────────────────────── switches, restore ─────────────────────────────

  setSwitch(name: keyof Switches, on: boolean): Promise<DevicesState> {
    return this.serial(async () => {
      if (!this.acct) throw new RpcError("BAD_REQUEST", L("errors.cloud.notSignedIn"));
      if (this.local.switches[name] === on) return this.view();
      await this.saveLocal(this.acct, { ...this.local, switches: { ...this.local.switches, [name]: on } });
      if (name === "syncSettings") {
        this.stopEngine();
        // turned on again: each family is a first join, so a change made here meanwhile isn't lost silently
        if (on) await this.forgetJoined(this.acct);
      }
      await this.settle();
      return this.view();
    });
  }

  private async forgetJoined(acct: string): Promise<void> {
    const families = [...this.host.registry.families().keys()];
    if (families.length) await this.host.store.syncRecords.state.set(acct, families.map((f) => ({ k: `joined:${f}`, v: null })));
  }

  /** "Use this Mac's settings instead": the values kept at the first join, put back and pushed */
  async restoreOwnSettings(): Promise<DevicesState> {
    const engine = this.records();
    if (!engine || !(await engine.restoreOwn())) throw new RpcError("BAD_REQUEST", L("errors.devices.nothingToRestore"));
    return this.publish();
  }

  // ───────────────────────────── remove, start over ─────────────────────────────

  /** Remove another device (step-up); `lostOrStolen` also starts a new epoch with this Mac alone (§4.4). */
  remove(installId: string, lostOrStolen: boolean): Promise<DevicesState> {
    return this.serial(async () => {
      await this.settle();
      const access = this.access;
      if (!access || this.local.epoch === null || this.status !== "paired") throw new RpcError("BAD_REQUEST", L("errors.devices.addThisFirst"));
      if (installId === access.installId) throw new RpcError("BAD_REQUEST", L("errors.devices.notThisOne"));
      const t = await this.ownTransport();
      if (!lostOrStolen) {
        const res = await t.call("devices/remove", { installId }, devicesRemoveResponse);
        if (!res.ok) throw shareError(res.failure);
        await this.list().catch(() => {});
        return this.publish();
      }
      const epoch = this.local.epoch;
      await this.newEpoch(access, epoch, epoch + 1, (body) => t.call("devices/remove", { installId, lostOrStolen: body }, devicesRemoveResponse));
      return this.publish();
    });
  }

  /** Start over: a new epoch with this Mac alone, a member's or a non-member's with step-up (§4.4). */
  startOver(): Promise<DevicesState> {
    return this.serial(async () => {
      await this.settle();
      const access = this.access;
      if (!access) throw new RpcError("BAD_REQUEST", L("errors.cloud.notSignedIn"));
      if (!access.pro) throw new RpcError("BAD_REQUEST", L("errors.devices.needsPro"));
      const t = await this.ownTransport();
      // the server's epoch, so the new one is the next: from the list, or a non-member's refusal of it without step-up
      // (start-over itself then asks for the step-up)
      const listed = await t.call("devices/list", {}, devicesListResponse);
      let server: number;
      if (listed.ok) {
        this.listed = listed.value;
        server = listed.value.epoch;
      } else if (listed.failure.kind === "notMember" && listed.failure.epoch !== null) server = listed.failure.epoch;
      else throw shareError(listed.failure);
      const current = Math.max(server, this.local.epoch ?? 0);
      await this.newEpoch(access, this.local.epoch, current + 1, (body) => t.call("start-over", body, startOverResponse));
      return this.publish();
    });
  }

  /**
   * An epoch this Mac starts: its `R` made and stored first (kept on a refusal, so a retry sends the same verify key),
   * the homes it can map re-keyed in the same request, then its families seeded again and its other records re-sent.
   */
  private async newEpoch(access: ShareAccess, from: number | null, epoch: number, send: (body: { epoch: number; verifyKey: string; homes?: { from: string; to: string }[] }) => Promise<{ ok: true } | { ok: false; failure: ShareFailure }>): Promise<void> {
    const acct = access.accountId;
    const old = from !== null ? await this.keyring.keys(acct, from) : null;
    const keys = (await this.keyring.keys(acct, epoch)) ?? (await this.keyring.create(acct, epoch));
    const held = await this.host.heldAccounts();
    const homes = old ? [...new Map(held.map((a) => [toBase64Url(addressToken(old.kIndex, a.email)), toBase64Url(addressToken(keys.kIndex, a.email))])).entries()].map(([from, to]) => ({ from, to })) : [];
    const res = await send({ epoch, verifyKey: toBase64Url(keys.verifyKey), ...(homes.length ? { homes } : {}) });
    if (!res.ok) throw shareError(res.failure);
    this.stopEngine();
    await this.saveLocal(acct, { epoch, paired: true, stopped: null, pendingAdded: null, switches: this.local.paired ? this.local.switches : { shareAiWork: true, syncSettings: true } });
    const engine = this.makeEngine(access, epoch, keys);
    if (!(await engine.startEpoch(old))) this.host.log("warn", "a new epoch's first upload didn't finish; it's tried again on the next pull");
    await this.keyring.forget(acct, epoch);
    this.engine = engine;
    await engine.writeLocal(DEVICE_KIND, access.installId, { value: { name: this.host.deviceName(), addedAt: this.host.now() } });
    await engine.start();
    this.listed = null;
    this.become("paired");
    await this.list().catch(() => {});
  }

  // ───────────────────────────── signing in and out ─────────────────────────────

  /** ProHost.onSignedIn */
  signedIn(): Promise<void> {
    return this.refresh();
  }

  /**
   * ProHost.onSignedOut (§3.5): this Mac leaves the Terno account (the server already unpaired it): its `R` for every
   * epoch goes, then its state, queue and mirror, in slices; another account's rows are never touched.
   */
  signedOut(accountId: string): Promise<void> {
    return this.serial(async () => {
      if (this.acct === accountId) {
        this.cancelOwnPairing();
        this.pairing = null;
        this.stopEngine();
        this.acct = null;
        this.local = NO_LOCAL;
        this.listed = null;
        this.names.clear();
        this.stepUpUntil = null;
      }
      await this.keyring.forget(accountId);
      for (;;) {
        const { more } = await this.host.store.syncRecords.clearAccount(accountId, CLEAR_PAGE);
        if (!more) break;
        await this.host.yieldTurn();
      }
      await this.settle();
    });
  }

  /** the backend is stopping: no timer or request outlives it */
  stop(): void {
    this.cancelOwnPairing();
    this.stopEngine();
  }

  /** the mail accounts' tokens this Mac pulls for (tests) */
  async holdsTokens(): Promise<string[]> {
    if (!this.acct || this.local.epoch === null) return [];
    const keys = await this.keyring.keys(this.acct, this.local.epoch);
    return keys ? (await this.host.heldAccounts()).map((a) => toBase64Url(holdsToken(keys.kIndex, a.kind, a.email))) : [];
  }
}

/** a share refusal as the person reads it */
function shareError(f: ShareFailure): RpcError {
  const details = { share: f.kind, ...("until" in f && f.until ? { until: f.until } : {}) };
  switch (f.kind) {
    case "stepUp":
      return new RpcError("FORBIDDEN", L("errors.devices.stepUp"), { ...details, stepUp: true });
    case "notPro":
      return new RpcError("BAD_REQUEST", L("errors.devices.needsPro"), details);
    case "gone":
      return new RpcError("BAD_REQUEST", L("errors.devices.stopped"), details);
    case "notMember":
      return new RpcError("BAD_REQUEST", L("errors.devices.addThisFirst"), details);
    case "busy":
      return new RpcError("UNAVAILABLE", L("errors.devices.busy"), details);
    case "signedOut":
      return new RpcError("BAD_REQUEST", L("errors.cloud.notSignedIn"), details);
    case "pairingGone":
      return new RpcError("BAD_REQUEST", L("errors.devices.expired"), details);
    case "alreadyInitialized":
      return new RpcError("BAD_REQUEST", L("errors.devices.alreadySetUp"), details);
    case "unreachable":
      return new RpcError("UNAVAILABLE", L("errors.cloud.unreachable"), details);
    default:
      return new RpcError("UNAVAILABLE", L("errors.cloud.refused"), details);
  }
}

/** a step-up code's refusal */
function codeError(f: ShareFailure): RpcError {
  if (f.kind === "refused" && f.code === "code_invalid") return new RpcError("BAD_REQUEST", L("errors.cloud.codeInvalid"), { share: f.kind });
  if (f.kind === "refused" && f.code === "code_expired") return new RpcError("BAD_REQUEST", L("errors.cloud.codeExpired"), { share: f.kind });
  if (f.kind === "busy") return new RpcError("BAD_REQUEST", L("errors.cloud.tooManyTries"), { share: f.kind });
  return shareError(f);
}

/** a pairing that ended, as the person reads it (§4.3 steps 4 and 7) */
function pairingError(error: unknown): RpcError {
  if (!(error instanceof PairingFailed)) return error instanceof RpcError ? error : new RpcError("UNAVAILABLE", L("errors.cloud.unreachable"));
  const details = { pairing: error.failure };
  switch (error.failure) {
    case "mismatch":
      return new RpcError("BAD_REQUEST", L("errors.devices.mismatch"), details);
    case "tryFailed":
      return new RpcError("BAD_REQUEST", L("errors.devices.tryFailed"), details);
    case "expired":
      return new RpcError("BAD_REQUEST", L("errors.devices.expired"), details);
    case "notAdded":
      return new RpcError("UNAVAILABLE", L("errors.devices.notAdded"), details);
    case "busy":
      return new RpcError("UNAVAILABLE", L("errors.devices.busy"), details);
    default:
      return new RpcError("UNAVAILABLE", L("errors.cloud.unreachable"), details);
  }
}
