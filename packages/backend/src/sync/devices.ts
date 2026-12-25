import { addressToken, holdsToken, openAnswer, ROOT_BYTES, sealAnswer, type ShareKeys, type SignerPort } from "@terno/sync";
import { bootstrapRequest, pairCodeResponse, devicesListResponse, devicesRemoveResponse, fromBase64Url, JOIN_TTL_MS, PAIR_TTL_MS, shareMeta, signOutOthersResponse, startOverResponse, stepUpVerifyResponse, toBase64Url, type DevicesListResponse, type HomeView, type JoinView, type ShareMeta, type ShareRoute } from "@terno/cloud-protocol";
import { DEVICES_UNAVAILABLE, PAIR_CODE_RE, type DevicesState, type DevicesStatus, type DeviceView, type PairingFailure, type PairingView } from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import type { MailStore } from "@terno/store";
import type { DeviceIntent, ShareAccess } from "../cloud/pro";
import type { NetworkPolicy } from "../net-policy";
import type { MailAccess } from "./mail-wakes";
import { phoneMark, PhoneRegistration, type WatchPhone } from "./phone";
import { SoloPush } from "./solo-push";
import { RecordListener } from "./live";
import type { SecretAccess } from "../secret-access";
import type { SliceBudget } from "../slicer";
import type { CallsAccess } from "./calls";
import { type DecisionResult, RecordsEngine, UNRECORDED_KEY, withUnrecorded, type HeldRecord } from "./engine";
import type { HomesEngine } from "./homes";
import { HomesLink } from "./homes-link";
import type { SendsLink } from "./sends-link";
import { rootName, ShareKeyring } from "./keys";
import { DEVICE_KIND, readDeviceRecord, type KindRegistry, type MailAccountRef } from "./kinds";
import { ACCT_KIND } from "./kinds/accounts";
import { Joiner, joinSecretPrefixes, Responder, type JoinBox, type JoiningHost, type JoinScope } from "./joining";
import { DeviceTransport } from "./device-transport";
import { joinPairing, OpenerPairing, PairingFailed, sendCommit } from "./pairing";
import { ShareTransport, TimeSync, type ShareFailure, type ShareResult } from "./transport";

/**
 * Plan 320 §3.5, §4.3–4.4: Settings → My Account → Devices, and the records engine it runs. Per Terno account (the one
 * signed in here): whether this Mac is paired and in which epoch, its two switches (per device, never synced), adding a
 * device on either side, step-up, removing another device (lost or stolen: a new key), Start over, and signing out
 * (its key, queue, mirror and state go). One device creates and sends nothing (Decision 7): until a second device is
 * added there's no engine, no timer and no request. Every step that spans requests (a commit, an epoch this Mac starts,
 * leaving an account) is kept before it's taken and finished on the next start if a quit cuts it short.
 */

/** sync_state's key for this Mac's own standing with the account (never synced) */
const LOCAL_KEY = "devices";
/**
 * Plan 475 stage 5: the Terno calendar's records run on an engine of their own, under these sync_state, mirror and outbox
 * scopes of the account's: their own cursor and queue, so Calendar turned off here suspends them (nothing pulled, pushed or
 * seeded) without moving the mail engine's cursor past what they missed. `calendarMetaScope`: what the calendar's sync
 * keeps of its own (the epoch its records are of, marks, conflicts).
 */
export const calendarScope = (acct: string) => `${acct}~cal`;
export const calendarMetaScope = (acct: string) => `${acct}~calm`;
const CAL_EPOCH_KEY = "epoch";
/** sync_state's scope for what belongs to no one Terno account: the accounts this Mac is still leaving */
const DEVICE_SCOPE = "~device";
const LEAVING = "leaving:";
/** the opener waits this long after its commit for the new device's own record ("Added") */
const ADDED_WAIT_MS = 60_000;
/** …pulling soon after the commit (the new device writes its record within a moment), then backing off to every 2 s */
const ADDED_POLL_FIRST_MS = 250;
const ADDED_POLL_MS = 2_000;
/** a commit whose device record hasn't shown is looked for again when Devices opens, for this long */
const PENDING_ADDED_MS = 24 * 60 * 60_000;
const CLEAR_PAGE = 1_000;
/** the account records read at a time for the prompts' own addresses */
const MEMBERS_PAGE = 500;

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
  /** an epoch this Mac asked to start (its `R` kept first): the server may have taken it before a quit (A1) */
  starting: number | null;
  /** a commit sent whose answer hasn't been heard: its exact request, sent again (or the new device's record looked for) (A12) */
  pendingCommit: { installId: string; epoch: number; body: string; until: number } | null;
  /**
   * §4.7 item 7 (A5; the code review, A1): the last added event acknowledged here (null: no baseline yet, set from this
   * Mac's own admission event when it first lists as a member), and the devices added since, shown until dismissed
   * (kept when such a device leaves again)
   */
  devicesRev: number | null;
  added: { installId: string; at: number }[];
  /** §4.7 item 1 (G7): the newest sign-in mail that knocked here (a local message id): each one knocks once */
  knockedMessage: number;
}

/** what a member's prompt says of the join its code is for: when it asked, and whether the code signs that device in (A) */
type JoinTag = { asked?: number; signIn?: true };
const tagOf = (o: JoinTag): JoinTag => ({ ...(o.asked !== undefined ? { asked: o.asked } : {}), ...(o.signIn ? { signIn: true as const } : {}) });

const NO_LOCAL: Local = { epoch: null, paired: false, switches: { shareAiWork: false, syncSettings: false }, stopped: null, pendingAdded: null, starting: null, pendingCommit: null, devicesRev: null, added: [], knockedMessage: 0 };

export interface DevicesPro {
  /** this build sells Pro (a server is configured) */
  readonly available: boolean;
  /** §4.7 item 2: how many other installs of the account are signed in, as the server last said (null: not asked) */
  others?(): Promise<number | null>;
  shareAccess(): Promise<ShareAccess | null>;
  sendCode(email?: string): Promise<{ email: string }>;
  codeUsed(): void;
  shareSessionRefused(session: string): Promise<void>;
  /** Pro asked for again (the share object said this account isn't Pro) */
  refresh?(): Promise<unknown>;
  /** plan 320, the one-code design (A): a device without the Pro mailbox signing in by the code another device shows */
  deviceIntent?(): Promise<DeviceIntent | null>;
  preJoinFor?(email: string): Promise<{ joinId: string; nN: string } | null>;
  deviceCommitted?(joinId: string, accountId: string): Promise<boolean>;
  deviceSession?(): Promise<unknown>;
}

export interface DevicesHost {
  watchPhone?: WatchPhone;
  phoneChanged?(force?: boolean): void;
  /** plan 540: the person has mail push on here, or its mailboxes aren't let go yet (`holdsMailPush`) */
  mailPush?(): Promise<boolean>;
  /** plan 540 stage 3, a phone: the mailboxes it wants alerts for; and on any device, that the other phones' changed */
  alerts?(): readonly string[];
  alertingChanged?(): void;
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
  /**
   * plan 321 §5: this Mac is leaving sync (the switch off, before the engine stops; signing out, after): the homes it
   * holds are released and their queues drop
   */
  leavingSync?(): Promise<void>;
  /** plan 371: a pull finished (a shared scheduled send's outcome is read after one) */
  pulled?(): void;
  /** plan 320 §3.5 (A8): this Mac is a member again (a start, a sign-in, Pro back, Devices opened): a Clear AI data kept from before goes */
  sharingSettled?(): void;
  /** plan 551: `wake()` ran in the foreground; returns true when the host started a pending catch-up run */
  woke?(): boolean;
  now(): number;
  yieldTurn(): Promise<void>;
  budget?: SliceBudget;
  /** the web build's signing worker (`BackendCoreOptions.signingWorker`) */
  signingWorker?(): SignerPort;
  /** §4.7 item 6: the Pro account's mailbox here, when it can hide a join message (null: none, a code instead) */
  joinMailbox?(email: string): Promise<JoinBox | null>;
  /** Plan 487: host support for live hints, and its last word on connectivity. */
  recordsSocket?: NetworkPolicy["recordsSocket"];
  online?(): boolean;
  /** §4.7 item 5: a window of this Mac's is in front (a code prompt opens only there) */
  inFront?(): boolean;
  /**
   * plan 381 (Astra's review, 5): the phone is behind other apps (a background check, a notification's action): Devices
   * reaches nothing of Terno's server until `front()`, which does what was asked meanwhile
   */
  away?(): boolean;
  log(level: "info" | "warn", message: string, extra?: unknown): void;
  /** plan 475 stage 5: the Terno calendar's records (absent: none, as in the mail-only tests) */
  calendar?: DevicesCalendar;
}

/** Plan 475 stage 5: what the Terno calendar's sync gives Devices, and hears from it. */
export interface DevicesCalendar {
  /** its kinds (`cal`, `calEvent`, `calAck`), never in the mail engine's registry */
  registry: KindRegistry;
  /** Settings → Calendar is on here (off: its engine doesn't run, and what it would pull or push waits) */
  on(): Promise<boolean>;
  /** its engine is about to start (what it marks first is in place before its first pull), or stopped (null) */
  running(engine: RecordsEngine | null): void | Promise<void>;
  /** the records it holds (refused by the server, or too large to send) */
  held(records: readonly HeldRecord[]): void;
  /** a pull of its engine finished */
  pulled(): void;
}

/** Plan 540: the epoch a phone by itself is woken under: 0 with no device set up, its own with syncing off here; null: not by itself. */
const soloEpoch = (local: Local): number | null =>
  local.epoch === null ? (local.paired ? null : 0) : local.paired && !local.switches.syncSettings ? local.epoch : null;

export class DevicesService {
  private readonly keyring: ShareKeyring;
  private readonly time = new TimeSync();
  private acct: string | null = null;
  private local: Local = NO_LOCAL;
  private access: ShareAccess | null = null;
  /** what the last settle read of Pro, the account and the session (proChanged compares it) */
  private settled: { pro: boolean; accountId: string; session: string } | null = null;
  private status: DevicesStatus = "unavailable";
  private engine: RecordsEngine | null = null;
  private coldEngine = false;
  private readonly phone?: PhoneRegistration;
  /** plan 540: this phone's own handles, for when it stands alone; and whether it's registered for them */
  private solo: SoloPush | null = null;
  private soloOn = false;
  private listener: RecordListener | null = null;
  private stopped = false;
  /** aborted on stop(): cancels in-flight catch-up requests immediately */
  private readonly stopCtl = new AbortController();
  /** candidate and temporary engines halted immediately by stop() even before they are installed */
  private readonly liveEngines = new Set<RecordsEngine>();
  /** plan 475 stage 5: the Terno calendar's engine, while the mail engine runs and Calendar is on here */
  private calEngine: RecordsEngine | null = null;
  private listed: DevicesListResponse | null = null;
  /** monotonic sequence for `devices/list` snapshots and membership mutations (plan 551) */
  private listSeq = 0;
  private listAcceptedSeq = 0;
  /** origin keys synchronously latched as refused before serial() settles standing (plan 551) */
  private refusedMemberKey: string | null = null;
  private refusedShareKey: string | null = null;
  /** monotonic count bumped whenever the phone leaves the foreground (plan 551) */
  private awayGen = 0;
  private wasBehind = false;
  private names = new Map<string, string>();
  private pairing: PairingView | null = null;
  private pairingAbort: AbortController | null = null;
  /** ends this Mac's pairing on the server too (`pair/cancel`), once it has one there */
  private pairingCancel: (() => Promise<void>) | null = null;
  /** on the server's clock */
  private stepUpUntil: number | null = null;
  private aloneUntil: number | null = null;
  /** the member accounts' addresses as last read from the mirror (§4.6), dropped by each pull */
  private members: { acct: string; list: readonly string[] } | null = null;
  private membersGen = 0;
  /** the call cache's transport, for the access it was made under */
  private callsTransport: ShareTransport | null = null;
  /** A4: what the call cache was let in under, aborted the moment it no longer holds (the switch, the account, Pro, the epoch) */
  private readonly shareGate = new Revocable();
  /** Clear AI data's way in: a member's under this account and epoch, whatever the switch or Pro */
  private readonly memberGate = new Revocable();
  /** plan 321 §5 (review G1): a forward home's confirmations while Pro is lapsed (no records engine) */
  private link: HomesLink | null = null;
  /**
   * The share object said this account isn't Pro while its entitlement here says it is: syncing waits (no engine, no
   * push) until Pro changes here, the account signs in again, or Devices opens (A10), rather than starting again at once.
   */
  private notProHeard = false;
  private emitted = "";
  /** every change to this Mac's standing, one at a time */
  private chain: Promise<unknown> = Promise.resolve();
  /** the unrecorded changes' notes, one write at a time */
  private noting: Promise<unknown> = Promise.resolve();
  /** §4.7: this Mac joining (N), and answering others' joins (O) */
  private readonly joiner: Joiner;
  private readonly responder: Responder;
  /**
   * §4.7 item 5: the code-mode join whose code another device shows (its install), with Show code here, until that
   * pairing's end (this Mac's clock), the join leaving the pending list, a dismissal or a sign-out (the code review, G12)
   */
  private codeShownOn: ({ joinId: string; installId: string; until: number } & JoinTag) | null = null;
  /** O's warning (item 7): a join this Mac couldn't confirm, until dismissed or every other device signed out (G12) */
  private suspected = false;
  /** plan 381: what was asked while the phone was away, done at the front */
  private deferred = { proChanged: false, wake: false, knock: false };

