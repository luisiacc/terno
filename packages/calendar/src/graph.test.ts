import { describe, expect, it } from "vitest";
import { calendarFromGraph, eventFromGraph, eventToGraph, graphMyAnswer, htmlText, recurrenceToGraph, rruleFromGraph, timeFromGraph, type GraphEvent } from "./graph";
import { recurrenceOf } from "./ical-read";
import { windowsFromIana } from "./zones";

// Shapes as Graph's event and calendar resources document them (v1.0), read with `Prefer: outlook.timezone="UTC"`.
const at = { calendarId: "c1" };
const utc = (local: string) => ({ dateTime: `${local}.0000000`, timeZone: "UTC" });

/** a meeting made in Madrid (09:30 there is 08:30 UTC in January), the user a tentative guest */
const MEETING: GraphEvent = {
  "@odata.etag": 'W/"DwAAABYAAAA"',
  id: "AAkALgAAAAAAHYQDEapmEc2byACqAC-EWg0A",
  iCalUId: "040000008200E00074C5B7101A82E00800000000",
  changeKey: "DwAAABYAAAA",
  type: "singleInstance",
  subject: "Planning",
  body: { contentType: "html", content: "<html><head><style>p{}</style></head><body><p>Agenda:&nbsp;<b>Q1</b></p><div>Room&amp;dial-in</div></body></html>" },
  bodyPreview: "Agenda: Q1",
  location: { displayName: "Sala 2" },
  start: utc("2027-01-04T08:30:00"),
  end: utc("2027-01-04T09:30:00"),
  originalStartTimeZone: "Romance Standard Time",
  originalEndTimeZone: "Romance Standard Time",
  isAllDay: false,
  showAs: "tentative",
  isCancelled: false,
  isOrganizer: false,
  responseStatus: { response: "tentativelyAccepted", time: "2026-12-20T10:00:00Z" },
  organizer: { emailAddress: { name: "Ana Ruiz", address: "Ana@Example.org" } },
  attendees: [
    { type: "required", status: { response: "accepted" }, emailAddress: { name: "Ana Ruiz", address: "ana@example.org" } },
    { type: "optional", status: { response: "none" }, emailAddress: { address: "sam@outlook.com" } },
    { type: "resource", status: { response: "somethingNew" }, emailAddress: { name: "Sala 2", address: "sala2@example.org" } },
  ],
  isReminderOn: true,
  reminderMinutesBeforeStart: 15,
  lastModifiedDateTime: "2026-12-20T10:00:00Z",
  onlineMeeting: { joinUrl: "https://teams.example/x" },
  categories: ["Blue"],
};

