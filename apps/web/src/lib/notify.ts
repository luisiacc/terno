/**
 * Plan 41 in the page. Desktop: main shows the badge and the notifications,
 * and a click comes back here to open its conversation. Elsewhere (the web,
 * a browser on the dev backend) the page does both: the unread count on the
 * installed app's icon where the browser has setAppBadge, and a notification
 * for the backend's `notify` event while this tab is hidden.
 */
import { BRIEF_NOTICE_THREAD, EVENT_NOTICE_THREAD, FOLLOWUPS_NOTICE_THREAD, inAllInbox } from "@terno/core";
import { calendarCommands } from "~/calendar/state";
import { openFeedback } from "~/state/feedback";
import { followupsOffered, todayOffered } from "~/lib/ai";
import { badgeCount, noticeText, type MailNotice } from "@terno/core";
import { client } from "~/rpc/connection";
import { setSurface } from "~/lib/surface";
import { reconcileSettings } from "~/lib/appearance";
import { closePage, listCovered, openThread } from "~/lib/page";
import { getApp, getSelectionWriteRevision, navigate, overInbox, ownList, setApp, useApp } from "~/state/app";
import { pillAt } from "~/lib/pill-memory";
import { focusIntent, installFocusIntent } from "~/lib/focus-intent";
import { noticeSpace, switchSpace } from "~/lib/spaces";
import { reloadList } from "~/state/list";
import { openMailLink, supersedeMailLink } from "~/lib/mail-links";
import { openMailto, supersedeMailto } from "~/lib/write-to";
import { proLinkOpened } from "~/lib/pro-account";

type BadgeNavigator = Navigator & { setAppBadge?(n?: number): Promise<void>; clearAppBadge?(): Promise<void> };

const desktop = () => typeof window !== "undefined" && !!window.ternoDesktop;

/** The browser can put a number on the installed app's icon. */
export const badgeSupported = (): boolean => !desktop() && typeof (navigator as BadgeNavigator).setAppBadge === "function";

/** set when the browser refused to build one (mobile browsers only show them through a service worker) */
let constructorRefused = false;

/** The browser can show a notification from this page (the constructor exists and didn't refuse; see show()). */
export const pageNotificationsSupported = (): boolean => !desktop() && typeof Notification === "function" && !constructorRefused;

/**
 * A notification's click: the unified Inbox with that conversation open (or
 * just the Inbox). One operation: dialogs close, the Inbox loads, and the
 * reload keeps this selection instead of picking the first row. Plan 238: mail
 * of an account out of the all-accounts Inbox opens that account's Inbox instead.
 */
export function openFromNotice(threadId: number | null, accountId?: number): void {
  // plan 475: an event's alert opens Calendar on today (where the event is); mail opens in Mail, never under it (Astra review #8)
  if (threadId === EVENT_NOTICE_THREAD) {
    if (getApp().dialog) setApp({ dialog: null });
    setSurface("calendar");
    return calendarCommands.today();
  }
  setSurface("mail");
  // plan 326: a notice of one conversation that names no account (a reminder's, a follow-up's), in a space: its account
  // is read first, so it opens in the space that holds it (a newer open meanwhile wins)
  if (accountId === undefined && threadId !== null && threadId > 0 && getApp().spaceId !== null) {
    const mine = ++noticeSeq;
    // the user's own move while it's read wins too (another conversation, another space), as a mail link's does
    installFocusIntent();
    const selection = getSelectionWriteRevision();
    const moved = focusIntent.seq;
    const space = getApp().spaceId;
    void client.call("threads.get", { threadId }).then((d) => d.thread.accountId, () => undefined).then((owner) => {
      if (mine === noticeSeq && selection === getSelectionWriteRevision() && moved === focusIntent.seq && space === getApp().spaceId) openNotice(threadId, owner);
    });
    return;
  }
  noticeSeq++;
  openNotice(threadId, accountId);
}

let noticeSeq = 0;

