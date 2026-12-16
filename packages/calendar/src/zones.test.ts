import { describe, expect, it } from "vitest";
import { WINDOWS_ZONES, ianaFromWindows, isValidZone, resolveZone, windowsFromIana } from "./zones";

describe("Windows zones → IANA", () => {
  it("every zone in the table is one the runtime knows", () => {
    expect(WINDOWS_ZONES.length).toBeGreaterThan(130);
    for (const w of WINDOWS_ZONES) expect(isValidZone(ianaFromWindows(w)!), w).toBe(true);
  });

  it("maps the common ones, ignoring case and spaces", () => {
    expect(ianaFromWindows("W. Europe Standard Time")).toBe("Europe/Berlin");
    expect(ianaFromWindows(" romance standard time ")).toBe("Europe/Paris");
    expect(ianaFromWindows("Eastern Standard Time")).toBe("America/New_York");
    expect(ianaFromWindows("Pacific Standard Time")).toBe("America/Los_Angeles");
    expect(ianaFromWindows("Tokyo Standard Time")).toBe("Asia/Tokyo");
    expect(ianaFromWindows("Customized Time Zone")).toBeNull();
  });

  it("resolveZone takes IANA names, Windows ids and prefixed names; never an abbreviation", () => {
    expect(resolveZone("Europe/Madrid")).toBe("Europe/Madrid");
    expect(resolveZone("India Standard Time")).toBe("Asia/Calcutta");
    expect(resolveZone("/mozilla.org/20050126_1/America/New_York")).toBe("America/New_York");
    expect(resolveZone("EST")).toBeNull();
    expect(resolveZone("")).toBeNull();
    expect(isValidZone("Europe/Barcelona")).toBe(false);
  });

  it("windowsFromIana gives back each golden mapping, and nothing for a zone that isn't one (plan 475 stage 3)", () => {
    for (const w of WINDOWS_ZONES) expect(ianaFromWindows(windowsFromIana(ianaFromWindows(w)!)!), w).toBe(ianaFromWindows(w));
    expect(windowsFromIana("Europe/Paris")).toBe("Romance Standard Time");
    expect(windowsFromIana("Europe/Madrid")).toBeNull();
  });
});
