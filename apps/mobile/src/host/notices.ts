import { noticeTarget, type NoticeTarget } from "@terno/client/notice-target";
import type { AlertName, AttentionHost, PhoneNoticePort } from "@terno/backend/portable";
import { MESSAGE_ID_MAX, noticeText, type MailNotice } from "@terno/core";
import { t } from "@terno/i18n";
import type { MailStore } from "@terno/store";
import type { DeliveredNotice, LifecyclePort, PostedNotice, ResponseEvent } from "./lifecycle-native";

/**
 * Plan 381 §4: the phone's `AttentionHost`, for yours only (the sample mail notifies nothing). The backend decides who
 * is told and when, as on the desktop; this words it in the phone's language and posts it to Notification Center, grouped
 * per conversation, with actions only where they're exact. Plain TS over the module's port, tested under Node.
 */

/**
 * A message named so it survives: an account and its Message-ID. SQLite gives a deleted row's id to the next one, so a
 * notification that named only a conversation's id could archive another conversation by the time its action came
 * (Astra's review, 1); the name is resolved again when the tap or the action comes, and one that's gone does nothing.
 */
export interface MessageRef {
  accountId: number;
  rfcMessageId: string;
}

/** what a notification carries for a tap or an action (JSON in its userInfo; the digits never: Copy is native) */
export interface NoticeData {
  target: NoticeTarget;
  /** the one conversation it was about when posted, for the sweeps (a removal only) */
  threadId?: number;
  /** its newest message (a code's own message), for Archive, Mark as Read, Copy and a tap */
  ref?: MessageRef;
  /** a code's end: swept once past it */
  expiresAt?: number;
  /** another device's alert, as its extension opened it (`ref` absent: too long to carry) or left it: where it is is asked of yours, on a tap or a sweep */
  alert?: AlertName;
}

const isId = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;

function refOf(v: unknown): MessageRef | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!isId(o.accountId) || typeof o.rfcMessageId !== "string" || !o.rfcMessageId || o.rfcMessageId.length > MESSAGE_ID_MAX) return null;
  return { accountId: o.accountId, rfcMessageId: o.rfcMessageId };
}

function alertOf(v: unknown): AlertName | null {
  if (!v || typeof v !== "object") return null;
  const { holds, ref, id } = v as Record<string, unknown>;
  if (typeof id === "string" && id) return { id };
  if (typeof holds !== "string" || !holds) return null;
  return { holds, ...(typeof ref === "string" && ref && ref.length <= MESSAGE_ID_MAX && { ref }) };
}

/** a notification's data as an earlier post wrote it; null for anything else (an older build's, a broken one) */
export function parseNoticeData(text: string): NoticeData | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const target = o.target as Record<string, unknown> | null | undefined;
  if (!target || typeof target !== "object") return null;
  let parsed: NoticeTarget;
  if (target.to === "thread" && isId(target.threadId)) parsed = { to: "thread", threadId: target.threadId, ...(isId(target.accountId) && { accountId: target.accountId }) };
  else if (target.to === "inbox" && (target.accountId === null || isId(target.accountId))) parsed = { to: "inbox", accountId: target.accountId };
  else if (target.to === "whatMatters" || target.to === "followups") parsed = { to: target.to };
  else if (target.to === "calendar") parsed = { to: "calendar", ...(Number.isSafeInteger(target.day) && { day: target.day as number }) };
  else return null;
  const ref = refOf(o.ref);
  const alert = alertOf(o.alert);
  return {
    target: parsed,
    ...(isId(o.threadId) && { threadId: o.threadId }),
    ...(ref && { ref }),
    ...(Number.isSafeInteger(o.expiresAt) && { expiresAt: o.expiresAt as number }),
    ...(alert && { alert }),
  };
}

/**
 * A notification's data, whoever put it there. None at all: another device's alert iOS showed without its extension, so its
 * own id is all that names it (all Terno posts itself carries a target).
 */
export function noticeData({ id, data }: Pick<DeliveredNotice, "id" | "data">): NoticeData | null {
  return data === "{}" ? { target: { to: "inbox", accountId: null }, alert: { id } } : parseNoticeData(data);
}