function openNotice(threadId: number | null, accountId?: number): void {
  // plan 326: every space notifies; a notice of mail outside the window's space opens it where it is: the first space
  // holding its account, else every account (a notice for several accounts, or the brief, is every account's)
  const to = noticeSpace(getApp(), threadId !== null && threadId < 0 ? undefined : accountId);
  if (to !== undefined) switchSpace(to);
  const s = getApp();
  // plan 145: the brief's notice opens Today
  if (threadId === BRIEF_NOTICE_THREAD) {
    if (todayOffered(s)) {
      if (s.dialog) setApp({ dialog: null });
      return navigate({ today: true });
    }
    // no Today any more: the Inbox, as a notice with no thread opens
    threadId = null;
  }
  // plan 350: follow-ups of several conversations open Follow-ups (they're never on the Inbox's top)
  if (threadId === FOLLOWUPS_NOTICE_THREAD) {
    if (followupsOffered(s)) {
      if (s.dialog) setApp({ dialog: null });
      return navigate({ followups: true });
    }
    threadId = null;
  }
  if (s.dialog) setApp({ dialog: null });
  const account = accountId === undefined ? undefined : s.accounts.find((a) => a.id === accountId);
  // (in a space, its Inbox holds every one of its accounts: plan 326)
  const inbox = account && !inAllInbox(account) && s.spaceId === null ? account.id : null;
  // plan 578: several new messages open on Important, not on the newsletters or promotions last looked at (All holds them
  // too); plan 579: that Inbox's own pill, which this doesn't change (`remembered`)
  const there = overInbox(s) && s.accountId === inbox ? s.inboxPill : pillAt({ ...s, accountId: inbox });
  const inboxPill = threadId === null && (there === "newsletters" || there === "promotions") ? "main" : undefined;
  // a Gmail tab, a folder or a list of its own is not the Inbox either (Codex code review of plan 238, round 2)
  if (s.view !== "inbox" || s.accountId !== inbox || s.categoryId !== null || s.reviewCategoryId !== null || s.query !== "" || s.gmailTab !== null || s.folder !== null || ownList(s) || (inboxPill && inboxPill !== s.inboxPill)) navigate({ view: "inbox", accountId: inbox, categoryId: null, reviewCategoryId: null, inboxPill });
  // a selection (Split shows its bar in the reader) ends: the conversation is what was asked for (Codex code review #7)
  else if (s.checked.size || s.scope) setApp({ checked: new Set(), scope: null });
  if (threadId === null) {
    // List: the Inbox itself, not the page over it (a draft is kept the way Esc keeps it) (Codex code review #8)
    if (listCovered()) closePage();
    return;
  }
  openThread(threadId);
  // supersedes the navigation's own reload (which would select row 0)
  void reloadList({ keepSelection: true });
}

/**
 * The page's notifications, closed when it loses its backend (a takeover): a click must never drive a page without one.
 * Plan 335: with a code's expiry timer, let go of at once (a browser ignores close() on one still loading: when it shows
 * after, it closes itself; Codex code review #6).
 */
const live = new Map<Notification, ReturnType<typeof setTimeout> | undefined>();

function letGo(n: Notification): void {
  clearTimeout(live.get(n));
  live.delete(n);
}

export function closePageNotifications(): void {
  for (const n of live.keys()) {
    letGo(n);
    n.close();
  }
}

/** The tag: the same burst replaces itself, scoped to this mailbox (the web keeps several by name). */
function tagOf(notice: MailNotice): string {
  const mailbox = new URLSearchParams(location.search).get("mailbox") || "terno";
  return `${mailbox}:${notice.id}`;
}

