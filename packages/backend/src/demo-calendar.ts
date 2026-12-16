// Plan 476: the dev demos' calendars. The AI demo can open twice (preparation and the window) on its own clock.
import { writeIcal } from "@terno/calendar/ical-write";
import type { CalendarEvent, EventTime } from "@terno/calendar/model";
import { dayNumber, formatDate, weekdayOf } from "@terno/calendar/wall";
import type { BackendCore } from "./core";
import { demoEditionOf } from "./demo";
import type { StoredSettings } from "./settings";

const KEY = "demo.calendar";

interface Sample {
  key: string;
  title: string;
  day: number;
  hours?: [string, string];
  days?: number;
  weekly?: string;
  location?: string;
  notes?: string;
}

function samples(today: number, personal: boolean): Sample[] {
  const monday = today - (weekdayOf(today) + 6) % 7;
  if (personal) return [
    { key: "swim", title: "Morning swim", day: monday - 13, hours: ["07:30", "08:15"], weekly: "TU,TH", location: "Community pool" },
    { key: "market", title: "Farmers’ market", day: monday - 9, hours: ["09:00", "10:30"], weekly: "SA", location: "Plaza Mayor" },
    { key: "family", title: "Family lunch", day: monday - 8, hours: ["12:30", "14:00"], weekly: "SU" },
    { key: "bike", title: "Bike tune-up", day: today - 2, hours: ["17:00", "17:30"] },
    { key: "birthday", title: "Sofía’s birthday", day: today },
    { key: "pickup", title: "Pick up prints", day: today, hours: ["15:45", "16:15"], location: "Foto Central" },
    { key: "dinner", title: "Dinner with Ana", day: today, hours: ["19:00", "20:30"], location: "Oliva" },
    { key: "dentist", title: "Dentist", day: today + 1, hours: ["11:30", "12:15"] },
    { key: "trip", title: "Monteverde trip", day: today + 3, days: 3, notes: "Bring hiking shoes and a rain jacket." },
    { key: "concert", title: "Chamber orchestra", day: today + 9, hours: ["19:30", "21:00"], location: "Teatro Nacional" },
  ];
  return [
    { key: "sync", title: "Studio check-in", day: monday - 14, hours: ["09:15", "09:30"], weekly: "MO,TU,WE,TH,FR" },
    { key: "focus", title: "Design time", day: monday - 13, hours: ["10:00", "11:30"], weekly: "TU,TH" },
    { key: "planning", title: "Plan next week", day: monday - 10, hours: ["16:00", "16:45"], weekly: "FR" },
    { key: "brief", title: "Campaign brief", day: today - 4, hours: ["14:00", "15:00"] },
    { key: "proofs", title: "Check print proofs", day: today - 1, hours: ["11:00", "11:45"] },
    { key: "portfolio", title: "Portfolio update", day: today, hours: ["10:30", "12:00"] },
    { key: "brand", title: "Brand review", day: today, hours: ["15:00", "16:00"], location: "Studio B", notes: "Compare the two wordmarks and pick a typeface for the packaging." },
    { key: "handoff", title: "Send final artwork", day: today + 1, hours: ["14:00", "14:30"] },
    { key: "launch", title: "Campaign launch", day: today + 7 },
    { key: "retro", title: "Campaign results", day: today + 14, hours: ["13:00", "14:00"] },
  ];
}

function event(calendarId: number, s: Sample): CalendarEvent {
  const time = (end: boolean): EventTime => s.hours
    ? { kind: "floating", local: `${formatDate(s.day)}T${s.hours[end ? 1 : 0]}:00` }
    : { kind: "date", date: formatDate(s.day + (end ? s.days ?? 1 : 0)) };
  return {
    id: s.key, calendarId: String(calendarId), uid: `terno-demo-${s.key}@calendar.example`,
    title: s.title, location: s.location ?? null, description: s.notes ?? null,
    start: time(false), end: time(true), busy: !!s.hours || !!s.days, status: "confirmed",
    recurrence: s.weekly ? { rrule: `FREQ=WEEKLY;BYDAY=${s.weekly}`, rdates: [], exdates: [] } : null,
    recurrenceId: null, sequence: 0, stampMs: null, organizer: null, attendees: [], alerts: [],
    remoteId: null, etag: null, extra: {},
  };
}

/** Separate from the mail seed so prepared profiles keep their mail, AI results and later calendar edits. */
export async function seedDemoCalendar(b: BackendCore): Promise<void> {
  const { store, calendar } = b;
  if (await store.settings.get(KEY, false)) return;
  const edition = await demoEditionOf(store);
  if (edition !== "demo" && edition !== "corpus") return;
  const accounts = await store.accounts.list();
  const imap = accounts.filter((a) => a.kind === "imap");
  if (!imap.length) return;
  for (const a of accounts) {
    if ((await store.accounts.config<{ demo?: boolean }>(a.id))?.config.demo !== true) return;
  }

  await store.settings.update<StoredSettings, void>("app", {}, (app) => ({ value: { ...app, calendarEnabled: true }, result: undefined }));
  await calendar.settingsChanged();
  const { calendars } = await calendar.state();
  const now = new Date(b.now());
  const today = dayNumber(now.getFullYear(), now.getMonth() + 1, now.getDate());
  for (const account of imap) {
    const local = calendars.find((c) => c.source === "local" && c.accountId === account.id);
    if (!local) throw new Error("Missing local demo calendar");
    const events = samples(today, account.email.endsWith("@icloud.com")).map((s) => event(local.id, s));
    // Stable UIDs and revision let a retry finish a partial import without replacing what's already there.
    const ics = writeIcal(events, { method: "PUBLISH", nowMs: Date.UTC(2026, 0, 1) });
    const { skipped } = await calendar.importIcs(local.id, ics);
    if (skipped) throw new Error(`Demo calendar skipped ${skipped} events`);
  }
  await store.settings.set(KEY, true);
}
