import { GRAPH_WAKE_PATH, MAIL_WAKE_PATH, mailWakeResponse, type MailWakeRequest } from "@terno/cloud-protocol";
import { stillNew, type Account } from "@terno/core";
import type { MailProvider } from "@terno/mail/portable";
import type { MailStore } from "@terno/store";
import { CloudRequestError } from "../cloud/client";
import type { ShareAccess } from "../cloud/pro";
import type { RecordsEngine } from "./engine";

const hour = 3600000;
const renewKey = "mail-watch-renewal-v1";
const wantsMailPush = async (store: MailStore) =>
  (await store.settings.get<{ phoneMailPush?: boolean }>("app", {})).phoneMailPush === true;

/** whose handles name the mailboxes: the records engine's, shared with the other devices, or this phone's own (`SoloPush`) */
export type PushEngine = Pick<RecordsEngine, "mailHandle" | "requestedMail" | "identity" | "epoch">;
export interface MailAccess {
  access: ShareAccess;
  engine: PushEngine;
}

const listeningKey = "mail-watch-listening";
/** Plan 540: a phone alone is registered for this only: while the person has it on, and after until its mailboxes are let go. */
export const holdsMailPush = async (store: MailStore) => (await wantsMailPush(store)) || (await store.settings.get(listeningKey, false));
const postWake = ({ client, session }: ShareAccess, body: MailWakeRequest, signal: AbortSignal) =>
  client.post(MAIL_WAKE_PATH, body, mailWakeResponse, { session }, signal);

export interface MailHint {
  /** when the server said so (performance.now): only a pass that starts later is sure to find what it's about */
  at: number;
  accounts: { accountId: number; id: string }[];
  renew: boolean;
  ack(ids: string[]): Promise<unknown>;
}

export async function resolveMailHint(store: MailStore, ready: () => Promise<MailAccess | null>, signal: AbortSignal): Promise<MailHint | null> {
  if (signal.aborted || !await wantsMailPush(store)) return null;
  const link = await ready();
  if (!link) return null;
  const response = await postWake(link.access, { op: "hint" }, signal).catch((error: unknown) => {
    // Local consent permits an ordinary check after a timeout, never after a revoked membership.
    if (error instanceof CloudRequestError && [401, 403, 410].includes(error.status)) return {};
    return null;
  });
  const at = performance.now();
  if (!response) return { at, accounts: [], renew: false, ack: async () => {} };
  if (!("hints" in response) || !response.hints?.length) return null;
  const ids = new Map((await store.accounts.list()).map((a) => [link.engine.mailHandle(a), a.id]));
  const accounts = response.hints.flatMap(({ id, holds }) => {
    const accountId = ids.get(holds);
    return accountId === undefined ? [] : [{ id, accountId }];
  });
  if (!accounts.length) return null;
  return { at, accounts, renew: !!response.renew, ack: (ids) => postWake(link.access, { op: "ack", ids }, AbortSignal.timeout(1200)) };
}

/** Desktop IMAP has already committed this slice. Never announce a backfill, another folder or filtered mail. */
export async function assistedArrival(link: MailAccess, store: Pick<MailStore, "sync">, account: Account, ids: number[], signal: AbortSignal, now: number) {
  if (!ids.length || account.kind !== "imap" || account.syncState.lastSyncAt == null || !link.engine.requestedMail(account)) return false;
  for (let i = 0; i < ids.length; i += 128) {
    const rows = await store.sync.arrivals(ids.slice(i, i + 128));
    if (!rows.some((row) => row.accountId === account.id && stillNew(row, now))) continue;
    if (signal.aborted || !link.engine.requestedMail(account)) return false;
    void postWake(link.access, { op: "arrived", holds: link.engine.mailHandle(account) }, AbortSignal.any([signal, AbortSignal.timeout(4000)])).catch(() => {});
    return true;
  }
  return false;
}

interface Host {
  store: MailStore;
  provider(id: number): Promise<MailProvider | null>;
  link(): MailAccess | null;
  now(): number;
  /** turned off, and every mailbox let go */
  ended?(): void;
}

/** Run foreground renewals on a lease deadline. Background grants may also catch up after suspension. */
export class MailWatches {
  private running?: Promise<void>;
  private controller?: AbortController;
  private timer?: ReturnType<typeof setTimeout>;
  private next = 0;
  private pending = false;
  private closed = false;
  private askedRenewal = -Infinity;
  private last?: symbol;
  private lastAccounts = "";
  /** the mailboxes whose lease the last reconcile found or made (plan 540's details) */
  private watching = 0;
  constructor(private readonly host: Host) {}

  /** plan 540: what the copied details say of it, never which mailboxes */
  facts(): { watching: number; renewAt: number | null } {
    return { watching: this.watching, renewAt: this.next > 0 && Number.isFinite(this.next) ? this.next : null };
  }

  accounts(accounts: readonly Account[]) {
    const stamp = accounts.map((a) => a.id).join(",");
    if (stamp === this.lastAccounts) return;
    this.lastAccounts = stamp;
    this.changed(true);
  }

