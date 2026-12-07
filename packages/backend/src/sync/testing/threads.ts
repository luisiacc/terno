import type { MailStore } from "@terno/store";
import { Pins } from "../../pins";
import { Reminders } from "../../reminders";
import type { RecordsEngine } from "../engine";
import { ThreadChoicesSync } from "../kinds/threads";
import { SyncThreads } from "../threads";

/**
 * Plan 348's pins and reminders on a test Mac's store, as the backend wires them (each records its change through the
 * engine `records` names), plan 320 §5.2a's identity under them, and their record kinds (Needs you applied straight
 * through the store's command, without What matters' service).
 */
export function threadsOn(store: MailStore, records: () => RecordsEngine | null, now: () => number = Date.now) {
  const yieldTurn = () => new Promise<void>((resolve) => setImmediate(resolve));
  const threads = new SyncThreads({ store, engine: records, now, yieldTurn, log: () => {} });
  let choices!: ThreadChoicesSync;
  const pins = new Pins({ store, now, emit: () => {}, sync: { pinned: (rows) => choices.pinned(rows), unpinned: (ids) => choices.unpinned(ids), written: (c) => choices.written(c) } });
  const reminders = new Reminders({
    store,
    now,
    emit: () => {},
    notify: () => {},
    runBudgeted: async (items, work) => void (await work([...items])),
    log: () => {},
    sync: { set: (rows) => choices.reminderSet(rows), cleared: (ids) => choices.reminderCleared(ids), written: (c) => choices.written(c) },
  });
  choices = new ThreadChoicesSync(threads, {
    store,
    applyPin: (threadId, pinnedAt) => pins.applySynced(threadId, pinnedAt),
    applyReminder: (threadId, reminder) => reminders.applySynced(threadId, reminder),
    applyNeedsYou: async (messageId, choice) => void (await store.today.waiting.applySynced({ messageId, choice, now: now() })),
    now,
  });
  const kinds = choices.adapters();
  return { threads, pins, reminders, kinds, stop: () => (pins.stop(), reminders.stop(), threads.stop()) };
}
