import { expandSeries } from "@terno/calendar/recurrence";
import { RpcError } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import type { EventInput, EventRecord, EventSave } from "@terno/store";
import { engineEvent, EXPAND_STEPS } from "./expand";
import { inputOf, withInstances } from "./family";
import { instantOf, timeOfKey, untilOf } from "./times";

export const cannotSplit = () => new RpcError("BAD_REQUEST", L("calendar.cannotSplit"));

export function splittable(master: EventRecord, family: EventRecord[]) {
  return !!master.rrule && !master.detail.sent && !master.detail.invitation && !master.organizer &&
    !family.some((e) => Array.isArray(e.detail.attendees) && e.detail.attendees.length) &&
    !engineEvent(master).recurrence?.rdates.length;
}

// COUNT counts rule positions, even ones later skipped or moved. Rebuild the unmodified sequence up to
// the cut, then partition by original slot. Both families go to the same writeEvents transaction.
export function splitSeries(master: EventRecord, family: EventRecord[], key: string, now: number, next?: EventInput, selected?: EventRecord) {
  const event = engineEvent(master);
  const recurrence = event.recurrence;
  const slot = timeOfKey(key);
  const at = slot && instantOf(slot);
  if (at === null || !recurrence?.rrule || !splittable(master, family)) throw cannotSplit();
  const rule = recurrence.rrule;
  const positions = expandSeries({ master: { ...event, recurrence: { ...recurrence, exdates: [] } }, overrides: [] },
    master.firstMs, at + 1, { maxSteps: EXPAND_STEPS });
  if (positions.kind !== "ok" || positions.cursor || positions.instances.at(-1)?.occurrenceKey !== key) throw cannotSplit();
  const count = positions.instances.length - 1;
  const saves: EventSave[] = [];
  const overrides = family.filter((e) => e.recurrenceId);
  const past = overrides.filter((e) => e.recurrenceId < key);
  const future = overrides.filter((e) => e.recurrenceId > key);
  const excluded = recurrence.exdates.filter((t) => instantOf(t)! >= at);
  if (excluded.some((t) => instantOf(t) === at)) throw cannotSplit();
  const remove = overrides.filter((e) => (!selected && e.recurrenceId === key) || (!next && e.recurrenceId > key)).map((e) => e.id);
  if (next) {
    if (selected) future.unshift(selected);
    if (next.firstMs !== at && (future.length || excluded.length || /(?:^|;)BY[A-Z]+=/i.test(rule))) throw cannotSplit();
    const rrule = rule.replace(/(^|;)COUNT=(\d+)/i, (_, sep, n) => sep + "COUNT=" + (Number(n) - count));
    const rest = { ...next, rrule, untilMs: untilOf(rrule, next.start), detail: { ...next.detail, exdates: excluded } };
    saves.push(withInstances(rest, future, now));
    for (const row of future) saves.push(withInstances({ ...inputOf(row, now), uid: next.uid }, [], now, true));
  }
  if (!count) remove.push(master.id);
  else {
    const rrule = rule.split(";").filter((part) => !/^(COUNT|UNTIL)=/i.test(part)).join(";") + ";COUNT=" + count;
    const detail = { ...master.detail, exdates: recurrence.exdates.filter((t) => instantOf(t)! < at) };
    saves.push(withInstances({ ...inputOf(master, now), detail, rrule, untilMs: null }, past, now));
  }
  return { saves, remove };
}
