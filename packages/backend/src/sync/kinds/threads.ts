import { REMINDER_KINDS, type Pin, type Reminder, type ReminderKind } from "@terno/core";
import type { MailStore, SyncChange, WaitingActRecord, WaitingChoice } from "@terno/store";
import type { KindAdapter } from "../kinds";
import type { SyncThreads } from "../threads";

/**
 * Plan 348's thread and message records (§1), on plan 320 §5.2a's identity (sync/threads.ts): `pin` (a thread pinned or
 * not), `reminder` (a thread's reminder or none), `needsYou` (Done, Later or Remove on a message waiting on you, or none).
 * Each local command writes its record with its change (the store's `sync`); another device's applies through the same
 * command in remote mode. Clears expire on the server after 120 days, every `needsYou` 120 days after its last write;
 * within a page, clears apply before additions, so a full list (100 pins, 1,000 reminders) never refuses a swap.
 */

export const PIN_KIND = "pin";
export const REMINDER_KIND = "reminder";
export const NEEDS_YOU_KIND = "needsYou";

/** plan 348 §5: an unpinned pin, a cleared reminder and every Needs you choice go 120 days after they were written */
export const THREAD_CLEAR_TTL_MS = 120 * 86_400_000;

export type PinValue = { pinned: boolean; at: number };
export type ReminderValue = { cleared?: false; due: number; kind: ReminderKind; set: number } | { cleared: true; at: number };
export type NeedsYouValue = WaitingChoice | { cleared: true; at: number };

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const time = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

export function readPin(raw: unknown): PinValue | null {
  return isObject(raw) && typeof raw.pinned === "boolean" && time(raw.at) ? { pinned: raw.pinned, at: raw.at } : null;
}

export function readReminder(raw: unknown): ReminderValue | null {
  if (!isObject(raw)) return null;
  if (raw.cleared === true) return time(raw.at) ? { cleared: true, at: raw.at } : null;
  return time(raw.due) && time(raw.set) && REMINDER_KINDS.includes(raw.kind as ReminderKind) ? { due: raw.due, kind: raw.kind as ReminderKind, set: raw.set } : null;
}

export function readNeedsYou(raw: unknown): NeedsYouValue | null {
  if (!isObject(raw) || !time(raw.at)) return null;
  if (raw.cleared === true) return { cleared: true, at: raw.at };
  if (raw.state === "later") return time(raw.until) ? { state: "later", until: raw.until, at: raw.at } : null;
  return raw.state === "done" || raw.state === "removed" ? { state: raw.state, until: null, at: raw.at } : null;
}

const reminderOf = (r: Reminder): ReminderValue => ({ due: r.dueAt, kind: r.kind, set: r.setAt });
export const choiceOf = (r: Pick<WaitingActRecord, "state" | "until" | "at">): WaitingChoice => ({ state: r.state, until: r.state === "later" ? r.until : null, at: r.at });

/** what plan 348's thread kinds act through: the backend's own commands */
export interface ThreadChoicesDeps {
  readonly store: Pick<MailStore, "pins" | "reminders" | "today">;
  /** a pin put on or taken off by another device (null: unpinned); `full`: past PINS_MAX, nothing pinned */
  applyPin(threadId: number, pinnedAt: number | null): Promise<"ok" | "full">;
  /** a reminder set or cleared by another device; `full`: past REMINDERS_MAX */
  applyReminder(threadId: number, reminder: Reminder | null): Promise<"ok" | "full">;
  /** a Needs you choice made or cleared by another device */
  applyNeedsYou(messageId: number, choice: WaitingChoice | null): Promise<void>;
  now(): number;
}

/** The records half of pins, reminders and Needs you: what their commands write, and the kinds' adapters. */
export class ThreadChoicesSync {
  constructor(
    private readonly threads: SyncThreads,
    private readonly deps: ThreadChoicesDeps,
  ) {}

