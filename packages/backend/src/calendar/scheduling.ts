// Plan 475 stage 1 (Astra review round 3): what an invitation on a plain IMAP account does to its Terno calendar, as
// plans over the stored rows: nothing here reads or writes. Each row an invitation wrote keeps the revision it applied
// (SEQUENCE, then DTSTAMP: RFC 5546 §2.1.5) in its detail, so reading the same mail again changes nothing the user
// changed since; only a newer revision of that component replaces the organizer's fields, and never the user's own
// (their notes, their alerts). An older one is left out, component by component.

import type { EventAnswer, EventInput, EventRecord } from "@terno/store";

export interface Revision {
  sequence: number;
  /** DTSTAMP, as ms; -Infinity when it had none */
  stampMs: number;
}

/** A revision's order: negative when `a` is older. */
export function compareRevision(a: Revision, b: Revision): number {
  return a.sequence !== b.sequence ? a.sequence - b.sequence : a.stampMs === b.stampMs ? 0 : a.stampMs < b.stampMs ? -1 : 1;
}

/** The revision an invitation last wrote to a row (a row it never wrote: its SEQUENCE, older than any DTSTAMP). */
export function appliedRevision(row: EventRecord): Revision {
  const r = row.detail.invitation as { sequence?: unknown; stampMs?: unknown } | undefined;
  if (r && typeof r.sequence === "number" && typeof r.stampMs === "number") return { sequence: r.sequence, stampMs: r.stampMs };
  return { sequence: row.sequence, stampMs: -Infinity };
}

/** A component read from the mail: the input it makes, and its revision. */
export interface Incoming {
  input: EventInput;
  revision: Revision;
}

type Answer = Exclude<EventAnswer, "unknown">;
const answerOf = (row: EventRecord | undefined): Answer | null => (row?.myAnswer && row.myAnswer !== "unknown" ? row.myAnswer : null);

/**
 * The user's own fields on a stored row, kept over what a file or a newer revision brings: their answer when the
 * incoming one says none, their notes and alerts, and the row's identity. (Organizer-managed fields, the times, the
 * rule, its RDATEs and EXDATEs, come from the newer copy.)
 */
export function keepPersonal(input: EventInput, row: EventRecord | undefined): EventInput {
  if (!row) return input;
  const { notes, alerts, invitation } = row.detail;
  return {
    ...input,
    id: row.id,
    syncId: row.syncId,
    myAnswer: input.myAnswer ?? answerOf(row),
    detail: { ...input.detail, ...(notes !== undefined && { notes }), ...(alerts !== undefined && { alerts }), ...(invitation !== undefined && input.detail?.invitation === undefined && { invitation }) },
  };
}

export interface Plan {
  /** a series' master to write (and expand), else null */
  master: EventInput | null;
  /** changed occurrences to write (each a row of its own, the master expanded around them) */
  overrides: EventInput[];
  /** rows whose fields change but not their times (an answer, a cancellation): their instances kept */
  patches: EventInput[];
}

const NOTHING: Plan = { master: null, overrides: [], patches: [] };

/**
 * A request (`answered`: the component the answer is for, "" the series or a single event, null none known). With
 * nothing stored, only an accepted or maybe answer makes the event, and never one the user deleted at that revision or
 * after (`dismissed`). Stored, each component on its own: older, left out; the same revision, only its answer may change
 * (the user's edits stay); newer, the organizer's fields replace the stored ones (the user's stay), and an answer asked
 * again unless this one is answered. `inputOf`: a stored row as a save's input (for a patch).
 */
