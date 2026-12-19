import type { CalendarSchedules } from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import type { MailStore } from "@terno/store";
import type { GoogleEvent } from "@terno/calendar/google";

export type Lookup = { kind: "check"; addresses: string[]; startMs: number; endMs: number };
export type Intent = {
  kind: "organize"; calendar: string; remoteId: string; revision: string; email: string; conference: boolean;
  moveTo?: number; guests: string[]; room?: string; requestId: string;
};
export type Protection = {
  kind: "protect"; calendar: string; revision: string; requestId: string; title: string;
  startMs: number; endMs: number; status: "focus" | "away"; decline: boolean;
};
export type ProviderAction = Lookup | Intent | Protection;

export function googleBlock(c: Protection) {
  const eventType = c.status === "focus" ? "focusTime" : "outOfOffice";
  const autoDeclineMode = c.decline ? "declineOnlyNewConflictingInvitations" : "declineNone";
  return {
    id: c.requestId.replaceAll("-", "").toLowerCase(),
    summary: c.title, eventType, transparency: "opaque", visibility: "private",
    start: { dateTime: new Date(c.startMs).toISOString() }, end: { dateTime: new Date(c.endMs).toISOString() },
    [eventType + "Properties"]: { autoDeclineMode },
  };
}
export type GoogleBusy = { calendars?: Record<string, { errors?: unknown[]; busy?: { start: string; end: string }[] }> };
export type GraphBusy = { value?: { scheduleId: string; error?: unknown; availabilityView?: string }[] };
export const staleMeeting = () => new RpcError("STALE", L("calendar.scheduleStale"));

export function googleSchedules(request: Lookup, data: GoogleBusy): CalendarSchedules {
  return request.addresses.map((email) => {
    const row = data.calendars?.[email];
    if (!Array.isArray(row?.busy) || row.errors?.length) return { email, busy: null };
    const busy = row.busy.map((b) => ({ startMs: Date.parse(b.start), endMs: Date.parse(b.end) }));
    return { email, busy: busy.every((b) => b.startMs < b.endMs) ? busy : null };
  });
}

export function graphSchedules(request: Lookup, data: GraphBusy): CalendarSchedules {
  const step = 5 * 60_000;
  return request.addresses.map((email) => {
    const row = data.value?.find((v) => v.scheduleId.toLowerCase() === email.toLowerCase());
    const view = row?.availabilityView;
    if (row?.error || !view || /[^0-4]/.test(view) || view.length !== Math.ceil((request.endMs - request.startMs) / step)) return { email, busy: null };
    const busy: { startMs: number; endMs: number }[] = [];
    for (let i = 0; i < view.length; i++) {
      if (view[i] === "0") continue;
      const startMs = request.startMs + i * step;
      const last = busy.at(-1);
      if (last?.endMs === startMs) last.endMs += step;
      else busy.push({ startMs, endMs: startMs + step });
    }
    return { email, busy };
  });
}

function additions(command: Intent, existing: (string | undefined)[]) {
  const known = new Set([...existing, command.email].map((a) => a?.toLowerCase()));
  return [...command.guests, ...(command.room ? [command.room] : [])].filter((a) => !known.has(a.toLowerCase()));
}

export function googleChanges(c: Intent, current: GoogleEvent): GoogleEvent {
  if (current.etag !== c.revision || current.status === "cancelled" || !current.organizer?.self || current.attendeesOmitted ||
      current.recurrence || current.recurringEventId || (c.conference && current.conferenceData)) throw staleMeeting();
  const before = current.attendees ?? [];
  const add = additions(c, before.map((a) => a.email));
  if (!add.length && !c.conference && c.moveTo === undefined) throw staleMeeting();
  let move: GoogleEvent = {};
  if (c.moveTo !== undefined) {
    const start = Date.parse(current.start?.dateTime ?? "");
    const duration = Date.parse(current.end?.dateTime ?? "") - start;
    if (!(duration > 0) || c.moveTo === start || !Number.isFinite(new Date(c.moveTo + duration).valueOf())) throw staleMeeting();
    move = {
      start: { ...current.start, dateTime: new Date(c.moveTo).toISOString() },
      end: { ...current.end, dateTime: new Date(c.moveTo + duration).toISOString() },
    };
  }
  return {
    ...move,
    ...(add.length && { attendees: [...before, ...add.map((email) => ({ email, resource: email === c.room }))] }),
    ...(c.conference && { conferenceData: { createRequest: { requestId: c.requestId, conferenceSolutionKey: { type: "hangoutsMeet" } } } }),
  };
}

// Serialize explicit organizer commands separately from the private event outbox. A transport
// failure after dispatch is ambiguous. Never replay that revision, including after restart.
type Job = { key: string; command: Intent | Protection; state: "queued" | "dispatching" | "accepted"; at: number };
const KEY = "calendar.organizerJobs";
export class OrganizerQueue {
  private tail = Promise.resolve();
  constructor(private readonly settings: MailStore["settings"], private readonly now: () => number) {}

  run<T extends Intent | Protection>(key: string, command: T, dispatch: (intent: T, beforeWrite: () => Promise<void>) => Promise<void>) {
    const work = this.tail.then(async () => {
      const saved = await this.settings.get<Job[]>(KEY, []);
      const jobs = Array.isArray(saved) ? saved.filter((j) => j?.command && j.at > this.now() - 7 * 86400000) : [];
      const same = jobs.find((j) => j.key === key && j.command.revision === command.revision);
      if (same && same.state !== "queued") throw staleMeeting();
      const job: Job = { key, command, state: "queued", at: this.now() };
      const next = [...jobs.filter((j) => j.key !== key), job].slice(-64);
      await this.settings.set(KEY, next);
      await dispatch(command, async () => {
        job.state = "dispatching";
        await this.settings.set(KEY, next);
      });
      job.state = "accepted";
      if (command.kind === "organize") job.command = { ...command, guests: [], room: undefined, email: "" };
      await this.settings.set(KEY, next);
    });
    this.tail = work.catch(() => {});
    return work;
  }
}
