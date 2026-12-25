import { SEARCH_SCHEMA_VERSION, openingSqlStore } from "@terno/db";
import { needsLegacyBodyUpgrade, upgradeNodeLegacyBodies } from "./legacy-body-worker";
import { lookup as dnsLookup } from "node:dns/promises";
import { hostname } from "node:os";
import { nodeUnsubscribeTransport } from "./unsubscribe-node";
import { nodePlatform, openDatabase, SqlMailStore, type Db, type OpenOptions } from "@terno/db";
import type { MailStore } from "@terno/store";
import { BackendCore, type BackendCoreOptions } from "./core";
import type { LookupAll } from "./net-policy";
import { nodeIconTransport } from "./icons/node-transport";
import { createNodeIncomingProcessor } from "./incoming-worker";
import { AgentConnector, type AgentPaths } from "./agent-connector";

export * from "./core";

export interface BackendOptions extends Omit<BackendCoreOptions, "store" | "platform"> {
  /** opened as a SqlMailStore on node:sqlite unless `store` is given */
  dbPath?: string;
  store?: MailStore;
  /** ids, event-loop yields and files (defaults to Node's) */
  platform?: BackendCoreOptions["platform"];
  /** searches answer from the in-memory instant index when it is current (FTS5 otherwise); with dbPath, on by default */
  instantSearch?: boolean;
  /** plan 183: where the MCP socket and its token go while the user has agents on (desktop, the dev host) */
  agentEndpoint?: AgentPaths;
}

const nodeLookup: LookupAll = (host) => dnsLookup(host, { all: true });

/** Hosts call before opening a normal store or reading mail (plan 255: there is no backup before it). */
export async function openNodeMailbox(path: string, options: OpenOptions = {}, signal = new AbortController().signal): Promise<Db> {
  signal.throwIfAborted();
  if (await needsLegacyBodyUpgrade(path)) await upgradeNodeLegacyBodies(path, signal);
  signal.throwIfAborted();
  return openDatabase(path, options);
}

/** where Node's fetch finds its dispatcher (npm undici's setGlobalDispatcher writes the same slot) */
const DISPATCHER = Symbol.for("undici.globalDispatcher.1");

/**
 * Plan 20: Node's fetch (undici) keeps pooled keep-alive sockets that a network change killed
 * silently (a server can stretch their life to 10 minutes). New requests get a fresh dispatcher;
 * the old one is closed: its idle sockets go now, requests still in flight (a send) finish on it.
 */
export function resetFetchSockets(): void {
  const slot = globalThis as unknown as Record<symbol, { close?: () => Promise<void> } | undefined>;
  const old = slot[DISPATCHER];
  // nothing fetched yet: no pool to drop
  if (!old || typeof old.close !== "function") return;
  try {
    slot[DISPATCHER] = new (old.constructor as new () => { close(): Promise<void> })();
  } catch {
    return;
  }
  void old.close().catch(() => {});
}

/**
 * Plan 545: a snapshot is the whole index (34 MiB at 51k messages), so Node hosts let an hour of small changes gather,
 * not 5 minutes: they also write it on quit, and after a crash the next start replays the search log. The phone and the
 * web can't count on a quit and keep the service's default.
 */
const SNAPSHOT_EVERY = { changes: 5000, ms: 60 * 60_000 };

/** The store a Node backend runs on, over a database already open (and migrated): checkpoints on a worker, the instant index. */
export function nodeStore(db: ConstructorParameters<typeof SqlMailStore>[0], options: Pick<BackendOptions, "platform" | "instantSearch" | "log">): SqlMailStore {
  return new SqlMailStore(db, {
    checkpointWorker: true,
    instantSearch: (options.instantSearch ?? true) && { snapshotEvery: SNAPSHOT_EVERY },
    platform: options.platform ?? nodePlatform,
    log: (level, message, extra) => options.log?.(level, message, extra),
  });
}

/**
 * The backend on Node (Electron's utility process, backend-dev, tests):
 * node:sqlite with WAL checkpoints on a worker and the instant index,
 * Node's platform, and real DNS for the network policy (loopback AI pinned
 * to the address it checked).
 */
export class Backend extends BackendCore {
  constructor(options: BackendOptions) {
    const platform = options.platform ?? nodePlatform;
    let store = options.store;
    if (!store) {
      if (!options.dbPath) throw new Error("Backend needs a store or a dbPath");
      const path = options.dbPath;
      store = openingSqlStore(async (signal) => {
        const db = await openNodeMailbox(path, { uuid: () => platform.uuid() }, signal);
        try { return nodeStore(db, options); }
        catch (error) { db.close(); throw error; }
      }, { engine: "sqlite-node-sqlite", search: options.instantSearch === false ? "fts5" : "instant+fts5", bulkRuleScan: "indexed", imapLocations: true, externalReaders: true, durability: "fsync" }, { identity: `sqlite-${SEARCH_SCHEMA_VERSION}`, snapshotBase: path === ":memory:" ? null : path });
    }
    // plan 22: website icons over node:https (public addresses only) unless the host says otherwise (null: none)
    const iconTransport = options.iconTransport === undefined ? nodeIconTransport() : options.iconTransport;
    // plan 96: one-click unsubscribe over node:https (public addresses only) unless the host says otherwise
    const unsubscribeTransport = options.unsubscribeTransport === undefined ? nodeUnsubscribeTransport() : options.unsubscribeTransport;
    super({ ...options, store, platform, deviceName: options.deviceName ?? hostname().replace(/\.local$/i, ""), lookup: options.lookup ?? nodeLookup, onNetworkReset: options.onNetworkReset ?? resetFetchSockets, iconTransport, unsubscribeTransport, incomingProcessor: options.incomingProcessor ?? createNodeIncomingProcessor() });
    if (options.agentEndpoint) this.agentConnector = new AgentConnector(this, options.agentEndpoint);
  }
}