  /** these were pinned (as the rows say) */
  pinned(rows: readonly Pin[]): Promise<SyncChange | null> {
    return this.threads.threadChange(PIN_KIND, rows.map((r) => ({ threadId: r.threadId, value: { pinned: true, at: r.pinnedAt } satisfies PinValue })));
  }

  unpinned(threadIds: readonly number[]): Promise<SyncChange | null> {
    const at = this.deps.now();
    return this.threads.threadChange(PIN_KIND, [...new Set(threadIds)].map((threadId) => ({ threadId, value: { pinned: false, at } satisfies PinValue })));
  }

  reminderSet(rows: readonly Reminder[]): Promise<SyncChange | null> {
    return this.threads.threadChange(REMINDER_KIND, rows.map((r) => ({ threadId: r.threadId, value: reminderOf(r) })));
  }

  reminderCleared(threadIds: readonly number[]): Promise<SyncChange | null> {
    const at = this.deps.now();
    return this.threads.threadChange(REMINDER_KIND, [...new Set(threadIds)].map((threadId) => ({ threadId, value: { cleared: true, at } satisfies ReminderValue })));
  }

  /** a message's choice (null: none any more, an Undo of the first) */
  needsYou(messageId: number, choice: WaitingChoice | null): Promise<SyncChange | null> {
    return this.threads.messageChange(NEEDS_YOU_KIND, [{ messageId, value: choice ?? { cleared: true, at: this.deps.now() } }]);
  }

  written(change: SyncChange | null): void {
    this.threads.written(change);
  }

  adapters(): KindAdapter[] {
    const { deps } = this;
    const store = deps.store;
    const pin = this.threads.threadKind<PinValue>({
      kind: PIN_KIND,
      read: readPin,
      isClear: (v) => !v.pinned,
      ttlFor: (v) => (v.pinned ? undefined : THREAD_CLEAR_TTL_MS),
      current: async (threadId) => {
        const p = (await store.pins.list()).find((x) => x.threadId === threadId);
        return p ? { pinned: true, at: p.pinnedAt } : null;
      },
      same: (a, b) => (a?.pinned ?? false) === (b?.pinned ?? false),
      apply: async (threadId, v) => ((await deps.applyPin(threadId, v.pinned ? v.at : null)) === "full" ? { ignored: "pins full" } : undefined),
      local: async () => (await store.pins.list()).map((p) => ({ threadId: p.threadId, value: { pinned: true, at: p.pinnedAt } })),
    });
    const reminder = this.threads.threadKind<ReminderValue>({
      kind: REMINDER_KIND,
      read: readReminder,
      isClear: (v) => v.cleared === true,
      ttlFor: (v) => (v.cleared ? THREAD_CLEAR_TTL_MS : undefined),
      current: async (threadId) => {
        const r = (await store.reminders.list()).find((x) => x.threadId === threadId);
        return r ? reminderOf(r) : null;
      },
      same: (a, b) => (a && !a.cleared ? (b && !b.cleared ? a.due === b.due && a.kind === b.kind && a.set === b.set : false) : !b || b.cleared === true),
      apply: async (threadId, v) => ((await deps.applyReminder(threadId, v.cleared ? null : { threadId, dueAt: v.due, kind: v.kind, setAt: v.set })) === "full" ? { ignored: "reminders full" } : undefined),
      local: async () => (await store.reminders.list()).map((r) => ({ threadId: r.threadId, value: reminderOf(r) })),
    });
    const needsYou = this.threads.messageKind<NeedsYouValue>({
      kind: NEEDS_YOU_KIND,
      read: readNeedsYou,
      isClear: (v) => "cleared" in v,
      ttlMs: THREAD_CLEAR_TTL_MS,
      apply: async (messageId, v) => deps.applyNeedsYou(messageId, "cleared" in v ? null : v),
      local: async () => (await store.today.waiting.recent({ since: deps.now() - THREAD_CLEAR_TTL_MS, limit: 2_000 })).map((r) => ({ messageId: r.messageId, value: choiceOf(r) })),
    });
    return [pin, reminder, needsYou];
  }
}
