/**
 * Plan 41 in main: the Dock badge and system notifications, from what the
 * backend reports over the parent port (validated again here), and a
 * notification's click opening its conversation in a window, once that
 * window's page listens. Electron stays behind the deps, so this is tested
 * with fakes.
 *
 * Plan 335: a verification code's notice, with Copy: never while a Terno window has focus (the pill is right there),
 * taken away from Notification Center when its code stops being offered.
 */
import { BRIEF_NOTICE_THREAD, CODE_CLOCK_SKEW, CODE_MAX_AGE, EVENT_NOTICE_THREAD, FOLLOWUPS_NOTICE_THREAD } from "@terno/core";
import { badgeText, NOTICE_SENDERS, noticeText, type MailNotice } from "@terno/core";
import { t } from "@terno/i18n";
import type { OpenTarget } from "@terno/core/mail-link";

const MAX_TEXT = 300;
/** live notifications kept so their click handlers survive garbage collection */
export const MAX_LIVE = 20;
/** plan 335: code notices kept (each until its code expires); the oldest go first */
export const MAX_LIVE_CODES = 10;
/** plan 335: a code notice's native id: delivered ones from an earlier run are found by it */
export const CODE_ID_PREFIX = "code-";
/** plan 452: four, six or eight digits */
const CODE = /^(?:[0-9]{4}|[0-9]{6}|[0-9]{8})$/;

const isId = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;
const text = (v: unknown, max = MAX_TEXT): string | null => (typeof v === "string" ? v.slice(0, max) : null);

/** A badge count from the backend, or null. */
export function parseBadge(v: unknown): number | null {
  return Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : null;
}

/** Plan 335: a code's digits from the backend (four, six or eight ASCII digits, plan 452), or null. */
export function parseCode(v: unknown): string | null {
  return typeof v === "string" && CODE.test(v) ? v : null;
}

/** Plan 335: a code's notice: one message, its thread and account, an expiry within the code's life, its native id from the message. */
function parseCodeNotice(n: Record<string, unknown>): MailNotice | null {
  if (n.count !== 1 || n.senderCount !== 1 || !isId(n.threadId) || !isId(n.accountId) || !isId(n.messageId)) return null;
  if (!Number.isSafeInteger(n.expiresAt) || (n.expiresAt as number) <= 0) return null;
  if (!Array.isArray(n.senders) || n.senders.length > 1) return null;
  const senders = n.senders.map((s) => text(s));
  if (senders.some((s) => s === null)) return null;
  // redacted: no digits, no sender
  const code = n.code === undefined ? undefined : parseCode(n.code);
  if (code === null) return null;
  return { id: `${CODE_ID_PREFIX}${n.messageId as number}`, kind: "code", count: 1, threadId: n.threadId as number, senders: senders as string[], senderCount: 1, subject: "", snippet: "", accountId: n.accountId as number, messageId: n.messageId as number, expiresAt: n.expiresAt as number, ...(code && { code }) };
}

/** A notice from the backend, or null: every field checked and bounded. */
export function parseNotice(v: unknown): MailNotice | null {
  if (!v || typeof v !== "object") return null;
  const n = v as Record<string, unknown>;
  if (n.kind === "code") return parseCodeNotice(n);
  const id = text(n.id, 100);
  const subject = text(n.subject);
  const snippet = text(n.snippet);
  if (!id || subject === null || snippet === null) return null;
  if (!Number.isSafeInteger(n.count) || (n.count as number) < 1) return null;
  // plan 145: the brief names nobody and no thread, and opens Today
  const brief = n.kind === "brief" && n.threadId === BRIEF_NOTICE_THREAD && n.senderCount === 0;
  // plan 475: an event alert names nobody and no thread, and opens Calendar
  const event = n.kind === "event" && n.threadId === EVENT_NOTICE_THREAD && n.senderCount === 0;
  if (event) {
    if (!Array.isArray(n.senders) || n.senders.length !== 0) return null;
    const startsAt = Number.isSafeInteger(n.startsAt) ? (n.startsAt as number) : undefined;
    return { id, kind: "event", count: n.count as number, threadId: EVENT_NOTICE_THREAD, senders: [], senderCount: 0, subject, snippet: "", ...(startsAt !== undefined && { startsAt }), ...(n.allDay === true && { allDay: true }) };
  }
  if (!brief && (!Number.isSafeInteger(n.senderCount) || (n.senderCount as number) < 1)) return null;
  // plan 350: follow-ups of several conversations open Follow-ups
  const followups = n.kind === "followup" && n.threadId === FOLLOWUPS_NOTICE_THREAD;
  if (!brief && !followups && n.threadId !== null && !isId(n.threadId)) return null;
  // none: "Show sender and subject" is off (the backend redacted it)
  if (!Array.isArray(n.senders) || n.senders.length > NOTICE_SENDERS) return null;
  const senders = n.senders.map((s) => text(s));
  if (senders.some((s) => s === null)) return null;
  // plan 87: a reminder's notice says so; anything else reads as new mail
  const kind = n.kind === "reminder" || n.kind === "followup" || n.kind === "brief" ? n.kind : undefined;
  // plan 238: the one account its mail is in (absent: several, or an older backend)
  const accountId = isId(n.accountId) ? (n.accountId as number) : undefined;
  return { id, count: n.count as number, threadId: n.threadId as number | null, senders: senders as string[], senderCount: n.senderCount as number, subject, snippet, ...(kind && { kind }), ...(accountId !== undefined && { accountId }) };
}

