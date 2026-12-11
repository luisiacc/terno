import type { DevicesState, DevicesStatus, DeviceView, PairingFailure } from "@terno/core";
import { t } from "@terno/i18n";
import { calendarDay } from "./format";
import { reminderTime } from "./when";

/**
 * Plan 320 §3.5, §4.7, for every host (plan 380, Neon's review 6): how My Account → Devices words the account's devices.
 * What a host calls itself ("This Mac", "This iPhone") is the host's, passed in.
 */

/** "4829 1305": the code as it's read out and typed */
export const groupedCode = (code: string): string => `${code.slice(0, 4)} ${code.slice(4)}`;

/** "today at 10:42", "yesterday at 9:05", "on Dec 6 at 4:30 PM": when a device asked to join or was added */
export function deviceWhen(ms: number, now = Date.now()): string {
  const time = reminderTime(ms);
  const day = calendarDay(ms, now);
  return "day" in day ? t(day.day === "today" ? "devices.when.today" : "devices.when.yesterday", { time }) : t("devices.when.on", { date: day.date, time });
}

/** when the server last heard from a device */
export function seenLine(seenAt: number | null, now = Date.now()): string {
  if (seenAt === null) return t("devices.seen.never");
  const day = calendarDay(seenAt, now);
  return "day" in day ? t(day.day === "today" ? "devices.seen.today" : "devices.seen.yesterday") : t("devices.seen.on", { date: day.date });
}

/** where Devices shows at all: under Pro, and once Pro ended, to say syncing stopped */
const SHOWN: ReadonlySet<DevicesStatus> = new Set(["off", "paired", "lapsed", "gone", "setUpElsewhere", "removed"]);
export const devicesShown = (state: DevicesState): boolean => SHOWN.has(state.status);

/** this device, else its name, else "Unnamed device" */
export const deviceName = (d: DeviceView, thisDevice: string): string => (d.self ? thisDevice : (d.name ?? t("devices.unnamed")));

/** this device first, then the others by name (one not yet named last) */
export function orderedDevices(devices: readonly DeviceView[]): DeviceView[] {
  const rank = (d: DeviceView) => (d.self ? 0 : d.name ? 1 : 2);
  return [...devices].sort((a, b) => rank(a) - rank(b) || (a.name ?? "").localeCompare(b.name ?? "") || a.addedAt - b.addedAt);
}

/** why a pairing this device opened stopped */
export function pairingFailureLine(failure: PairingFailure | null): string {
  switch (failure) {
    case "mismatch":
      return t("errors.devices.mismatch");
    case "tryFailed":
      return t("errors.devices.tryFailed");
    case "busy":
      return t("errors.devices.busy");
    case "unreachable":
      return t("errors.cloud.unreachable");
    case "tooLarge":
      return t("errors.devices.tooLarge");
    default:
      return t("devices.code.expired");
  }
}

/** this device's own join needs the person (a code to type, a code to the account first, or why it stopped) */
export const joinNeedsYou = (state: DevicesState): boolean => {
  const j = state.joining;
  return !!j && (j.phase === "code" || j.phase === "stepUp" || j.phase === "failed") && state.pairing?.role !== "joiner";
};