function show(notice: MailNotice): void {
  const s = getApp().settings;
  if (!s?.notifications || !pageNotificationsSupported() || Notification.permission !== "granted") return;
  // a visible tab already shows the mail (a reminder is asked for: it shows anyway, and so does an event's alert, which
  // nothing in the page says: Astra round 2 #9)
  if (document.visibilityState !== "hidden" && notice.kind !== "reminder" && notice.kind !== "followup" && notice.kind !== "brief" && notice.kind !== "event") return;
  // plan 335: a code no longer offered isn't worth a notification
  if (notice.kind === "code" && (notice.expiresAt ?? 0) <= Date.now()) return;
  const { title, subtitle, body } = noticeText(notice);
  let n: Notification;
  try {
    n = new Notification(title, { body: [subtitle, body].filter(Boolean).join("\n"), tag: tagOf(notice) });
  } catch {
    // this browser won't build one from a page (mobile: only through a service worker): off, the row hidden, no
    // more work in the backend (Codex code review #9)
    constructorRefused = true;
    void turnOff();
    return;
  }
  // plan 335: a code's notice goes when its code stops being offered
  live.set(n, notice.kind === "code" ? setTimeout(() => (letGo(n), n.close()), notice.expiresAt! - Date.now()) : undefined);
  n.onshow = () => {
    if (!live.has(n)) n.close();
  };
  n.onerror = () => letGo(n);
  n.onclick = () => {
    window.focus();
    n.close();
    openFromNotice(notice.threadId, notice.accountId);
  };
  n.onclose = () => letGo(n);
}

/** Saved on, but this browser won't show them: off, so the backend does no work for nothing and the switch says the truth. */
async function reconcilePermission(): Promise<void> {
  const s = getApp().settings;
  if (desktop() || !s?.notifications) return;
  if (pageNotificationsSupported() && Notification.permission === "granted") return;
  await turnOff();
}

async function turnOff(): Promise<void> {
  try {
    setApp({ settings: reconcileSettings(await client.call("settings.update", { notifications: false })) });
  } catch {
    // the next start tries again
  }
}

let shownBadge = 0;
function syncBadge(): void {
  const nav = navigator as BadgeNavigator;
  // plan 326: every account's, as the Dock's is (every space notifies), whatever space the window is in
  const { settings, wholeCounts: counts } = getApp();
  // plan 207: the sidebar's one number, the first screen's
  const n = badgeCount(settings?.dockBadge === true, settings?.firstScreen, counts, shownBadge);
  shownBadge = n;
  const done = n > 0 ? nav.setAppBadge?.(n) : nav.clearAppBadge?.();
  // not installed, or not allowed: nothing to show
  void done?.catch(() => {});
}

/** At the end of boot (history restored, the first list asked for): a click main queued is delivered only now. */
export function startAttention(): void {
  if (desktop()) {
    // plan 201: or a link to an email; whichever came last wins
    window.ternoDesktop?.onOpen?.((target) => {
      // plan 332: Help → Send Feedback… (about Terno, not mail: nothing waiting gives way to it)
      if (target.kind === "feedback") return openFeedback();
      // plan 343: the page after paying for Pro; it opens nothing, so nothing waiting gives way to it (Codex code review #11)
      if (target.kind === "pro") return proLinkOpened();
      // plan 326: a notice still reading its conversation's account gives way to anything newer
      if (target.kind !== "thread") noticeSeq++;
      // plan 313: an email link still waiting (no account yet) gives way to anything newer
      if (target.kind !== "mailto") supersedeMailto();
      if (target.kind === "link") return void openMailLink(target.id);
      supersedeMailLink();
      // plan 313: an email link from another app (Terno is the default email app)
      if (target.kind === "mailto") return openMailto(target.draft);
      openFromNotice(target.threadId, target.accountId);
    });
    return;
  }
  if (badgeSupported()) {
    syncBadge();
    let last = "";
    useApp.subscribe((s) => {
      const key = `${s.settings?.dockBadge}:${s.settings?.firstScreen}:${s.wholeCounts.inboxUnread}:${s.wholeCounts.today}`;
      if (key === last) return;
      last = key;
      syncBadge();
    });
  }
  client.on("notify", show);
  // the web: a tab that lost its mailbox (taken over, stopped) lets go of what it showed
  if (import.meta.env.VITE_TARGET === "web")
    void import("~/web/lifecycle").then(({ useWeb }) =>
      useWeb.subscribe((s) => {
        if (s.phase !== "ready") closePageNotifications();
      }),
    );
  void reconcilePermission();
  // a permission taken away later (the site's settings) turns the setting off too
  void navigator.permissions
    ?.query({ name: "notifications" as PermissionName })
    .then((status) => status.addEventListener("change", () => void reconcilePermission()))
    .catch(() => {});
}
