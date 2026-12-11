/**
 * Plan 384 §3: plan 320's shared-request vectors through a runner with nothing of Node, so the phone's engine (Hermes, its
 * SQLite driver) asks the same first requests the desktop does. It takes the vectors' mailbox live on a fresh database,
 * reads it, prepares the next morning's digest, and returns each shared job's canonical first requests. The requests are
 * written in the reader's zone: run it in Europe/London (`VECTORS_ZONE`).
 */
import { canonicalRequest, createAi, type CompletionRequest } from "@terno/ai";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { openDatabaseWith, SqlMailStore, type SqliteDriver } from "@terno/db/portable";
import { demoRegistry } from "@terno/mail/portable";
import type { IncomingMessage, Platform } from "@terno/store";
import { BackendCore, plaintextCipher } from "../core";
import { VECTORS_DAY0, vectorsMailbox } from "./mailbox";
import { HOUR, MIN, scriptedAnswer } from "./scripted-model";
import { requestDigest } from "@terno/ai";

export interface VectorsRun {
  driver: SqliteDriver;
  /** a new database file */
  path: string;
  platform: Platform;
  /** another device's ids: an account made and removed first, and the mail in the other order */
  reversed?: boolean;
}

/** each shared job's first requests, canonical (`canonicalRequest`), sorted */
export type SharedRequests = Record<string, string[]>;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function sharedRequestVectors(o: VectorsRun): Promise<SharedRequests> {
  const data = vectorsMailbox();
  const clock = { now: VECTORS_DAY0 - 6 * HOUR };
  // the device's own time: the simulated clock, or later while its limiter has made it wait
  const local = { now: 0 };
  const now = () => Math.max(clock.now, local.now);
  let inflight = 0;
  let sent = 0;
  const requests: { schema: string; canonical: string }[] = [];
  const db = openDatabaseWith(o.driver, o.path, { uuid: () => o.platform.uuid() });
  const store = new SqlMailStore(db, { instantSearch: false, platform: o.platform });
  const backend = new BackendCore({
    store,
    platform: o.platform,
    version: "vectors",
    cipher: plaintextCipher,
    providers: demoRegistry,
    demoAi: true,
    now,
    iconTransport: null,
    aiFactory: (config, options) =>
      createAi(config, {
        ...options,
        transport: {
          complete: async (req: CompletionRequest) => {
            inflight++;
            sent++;
            try {
              const digest = await requestDigest(req);
              // a repair turn is the same task's, never a first request
              if (req.messages.length === 1) requests.push({ schema: req.schema?.name ?? "?", canonical: canonicalRequest(req) });
              return scriptedAnswer(req, digest);
            } finally {
              inflight--;
            }
          },
        },
      }),
  });
  const [c, s] = createMemoryTransportPair();
  const client = new RpcClient(c);
  try {
    await backend.ready;
    // the limiter's wait for the minute's share passes in the device's time
    const service = backend.aiService as unknown as Record<string, { sleep: (ms: number) => Promise<void> }>;
    for (const limiter of [service.limiter, service.managedLimiter]) {
      limiter!.sleep = (ms) => {
        local.now = now() + ms;
        return pause(0);
      };
    }
    backend.connect(s, { clientId: "r", origin: "renderer" });
    if (o.reversed) {
      const { account } = await backend.store.accounts.create({ kind: "imap", email: "old@elsewhere.test", displayName: "Old", color: "brown", now: clock.now });
      await backend.store.accounts.remove(account.id);
    }
    const a = data.accounts[0]!;
    const accountId = (await backend.store.accounts.create({ kind: a.kind, email: a.email, displayName: a.displayName, color: a.color as never, now: clock.now })).account.id;
    await client.call("settings.update", { ai: { provider: "fake", model: "demo" }, autoCategorize: "off", replies: { enabled: false } });
    // plan 211: each switch goes on now (what came before is the account checks')
    await client.call("settings.update", { dated: { enabled: false }, followups: { enabled: false }, summaries: { enabled: false } });
    await client.call("settings.update", { dated: { enabled: true }, followups: { enabled: true }, summaries: { enabled: true }, today: { digest: true, prepareAt: "08:00" } });
    await backend.followups.start();
    await backend.dated.start();
    await backend.summaries.start();

    const queues = async () => {
      const st = backend.store;
      const n = await Promise.all([st.dated.marks.count(), st.followups.marks.count(), st.followups.owed.marks.count(), st.whatMatters.wanted.marks.count(), st.aiSummaries.pendingCount()].map((p) => Promise.resolve(p).catch(() => 0)));
      return n.reduce((x, y) => x + y, 0);
    };
    // every worker woken and run until the model has been quiet a while
    const settle = async () => {
      let quiet = 0;
      let last = -1;
      const started = Date.now();
      await backend.today.tick();
      for (let round = 0; ; round++) {
        const left = await queues();
        if (round === 0 || left) {
          backend.dated.wake();
          backend.followups.wake();
          backend.summaries.wake();
          backend.words.worker.wake();
        }
        await pause(8);
        if (inflight === 0 && sent === last) quiet++;
        else quiet = 0;
        last = sent;
        if (quiet >= 3 && (left === 0 || Date.now() - started > 1500)) return;
      }
    };

    const live = o.reversed ? [...data.messages].reverse() : data.messages;
    clock.now = VECTORS_DAY0 - 1 * HOUR;
    // live mail lands unread in the inbox, as it arrives
    const incoming: IncomingMessage[] = live.map((m) => ({ ...m, accountId, ...(!m.isSent && !m.isSpam ? { inInbox: true, isRead: false } : {}) }));
    await backend.ingestSliced(incoming, true, undefined, undefined, undefined, undefined, undefined, true);
    await settle();
    // the digest's morning
    clock.now = VECTORS_DAY0 + 1 * HOUR + 5 * MIN;
    await settle();
  } finally {
    client.close();
    await backend.stop();
  }
  const by: SharedRequests = {};
  for (const r of requests) (by[r.schema] ??= []).push(r.canonical);
  for (const list of Object.values(by)) list.sort();
  return by;
}

/** a job's requests as `__vectors__/<schema>.txt` keeps them */
export const vectorsText = (list: readonly string[]): string => `${list.map((r) => JSON.stringify(JSON.parse(r), null, 1)).join("\n\n")}\n`;

/** What differs from the committed vectors, a line each (none: they pass): the same schemas, then the same bytes */
export function checkSharedRequests(got: SharedRequests, files: Readonly<Record<string, string>>): string[] {
  const problems: string[] = [];
  // a job the vectors don't have is a difference too (Astra's review of plan 384, 8)
  for (const schema of Object.keys(got).sort()) if (!Object.hasOwn(files, schema)) problems.push(`${schema}: not in the vectors`);
  for (const schema of Object.keys(files).sort()) {
    const list = got[schema];
    if (!list) problems.push(`${schema}: not asked`);
    else if (vectorsText(list) !== files[schema]) problems.push(`${schema}: differs`);
  }
  return problems;
}
