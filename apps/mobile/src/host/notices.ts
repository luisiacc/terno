import { noticeTarget, type NoticeTarget } from "@terno/client/notice-target";
import { noticeText, type MailNotice } from "@terno/core";
import { t } from "@terno/i18n";
import type { LifecyclePort, ResponseEvent } from "./lifecycle-native";

/**
 * Plan 381 §4: the phone's `AttentionHost`, for yours only (the sample mail notifies nothing). The backend decides who
 * is told and when, as on the desktop; this words it in the phone's language and posts it to Notification Center, grouped
 * per conversation, with actions only where they're exact. Plain TS over the module's port, tested under Node.
 */

/** what a notification carries for a tap or an action (JSON in its userInfo; the digits never: Copy is native) */
export interface NoticeData {
  target: NoticeTarget;
  /** the one conversation it's about, for Archive, Mark as Read and the sweeps */
  threadId?: number;
  /** a code's message, for `codeCopied` */
  messageId?: number;
  /** a code's end: swept once past it */
  expiresAt?: number;
}

const isId = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;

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
  else return null;
  return {
    target: parsed,
    ...(isId(o.threadId) && { threadId: o.threadId }),
    ...(isId(o.messageId) && { messageId: o.messageId }),
    ...(Number.isSafeInteger(o.expiresAt) && { expiresAt: o.expiresAt as number }),
  };
}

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
  }
}

/**
 * The actions a notice offers: Archive and Mark as Read only on new mail of one conversation that shows who and what
 * (a burst, a reminder or a redacted notice names nothing to act on); Copy on a code whose digits came, as the desktop's
 */
export function categoryOf(notice: MailNotice, target: NoticeTarget, code: string | undefined): "" | "mail" | "code" {
  if (notice.kind === "code") return code !== undefined && isId(notice.messageId) ? "code" : "";
  if (notice.kind === undefined && target.to === "thread" && notice.count === 1 && notice.senders.length > 0) return "mail";
  return "";
}

export interface PhoneAttentionDeps {
  /** the app is on the screen: new mail and codes aren't posted (the list is in front of the person) */
  active(): boolean;
  now(): number;
  log?(message: string, error: unknown): void;
}

export interface PhoneAttention {
  badge(count: number): void;
  notify(notice: MailNotice, code?: string): void;
  /** the categories' buttons in the phone's language, once a launch (iOS keeps them; a new language replaces them) */
  categories(): void;
  /** a conversation was opened or acted on: its notifications go, as reading it in Apple Mail takes them away */
  sweepThreads(threadIds: readonly number[]): Promise<void>;
  /** codes past their end go (the desktop removes them on a timer, which a suspended phone can't keep) */
  sweepCodes(): Promise<void>;
  /** the sample mail opened, or notifications were turned off: nothing of yours stays, and the badge goes */
  clear(): Promise<void>;
}

export function phoneAttention(port: Pick<LifecyclePort, "post" | "remove" | "delivered" | "setBadge" | "setCategories">, deps: PhoneAttentionDeps): PhoneAttention {
  let shownBadge: number | null = null;
  const failed = (what: string) => (error: unknown) => deps.log?.(`[notices] ${what}`, error);

  /** the delivered notifications `pick` chooses, taken away */
  const sweep = async (pick: (thread: string, data: NoticeData | null) => boolean) => {
    const ids = (await port.delivered()).filter((d) => pick(d.thread, parseNoticeData(d.data))).map((d) => d.id);
    if (ids.length) port.remove(ids);
  };

  return {
    badge(count) {
      const n = Math.max(0, Math.floor(count));
      if (n === shownBadge) return;
      shownBadge = n;
      void port.setBadge(n).catch(failed("badge"));
    },

    notify(notice, code) {
      // Apple Mail's way: what's new is on the screen already; reminders, promises and the brief still come
      if ((notice.kind === undefined || notice.kind === "code") && deps.active()) return;
      const target = noticeTarget(notice);
      const text = noticeText(notice);
      const category = categoryOf(notice, target, code);
      const data: NoticeData = {
        target,
        ...(target.to === "thread" && { threadId: target.threadId }),
        ...(notice.kind === "code" && isId(notice.messageId) && { messageId: notice.messageId }),
        ...(notice.kind === "code" && notice.expiresAt !== undefined && { expiresAt: notice.expiresAt }),
      };
      void port
        .post({
          // the backend's id: the same burst replaces its notification, as the web's tag does
          id: notice.id,
          title: text.title,
          subtitle: text.subtitle,
          body: text.body,
          thread: threadOf(notice, target),
          category,
          data: JSON.stringify(data),
          ...(category === "code" && code !== undefined && notice.expiresAt !== undefined && { code, expiresAt: notice.expiresAt }),
        })
        .catch(failed("post"));
    },

    categories() {
      port.setCategories([
        { id: "mail", actions: [{ id: "archive", title: t("actions.archive") }, { id: "markRead", title: t("actions.markRead") }] },
        { id: "code", actions: [{ id: "copy", title: t("notify.copy") }] },
      ]);
    },

    sweepThreads(threadIds) {
      const ids = new Set(threadIds);
      return sweep((thread, data) => (data?.threadId !== undefined && ids.has(data.threadId)) || [...ids].some((id) => thread === `thread-${id}`)).catch(failed("sweep"));
    },

    sweepCodes() {
      const now = deps.now();
      return sweep((_thread, data) => data?.expiresAt !== undefined && data.expiresAt <= now).catch(failed("sweep"));
    },

    async clear() {
      await sweep(() => true).catch(failed("clear"));
      shownBadge = 0;
      await port.setBadge(0).catch(failed("badge"));
    },
  };
}

export interface ResponseDeps {
  /** a tap: what to open, once yours is on the screen (`pendingOpen`) */
  open(target: NoticeTarget): void;
  /** Archive or Mark as Read on yours: resolves once the op is stored (it waits for the network if there's none) */
  act(threadId: number, action: "archive" | "markRead"): Promise<void>;
  /** Copy: the digits are on the pasteboard already (native); the backend reads the conversation as an in-app copy does */
  copied(messageId: number): Promise<void>;
  sweepThreads(threadIds: readonly number[]): Promise<void>;
  log?(message: string, error: unknown): void;
}

/**
 * A tap or an action from a notification (§4). An action's `responseDone` comes only after its work is stored, and
 * always, so iOS never waits out the module's 25 s for nothing; an action whose conversation is gone does nothing.
 */
export async function answerResponse(e: ResponseEvent, port: Pick<LifecyclePort, "responseDone">, deps: ResponseDeps): Promise<void> {
  const data = parseNoticeData(e.data);
  try {
    if (!data) return;
    if (e.action === "open") return deps.open(data.target);
    if ((e.action === "archive" || e.action === "markRead") && data.threadId !== undefined) {
      await deps.act(data.threadId, e.action);
      await deps.sweepThreads([data.threadId]);
    } else if (e.action === "copy" && data.messageId !== undefined) {
      await deps.copied(data.messageId);
    }
  } catch (error) {
    deps.log?.(`[notices] ${e.action} didn't finish`, error);
  } finally {
    if (e.action !== "open") port.responseDone(e.key);
  }
}

/**
 * A tap's destination, kept until yours is on the screen to open it (a cold launch's tap comes before any screen):
 * the latest only, taken once.
 */
export function pendingOpen() {
  let target: NoticeTarget | null = null;
  const listeners = new Set<() => void>();
  return {
    set(next: NoticeTarget) {
      target = next;
      for (const l of listeners) l();
    },
    take(): NoticeTarget | null {
      const taken = target;
      target = null;
      return taken;
    },
    peek: () => target,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