  constructor(private readonly host: DevicesHost) {
    if (host.watchPhone) this.phone = new PhoneRegistration(host.watchPhone, () => host.now(), host.store.syncRecords.state, (force) => {
      host.phoneChanged?.(force);
      this.publish();
    });
    this.keyring = new ShareKeyring(host.secrets, host.store, {
      ...(host.signingWorker ? { signingWorker: () => host.signingWorker!() } : {}),
      log: (level, message, extra) => host.log(level, message, extra),
      // plan 376 (Astra's review of step 5, 2): a running engine signs with the stopped worker's keys; a new one takes
      // the epoch's keys again, and what's queued goes with them
      signerStopped: () =>
        void this.serial(async () => {
          this.stopEngine();
          await this.settle();
        }).catch(() => {}),
    });
    const joining = this.joiningHost();
    this.joiner = new Joiner(joining);
    this.responder = new Responder({
      ...joining,
      codeJoin: (view) => void this.codeJoinHeard(view).catch(() => {}),
      bootstrap: (s, view, proof) => this.bootstrapFor(s, view, proof),
      pendingSeen: (views) => {
        if (this.codeShownOn && !views.some((v) => v.joinId === this.codeShownOn!.joinId)) {
          this.codeShownOn = null;
          this.publish();
        }
        // another device's code, for a join that's over (joined, or ended)
        if (this.pairing?.shared && !views.some((v) => v.joinId === this.pairingJoin)) {
          this.pairing = null;
          this.pairingJoin = null;
          this.publish();
        }
      },
      suspected: () => {
        this.suspected = true;
        this.publish();
      },
      // a knock answered "not one of the account's devices": the account was set up by another device meanwhile, so this
      // Mac joins it now, rather than waiting for its next sign-in (the real-mailbox run)
      notMember: () => {
        if (!this.notJoinedYet()) return;
        this.host.log("info", "join: the account was set up by another device; joining it");
        void this.joiner.wake({ fresh: true }).then(() => this.publish(), () => {});
      },
    });
  }

  // ───────────────────────────── what other parts call ─────────────────────────────

  /** the records engine while this Mac syncs (plans 348 and 321 ask it for their changes); null otherwise */
  records(): RecordsEngine | null {
    return this.engine && !this.engine.stopped ? this.engine : null;
  }

  /**
   * Plan 540, the one question of push: as whom Terno may wake this device for mail, or null. A syncing member, once the
   * server confirmed it; or a phone by itself, before any device is set up or with syncing off here. Being paired is
   * only ever needed for what the devices encrypt for each other.
   */
  private pushAs(): { engine: MailAccess["engine"]; epoch: number; solo: boolean } | null {
    const { access, local, status } = this;
    if (this.stopped || !access?.pro) return null;
    const engine = this.records();
    if (engine) return engine.pushEligible && status === "paired" ? { engine, epoch: local.epoch!, solo: false } : null;
    const solo = this.solo;
    if (!solo || soloEpoch(local) !== solo.epoch || solo.accountId !== access.accountId || (status !== "off" && status !== "paired")) return null;
    return this.phone?.refused(access.session, solo.epoch) ? null : { engine: solo, epoch: solo.epoch, solo: true };
  }

  /** `registered`: only while the server holds this phone's address */
  mailAccess(registered = false): MailAccess | null {
    const as = this.pushAs();
    return as && (!registered || this.phone?.registered) ? { engine: as.engine, access: this.access! } : null;
  }

  /**
   * Plan 540 stage 3: this device's place among the person's, for alerts. Undefined while it isn't known (starting, or an
   * unreachable server), so a phone's extension never loses its key to a moment's doubt. With settings sync off here nothing
   * says what this phone wants, so it has none.
   */
  alertLink(): { engine: RecordsEngine; access: ShareAccess } | null | undefined {
    const engine = this.records();
    if (engine && this.access) return { engine, access: this.access };
    if (this.status === "paired" && !this.local.switches.syncSettings) return null;
    return this.status === "paired" || this.status === "unavailable" ? undefined : null;
  }

  /** plan 540: mail push was turned on or off here, or its mailboxes were let go: a phone alone registers for it only */
  mailPushChanged(): Promise<void> {
    return this.serial(async () => {
      await this.readSolo(this.access, this.local);
      this.updateListener();
      this.publish();
    });
  }

  private async readSolo(access: ShareAccess | null, local: Local): Promise<void> {
    const epoch = soloEpoch(local);
    if (!this.phone || !access?.pro || epoch === null) return;
    if (this.solo?.accountId !== access.accountId || this.solo.epoch !== epoch) {
      const key = epoch === 0 ? await this.keyring.solo(access.accountId) : (await this.keyring.keys(access.accountId, epoch))?.kIndex.slice();
      this.solo = key ? new SoloPush(access.accountId, epoch, key) : null;
    }
    this.soloOn = (await this.host.mailPush?.()) === true;
  }

  /** plan 540: Terno's server holds this phone's address, as far as this phone knows */
  get phoneRegistered(): boolean {
    return this.phone?.registered === true;
  }

  /** plan 475 stage 5: the Terno calendar's records engine while it runs; null otherwise */
  calendarRecords(): RecordsEngine | null {
    return this.calEngine && !this.calEngine.stopped ? this.calEngine : null;
  }

  /** plan 475 stage 5: the Terno account signed in here (the calendar's scopes are of it); null: none */
  account(): string | null {
    return this.acct;
  }

  /** plan 475 stage 5: the account's devices' install ids, as last listed (null: not listed yet) */
  memberIds(): string[] | null {
    return this.listed ? this.listed.devices.flatMap((d) => (d.installId ? [d.installId] : [])) : null;
  }

  /** plan 475 stage 5: Settings → Calendar was turned on or off here: the calendar's engine starts or stops with it */
  calendarChanged(): Promise<void> {
    return this.serial(() => this.startCalendar());
  }

  /**
   * Plan 348's code review (A8, A11): changes the person made to synced values while no engine ran here (Pro lapsed, a
   * pairing's seed under way): noted for the account, newest per record, so the engine sends each when it runs, at the
   * time it was made. Nothing while syncing is off here (turned on again, its first join decides) or once stopped.
   */
  unrecorded(edits: readonly ({ kind: string; key: string; value: unknown } | { kind: string; key: string; deleted: true })[]): void {
    const acct = this.acct;
    if (!acct || !edits.length || this.records() || !this.notesUnrecorded()) return;
    const at = this.serverNow();
    const store = this.host.store.syncRecords;
    const run = this.noting.then(async () => store.state.set(acct, [{ k: UNRECORDED_KEY, v: withUnrecorded(await store.state.get(acct, UNRECORDED_KEY), edits, at) }]));
    this.noting = run.catch((error: unknown) => this.host.log("warn", "Devices couldn't note a change for syncing", error instanceof Error ? error.name : error));
  }

  /** a change made now with no engine is noted (an epoch held, not stopped, and syncing on here or a first pairing under way) */
  notesUnrecorded(): boolean {
    const l = this.local;
    return this.acct !== null && l.epoch !== null && l.stopped === null && (!l.paired || l.switches.syncSettings);
  }

  /** the notes written so far (tests) */
  noted(): Promise<void> {
    return this.noting.then(() => {});
  }

  /** "Share AI work between devices" is on and this Mac is paired (the call cache's gate) */
  sharesAiWork(): boolean {
    return (this.status === "paired" || this.woken()) && this.local.switches.shareAiWork;
  }

  /** plan 540: a wake's cold engine: paired as last written down, the status not read until the front */
  private woken(): boolean {
    return this.coldEngine && this.local.paired;
  }

  /**
   * Plan 320 §9: the call cache's way in: the transport as the account signed in now and the epoch's keys, while this
   * Mac is paired under Pro with "Share AI work between devices" on (`clear`: Clear AI data's, a member's whatever the
   * switch or Pro); null otherwise. No request of its own.
   */
  async aiShare(o: { clear?: boolean } = {}): Promise<CallsAccess | null> {
    const gate = o.clear ? this.memberGate : this.shareGate;
    const key = o.clear ? this.memberKey() : this.shareKey();
    const access = this.access;
    const epoch = this.local.epoch;
    if (key === null || !access || epoch === null) return null;
    const keys = await this.keyring.keys(access.accountId, epoch);
    if (!keys || (o.clear ? this.memberKey() : this.shareKey()) !== key) return null;
    if (this.callsTransport?.access !== access) {
      this.callsTransport = new ShareTransport(access, this.time, (meta, route) => {
        const trOrigin = { access };
        if (!this.matchesOrigin(trOrigin)) return;
        this.checkEpoch(meta, route, trOrigin);
        this.records()?.noteSeq(meta.seq);
      }, () => this.host.now());
    }
    const origin = { access, epoch };
    return { acct: access.accountId, transport: this.callsTransport, keys, epoch, stopped: gate.take(key), refused: (failure) => this.shareRefused(failure, origin) };
  }

  /** the call cache runs under this (paired, Pro, the switch on, not stopped): its account, session and epoch; null: it doesn't */
  private shareKey(): string | null {
    if (!this.sharesAiWork() || !this.access?.pro) return null;
    const key = this.memberKey();
    return key !== null && key !== this.refusedShareKey ? key : null;
  }

  /** Clear AI data reaches the account's answers under this: a member's account, session and epoch */
  private memberKey(): string | null {
    const access = this.access;
    const epoch = this.local.epoch;
    if (!access || epoch === null || this.local.stopped || (this.status !== "paired" && this.status !== "lapsed" && !this.woken())) return null;
    const key = `${access.accountId}\u0000${access.session}\u0000${epoch}`;
    return key === this.refusedMemberKey ? null : key;
  }

  private clearRefusalLatch(): void {
    this.refusedMemberKey = null;
    this.refusedShareKey = null;
  }

  private invalidateList(): void {
    this.listAcceptedSeq = ++this.listSeq;
  }

  private matchesOrigin(origin: { access: ShareAccess; epoch?: number | null }): boolean {
    const a = this.access;
    if (!a || a.accountId !== origin.access.accountId || a.session !== origin.access.session) return false;
    if (origin.epoch !== undefined && this.local.epoch !== origin.epoch) return false;
    return true;
  }

  /** synchronously latches a refusal for the affected origin so concurrent aiShare() cannot reacquire access before serial() runs */
  private latchRefusal(kind: "member" | "share", origin?: { access: ShareAccess; epoch: number }): void {
    const access = origin?.access ?? this.access;
    const epoch = origin?.epoch ?? this.local.epoch;
    if (!access || epoch === null) return;
    if (origin && !this.stillUnder(origin)) return;
    const key = `${access.accountId}\u0000${access.session}\u0000${epoch}`;
    this.refusedShareKey = key;
    if (kind === "member") this.refusedMemberKey = key;
    this.shareGate.check(this.shareKey());
    this.memberGate.check(this.memberKey());
  }

  /**
   * Plan 320 §4.6 item 3: the addresses of the mail accounts this Terno account's devices hold, from plan 348's account
   * records in the mirror (one per address and field); none unless this Mac is paired. Read once after each pull.
   */
  async memberAddresses(): Promise<readonly string[]> {
    const acct = this.acct;
    if (!acct || (this.status !== "paired" && this.status !== "lapsed")) return [];
    if (this.members?.acct === acct) return this.members.list;
    const gen = this.membersGen;
    const list = await (async () => {
      const out = new Set<string>();
      for (let after: string | null = null; ; ) {
        const page = await this.host.store.syncRecords.listByKind(acct, ACCT_KIND, after, MEMBERS_PAGE);
        for (const r of page) {
          const at = r.key.lastIndexOf(" ");
          if (!r.deleted && at > 0) out.add(r.key.slice(0, at));
        }
        if (page.length < MEMBERS_PAGE) return [...out];
        after = page.at(-1)!.key;
      }
    })();
    // kept unless a pull came meanwhile (then read again next time)
    if (gen === this.membersGen && acct === this.acct) this.members = { acct, list };
    return list;
  }

  /**
   * The call cache or live listener heard where this Mac stands (removed, signed out, Pro ended, sharing gone): as the engine's refusals.
   * A7: with `origin`, only while it's still the account, session and epoch the request went under (a late answer to a
   * request from before a sign-in never signs out the new session, nor stops another account's or epoch's sharing).
   */
  private shareRefused(failure: ShareFailure, origin?: { access: ShareAccess; epoch: number }): void {
    if (origin && !this.stillUnder(origin)) return;
    this.latchRefusal(isMemberTerminal(failure) ? "member" : "share", origin);
    void this.refusedWith(failure, origin).catch(() => {});
  }

  private stillUnder(origin: { access: ShareAccess; epoch: number }): boolean {
    const a = this.access;
    return !!a && a.accountId === origin.access.accountId && a.session === origin.access.session && this.local.epoch === origin.epoch;
  }

  /** the call cache's local guard (§3.3): past the day's limit, unshared until `until` (null: sharing again); Devices says so */
  localGuard(until: number | null): void {
    this.aloneUntil = until;
    this.publish();
  }

  /**
   * Plan 321 §5 (review G1): what confirms this Mac's forward homes: the records engine while it syncs, else, while Pro is
   * lapsed with syncing on here, a light link that only confirms (a lapse changes nothing for forwards). Null otherwise:
   * syncing off, removed, signed out, sharing gone. No request of its own. Plan 371: a shared scheduled send's report,
   * status and cancel (no Pro needed) go the same way.
   */
  async homesLink(): Promise<(HomesEngine & SendsLink) | null> {
    const running = this.records();
    if (running) return running;
    const access = this.access;
    const epoch = this.local.epoch;
    if (!access || epoch === null || this.status !== "lapsed" || !this.local.paired || !this.local.switches.syncSettings) return null;
    if (this.link?.access === access && this.link.epoch === epoch) return this.link;
    const keys = await this.keyring.keys(access.accountId, epoch);
    if (!keys || this.access !== access || this.local.epoch !== epoch) return null;
    this.link = new HomesLink({
      installId: access.installId,
      epoch,
      keys,
      transport: new ShareTransport(access, this.time, (meta, route) => this.checkEpoch(meta, route, { access, epoch }), () => this.host.now()),
      time: this.time,
      now: () => this.host.now(),
      refused: (failure) => this.shareRefused(failure, { access, epoch }),
    });
    return this.link;
  }

  /** plan 321: what the last pull said about this Mac's addresses' forward homes */
  homes(): readonly HomeView[] {
    return this.engine?.homes() ?? [];
  }

  /** where this Mac stands with the account (plan 321: after `share_gone` its home goes on forwarding locally) */
  standing(): DevicesStatus {
    return this.status;
  }

  /**
   * Plan 320 §4.5: before a sync pass ingests new mail (a no-op unless syncing and the last pull is over 30 s old). Away
   * (plan 381), none: the front's wake pulls.
   */
  beforeIngest(): Promise<void> {
    if (this.behind()) return Promise.resolve();
    return this.records()?.beforeIngest() ?? Promise.resolve();
  }

  /** …and before a body that arrived runs body filters (asked only when such a filter exists) */
  beforeBodyFilters(hasBodyFilters: () => Promise<boolean>): Promise<void> {
    if (this.behind()) return Promise.resolve();
    return this.records()?.beforeBodyFilters(hasBodyFilters) ?? Promise.resolve();
  }

