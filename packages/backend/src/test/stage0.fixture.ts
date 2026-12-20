/**
 * Plan 320's Stage 0: a device as the backend runs it (its store, settings, workers and limiter), on a simulated clock,
 * with a scripted model that answers every structured task from what it's asked. Each request's identity is the SHA-256
 * of the canonical first request (`canonicalRequest`), recorded with the job, the simulated time and whether the task's
 * own check accepted the answer. Shared by the harness (`scripts/stage0/`) and the request vectors
 * (`shared-requests.test.ts`). Nothing leaves this process.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAi, promptText, requestDigest, type AiOptions, type AiTasks, type CompletionRequest, type ProviderConfig } from "@terno/ai";
import { addressKey } from "@terno/core";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { lineHtml } from "@terno/richtext/quote";
import { databaseName, IdbMailStore } from "@terno/idb";
import { demoRegistry } from "@terno/mail";
import type { MockDataset, MockMessage } from "@terno/mock-data";
import type { IncomingMessage } from "@terno/store";
import { IDBFactory } from "fake-indexeddb";
import { Backend, plaintextCipher } from "../backend";

export { DAY, fnv, HOUR, MIN, scriptedAnswer, SEC } from "../request-vectors/scripted-model";
import { scriptedAnswer, SEC } from "../request-vectors/scripted-model";

/** the jobs plan 320 §1.1 names, by the schema each task sends */
export const JOB_OF: Record<string, string> = {
  dated_mail: "dated reader",
  sent_mail: "promise reads (sent)",
  their_mail: "promise reads (owed)",
  thread_summary: "new-mail summaries",
  newsletter_digest: "digest",
  preference_matches: "words matcher",
  wanted_mail: "words matcher",
};

export interface CallRecord {
  device: string;
  schema: string;
  job: string;
  digest: string;
  /** simulated: when the request left (a device's worker sends one at a time, `latencyMs` apart) */
  at: number;
  accepted: boolean | null;
  /** the dated reader's second look (`<look_again>`) is a request of its own */
  secondLook: boolean;
  /** what the harness was doing: a first sync's account checks, or live mail */
  phase: string;
}

export interface SimClock {
  now: number;
}

// ─── a device ────────────────────────────────────────────────────────────────

export interface DeviceSettings {
  /** the accounts' display name, the reader's name in every prompt */
  displayName: string;
  language: "en" | "es";
  /** plan 351: one signature with this text, picked for every account; null: none */
  signature: string | null;
  /** sender addresses muted in What matters */
  mutes: readonly string[];
  /** senders always shown */
  shown: readonly string[];
  /** plan 278: per-sender person rules */
  personRules: readonly { email: string; person: boolean }[];
  /** What matters words (compiled by the model when saved) */
  words: string | null;
  /** how far back the first sync reaches */
  syncWindowDays: number;
}

export const DEFAULT_DEVICE_SETTINGS: DeviceSettings = { displayName: "Luis Cordero", language: "en", signature: null, mutes: [], shown: [], personRules: [], words: null, syncWindowDays: 365 };

export interface DeviceOptions {
  name: string;
  engine: "sqlite" | "idb";
  clock: SimClock;
  calls: CallRecord[];
  /** simulated time a request takes: a worker's next waits for it */
  latencyMs?: number;
  /** the process zone while this device works (`TZ`) */
  zone?: string;
  /** accounts created in this order (indices into the dataset's): another order, other ids */
  accountOrder?: readonly number[];
  /** the harness's phase, recorded with each call */
  phase?: () => string;
  /** each first request as sent (the vectors keep them whole) */
  onRequest?: (req: CompletionRequest) => void;
}

export interface Device {
  name: string;
  backend: Backend;
  client: RpcClient;
  /** dataset account index → this device's id */
  accountIds: number[];
  zone: string;
  ingest(messages: readonly MockMessage[], o: { live: boolean; noBody?: (m: MockMessage) => boolean }): Promise<void>;
  /** every worker woken and run until the model has been quiet a while */
  settle(o?: { list?: boolean }): Promise<{ left: number }>;
  /** what the device's first sync of an account ends with: its checks of the mail already here */
  synced(): Promise<void>;
  apply(settings: DeviceSettings): Promise<void>;
  stop(): Promise<void>;
}

export const toIncoming = (m: MockMessage, accountId: number, o: { live: boolean; noBody: boolean }): IncomingMessage => ({
  ...m,
  accountId,
  ...(o.noBody ? { bodyText: null, bodyHtml: null, bodyState: "none" as const } : {}),
  // live mail lands unread in the inbox, as it arrives
  ...(o.live && !m.isSent && !m.isSpam ? { inInbox: true, isRead: false } : {}),
});

