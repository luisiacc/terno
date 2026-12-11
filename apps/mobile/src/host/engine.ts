import { BackendCore, type SecretCipher } from "@terno/backend/portable";
import type { HostInfo, Transport } from "@terno/core/rpc";
import { openDatabaseWith, SqlMailStore, type SqliteDriver } from "@terno/db/portable";
import type { ProviderRegistry } from "@terno/mail/portable";
import type { MailStore, Platform } from "@terno/store";
import { PHONE_SEARCH_MEMORY } from "@terno/store/instant";

/**
 * What the phone's engine is, as the screens are told: IMAP and agents not yet, checks in the background (Stage 5), and
 * the browser's network policy (no DNS of its own to pin names with: only literal loopback hosts are local).
 */
export const MOBILE_HOST: HostInfo = { kind: "mobile", capabilities: { imap: false, agents: false, backgroundSync: true, network: "browser" } };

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
  version: string;
  /** a new mailbox's first contents (the demo account), with the engine built but not started; true if it seeded */
  seed?: (store: MailStore, backend: BackendCore) => Promise<boolean>;
  /** offer the offline demo model in Settings (the demo build) */
  demoAi?: boolean;
  log?: (level: "info" | "warn" | "error", message: string, extra?: unknown) => void;
}

export interface Engine {
  backend: BackendCore;
  store: SqlMailStore;
  seeded: boolean;
  stop(): Promise<void>;
}

/**
 * Plan 376 §4: the phone's one mailbox. It opens the database (migrating it), builds `BackendCore` for this host,
 * seeds a new mailbox when asked, starts it and connects the screens' transport, whose calls made while it opened are
 * held for it (the memory transport holds them until the engine listens). It runs until the app ends: iOS suspends it
 * with the app, and nothing needs closing for that, since the database is in the app's own container (iOS ends a
 * suspended app over a lock only in a shared one, 0xdead10cc).
 */
export async function startEngine(options: EngineOptions, transport: Transport): Promise<Engine> {
  const log = options.log ?? (() => {});
  const cipherReady = options.cipher();
  // awaited below; an open that fails first leaves it unawaited, never an unhandled rejection
  cipherReady.catch(() => {});
  const db = openDatabaseWith(options.driver, options.path, { uuid: () => options.platform.uuid() });
  let store: SqlMailStore;
  try {
    store = new SqlMailStore(db, { instantSearch: { memory: PHONE_SEARCH_MEMORY }, platform: options.platform, log });
  } catch (error) {
    db.close();
    throw error;
  }
  let backend: BackendCore | null = null;
  try {
    backend = new BackendCore({
      store,
      platform: options.platform,
      version: options.version,
      cipher: await cipherReady,
      providers: options.providers,
      host: MOBILE_HOST,
      sliceBudgetMs: PHONE_SLICE_MS,
      demoAi: options.demoAi,
      log,
    });
    const seeded = (await options.seed?.(store, backend)) ?? false;
    await backend.ready;
    await backend.start();
    backend.connect(transport, { clientId: "phone", origin: "renderer" });
    const started = backend;
    return { backend: started, store, seeded, stop: () => started.stop() };
  } catch (error) {
    // a backend that was built stops its own work and closes the store; otherwise the store closes alone
    await (backend ? backend.stop() : store.close()).catch(() => {});
    throw error;
  }
}
