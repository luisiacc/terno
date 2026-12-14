/** Plan 281 (owner, 2026-11-26): People's order follows What matters' word on what isn't open yet (`TodayWhy.ahead`). */
import { describe, expect, it } from "vitest";
import { orderPeopleOpen, PEOPLE_PINNED_MAX, peoplePins, personItemId, personSince, sortPeopleOpen, sortPersonItems, type PersonItem, type PersonOpen } from "./people-view";
import type { ThreadSummary } from "./types";

const NOW = new Date(2026, 10, 26, 19).getTime();
const DAY = 86_400_000;
const thread = { id: 1, lastDate: NOW - 20 * DAY } as ThreadSummary;
/** a dated item: came then, behind Coming up until `ahead` (its deadline after) when given */
const dated = (id: number, came: number, ahead?: number, due?: number): PersonItem => ({ kind: "today", item: { id: `dated:${id}`, thread, why: { kind: "dated", came, dueAt: due, ...(ahead !== undefined && { ahead }) } } });
const person = (key: string, items: PersonItem[]): PersonOpen => {
  const sorted = sortPersonItems(items, NOW);
  return { key, email: key, name: key, items: sorted, since: personSince(sorted, NOW) };
};

describe("People's order", () => {
  // two renewals whose deadlines and times to act sort in opposite orders: the one due later comes to act on first
  const soonDue = dated(1, NOW - 15 * DAY, NOW + 20 * DAY, NOW + 21 * DAY);
  const laterDue = dated(2, NOW - 14 * DAY, NOW + 10 * DAY, NOW + 40 * DAY);
  const reply = dated(3, NOW - 2 * DAY);

  it("a person's items: what's open now first, however long the rest has been there; then what isn't open yet, by when it is", () => {
    const p = person("ana", [soonDue, laterDue, reply]);
    expect(p.items.map(personItemId)).toEqual(["dated:3", "dated:2", "dated:1"]);
    expect(p.since).toBe(NOW - 2 * DAY);
  });

  it("Open: who has something open now first; those with nothing open yet last, by when theirs is, never counted", () => {
    const people = sortPeopleOpen([person("gonzalo", [soonDue]), person("bea", [reply]), person("carl", [laterDue])], NOW);
    expect(people.map((p) => [p.key, p.since])).toEqual([
      ["bea", NOW - 2 * DAY],
      ["carl", null],
      ["gonzalo", null],
    ]);
  });

  it("plan 354: most recent first flips who is waiting now (ties by key); not yet stays last, soonest first; the list itself is untouched", () => {
    const old = dated(4, NOW - 9 * DAY);
    const tie = dated(5, NOW - 2 * DAY);
    const open = sortPeopleOpen([person("gonzalo", [soonDue]), person("bea", [reply]), person("carl", [laterDue]), person("dora", [old]), person("abe", [tie])], NOW);
    const before = open.map((p) => p.key);
    expect(before).toEqual(["dora", "abe", "bea", "carl", "gonzalo"]);
    expect(orderPeopleOpen(open, "longest")).toBe(open);
    expect(orderPeopleOpen(open, "recent").map((p) => p.key)).toEqual(["abe", "bea", "dora", "carl", "gonzalo"]);
    expect(open.map((p) => p.key)).toEqual(before);
  });
});

describe("plan 456: pins as they may be kept", () => {
  it("valid addresses only, names trimmed and cut, one per person (the first), at most the cap; not a list: undefined", () => {
    expect(peoplePins([{ email: " ana@x.test ", name: "  Ana  " }, { email: "Ana+news@X.test", name: "again" }, { email: "nope", name: "" }, { name: "no address" }, null, { email: "bo@x.test", name: 3 }])).toEqual([
      { email: "ana@x.test", name: "Ana" },
      { email: "bo@x.test", name: "" },
    ]);
    expect(peoplePins([{ email: "a@x.test", name: "x".repeat(500) }])![0]!.name).toHaveLength(200);
    expect(peoplePins(Array.from({ length: PEOPLE_PINNED_MAX + 5 }, (_, i) => ({ email: `p${i}@x.test`, name: "" })))).toHaveLength(PEOPLE_PINNED_MAX);
    expect(peoplePins("ana@x.test")).toBeUndefined();
  });
});
