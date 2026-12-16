/**
 * Plan 475: the Calendar rating set's mailbox (`pnpm ui:rate --screens calendar`). The desktop's demo mailbox as its first
 * launch seeds it (the demo edition, AI off), with Calendar turned on (this device's switch) and a month of events around
 * the rating's instant (harness AI_NOW, Thursday 22 October 2026 16:00 UTC: the backend's clock starts there and the
 * window reads it, in UTC). The demo's two IMAP accounts give the two Terno calendars, in their accounts' colors (Freelance
 * amber, iCloud cyan); the Gmail accounts' calendars aren't connected. The week shown holds:
 *   - timed and all-day events (one over several days, one repeating yearly);
 *   - an overlapping pair (Tuesday's Northwind call and Dana's portfolio review);
 *   - a repeating event (the weekday stand-up);
 *   - an event with guests (Thursday's launch review: the invitations sent from Freelance, Ana accepted, Ben maybe, Bob
 *     not yet), through stage 6's own send and the guests' answers read as their REPLYs are;
 *   - an event still to come today, after the now line.
 * Every event goes through the backend's CalendarService, as the app's own calls do: never raw rows.
 *   pnpm --filter @terno/backend-dev exec tsx src/calendar-seed.ts --out /tmp/terno-scratch/rating/calendar-seed
 */
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { CalendarEventDraft, CalendarRepeat } from "@terno/core";
import { openDatabase, SqlMailStore } from "@terno/db";
import { CalendarService, seedDemo } from "@terno/backend";

const i = process.argv.indexOf("--out");
const out = i < 0 ? "" : (process.argv[i + 1] ?? "");
if (!out) throw new Error("usage: calendar-seed.ts --out <dir>");

/** the rating's instant (scripts/ui-rating/harness.mjs AI_NOW) */
const NOW = Date.UTC(2026, 9, 22, 16, 0);
// the rated window runs in UTC (harness TZ): the Terno calendars are made in the same zone (read when each is made)
process.env.TZ = "UTC";
const HOUR = 3_600_000;

mkdirSync(out, { recursive: true });
const dbPath = join(out, "terno.db");
for (const suffix of ["", "-wal", "-shm", ".search", ".contacts"]) rmSync(dbPath + suffix, { force: true });
const db = openDatabase(dbPath);
const store = new SqlMailStore(db);

// as the desktop's demo launch (backend-entry.ts): the demo edition, and AI off as on a real install; then Calendar on,
// as Settings → Calendar → Use Calendar sets it (this device's own setting)
await seedDemo(store, { threads: 3000, accounts: 4, edition: "demo" });
await store.settings.set("app", { ai: { provider: "none" }, calendarEnabled: true });

/** the seed's clock: each step at its own moment of the week before the instant */
let clock = NOW - 10 * 24 * HOUR;
const calendar = new CalendarService({
  store,
  now: () => clock,
  uuid: () => globalThis.crypto.randomUUID(),
  enabled: async () => true,
  emit: () => {},
  yieldTurn: () => Promise.resolve(),
  log: (level, message, extra) => {
    if (level !== "info") console.warn(`[calendar-seed] ${level}: ${message}`, extra ?? "");
  },
  language: async () => "en",
  notify: () => {},
  shape: (notice) => notice,
  queued: () => {},
});
// Calendar turned on: the Terno calendar of each IMAP account
await calendar.settingsChanged();

const accounts = await store.accounts.list();
const freelanceAccount = accounts.find((a) => a.email === "hola@luiscordero.dev")!;
const icloudAccount = accounts.find((a) => a.email === "lccordero@icloud.com")!;
const calendars = (await calendar.state()).calendars;
const freelance = calendars.find((c) => c.accountId === freelanceAccount.id)!;
const icloud = calendars.find((c) => c.accountId === icloudAccount.id)!;
if (!freelance || !icloud) throw new Error(`expected a Terno calendar for each IMAP account, found ${calendars.map((c) => c.name).join(", ")}`);

type When = { day: string; from?: string; to?: string; days?: number };
const next = (date: string, n: number) => new Date(Date.parse(`${date}T00:00Z`) + n * 24 * HOUR).toISOString().slice(0, 10);

async function event(cal: { id: number }, title: string, when: When, more: Partial<CalendarEventDraft> = {}) {
  const allDay = when.from === undefined;
  const draft: CalendarEventDraft = {
    calendarId: cal.id,
    title,
    allDay,
    start: allDay ? { kind: "date", date: when.day } : { kind: "zoned", local: `${when.day}T${when.from}`, zone: "UTC" },
    end: allDay ? { kind: "date", date: next(when.day, when.days ?? 1) } : { kind: "zoned", local: `${when.day}T${when.to}`, zone: "UTC" },
    ...more,
  };
  return (await calendar.save({ draft })).event;
}

const weekdays: CalendarRepeat = { freq: "weekly", interval: 1, weekdays: [1, 2, 3, 4, 5] };

// earlier in the month
await event(freelance, "Quarterly taxes", { day: "2026-10-05" });
await event(freelance, "Team stand-up", { day: "2026-10-05", from: "09:30", to: "09:45" }, { repeat: weekdays, location: "Studio", alerts: [5] });
await event(icloud, "Dentist", { day: "2026-10-06", from: "08:30", to: "09:15" }, { location: "Clínica Sorriso" });
await event(freelance, "Brightside contract signed", { day: "2026-10-08", from: "12:00", to: "12:30" });
await event(icloud, "Mum's flight lands", { day: "2026-10-10", from: "18:40", to: "19:30" }, { location: "Lisbon Airport, T1" });
await event(freelance, "Acme invoicing", { day: "2026-10-13", from: "16:00", to: "17:00" });
await event(icloud, "Haircut", { day: "2026-10-14", from: "19:00", to: "19:45" });
await event(freelance, "Northwind quarterly review", { day: "2026-10-15", from: "11:00", to: "12:30" }, { location: "Northwind office" });
await event(icloud, "Team dinner", { day: "2026-10-16", from: "20:00", to: "22:30" }, { location: "Cervejaria Ramiro" });

