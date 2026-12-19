import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { demoRegistry } from "@terno/mail";
import { afterEach, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import { seedDemo } from "./demo";
import { seedDemoCalendar } from "./demo-calendar";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

// The day before the US spring transition. The AI demo's clock is covered by the written mailbox test.
const now = new Date(2027, 2, 13, 23, 30).getTime();
const week = (b: Backend) => b.calendar.range(new Date(2027, 2, 11).getTime(), new Date(2027, 2, 18).getTime());

async function profile(edition: "demo" | "fixture" = "demo") {
  const dir = mkdtempSync(join(tmpdir(), "terno-demo-calendar-"));
  const open = () => new Backend({ dbPath: join(dir, "test.db"), version: "test", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, iconTransport: null, now: () => now });
  let b = open();
  cleanups.push(async () => {
    await b.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  await seedDemo(b.store, { threads: 40, accounts: 4, edition });
  return { b, reopen: async () => {
    await b.stop();
    b = open();
    await b.store.ready;
    return b;
  } };
}

it("adds a week around the demo's local today to existing mail, keeping settings and later changes", async () => {
  const { b, reopen } = await profile();
  const app = { ai: { provider: "none" }, contactPhotos: true };
  await b.store.settings.set("app", app);
  await seedDemoCalendar(b);
  expect(await b.store.settings.get("app", {})).toEqual({ ...app, calendarEnabled: true });
  const events = await week(b);
  const review = events.find((e) => e.title === "Brand review")!;
  expect(review.startMs).toBe(new Date(2027, 2, 13, 15).getTime());
  expect(events.some((e) => e.calendarId !== review.calendarId && !e.allDay && e.startMs < review.endMs && e.endMs > review.startMs)).toBe(true);
  expect(events.some((e) => e.allDay && e.endMs - e.startMs > 86_400_000)).toBe(true);
  expect(events.some((e) => e.recurring)).toBe(true);
  expect(await b.calendar.event(review.eventId)).toMatchObject({ notes: expect.any(String), location: expect.any(String), alerts: [], invites: null });
  await b.calendar.delete({ id: review.eventId });
  await b.store.settings.set("app", { ...app, calendarEnabled: false });
  const next = await reopen();
  await seedDemoCalendar(next);
  expect((await next.calendar.state()).enabled).toBe(false);
  await next.store.settings.set("app", { ...app, calendarEnabled: true });
  expect((await next.calendar.state()).calendars.filter((c) => c.simulated)).toHaveLength(5);
  await seedDemoCalendar(next);
  expect(await week(next)).toEqual(events.filter((e) => e.eventId !== review.eventId));
});

it("retries an incomplete import on an already enabled profile without duplicating the first calendar", async () => {
  const { b } = await profile();
  await b.store.settings.set("app", { calendarEnabled: true });
  const real = b.calendar.importIcs.bind(b.calendar);
  const importer = vi.spyOn(b.calendar, "importIcs").mockImplementationOnce(real).mockResolvedValueOnce({ added: 0, skipped: 1 });
  await expect(seedDemoCalendar(b)).rejects.toThrow(/calendar/i);
  importer.mockRestore();
  const before = await week(b);
  expect(before.length).toBeGreaterThan(0);
  vi.spyOn(b, "now").mockReturnValue(new Date(2027, 2, 14, 10).getTime());
  await seedDemoCalendar(b);
  const after = await week(b);
  const review = after.find((e) => e.title === "Brand review")!;
  const pickup = after.find((e) => e.title === "Pick up prints")!;
  expect(pickup.startMs - review.startMs).toBe(45 * 60_000);
  expect(after).toEqual(expect.arrayContaining(before));
  expect(new Set(after.map((e) => e.calendarId)).size).toBe(6);
});

it("leaves fixtures and mixed profiles alone", async () => {
  const { b } = await profile();
  await b.store.accounts.setProviderConfig((await b.store.accounts.list())[0]!.id, { demo: false });
  for (const backend of [b, (await profile("fixture")).b]) {
    await seedDemoCalendar(backend);
    expect((await backend.calendar.state()).enabled).toBe(false);
    expect(await backend.store.calendar.calendars()).toEqual([]);
  }
});

it("keeps a newer imported sample and still adds the other events", async () => {
  const { b } = await profile();
  await b.store.settings.set("app", { calendarEnabled: true });
  await b.calendar.settingsChanged();
  const local = (await b.calendar.state()).calendars.find((c) => c.name === "Freelance")!;
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:terno-demo-brand@calendar.example",
    "DTSTAMP:20270201T000000Z", "SUMMARY:Revised brief", "DTSTART:20270313T170000", "DTEND:20270313T180000",
    "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
  expect(await b.calendar.importIcs(local.id, ics)).toEqual({ added: 1, skipped: 0 });
  await seedDemoCalendar(b);
  const titles = (await week(b)).map((e) => e.title);
  expect(titles).toContain("Revised brief");
  expect(titles).not.toContain("Brand review");
  expect(titles).toContain("Portfolio update");
});

it("uses the demo clock's zone even when the local calendars were created in another zone", async () => {
  const { b } = await profile();
  await b.store.settings.set("app", { calendarEnabled: true });
  await b.calendar.settingsChanged();
  const zone = new Date(now).getTimezoneOffset() === -540 ? "America/Los_Angeles" : "Asia/Tokyo";
  for (const c of (await b.calendar.state()).calendars) await b.store.calendar.updateCalendar(c.id, { now, zone });
  await seedDemoCalendar(b);
  const review = (await week(b)).find((e) => e.title === "Brand review")!;
  expect(review.startMs).toBe(new Date(2027, 2, 13, 15).getTime());
});

const month = (b: Backend) => b.calendar.range(new Date(2027, 1, 28).getTime(), new Date(2027, 2, 28).getTime());

it("fills four weeks with distinct appointments, concurrent starts, all-day stacks and overnight events", async () => {
  const { b } = await profile();
  await seedDemoCalendar(b);
  const events = await month(b);
  expect(new Set(events.map((e) => e.eventId)).size).toBeGreaterThanOrEqual(100);
  const keys = await Promise.all((await b.store.calendar.calendars()).map((c) => b.store.calendar.eventKeys(c.id)));
  expect(new Set(keys.flat().map((e) => e.uid)).size).toBe(147);
  for (let i = 0; i < 4; i++) {
    const starts = events.filter((e) => {
      const date = (d: number) => e.allDay ? Date.UTC(2027, 1, 28 + d) : new Date(2027, 1, 28 + d).getTime();
      return !e.recurring && e.startMs >= date(i * 7) && e.startMs < date(i * 7 + 7);
    });
    expect(starts.length).toBeGreaterThanOrEqual(26);
    expect(starts.some((e) => e.allDay)).toBe(true);
    const timed = starts.filter((e) => !e.allDay);
    expect(timed.some((a) => timed.some((b) => a !== b && a.startMs < b.endMs && b.startMs < a.endMs))).toBe(true);
  }
  const at = (ms: number, allDay: boolean) => events.filter((e) => e.allDay === allDay && e.startMs <= ms && ms < e.endMs);
  expect(at(new Date(2027, 2, 10, 14, 15).getTime(), false)).toHaveLength(4);
  expect(at(Date.UTC(2027, 2, 17), true).length).toBeGreaterThanOrEqual(3);
  expect(events.some((e) => !e.allDay && new Date(e.startMs).getDate() !== new Date(e.endMs).getDate())).toBe(true);
});

it("upgrades a completed 20-event demo once, respecting disabled Calendar and previously deleted samples", async () => {
  const { b } = await profile();
  await b.store.settings.set("demo.calendar", true);
  await b.store.settings.set("app", { calendarEnabled: false });
  await seedDemoCalendar(b);
  expect((await b.calendar.state()).enabled).toBe(false);
  await b.store.settings.set("app", { calendarEnabled: true });
  const real = b.calendar.importIcs.bind(b.calendar);
  const importer = vi.spyOn(b.calendar, "importIcs").mockImplementationOnce(async (id, text) => {
    const first = text.slice(0, text.indexOf("END:VEVENT") + "END:VEVENT".length);
    await real(id, first + "\r\nEND:VCALENDAR\r\n");
    return { added: 1, skipped: 1 };
  });
  await expect(seedDemoCalendar(b)).rejects.toThrow(/calendar/i);
  importer.mockRestore();
  const partial = await month(b);
  expect(partial).toHaveLength(1);
  await b.store.settings.set("app", { calendarEnabled: false });
  await seedDemoCalendar(b);
  expect((await b.calendar.state()).enabled).toBe(false);
  await b.store.settings.set("app", { calendarEnabled: true });
  await seedDemoCalendar(b);
  const added = await month(b);
  expect(added).toHaveLength(151);
  expect(added).toContainEqual(partial[0]);
  expect(added.some((e) => e.title === "Brand review")).toBe(false);
  await b.calendar.delete({ id: added[0]!.eventId });
  await seedDemoCalendar(b);
  expect(await month(b)).toHaveLength(150);
});

it("can show five simultaneous starts when Tuesday's next-day handoff falls in the Wednesday group", async () => {
  const { b } = await profile();
  vi.spyOn(b, "now").mockReturnValue(new Date(2027, 2, 9, 12).getTime());
  await seedDemoCalendar(b);
  const start = new Date(2027, 2, 10, 14).getTime();
  const concurrent = await b.calendar.range(start, start + 15 * 60_000);
  expect(concurrent.filter((e) => e.startMs === start)).toHaveLength(5);
});

it("keeps added demo calendars offline across restarts and protects shared calendars", async () => {
  const { b, reopen } = await profile();
  await seedDemoCalendar(b);
  const { calendars } = await b.calendar.state();
  const studio = calendars.find((c) => c.name === "Acme Studio")!;
  const shared = calendars.find((c) => c.name === "Team calendar")!;
  expect(shared.deleteKey).toBeUndefined();
  await expect(b.calendar.manageCalendar("delete", { id: shared.id, key: (await b.store.calendar.calendar(shared.id))!.syncId, name: shared.name })).rejects.toThrow();
  await b.calendar.manageCalendar("create", { id: studio.id, key: studio.createKey!, name: "Release" });
  const next = await reopen();
  await seedDemoCalendar(next);
  const added = (await next.calendar.state()).calendars.find((c) => c.name === "Release")!;
  expect(added).toMatchObject({ accountId: studio.accountId, primary: false, simulated: true, writable: true });
  await next.calendar.manageCalendar("delete", { id: added.id, key: added.deleteKey!, name: added.name });
  expect((await next.calendar.state()).calendars).toEqual(calendars);
});

it("simulates three Gmail accounts offline, keeps one Terno calendar and never sends or alerts", async () => {
  const { b, reopen } = await profile();
  const kinds = (await b.store.accounts.list()).map((a) => a.kind);
  await seedDemoCalendar(b);
  const { calendars, connections } = await b.calendar.state();
  const google = calendars.filter((c) => c.source === "google" && c.simulated);
  expect(new Set(google.map((c) => c.accountId)).size).toBe(3);
  expect(calendars.filter((c) => c.source === "local")).toHaveLength(1);
  expect(connections).toEqual([]);
  expect((await b.store.accounts.list()).map((a) => a.kind)).toEqual(kinds);
  const slots = await month(b);
  const studio = google.find((c) => c.name === "Acme Studio")!;
  const siblings = google.filter((c) => c.accountId === studio.accountId);
  expect(siblings.map((c) => c.name)).toEqual(["Acme Studio", "Projects", "Team calendar"]);
  expect(new Set(siblings.map((c) => c.color)).size).toBe(3);
  const [, projects, team] = siblings;
  expect(projects).toMatchObject({ primary: false, writable: true });
  expect(team).toMatchObject({ primary: false, shared: true, writable: false });
  const shared = slots.filter((e) => e.calendarId === team!.id);
  expect(shared).toHaveLength(4);
  expect(slots.filter((e) => e.calendarId === projects!.id)).toHaveLength(4);
  const id = shared[0]!.eventId;
  expect(await b.calendar.event(id)).toMatchObject({ writable: false, canInvite: false });
  const draft = { title: "Offsite", calendarId: team!.id, allDay: true, start: { kind: "date" as const, date: "2027-03-10" }, end: { kind: "date" as const, date: "2027-03-11" } };
  await expect(b.calendar.save({ draft })).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(b.calendar.save({ id, draft: { ...draft, calendarId: projects!.id } })).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(b.calendar.delete({ id })).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(b.calendar.importIcs(team!.id, "")).rejects.toMatchObject({ code: "FORBIDDEN" });
  for (const c of google.filter((c) => c.primary)) {
    const sample = slots.find((e) => e.calendarId === c.id && e.location === "Video call")!;
    const event = await b.calendar.event(sample.eventId);
    expect(event).toMatchObject({ meetLink: expect.stringMatching(/^https:\/\/meet\.google\.com\//), alerts: [10, 60], emailAlerts: [1440], canInvite: true, writable: true,
      attendees: [{ answer: "accepted" }, { optional: true, answer: "tentative" }] });
    await expect(b.calendar.tellGuests({ id: sample.eventId })).rejects.toMatchObject({ code: "FORBIDDEN" });
  }
  expect((await b.calendar.handOff(20)).alerts).toEqual([]);
  const deleted = slots.find((e) => e.title === "Product workshop")!;
  await b.calendar.delete({ id: deleted.eventId });
  const next = await reopen();
  await seedDemoCalendar(next);
  expect((await next.calendar.state()).calendars.filter((c) => c.simulated)).toHaveLength(5);
  expect((await month(next)).some((e) => e.title === deleted.title)).toBe(false);
});

it("an interruption before Google samples are written keeps the first demo week's anchor", async () => {
  const { b } = await profile();
  const set = b.store.settings.set.bind(b.store.settings);
  const fail = vi.spyOn(b.store.settings, "set").mockImplementation(async (key, value) => {
    if (key === "demo.calendar.google") throw new Error("interrupted");
    return set(key, value);
  });
  await expect(seedDemoCalendar(b)).rejects.toThrow("interrupted");
  fail.mockRestore();
  vi.spyOn(b, "now").mockReturnValue(now + 14 * 86400000);
  await seedDemoCalendar(b);
  expect((await month(b)).some((e) => e.title === "Product workshop" && e.startMs < now)).toBe(true);
});

it("upgrades a four-calendar demo once, even after an interrupted upgrade and a disabled launch", async () => {
  const { b, reopen } = await profile();
  await seedDemoCalendar(b);
  const removed = (await month(b)).find((e) => e.title === "Product workshop")!;
  await b.calendar.delete({ id: removed.eventId });
  for (const c of (await b.calendar.state()).calendars) if (!c.primary) await b.store.calendar.removeCalendar(c.id);
  const key = "demo.calendar.google";
  const clock = await b.store.settings.get<{ today: number; zone: string }>(key, { today: 0, zone: "" });
  await b.store.settings.set(key, { today: clock.today, zone: clock.zone, complete: true });
  await b.store.settings.set("app", { calendarEnabled: false });
  await b.store.accounts.remove((await b.store.accounts.list()).find((a) => a.displayName === "Personal")!.id);
  const upgraded = await reopen();
  vi.spyOn(upgraded, "now").mockReturnValue(now + 35 * 86400000);
  await seedDemoCalendar(upgraded);
  await upgraded.store.settings.set("app", { calendarEnabled: true });
  expect((await upgraded.calendar.state()).calendars.filter((c) => c.simulated)).toHaveLength(2);
  const create = upgraded.store.calendar.createCalendar.bind(upgraded.store.calendar);
  const fail = vi.spyOn(upgraded.store.calendar, "createCalendar").mockImplementation(async (input) => {
    if (input.access === "reader") throw new Error("interrupted");
    return create(input);
  });
  await expect(seedDemoCalendar(upgraded)).rejects.toThrow("interrupted");
  fail.mockRestore();
  await seedDemoCalendar(upgraded);
  const calendars = (await upgraded.calendar.state()).calendars;
  expect(calendars.filter((c) => c.simulated)).toHaveLength(4);
  const studio = calendars.find((c) => c.name === "Acme Studio")!;
  expect(calendars.filter((c) => c.accountId === studio.accountId && c.simulated)).toHaveLength(3);
  const project = calendars.find((c) => c.name === "Projects")!;
  const team = calendars.find((c) => c.shared)!;
  const events = await month(upgraded);
  expect(events.some((e) => e.title === "Product workshop")).toBe(false);
  const projects = events.filter((e) => e.calendarId === project.id);
  expect(projects).toHaveLength(4);
  await upgraded.calendar.delete({ id: projects[0]!.eventId });
  await upgraded.calendar.updateCalendar(team.id, { visible: false });
  const next = await reopen();
  await seedDemoCalendar(next);
  expect((await next.calendar.state()).calendars.find((c) => c.id === team.id)).toMatchObject({ visible: false, writable: false, simulated: true });
  expect((await month(next)).filter((e) => e.calendarId === project.id)).toHaveLength(3);
});

it("keeps both secondary calendars in the simulated studio after another account is removed", async () => {
  const { b, reopen } = await profile();
  await seedDemoCalendar(b);
  const accounts = await b.store.accounts.list();
  const studio = accounts.find((a) => a.displayName === "Acme Studio")!;
  await b.store.accounts.remove(accounts.find((a) => a.displayName === "Personal")!.id);
  const next = await reopen();
  await seedDemoCalendar(next);
  const calendars = (await next.calendar.state()).calendars;
  expect(calendars.filter((c) => c.accountId === studio.id && c.simulated)).toHaveLength(3);
});

it("leaves a disabled legacy profile's IMAP calendars local until Google samples are actually seeded", async () => {
  const { b } = await profile();
  await b.store.settings.set("app", { calendarEnabled: true });
  await b.calendar.settingsChanged();
  await b.store.settings.set("demo.calendar", 2);
  await b.store.settings.set("app", { calendarEnabled: false });
  await seedDemoCalendar(b);
  await b.store.settings.set("app", { calendarEnabled: true });
  const { calendars } = await b.calendar.state();
  expect(calendars.find((c) => c.name === "Freelance")).toMatchObject({ source: "local" });
  await seedDemoCalendar(b);
  expect((await b.calendar.state()).calendars.filter((c) => c.simulated)).toHaveLength(5);
});