describe("Graph's events as the model's (plan 475 stage 3)", () => {
  it("a single event: on its maker's clock, its notes as text, people and answers, busy, its reminder; changeKey as etag; what Terno doesn't model kept", () => {
    const e = eventFromGraph(MEETING, at)!;
    expect(e).toMatchObject({
      id: "040000008200E00074C5B7101A82E00800000000",
      uid: "040000008200E00074C5B7101A82E00800000000",
      remoteId: MEETING.id,
      etag: "DwAAABYAAAA",
      recurrenceId: null,
      recurrence: null,
      start: { kind: "zoned", local: "2027-01-04T09:30:00", zone: "Europe/Paris" },
      end: { kind: "zoned", local: "2027-01-04T10:30:00", zone: "Europe/Paris" },
      status: "confirmed",
      busy: true,
      title: "Planning",
      location: "Sala 2",
      description: "Agenda: Q1\nRoom&dial-in",
      organizer: { email: "ana@example.org", name: "Ana Ruiz" },
      alerts: [{ action: "display", minutesBefore: 15 }],
      stampMs: Date.parse("2026-12-20T10:00:00Z"),
    });
    expect(e.attendees.map((a) => [a.email, a.role, a.answer])).toEqual([
      ["ana@example.org", "required", "accepted"],
      ["sam@outlook.com", "optional", "needs-action"],
      ["sala2@example.org", "non-participant", "unknown"],
    ]);
    expect(e.extra).toEqual({ body: MEETING.body, onlineMeeting: { joinUrl: "https://teams.example/x" }, categories: ["Blue"] });
    expect(graphMyAnswer(MEETING)).toBe("tentative");
    expect(graphMyAnswer({ ...MEETING, isOrganizer: true, responseStatus: { response: "organizer" } })).toBeNull();
    expect(graphMyAnswer({ ...MEETING, responseStatus: { response: "notResponded" } })).toBe("needs-action");
  });

  it("free time, no reminder, a cancelled meeting, a zone Terno can't place (read in UTC) and an IANA zone", () => {
    expect(eventFromGraph({ ...MEETING, showAs: "free", isReminderOn: false, isCancelled: true }, at)).toMatchObject({ busy: false, alerts: [], status: "cancelled" });
    expect(eventFromGraph({ ...MEETING, originalStartTimeZone: "Customized Time Zone" }, at)!.start).toEqual({ kind: "zoned", local: "2027-01-04T08:30:00", zone: "UTC" });
    expect(eventFromGraph({ ...MEETING, originalStartTimeZone: "America/New_York" }, at)!.start).toEqual({ kind: "zoned", local: "2027-01-04T03:30:00", zone: "America/New_York" });
    // an end in another zone (a flight) is read on its own clock
    expect(eventFromGraph({ ...MEETING, originalEndTimeZone: "Tokyo Standard Time" }, at)!.end).toEqual({ kind: "zoned", local: "2027-01-04T18:30:00", zone: "Asia/Tokyo" });
    expect(eventFromGraph({ ...MEETING, id: undefined }, at)).toBeNull();
    expect(eventFromGraph({ ...MEETING, start: { dateTime: "not a time", timeZone: "UTC" } }, at)).toBeNull();
    expect(eventFromGraph({ id: "x", "@removed": { reason: "deleted" } }, at)).toBeNull();
  });

  it("all day: the maker's day, whether Graph gives midnight or that midnight read in UTC", () => {
    const day = { ...MEETING, isAllDay: true, originalStartTimeZone: "W. Europe Standard Time", originalEndTimeZone: "W. Europe Standard Time" };
    expect(eventFromGraph({ ...day, start: utc("2027-01-05T00:00:00"), end: utc("2027-01-06T00:00:00") }, at)).toMatchObject({ start: { kind: "date", date: "2027-01-05" }, end: { kind: "date", date: "2027-01-06" } });
    // Berlin's midnight is 23:00 UTC the day before
    expect(eventFromGraph({ ...day, start: utc("2027-01-04T23:00:00"), end: utc("2027-01-05T23:00:00") }, at)).toMatchObject({ start: { kind: "date", date: "2027-01-05" }, end: { kind: "date", date: "2027-01-06" } });
    // Los Angeles' midnight is 08:00 UTC the same day
    expect(timeFromGraph(utc("2027-01-05T08:00:00"), "America/Los_Angeles", true)).toEqual({ kind: "date", date: "2027-01-05" });
  });

  it("an occurrence and an exception belong to their master's series, at their original start; their own iCalUId (one per occurrence) is not the series'", () => {
    const occurrence: GraphEvent = { ...MEETING, id: "occ-1", iCalUId: "per-occurrence-1", type: "occurrence", seriesMasterId: "master-1", originalStart: "2027-01-11T08:30:00Z" };
    const exception: GraphEvent = { ...MEETING, id: "occ-2", iCalUId: "per-occurrence-2", type: "exception", seriesMasterId: "master-1", originalStart: "2027-01-18T08:30:00Z", start: utc("2027-01-18T10:00:00"), end: utc("2027-01-18T11:00:00") };
    const o = eventFromGraph(occurrence, at)!, x = eventFromGraph(exception, at)!;
    expect(o).toMatchObject({ uid: "master-1", id: "master-1#20270111T083000Z", recurrenceId: { kind: "zoned", local: "2027-01-11T09:30:00", zone: "Europe/Paris" }, remoteId: "occ-1" });
    expect(x).toMatchObject({ uid: "master-1", recurrenceId: { local: "2027-01-18T09:30:00" }, start: { local: "2027-01-18T11:00:00" } });
    // an all-day occurrence is named by its date
    expect(eventFromGraph({ ...occurrence, isAllDay: true, start: utc("2027-01-11T00:00:00"), end: utc("2027-01-12T00:00:00"), originalStart: "2027-01-10T23:00:00Z" }, at)!.recurrenceId).toEqual({ kind: "date", date: "2027-01-11" });
    // without its series or original start it isn't one Terno can place
    expect(eventFromGraph({ ...occurrence, seriesMasterId: undefined }, at)).toBeNull();
    expect(eventFromGraph({ ...occurrence, originalStart: "2027-01-11T08:30:00" }, at)).toBeNull();
  });

  it("a series' master: its own id is the series', its pattern as a rule", () => {
    const master: GraphEvent = { ...MEETING, id: "master-1", type: "seriesMaster", recurrence: { pattern: { type: "weekly", interval: 1, daysOfWeek: ["monday", "wednesday"], firstDayOfWeek: "monday" }, range: { type: "numbered", startDate: "2027-01-04", numberOfOccurrences: 10 } } };
    const e = eventFromGraph(master, at)!;
    expect(e).toMatchObject({ uid: "master-1", id: "master-1", recurrenceId: null });
    expect(e.recurrence).toEqual(recurrenceOf(["RRULE:FREQ=WEEKLY;BYDAY=MO,WE;WKST=MO;COUNT=10"]));
  });
});

