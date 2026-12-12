import type { MailStore } from "@terno/store";
import type { RecordsEngine } from "../engine";
import { AiActsSync, applyItemAct, applyReplyAct } from "../kinds/acts";
import { SyncThreads } from "../threads";
import { patchesFor } from "../../today-rows";

/**
 * Plan 320 §6's acts on a test Mac's store, as the backend wires them: a dated item's Done, Remove or Later recorded in its
 * own unit (as What matters' act on a lone item), and another device's applied through the same commands, without What
 * matters' service (its matcher and lists).
 */
export function actsOn(store: MailStore, records: () => RecordsEngine | null, now: () => number = Date.now) {
  const yieldTurn = () => new Promise<void>((resolve) => setImmediate(resolve));
  const threads = new SyncThreads({ store, engine: records, now, yieldTurn, log: () => {} });
  const acts = new AiActsSync(threads, {
    store,
    engine: records,
    applyItem: async (find) => {
      const act = await find();
      if (act) await applyItemAct(store, act.item, act.value, now(), act.guard);
      return act !== null;
    },
    applyReply: async (seen, value) => (await applyReplyAct(store, seen, value)) !== "changed",
    now,
    log: () => {},
  });
  /** the person's act on a dated item (one with no duplicates), recorded with it */
  const act = async (id: number, action: "done" | "dismiss" | "later", until?: number) => {
    const row = (await store.dated.get(id))!;
    const patch = patchesFor(action, now(), until).dated;
    const sync = await acts.items([{ source: "dated", row: { ...row, ...patch } }]);
    const done = await store.today.act({ dated: [{ id, revision: row.revision, patch }], promises: [] }, sync);
    if (done) acts.written(sync);
    return done;
  };
  return { acts, act, kinds: [acts.adapter()], stop: () => (acts.stop(), threads.stop()) };
}
