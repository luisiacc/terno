import type { DeviceView } from "@terno/core";
import { describe, expect, it } from "vitest";
import { deviceName, groupedCode, orderedDevices, pairingFailureLine, seenLine } from "./devices";

const d = (over: Partial<DeviceView>): DeviceView => ({ installId: "i", name: null, addedAt: 0, seenAt: null, self: false, ...over });

describe("the devices' words (plan 380, moved from the web)", () => {
  it("groups a code as it's read out", () => {
    expect(groupedCode("48291305")).toBe("4829 1305");
  });

  it("lists this device first, then by name, an unnamed one last", () => {
    const list = orderedDevices([d({ name: null, installId: "x" }), d({ name: "Work Mac", installId: "w" }), d({ self: true, installId: "s" }), d({ name: "Air", installId: "a" })]);
    expect(list.map((x) => x.installId)).toEqual(["s", "a", "w", "x"]);
    expect(deviceName(list[0]!, "This iPhone")).toBe("This iPhone");
    expect(deviceName(list[3]!, "This iPhone")).not.toBe("");
  });

  it("says when a device was last seen, and never", () => {
    const now = Date.UTC(2026, 11, 11, 12);
    expect(seenLine(null, now)).toBe(seenLine(null));
    expect(seenLine(now - 60_000, now)).not.toBe(seenLine(now - 3 * 86_400_000, now));
  });

  it("words every pairing failure, an unknown one as expired", () => {
    expect(new Set(["mismatch", "tryFailed", "busy", "unreachable", "tooLarge", "expired"].map((f) => pairingFailureLine(f as never))).size).toBe(6);
    expect(pairingFailureLine(null)).toBe(pairingFailureLine("expired"));
  });
});