/** another device's alert still in its general words */
const unopened = (d: Pick<DeliveredNotice, "id" | "data">): boolean => "id" in (noticeData(d)?.alert ?? {});

/** iOS's group for a notice: one conversation's together, a burst by its account, codes and What matters apart */
export function threadOf(notice: MailNotice, target: NoticeTarget): string {
  if (notice.kind === "code") return "codes";
  switch (target.to) {
    case "thread":
      return `thread-${target.threadId}`;
    case "inbox":
      return target.accountId === null ? "inbox" : `inbox-${target.accountId}`;
    case "whatMatters":
      return "matters";
    case "followups":
      return "followups";
    case "calendar":
      return "calendar";
  }
}

/**
 * The actions a notice offers: Archive and Mark as Read only on new mail of one conversation that shows who and what
 * (a burst, a reminder or a redacted notice names nothing to act on) and that is named durably (`ref`); Copy on a code
 * whose digits came, as the desktop's
 */
export function categoryOf(notice: MailNotice, target: NoticeTarget, code: string | undefined, ref: MessageRef | null = null): "" | "mail" | "code" {
  if (notice.kind === "code") return code !== undefined && isId(notice.messageId) ? "code" : "";
  if (notice.kind === undefined && target.to === "thread" && notice.count === 1 && notice.senders.length > 0 && ref) return "mail";
  return "";
}

/** how yours names a notice's message when it's posted (its store), resolved again when it's answered */
export interface NoticeNames {
  /** a conversation's newest message's Message-ID */
  threadRef(threadId: number): Promise<string | null>;
  /** a message's Message-ID */
  messageRef(messageId: number): Promise<string | null>;
}

/** the name of what a notice is about: a code's message, or one conversation's newest; none for a burst */
async function nameOf(notice: MailNotice, target: NoticeTarget, names: NoticeNames): Promise<MessageRef | null> {
  const accountId = notice.accountId;
  if (!isId(accountId)) return null;
  const rfcMessageId = notice.kind === "code" ? (isId(notice.messageId) ? await names.messageRef(notice.messageId) : null) : target.to === "thread" ? await names.threadRef(target.threadId) : null;
  return rfcMessageId ? { accountId, rfcMessageId } : null;
}

/** a store's names, for the engine's host */
export function storeNames(store: Pick<MailStore, "links" | "drafts">): NoticeNames {
  return {
    threadRef: async (threadId) => (await store.links.newest([threadId])).get(threadId) ?? null,
    messageRef: (messageId) => store.drafts.messageRef(messageId),
  };
}

/** where a name points now in a store: the message and its conversation, or null once it's gone */
export function storeFind(store: Pick<MailStore, "drafts">): (ref: MessageRef) => Promise<{ messageId: number; threadId: number } | null> {
  return async (ref) => {
    const found = await store.drafts.findMessage(ref.accountId, ref.rfcMessageId);
    return found ? { messageId: found.id, threadId: found.threadId } : null;
  };
}

export interface PhoneAttentionDeps {
  /** the app is on the screen: new mail and codes aren't posted (the list is in front of the person) */
  active(): boolean;
  now(): number;
  log?(message: string, error: unknown): void;
}

export interface PhoneAttention {
  /** the engine's `AttentionHost` for yours: its notices named through its store */
  host(names: NoticeNames): AttentionHost;
  /** the categories' buttons in the phone's language, once a launch (iOS keeps them; a new language replaces them) */
  categories(): void;
  /**
   * Every post and badge write still under way (a failed post tried once more), waited for up to `withinMs`: a background
   * check isn't over until iOS has what it said (Astra's review, 11). True when nothing is left unsaid.
   */
  posted(withinMs: number): Promise<boolean>;
  /** iOS's badge permission may have just come: the badge is written again, whatever was written before (Astra's review, 14) */
  reapplyBadge(): void;
  /** a conversation was opened or acted on: its notifications go, as reading it in Apple Mail takes them away */
  sweepThreads(threadIds: readonly number[]): Promise<void>;
  /** plan 540 stage 3: how an alert's conversation is found in yours (null: not here), once yours can be asked */
  findAlerts(find: FindAlert): void;
  /** codes past their end go (the desktop removes them on a timer, which a suspended phone can't keep) */
  sweepCodes(): Promise<void>;
  sweepReminders(current: ReadonlySet<number>): Promise<void>;
  /** the sample mail opened, or notifications were turned off: nothing of yours stays, and the badge goes */
  clear(): Promise<void>;
}

