import { PHONE_PATH, phoneResponse } from "@terno/cloud-protocol";
import type { ArrivalRow, ThreadSummary } from "@terno/core";
import { captureError, log } from "@terno/core/diag";
import type { MailStore } from "@terno/store";
import { Attention, type AttentionOptions, type NoticePeer } from "../attention";
import type { ShareAccess } from "../cloud/pro";
import { readAttention } from "../settings";
import type { RecordsEngine } from "./engine";

/**
 * Plan 540 stage 3: a Mac that is awake says on the person's phone what What matters found. What it says is sealed for that
 * phone, and the phone's own notices share its ids, so one email is said once. Nothing here is needed for the phone to
 * notify by itself (stage 2).
 */

/** how long mail waits here: read, archived or done meanwhile, the person is at the Mac and the phone stays quiet */
export const ALERT_HOLD_MS = 30_000;

const ALERTED = ["sent", "said", "unwanted", "limited"] as const;

export interface PhoneAlertsHost {
  store: Pick<MailStore, "accounts" | "drafts"> & AttentionOptions["store"];
  engine(): RecordsEngine | null;
  now(): number;
  yieldTurn(): Promise<void>;
  whatMatters: NonNullable<AttentionOptions["whatMatters"]>;
  timers?: AttentionOptions["timers"];
}

/** On a Mac: its own decider, by the phone's rule whatever this Mac opens on or notifies itself. */
export class PhoneAlerts {
  readonly attention: Attention;

  constructor(private readonly host: PhoneAlertsHost) {
    this.attention = new Attention({
      store: host.store,
      host: null,
      emit: () => {},
      publishCounts: () => {},
      now: host.now,
      yieldTurn: host.yieldTurn,
      whatMatters: host.whatMatters,
      announces: "whatMatters",
      timers: host.timers,
      relay: {
        wanted: () => host.engine()?.alerting === true,
        holdMs: ALERT_HOLD_MS,
        say: (rows) => void this.send(rows).catch((error: unknown) => void captureError(error, { code: "notify.failed" })),
      },
    });
  }

  private async send(rows: ArrivalRow[]): Promise<void> {
    const accounts = new Map((await this.host.store.accounts.list()).map((a) => [a.id, a]));
    for (const m of rows) {
      const account = accounts.get(m.accountId);
      const phones = (account && this.host.engine()?.alertsFor(account)) ?? [];
      if (!account || !phones.length) continue;
      // unnamed mail has no id the phone could share: the phone says it by itself
      const ref = await this.host.store.drafts.messageRef(m.id);
      if (!ref) continue;
      for (const install of phones) {
        const state = await this.host.engine()?.alert(install, account, ref, { sender: m.fromName || m.fromEmail, subject: m.subject });
        // never whose or which
        log.info("notify.alerted", { alert: ALERTED.find((s) => s === state) ?? "failed" });
      }
    }
  }
}

/** What the phone's notification extension needs, and nothing else of the account's keys. */
export interface NoticeKeys {
  install: string;
  epoch: number;
  /** K_notice, base64url */
  key: string;
  /** "Show sender and subject": off, the alert keeps its general words */
  preview: boolean;
}

/** The phone's own side: iOS's permission, and the Keychain its extension reads. */
export interface PhoneNoticePort {
  /** iOS lets Terno notify */
  allowed(): Promise<boolean>;
  /** null: this phone wants none, so the extension keeps nothing */
  keep(keys: NoticeKeys | null): Promise<void>;
  /** the ids of alerts already shown here with their words, swiped away or not: one still in general words is the phone's to say */
  shown(): Promise<string[]>;
  /** the phone said these together under a name of its own: alerts of theirs still in general words go */
  covered(ids: string[]): Promise<void>;
}

const MAILBOXES = "notify:mailboxes";
/** an alert its extension couldn't open is looked for in this many of each Inbox's newest conversations: it's hours old at most */
const NAMED_WITHIN = 50;
/** and message by message in this many conversations */
const READ_WITHIN = 10;

/** What an alert is known by here: the mailbox and message its opened words named or, unopened, the id it came under. */
export type AlertName = { holds: string; ref?: string } | { id: string };

/** where an unopened alert is looked for: these conversations, or these accounts' Inboxes (every account's) */
export interface AlertSearch {
  threads?: readonly number[];
  accounts?: readonly number[];
}

export interface AlertedPhoneHost {
  store: Pick<MailStore, "settings" | "secrets" | "accounts" | "drafts" | "threads" | "links">;
  port: PhoneNoticePort;
  /** this phone's place among the person's devices; undefined: not known yet (starting, or behind), null: it has none */
  link(): { engine: RecordsEngine; access: ShareAccess } | null | undefined;
  /** which mailboxes it wants alerts for changed */
  changed(): void;
}

/** On a phone: which mailboxes it asks alerts for, its extension's key, and the ids both sides share. */
export class AlertedPhone implements NoticePeer {
  /** the handles its registration carries */
  wants: string[] = [];
  private kept: string | null = null;
  /** "Show sender and subject", as it was last read */
  private preview = false;
  private running: Promise<void> | null = null;
  private again = false;

  constructor(private readonly host: AlertedPhoneHost) {}

