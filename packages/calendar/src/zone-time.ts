// Plan 475: a zone's UTC offsets as a timeline of transitions, read from the runtime's time zone data (Intl) once per zone
// and year, so turning a wall time into an instant is arithmetic. The expander converts every occurrence of every series:
// asking Intl for each (core's instantsAt asks it four times) would cost seconds over a mailbox's calendars.

import { regionClock } from "@terno/core";
import { DAY_MS, civilOf, dayNumber } from "./wall";

export interface Transition {
  /** the first instant (UTC ms) of the new offset */
  atMs: number;
  /** offsets in ms (wall − UTC) */
  from: number;
  to: number;
}

interface YearTable {
  /** UTC ms of Jan 1 00:00 UTC, and of the next year's */
  start: number;
  end: number;
  /** instants each offset applies from (the first is `start`), and the offsets */
  at: number[];
  offsets: number[];
}

/** Zones and years kept: a calendar names a handful of zones and spans a few years; anything past the caps is read again. */
const ZONES_MAX = 64;
const SAMPLE_MS = 7 * DAY_MS;
const YEARS_MAX = 64;

export class ZoneTimeline {
  private readonly years = new Map<number, YearTable>();
  private last: YearTable | null = null;

  constructor(
    readonly zone: string,
    private readonly clock: ((ms: number) => number) | null,
  ) {}

  /** The offset (wall − UTC, ms) at an instant. */
  offsetAt(ms: number): number {
    if (!this.clock) return 0;
    let t = this.last;
    if (!t || ms < t.start || ms >= t.end) {
      t = this.year(civilOf(Math.floor(ms / DAY_MS)).year);
      this.last = t;
    }
    // transitions are few (two a year at most, almost always): a scan from the end beats a search
    for (let i = t.at.length - 1; i > 0; i--) if (ms >= t.at[i]!) return t.offsets[i]!;
    return t.offsets[0]!;
  }

  /** The wall time a clock in the zone shows at an instant. */
  wallAt(ms: number): number {
    return ms + this.offsetAt(ms);
  }

  /**
   * The instant a wall time names in the zone (RFC 5545 §3.3.5): the earlier one in an autumn overlap, and in a spring
   * gap the offset before the gap (so 02:30 in a gap from 02:00 to 03:00 is 03:30 after it).
   */
  instantOf(wall: number): number {
    if (!this.clock) return wall;
    const before = this.offsetAt(wall - DAY_MS);
    const after = this.offsetAt(wall + DAY_MS);
    const a = wall - before;
    const b = wall - after;
    const aFits = this.offsetAt(a) === before;
    const bFits = this.offsetAt(b) === after;
    if (aFits && bFits) return Math.min(a, b);
    if (aFits) return a;
    if (bFits) return b;
    return a;
  }

  /** Every transition in `[fromMs, toMs)`, in order. */
  transitions(fromMs: number, toMs: number): Transition[] {
    const out: Transition[] = [];
    if (!this.clock || toMs <= fromMs) return out;
    const first = civilOf(Math.floor(fromMs / DAY_MS)).year;
    const lastYear = civilOf(Math.floor((toMs - 1) / DAY_MS)).year;
    let prev = this.offsetAt(fromMs);
    for (let y = first; y <= lastYear; y++) {
      const t = this.year(y);
      for (let i = 0; i < t.at.length; i++) {
        const at = t.at[i]!;
        const off = t.offsets[i]!;
        if (at >= fromMs && at < toMs && off !== prev) out.push({ atMs: at, from: prev, to: off });
        if (at < toMs) prev = off;
      }
    }
    return out;
  }

  private offsetRead(ms: number): number {
    const s = Math.floor(ms / 1000) * 1000;
    return this.clock!(s) - s;
  }

  private year(year: number): YearTable {
    const known = this.years.get(year);
    if (known) return known;
    const start = dayNumber(year, 1, 1) * DAY_MS;
    const end = dayNumber(year + 1, 1, 1) * DAY_MS;
    const at = [start];
    const offsets = [this.offsetRead(start)];
    // a sample a week (no zone has changed its offset twice within one since the 1940s), then a search for the second
    // it changed: a cold year costs ~90 reads of Intl instead of ~400, which a first expansion's slice would feel
    let lo = start;
    let current = offsets[0]!;
    for (let t = start + SAMPLE_MS; t < end + SAMPLE_MS; t += SAMPLE_MS) {
      const probe = Math.min(t, end - 1000);
      const off = this.offsetRead(probe);
      if (off !== current) {
        let a = lo;
        let b = probe;
        while (b - a > 1000) {
          const mid = a + Math.floor((b - a) / 2000) * 1000;
          if (this.offsetRead(mid) === current) a = mid;
          else b = mid;
        }
        at.push(b);
        offsets.push(off);
        current = off;
      }
      lo = probe;
    }
    const table = { start, end, at, offsets };
    if (this.years.size >= YEARS_MAX) this.years.delete(this.years.keys().next().value!);
    this.years.set(year, table);
    return table;
  }
}

const TIMELINES = new Map<string, ZoneTimeline | null>();
const UTC = new ZoneTimeline("UTC", null);

/** The zone's timeline; null for a zone the runtime doesn't know (or an abbreviation like "EST", which isn't a region). */
export function zoneTimeline(zone: string): ZoneTimeline | null {
  if (zone === "UTC" || zone === "Etc/UTC") return UTC;
  const known = TIMELINES.get(zone);
  if (known !== undefined) return known;
  const clock = regionClock(zone);
  const timeline = clock ? new ZoneTimeline(zone, clock) : null;
  if (TIMELINES.size >= ZONES_MAX) TIMELINES.delete(TIMELINES.keys().next().value!);
  TIMELINES.set(zone, timeline);
  return timeline;
}
