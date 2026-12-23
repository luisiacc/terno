import { BackendCore, type AttentionHost, type BackendCoreOptions, type CloudSetup, type IconTransport, type SecretCipher } from "@terno/backend/portable";
import type { HostInfo, Transport } from "@terno/core/rpc";
import { openDatabaseWith, SqlMailStore, type SqliteDriver } from "@terno/db/portable";
import type { IncomingProcessor } from "@terno/mail/incoming-processing";
import type { ProviderRegistry } from "@terno/mail/portable";
import type { MailStore, Platform } from "@terno/store";
import { PHONE_SEARCH_MEMORY } from "@terno/store/instant";
import type { SignerPort } from "@terno/sync/ml-dsa-worker";

/**
 * What the phone's engine is, as the screens are told: IMAP and agents not yet, checks in the background (Stage 5), and
 * the browser's network policy (no DNS of its own to pin names with: only literal loopback hosts are local).
 */
export const MOBILE_HOST: HostInfo = { kind: "mobile", capabilities: { imap: false, agents: false, backgroundSync: true, network: "browser" } };

/** Plan 387: the phone does IMAP when its registry has the app's mail socket (a build from before the module doesn't) */
export const mobileHost = (imap: boolean): HostInfo => (imap ? { ...MOBILE_HOST, capabilities: { ...MOBILE_HOST.capabilities, imap: true } } : MOBILE_HOST);

/**
 * A slice of background work (an import, a rule's sweep) before it yields: the engine shares the JS thread with the
 * screens for now (plan 376, Perf), so a slice stays under a frame at 120 Hz's double (the web worker's is 20 ms).
 */
export const PHONE_SLICE_MS = 8;

export interface EngineOptions {
  driver: SqliteDriver;
  /** the database's absolute path */
  path: string;
  platform: Platform;
  cipher: () => Promise<SecretCipher>;
  providers: ProviderRegistry;
  /** plan 387: `providers` runs IMAP and SMTP (the native mail socket is there) */
  imap?: boolean;
  /** plan 445: how website icons are fetched (the native socket's checked connections); none, the phone has no website icons */
  iconTransport?: IconTransport | null;
  /** the build's own OAuth clients, the only ones a sign-in or refresh uses (plan 379 §5) */
  oauth?: Pick<BackendCoreOptions, "googleClients" | "microsoftClients">;
  /** opens a page in the system's browser; the backend offers sign-in only where the host can (plan 379 §4) */
  openExternal?: (url: string) => Promise<void>;
  version: string;
  /** Terno's Pro server and the keys its entitlements are signed with (plan 380 §1); none, nothing offers or reaches it */
  cloud?: CloudSetup;
  watchPhone?: BackendCoreOptions["watchPhone"];
  /** plan 540 stage 3: the notification extension's side of other devices' alerts, yours only */
  phoneNotices?: BackendCoreOptions["phoneNotices"];
  /** this phone as the Terno account's other devices list it (plan 320) */
  deviceName?: string;
  /** a new mailbox's first contents (the demo account), with the engine built but not started; true if it seeded */
  seed?: (store: MailStore, backend: BackendCore) => Promise<boolean>;
  /**
   * A mailbox to throw away and make again, asked before the seed: one whose first seed stopped part way (the app ended
   * mid-seed). It never started, so nothing of the person's is in it; `discard` removes its files, and the engine opens a
   * new one, once.
   */
  stale?: (store: MailStore) => Promise<boolean>;
  discard?: () => void;
  /**
   * The incoming processor (the mail's parse off this thread) for each backend built: a backend's stop closes its own,
   * and a stale mailbox's retry builds a second
   */
  incomingProcessor?: () => IncomingProcessor;
  /** where ML-DSA signs (the keyring makes it once a run): the app's worker runtime */
  signingWorker?: () => SignerPort;
  /** offer the offline demo model in Settings (the demo build) */
  demoAi?: boolean;
  log?: (level: "info" | "warn" | "error", message: string, extra?: unknown) => void;
  /**
   * Whether the app is on the screen (AppState's `active`), and each change, with how to stop listening. In front, the
   * engine counts the phone as a window in front (`sync.focus`, Neon's plan 380 review, 4: another device's join prompt
   * and the quick checks need it); back in front it wakes as after a Mac's sleep, since a timer waited out the suspension:
   * due reminders, sends and a look at the mail come at once.
   */
  screen?: {
    active(): boolean;
    /**
     * Plan 381 §8: launched in the background (iOS's refresh, a notification's action): the engine starts away. Not
     * merely "not active": a launch onto the screen may read "inactive" or "unknown" first, and would never be let back.
     */
    behind?(): boolean;
    listen(changed: (active: boolean) => void): () => void;
  };
  /**
   * Plan 381 §7: the device's network (expo-network), its state at start and each change. Offline, accounts say so at
   * once and nothing polls; a probe looks when it returns (plan 20). None: online, as before.
   */
  network?: { online(): Promise<boolean>; listen(changed: (online: boolean, routeChanged?: boolean) => void): () => void };
  /**
   * Plan 381 §4: notifications and the badge (yours only; the sample mail notifies nothing), for the mailbox's store (a
   * notification names its message through it). With it, catch-up is news: a cold launch's first pass says what came
   * since the last life, as a background check needs (§2).
   */
  attention?: (store: MailStore) => AttentionHost;
}