export function planRequest(o: { stored: readonly EventRecord[]; incoming: readonly Incoming[]; answered: string | null; answer: Answer | null; messageId: number; dismissed: Revision | null; inputOf: (row: EventRecord) => EventInput }): Plan {
  const byKey = new Map(o.stored.map((e) => [e.recurrenceId, e]));
  const masterIn = o.incoming.find((i) => (i.input.recurrenceId ?? "") === "");
  if (!o.stored.length) {
    if (o.answer !== "accepted" && o.answer !== "tentative") return NOTHING;
    const first = masterIn ?? o.incoming[0];
    if (!first || (o.dismissed && compareRevision(first.revision, o.dismissed) <= 0)) return NOTHING;
  }
  const plan: Plan = { master: null, overrides: [], patches: [] };
  for (const i of o.incoming) {
    const key = i.input.recurrenceId ?? "";
    const row = byKey.get(key);
    const mine = o.answered === key;
    const order = row ? compareRevision(i.revision, appliedRevision(row)) : 1;
    if (order < 0) continue;
    if (order === 0) {
      // read again: the user's copy stays as it is; only the answer to this very component may have changed
      if (mine && o.answer && row && row.myAnswer !== o.answer) plan.patches.push({ ...o.inputOf(row), myAnswer: o.answer });
      continue;
    }
    // new to the calendar, or a newer revision of it: its own answer, the answer asked again, or (a change new with the
    // series it came with) the series' answer
    const answer: Answer = mine && o.answer ? o.answer : row ? "needsAction" : (o.answered === "" && o.answer) || "needsAction";
    const input = keepPersonal({ ...i.input, myAnswer: answer, sourceMessageId: o.messageId, detail: { ...i.input.detail, invitation: i.revision } }, row);
    if (key === "") plan.master = input;
    else plan.overrides.push(input);
  }
  return plan;
}

/**
 * A cancellation: the whole event (`whole`, its revision) or some of its occurrences (`occurrences`, each read from the
 * mail with its RECURRENCE-ID). Only what's stored is cancelled, and only by a newer revision: a whole one cancels the
 * series and every changed occurrence of it; an occurrence with a row of its own is cancelled there, else a cancelled
 * change takes its slot (the master expanded around it). Nothing is made from a cancellation.
 */
export function planCancel(o: { stored: readonly EventRecord[]; whole: Revision | null; occurrences: readonly Incoming[]; messageId: number; inputOf: (row: EventRecord) => EventInput }): Plan {
  if (!o.stored.length) return NOTHING;
  const plan: Plan = { master: null, overrides: [], patches: [] };
  const cancel = (row: EventRecord, revision: Revision) =>
    plan.patches.push({ ...o.inputOf(row), status: "cancelled", sourceMessageId: o.messageId, detail: { ...row.detail, invitation: revision } });
  if (o.whole) {
    for (const row of o.stored) if (row.status !== "cancelled" && compareRevision(o.whole, appliedRevision(row)) > 0) cancel(row, o.whole);
    return plan;
  }
  const byKey = new Map(o.stored.map((e) => [e.recurrenceId, e]));
  const master = byKey.get("");
  for (const i of o.occurrences) {
    const key = i.input.recurrenceId ?? "";
    if (key === "") continue;
    const row = byKey.get(key);
    if (row) {
      if (row.status !== "cancelled" && compareRevision(i.revision, appliedRevision(row)) > 0) cancel(row, i.revision);
    } else if (master?.rrule) {
      plan.overrides.push({ ...i.input, status: "cancelled", sourceMessageId: o.messageId, detail: { ...i.input.detail, invitation: i.revision } });
    }
  }
  return plan;
}

/**
 * A cancellation's occurrences often say only their RECURRENCE-ID (RFC 5546 §3.2.5 doesn't ask for DTSTART): each such
 * VEVENT is given its RECURRENCE-ID as its start, so the calendar's reader, which needs one, can read which it names.
 */
export function withOccurrenceStarts(ics: string): string {
  return ics.replace(/BEGIN:VEVENT\r?\n[\s\S]*?END:VEVENT/g, (block) => {
    if (/\r?\nDTSTART[;:]/.test(block)) return block;
    const rid = /\r?\nRECURRENCE-ID([;:][^\r\n]*)/.exec(block);
    return rid ? block.replace(/(\r?\n)END:VEVENT$/, `$1DTSTART${rid[1]}$1END:VEVENT`) : block;
  });
}

/** How many deleted invitation events are remembered (so reading their mail again doesn't bring them back). */
export const DISMISSED_MAX = 500;
