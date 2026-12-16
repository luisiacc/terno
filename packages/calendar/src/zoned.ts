// An instant as a stored time in a zone, to the minute. One its wall time can't name (in the hour the clocks go back,
// which comes twice) is kept in UTC, so the instant given is the one saved (Astra's stage 4 review #10). Shared by the
// agents' tools and the editor's new events.

import type { CalendarTime } from "@terno/core";
import { formatLocal, MINUTE_MS } from "./wall";
import { zoneTimeline } from "./zone-time";

const minuteLocal = (wall: number) => formatLocal(wall).slice(0, 16);

export function zonedAt(ms: number, zone: string): CalendarTime {
  const at = Math.floor(ms / MINUTE_MS) * MINUTE_MS;
  const tl = zoneTimeline(zone) ?? zoneTimeline("UTC")!;
  const wall = tl.wallAt(at);
  return tl.instantOf(wall) === at ? { kind: "zoned", local: minuteLocal(wall), zone } : { kind: "zoned", local: minuteLocal(at), zone: "UTC" };
}