export interface Engine {
  backend: BackendCore;
  store: SqlMailStore;
  seeded: boolean;
  failed?: Promise<unknown>;
  online(): boolean;
  startMail(): Promise<void>;
  stop(): Promise<void>;
}

/** the screens' connection: one window, the phone's */
const PHONE_CLIENT = "phone";

/** Mailboxes an engine owns, by path: a second would run crash recovery under the first's sends (Astra's review of step 3, 3). */
const owned = new Set<string>();

/**
 * Plan 376 §4: the phone's one mailbox. It opens the database (migrating it), builds `BackendCore` for this host, waits
 * for it to be ready, seeds a new mailbox when asked, starts it and connects the screens' transport, whose calls made
 * while it opened are held for it (the memory transport holds them until the engine listens). It runs until the app
 * ends: iOS suspends it with the app, and nothing needs closing for that, since the database is in the app's own
 * container (iOS ends a suspended app over a lock only in a shared one, 0xdead10cc); coming back, it wakes.
 *
 * A start that fails closes the transport, so the screens' calls fail at once rather than wait out their timeouts, and a
 * retry starts on a new pair; `stop` detaches the screens and closes the transport before the backend stops.
 */
export async function startEngine(options: EngineOptions, transport: Transport): Promise<Engine> {
  if (owned.has(options.path)) throw new Error("This mailbox is already open");
  owned.add(options.path);
  const log = options.log ?? (() => {});
  const cipherReady = options.cipher();
  // awaited below; an open that fails first leaves it unawaited, never an unhandled rejection
  cipherReady.catch(() => {});
  let store: SqlMailStore | null = null;
  let backend: BackendCore | null = null;
  const screen = options.screen;
  /** plan 381 §8: launched behind (iOS's refresh, a notification's action) */
  const startedAway = screen?.behind?.() === true;
  /**
   * Listened to from the first moment, not once the engine is up: the app may come to the screen (or leave it) while the
   * mailbox opens, and that change is what the engine needs then (Astra's review, 8)
   */
  let started: BackendCore | null = null;
  let screenChangedEarly = false;
  let startDeferred: (() => Promise<void>) | null = null;
  let online = true;
  let onlineHeard: boolean | null = null;
  const stopWaking =
    screen?.listen((active) => {
      if (started) atScreen(started, active);
      else {
        screenChangedEarly = true;
        if (active && startDeferred) void startDeferred().catch((error: unknown) => log("warn", "mail startup failed", error));
      }
    }) ?? (() => {});
  const stopNetwork =
    options.network?.listen((next, routeChanged) => {
      if (!started) return void (onlineHeard = next);
      if (next === online) {
        if (next && routeChanged) started.networkChanged(true, "network");
        return;
      }
      online = next;
      started.networkChanged(next, next ? "online" : "offline");
    }) ?? (() => {});
  /** behind, the phone counts as away (model calls held); back in front it wakes as after a Mac's sleep */
  const atScreen = (b: BackendCore, active: boolean) => {
    if (active) b.away(false);
    b.windowFocus(PHONE_CLIENT, active);
    if (active) b.networkChanged(online, "wake");
    else b.away(true);
  };
  /** the database itself: the path is let go only once it's closed (Astra's plan 379 review) */
  let database: { readonly isOpen: boolean } | null = null;
  /** what was built goes: a backend stops its own work and closes the store; otherwise the store closes alone */
  const close = async () => {
    const built = backend;
    const opened = store;
    backend = null;
    store = null;
    await (built ? built.stop() : opened?.close())?.catch(() => {});
  };
  try {
    online = (await options.network?.online().catch(() => true)) ?? true;
    // a change heard while it was read is the newer word
    if (onlineHeard !== null) online = onlineHeard;
    for (let attempt = 0; ; attempt++) {
      const db = openDatabaseWith(options.driver, options.path, { uuid: () => options.platform.uuid() });
      database = db;
      try {
        store = new SqlMailStore(db, { instantSearch: { memory: PHONE_SEARCH_MEMORY }, platform: options.platform, log });
      } catch (error) {
        db.close();
        throw error;
      }
      backend = new BackendCore({
        store,
        platform: options.platform,
        version: options.version,
        cipher: await cipherReady,
        providers: options.providers,
        ...options.oauth,
        ...options.cloud,
        watchPhone: options.watchPhone,
        ...(options.phoneNotices ? { phoneNotices: options.phoneNotices } : {}),
        ...(options.deviceName ? { deviceName: options.deviceName } : {}),
        ...(options.openExternal ? { openExternal: options.openExternal } : {}),
        host: mobileHost(options.imap === true),
        iconTransport: options.iconTransport ?? null,
        sliceBudgetMs: PHONE_SLICE_MS,
        ...(options.attention ? { attention: options.attention(store), catchUpIsNews: true } : {}),
        // plan 381 §8: launched behind (a background refresh), model calls and Terno's server wait for the front
        ...(startedAway ? { away: true } : {}),
        online,
        demoAi: options.demoAi,
        ...(options.incomingProcessor ? { incomingProcessor: options.incomingProcessor() } : {}),
        ...(options.signingWorker ? { signingWorker: options.signingWorker } : {}),
        log,
      });
      // ready first: the seed writes through the backend's services (Astra's review of step 3, 6)
      await backend.ready;
      // Astra's review of step 4 (1): a first seed that stopped part way is made again from nothing
      if (options.stale && (await options.stale(store))) {
        if (attempt > 0 || !options.discard) throw new Error("This mailbox's first seed stopped part way, and making it again didn't help");
        log("warn", "the mailbox's first seed stopped part way: making it again");
        await close();
        options.discard();
        continue;
      }
      break;
    }
    const up = backend!;
    const seeded = (await options.seed?.(up.store, up)) ?? false;
    let stopping: Promise<void> | null = null;
    let disconnect: (() => void) | undefined;
    let starting: Promise<void> | undefined;
    const startMail = () => starting ??= (async () => {
      await up.start();
      if (stopping) return;
      disconnect = up.connect(transport, { clientId: PHONE_CLIENT, origin: "renderer" });
      started = up;
      if (screen && (screenChangedEarly || (startedAway && screen.active()))) atScreen(up, screen.active());
      else if (screen?.active()) up.windowFocus(PHONE_CLIENT, true);
      if (onlineHeard !== null && onlineHeard !== online) {
        online = onlineHeard;
        up.networkChanged(online, online ? "online" : "offline");
      }
    })();
    // A decision push opens only the local store. A refresh, an action or the screen starts mail once.
    let failed: Promise<unknown> | undefined;
    if (startedAway && options.watchPhone && !screen?.active()) {
      failed = new Promise((report) => {
        startDeferred = () => {
          const task = startMail();
          void task.catch(report);
          return task;
        };
      });
    }
    else await startMail();
    const opened = store!;
    const db = database!;
    const stop = () =>
      (stopping ??= (async () => {
        stopWaking();
        stopNetwork();
        disconnect?.();
        transport.close();
        try {
          await starting?.catch(() => {});
          await up.stop();
        } catch (error) {
          // a stop that failed part way still closes the database, so the mailbox can open again
          await opened.close().catch(() => {});
          throw error;
        } finally {
          // still open: never opened twice; the next open of it says so, with Try Again
          if (!db.isOpen) owned.delete(options.path);
        }
      })());
    return { backend: up, store: opened, seeded, stop, failed, online: () => started ? online : onlineHeard ?? online, startMail: startDeferred ?? startMail };
  } catch (error) {
    stopWaking();
    stopNetwork();
    transport.close();
    await close();
    owned.delete(options.path);
    throw error;
  }
}