describe("Graph's recurrence as RRULE, and back", () => {
  const nine = { kind: "zoned", local: "2027-01-04T09:00:00", zone: "Europe/Madrid" } as const;
  const day = { kind: "date", date: "2027-01-04" } as const;
  const rule = (pattern: object, range: object = { type: "noEnd", startDate: "2027-01-04" }) => rruleFromGraph({ pattern, range }, nine);

  it("each pattern type, with its interval", () => {
    expect(rule({ type: "daily", interval: 2 })).toBe("FREQ=DAILY;INTERVAL=2");
    expect(rule({ type: "weekly", interval: 1, daysOfWeek: ["Tuesday"] })).toBe("FREQ=WEEKLY;BYDAY=TU;WKST=SU");
    expect(rule({ type: "absoluteMonthly", interval: 3, dayOfMonth: 15 })).toBe("FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=15");
    expect(rule({ type: "relativeMonthly", interval: 1, daysOfWeek: ["friday"], index: "last" })).toBe("FREQ=MONTHLY;BYDAY=FR;BYSETPOS=-1");
    // the index defaults to first
    expect(rule({ type: "relativeMonthly", interval: 1, daysOfWeek: ["monday", "tuesday"] })).toBe("FREQ=MONTHLY;BYDAY=MO,TU;BYSETPOS=1");
    expect(rule({ type: "absoluteYearly", interval: 1, month: 3, dayOfMonth: 9 })).toBe("FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=9");
    expect(rule({ type: "relativeYearly", interval: 1, month: 11, daysOfWeek: ["thursday"], index: "fourth" })).toBe("FREQ=YEARLY;BYMONTH=11;BYDAY=TH;BYSETPOS=4");
  });

  it("ranges: a count; an end date inclusive, on the range's clock (UTC for a timed series, the date for an all-day one)", () => {
    expect(rule({ type: "daily", interval: 1 }, { type: "numbered", numberOfOccurrences: 5 })).toBe("FREQ=DAILY;COUNT=5");
    // the end of 31 January in Madrid is 22:59:59 UTC
    expect(rule({ type: "daily", interval: 1 }, { type: "endDate", endDate: "2027-01-31", recurrenceTimeZone: "Romance Standard Time" })).toBe("FREQ=DAILY;UNTIL=20270131T225959Z");
    expect(rruleFromGraph({ pattern: { type: "daily", interval: 1 }, range: { type: "endDate", endDate: "2027-01-31" } }, day)).toBe("FREQ=DAILY;UNTIL=20270131");
  });

  it("what Terno can't state is no rule (the series is shown as Graph expands it)", () => {
    expect(rule({ type: "hourly", interval: 1 })).toBeNull();
    expect(rule({ type: "weekly", interval: 1 })).toBeNull();
    expect(rule({ type: "weekly", interval: 1, daysOfWeek: ["someday"] })).toBeNull();
    expect(rule({ type: "daily", interval: 0 })).toBeNull();
    expect(rule({ type: "daily", interval: 1 }, { type: "numbered" })).toBeNull();
    expect(rule({ type: "daily", interval: 1 }, { type: "later" })).toBeNull();
    expect(rruleFromGraph(null, nine)).toBeNull();
  });

  it("a rule Graph can state goes back as the same pattern; one it can't is null", () => {
    const back = (rrule: string, start: typeof nine | typeof day = nine) => recurrenceToGraph({ rrule, rdates: [], exdates: [] }, start, "Europe/Paris");
    expect(back("FREQ=WEEKLY;BYDAY=MO,WE;COUNT=10")).toEqual({ pattern: { interval: 1, type: "weekly", daysOfWeek: ["monday", "wednesday"], firstDayOfWeek: "monday" }, range: { type: "numbered", numberOfOccurrences: 10, startDate: "2027-01-04", recurrenceTimeZone: "Romance Standard Time" } });
    // a zone with no golden Windows id: the range's dates in UTC
    expect(recurrenceToGraph({ rrule: "FREQ=DAILY", rdates: [], exdates: [] }, nine, "Europe/Madrid")!.range).toMatchObject({ recurrenceTimeZone: "UTC" });
    expect(back("FREQ=MONTHLY;BYDAY=-1FR")).toMatchObject({ pattern: { type: "relativeMonthly", daysOfWeek: ["friday"], index: "last" }, range: { type: "noEnd" } });
    expect(back("FREQ=YEARLY;UNTIL=20300104", day)).toMatchObject({ pattern: { type: "absoluteYearly", month: 1, dayOfMonth: 4 }, range: { type: "endDate", endDate: "2030-01-04" } });
    // the last day on the series' clock: 22:59:59 UTC is still 31 January in Paris
    expect(back("FREQ=DAILY;UNTIL=20270131T225959Z")).toMatchObject({ pattern: { type: "daily" }, range: { type: "endDate", endDate: "2027-01-31" } });
    // a weekly rule with no days repeats on the start's weekday (a Monday)
    expect(back("FREQ=WEEKLY;INTERVAL=2")).toMatchObject({ pattern: { type: "weekly", interval: 2, daysOfWeek: ["monday"] } });
    expect(back("FREQ=HOURLY")).toBeNull();
    expect(back("FREQ=MONTHLY;BYMONTHDAY=1,15")).toBeNull();
    expect(back("FREQ=MONTHLY;BYDAY=5MO")).toBeNull();
    expect(recurrenceToGraph({ rrule: "FREQ=DAILY", rdates: [], exdates: [day] }, nine, "Europe/Madrid")).toBeNull();
    // round trip of every pattern Graph has
    for (const r of ["FREQ=DAILY;INTERVAL=2", "FREQ=WEEKLY;BYDAY=TU;WKST=SU", "FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=15", "FREQ=MONTHLY;BYDAY=FR;BYSETPOS=-1", "FREQ=YEARLY;BYMONTH=11;BYDAY=TH;BYSETPOS=4"]) {
      const g = back(r)!;
      expect(rruleFromGraph(g, nine), r).toBe(r);
    }
  });
});