// this week (Sunday 18 – Saturday 24 October; today is Thursday the 22nd)
await event(icloud, "Long run", { day: "2026-10-18", from: "08:00", to: "09:30" }, { location: "Monsanto" });
await event(freelance, "Q4 roadmap review", { day: "2026-10-19", from: "11:00", to: "12:00" }, { notes: "Bring the hours from September and the pipeline sheet." });
await event(freelance, "Brightside kickoff", { day: "2026-10-19", from: "14:00", to: "15:30" }, { location: "Studio, 2nd floor" });
await event(freelance, "Northwind client call", { day: "2026-10-20", from: "15:00", to: "16:00" }, { location: "Zoom" });
await event(freelance, "Portfolio review with Dana", { day: "2026-10-20", from: "15:30", to: "16:30" }, { location: "Studio" });
await event(icloud, "Dana's birthday", { day: "2026-10-21" }, { repeat: { freq: "yearly", interval: 1 } });
await event(icloud, "Lunch with Ana", { day: "2026-10-21", from: "13:00", to: "14:00" }, { location: "Taberna da Rua" });
await event(freelance, "Invoice run", { day: "2026-10-21", from: "16:30", to: "17:15" });
await event(freelance, "Sprint planning", { day: "2026-10-22", from: "13:30", to: "14:30" });
await event(icloud, "Climbing", { day: "2026-10-22", from: "18:00", to: "19:30" }, { location: "Lisboa Climbing" });
await event(freelance, "Proposal call with Hugo", { day: "2026-10-23", from: "10:00", to: "10:45" }, { location: "Phone" });
await event(freelance, "Lisbon contract due", { day: "2026-10-23" });
await event(icloud, "Weekend in Sintra", { day: "2026-10-23", days: 3 }, { busy: false });
await event(icloud, "Farmers' market", { day: "2026-10-24", from: "10:00", to: "11:00" }, { location: "Mercado de Campo de Ourique" });

// the launch review: its guests invited from Freelance two days before, and their answers read as they came
clock = NOW - 2 * 24 * HOUR;
const guests = [
  { email: "ana.ruiz@northwind.example", name: "Ana Ruiz" },
  { email: "ben.ito@northwind.example", name: "Ben Ito" },
  { email: "bob.lee@northwind.example", name: "Bob Lee" },
];
const review = await event(freelance, "Launch review", { day: "2026-10-22", from: "10:00", to: "11:00" }, { location: "Meeting room 2", notes: "Walk through the launch checklist and decide on the date.", guests, alerts: [10] });
const told = await calendar.tellGuests({ id: review.id });
if (told.sent < 1) throw new Error("the launch review's invitations weren't queued");
const sent = await calendar.event(review.id);
const reply = (guest: string, partstat: string, at: number) =>
  [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Rating//Seed//EN",
    "METHOD:REPLY",
    "BEGIN:VEVENT",
    `UID:${sent!.uid}`,
    `DTSTAMP:${new Date(at).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "")}`,
    "DTSTART:20261022T100000Z",
    "DTEND:20261022T110000Z",
    // the first send's revision
    "SEQUENCE:0",
    `ORGANIZER:mailto:${freelanceAccount.email}`,
    `ATTENDEE;PARTSTAT=${partstat}:mailto:${guest}`,
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
clock = NOW - 30 * HOUR;
await calendar.fromReply({ accountId: freelanceAccount.id, ics: reply("ana.ruiz@northwind.example", "ACCEPTED", clock), from: "ana.ruiz@northwind.example" });
clock = NOW - 26 * HOUR;
await calendar.fromReply({ accountId: freelanceAccount.id, ics: reply("ben.ito@northwind.example", "TENTATIVE", clock), from: "ben.ito@northwind.example" });

// the weeks after
clock = NOW - 24 * HOUR;
await event(freelance, "Offsite venue walk-through", { day: "2026-10-26", from: "10:00", to: "12:00" }, { location: "Sintra" });
await event(icloud, "Physio", { day: "2026-10-27", from: "08:00", to: "08:45" });
await event(freelance, "Brightside design review", { day: "2026-10-28", from: "14:00", to: "15:00" });
await event(freelance, "Acme invoicing", { day: "2026-10-29", from: "16:00", to: "17:00" });
await event(icloud, "Cinema with Marta", { day: "2026-10-30", from: "21:00", to: "23:00" }, { location: "Cinema Ideal" });
await event(freelance, "Web Summit", { day: "2026-11-02", days: 4 }, { location: "FIL, Lisbon" });
await event(freelance, "Northwind retainer starts", { day: "2026-11-02", from: "09:00", to: "09:30" });

const checked = await calendar.event(review.id);
const answers = Object.fromEntries((checked?.attendees ?? []).map((a) => [a.email, a.answer]));
if (answers["ana.ruiz@northwind.example"] !== "accepted" || answers["ben.ito@northwind.example"] !== "tentative") throw new Error(`the guests' answers weren't kept: ${JSON.stringify(answers)}`);
const week = await calendar.range(Date.UTC(2026, 9, 18), Date.UTC(2026, 9, 25));
// the alerts' read that each change starts in the background finishes before the database closes
await new Promise((done) => setTimeout(done, 300));
calendar.stop();
db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
await store.close();
console.log(`[calendar-seed] Calendar on, ${calendars.length} Terno calendars, ${week.length} events this week (invitations ${checked?.invites?.state}), in ${out}`);