export interface NotificationLike {
  show(): void;
  close(): void;
  on(event: "click" | "show" | "failed", listener: () => void): unknown;
  /** plan 366: Windows says why (Electron 45: `timedOut` when its banner goes to Action Center, still there) */
  on(event: "close", listener: (details?: { reason?: string }) => void): unknown;
  /** plan 335: a button pressed (Electron 45: the details' `actionIndex`) */
  on(event: "action", listener: (details: { actionIndex?: number }) => void): unknown;
}

export interface DesktopAttentionDeps {
  setBadge(text: string): void;
  supported(): boolean;
  create(options: { title: string; subtitle?: string; body: string; silent: boolean; id?: string; actions?: { type: "button"; text: string }[] }): NotificationLike;
  /** a click: bring a window forward and open the conversation (null: the Inbox; plan 238: of its one account, if any) */
  open(threadId: number | null, accountId?: number): void;
  /** diagnostics: how many messages a shown notice stood for */
  shown?(count: number): void;
  /** diagnostics: the system refused to show one */
  failed?(): void;
  /** plan 335: a Terno window has focus now (asked, never remembered) */
  focused(): boolean;
  /** plan 335: Copy pressed: the digits to the clipboard */
  copy(code: string): void;
  /** plan 335: and the backend told, which reads the conversation as an in-app copy does */
  codeCopied(messageId: number): void;
  /** plan 335: a delivered notification taken out of Notification Center (an earlier run's: this run's are closed) */
  remove(id: string): void;
  /** plan 335: a code notice was shown (main remembers that one ever was, so a launch sweeps only then) */
  codeShown?(): void;
  /** plan 335: the code's expiry runs on the wall clock (a code's date is the mail's) */
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

/** Plan 335: a code notice on screen: its notification (kept for its handlers) and the timer that takes it away. */
interface LiveCode {
  n: NotificationLike;
  timer: unknown;
}

export class DesktopAttention {
  private readonly live = new Set<NotificationLike>();
  /** plan 335: by native id, oldest first */
  private readonly codes = new Map<string, LiveCode>();
  private badgeShown: string | null = null;

  constructor(private readonly deps: DesktopAttentionDeps) {}

  badge(raw: unknown): void {
    const count = parseBadge(raw);
    if (count === null) return;
    const text = badgeText(count);
    if (text === this.badgeShown) return;
    this.badgeShown = text;
    this.deps.setBadge(text);
  }

  /** what the Dock shows (tests) */
  get badgeText(): string | null {
    return this.badgeShown;
  }

  notify(raw: unknown, rawCode?: unknown): void {
    const notice = parseNotice(raw);
    if (!notice || !this.deps.supported()) return;
    if (notice.kind === "code") return this.notifyCode(notice, parseCode(rawCode));
    const { title, subtitle, body } = noticeText(notice);
    const n = this.deps.create({ title, ...(subtitle && { subtitle }), body, silent: false });
    const forget = () => this.live.delete(n);
    n.on("click", () => {
      forget();
      this.deps.open(notice.threadId, notice.accountId);
    });
    n.on("close", forget);
    n.on("show", () => this.deps.shown?.(notice.count));
    n.on("failed", () => {
      forget();
      this.deps.failed?.();
    });
    this.live.add(n);
    // the oldest go first: Notification Center keeps them, only their click handlers are let go
    for (const old of this.live) {
      if (this.live.size <= MAX_LIVE) break;
      // only Terno's reference goes: the banner stays in Notification Center, and a click on it just brings Terno forward
      this.live.delete(old);
    }
    n.show();
  }

  get liveCount(): number {
    return this.live.size;
  }

