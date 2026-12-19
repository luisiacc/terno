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
export function appliedRevision(row: Pick<EventRecord, "sequence" | "detail">): Revision {
  const r = row.detail.invitation as { sequence?: unknown; stampMs?: unknown } | undefined;
  if (r && typeof r.sequence === "number" && typeof r.stampMs === "number") return { sequence: r.sequence, stampMs: r.stampMs };
  return { sequence: row.sequence, stampMs: -Infinity };
}

/** A component remembered gone: deleted by the user at its revision, or cancelled by the organizer before it came. */
export interface Gone extends Revision {
  /** the organizer's cancellation (`organizer`: theirs, lowercased; it holds against no one else's request) */
  cancelled?: true;
  organizer?: string | null;
}

const bare = (address: string | null | undefined) => address?.replace(/^mailto:/i, "").toLowerCase() ?? null;
/** What's remembered gone holds against this component: the user's deletion always, a cancellation only from its organizer. */
const holds = (gone: Gone, input: EventInput) => !gone.cancelled || gone.organizer === bare(input.organizer);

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
  const { notes, alerts, protection, invitation, ownAnswer, guests, sent } = row.detail;
  // plan 475 stage 6: an event the user organizes keeps its guests, what was sent and its organizer (Astra's #6)
  const organized = guests !== undefined || sent !== undefined;
  return {
    ...input,
    id: row.id,
    syncId: row.syncId,
    ...(organized && { organizer: row.organizer }),
    myAnswer: input.myAnswer ?? answerOf(row),
    // (an occurrence answered on its own stays its own through a newer revision: Astra round 5 #5)
    detail: { ...input.detail, ...(protection !== undefined && { protection }), ...(notes !== undefined && { notes }), ...(alerts !== undefined && { alerts }), ...(invitation !== undefined && input.detail?.invitation === undefined && { invitation }), ...(ownAnswer === true && { ownAnswer }), ...(guests !== undefined && { guests }), ...(sent !== undefined && { sent }) },
  };
}

export interface Plan {
  /** a series' master to write (and expand), else null */
  master: EventInput | null;
  /** changed occurrences to write (each a row of its own, the master expanded around them) */
  overrides: EventInput[];
  /** rows whose fields change but not their times (an answer, a cancellation): their instances kept */
  patches: EventInput[];
  /** occurrences the written master leaves out (a cancellation read before the series: Astra round 4 #5) */
  exclude: string[];
  /** stored rows to remove: an occurrence's cancellation a newer series supersedes (Astra round 5 #6) */
  drop: number[];
  /** components to remember at a revision, nothing stored to hold it (a cancellation of what isn't here yet) */
  remember: { recurrenceId: string; revision: Gone }[];
}

const nothing = (): Plan => ({ master: null, overrides: [], patches: [], exclude: [], drop: [], remember: [] });

/** An occurrence's answer is its own once answered on its own card; until then it follows the series' (Astra round 4 #7). */
const ownAnswer = (row: EventRecord | undefined): boolean => row?.detail.ownAnswer === true;

/**
 * A request (`answered`: the component the answer is for, "" the series or a single event, null none known). With
 * nothing stored, only an accepted or maybe answer makes the event. Each component on its own: one with no row is never
 * made by a revision it was deleted or cancelled at, or before (`dismissed`, by RECURRENCE-ID); stored and older, it's
 * left out; the same revision, only its answer may change (the user's edits stay); newer, the organizer's fields replace
 * the stored ones (the user's stay), the answer asked again unless this one is answered. An occurrence follows the
 * series' answer until answered on its own. `inputOf`: a stored row as a save's input (for a patch).
 */
