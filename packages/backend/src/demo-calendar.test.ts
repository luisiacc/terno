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
  await seedDemoCalendar(b);
  const after = await week(b);
  expect(after.filter((e) => e.calendarId === before[0]!.calendarId)).toEqual(before);
  expect(new Set(after.map((e) => e.calendarId)).size).toBe(2);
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