  /** Only the active engine listens. Pairing and device-only reads also make short-lived engines. */
  updateListener(): void {
    const engine = this.records();
    const access = this.access;
    const open = this.host.recordsSocket;
    const epoch = this.local.epoch;
    if (this.behind() || this.host.online?.() === false) engine?.suspendPush();
    const push = this.pushAs();
    if (!this.stopped && this.status !== "unavailable") this.phone?.update(
      engine && !engine.pushConfirmed ? null : access, push?.epoch ?? epoch ?? 0, !!push && (!push.solo || this.soloOn),
      !this.behind() && this.host.online?.() !== false && !!this.host.inFront?.(),
      push && !push.solo ? (this.host.alerts?.() ?? []) : []);
    if (this.stopped || !open || !engine || epoch === null || !access?.pro || this.status !== "paired" || this.behind() || !this.host.inFront?.() || this.host.online?.() === false) return this.stopListening();
    if (this.listener?.engine === engine && this.listener.access.session === access.session) return;
    this.stopListening();
    this.listener = new RecordListener(engine, access, open, (failure) => this.shareRefused(failure, { access, epoch }));
    this.listener.start();
  }

  private stopListening(): void {
    this.listener?.stop();
    this.listener = null;
  }

  /** The old route may have left a socket looking open. The replacement hears the latest sequence on connect. */
  reconnected(renewSocket = true): void {
    if (renewSocket) this.stopListening();
    this.updateListener();
    if (!this.behind()) {
      const engine = this.records();
      void engine?.reconnected();
      if (engine && !engine.pushConfirmed && !engine.pendingPull) void engine.pull();
      // the Terno calendar's too (plan 475): what waited goes now; a first pull that failed offline is asked again, since
      // until one lands the mail engine's seq says nothing to it
      const calendar = this.calendarRecords();
      void calendar?.reconnected();
      if (calendar && calendar.seq < 0 && !calendar.pendingPull) void calendar.pull();
    }
  }

  /** plan 381: the phone is behind other apps; nothing here reaches Terno's server until the front */
  private behind(): boolean {
    const away = this.host.away?.() === true;
    if (away && !this.wasBehind) this.awayGen++;
    this.wasBehind = away;
    return away;
  }

  /**
   * Plan 381 (Astra's review, 5): the phone is in front again: what was asked while it was away goes now (Pro's change,
   * a wake, a knock), and what the person changed meanwhile is pushed.
   */
  async front(): Promise<void> {
    if (this.stopped || this.behind()) return;
    const asked = this.deferred;
    this.deferred = { proChanged: false, wake: false, knock: false };
    if (asked.proChanged) await this.proChanged().catch(() => {});
    if (asked.wake) this.wake();
    if (asked.knock) this.knock();
    this.records()?.changed();
    this.calendarRecords()?.changed();
  }

  /**
   * Start, wake, a window to the front: a pull while syncing; a join under way waits a while longer; a member reads the
   * device list (the added notice reaches it even with both switches off, A5). Nothing for a lone device.
   */
  wake(): void {
    if (this.stopped) return;
    if (this.behind()) return void (this.deferred.wake = true);
    const catchingUp = this.host.woke?.() === true;
    void this.records()?.pull();
    void this.calendarRecords()?.pull();
    // set up again elsewhere (a lost-or-stolen removal, G4): this Mac rejoins by itself, whatever `others` last said, once
    // its session is confirmed (the Codex review: never on cached access)
    void (this.rejoins() ? this.rejoin() : this.notJoinedYet() ? this.maybeJoin() : this.joiner.wake()).catch(() => {});
    // …and the windows hear what it found (with no engine, nothing else publishes it)
    if (!catchingUp && this.isMember()) void this.fetchList().catch(() => {});
  }

  /**
   * §4.7 item 1: a knock: the sign-in mail arrived in the Pro mailbox, a join message was dropped at ingest, or a share
   * response said joins are waiting. Asks `join/pending` (held while the Worker says a code just went out). Only a
   * member, or a signed-in device of an account not set up yet that holds the Pro mailbox, answers.
   */
  knock(o: { wait?: boolean } = {}): void {
    if (this.behind()) return void (this.deferred.knock = true);
    if (!this.access?.pro || this.local.stopped) return;
    if (!this.isMember() && this.local.epoch !== null) return;
    void this.responder.check({ wait: o.wait ?? true }).then(() => this.publish(), () => {});
  }

  /** Terno's sign-in mail arrived in the Pro mailbox (its local message id): a knock, once per message (G7) */
  async codeMailSeen(messageId: number): Promise<void> {
    if (!this.acct || messageId === this.local.knockedMessage) return;
    await this.saveLocal(this.acct, { ...this.local, knockedMessage: messageId });
    this.knock();
  }

  /** the account was set up again elsewhere while this Mac is signed in under Pro: it joins the new epoch by itself (G4) */
  private rejoins(): boolean {
    return this.local.stopped === "setUpElsewhere" && !!this.access?.pro;
  }

  /** the session Pro's refresh confirmed before a rejoin by itself (asked once per session) */
  private rejoinChecked: string | null = null;
  private rejoinCheck: Promise<void> | null = null;

  /**
   * G4, a rejoin by itself (set up again elsewhere): only once Pro's refresh confirms this session (the staging run: the
   * removed Mac's session ended with its removal, and it wrote a request to the mailbox before learning so). A refresh
   * that fails confirms nothing: nothing joins, and the next wake asks again. One check at a time; never from `serial`.
   */
  private rejoin(): Promise<void> {
    const session = this.access?.session;
    if (this.stopped || this.behind() || !session || !this.rejoins()) return Promise.resolve();
    if (this.rejoinChecked === session) return this.joiner.wake({ fresh: true });
    this.rejoinCheck ??= (async () => {
      try {
        await this.host.pro.refresh?.();
        if (this.stopped) return;
        // the session as Pro now holds it (signed out: no access, no join)
        await this.refresh();
        if (this.stopped || !this.rejoins() || this.access?.session !== session) return;
        this.rejoinChecked = session;
        await this.joiner.wake({ fresh: true });
      } catch {
        // unconfirmed: the next wake asks again
      } finally {
        this.rejoinCheck = null;
      }
    })();
    return this.rejoinCheck;
  }

  /** a member with its key (an epoch, paired or the account's first device) */
  private isMember(): boolean {
    return this.local.epoch !== null && this.local.stopped === null && (this.status === "paired" || this.status === "lapsed");
  }