  changed(force = false) {
    if (this.closed) return;
    const link = this.host.link();
    if (force || (link && link.engine.identity !== this.last)) this.next = 0;
    if (link) this.last = link.engine.identity;
    if (!link || force) {
      clearTimeout(this.timer);
      this.controller?.abort();
    }
    if (!link) {
      if (this.next <= this.host.now() + 15 * 60000) this.next = 0;
      return;
    }
    if (this.host.now() < this.next) {
      clearTimeout(this.timer);
      if (Number.isFinite(this.next)) this.timer = setTimeout(() => this.changed(), this.next - this.host.now());
      return;
    }
    if (this.running) { this.pending = true; return; }
    void this.run(link);
  }

  /**
   * Plan 540: back in front. Microsoft may have ended a subscription while the app was open, when iOS hands it no push, or
   * while the phone was off: asked for at most once an hour, only with an Outlook mailbox watched.
   */
  async front(): Promise<void> {
    const link = this.host.link();
    if (this.closed || !link || this.host.now() < this.askedRenewal + hour || !await wantsMailPush(this.host.store)) return;
    if (!(await this.host.store.accounts.list()).some((a) => a.kind === "outlook")) return;
    this.askedRenewal = this.host.now();
    const answer = await postWake(link.access, { op: "hint" }, AbortSignal.timeout(5000)).catch(() => null);
    if (answer?.renew) this.changed(true);
  }

  async behind(link: MailAccess, signal: AbortSignal, force = false) {
    if (this.closed || signal.aborted) return;
    if (this.running) await this.running;
    if (!this.closed && !signal.aborted && !this.running) await this.run(link, signal, force);
  }

  private run(link: MailAccess, grant?: AbortSignal, force = false) {
    const stop = this.controller = new AbortController();
    const signal = grant ? AbortSignal.any([stop.signal, grant]) : stop.signal;
    this.running = (async () => {
      if (grant && !force && (await this.host.store.settings.get(renewKey, 0)) > this.host.now()) return;
      const next = await this.reconcile(link, signal);
      if (!signal.aborted) {
        this.next = next;
        this.last = link.engine.identity;
      }
    })().catch(() => {
      if (!signal.aborted) this.next = this.host.now() + 15 * 60000;
    }).finally(() => {
      this.running = undefined;
      if (this.closed) return;
      if (this.pending) { this.pending = false; this.changed(); }
      else if (!grant && !signal.aborted && Number.isFinite(this.next)) {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.changed(), Math.max(60000, this.next - this.host.now()));
      }
    });
    return this.running;
  }

  private async reconcile({ access, engine }: MailAccess, signal: AbortSignal) {
    const enabled = await wantsMailPush(this.host.store);
    const settings = this.host.store.settings;
    const listening = await settings.get(listeningKey, false);
    if (!enabled && !listening) return Infinity;
    if (enabled && !listening) await settings.set(listeningKey, true);
    signal.throwIfAborted();
    const accounts = (await this.host.store.accounts.list()).slice(0, 64);
    const byHandle = new Map(accounts.map((a) => [engine.mailHandle(a), a]));
    signal.throwIfAborted();
    const { removed } = await postWake(access, { op: "listen", epoch: engine.epoch, holds: enabled ? [...byHandle.keys()] : [] }, signal);
    this.watching = 0;
    let next = Infinity;
    for (const old of removed ?? []) {
      signal.throwIfAborted();
      const account = byHandle.get(old.holds);
      if (account?.kind !== "outlook") continue;
      try {
        const provider = await this.host.provider(account.id);
        if (!provider?.mailPush?.remove) throw new Error("Missing provider");
        await provider.mailPush.remove(old.subscription, signal);
        await postWake(access, { op: "retired", ...old }, signal);
      } catch {
        next = this.host.now() + 15 * 60000;
      }
    }
    if (!enabled) {
      await this.host.store.settings.set(renewKey, 0);
      await settings.set(listeningKey, Number.isFinite(next));
      if (!Number.isFinite(next)) this.host.ended?.();
      return next;
    }
    for (const [holds, account] of byHandle) {
      if (account.kind !== "outlook" && account.kind !== "gmail") continue;
      signal.throwIfAborted();
      try {
        const { lease } = await postWake(access, { op: "claim", kind: account.kind, holds }, signal);
        if (!lease) throw new Error("Missing lease");
        let expires = lease.expires;
        if (lease.claimed) {
          const provider = await this.host.provider(account.id);
          if (!provider?.mailPush) throw new Error("Provider unavailable");
          const renewed = await provider.mailPush.renew({ ...lease, callback: access.client.origin + GRAPH_WAKE_PATH, signal });
          await postWake(access, { op: "commit", route: lease.route, ...renewed }, signal);
          expires = renewed.expires;
        }
        this.watching++;
        next = Math.min(next, Math.max(this.host.now() + 5 * 60000, expires - 2 * 24 * hour));
      } catch {
        next = Math.min(next, this.host.now() + 15 * 60000);
      }
    }
    signal.throwIfAborted();
    await this.host.store.settings.set(renewKey, Math.min(next, this.host.now() + 24 * hour));
    return next;
  }

  close() {
    this.closed = true;
    this.last = undefined;
    clearTimeout(this.timer);
    this.controller?.abort();
  }
}
