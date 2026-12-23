/**
 * Plan 443: the sidebar's Accounts collapsed and the accounts kept in view are settings of this Mac, in the profile's
 * database: a restart keeps them, a bad value is refused, and every window hears a change.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryTransportPair, RpcClient, SIDEBAR_PINNED_MAX } from "@terno/core/rpc";
import type { ProviderRegistry } from "@terno/mail";
import { afterEach, expect, it } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import { DEVICE_ONLY } from "./sync/kinds/settings";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

const registry = { create: () => { throw new Error("no mail here"); }, verifyImap: async () => {}, connectGmail: async () => { throw new Error("no gmail here"); } } as unknown as ProviderRegistry;

/** a backend on `dbPath` with two windows */
function open(dbPath: string) {
  const backend = new Backend({ dbPath, version: "t", cipher: plaintextCipher, providers: registry, now: () => Date.UTC(2026, 11, 13), autoSync: false, openExternal: async () => {} });
  const windows = ["a", "b"].map((clientId) => {
    const [c, s] = createMemoryTransportPair();
    backend.connect(s, { clientId, origin: "renderer" });
    return new RpcClient(c);
  });
  return { backend, a: windows[0]!, b: windows[1]!, close: async () => { for (const w of windows) w.close(); await backend.stop(); } };
}

it("kept across a restart, refused when malformed, heard by every window, and never synced", async () => {
  const dir = mkdtempSync(join(tmpdir(), "terno-sidebar-accounts-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, "u.db");

  const first = open(dbPath);
  const fresh = (await first.a.call("app.bootstrap", {})).settings;
  expect([fresh.sidebarAccountsFolded, fresh.sidebarPinnedAccounts]).toEqual([false, []]);
  const heard: unknown[] = [];
  first.b.on("settings", (s) => heard.push([s.sidebarAccountsFolded, s.sidebarPinnedAccounts]));
  const saved = await first.a.call("settings.update", { sidebarAccountsFolded: true, sidebarPinnedAccounts: [3, 1] });
  expect([saved.sidebarAccountsFolded, saved.sidebarPinnedAccounts]).toEqual([true, [3, 1]]);
  // the other window hears it (a moment later: the settings event is gathered)
  await expect.poll(() => heard).toEqual([[true, [3, 1]]]);
  // plan 501 (Codex's code review): so do click sounds and the first screen, which setup sets in one of its windows
  const others: unknown[] = [];
  first.b.on("settings", (s) => others.push([s.uiSounds, s.firstScreen]));
  await first.a.call("settings.update", { uiSounds: true });
  await first.a.call("settings.update", { firstScreen: "whatMatters" });
  await expect.poll(() => others.at(-1)).toEqual([true, "whatMatters"]);
  // plan 542: and Tips off, which hides the sidebar's Calendar card
  const tips: boolean[] = [];
  first.b.on("settings", (s) => tips.push(s.tips));
  await first.a.call("settings.update", { tips: false });
  await expect.poll(() => tips.at(-1)).toBe(false);
  await expect(first.a.call("settings.update", { sidebarPinnedAccounts: [0] })).rejects.toBeTruthy();
  await expect(first.a.call("settings.update", { sidebarPinnedAccounts: Array.from({ length: SIDEBAR_PINNED_MAX + 1 }, (_, i) => i + 1) })).rejects.toBeTruthy();
  await first.close();

  const second = open(dbPath);
  cleanups.push(second.close);
  const after = (await second.a.call("app.bootstrap", {})).settings;
  expect([after.sidebarAccountsFolded, after.sidebarPinnedAccounts]).toEqual([true, [3, 1]]);
  // account ids are this Mac's: another device never gets them
  expect(DEVICE_ONLY).toEqual(expect.arrayContaining(["sidebarAccountsFolded", "sidebarPinnedAccounts"]));
});

it("validates a complete local working week and keeps it only on this device", async () => {
  const dir = mkdtempSync(join(tmpdir(), "terno-hours-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "u.db");
  const first = open(path);
  const { days, enabled } = (await first.a.call("app.bootstrap", {})).settings.calendarWorkHours;
  expect(enabled).toBe(false);
  expect(days.map((d) => d.enabled)).toEqual([false, true, true, true, true, true, false]);
  for (const day of [{ index: 7 }, { index: 0, start: 5 }, { index: 1, start: 1080 }, { index: 0, end: 1470 }]) {
    await expect(first.a.call("settings.update", { calendarWorkHours: { day } })).rejects.toBeTruthy();
  }
  const hours = { enabled: true, days: [{ enabled: true, start: 810, end: 1440 }, ...days.slice(1)] };
  const heard: unknown[] = [];
  first.b.on("settings", (s) => heard.push(s.calendarWorkHours));
  await Promise.all([
    first.a.call("settings.update", { calendarWorkHours: { enabled: true } }),
    first.b.call("settings.update", { calendarWorkHours: { day: { index: 0, enabled: true, start: 810 } } }),
    first.a.call("settings.update", { calendarWorkHours: { day: { index: 0, end: 1440 } } }),
  ]);
  await expect.poll(() => heard.at(-1)).toEqual(hours);
  await expect(first.a.call("settings.update", { calendarDefaults: { zone: "Bad/Zone" } })).rejects.toBeTruthy();
  await Promise.all([
    first.a.call("settings.update", { calendarDefaults: { duration: 45, reminder: 10 } }),
    first.b.call("settings.update", { calendarDefaults: { weekStart: 1, zone: "Europe/London" } }),
  ]);
  await first.close();
  const second = open(path);
  cleanups.push(second.close);
  expect((await second.a.call("app.bootstrap", {})).settings.calendarWorkHours).toEqual(hours);
  expect(DEVICE_ONLY).toContain("calendarWorkHours");
  expect(DEVICE_ONLY).toContain("calendarDefaults");
  expect((await second.a.call("app.bootstrap", {})).settings.calendarDefaults).toEqual({
    calendarId: null, duration: 45, reminder: 10, weekStart: 1, zone: "Europe/London",
  });
});