/** runs `work` with the process zone set to the device's: `Intl`, `Date` and `readerZone` all read it */
async function inZone<T>(zone: string, work: () => Promise<T>): Promise<T> {
  const was = process.env.TZ;
  process.env.TZ = zone;
  try {
    return await work();
  } finally {
    process.env.TZ = was;
  }
}

export async function openDevice(dataset: MockDataset, o: DeviceOptions): Promise<Device> {
  const zone = o.zone ?? "Europe/London";
  const latency = o.latencyMs ?? 6 * SEC;
  const dir = mkdtempSync(join(tmpdir(), `terno-stage0-${o.name}-`));
  const task = new AsyncLocalStorage<{ records: CallRecord[] }>();
  // the device's own time: the simulated clock, or later while its limiter has made it wait (20 background requests a minute)
  const local = { now: 0 };
  const now = () => Math.max(o.clock.now, local.now);
  let busyUntil = 0;
  let inflight = 0;
  let sent = 0;
  const factory = (config: ProviderConfig, options: AiOptions): AiTasks => {
    const ai = createAi(config, {
      ...options,
      transport: {
        complete: async (req) => {
          inflight++;
          try {
            sent++;
            const digest = await requestDigest(req);
            // a repair turn is the same task's, never a first request
            if (req.messages.length === 1) {
              const at = Math.max(now(), busyUntil);
              busyUntil = at + latency;
              const record: CallRecord = { device: o.name, schema: req.schema?.name ?? "?", job: JOB_OF[req.schema?.name ?? ""] ?? "other", digest, at, accepted: null, secondLook: promptText(req.messages[0]!.content).includes("<look_again>"), phase: o.phase?.() ?? "" };
              o.calls.push(record);
              o.onRequest?.(req);
              task.getStore()?.records.push(record);
            }
            return scriptedAnswer(req, digest);
          } finally {
            inflight--;
          }
        },
      },
    });
    // each task's records learn whether its check accepted the answer
    return new Proxy(ai, {
      get(target, key, receiver) {
        const v = Reflect.get(target, key, receiver) as unknown;
        if (typeof v !== "function") return v;
        return (...args: unknown[]) => {
          const ctx = { records: [] as CallRecord[] };
          const out = task.run(ctx, () => (v as (...a: unknown[]) => unknown).apply(target, args));
          if (out && typeof (out as Promise<unknown>).then === "function")
            (out as Promise<unknown>).then(
              () => ctx.records.forEach((r) => (r.accepted = true)),
              () => ctx.records.forEach((r) => (r.accepted ??= false)),
            );
          return out;
        };
      },
    });
  };
  const platform = { uuid: () => crypto.randomUUID(), yield: () => new Promise<void>((resolve) => setImmediate(resolve)) };
  const store = o.engine === "idb" ? await IdbMailStore.open({ name: databaseName(`stage0-${o.name}-${crypto.randomUUID()}`), factory: new IDBFactory(), platform, instantSearch: false }) : undefined;
  const backend = new Backend({ dbPath: join(dir, "d.db"), store, platform: store ? platform : undefined, version: "stage0", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, demoAi: true, aiFactory: factory, now, iconTransport: null, instantSearch: false });
  await backend.store.ready;
  // the limiter's wait for the minute's share passes in the device's time, not the test's
  const service = backend.aiService as unknown as Record<string, unknown>;
  for (const limiter of [service.limiter, service.managedLimiter] as { sleep: (ms: number) => Promise<void> }[]) {
    limiter.sleep = (ms: number) => {
      local.now = now() + ms;
      return new Promise((resolve) => setImmediate(resolve));
    };
  }
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "r", origin: "renderer" });
  const client = new RpcClient(c);
  const accountIds: number[] = [];
  for (const i of o.accountOrder ?? dataset.accounts.map((_, i) => i)) {
    const a = dataset.accounts[i]!;
    accountIds[i] = (await backend.store.accounts.create({ kind: a.kind, email: a.email, displayName: a.displayName, color: a.color as never, now: o.clock.now })).account.id;
  }
  await client.call("settings.update", { ai: { provider: "fake", model: "demo" }, autoCategorize: "off", replies: { enabled: false } });
  // plan 211: each switch goes on now (what came before is the account checks')
  await client.call("settings.update", { dated: { enabled: false }, followups: { enabled: false }, summaries: { enabled: false } });
  await client.call("settings.update", { dated: { enabled: true }, followups: { enabled: true }, summaries: { enabled: true }, today: { digest: true, prepareAt: "08:00" } });
  // as the backend's start does (autoSync off: no sync loop; the harness delivers the mail)
  await backend.followups.start();
  await backend.dated.start();
  await backend.summaries.start();

  const queues = async () => {
    const st = backend.store;
    const n = await Promise.all([st.dated.marks.count(), st.followups.marks.count(), st.followups.owed.marks.count(), st.whatMatters.wanted.marks.count(), st.aiSummaries.pendingCount()].map((p) => Promise.resolve(p).catch(() => 0)));
    return n.reduce((a, b) => a + b, 0);
  };
  const device: Device = {
    name: o.name,
    backend,
    client,
    accountIds,
    zone,
    ingest: (messages, io) =>
      inZone(zone, async () => {
        const incoming = messages.map((m) => toIncoming(m, accountIds[m.accountIndex]!, { live: io.live, noBody: io.noBody?.(m) ?? false }));
        // one account a slice, as a sync pass is
        for (const i of accountIds.keys()) {
          const mine = incoming.filter((m) => m.accountId === accountIds[i]);
          if (mine.length) await backend.ingestSliced(mine, true, undefined, undefined, undefined, undefined, undefined, io.live);
        }
      }),
    settle: (so = {}) =>
      inZone(zone, async () => {
        let quiet = 0;
        let last = -1;
        const started = Date.now();
        await backend.today.tick();
        // a projection asks the words' matcher about what it shows (as an open What matters would)
        if (so.list) await client.call("today.list", { held: [] });
        for (let round = 0; ; round++) {
          const left = await queues();
          if (round === 0 || left) {
            backend.dated.wake();
            backend.followups.wake();
            backend.summaries.wake();
            backend.words.worker.wake();
          }
          await new Promise((r) => setTimeout(r, 8));
          if (inflight === 0 && sent === last) quiet++;
          else quiet = 0;
          last = sent;
          if (quiet >= 3 && (left === 0 || Date.now() - started > 1500)) return { left };
        }
      }),
    synced: () =>
      inZone(zone, async () => {
        for (const id of accountIds) {
          await backend.store.accounts.setSyncState(id, { lastSyncAt: now() });
          await backend.dated.checkAccounts([id]);
          await backend.followups.checkAccounts([id]);
        }
      }),
    apply: (st) =>
      inZone(zone, async () => {
        for (const id of accountIds) await client.call("accounts.update", { id, displayName: st.displayName });
        // every account's default for new mail and replies
        if (st.signature !== null) {
          await client.call("signatures.save", { id: "g_stage0signature", base: null, name: "Signature", html: st.signature.split("\n").map((line) => `<div>${line ? lineHtml(line) : "<br>"}</div>`).join(""), text: st.signature });
          for (const id of accountIds) await client.call("signatures.use", { id: "g_stage0signature", accountId: id });
        }
        await client.call("settings.update", { language: st.language });
        for (const email of st.mutes) await client.call("dated.mute", { on: "sender", key: addressKey(email), name: email });
        for (const email of st.shown) await client.call("today.showSender", { email, name: email });
        for (const r of st.personRules) await client.call("people.setRule", { email: r.email, name: r.email, person: r.person });
        if (st.words) {
          const { preferences } = await client.call("whatMatters.words", {});
          await client.call("whatMatters.words.save", { text: st.words, revision: preferences.revision });
        }
      }),
    stop: async () => {
      client.close();
      await backend.stop();
      rmSync(dir, { recursive: true, force: true });
    },
  };
  return device;
}

