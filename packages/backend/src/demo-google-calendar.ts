// Plans 482, 484. Convert Google resources locally. No grants, provider ids, outbox entries or live invitations.
import { eventFromGoogle, type GoogleEvent } from "@terno/calendar/google";
import { dayNumber, formatDate, weekdayOf } from "@terno/calendar/wall";
import { instantOfTime } from "@terno/calendar/zoned";
import type { Account } from "@terno/core";
import { readCalendarEnabled } from "./settings";
import type { BackendCore } from "./core";
import { isExtraCalendar, ternoCalendarId, withInstances } from "./calendar/family";
import { emailLeads } from "./calendar/event-options";
import { importInput } from "./calendar/transfer";
import { deviceZone } from "./calendar/times";

const KEY = "demo.calendar.google";
type Clock = { today: number; zone: string };
type Run = Clock & { complete?: boolean; grouped?: boolean };
type SampleSet = number | "projects" | "team";

function examples(index: SampleSet, { today, zone }: Clock): GoogleEvent[] {
  const first = today - weekdayOf(today) - 7;
  const at = (day: number, clock: string, timeZone = zone) => ({
    dateTime: new Date(instantOfTime({ kind: "zoned", zone, local: `${formatDate(day)}T${clock}` }, zone)).toISOString(), timeZone,
  });
  if (index === "projects" || index === "team") {
    const projects = index === "projects";
    const titles = projects
      ? ["Research kickoff", "Prototype testing", "Design handoff", "Launch review"]
      : ["Studio day", "Team offsite", "Volunteer day", "Summer hours"];
    return titles.map((summary, n) => {
      const date = first + 7 * n + (projects ? 1 : 4);
      return {
        id: `demo${index}${n}`, iCalUID: `terno-google-${index}-${n}@calendar.example`, summary,
        ...(projects
          ? { start: at(date, "11:15"), end: at(date, "12:00") }
          : { start: { date: formatDate(date) }, end: { date: formatDate(date + 1) }, transparency: "transparent" }),
      };
    });
  }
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

async function addSamples(b: BackendCore, id: number, index: SampleSet, clock: Clock) {
  const rows = [];
  for (const resource of examples(index, clock)) {
    const event = eventFromGoogle(resource, { calendarId: String(id), calendarZone: clock.zone })!;
    if ((await b.store.calendar.eventsByUid(id, event.uid)).length) continue;
    const input = importInput(event, id, clock.zone, crypto.randomUUID(), b.now())!;
    input.detail = { ...input.detail, demoSample: true, google: event.extra, emailAlerts: emailLeads(event),
      guests: event.attendees.map((g) => ({ email: g.email, name: g.name, optional: g.role === "optional", answer: g.answer })) };
    rows.push(withInstances(input, [], b.now()));
  }
  if (rows.length) await b.store.calendar.writeEvents(rows);
}

/** The completed original Google samples and the two extra calendars upgrade independently. */
export async function seedGoogleExamples(b: BackendCore, accounts: readonly Account[], anchor?: Clock) {
  const { calendar, store } = b;
  const saved = await store.settings.get<Run | null>(KEY, null);
  const upgrade = !saved?.grouped && await readCalendarEnabled(store);
  if (!saved && !upgrade) return;
  const now = new Date(b.now());
  const clock = saved ?? anchor ?? { today: dayNumber(now.getFullYear(), now.getMonth() + 1, now.getDate()), zone: deviceZone() };
  // A removed or renamed account must not shift the others into its sample set. The two editions use different work addresses.
  const group = [
    accounts.find((a) => a.email === "luis.cordero@gmail.com"),
    accounts.find((a) => a.email === "luis@acme.example" || a.email === "luis@acme.studio"),
    accounts.find((a) => a.email === "hola@luiscordero.dev" || a.email === "hola@luiscordero.example"),
  ];
  const calendars = await store.calendar.calendars();
  let position = calendars.length;
  const ids: number[] = [];
  if (upgrade && !saved) await store.settings.set(KEY, { today: clock.today, zone: clock.zone });

  async function register(account: Account, index: SampleSet, name: string, color?: string) {
    const primary = typeof index === "number";
    const base = ternoCalendarId(account.email);
    const syncId = primary ? base : `demo:${index}:${base}`;
    const seed = upgrade && (!primary || !saved?.complete);
    let cal = calendars.find((c) => c.source === "local" && c.accountId === account.id && c.syncId === syncId);
    if (!cal && seed) {
      cal = await store.calendar.createCalendar({
        syncId, accountId: account.id, source: "local", name, color, primary, access: index === "team" ? "reader" : "owner",
        zone: clock.zone, position: position++, now: b.now(),
      });
    }
    if (!cal) return;
    ids.push(cal.id);
    if (seed) await addSamples(b, cal.id, index, clock);
  }

  for (const [index, a] of group.entries()) if (a) await register(a, index, a.displayName || a.email);
  const studio = group[1];
  if (studio) {
    await register(studio, "projects", "Projects", "violet");
    await register(studio, "team", "Team calendar", "rose");
  }
  // Restore the offline routing even when Calendar was turned off after the last launch.
  for (const c of calendars) {
    if (c.source === "local" && isExtraCalendar(c.syncId) && group.some((a) => a?.id === c.accountId)) ids.push(c.id);
  }
  calendar.simulateGoogleCalendars(ids);
  if (upgrade) await store.settings.set(KEY, { today: clock.today, zone: clock.zone, complete: true, grouped: true });
}