/** posts that failed, kept to be tried again (at most this many: the newest win) */
const MAX_UNPOSTED = 20;

type Shown = Parameters<AttentionHost["notify"]>[2];
/** a notification on its way to iOS, and who is told whether iOS took it */
interface Posting { notice: PostedNotice; shown?: Shown }

export function phoneAttention(port: Pick<LifecyclePort, "post" | "remove" | "delivered" | "setBadge" | "setCategories">, deps: PhoneAttentionDeps): PhoneAttention {
  /** the number the badge should show, and the one iOS last took (null: none, or it may not have shown it) */
  let desiredBadge: number | null = null;
  let appliedBadge: number | null = null;
  let writingBadge = false;
  /** posts and badge writes under way (they never reject) */
  const outstanding = new Set<Promise<void>>();
  /** posts go one at a time, in the order they were said (a burst's later notice replaces its earlier one under one id) */
  let posting: Promise<void> = Promise.resolve();
  /** posts iOS refused, by id, until one goes through */
  const unposted = new Map<string, Posting>();
  let findAlert: FindAlert = async () => null;
  const failed = (what: string) => (error: unknown) => deps.log?.(`[notices] ${what}`, error);

  const track = (work: Promise<void>) => {
    const p = work.catch(failed("work"));
    outstanding.add(p);
    void p.finally(() => outstanding.delete(p));
  };

  /** plan 540: waited for as the posts are (`posted`), and never holding up the next one */
  const tell = ({ shown }: Posting, taken: boolean) => {
    if (shown) track((async () => shown(taken))());
  };

  /** a notification made, posted after those before it; one iOS refuses is kept to try again */
  const post = (make: () => Promise<Posting>) =>
    track(
      (posting = posting.then(async () => {
        const p = await make();
        const { id } = p.notice;
        await port.post(p.notice).then(
          () => {
            unposted.delete(id);
            tell(p, true);
          },
          (error: unknown) => {
            failed("post")(error);
            unposted.delete(id);
            unposted.set(id, p);
            for (const [oldest, lost] of unposted) {
              if (unposted.size <= MAX_UNPOSTED) break;
              unposted.delete(oldest);
              tell(lost, false);
            }
          },
        );
      })),
    );

  /** the badge iOS should show, written until what it took is what's wanted (one write at a time) */
  const writeBadge = () => {
    if (writingBadge || desiredBadge === null || desiredBadge === appliedBadge) return;
    writingBadge = true;
    const n = desiredBadge;
    track(
      port.setBadge(n).then(
        () => {
          appliedBadge = n;
          writingBadge = false;
          writeBadge();
        },
        (error: unknown) => {
          appliedBadge = null;
          writingBadge = false;
          failed("badge")(error);
        },
      ),
    );
  };

  /** the delivered notifications `pick` chooses, taken away */
  const sweep = async (pick: (thread: string, data: NoticeData | null, id: string) => boolean) => {
    const ids = (await port.delivered()).filter((d) => pick(d.thread, parseNoticeData(d.data), d.id)).map((d) => d.id);
    if (ids.length) port.remove(ids);
  };

  const notify = (names: NoticeNames, notice: MailNotice, code?: string, shown?: Shown) => {
    // Apple Mail's way: what's new is on the screen already; reminders, promises and the brief still come
    if ((notice.kind === undefined || notice.kind === "code") && deps.active()) return void shown?.(true);
    const target = noticeTarget(notice);
    const text = noticeText(notice);
    // named at once, while the message is surely there (the notice is a moment old); posted in its turn
    const made = (async (): Promise<PostedNotice> => {
      const ref = await nameOf(notice, target, names).catch(() => null);
      const category = categoryOf(notice, target, code, ref);
      // it takes the place of an alert that made its sound already
      const quiet = await port.delivered().then((all) => all.some((d) => d.id === notice.id && unopened(d)), () => false);
      const data: NoticeData = {
        target,
        ...(target.to === "thread" && { threadId: target.threadId }),
        ...(ref && { ref }),
        ...(notice.kind === "code" && notice.expiresAt !== undefined && { expiresAt: notice.expiresAt }),
      };
      return {
        // the backend's id: the same burst replaces its notification, as the web's tag does
        id: notice.id,
        title: text.title,
        subtitle: text.subtitle,
        body: text.body,
        thread: threadOf(notice, target),
        category,
        data: JSON.stringify(data),
        ...(quiet && { quiet }),
        ...(category === "code" && code !== undefined && notice.expiresAt !== undefined && { code, expiresAt: notice.expiresAt }),
      };
    })();
    post(async () => ({ notice: await made, shown }));
  };

  return {
    host: (names) => ({
      badge(count) {
        desiredBadge = Math.max(0, Math.floor(count));
        writeBadge();
      },
      notify: (notice, code, shown) => notify(names, notice, code, shown),
    }),

    categories() {
      port.setCategories([
        { id: "mail", actions: [{ id: "archive", title: t("actions.archive") }, { id: "markRead", title: t("actions.markRead") }] },
        { id: "code", actions: [{ id: "copy", title: t("notify.copy") }] },
      ]);
    },

    async posted(withinMs) {
      // what iOS refused goes again, once each (one refused again is kept again)
      const again = [...unposted.values()];
      unposted.clear();
      for (const p of again) post(async () => p);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const all = (async () => {
        // a post can start another (a name resolved, then the post): until none is left
        while (outstanding.size) await Promise.all(outstanding);
      })();
      const done = await Promise.race([all.then(() => true), new Promise<false>((resolve) => (timer = setTimeout(() => resolve(false), Math.max(0, withinMs))))]);
      clearTimeout(timer);
      return done && unposted.size === 0;
    },

    reapplyBadge() {
      appliedBadge = null;
      writeBadge();
    },

    findAlerts(find) {
      findAlert = find;
    },

    async sweepThreads(threadIds) {
      const ids = new Set(threadIds);
      try {
        const alerts = new Set<string>();
        for (const d of await port.delivered()) {
          const alert = noticeData(d)?.alert;
          const threadId = alert && (await findAlert(alert, threadIds))?.threadId;
          if (threadId && ids.has(threadId)) alerts.add(d.id);
        }
        await sweep((thread, data, id) => alerts.has(id) || (data?.threadId !== undefined && ids.has(data.threadId)) || [...ids].some((t) => thread === `thread-${t}`));
      } catch (error) {
        failed("sweep")(error);
      }
    },

    async sweepReminders(current) {
      const obsolete = (_thread: string, data: NoticeData | null, id: string) =>
        id.startsWith("reminder-") && (data?.threadId === undefined ? current.size === 0 : !current.has(data.threadId));
      await posting;
      for (const [id, { notice }] of unposted) if (obsolete(notice.thread, parseNoticeData(notice.data), id)) unposted.delete(id);
      await sweep(obsolete).catch(failed("sweep"));
    },

    sweepCodes() {
      const now = deps.now();
      return sweep((_thread, data) => data?.expiresAt !== undefined && data.expiresAt <= now).catch(failed("sweep"));
    },

    async clear() {
      await sweep(() => true).catch(failed("clear"));
      unposted.clear();
      desiredBadge = 0;
      writeBadge();
      await Promise.all(outstanding);
    },
  };
}

