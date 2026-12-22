import type { CalendarRecord } from "@terno/store";
import type { GoogleSyncHost } from "./google-sync";

/**
 * A shared calendar the user may no longer read, met while the account's list reads: it isn't up to date, and the
 * account's others go on. Whether that was news.
 */
export async function markUnreadable(host: Pick<GoogleSyncHost, "store" | "write" | "live" | "now">, cal: CalendarRecord): Promise<boolean> {
  return host.write(async () => {
    const fresh = await host.store.calendar.calendar(cal.id);
    if (!host.live() || fresh?.syncId !== cal.syncId || fresh.sync.mirrorReady === false) return false;
    await host.store.calendar.updateCalendar(cal.id, { sync: { ...fresh.sync, mirrorReady: false }, now: host.now() });
    return true;
  });
}