  /**
   * Plan 335: a code's notice, with Copy, unless a Terno window has focus (asked now: the pill is in front of them). Copy
   * puts the digits on the clipboard and tells the backend; Terno stays where it is. The notification goes when the code
   * stops being offered, so an Alert never keeps an old code on screen.
   */
  private notifyCode(notice: MailNotice, code: string | null): void {
    const expiresAt = notice.expiresAt!;
    const left = expiresAt - this.deps.now();
    // the digits shown are the ones copied; an expiry no code of that age has is no code's (Codex code review #9)
    if (!code || (notice.code !== undefined && notice.code !== code) || left <= 0 || left > CODE_MAX_AGE + CODE_CLOCK_SKEW) return;
    if (this.deps.focused()) return;
    const id = notice.id;
    // the same message again (a restarted backend): the old one closes first, so the new one alone answers to the id
    this.retire(id);
    const { title, subtitle, body } = noticeText(notice);
    const n = this.deps.create({ id, title, ...(subtitle && { subtitle }), body, silent: false, actions: [{ type: "button", text: t("notify.copy") }] });
    // a handler acts only for the instance still live under its id (Codex code review #1)
    const mine = () => this.codes.get(id)?.n === n;
    n.on("action", (details) => {
      if ((details?.actionIndex ?? 0) !== 0 || !mine()) return;
      this.retire(id);
      // a Mac that slept past the code's life: what's on the clipboard would be stale
      if (this.deps.now() > expiresAt) return;
      this.deps.copy(code);
      this.deps.codeCopied(notice.messageId!);
    });
    n.on("click", () => {
      if (!mine()) return;
      this.retire(id);
      this.deps.open(notice.threadId, notice.accountId);
    });
    n.on("close", (details) => {
      // plan 366: a Windows banner that times out is still in Action Center, its Copy live until the code expires
      // (Codex critique #1); macOS never sends that reason
      if (details?.reason === "timedOut") return;
      if (mine()) this.retire(id);
    });
    n.on("show", () => {
      this.deps.shown?.(1);
      this.deps.codeShown?.();
    });
    n.on("failed", () => {
      if (!mine()) return;
      this.retire(id);
      this.deps.failed?.();
    });
    this.codes.set(id, { n, timer: this.deps.setTimer(() => this.retire(id), left) });
    for (const old of this.codes.keys()) {
      if (this.codes.size <= MAX_LIVE_CODES) break;
      this.retire(old);
    }
    n.show();
  }

  /**
   * Plan 335: a code notice is done (copied, clicked, closed, failed, expired, evicted or replaced): once, whichever comes
   * first. Its notification is closed, which takes it out of Notification Center and lets Electron let go of its request
   * (the digits and sender with it); after a click or Copy it's already gone, and closing again does nothing.
   */
  private retire(id: string): void {
    const live = this.codes.get(id);
    if (!live) return;
    this.codes.delete(id);
    this.deps.clearTimer(live.timer);
    live.n.close();
  }

  /** Plan 335: code notices an earlier run left in Notification Center (their Copy has no handler now): taken away at launch. */
  sweepCodes(deliveredIds: readonly string[]): void {
    for (const id of deliveredIds) if (id.startsWith(CODE_ID_PREFIX) && !this.codes.has(id)) this.deps.remove(id);
  }

  /**
   * Plan 366: Windows keeps no history Terno can sweep at the next launch, so a quit closes every live code notice:
   * Action Center never keeps a code whose Copy no longer answers.
   */
  retireAllCodes(): void {
    // a Map may lose entries while it is walked
    for (const id of this.codes.keys()) this.retire(id);
  }

  get liveCodeCount(): number {
    return this.codes.size;
  }
}

/**
 * What a notification's click or a link (plan 201) opens, held until the window it was meant for has a page that
 * listens (`terno:open-ready`, sent again after every load), so a click that had to create or reload a window is never
 * lost. One at a time: a newer click replaces an undelivered one.
 */
export class OpenRelay {
  private readonly ready = new Set<number>();
  private pending: { windowId: number; target: OpenTarget } | null = null;

  constructor(private readonly send: (windowId: number, target: OpenTarget) => void) {}

  want(windowId: number, target: OpenTarget): void {
    this.pending = { windowId, target };
    this.deliver();
  }

  /** the window's page listens */
  listening(windowId: number): void {
    this.ready.add(windowId);
    this.deliver();
  }

  /** its page went (a reload, a navigation) or the window closed */
  gone(windowId: number): void {
    this.ready.delete(windowId);
  }

  private deliver(): void {
    const p = this.pending;
    if (!p || !this.ready.has(p.windowId)) return;
    this.pending = null;
    this.send(p.windowId, p.target);
  }
}