/** where a name points now: the message and its conversation, or null once it's gone */
export type FindMessage = (ref: MessageRef) => Promise<{ messageId: number; threadId: number } | null>;

/** plan 540 stage 3: an alert's mailbox and conversation here (`threadId` null: not here yet); `among`: only whether it's one of these conversations, checking no mailbox */
export type FindAlert = (alert: AlertName, among?: readonly number[]) => Promise<{ accountId: number; threadId: number | null } | null>;

/** What the backend asks of this phone for other devices' alerts; none in a build from before the extension. */
export function noticePort(port: Pick<LifecyclePort, "permission" | "delivered" | "remove" | "keepNoticeKeys" | "shownNotices">): PhoneNoticePort | undefined {
  const { keepNoticeKeys, shownNotices } = port;
  if (!keepNoticeKeys || !shownNotices) return undefined;
  return {
    allowed: async () => ["granted", "provisional"].includes(await port.permission()),
    keep: (keys) => keepNoticeKeys.call(port, keys && JSON.stringify({ ...keys, noSubject: t("common.noSubject") })),
    // one still in general words doesn't count: the phone's own notice, with who and what, takes its place under the same id
    shown: async () => {
      const said = (await port.delivered()).filter((d) => !unopened(d));
      return [...new Set([...(await shownNotices.call(port)), ...said.map((d) => d.id)])];
    },
    async covered(ids) {
      const left = (await port.delivered()).filter((d) => ids.includes(d.id) && unopened(d)).map((d) => d.id);
      if (left.length) port.remove(left);
    },
  };
}