// ─── what the devices hold ───────────────────────────────────────────────────

export interface OpenRow {
  /** message key + item index + text (plan 320 §6) */
  identity: string;
  /** message key + kind + due day */
  fallback: string;
}

/** Each device's open dated items and follow-ups, keyed by the message's stable key (its account and Message-ID). */
export async function openRows(d: Device): Promise<{ dated: OpenRow[]; followups: OpenRow[] }> {
  const st = d.backend.store;
  const keyOf = new Map<number, string>();
  const key = async (messageId: number, threadId: number) => {
    if (!keyOf.has(messageId)) {
      const detail = await st.threads.get(threadId);
      for (const m of detail?.messages ?? []) keyOf.set(m.id, m.rfcMessageId ?? `local:${m.id}`);
    }
    return keyOf.get(messageId) ?? `local:${messageId}`;
  };
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const dated = await Promise.all((await st.dated.active()).filter((r) => r.state === "open").map(async (r) => {
    const k = await key(r.messageId, r.threadId);
    return { identity: `${k}#${r.item}#${r.text}`, fallback: `${k}#${r.kind}#${r.dueDay}` };
  }));
  const followups = await Promise.all((await st.followups.active()).filter((r) => r.state === "open" || r.state === "due").map(async (r) => {
    const k = r.rfcMessageId ?? (await key(r.messageId, r.threadId));
    return { identity: `${k}#${r.item}#${r.text}`, fallback: `${k}#${r.kind}#${r.dated ? day(r.dueAt) : "-"}` };
  }));
  return { dated, followups };
}
