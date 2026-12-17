// Plan 482. Convert Google resources locally. No grants, provider ids, outbox entries or live invitations.
import { eventFromGoogle, type GoogleEvent } from "@terno/calendar/google";
import { dayNumber, formatDate, weekdayOf } from "@terno/calendar/wall";
import { instantOfTime } from "@terno/calendar/zoned";
import type { Account } from "@terno/core";
import { readCalendarEnabled } from "./settings";
import type { BackendCore } from "./core";
import { ternoCalendarId, withInstances } from "./calendar/family";
import { emailLeads } from "./calendar/event-options";
import { importInput } from "./calendar/transfer";
import { deviceZone } from "./calendar/times";

const KEY = "demo.calendar.google";
type Clock = { today: number; zone: string };
type Run = Clock & { complete?: boolean };

function examples(index: number, { today, zone }: Clock): GoogleEvent[] {
  const first = today - weekdayOf(today) - 7;
  const at = (day: number, clock: string, timeZone = zone) => ({
    dateTime: new Date(instantOfTime({ kind: "zoned", zone, local: `${formatDate(day)}T${clock}` }, zone)).toISOString(), timeZone,
  });
  const names = [
    ["School pickup", "Family catch-up", "Anniversary", "Train to the coast"],
    ["Partner preview", "Product workshop", "Studio holiday", "Prototype review"],
    ["Discovery call", "Creative direction", "Client deadline", "New York briefing"],
  ][index]!;
  const date = first + index + 1;
  const guests = [
    { displayName: "Alma Reyes", email: "alma@example.test", responseStatus: "accepted" },
    { displayName: "Theo Kim", email: "theo@example.test", optional: true, responseStatus: "tentative" },
  ];
  const events: GoogleEvent[] = [
    { summary: names[0], start: at(date, "16:00"), end: at(date, "16:45"), visibility: "private",
      recurrence: ["RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=2"], reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 30 }] } },
    { summary: names[1], start: at(date + 7, "12:00"), end: at(date + 7, "12:45"), attendees: guests, location: "Video call",
      // i18n-ignore: English fixture content stored with the sample meeting.
      hangoutLink: "https://meet.google.com/dem-otst-abc", description: "Review the agenda together and agree on next steps.",
      reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 10 }, { method: "popup", minutes: 60 }, { method: "email", minutes: 1440 }] } },
    { summary: names[2], start: { date: formatDate(date + 14) }, end: { date: formatDate(date + 15) }, transparency: "transparent", visibility: "public" },
    { summary: names[3], start: at(date + 21, "11:00", "America/New_York"), end: at(date + 21, "12:30", "America/New_York"),
      visibility: "private", reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 90 }] } },
    { summary: ["Reading hour", "Focus time", "Office hours"][index], start: at(first + 4, "17:00"), end: at(first + 4, "18:00"),
      recurrence: ["RRULE:FREQ=WEEKLY;BYDAY=TH,FR;COUNT=8"], transparency: index === 2 ? "transparent" : "opaque" },
  ];
  return events.map((g, n) => ({ ...g, id: `demo${index}${n}`, iCalUID: `terno-google-${index}-${n}@calendar.example` }));
}

/** Called only after validating the whole demo mailbox. Keep the existing Freelance calendar and all its edits. */
export async function seedGoogleExamples(b: BackendCore, accounts: readonly Account[], anchor?: Clock) {
  const { calendar, store } = b;
  const saved = await store.settings.get<Run | null>(KEY, null);
  if (!saved?.complete && !(await readCalendarEnabled(store))) return;
  const now = new Date(b.now());
  const clock = saved ?? anchor ?? { today: dayNumber(now.getFullYear(), now.getMonth() + 1, now.getDate()), zone: deviceZone() };
  const group = accounts.filter((a) => !a.email.endsWith("@icloud.com")).sort((a, b) => a.id - b.id).slice(0, 3);
  const calendars = await store.calendar.calendars();
  const ids: number[] = [];
  if (!saved) await store.settings.set(KEY, { today: clock.today, zone: clock.zone });
  for (const [index, a] of group.entries()) {
    const existing = calendars.find((c) => c.source === "local" && c.accountId === a.id);
    if (saved?.complete && !existing) continue;
    const cal = existing ?? await store.calendar.createCalendar({ accountId: a.id, syncId: ternoCalendarId(a.email), source: "local",
      name: a.displayName || a.email, zone: clock.zone, primary: true, position: calendars.length + index, now: b.now() });
    ids.push(cal.id);
    if (saved?.complete) continue;
    const rows = [];
    for (const resource of examples(index, clock)) {
      const event = eventFromGoogle(resource, { calendarId: String(cal.id), calendarZone: clock.zone })!;
      if ((await store.calendar.eventsByUid(cal.id, event.uid)).length) continue;
      const input = importInput(event, cal.id, clock.zone, crypto.randomUUID(), b.now())!;
      input.detail = { ...input.detail, demoSample: true, google: event.extra, emailAlerts: emailLeads(event),
        guests: event.attendees.map((g) => ({ email: g.email, name: g.name, optional: g.role === "optional", answer: g.answer })) };
      rows.push(withInstances(input, [], b.now()));
    }
    if (rows.length) await store.calendar.writeEvents(rows);
  }
  calendar.simulateGoogleCalendars(ids);
  if (!saved?.complete) await store.settings.set(KEY, { today: clock.today, zone: clock.zone, complete: true });
}
