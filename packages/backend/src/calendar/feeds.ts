import { RpcError } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import type { CalendarRecord, EventInput, EventSave } from "@terno/store";
import { asRecord, withInstances } from "./family";
import { firstHorizon } from "./expand";
import { boundedText } from "./http";
import { deviceZone } from "./times";
import { importInput, readIcal } from "./transfer";

const unavailable = () => new RpcError("BAD_REQUEST", L("calendar.feedUnavailable"));

export function feedUrl(text: string) {
  try {
    const url = new URL(text);
    if (url.protocol === "https:" && !url.username && !url.password && !url.hash && url.href.length <= 2048) return url.href;
  } catch { /* Never include a private URL in a diagnostic. */ }
  throw unavailable();
}

export async function downloadRoster(request: typeof fetch, url: string) {
  try {
    const res = await request(feedUrl(url), {
      credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", cache: "no-store",
      signal: AbortSignal.timeout(15000), headers: { accept: "text/calendar" },
    });
    if (res.status !== 200) {
      await res.body?.cancel();
      throw unavailable();
    }
    const ics = await boundedText(res, 1024 * 1024, unavailable);
    if (!/^BEGIN:VCALENDAR\s*$/im.test(ics) || !/END:VCALENDAR\s*$/i.test(ics) || /^METHOD:(?!PUBLISH\s*$)/im.test(ics)) throw unavailable();
    const read = readIcal(ics, { calendarId: "subscription" });
    if (read.kind === "unreadable" || read.skipped || read.series.length > 500) throw unavailable();
    // the name it gives itself, else its site's: nobody is asked for one (plan 532)
    return { series: read.series, name: read.name?.trim().slice(0, 200) || new URL(url).hostname };
  } catch { throw unavailable(); }
}

// A partial response never replaces a good roster. The mirror cannot invite, notify, or join device sync.
export async function rosterRows(series: Awaited<ReturnType<typeof downloadRoster>>["series"], cal: CalendarRecord,
  now: number, uuid: () => string, yieldTurn: () => Promise<void>) {
  const writes: EventSave[] = [];
  const keys = new Set<string>();
  let instances = 0;
  for (const family of series) {
    const inputs = [family.master, ...family.overrides].flatMap((entry): EventInput[] => {
      if (!entry) return [];
      const input = importInput(entry, cal.id, cal.zone ?? deviceZone(), uuid(), now);
      if (!input) throw unavailable();
      const key = JSON.stringify([input.uid, input.recurrenceId]);
      if (keys.has(key)) throw unavailable();
      keys.add(key);
      return [{ ...input, organizer: null, detail: { ...input.detail, alerts: [] } }];
    });
    const overrides = inputs.filter((e) => e.recurrenceId).map((e, i) => asRecord(e, -1 - i));
    for (const input of inputs) {
      const write = withInstances(input, input.recurrenceId ? [] : overrides, now, !!input.recurrenceId, () => { throw unavailable(); });
      if (input.rrule && write.expandedTo !== firstHorizon(asRecord(input, 0), now)) throw unavailable();
      instances += write.instances.length;
      if (instances > 10000 || writes.length >= 1000) throw unavailable();
      writes.push(write);
    }
    if (writes.length % 10 === 0 || family.master?.recurrence) await yieldTurn();
  }
  return writes;
}