  // ───────────────────────────── standing ─────────────────────────────

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.chain.then(work, work);
    this.chain = run.catch(() => {});
    return run;
  }

  /** the server's time now, as the last answer put it (G4: its `until`s are on its clock, not this Mac's) */
  private serverNow(): number {
    return this.host.now() + this.time.offset;
  }

  /** a server time as this Mac's clock reads it (the windows compare with their own) */
  private localTime(serverTime: number): number {
    return serverTime - this.time.offset;
  }

  /**
   * Local half of start (plan 551): clears any account left before a quit, then reads where this Mac stands and builds
   * the engine (which `beforeIngest` needs). Makes no server request.
   */
  async open(): Promise<void> {
    await this.clearLeft();
    if (this.stopped) return;
    await this.refresh();
  }

  /**
   * Server half of start (plan 551): finishes an epoch or commit cut short, resumes any join, and reads the device
   * list (publishing it to any window already open). Distinguishes foreground/shutdown interruption ("interrupted")
   * from exhausting bounded stale-origin retries ("exhausted") so callers only loop on interruption and never spin
   * or release readiness on exhaustion.
   */
  async catchUp(): Promise<"settled" | "interrupted" | "exhausted"> {
    const startGen = this.awayGen;
    const halted = () => this.stopped || this.behind() || this.awayGen !== startGen;
    for (let attempt = 0; attempt < 5; attempt++) {
      if (halted()) return "interrupted";
      await this.serial(() => (halted() ? Promise.resolve() : this.resumeStarting())).catch(() => {});
      if (halted()) return "interrupted";
      await this.recoverCommit().catch(() => {});
      if (halted()) return "interrupted";
      // §4.7: a join kept from before goes on; an update signed in before this release joins only if another device is (A12)
      await this.maybeJoin().catch(() => {});
      if (halted()) return "interrupted";
      if (!this.isMember()) return halted() ? "interrupted" : "settled";
      const outcome = await this.fetchList().catch(() => (halted() ? "aborted" : "settled"));
      if (outcome === "aborted" || halted()) return "interrupted";
      if (outcome === "settled") return "settled";
    }
    return halted() ? "interrupted" : "exhausted";
  }

  /** Start: an account left before a quit is cleared, then where this Mac stands; an epoch or a commit cut short is finished. */
  async start(): Promise<void> {
    await this.open();
    await this.catchUp();
  }

  /** Reads where this Mac stands (Pro, the account, its key) and runs the engine or not. No request of its own. */
  refresh(): Promise<void> {
    return this.serial(() => this.settle());
  }

  /**
   * Pro's state changed. §4.7 item 2: Pro arriving for the account this Mac is signed in to is a sign-in as far as
   * joining goes: a code checks out (`signedIn`) before its entitlement is fetched, so that sign-in saw no Pro and joined
   * nothing (the staging run); a purchase paid after the sign-in is the same. Otherwise only a refresh.
   */
  async proChanged(): Promise<void> {
    if (this.stopped) return;
    // plan 381 (Astra's review, 5): a background launch's Pro check (its stored entitlement) starts nothing until the front
    if (this.behind()) return void (this.deferred.proChanged = true);
    const before = this.settled;
    await this.refresh();
    const now = this.settled;
    if (before && now && !before.pro && now.pro && before.accountId === now.accountId && before.session === now.session) await this.maybeJoin().catch(() => {});
    // not one of the account's devices yet, with no join under way: another device signed in since (Pro's refresh says
    // `others`), so this one joins now (the real-mailbox run: the first device never joined once another set the
    // account up). maybeJoin asks nothing of the server unless another device is signed in
    else if (this.notJoinedYet()) await this.maybeJoin().catch(() => {});
  }

  /** under Pro, not one of the account's devices, no join under way or said: it joins once another device is signed in */
  private notJoinedYet(): boolean {
    return !!this.access?.pro && this.local.epoch === null && !this.local.stopped && !this.joiner.current() && !this.joiner.standing();
  }

  private async settle(): Promise<void> {
    if (this.stopped) return;
    if (!this.host.pro.available) return this.become("unavailable");
    const access = await this.host.pro.shareAccess();
    if (this.stopped) return;
    this.access = access;
    this.settled = access && { pro: access.pro, accountId: access.accountId, session: access.session };
    if (!access) {
      this.stopEngine();
      // signed out without Sign out here (the session ended elsewhere: a removal, Sign out all other devices): nothing
      // of the account's joins or pairing carries over, or its "synced with your other devices" stays (the staging run)
      if (this.acct !== null) this.dropPairing();
      this.clearRefusalLatch();
      this.invalidateList();
      this.acct = null;
      this.local = NO_LOCAL;
      this.listed = null;
      return this.become("signedOut");
    }
    if (access.accountId !== this.acct) {
      this.stopEngine();
      // A2: what the joining halves (and a pairing) were doing for the account before stops here, and nothing of it carries over
      this.dropPairing();
      this.clearRefusalLatch();
      this.invalidateList();
      this.acct = access.accountId;
      this.local = await this.readLocal(access.accountId);
      this.listed = null;
      this.names.clear();
      this.stepUpUntil = null;
      this.notProHeard = false;
    }
    if (!access.pro) {
      this.notProHeard = false;
      this.refusedShareKey = null;
    }
    // G6: sharing deleted long after Pro ended, and Pro is back: this Mac starts afresh (a new bootstrap, or Add this device)
    if (this.local.stopped === "gone" && access.pro) await this.forgetGone(access.accountId);
    const local = this.local;
    if (local.stopped) {
      this.stopEngine();
      return this.become(local.stopped);
    }
    if (!access.pro || (this.notProHeard && local.paired)) {
      this.stopEngine();
      return this.become(local.paired ? "lapsed" : "notPro");
    }
    if (!local.paired || local.epoch === null) {
      await this.readSolo(access, local);
      return this.become("off");
    }
    const keys = await this.keyring.keys(access.accountId, local.epoch);
    if (this.stopped) return;
    if (!keys) {
      // the key is gone (a keychain reset): this Mac pairs again
      this.stopEngine();
      return this.become("removed");
    }
    if (local.switches.syncSettings && (!this.records() || this.coldEngine)) {
      const engine = this.records() ?? this.makeEngine(access, local.epoch, keys);
      this.coldEngine = false;
      this.engine = engine;
      // what was noted while no engine ran is written before the engine reads its state (A8, A11)
      await this.noting;
      if (engine.stopped) return;
      await engine.start();
      if (engine.stopped) return;
      // this Mac's own record, when it isn't up yet (a device signed in by a code, its session had after a restart: A)
      void this.writeOwnRecord(access, local.epoch, keys).catch(() => {});
    } else if (!local.switches.syncSettings) {
      this.stopEngine();
      await this.readSolo(access, local);
    }
    await this.startCalendar();
    return this.become("paired");
  }

  /** the account's sharing is gone for good: its key, rows and standing here go, so Pro coming back starts from nothing */
  private async forgetGone(acct: string): Promise<void> {
    if (this.stopped) return;
    this.clearRefusalLatch();
    this.invalidateList();
    this.listed = null;
    this.stopEngine();
    await this.keyring.forget(acct, undefined, this.stopCtl.signal);
    if (this.stopped) return;
    await this.clearRows(acct);
    if (this.stopped) return;
    await this.saveLocal(acct, NO_LOCAL);
  }

  private become(status: DevicesStatus): void {
    if (this.stopped) return;
    this.status = status;
    this.updateListener();
    this.publish();
    // A8: a member here again: a Clear AI data kept from before goes now
    if (status === "paired" || status === "lapsed") this.host.sharingSettled?.();
  }

  /** the windows hear a change (never twice the same) */
  private publish(): DevicesState {
    const state = this.view();
    if (this.stopped) return state;
    // A4: what the call cache runs under ends the moment it no longer holds (the switch, the account, Pro, the epoch)
    this.shareGate.check(this.shareKey());
    this.memberGate.check(this.memberKey());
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
      pushEligible: !!this.mailAccess(),
      // another device's code, past its pairing's end, isn't shown
      pairing: !this.pairing || (this.pairing.shared && this.pairing.until !== null && this.pairing.until <= this.serverNow()) ? null : { ...this.pairing, until: this.pairing.until !== null ? this.localTime(this.pairing.until) : null, ...(this.pairing.asked !== undefined ? { asked: this.localTime(this.pairing.asked) } : {}) },
      stepUpUntil: this.stepUp() ? this.localTime(this.stepUpUntil!) : null,
      restoreUntil: this.records()?.restoreUntil() ?? null,
      notAdded: this.records()?.notAdded() ?? [],
      aloneUntil: this.aloneUntil !== null && this.aloneUntil > this.host.now() ? this.aloneUntil : null,
      joining: this.joiner.standing(),
      added: this.local.added.map((a) => ({ installId: a.installId, name: this.names.get(a.installId) ?? null, at: a.at })),
      codeShownOn: this.codeShownOn && this.codeShownOn.until > this.host.now() ? { installId: this.codeShownOn.installId, name: this.names.get(this.codeShownOn.installId) ?? null } : null,
      suspected: this.suspected,
    };
  }

  /** a code to the account checked out, and the server still takes it */
  private stepUp(): boolean {
    return this.stepUpUntil !== null && this.stepUpUntil > this.serverNow();
  }

  private async readLocal(acct: string): Promise<Local> {
    const raw = await this.host.store.syncRecords.state.get(acct, LOCAL_KEY);
    if (!raw) return NO_LOCAL;
    try {
      const v = JSON.parse(raw) as Partial<Local>;
      const pc = v.pendingCommit;
      return {
        epoch: typeof v.epoch === "number" && v.epoch >= 1 ? v.epoch : null,
        paired: v.paired === true,
        switches: { shareAiWork: v.switches?.shareAiWork === true, syncSettings: v.switches?.syncSettings === true },
        stopped: v.stopped === "gone" || v.stopped === "setUpElsewhere" || v.stopped === "removed" ? v.stopped : null,
        pendingAdded: v.pendingAdded && typeof v.pendingAdded.installId === "string" && typeof v.pendingAdded.until === "number" ? v.pendingAdded : null,
        starting: typeof v.starting === "number" && v.starting >= 1 ? v.starting : null,
        pendingCommit: pc && typeof pc.installId === "string" && typeof pc.epoch === "number" && typeof pc.body === "string" && typeof pc.until === "number" ? pc : null,
        devicesRev: typeof v.devicesRev === "number" ? v.devicesRev : null,
        added: Array.isArray(v.added) ? v.added.filter((a) => a && typeof a.installId === "string" && typeof a.at === "number") : [],
        knockedMessage: typeof v.knockedMessage === "number" ? v.knockedMessage : 0,
      };
    } catch {
      return NO_LOCAL;
    }
  }

  private async saveLocal(acct: string, local: Local): Promise<void> {
    if (this.stopped) return;
    await this.host.store.syncRecords.state.set(acct, [{ k: LOCAL_KEY, v: JSON.stringify(local) }]);
    if (acct === this.acct) this.local = local;
  }

  // ───────────────────────────── the engine ─────────────────────────────

  /** `lane`: the Terno calendar's engine (plan 475 stage 5), on its own scope and kinds, account-wide records alone */
  private makeEngine(access: ShareAccess, epoch: number, keys: ShareKeys, lane?: DevicesCalendar): RecordsEngine {
    const acct = access.accountId;
    const engine: RecordsEngine = new RecordsEngine({
      acct: lane ? calendarScope(acct) : acct,
      installId: access.installId,
      epoch,
      keys,
      store: this.host.store.syncRecords,
      registry: lane?.registry ?? this.host.registry,
      time: this.time,
      transport: () => this.transport((meta, route, trAccess) => this.checkEpoch(meta, route, { access: trAccess, epoch })),
      away: () => this.behind(),
      heldAccounts: () => (lane ? Promise.resolve([]) : this.host.heldAccounts()),
      stillCurrent: (trAccess) => this.stillUnder({ access: trAccess, epoch }),
      stopped: (failure, trAccess) =>
        void this.engineStopped(engine, failure, trAccess).catch((error: unknown) => {
          if (!this.stopped) this.host.log("warn", "Devices couldn't handle sync refusal", error instanceof Error ? error.name : error);
        }),
      ...(lane
        ? { held: (records: readonly HeldRecord[]) => lane.held(records), pulled: () => lane.pulled() }
        : {
            homes: (homes: HomeView[]) => this.host.homes?.(homes),
            deviceSeen: (installId: string, value: string) => this.deviceSeen(installId, value),
            renewMail: () => this.host.phoneChanged?.(true),
            alertingChanged: () => this.host.alertingChanged?.(),
            pushChanged: (invalidate: boolean) => {
              if (this.engine !== engine || this.stopped) return;
              if (invalidate) this.phone?.invalidate();
              this.updateListener();
              this.publish();
            },
            pulled: () => {
              this.members = null;
              this.membersGen++;
              this.publish();
              this.host.pulled?.();
              // another device's calendar records ride the same `seq`: the calendar's engine pulls when it's behind
              if (engine === this.engine) this.calendarRecords()?.noteSeq(engine.seq);
            },
          }),
      now: () => this.host.now(),
      yieldTurn: () => this.host.yieldTurn(),
      budget: this.host.budget,
      log: (level, message, extra) => this.host.log(level, message, extra),
    });
    return engine;
  }

  /** Resume local matching even if iOS killed us between a decision and its mail arriving. */
  prepareDecisions(): Promise<void> {
    return this.serial(async () => { if (!this.engine) await this.decisionEngine(); });
  }

  private async decisionEngine() {
    if (this.stopped || !this.behind()) return null;
    const access = await this.host.pro.shareAccess();
    if (!access?.pro || (this.acct && this.acct !== access.accountId)) return null;
    const local = await this.readLocal(access.accountId);
    if (!local.paired || local.stopped || !local.switches.syncSettings || !local.epoch || local.starting || this.notProHeard) return null;
    let engine = this.records();
    if (engine && (this.local.epoch !== local.epoch || this.access?.session !== access.session)) return null;
    if (!engine) {
      const keys = await this.keyring.keys(access.accountId, local.epoch);
      if (!keys || this.stopped || !this.behind()) return null;
      // Keep this engine so a later mail grant can match waiting decisions before the first foreground start.
      this.acct = access.accountId;
      this.local = local;
      this.access = access;
      this.coldEngine = true;
      this.engine = engine = this.makeEngine(access, local.epoch, keys);
    }
    return { engine, access };
  }

  private async backgroundAccess(signal?: AbortSignal) {
    if (signal?.aborted) return null;
    const link = await this.decisionEngine();
    return link && await link.engine.canWake() && this.behind() && !signal?.aborted ? link : null;
  }

  backgroundMailAccess(signal?: AbortSignal): Promise<MailAccess | null> {
    return this.serial(async () => (await this.backgroundAccess(signal)) ?? this.backgroundSolo(signal));
  }

  /** plan 540: a phone alone, woken cold: its own handles, if it ever registered them */
  private async backgroundSolo(signal?: AbortSignal): Promise<MailAccess | null> {
    const gone = () => this.stopped || !this.behind() || signal?.aborted === true;
    if (gone()) return null;
    const access = await this.host.pro.shareAccess();
    if (!access?.pro || (this.acct && this.acct !== access.accountId)) return null;
    const local = await this.readLocal(access.accountId);
    const epoch = soloEpoch(local);
    if (epoch === null || local.stopped || local.starting || !(await this.host.store.syncRecords.state.get(access.accountId, phoneMark(epoch, access.installId)))) return null;
    await this.readSolo(access, local);
    return !gone() && this.solo?.epoch === epoch ? { engine: this.solo, access } : null;
  }

  pullDecisions(signal: AbortSignal): Promise<DecisionResult> {
    return this.serial(async () => {
      const ready = await this.backgroundAccess(signal);
      if (!ready) return "idle";
      const t = new ShareTransport(ready.access, this.time, () => {}, () => this.host.now());
      return ready.engine.pullDecisions(t, signal);
    });
  }

  private stopEngine(): void {
    this.coldEngine = false;
    this.stopListening();
    this.stopCalendar();
    this.engine?.stop();
    this.engine = null;
  }

  /**
   * Plan 475 stage 5: the Terno calendar's engine runs while the mail engine does and Calendar is on here; otherwise it's
   * stopped, its cursor and queue kept for when it runs again. Records of another epoch than the last it ran in are pulled
   * from the start, and what the new epoch lacks goes up again (§4.4, as the mail engine's rejoin).
   */
  private async startCalendar(): Promise<void> {
    if (this.stopped) return this.stopCalendar();
    const lane = this.host.calendar;
    const access = this.access;
    const main = this.records();
    const epoch = this.local.epoch;
    if (!lane || !access || !main || epoch === null || access.accountId !== this.acct || !(await lane.on())) return this.stopCalendar();
    if (this.stopped || this.records() !== main) return this.stopCalendar();
    if (this.calendarRecords()) return;
    const keys = await this.keyring.keys(access.accountId, epoch);
    if (this.stopped || !keys || this.records() !== main) return this.stopCalendar();
    const engine = this.makeEngine(access, epoch, keys, lane);
    this.liveEngines.add(engine);
    try {
      const meta = calendarMetaScope(access.accountId);
      const had = await this.host.store.syncRecords.state.get(meta, CAL_EPOCH_KEY);
      if (this.stopped || this.records() !== main) return this.stopCalendar();
      if (had !== null && had !== String(epoch)) await engine.rejoin();
      if (this.stopped || this.records() !== main) return this.stopCalendar();
      if (had !== String(epoch)) await this.host.store.syncRecords.state.set(meta, [{ k: CAL_EPOCH_KEY, v: String(epoch) }]);
      if (this.stopped || this.records() !== main) return this.stopCalendar();
      this.calEngine = engine;
    } finally {
      this.liveEngines.delete(engine);
      if (this.calEngine !== engine) engine.stop();
    }
    try {
      await lane.running(engine);
      if (this.stopped || this.records() !== main) return this.stopCalendar();
      if (this.calEngine === engine) await engine.start();
      if (this.stopped || this.records() !== main) return this.stopCalendar();
    } catch (error) {
      if (this.calEngine === engine) this.stopCalendar();
      throw error;
    }
  }

  private stopCalendar(): void {
    if (!this.calEngine) return;
    this.calEngine.stop();
    this.calEngine = null;
    this.host.calendar?.running(null);
  }

  /** a transport as the account signed in now (Pro needed for anything but the reads Devices makes) */
  private async transport(listen: (meta: ShareMeta, route: ShareRoute | null, access: ShareAccess) => void): Promise<ShareTransport | null> {
    // plan 381: away, the engine's pushes and pulls wait for the front (`front()` kicks them)
    if (this.stopped || this.behind()) return null;
    const access = await this.host.pro.shareAccess();
    if (this.stopped || this.behind() || !access || access.accountId !== this.acct) return null;
    return new ShareTransport(access, this.time, (meta, route) => listen(meta, route, access), () => this.host.now());
  }

  /** Devices' own calls: their `seq` may tell the engine another device wrote */
  private async ownTransport(): Promise<ShareTransport> {
    const t = await this.transport((meta, route, access) => {
      const origin = { access };
      if (!this.matchesOrigin(origin)) return;
      this.checkEpoch(meta, route, origin);
      this.records()?.noteSeq(meta.seq);
    });
    if (!t) throw new RpcError("BAD_REQUEST", L("errors.cloud.notSignedIn"));
    return t;
  }

  /** another epoch than this Mac's: sharing was set up again elsewhere (§4.4); never adopted automatically */
  private checkEpoch(meta: ShareMeta, route: ShareRoute | null = null, origin?: { access: ShareAccess; epoch?: number | null }): void {
    if (this.stopped) return;
    if (origin && !this.matchesOrigin(origin)) return;
    // §4.7 items 1 and 7: a device added (the list, then the notice; the list's own answer moves the cursor), joins
    // waiting for an answer (a join route's own answer knocks nothing, or join/pending would ask itself again: A5).
    // Route automatic metadata-triggered lists through the nonblocking fetch path so serial() is never held across I/O.
    if (meta.devicesRev !== undefined && route !== "devices/list" && meta.devicesRev > (this.local.devicesRev ?? 0) && this.isMember()) {
      void this.fetchList().catch(() => {});
    }
    if (meta.joins && this.isMember() && !route?.startsWith("join/")) this.knock({ wait: false });
    // an epoch this Mac is starting itself is its own (A1)
    const newer = () => (!origin || this.matchesOrigin(origin)) && this.local.epoch !== null && meta.epoch > this.local.epoch && !this.isStartingEpoch(meta.epoch) && this.local.paired && !this.local.stopped;
    // looked at again in turn: an epoch this Mac is starting itself is its own by then
    if (newer()) {
      this.latchRefusal("member", origin && (origin.epoch ?? this.local.epoch) !== null ? { access: origin.access, epoch: (origin.epoch ?? this.local.epoch)! } : undefined);
      void this.serial(async () => (newer() ? this.stopWith("setUpElsewhere") : undefined));
    }
  }

  private async engineStopped(engine: RecordsEngine, failure: ShareFailure, access?: ShareAccess): Promise<void> {
    const origin = access ? { access, epoch: engine.epoch } : undefined;
    if (origin && !this.stillUnder(origin)) return;
    // the calendar's engine hears the same refusals about this Mac's standing as the mail engine
    if (engine === this.calEngine) this.stopCalendar();
    else if (engine !== this.engine) return;
    // latch and revoke call-cache access immediately, before waiting for serial()
    this.latchRefusal(isMemberTerminal(failure) ? "member" : "share", origin);
    this.host.log("info", `records sync stopped (${failure.kind})`);
    return this.refusedWith(failure, origin);
  }

  /** a refusal about this Mac's standing, from the engine or the call cache (`origin`: what it was asked under, checked again in turn) */
  private async refusedWith(failure: ShareFailure, origin?: { access: ShareAccess; epoch: number }): Promise<void> {
    const stale = () => !!origin && !this.stillUnder(origin);
    if (stale()) return;
    switch (failure.kind) {
      case "gone":
        return this.serial(async () => (stale() ? undefined : this.stopWith("gone")));
      case "notMember":
        return this.serial(async () => {
          if (stale()) return;
          // the epoch this Mac asked to start, the answer lost: it moves there (A1)
          if (this.isStartingEpoch(failure.epoch)) return this.resumeStarting();
          if (this.local.paired && !this.local.stopped) await this.stopWith(this.notMemberWhy(failure.epoch));
        });
      case "badSignature":
        return this.serial(async () => (stale() ? undefined : this.stopWith("setUpElsewhere")));
      case "signedOut": {
        // the session the request went under, never one signed in since
        const session = origin ? origin.access.session : this.access?.session;
        if (!session || stale()) return;
        await this.host.pro.shareSessionRefused(session).catch(() => {});
        return this.refresh();
      }
      default:
        // A10: Pro ended on the server: syncing waits, Pro is asked for once, and only a change to it starts syncing again
        return this.serial(async () => {
          if (stale()) return;
          this.stopEngine();
          this.notProHeard = true;
        }).then(async () => {
          if (stale()) return;
          await this.host.pro.refresh?.().catch(() => {});
          return this.refresh();
        });
    }
  }

  /** non-null match against an epoch this Mac is currently starting (never treats null === null as a match) */
  private isStartingEpoch(epoch: number | null): boolean {
    return this.local.starting !== null && epoch !== null && epoch === this.local.starting;
  }

  /** §4.4: refused as not a member: removed (the account's epoch is still this Mac's), or set up again elsewhere (a newer one) */
  private notMemberWhy(epoch: number | null): "removed" | "setUpElsewhere" {
    return epoch !== null && this.local.epoch !== null && epoch > this.local.epoch ? "setUpElsewhere" : "removed";
  }

  private async stopWith(stopped: NonNullable<Local["stopped"]>): Promise<void> {
    if (this.stopped) return;
    this.invalidateList();
    this.stopEngine();
    if (this.acct) await this.saveLocal(this.acct, { ...this.local, stopped });
    if (this.stopped) return;
    this.become(stopped);
    // G4: the surviving devices of a lost-or-stolen removal (or of any newer epoch) rejoin by themselves, under Pro. Pro
    // is asked first: the removed Mac's session ended with its removal, and it learns so here rather than after writing
    // a request into the mailbox (the staging run); one request, only at this change
    if (this.rejoins()) {
      if (this.behind()) this.deferred.wake = true;
      else void this.rejoin();
    }
  }

  private deviceSeen(installId: string, value: string): void {
    if (this.stopped) return;
    const v = readDeviceRecord(value);
    if (v) this.names.set(installId, v.name);
    const pending = this.local.pendingAdded;
    if (pending?.installId === installId) {
      if (this.pairing?.role === "opener") this.pairing = { ...this.pairing, phase: "added", added: v?.name ?? null };
      if (this.acct) {
        void this.saveLocal(this.acct, { ...this.local, pendingAdded: null }).catch((error: unknown) => {
          if (!this.stopped) this.host.log("warn", "Devices couldn't clear pendingAdded", error instanceof Error ? error.name : error);
        });
      }
    }
    this.publish();
  }

  // ───────────────────────────── Devices opening ─────────────────────────────

  /**
   * Devices opened: the server's list and a pull while this Mac has a key (nothing for one device, Decision 7), or the
   * list as a non-member reads it once the code to the account checked out (Start over's confirm lists the devices, A13).
   */
  async state(): Promise<DevicesState> {
    // the person looking again: syncing paused on the server's word tries again (A10)
    if (this.notProHeard) {
      this.notProHeard = false;
      this.refusedShareKey = null;
    }
    await this.refresh();
    // §4.7 item 1 (A6, G10): opening Devices is the one foreground look for joins (a member that slept through the mail,
    // or a first device without the Pro mailbox); a lone device asks nothing (Decision 7). Not waited for: a check under
    // way may be asking again while a code is fresh
    if (this.access?.pro && !this.local.stopped && (this.isMember() || (this.local.epoch === null && ((await this.host.pro.others?.().catch(() => null)) ?? 0) > 0))) void this.responder.check({ wait: false }).then(() => this.publish(), () => {});
    if (this.status === "paired" || this.status === "lapsed" || this.status === "setUpElsewhere" || this.status === "removed" || (this.status === "off" && this.stepUp())) {
      await this.serial(() => this.list()).catch(() => {});
      void this.records()
        ?.pull()
        .then(() => this.readNames())
        .then(() => this.publish(), () => {});
    }
    if (this.local.starting !== null) await this.serial(() => this.resumeStarting()).catch(() => {});
    void this.recoverCommit().catch(() => {});
    return this.publish();
  }

  /** a window opening (§4.7 item 7: the added notices, a code prompt): this Mac's standing as last published, no request */
  current(): DevicesState {
    return this.view();
  }

  /**
   * Start over's confirm (plan 348's code review, A15): the account's devices as the server lists them now, or why not
   * (unreachable, a code to the account first): the confirm opens only over a list read just now.
   */
  listNow(): Promise<DevicesState> {
    return this.serial(async () => {
      await this.settle();
      await this.list({ strict: true });
      return this.publish();
    });
  }

  /**
   * Reads `devices/list` without holding `serial()` across the network request (plan 551: a concurrent refusal on
   * `records/pull` can transition standing immediately rather than queuing behind a hanging list), defers response
   * metadata until origin is validated inside `serial()`, and distinguishes a stale origin from a settled or aborted
   * result so `catchUp()` never releases readiness for a newer session whose standing was not yet checked.
   */
  private async fetchList(): Promise<"settled" | "stale" | "aborted"> {
    const startAwayGen = this.awayGen;
    const interrupted = () => this.stopped || this.behind() || this.awayGen !== startAwayGen;
    if (interrupted()) return "aborted";
    if (!this.isMember()) return "settled";
    let heard: { meta: ShareMeta; route: ShareRoute | null } | null = null;
    const t = await this.transport((meta, route) => {
      heard = { meta, route };
    });
    if (interrupted()) return "aborted";
    if (!t) return this.isMember() ? "stale" : "settled";
    const origin = { access: t.access, epoch: this.local.epoch };
    if (!this.matchesOrigin(origin)) return "stale";
    const seq = ++this.listSeq;
    const body = this.local.devicesRev !== null && this.local.epoch !== null ? { since: this.local.devicesRev } : {};
    let res: ShareResult<DevicesListResponse>;
    try {
      res = await t.call("devices/list", body, devicesListResponse, { signal: this.stopCtl.signal });
    } catch (error) {
      if (this.stopped) return "aborted";
      throw error;
    }
    if (this.stopped) return "aborted";
    const terminalEpoch =
      origin.epoch !== null &&
      res.ok &&
      res.value.epoch > origin.epoch &&
      !this.isStartingEpoch(res.value.epoch);
    const terminalMember =
      (!res.ok &&
        (res.failure.kind === "signedOut" ||
          res.failure.kind === "gone" ||
          res.failure.kind === "badSignature" ||
          (res.failure.kind === "notMember" && !this.isStartingEpoch(res.failure.epoch)))) ||
      (res.ok && (!res.value.initialized || !res.value.member || terminalEpoch));
    // Always latch and apply origin-matched terminal refusals even if awayGen changed while the request was in flight,
    // so a subsequent offline foreground retry never settles with cached paired standing.
    if (terminalMember) {
      if (this.matchesOrigin(origin) && origin.epoch !== null) {
        this.latchRefusal("member", { access: origin.access, epoch: origin.epoch });
      }
      if (!res.ok && res.failure.kind === "signedOut") {
        if (this.access?.accountId === origin.access.accountId && this.access.session === origin.access.session) {
          await this.host.pro.shareSessionRefused(origin.access.session).catch(() => {});
          if (!this.stopped) await this.refresh();
          if (interrupted()) return "aborted";
          return this.isMember() ? "stale" : "settled";
        }
        return interrupted() ? "aborted" : "stale";
      }
      let outcome: "settled" | "stale" | "aborted" = "settled";
      await this.serial(async () => {
        if (this.stopped) {
          outcome = "aborted";
          return;
        }
        if (!this.matchesOrigin(origin)) {
          outcome = "stale";
          return;
        }
        if (!this.isMember()) {
          outcome = "settled";
          return;
        }
        if (!res.ok) {
          await this.applyList(res, {}, seq);
        } else if (!res.value.initialized) {
          await this.stopWith("gone");
        } else if (!res.value.member) {
          await this.stopWith(this.notMemberWhy(res.value.epoch));
        } else if (this.local.epoch !== null && res.value.epoch > this.local.epoch && !this.isStartingEpoch(res.value.epoch)) {
          await this.stopWith("setUpElsewhere");
        }
      });
      if (interrupted()) return "aborted";
      return outcome;
    }
    if (interrupted()) return "aborted";
    let outcome: "settled" | "stale" | "aborted" = "settled";
    await this.serial(async () => {
      if (interrupted()) {
        outcome = "aborted";
        return;
      }
      if (!this.matchesOrigin(origin)) {
        outcome = "stale";
        return;
      }
      if (!this.isMember()) {
        outcome = "settled";
        return;
      }
      await this.applyList(res, {}, seq);
      if (heard && !interrupted() && this.matchesOrigin(origin)) {
        this.checkEpoch(heard.meta, heard.route, origin);
        this.records()?.noteSeq(heard.meta.seq);
      }
    });
    if (interrupted()) return "aborted";
    return outcome;
  }

  /** the account's devices and their names (from their sealed records); `strict`: a refusal is thrown, after what it says is done */
  private async list(o: { strict?: boolean } = {}): Promise<void> {
    if (this.stopped) return;
    const t = await this.ownTransport();
    const seq = ++this.listSeq;
    let res: ShareResult<DevicesListResponse>;
    try {
      res = await t.call("devices/list", this.local.devicesRev !== null && this.local.epoch !== null ? { since: this.local.devicesRev } : {}, devicesListResponse, { signal: this.stopCtl.signal });
    } catch (error) {
      if (this.stopped) return;
      throw error;
    }
    if (this.stopped) return;
    if (!res.ok && res.failure.kind === "signedOut") {
      if (this.access?.accountId === t.access.accountId && this.access.session === t.access.session) {
        this.latchRefusal("member");
        await this.host.pro.shareSessionRefused(t.access.session).catch(() => {});
        if (!this.stopped) await this.settle();
      }
      if (o.strict) throw shareError(res.failure);
      return;
    }
    await this.applyList(res, o, seq);
  }

  private async applyList(res: ShareResult<DevicesListResponse>, o: { strict?: boolean }, seq: number): Promise<void> {
    if (this.stopped) return;
    if (!res.ok) {
      if (res.failure.kind === "notMember" && this.isStartingEpoch(res.failure.epoch)) await this.resumeStarting();
      else if (res.failure.kind === "notMember" && this.local.paired && !this.local.stopped) await this.stopWith(this.notMemberWhy(res.failure.epoch));
      else if (res.failure.kind === "badSignature" && this.local.paired && !this.local.stopped) await this.stopWith("setUpElsewhere");
      else if (res.failure.kind === "gone") await this.stopWith("gone");
      // a Mac that isn't a member reads the list only once its code checks out: refused as not one, it's asked for the code
      if (o.strict) throw shareError(res.failure.kind === "notMember" && !this.local.paired ? { kind: "stepUp" } : res.failure);
      return;
    }
    const fresh = seq > this.listAcceptedSeq;
    if (fresh) {
      this.listAcceptedSeq = seq;
      this.listed = res.value;
      await this.noteAdded(res.value);
      if (this.stopped) return;
    }
    // no share object any more (deleted long after Pro ended): stopped for good, never "removed" (honored even for older responses)
    if (this.local.paired && !this.local.stopped && !res.value.initialized) await this.stopWith("gone");
    else if (this.local.paired && !this.local.stopped && !res.value.member) await this.stopWith(this.notMemberWhy(res.value.epoch));
    if (this.stopped || !fresh) return;
    // publish accepted list/notices even if optional name enrichment fails
    this.publish();
    await this.readNames().catch(() => {});
    if (!this.stopped) this.publish();
  }

  private async readNames(): Promise<void> {
    if (this.stopped || !this.acct) return;
    let after: string | null = null;
    for (;;) {
      if (this.stopped) return;
      const page = await this.host.store.syncRecords.listByKind(this.acct, DEVICE_KIND, after, 200);
      if (this.stopped) return;
      for (const r of page) {
        const v = r.deleted ? null : readDeviceRecord(r.value);
        if (v) this.names.set(r.key, v.name);
      }
      if (page.length < 200) break;
      after = page.at(-1)!.key;
    }
    const pending = this.local.pendingAdded;
    if (pending && this.acct && !this.stopped) {
      if (this.names.has(pending.installId)) {
        const rec = await this.host.store.syncRecords.get(this.acct, DEVICE_KIND, pending.installId);
        if (this.stopped) return;
        const v = readDeviceRecord(rec?.value ?? "null");
        if (v) this.names.set(pending.installId, v.name);
        if (this.local.pendingAdded?.installId === pending.installId) {
          if (this.pairing?.role === "opener") this.pairing = { ...this.pairing, phase: "added", added: v?.name ?? null };
          await this.saveLocal(this.acct, { ...this.local, pendingAdded: null });
        }
        if (!this.stopped) this.publish();
      } else if (pending.until <= this.host.now()) await this.saveLocal(this.acct, { ...this.local, pendingAdded: null });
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
    // a join refused for an older sign-in asks again now (the code review, A4, G3)
    await this.joiner.steppedUp().catch(() => false);
    return this.publish();
  }

  /** after a failed try: every other session of the account ends (step-up); a join this Mac couldn't confirm is dealt with (G12) */
  async signOutOthers(): Promise<{ ended: number }> {
    const t = await this.ownTransport();
    const res = await t.auth("/v1/auth/signout-others", {}, signOutOthersResponse);
    if (!res.ok) throw shareError(res.failure);
    if (this.suspected) {
      this.suspected = false;
      this.publish();
    }
    return res.value;
  }

  /** the person dismissed "Terno couldn't confirm" or "The code is showing on {device}" (G12) */
  dismissNotice(notice: "suspected" | "codeShownOn"): DevicesState {
    if (notice === "suspected") this.suspected = false;
    else this.codeShownOn = null;
    return this.publish();
  }

  // ───────────────────────────── joining by signing in (§4.7) ─────────────────────────────

  /** what the joining halves need from Devices, each bound to the account and session a join runs under (A2) */
  private joiningHost(): JoiningHost {
    const scopeOf = (a: ShareAccess | null): JoinScope | null => (a ? { accountId: a.accountId, email: a.email, installId: a.installId, session: a.session } : null);
    const live = (s: JoinScope) => {
      const a = this.access;
      return !this.stopped && !!a && this.acct === s.accountId && a.accountId === s.accountId && a.session === s.session;
    };
    const guard = (s: JoinScope) => {
      if (!live(s)) throw new Error("the account changed");
    };
    return {
      scope: () => scopeOf(this.access),
      live,
      transport: async (s) => {
        const a = this.access;
        if (!a || !live(s) || this.behind()) return null;
        return new ShareTransport(a, this.time, (meta, route) => this.checkEpoch(meta, route, { access: a }), () => this.host.now());
      },
      state: {
        get: (s, k) => this.host.store.syncRecords.state.get(s.accountId, k),
        set: async (s, k, v) => {
          guard(s);
          await this.host.store.syncRecords.state.set(s.accountId, [{ k, v }]);
        },
        keys: async (s, prefix) => [...(await this.host.store.syncRecords.state.all(s.accountId)).keys()].filter((k) => k.startsWith(prefix)),
      },
      secret: {
        get: async (name) => {
          const blob = await this.host.store.secrets.get(name);
          return blob ? this.host.secrets.open(name, blob, "other") : null;
        },
        put: async (name, value) => this.host.secrets.put(name, value, "other"),
        drop: async (name) => this.host.store.secrets.delete(name),
      },
      mailbox: (s) => this.host.joinMailbox?.(s.email) ?? Promise.resolve(null),
      preJoin: (s) => this.host.pro.preJoinFor?.(s.email) ?? Promise.resolve(null),
      keep: async (s, epoch, root) => {
        guard(s);
        return this.keyring.keep(s.accountId, epoch, root);
      },
      keys: (s, epoch) => this.keyring.keys(s.accountId, epoch),
      root: (s, epoch) => this.root(s.accountId, epoch),
      admitted: (s, epoch, keys) => this.serial(async () => (live(s) ? this.admittedWith(epoch, keys) : undefined)),
      memberEpoch: () => (this.isMember() ? this.local.epoch : null),
      localTime: (serverTime) => this.localTime(serverTime),
      sessionEnded: (s) => void this.host.pro.shareSessionRefused(s.session).catch(() => {}).then(() => this.refresh()).catch(() => {}),
      changed: () => void this.publish(),
      now: () => this.host.now(),
      log: (level, message, extra) => this.host.log(level, message, extra),
    };
  }

  /** the account this Mac was in is left: its joining halves and any pairing (under way or finished) go with it */
  private dropPairing(): void {
    this.forgetJoins();
    this.cancelOwnPairing();
    this.pairing = null;
  }

  /** the account or session changed, or this Mac signed out (A2): its joining halves stop, nothing of theirs carries over */
  private forgetJoins(): void {
    this.joiner.forget();
    this.responder.stop();
    this.codeShownOn = null;
    this.suspected = false;
    this.pairingJoin = null;
  }

  /**
   * §4.7 item 2: signed in (or started) with another device of the account signed in, and not a member with its key:
   * this Mac joins by itself. A join kept from before resumes whatever `others` says; so does a Mac whose account was set
   * up again elsewhere (G4: the cached `others` may be none from long before).
   */
  private async maybeJoin(): Promise<void> {
    if (this.stopped) return;
    const access = this.access;
    if (!access || !access.pro || this.local.stopped === "gone") return;
    const member = this.local.epoch !== null && (await this.keyring.keys(access.accountId, this.local.epoch)) !== null && this.status === "paired";
    if (this.stopped) return;
    if (this.rejoins()) return this.rejoin();
    const others = member ? 0 : ((await this.host.pro.others?.()) ?? 0);
    if (this.stopped) return;
    await this.joiner.wake({ fresh: !member && others > 0 });
  }

  /**
   * The account's first device, for a mailbox join whose request it read (item 4): `R` made and kept before the call,
   * the account set up with this Mac its only member; then its families are seeded (it's a member now, A4) before it
   * answers. False: it couldn't (already set up by another, refused). No step-up of its own (the code review, G2).
   */
  private bootstrapFor(s: JoinScope, view: JoinView, proof: Uint8Array): Promise<boolean> {
    return this.serial(async () => {
      const access = this.access;
      if (!access || access.accountId !== s.accountId || access.session !== s.session || this.local.epoch !== null) return this.local.epoch === 1 && access?.accountId === s.accountId;
      const acct = access.accountId;
      const keys = (await this.keyring.keys(acct, 1)) ?? (await this.keyring.create(acct, 1));
      const t = await this.ownTransport();
      const body = { joinId: view.joinId, proof: toBase64Url(proof), verifyKey: toBase64Url(keys.verifyKey) };
      bootstrapRequest.parse(body);
      const res = await t.call("bootstrap", body, shareMeta, { sign: { keys, epoch: 1, route: "bootstrap" } });
      if (!res.ok) {
        // another device set the account up first: this R was never registered
        if (res.failure.kind === "alreadyInitialized") await this.keyring.drop(acct, 1, this.stopCtl.signal);
        return false;
      }
      if (this.stopped || this.acct !== acct) return false;
      this.clearRefusalLatch();
      this.invalidateList();
      await this.saveLocal(acct, { ...this.local, epoch: 1, paired: true, stopped: null, switches: { shareAiWork: true, syncSettings: true }, devicesRev: res.value.devicesRev ?? 0 });
      if (this.stopped) return false;
      await this.keyring.forget(acct, 1, this.stopCtl.signal);
      await this.settle();
      // §5.4: its families seeded now, before the new device's first join reads them
      const engine = this.records();
      if (engine) for (const family of this.host.registry.families().keys()) await engine.seed(family, "local").catch(() => "failed");
      await this.writeOwnRecord(access, 1, keys).catch(() => {});
      // its name is up before it answers, so the new device's first pull names it
      await this.records()?.settled().catch(() => {});
      return true;
    });
  }

  /**
   * N was admitted (its join/done landed): the engine, its own record and its first join; the list's baseline is its own
   * admission. Run again after a quit between it and the join's state going (A15): already this epoch's member, it only
   * makes sure the engine runs.
   */
  private async admittedWith(epoch: number, keys: ShareKeys): Promise<void> {
    const access = this.access;
    if (!access) return;
    if (this.local.epoch === epoch && this.local.paired && !this.local.stopped) {
      await this.settle();
      return;
    }
    await this.startJoined(access, epoch, keys);
    await this.list().catch(() => {});
  }

  /**
   * §4.7 item 7 (A5, G1; the code review, A1): each device the root was handed to since the last event acknowledged
   * here, from the server's own events (a device that publishes nothing, takes the root and stops, or joins and unpairs,
   * is still announced). With no baseline yet (a member's first list), it's this Mac's own latest admission: a device
   * added between that and its first look is announced, none from before it.
   */
  private async noteAdded(listed: DevicesListResponse): Promise<void> {
    const acct = this.acct;
    const self = this.access?.installId;
    if (!acct || !listed.member || !listed.added) return;
    const own = listed.added.filter((e) => e.installId === self).at(-1)?.rev;
    const since = this.local.devicesRev ?? own ?? listed.devicesRev ?? 0;
    const shown = new Set(this.local.added.map((a) => a.installId));
    const fresh: Local["added"] = [];
    for (const e of listed.added) {
      if (e.rev <= since || e.installId === self || shown.has(e.installId)) continue;
      shown.add(e.installId);
      fresh.push({ installId: e.installId, at: e.at });
    }
    const rev = Math.max(since, listed.devicesRev ?? 0, ...listed.added.map((e) => e.rev));
    if (fresh.length === 0 && rev === this.local.devicesRev) return;
    await this.saveLocal(acct, { ...this.local, devicesRev: rev, added: [...this.local.added, ...fresh] });
  }

  /** the person dismissed "{device} was added" */
  dismissAdded(installId: string): Promise<DevicesState> {
    return this.serial(async () => {
      await this.noticeDealtWith(installId);
      return this.publish();
    });
  }

  /** "{device} was added" goes once the person dismissed it or removed that device here (Not you? then Remove, the staging run) */
  private async noticeDealtWith(installId: string): Promise<void> {
    if (this.acct && this.local.added.some((a) => a.installId === installId)) await this.saveLocal(this.acct, { ...this.local, added: this.local.added.filter((a) => a.installId !== installId) });
  }

  /**
   * A code-mode join heard (§4.7 item 5): a member whose window is in front opens its pairing and shows the code in a
   * prompt; the account's first device opens the bootstrap's. Another member showing it already: said, with Show code
   * here. Nothing while this Mac shows a code already.
   */
  private async codeJoinHeard(view: JoinView): Promise<void> {
    // a code showing, a pairing under way, or a failed try still said (its warning isn't replaced by a new code until the
    // person's Done); one committed and waiting for its device's record shows none
    // a verified join takes the place of a sign-in code still only showing (the server lets its open do so: the Codex review, 7)
    const yields = this.pairing?.role === "opener" && this.pairing.phase === "showing" && !!this.pairing.signIn && !view.pre && this.pairingJoin !== view.joinId;
    const busy = !yields && this.pairing?.role === "opener" && (this.pairing.phase === "showing" || this.pairing.phase === "entering" || this.pairing.phase === "adding" || this.pairing.phase === "failed");
    // another device shows this join's code already: said here until that pairing ends, not asked again on every knock
    const shownElsewhere = this.codeShownOn?.joinId === view.joinId && this.codeShownOn.until > this.host.now();
    if (this.opening || busy) return;
    // when it asked (a server from before `askedAt`: its `until` less a day), and a pre-session join's code signs it in
    const tag: JoinTag = { asked: view.askedAt ?? view.until - JOIN_TTL_MS, ...(view.pre ? { signIn: true as const } : {}) };
    // the owner, 2026-12-08: the code on every device. One in the background, or one another device beat to it, shows the
    // code that device opened (sealed under the epoch's key, read from the object), not a code of its own
    if (shownElsewhere || !this.host.inFront?.()) return void this.viewCodeSoon(view.joinId, tag);
    // one open at a time: a second knock meanwhile would replace the code just shown
    this.opening = true;
    try {
      // when it asked: the prompt says so, to tell one join from another (the staging run)
      await this.openFor(view.joinId, tag).catch(() => {});
    } finally {
      this.opening = false;
    }
  }

  private opening = false;

  /** the code a person closed here, shown for another device's pairing: not shown again for that join */
  private closedCode: string | null = null;

  private static codeAd = (pairingId: string, epoch: number) => ({ key: new TextEncoder().encode(`terno/pair-code/${pairingId}`), epoch });

  /** the opener leaves its code sealed for the account's other members (the object can't read it) */
  private async shareCode(t: ShareTransport, keys: ShareKeys, epoch: number, pairingId: string, code: string): Promise<void> {
    const sealed = await sealAnswer(keys.kSeal, DevicesService.codeAd(pairingId, epoch), new TextEncoder().encode(code));
    await t.call("pair/code", { pairingId, sealed: toBase64Url(sealed) }, shareMeta);
  }

  /**
   * The owner, 2026-12-08 ("the code should have been on all devices that had the pro account"): a member that didn't
   * open the pairing shows the code the opener left, now and twice more (it may not have left it yet), at most 15 s.
   */
  private async viewCodeSoon(joinId: string, tag: JoinTag = {}): Promise<void> {
    for (const wait of [0, 2_000, 6_000]) {
      if (wait) await new Promise((r) => setTimeout(r, wait));
      if ((this.pairing && !this.pairing.shared) || this.closedCode === joinId) return;
      if (await this.viewCode(joinId, tag).catch(() => false)) return;
    }
  }

  private viewCode(joinId: string, tag: JoinTag): Promise<boolean> {
    return this.serial(async () => {
      if (!this.isMember() || !this.access || (this.pairing && !this.pairing.shared)) return false;
      const epoch = this.local.epoch!;
      const keys = await this.keyring.keys(this.access.accountId, epoch);
      if (!keys) return false;
      const t = await this.ownTransport();
      const res = await t.call("pair/code", { joinId }, pairCodeResponse);
      if (!res.ok || !res.value.sealed || !res.value.pairingId || res.value.until === undefined) return false;
      const plain = await openAnswer(keys.kSeal, DevicesService.codeAd(res.value.pairingId, epoch), fromBase64Url(res.value.sealed)!);
      if (!plain) return false;
      const code = new TextDecoder().decode(plain);
      if (!PAIR_CODE_RE.test(code) || (this.pairing && !this.pairing.shared)) return false;
      this.pairing = { role: "opener", phase: "showing", code, until: res.value.until, added: null, failure: null, shared: true, ...tag };
      this.pairingJoin = joinId;
      this.codeShownOn = null;
      this.publish();
      return true;
    });
  }

  /** "Show code here": this Mac takes over showing the code for the join another device shows it for */
  showCodeHere(): Promise<DevicesState> {
    const shown = this.codeShownOn;
    if (!shown) return Promise.resolve(this.publish());
    return this.openFor(shown.joinId, { takeOver: true, ...tagOf(shown) });
  }

  /**
   * Opens the pairing for a code-mode join and shows its code; the steps and the commit go on in the background. The
   * first time (no epoch here) it's the bootstrap's, set up only at the commit (§4.7 item 4); each family is then seeded
   * by whichever device pushes it first (A4).
   */
  private openFor(joinId: string, o: { takeOver?: boolean } & JoinTag): Promise<DevicesState> {
    return this.serial(async () => {
      await this.settle();
      if (this.status !== "off" && this.status !== "paired") throw new RpcError("BAD_REQUEST", L(this.status === "notPro" || this.status === "lapsed" ? "errors.devices.needsPro" : this.status === "signedOut" ? "errors.cloud.notSignedIn" : "errors.devices.stopped"));
      this.cancelOwnPairing();
      const access = this.access!;
      const acct = access.accountId;
      const t = await this.ownTransport();
      const bootstrap = this.local.epoch === null;
      const epoch = this.local.epoch ?? 1;
      const keys = (await this.keyring.keys(acct, epoch)) ?? (bootstrap ? await this.keyring.create(acct, epoch) : null);
      if (!keys) throw new RpcError("BAD_REQUEST", L("errors.devices.stopped"));
      const abort = new AbortController();
      const flow = new OpenerPairing({
        transport: t,
        accountId: acct,
        epoch,
        keys,
        bootstrap,
        joinId,
        ...(o.takeOver ? { takeOver: true } : {}),
        root: () => this.root(acct, epoch),
        joined: () => this.pairingStep({ phase: "entering" }),
        beforeCommit: async () => {
          this.pairingStep({ phase: "adding", code: null });
          return true;
        },
        committing: async (installN, body) => {
          if (this.acct === acct) await this.saveLocal(acct, { ...this.local, pendingCommit: { installId: installN, epoch, body, until: this.host.now() + PENDING_ADDED_MS } });
        },
        now: () => this.serverNow(),
        signal: abort.signal,
      });
      try {
        await flow.open();
      } catch (error) {
        const share = error instanceof PairingFailed ? error.share : undefined;
        if (share?.kind === "pairingBusy" && share.opener) {
          this.codeShownOn = { joinId, installId: share.opener, until: share.until !== null ? this.localTime(share.until) : this.host.now() + PAIR_TTL_MS, ...tagOf(o) };
          // the same code here, as soon as that device has left it
          if (!o.takeOver) void this.viewCodeSoon(joinId, tagOf(o));
          return this.publish();
        }
        if (share?.kind === "alreadyInitialized") await this.keyring.drop(acct, epoch);
        throw share ? shareError(share) : error;
      }
      this.codeShownOn = null;
      this.pairingAbort = abort;
      this.pairingCancel = () => flow.cancel();
      this.pairingJoin = joinId;
      this.pairing = { role: "opener", phase: "showing", code: flow.code, until: flow.until, added: null, failure: null, ...tagOf(o) };
      // the code on every other device: sealed under the epoch's key for them (none before the account is set up)
      if (!bootstrap) void this.shareCode(t, keys, epoch, flow.pairingId, flow.code).catch(() => {});
      void flow.run().then(
        (installN) => this.committed(abort, access, epoch, keys, installN),
        (error: unknown) => this.pairingFailed(abort, error),
      );
      return this.publish();
    });
  }

  /** the join the code shown here serves ("That's not me" ends it) */
  private pairingJoin: string | null = null;

  /** "That's not me" on the code prompt: the pairing and its join end (signed), and Sign out all other devices is offered */
  async notMe(): Promise<DevicesState> {
    const joinId = this.pairingJoin;
    this.cancelPairing();
    const access = this.access;
    const epoch = this.local.epoch;
    const keys = access && epoch !== null ? await this.keyring.keys(access.accountId, epoch) : null;
    if (joinId && keys && epoch !== null) {
      const t = await this.ownTransport();
      await t.call("join/cancel", { joinId, epoch, suspect: true }, shareMeta, { sign: { keys, epoch, route: "join/cancel" } });
    }
    this.pairingJoin = null;
    return this.publish();
  }

  /** N: "Use a code instead" (§4.7 item 5) */
  async useCode(): Promise<DevicesState> {
    await this.joiner.useCode();
    return this.publish();
  }

  /** N: "Try again" after its join ran out */
  async joinAgain(): Promise<DevicesState> {
    await this.joiner.again();
    return this.publish();
  }

  private async committed(abort: AbortController, access: ShareAccess, epoch: number, keys: ShareKeys, installN: string): Promise<void> {
    // the server took the commit: this Mac is paired whatever happens to the window meanwhile
    await this.serial(() => this.landed(access, epoch, keys, installN));
    if (abort.signal.aborted) return;
    this.pairingStep({ phase: "waiting" });
    // §4.3 step 6: "Added" once N's sealed record appears; given up after a minute (Devices opening looks again)
    const until = this.host.now() + ADDED_WAIT_MS;
    let poll = ADDED_POLL_FIRST_MS;
    while (!abort.signal.aborted && this.local.pendingAdded?.installId === installN && this.host.now() < until) {
      await this.pullDevices(access, epoch, keys);
      if (this.local.pendingAdded?.installId !== installN) break;
      await new Promise((resolve) => setTimeout(resolve, poll));
      poll = Math.min(ADDED_POLL_MS, poll * 2);
    }
    // "Added" stands over a list that has it: the server's list again, as the joiner reads it once it's in
    if (this.local.pendingAdded?.installId !== installN) await this.serial(() => this.list()).then(() => this.publish(), () => {});
    this.pairingDone(abort);
  }

  /** a commit the server took: this Mac is paired with the device it added (the first time, with both switches on) */
  private async landed(access: ShareAccess, epoch: number, keys: ShareKeys, installN: string): Promise<void> {
    const acct = access.accountId;
    if (this.stopped || this.acct !== acct) return;
    this.clearRefusalLatch();
    this.invalidateList();
    const first = !this.local.paired;
    await this.saveLocal(acct, { ...this.local, epoch, paired: true, stopped: null, pendingCommit: null, switches: first ? { shareAiWork: true, syncSettings: true } : this.local.switches, pendingAdded: { installId: installN, until: this.host.now() + PENDING_ADDED_MS } });
    if (this.stopped) return;
    await this.settle();
    if (this.stopped) return;
    // this Mac's own name, once it shares the account with another device
    await this.writeOwnRecord(access, epoch, keys);
  }

  /** the new device's record: the running engine's pull, or (syncing off here, G12) the device records alone */
  private async pullDevices(access: ShareAccess, epoch: number, keys: ShareKeys): Promise<void> {
    if (this.stopped) return;
    const running = this.records();
    if (running) {
      await running.pull();
      return;
    }
    const engine = this.makeEngine(access, epoch, keys);
    this.liveEngines.add(engine);
    try {
      await engine.pullDevices();
    } finally {
      this.liveEngines.delete(engine);
      engine.stop();
    }
  }

  /**
   * A12: a commit sent whose answer never came (lost, or a quit): the same signed request again (the object takes a
   * repeat as a success); a pairing the server has ended is looked for by the new device's own record instead.
   */
  private async recoverCommit(): Promise<void> {
    if (this.stopped) return;
    const pending = this.local.pendingCommit;
    const access = this.access;
    if (!pending || !access || access.accountId !== this.acct) return;
    const acct = access.accountId;
    const keys = await this.keyring.keys(acct, pending.epoch);
    if (this.stopped) return;
    const forget = () => this.serial(async () => (!this.stopped && this.local.pendingCommit === pending ? this.saveLocal(acct, { ...this.local, pendingCommit: null }) : undefined));
    if (!keys) return forget();
    const t = await this.transport((meta, route, trAccess) => this.checkEpoch(meta, route, { access: trAccess }));
    if (this.stopped || !t) return;
    let res: ShareResult<{}>;
    try {
      res = await sendCommit(t, keys, pending.epoch, pending.body, this.stopCtl.signal);
    } catch (error) {
      if (this.stopped) return;
      throw error;
    }
    if (this.stopped) return;
    if (!res.ok && res.failure.kind === "signedOut") {
      if (this.access?.accountId === t.access.accountId && this.access.session === t.access.session) {
        this.latchRefusal("member");
        await this.host.pro.shareSessionRefused(t.access.session).catch(() => {});
        if (!this.stopped) await this.refresh();
      }
      return;
    }
    let took = res.ok;
    if (!res.ok && res.failure.kind === "unreachable") return;
    if (!took) {
      await this.pullDevices(access, pending.epoch, keys);
      if (this.stopped) return;
      took = !!(await this.host.store.syncRecords.get(acct, DEVICE_KIND, pending.installId));
      if (this.stopped) return;
    }
    if (took) await this.serial(async () => (!this.stopped && this.local.pendingCommit === pending ? this.landed(access, pending.epoch, keys, pending.installId) : undefined));
    else if (pending.until <= this.host.now()) await forget();
  }

  private async writeOwnRecord(access: ShareAccess, epoch: number, keys: ShareKeys): Promise<void> {
    if (await this.host.store.syncRecords.get(access.accountId, DEVICE_KIND, access.installId)) return;
    const name = { value: { name: this.host.deviceName(), addedAt: this.host.now() } };
    const running = this.records();
    if (running) return running.writeLocal(DEVICE_KIND, access.installId, name);
    // the switch is off here: the record still goes, once, and alone (plan 348's code review, A2)
    await this.sendOnce(access, epoch, keys, name);
  }

  /** this Mac's name sent alone by an engine of its own, nothing else of what's queued with it (A2) */
  private async sendOnce(access: ShareAccess, epoch: number, keys: ShareKeys, name: { value: unknown }): Promise<void> {
    if (this.stopped) return;
    const once = this.makeEngine(access, epoch, keys);
    this.liveEngines.add(once);
    try {
      await once.sendOnly(DEVICE_KIND, access.installId, name);
    } finally {
      this.liveEngines.delete(once);
      once.stop();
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
    // another device's code, closed here: not shown again for that join
    if (this.pairing?.shared) this.closedCode = this.pairingJoin;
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

  /**
   * The code from the other device, for this Mac's code-mode join (§4.7 item 5): it joins, keeps `R`, writes its own
   * record and takes the account's settings.
   */
  async enterCode(code: string): Promise<DevicesState> {
    const release = this.joiner.typed();
    try {
      return await this.typeCode(code);
    } finally {
      release();
    }
  }

  private async typeCode(code: string): Promise<DevicesState> {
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
      const joinId = this.joiner.current()?.mode === "code" ? this.joiner.current()!.joinId : undefined;
      committed = await joinPairing(code, { transport: await this.ownTransport(), accountId: acct, bound, now: () => this.serverNow(), signal: abort.signal, ...(joinId ? { joinId } : {}) });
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
    await this.joiner.committed();
    this.pairing = { role: "joiner", phase: "added", code: null, until: null, added: this.host.deviceName(), failure: null };
    await this.list().catch(() => {});
    return this.publish();
  }

  /**
   * Plan 320, the one-code design (A): this Mac has none of the Pro account's mailboxes and no session; the person sent a
   * code to that account's address and types the 8 digits another of its devices shows. The pairing runs by the install
   * credential for the code join asked with that code; the member's commit admits this Mac, `R` and its standing are kept
   * here first, then the session the commit's grant gives (again after a restart), then it settles as a member and its
   * record goes up.
   */
  async signInWithCode(code: string): Promise<DevicesState> {
    const pro = this.host.pro;
    const intent = await pro.deviceIntent?.();
    if (!intent || !pro.deviceCommitted || !pro.deviceSession) throw new RpcError("BAD_REQUEST", L("errors.cloud.sendFirst"));
    this.cancelOwnPairing();
    const abort = new AbortController();
    this.pairingAbort = abort;
    this.pairing = { role: "joiner", phase: "joining", code: null, until: null, added: null, failure: null };
    this.publish();
    const transport = new DeviceTransport(intent.client, intent.install, intent.email, intent.joinId, this.time, () => this.host.now());
    let committed: { epoch: number; root: Uint8Array; accountId: string };
    try {
      const bound = (cancel: () => Promise<void>) => {
        if (this.pairingAbort === abort) this.pairingCancel = cancel;
      };
      committed = await joinPairing(code, { transport, joinId: intent.joinId, nN: intent.nN, bound, now: () => this.serverNow(), signal: abort.signal });
    } catch (error) {
      if (abort.signal.aborted) return this.publish();
      this.pairingFailed(abort, error);
      throw pairingError(error);
    }
    const acct = committed.accountId;
    try {
      // the account first (a quit after it still asks for the session at start, the Codex review, 9), only for the join
      // this pairing was for (another send meanwhile: nothing is kept, the Codex review, 5); then the key and this Mac's
      // standing, so it settles as a member once the session comes
      if (!(await pro.deviceCommitted(intent.joinId, acct))) throw new Error("replaced");
      await this.serial(async () => {
        if (this.stopped) return;
        this.clearRefusalLatch();
        this.invalidateList();
        await this.keyring.keep(acct, committed.epoch, committed.root);
        if (this.stopped) return;
        await this.saveLocal(acct, { ...NO_LOCAL, epoch: committed.epoch, paired: true, switches: { shareAiWork: true, syncSettings: true } });
        if (this.stopped) return;
        await this.keyring.forget(acct, committed.epoch, this.stopCtl.signal);
      });
    } catch (error) {
      this.host.log("warn", "a device couldn't keep its key", error instanceof Error ? error.name : error);
      this.pairingFailed(abort, new PairingFailed("notAdded"));
      throw new RpcError("UNAVAILABLE", L("errors.devices.notAdded"));
    } finally {
      committed.root.fill(0);
    }
    try {
      await pro.deviceSession();
    } catch (error) {
      // admitted, the key kept: the session is asked for again at the next start
      this.pairingFailed(abort, new PairingFailed("unreachable"));
      throw error;
    }
    this.pairingDone(abort);
    await this.refresh();
    this.pairing = { role: "joiner", phase: "added", code: null, until: null, added: this.host.deviceName(), failure: null };
    await this.list().catch(() => {});
    return this.publish();
  }

  private async joined(access: ShareAccess, epoch: number, root: Uint8Array): Promise<void> {
    // the key first: nothing else happens unless it's kept
    const keys = await this.keyring.keep(access.accountId, epoch, root);
    await this.startJoined(access, epoch, keys);
  }

  private async startJoined(access: ShareAccess, epoch: number, keys: ShareKeys): Promise<void> {
    if (this.stopped) return;
    const acct = access.accountId;
    const previous = this.local.epoch;
    this.stopEngine();
    const engine = this.makeEngine(access, epoch, keys);
    this.liveEngines.add(engine);
    try {
      // a Mac that held another epoch's records pulls from the start and sends what the new one lacks (§4.4); kept before
      // the move, so a quit between never leaves the old epoch's cursors on the new one
      if (previous !== null && previous !== epoch) await engine.rejoin();
      if (this.stopped) return;
      this.clearRefusalLatch();
      this.invalidateList();
      await this.saveLocal(acct, { ...NO_LOCAL, epoch, paired: true, switches: { shareAiWork: true, syncSettings: true } });
      if (this.stopped) return;
      await this.keyring.forget(acct, epoch, this.stopCtl.signal);
      if (this.stopped) return;
      this.engine = engine;
    } finally {
      this.liveEngines.delete(engine);
      if (this.engine !== engine) engine.stop();
    }
    await engine.writeLocal(DEVICE_KIND, access.installId, { value: { name: this.host.deviceName(), addedAt: this.host.now() } });
    if (this.stopped || engine.stopped) return;
    await engine.start();
    if (this.stopped || engine.stopped) return;
    await this.startCalendar();
    if (this.stopped || engine.stopped) return;
    this.become("paired");
  }

  // ───────────────────────────── switches, restore ─────────────────────────────

  setSwitch(name: keyof Switches, on: boolean): Promise<DevicesState> {
    return this.serial(async () => {
      if (!this.acct) throw new RpcError("BAD_REQUEST", L("errors.cloud.notSignedIn"));
      if (this.local.switches[name] === on) return this.view();
      // plan 321 §5: leaving sync releases this Mac's forward homes while it can still sign
      if (name === "syncSettings" && !on) await this.host.leavingSync?.().catch(() => {});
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

  /**
   * Remove another device (step-up); `lostOrStolen` also starts a new epoch with this Mac alone (§4.4). A security
   * action: also while Pro has ended here, as the server allows (A11); the new epoch's upload then waits for Pro.
   */
  remove(installId: string, lostOrStolen: boolean): Promise<DevicesState> {
    return this.serial(async () => {
      await this.settle();
      const access = this.access;
      if (!access || this.local.epoch === null || (this.status !== "paired" && this.status !== "lapsed")) throw new RpcError("BAD_REQUEST", L("errors.devices.addThisFirst"));
      if (installId === access.installId) throw new RpcError("BAD_REQUEST", L("errors.devices.notThisOne"));
      const t = await this.ownTransport();
      if (!lostOrStolen) {
        const res = await t.call("devices/remove", { installId }, devicesRemoveResponse);
        if (!res.ok) throw shareError(res.failure);
        this.invalidateList();
        await this.list().catch(() => {});
        await this.noticeDealtWith(installId);
        return this.publish();
      }
      const epoch = this.local.epoch;
      await this.newEpoch(access, epoch, epoch + 1, (body, sign) => t.call("devices/remove", { installId, lostOrStolen: body }, devicesRemoveResponse, { sign: { ...sign, route: "devices/remove" } }));
      await this.noticeDealtWith(installId);
      return this.publish();
    });
  }

  /** Start over: a new epoch with this Mac alone, a member's or a non-member's with step-up (§4.4), with or without Pro here (A11). */
  startOver(): Promise<DevicesState> {
    return this.serial(async () => {
      await this.settle();
      const access = this.access;
      if (!access) throw new RpcError("BAD_REQUEST", L("errors.cloud.notSignedIn"));
      const t = await this.ownTransport();
      // the server's epoch, so the new one is the next: from the list, or a non-member's refusal of it without step-up
      // (start-over itself then asks for the step-up)
      const seq = ++this.listSeq;
      const listed = await t.call("devices/list", {}, devicesListResponse);
      let server: number;
      if (listed.ok) {
        if (seq > this.listAcceptedSeq) {
          this.listAcceptedSeq = seq;
          this.listed = listed.value;
        }
        server = listed.value.epoch;
      } else if (listed.failure.kind === "notMember" && listed.failure.epoch !== null) server = listed.failure.epoch;
      else throw shareError(listed.failure);
      const current = Math.max(server, this.local.epoch ?? 0);
      await this.newEpoch(access, this.local.epoch, current + 1, (body, sign) => t.call("start-over", body, startOverResponse, { sign: { ...sign, route: "start-over" } }));
      return this.publish();
    });
  }

  /**
   * An epoch this Mac starts: its `R` made and stored first (kept on a refusal, so a retry sends the same verify key),
   * and that it's starting one kept before the request (A1: a quit after the server took it finishes on the next start);
   * the homes it can map re-keyed in the same request, signed under the new key (proof this Mac holds it, the
   * post-quantum review's A4); then the move (`moveTo`).
   */
  private async newEpoch(
    access: ShareAccess,
    from: number | null,
    epoch: number,
    send: (body: { epoch: number; verifyKey: string; homes?: { from: string; to: string }[] }, sign: { keys: ShareKeys; epoch: number }) => Promise<{ ok: true } | { ok: false; failure: ShareFailure }>,
  ): Promise<void> {
    const acct = access.accountId;
    const old = from !== null ? await this.keyring.keys(acct, from) : null;
    const keys = (await this.keyring.keys(acct, epoch)) ?? (await this.keyring.create(acct, epoch));
    const held = await this.host.heldAccounts();
    const homes = old ? [...new Map(held.map((a) => [toBase64Url(addressToken(old.kIndex, a.email)), toBase64Url(addressToken(keys.kIndex, a.email))])).entries()].map(([from, to]) => ({ from, to })) : [];
    await this.saveLocal(acct, { ...this.local, starting: epoch });
    const res = await send({ epoch, verifyKey: toBase64Url(keys.verifyKey), ...(homes.length ? { homes } : {}) }, { keys, epoch });
    if (!res.ok) {
      // no answer: the server may have taken it, and the next start (or Devices opening) finds out
      if (res.failure.kind !== "unreachable") await this.saveLocal(acct, { ...this.local, starting: null });
      throw shareError(res.failure);
    }
    await this.moveTo(access, epoch, keys);
    this.listed = null;
    await this.list().catch(() => {});
  }

  /**
   * This Mac moves to an epoch it started (the server took it): the upload it owes the epoch is kept first, then the
   * move, then the older keys go. The engine uploads each family before anything else and resumes after a quit or a
   * failure until all are acknowledged (A1); with syncing off here nothing is uploaded (G12), and without Pro the upload
   * waits for it (A11). This Mac's own name goes with the upload, or (syncing off here) alone: nothing queued before the
   * move goes up under the new epoch while syncing is off (plan 348's code review, A2).
   */
  private async moveTo(access: ShareAccess, epoch: number, keys: ShareKeys): Promise<void> {
    if (this.stopped) return;
    const acct = access.accountId;
    this.stopEngine();
    const switches = this.local.paired ? this.local.switches : { shareAiWork: true, syncSettings: true };
    const engine = this.makeEngine(access, epoch, keys);
    const name = { value: { name: this.host.deviceName(), addedAt: this.host.now() } };
    this.liveEngines.add(engine);
    try {
      await engine.beginEpoch(epoch, switches.syncSettings);
      if (this.stopped) return;
      this.clearRefusalLatch();
      this.invalidateList();
      // the notices' cursor and what's shown stay: a device that took the old epoch's root unseen is still announced (the
      // join simulation, the code review)
      await this.saveLocal(acct, { ...NO_LOCAL, epoch, paired: true, switches, devicesRev: this.local.devicesRev, added: this.local.added });
      if (this.stopped) return;
      await this.keyring.forget(acct, epoch, this.stopCtl.signal);
      if (this.stopped) return;
      if (switches.syncSettings || !access.pro) await engine.queueLocal(DEVICE_KIND, access.installId, name);
    } finally {
      this.liveEngines.delete(engine);
      engine.stop();
    }
    if (this.stopped) return;
    await this.settle();
    if (this.stopped) return;
    const running = this.records();
    if (running) await running.settled();
    else if (access.pro && !switches.syncSettings) await this.sendOnce(access, epoch, keys, name);
  }

  /** A1: an epoch this Mac asked to start before a quit: moved to if the server took it, forgotten if it didn't. */
  private async resumeStarting(): Promise<void> {
    if (this.stopped) return;
    const access = this.access;
    const epoch = this.local.starting;
    if (!access || epoch === null || access.accountId !== this.acct) return;
    const acct = access.accountId;
    const keys = await this.keyring.keys(acct, epoch);
    if (this.stopped) return;
    const t = keys ? await this.transport((meta, route, trAccess) => this.checkEpoch(meta, route, { access: trAccess })) : null;
    if (this.stopped || (keys && !t)) return;
    let res: ShareResult<DevicesListResponse> | null = null;
    if (t) {
      try {
        res = await t.call("devices/list", {}, devicesListResponse, { signal: this.stopCtl.signal });
      } catch (error) {
        if (this.stopped) return;
        throw error;
      }
    }
    if (this.stopped) return;
    if (res && !res.ok && res.failure.kind === "signedOut") {
      if (t && this.access?.accountId === t.access.accountId && this.access.session === t.access.session) {
        this.latchRefusal("member");
        await this.host.pro.shareSessionRefused(t.access.session).catch(() => {});
        // resumeStarting() runs inside serial(): settle directly instead of re-entering refresh()
        if (!this.stopped) await this.settle();
      }
      return;
    }
    if (res && !res.ok && res.failure.kind !== "notMember") return;
    if (keys && res?.ok && res.value.member && res.value.epoch === epoch) return this.moveTo(access, epoch, keys);
    // not taken: kept as it was (the `R` stays, so asking again sends the same verify key)
    await this.saveLocal(acct, { ...this.local, starting: null });
  }

  // ───────────────────────────── signing in and out ─────────────────────────────

  /** ProHost.onSignedIn */
  async signedIn(): Promise<void> {
    this.notProHeard = false;
    this.clearRefusalLatch();
    await this.refresh();
    // §4.7 item 2: another device of the account is signed in and this Mac isn't one of its devices: it joins
    await this.maybeJoin().catch(() => {});
  }

  /**
   * ProHost.beforeSigningOut (plan 371, Astra's review 5): while this Mac is still paired and signed in, what it shares
   * under the account it's leaving is taken back first (its scheduled sends made its own on the object).
   */
  async beforeLeaving(accountId: string): Promise<void> {
    if (this.acct === accountId) await this.host.leavingSync?.().catch(() => {});
  }

  /**
   * ProHost.onSigningOut, before Pro forgets the account (A5): this Mac notes it's leaving it, so a quit midway still
   * deletes its key and rows on the next start; a join under way ends while its session can still say so (A2).
   */
  async leaving(accountId: string): Promise<void> {
    await this.host.store.syncRecords.state.set(DEVICE_SCOPE, [{ k: `${LEAVING}${accountId}`, v: "1" }]);
    if (this.acct === accountId) {
      this.responder.stop();
      await this.joiner.leave().catch(() => {});
    }
  }

  /**
   * ProHost.onSignedOut (§3.5): this Mac leaves the Terno account (the server already unpaired it): its `R` for every
   * epoch goes before this returns, then its state, queue and mirror, in slices, resumed on the next start if a quit
   * cuts them short; another account's rows are never touched.
   */
  async signedOut(accountId: string): Promise<void> {
    await this.serial(async () => {
      await this.leaving(accountId);
      if (this.acct === accountId) {
        this.forgetJoins();
        this.cancelOwnPairing();
        this.pairing = null;
        this.stopEngine();
        this.clearRefusalLatch();
        this.invalidateList();
        this.acct = null;
        this.local = NO_LOCAL;
        this.listed = null;
        this.names.clear();
        this.stepUpUntil = null;
      }
      // its key goes with the account's: signed in again, a new one is made and kept before any handle is sent
      if (this.solo?.accountId === accountId) this.solo = null;
      await this.keyring.forget(accountId, undefined, this.stopCtl.signal);
      if (this.stopped) return;
      await this.settle();
    });
    // plan 321 §5: the server released this Mac's homes with its unpairing; their queues drop here
    await this.host.leavingSync?.().catch(() => {});
    void this.clearLeft().catch((error: unknown) => this.host.log("warn", "Devices couldn't clear an account it left", error instanceof Error ? error.name : error));
  }

  /** every account this Mac is leaving: its keys, then its rows in pages; its mark goes once they're gone */
  private clearLeft(): Promise<void> {
    return this.serial(async () => {
      if (this.stopped) return;
      const marks = [...(await this.host.store.syncRecords.state.all(DEVICE_SCOPE)).keys()].filter((k) => k.startsWith(LEAVING));
      for (const mark of marks) {
        if (this.stopped) return;
        const acct = mark.slice(LEAVING.length);
        await this.keyring.forget(acct, undefined, this.stopCtl.signal);
        if (this.stopped) return;
        // a join's secrets for the account (N's X-Wing seed, O's mailbox secret) go with its keys
        const prefixes = joinSecretPrefixes(acct);
        for (const name of await this.host.store.secrets.names()) {
          if (this.stopped) return;
          if (prefixes.some((p) => name.startsWith(p))) await this.host.store.secrets.delete(name);
        }
        if (this.stopped) return;
        await this.clearRows(acct);
        if (this.stopped) return;
        await this.host.store.syncRecords.state.set(DEVICE_SCOPE, [{ k: mark, v: null }]);
      }
    });
  }

  private async clearRows(acct: string): Promise<void> {
    // plan 475 stage 5: the calendar's records and what its sync keeps go with the account's
    for (const scope of [acct, calendarScope(acct), calendarMetaScope(acct)]) {
      for (;;) {
        if (this.stopped) return;
        const { more } = await this.host.store.syncRecords.clearAccount(scope, CLEAR_PAGE);
        if (!more || this.stopped) break;
        await this.host.yieldTurn();
      }
      if (this.stopped) return;
    }
  }

  /** the backend is stopping: no timer or request outlives it */
  stop(): void {
    this.stopped = true;
    this.stopCtl.abort();
    for (const engine of this.liveEngines) engine.stop();
    this.liveEngines.clear();
    this.phone?.close();
    this.cancelOwnPairing();
    this.stopEngine();
    this.joiner.stop();
    this.responder.stop();
  }

  /** the mail accounts' tokens this Mac pulls for (tests) */
  async holdsTokens(): Promise<string[]> {
    if (!this.acct || this.local.epoch === null) return [];
    const keys = await this.keyring.keys(this.acct, this.local.epoch);
    return keys ? (await this.host.heldAccounts()).map((a) => toBase64Url(holdsToken(keys.kIndex, a.kind, a.email))) : [];
  }
}

/** terminal refusals that revoke member-level access (including Clear AI data) */
function isMemberTerminal(failure: ShareFailure): boolean {
  return failure.kind === "gone" || failure.kind === "notMember" || failure.kind === "badSignature" || failure.kind === "signedOut";
}

/** a share refusal as the person reads it */
/** A4: a signal that holds while what it was taken under (a key) still does; another key, or none, aborts it */
class Revocable {
  private current: { key: string; controller: AbortController } | null = null;

  take(key: string): AbortSignal {
    this.check(key);
    this.current ??= { key, controller: new AbortController() };
    return this.current.controller.signal;
  }

  check(key: string | null): void {
    if (!this.current || this.current.key === key) return;
    this.current.controller.abort();
    this.current = null;
  }
}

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
    case "locked":
      // §4.7 item 8: a member's recovery lock holds a Start over from a device that isn't one (G14)
      return new RpcError("BAD_REQUEST", L("errors.devices.locked"), details);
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
    case "tooLarge":
      return new RpcError("BAD_REQUEST", L("errors.devices.tooLarge"), details);
    default:
      return new RpcError("UNAVAILABLE", L("errors.cloud.unreachable"), details);
  }
}