/**
 * Where a tap opens now: a conversation through its message's name (gone, or never named: its account's Inbox, since an
 * id alone may name another conversation by now); anything else as it was posted
 */
export async function tapTarget(data: NoticeData, find: FindMessage, findAlert?: FindAlert): Promise<NoticeTarget> {
  if (data.alert) {
    const at = await findAlert?.(data.alert).catch(() => null);
    if (at) return at.threadId === null ? { to: "inbox", accountId: at.accountId } : { to: "thread", threadId: at.threadId, accountId: at.accountId };
  }
  if (data.target.to !== "thread") return data.target;
  const accountId = data.ref?.accountId ?? data.target.accountId ?? null;
  const found = data.ref ? await find(data.ref).catch(() => null) : null;
  return found ? { to: "thread", threadId: found.threadId, ...(accountId !== null && { accountId }) } : { to: "inbox", accountId };
}

export interface ResponseDeps {
  /** a tap: what to open, once yours is on the screen (`pendingOpen`) */
  open(data: NoticeData): void;
  /** where a message's name points now in yours */
  find: FindMessage;
  /** Archive or Mark as Read on yours: resolves once the op is stored (it waits for the network if there's none) */
  act(threadId: number, action: "archive" | "markRead"): Promise<void>;
  /** Copy: the digits are on the pasteboard already (native); the backend reads the conversation as an in-app copy does */
  copied(messageId: number): Promise<void>;
  sweepThreads(threadIds: readonly number[]): Promise<void>;
  log?(message: string, error: unknown): void;
}

/**
 * A tap or an action from a notification (§4). An action's `responseDone` comes only after its work is stored, and
 * always, so iOS never waits out the module's 25 s for nothing; an action whose message is gone does nothing (its name
 * is resolved now, never its old id: Astra's review, 1).
 */
export async function answerResponse(e: ResponseEvent, port: Pick<LifecyclePort, "responseDone">, deps: ResponseDeps): Promise<void> {
  const data = noticeData(e);
  try {
    if (!data) return;
    if (e.action === "open") return deps.open(data);
    if (!data.ref || !(e.action === "archive" || e.action === "markRead" || e.action === "copy")) return;
    const found = await deps.find(data.ref);
    if (!found) return;
    if (e.action === "copy") return await deps.copied(found.messageId);
    await deps.act(found.threadId, e.action);
    await deps.sweepThreads(data.threadId !== undefined && data.threadId !== found.threadId ? [found.threadId, data.threadId] : [found.threadId]);
  } catch (error) {
    deps.log?.(`[notices] ${e.action} didn't finish`, error);
  } finally {
    if (e.action !== "open") port.responseDone(e.key);
  }
}

/** a tap waiting for yours: where it opens is worked out once yours is open (its message's name, resolved then) */
export interface PendingTap {
  resolve(): Promise<NoticeTarget>;
}

/**
 * A tap, kept until yours is on the screen to open it (a cold launch's tap comes before any screen): the latest only,
 * taken once.
 */
export function pendingOpen() {
  let tap: PendingTap | null = null;
  let last: PendingTap | null = null;
  const listeners = new Set<() => void>();
  return {
    set(next: PendingTap) {
      tap = last = next;
      for (const l of listeners) l();
    },
    take(): PendingTap | null {
      const taken = tap;
      tap = null;
      return taken;
    },
    peek: () => tap,
    /** no other tap came since this one */
    latest: (of: PendingTap) => last === of,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