export function planRequest(o: { stored: readonly EventRecord[]; incoming: readonly Incoming[]; answered: string | null; answer: Answer | null; messageId: number; dismissed: ReadonlyMap<string, Gone>; inputOf: (row: EventRecord) => EventInput }): Plan {
  if (!o.stored.length && o.answer !== "accepted" && o.answer !== "tentative") return nothing();
  const byKey = new Map(o.stored.map((e) => [e.recurrenceId, e]));
  const plan = nothing();
  const planned = new Set<string>();
  const series = o.answered === "" ? o.answer : null;
  for (const i of o.incoming) {
    const key = i.input.recurrenceId ?? "";
    const row = byKey.get(key);
    const mine = o.answered === key && o.answer !== null;
    if (!row) {
      const gone = o.dismissed.get(key);
      if (gone && holds(gone, i.input) && compareRevision(i.revision, gone) <= 0) continue;
    }
    const order = row ? compareRevision(i.revision, appliedRevision(row)) : 1;
    if (order < 0) continue;
    if (order === 0) {
      // read again: the user's copy stays as it is; only the answer to this very component may have changed
      if (mine && row && (row.myAnswer !== o.answer || (key !== "" && !ownAnswer(row)))) {
        plan.patches.push({ ...o.inputOf(row), myAnswer: o.answer, detail: key === "" ? row.detail : { ...row.detail, ownAnswer: true } });
        planned.add(key);
      }
      continue;
    }
    // new to the calendar, or a newer revision of it: its own answer; else (an occurrence not answered on its own) the
    // series' answered here; else asked again (new with the series' answer, it takes that)
    const answer: Answer = mine ? o.answer! : key !== "" && series && !ownAnswer(row) ? series : row ? "needsAction" : series || "needsAction";
    const detail = { ...i.input.detail, invitation: i.revision, ...(key !== "" && mine && { ownAnswer: true }) };
    const input = keepPersonal({ ...i.input, myAnswer: answer, sourceMessageId: o.messageId, detail }, row);
    if (key === "") plan.master = input;
    else plan.overrides.push(input);
    planned.add(key);
  }
  // the series answered: its stored occurrences not answered on their own follow it
  if (series) {
    for (const row of o.stored) {
      if (row.recurrenceId === "" || planned.has(row.recurrenceId) || ownAnswer(row) || row.myAnswer === series) continue;
      plan.patches.push({ ...o.inputOf(row), myAnswer: series });
    }
  }
  // a master written: an occurrence's cancellation newer than it leaves that occurrence out, stored (a cancelled change)
  // or waiting for it (remembered); an older one gives way to it, either way: the newer word wins, whatever the order
  // the mail was read in (Astra round 5 #6). One the user deleted comes back with a newer series, as the series would.
  if (plan.master) {
    const at = o.incoming.find((i) => (i.input.recurrenceId ?? "") === "")!.revision;
    for (const row of o.stored) {
      if (row.recurrenceId !== "" && row.status === "cancelled" && !planned.has(row.recurrenceId) && compareRevision(appliedRevision(row), at) < 0) plan.drop.push(row.id);
    }
    for (const [key, gone] of o.dismissed) {
      if (gone.cancelled && holds(gone, plan.master) && key !== "" && !byKey.has(key) && !planned.has(key) && compareRevision(gone, at) > 0) plan.exclude.push(key);
    }
  }
  return plan;
}

/**
 * A cancellation: the whole event (`whole`, its revision) or some of its occurrences (`occurrences`, each read from the
 * mail with its RECURRENCE-ID). Nothing is made from a cancellation: what isn't stored is remembered, so the request it
 * cancels, read after it, doesn't make it. A stored row is cancelled by a revision not older than its own (a tie goes to
 * the cancellation, as the invitation's card has it: Astra round 4 #8); a whole one cancels the series and every changed
 * occurrence of it; an occurrence with no row of its own takes a cancelled change in its slot, if newer than the series.
 */
export function planCancel(o: { stored: readonly EventRecord[]; whole: Revision | null; occurrences: readonly Incoming[]; organizer: string | null; messageId: number; inputOf: (row: EventRecord) => EventInput }): Plan {
  const organizer = bare(o.organizer);
  const plan = nothing();
  const cancel = (row: EventRecord, revision: Revision) => {
    const order = compareRevision(revision, appliedRevision(row));
    // (one already cancelled: a newer cancellation moves its revision on, so a request between them stays out)
    if (order > 0 || (order === 0 && row.status !== "cancelled")) {
      plan.patches.push({ ...o.inputOf(row), status: "cancelled", sourceMessageId: o.messageId, detail: { ...row.detail, invitation: revision } });
    }
  };
  if (o.whole) {
    if (!o.stored.length) plan.remember.push({ recurrenceId: "", revision: { ...o.whole, cancelled: true, organizer } });
    for (const row of o.stored) cancel(row, o.whole);
    return plan;
  }
  const byKey = new Map(o.stored.map((e) => [e.recurrenceId, e]));
  const master = byKey.get("");
  for (const i of o.occurrences) {
    const key = i.input.recurrenceId ?? "";
    if (key === "") continue;
    const row = byKey.get(key);
    if (row) cancel(row, i.revision);
    else if (master?.rrule && compareRevision(i.revision, appliedRevision(master)) > 0) {
      plan.overrides.push({ ...i.input, status: "cancelled", sourceMessageId: o.messageId, detail: { ...i.input.detail, invitation: i.revision } });
    } else if (!master) plan.remember.push({ recurrenceId: key, revision: { ...i.revision, cancelled: true, organizer } });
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

/** How many deleted or cancelled-before-seen components are remembered (so reading their mail again doesn't bring them back). */
export const DISMISSED_MAX = 500;