  /** The switches, iOS's permission, the accounts or the devices changed. One at a time; the last word wins. */
  refresh(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    return (this.running = (async () => {
      do {
        this.again = false;
        await this.read();
      } while (this.again);
    })()
      .catch((error: unknown) => void captureError(error, { code: "notify.failed" }))
      .finally(() => (this.running = null)));
  }

  private async read(): Promise<void> {
    const { store, port } = this.host;
    const s = await readAttention(store);
    const on = s.notifications && (await port.allowed());
    const hidden = this.preview && !s.notificationPreview;
    this.preview = s.notificationPreview;
    // a switch turned off here is obeyed while the server can't be asked: without its key an alert keeps its general words
    if (this.host.link() === undefined && (!on || hidden)) {
      await port.keep(null);
      this.kept = null;
      return;
    }
    const accounts = await store.accounts.list();
    const link = this.host.link();
    if (link === undefined) return;
    const mailboxes = new Map(on && link ? accounts.slice(0, 64).map((a) => [link.engine.mailHandle(a), a.id] as const) : []);
    const keys = on && link ? { ...link.engine.noticeKeys, preview: s.notificationPreview } : null;
    const stamp = JSON.stringify([keys, [...mailboxes]]);
    if (stamp !== this.kept) {
      // the key first: an alert asked for before the extension could open it would say nothing
      await port.keep(keys);
      await store.settings.set(MAILBOXES, Object.fromEntries(mailboxes));
      this.kept = stamp;
    }
    const wants = [...mailboxes.keys()].sort();
    if (wants.join() === this.wants.join()) return;
    this.wants = wants;
    this.host.changed();
  }

  async known(rows: readonly ArrivalRow[]): Promise<{ ids: Map<number, string>; shown: Set<string> }> {
    const ids = new Map<number, string>();
    const engine = this.host.link()?.engine;
    if (!engine) return { ids, shown: new Set() };
    const accounts = new Map((await this.host.store.accounts.list()).map((a) => [a.id, a]));
    for (const m of rows) {
      const account = accounts.get(m.accountId);
      const ref = account && (await this.host.store.drafts.messageRef(m.id));
      if (ref) ids.set(m.id, engine.noticeId(engine.installId, account, ref));
    }
    return { ids, shown: new Set(await this.host.port.shown()) };
  }

  async said(ids: string[]): Promise<void> {
    // one alone took its alert's place, under its id
    if (ids.length > 1) await this.host.port.covered(ids);
    const link = this.host.link();
    if (!link) return;
    await link.access.client.post(PHONE_PATH, { said: ids.slice(0, 64) }, phoneResponse, { session: link.access.session }, AbortSignal.timeout(1500));
  }

  /** where an alert's message is now (`threadId` null: its mailbox is here, the message isn't); null: neither is */
  async where(alert: AlertName, o: AlertSearch = {}): Promise<{ accountId: number; threadId: number | null } | null> {
    if ("id" in alert) return this.named(alert.id, o);
    const accountId = await this.accountOf(alert.holds);
    if (accountId === null) return null;
    return { accountId, threadId: alert.ref ? ((await this.host.store.drafts.findMessage(accountId, alert.ref))?.threadId ?? null) : null };
  }

  /** the account an alert was about, by the handle it carried; null: it isn't here any more */
  private async accountOf(holds: string): Promise<number | null> {
    const id = (await this.host.store.settings.get<Record<string, number>>(MAILBOXES, {}))[holds];
    return id !== undefined && (await this.host.store.accounts.get(id)) ? id : null;
  }

  /**
   * The message an unopened alert's id names: both devices make the id from the message, so the newest here are asked for
   * theirs. Most are their conversation's newest; one answered since is looked for inside the latest conversations.
   */
  private async named(id: string, o: AlertSearch): Promise<{ accountId: number; threadId: number } | null> {
    const engine = this.host.link()?.engine;
    if (!engine) return null;
    const { store } = this.host;
    const accounts = new Map((await store.accounts.list()).map((a) => [a.id, a]));
    const isIt = (accountId: number, ref: string | null) => {
      const account = accounts.get(accountId);
      return !!account && !!ref && engine.noticeId(engine.installId, account, ref) === id;
    };
    const inside = async (threadIds: readonly number[]) => {
      for (const threadId of threadIds.slice(0, READ_WITHIN)) {
        const found = await store.threads.get(threadId);
        const accountId = found?.thread.accountId;
        if (accountId !== undefined && found?.messages.some((m) => isIt(accountId, m.rfcMessageId))) return { accountId, threadId };
      }
      return null;
    };
    if (o.threads) return inside(o.threads);
    const longer: ThreadSummary[] = [];
    for (const accountId of o.accounts ?? accounts.keys()) {
      const { items } = await store.threads.list({ view: "inbox", accountId, limit: NAMED_WITHIN });
      for (const [threadId, ref] of await store.links.newest(items.map((t) => t.id))) if (isIt(accountId, ref)) return { accountId, threadId };
      longer.push(...items.filter((t) => t.messageCount > 1));
    }
    return inside(longer.sort((a, b) => b.lastDate - a.lastDate).map((t) => t.id));
  }
}
