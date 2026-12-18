import { GRAPH_WAKE_PATH, MAIL_WAKE_PATH, mailWakeResponse, type MailWakeRequest } from "@terno/cloud-protocol";
import { stillNew, type Account } from "@terno/core";
import type { MailProvider } from "@terno/mail/portable";
import type { MailStore } from "@terno/store";
import type { ShareAccess } from "../cloud/pro";
const renewKey = "mail-watch-renewal-v1";
export const wantsMailPush = async (store: MailStore) =>
  (await store.settings.get<{ phoneMailPush?: boolean }>("app", {})).phoneMailPush === true;
import type { RecordsEngine } from "./engine";

const hour = 3600000;
export interface MailAccess {
  access: ShareAccess;
  engine: Pick<RecordsEngine, "mailHandle">;
}
export const postWake = ({ client, session }: ShareAccess, body: MailWakeRequest, signal: AbortSignal) =>
  client.post(MAIL_WAKE_PATH, body, mailWakeResponse, { session }, signal);

/** Desktop IMAP has already committed this slice. Never announce a backfill, another folder or filtered mail. */
export async function assistedArrival(link: MailAccess, store: Pick<MailStore, "sync">, account: Account, ids: number[], signal: AbortSignal, now: number) {
  if (!ids.length || account.kind !== "imap" || account.syncState.lastSyncAt == null) return;
  const rows = await store.sync.arrivals(ids);
  if (!rows.some((row) => row.accountId === account.id && stillNew(row, now))) return;
  await postWake(link.access, { op: "arrived", holds: link.engine.mailHandle(account) }, signal);
}

interface Host {
  store: MailStore;
  provider(id: number): Promise<MailProvider | null>;
  link(): MailAccess | null;
  now(): number;
}

/** Run foreground renewals on a lease deadline. Background grants may also catch up after suspension. */
export class MailWatches {
  private running?: Promise<void>;
  private controller?: AbortController;
  private timer?: ReturnType<typeof setTimeout>;
  private next = 0;
  private pending = false;
  private closed = false;
  private last?: MailAccess;
  private lastAccounts = "";
  constructor(private readonly host: Host) {}

  accounts(accounts: readonly Account[]) {
    const stamp = accounts.map((a) => a.id).join(",");
    if (stamp === this.lastAccounts) return;
    this.lastAccounts = stamp;
    this.changed(true);
  }

  changed(force = false) {
    if (this.closed) return;
    const link = this.host.link();
    if (force || (link && (link.access.session !== this.last?.access.session || link.engine !== this.last?.engine))) this.next = 0;
    if (link) this.last = link;
    if (!link || force) {
      clearTimeout(this.timer);
      this.controller?.abort();
    }
    if (!link) return;
    if (this.host.now() < this.next) {
      clearTimeout(this.timer);
      if (Number.isFinite(this.next)) this.timer = setTimeout(() => this.changed(), this.next - this.host.now());
      return;
    }
    if (this.running) { this.pending = true; return; }
    const stop = this.controller = new AbortController();
    this.running = this.reconcile(link, stop.signal).catch(() => this.host.now() + 15 * 60000).then((next) => {
      if (stop.signal.aborted || this.closed) return;
      this.next = next;
      clearTimeout(this.timer);
      if (Number.isFinite(next)) this.timer = setTimeout(() => this.changed(), Math.max(60000, next - this.host.now()));
    }).finally(() => {
      this.running = undefined;
      if (this.pending) { this.pending = false; this.changed(); }
    });
  }

  async behind(link: MailAccess, signal: AbortSignal, force = false) {
    if (this.closed || this.running || signal.aborted || !(await wantsMailPush(this.host.store))) return;
    if (!force && (await this.host.store.settings.get(renewKey, 0)) > this.host.now()) return;
    await this.reconcile(link, signal);
  }

  async reconcile({ access, engine }: MailAccess, signal: AbortSignal) {
    const enabled = await wantsMailPush(this.host.store);
    const accounts = (await this.host.store.accounts.list()).slice(0, 64);
    const byHandle = new Map(accounts.map((a) => [engine.mailHandle(a), a]));
    const { removed } = await postWake(access, { op: "listen", holds: enabled ? [...byHandle.keys()] : [] }, signal);
    for (const old of removed ?? []) {
      const account = byHandle.get(old.holds);
      if (account?.kind === "outlook") await this.host.provider(account.id).then((p) => p?.mailPush?.remove?.(old.subscription, signal)).catch(() => {});
    }
    let next = Infinity;
    if (!enabled) {
      await this.host.store.settings.set(renewKey, 0);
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
    clearTimeout(this.timer);
    this.controller?.abort();
  }
}
