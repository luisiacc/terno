// Plan 464: invitations as Google Calendar, Exchange and iCloud write them (their shape, fictional people and events), for
// tests in core, the backend and e2e. Lines are CRLF and folded as those servers fold them.

const crlf = (lines: string[]) => `${lines.join("\r\n")}\r\n`;

/** Google Calendar's shape: an IANA TZID with its VTIMEZONE, the attendee line folded. To sam@example.com. */
export const GOOGLE_INVITE = crlf([
  "BEGIN:VCALENDAR",
  "PRODID:-//Google Inc//Google Calendar 70.9054//EN",
  "VERSION:2.0",
  "CALSCALE:GREGORIAN",
  "METHOD:REQUEST",
  "BEGIN:VTIMEZONE",
  "TZID:Europe/London",
  "X-LIC-LOCATION:Europe/London",
  "BEGIN:DAYLIGHT",
  "TZOFFSETFROM:+0000",
  "TZOFFSETTO:+0100",
  "TZNAME:BST",
  "DTSTART:19700329T010000",
  "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU",
  "END:DAYLIGHT",
  "BEGIN:STANDARD",
  "TZOFFSETFROM:+0100",
  "TZOFFSETTO:+0000",
  "TZNAME:GMT",
  "DTSTART:19701025T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU",
  "END:STANDARD",
  "END:VTIMEZONE",
  "BEGIN:VEVENT",
  "DTSTART;TZID=Europe/London:20270115T160000",
  "DTEND;TZID=Europe/London:20270115T170000",
  "DTSTAMP:20261214T120000Z",
  "ORGANIZER;CN=Ana Ruiz:mailto:ana.ruiz@example.org",
  "UID:7kq2designreview@google.com",
  "ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;CN=Ana Ruiz;X-NUM",
  " -GUESTS=0:mailto:ana.ruiz@example.org",
  "ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=",
  " TRUE;CN=sam@example.com;X-NUM-GUESTS=0:mailto:sam@example.com",
  "CREATED:20261214T115900Z",
  "DESCRIPTION:Quarterly review of the new reader.\\nBring notes\\, please.",
  "LAST-MODIFIED:20261214T120000Z",
  "LOCATION:Room 4\\, Riverside",
  "SEQUENCE:0",
  "STATUS:CONFIRMED",
  "SUMMARY:Design review",
  "TRANSP:OPAQUE",
  "END:VEVENT",
  "END:VCALENDAR",
]);

/** Exchange's shape: a Windows zone name with its rules from 1601, a weekly series, the attendee spelled in capitals. */
export const OUTLOOK_INVITE = crlf([
  "BEGIN:VCALENDAR",
  "METHOD:REQUEST",
  "PRODID:Microsoft Exchange Server 2010",
  "VERSION:2.0",
  "BEGIN:VTIMEZONE",
  "TZID:Eastern Standard Time",
  "BEGIN:STANDARD",
  "DTSTART:16010101T020000",
  "TZOFFSETFROM:-0400",
  "TZOFFSETTO:-0500",
  "RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=1SU;BYMONTH=11",
  "END:STANDARD",
  "BEGIN:DAYLIGHT",
  "DTSTART:16010101T020000",
  "TZOFFSETFROM:-0500",
  "TZOFFSETTO:-0400",
  "RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=2SU;BYMONTH=3",
  "END:DAYLIGHT",
  "END:VTIMEZONE",
  "BEGIN:VEVENT",
  "ORGANIZER;CN=Priya Natarajan:mailto:priya@contoso.example",
  "ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE;CN=Sam Lee:mailto:Sam@Example.com",
  "DESCRIPTION;LANGUAGE=en-US:Weekly sync\\n",
  "RRULE:FREQ=WEEKLY;BYDAY=TU;INTERVAL=1",
  "UID:040000008200E00074C5B7101A82E00800000000ABCDEF0123456789",
  "SUMMARY;LANGUAGE=en-US:Weekly sync",
  "DTSTART;TZID=Eastern Standard Time:20270105T093000",
  "DTEND;TZID=Eastern Standard Time:20270105T100000",
  "CLASS:PUBLIC",
  "PRIORITY:5",
  "DTSTAMP:20261214T150000Z",
  "TRANSP:OPAQUE",
  "STATUS:CONFIRMED",
  "SEQUENCE:0",
  "LOCATION;LANGUAGE=en-US:Microsoft Teams Meeting",
  "END:VEVENT",
  "END:VCALENDAR",
]);

/** iCloud's shape: an all-day event, quoted names, a second revision. */
export const ICLOUD_INVITE = crlf([
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "PRODID:-//Apple Inc.//iCloud 2.0//EN",
  "METHOD:REQUEST",
  "BEGIN:VEVENT",
  "UID:9F1C2B3A-1111-4C3D-9E8F-0A1B2C3D4E5F",
  "DTSTAMP:20261214T090000Z",
  "DTSTART;VALUE=DATE:20270220",
  "DTEND;VALUE=DATE:20270221",
  "SUMMARY:Lena’s birthday picnic",
  "LOCATION:Parque del Retiro",
  'ORGANIZER;CN="Lena Ortiz":mailto:lena@icloud.example',
  'ATTENDEE;CN="Lena Ortiz";PARTSTAT=ACCEPTED;ROLE=CHAIR:mailto:lena@icloud.example',
  'ATTENDEE;CN="Sam Lee";CUTYPE=INDIVIDUAL;PARTSTAT=NEEDS-ACTION;ROLE=REQ-PARTICIPANT;RSVP=TRUE:mailto:sam@example.com',
  "SEQUENCE:1",
  "END:VEVENT",
  "END:VCALENDAR",
]);

export interface InviteSpec {
  method?: string;
  uid?: string;
  sequence?: number;
  stamp?: string;
  /** DTSTART/DTEND lines' `;params:value` parts, e.g. `:20270301T100000Z` */
  start?: string;
  end?: string | null;
  summary?: string;
  organizer?: string;
  attendees?: string[];
  recurrenceId?: string | null;
  status?: string;
  rrule?: string;
  /** more VEVENT lines */
  extra?: string[];
}

/** A plain invitation (UTC times) to vary in tests. */
export function invite(s: InviteSpec = {}): string {
  return crlf([
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Example//Test//EN",
    `METHOD:${s.method ?? "REQUEST"}`,
    "BEGIN:VEVENT",
    `UID:${s.uid ?? "plain-event-1@example.org"}`,
    ...(s.recurrenceId ? [`RECURRENCE-ID${s.recurrenceId}`] : []),
    `SEQUENCE:${s.sequence ?? 0}`,
    `DTSTAMP:${s.stamp ?? "20261214T100000Z"}`,
    ...(s.start === "" ? [] : [`DTSTART${s.start ?? ":20270301T100000Z"}`]),
    ...(s.end === null ? [] : [`DTEND${s.end ?? ":20270301T110000Z"}`]),
    `SUMMARY:${s.summary ?? "Planning"}`,
    ...(s.status ? [`STATUS:${s.status}`] : []),
    ...(s.rrule ? [`RRULE:${s.rrule}`] : []),
    `ORGANIZER;CN=Ana Ruiz:${s.organizer ?? "mailto:ana.ruiz@example.org"}`,
    ...(s.attendees ?? ["ATTENDEE;CN=Sam Lee;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:sam@example.com"]),
    ...(s.extra ?? []),
    "END:VEVENT",
    "END:VCALENDAR",
  ]);
}