describe("the model back to Graph", () => {
  it("times in Windows zones Graph knows (UTC otherwise), a day at midnight; notes sent only when they changed; attendees, busy, reminder and kept fields", () => {
    const e = eventFromGraph(MEETING, at)!;
    const g = eventToGraph(e, null);
    expect(g).toMatchObject({ subject: "Planning", start: { dateTime: "2027-01-04T09:30:00", timeZone: "Romance Standard Time" }, isAllDay: false, showAs: "busy", isReminderOn: true, reminderMinutesBeforeStart: 15, onlineMeeting: { joinUrl: "https://teams.example/x" }, categories: ["Blue"] });
    // the notes untouched: the HTML body goes back as it was
    expect(g.body).toBe(MEETING.body);
    expect(eventToGraph({ ...e, description: "New agenda" }, null).body).toEqual({ contentType: "text", content: "New agenda" });
    expect(g.attendees).toEqual([
      { emailAddress: { address: "ana@example.org", name: "Ana Ruiz" }, type: "required", status: { response: "accepted" } },
      { emailAddress: { address: "sam@outlook.com" }, type: "optional", status: { response: "notResponded" } },
      { emailAddress: { address: "sala2@example.org", name: "Sala 2" }, type: "resource" },
    ]);
    expect(eventToGraph({ ...e, start: { kind: "date", date: "2027-01-05" }, end: { kind: "date", date: "2027-01-06" }, alerts: [] }, "Europe/Berlin")).toMatchObject({ start: { dateTime: "2027-01-05T00:00:00", timeZone: "W. Europe Standard Time" }, isAllDay: true, isReminderOn: false });
    // a zone without a golden Windows id: the instant in UTC
    expect(eventToGraph({ ...e, start: { kind: "zoned", local: "2027-01-04T09:30:00", zone: "Europe/Madrid" } }, null).start).toEqual({ dateTime: "2027-01-04T08:30:00", timeZone: "UTC" });
    expect(windowsFromIana("Europe/Berlin")).toBe("W. Europe Standard Time");
    expect(windowsFromIana("UTC")).toBe("UTC");
  });

  it("HTML notes as text: blocks as lines, entities read, scripts and styles dropped", () => {
    expect(htmlText("<p>One&#33;</p><script>x()</script>Two &lt;3 &#x263A; &bogus;")).toBe("One!\nTwo <3 ☺ &bogus;");
  });
});

describe("Graph's calendars as the model's", () => {
  it("the default calendar is the primary; the user's own are shown and theirs to own; one shared with them waits to be shown", () => {
    const o = { accountId: 7, accountEmail: "Sam@outlook.com", position: 1000 };
    expect(calendarFromGraph({ id: "c1", name: "Calendar", isDefaultCalendar: true, canEdit: true, owner: { name: "Sam", address: "sam@outlook.com" } }, o)).toEqual({ source: "graph", accountId: 7, remoteId: "c1", name: "Calendar", color: null, zone: null, access: "owner", primary: true, visible: true, position: 1000 });
    expect(calendarFromGraph({ id: "c2", name: "Team", canEdit: true, owner: { address: "ana@example.org" } }, o)).toMatchObject({ access: "writer", primary: false, visible: false });
    expect(calendarFromGraph({ id: "c3", name: "Holidays", canEdit: false }, o)).toMatchObject({ access: "reader", visible: false });
    expect(calendarFromGraph({ name: "No id" }, o)).toBeNull();
  });
});
