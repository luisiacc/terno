import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { REGISTERED_APP, WindowsDefaultMail, defaultAppsUrl, storeDefaultAppsUrl, type WindowsDefaultMailHost } from "./default-mail-win";
import { WINDOWS_APP_ID } from "./tray";

const EXE = "C:\\Users\\me\\AppData\\Local\\Programs\\Terno\\Terno.exe";
const host = (over: Partial<WindowsDefaultMailHost> = {}): WindowsDefaultMailHost => ({ platform: "win32", packaged: true, demo: false, testBuild: false, explicitProfile: false, exePath: EXE, build: 26100, openExternal: vi.fn(async () => {}), ...over });
const answering = (info: { name: string; path: string } | Error) => ({
  getApplicationInfoForProtocol: vi.fn(async () => {
    if (info instanceof Error) throw info;
    return info;
  }),
});

describe("plan 366: Terno as the default email app on Windows", () => {
  it("is the default when Windows' mailto handler is this Terno.exe (case and separators as Windows compares them)", async () => {
    const mail = new WindowsDefaultMail(answering({ name: "Terno", path: "c:/users/me/appdata/local/programs/terno/TERNO.EXE" }), host());
    expect(await mail.state()).toEqual({ can: true, isDefault: true, current: null });
  });

  it("names the app that opens email links now; nothing answering is no app named", async () => {
    expect(await new WindowsDefaultMail(answering({ name: "Outlook", path: "C:\\Program Files\\Outlook\\olk.exe" }), host()).state()).toEqual({ can: true, isDefault: false, current: "Outlook" });
    expect(await new WindowsDefaultMail(answering(new Error("no association")), host()).state()).toEqual({ can: true, isDefault: false, current: null });
    // another copy of Terno (a portable one) isn't this one
    expect(await new WindowsDefaultMail(answering({ name: "Terno", path: "D:\\Terno\\Terno.exe" }), host()).state()).toMatchObject({ isDefault: false });
  });

  it("plan 368: another copy of Terno (the installer's beside the Store's) is said to be one, whatever the case", async () => {
    const nsis = answering({ name: "Terno", path: EXE });
    const store = host({ appName: "terno", exePath: "C:\\Program Files\\WindowsApps\\Terno_1.1.1.0_arm64__abc\\app\\Terno.exe" });
    expect(await new WindowsDefaultMail(nsis, store).state()).toEqual({ can: true, isDefault: false, current: "Terno", otherCopy: true });
    // another app is still named plainly, and this copy is still the default
    expect(await new WindowsDefaultMail(answering({ name: "Outlook", path: "C:\\o.exe" }), store).state()).toEqual({ can: true, isDefault: false, current: "Outlook" });
    expect(await new WindowsDefaultMail(nsis, host({ appName: "Terno" })).state()).toEqual({ can: true, isDefault: true, current: null });
  });

  it("make opens Settings at Terno's page on Windows 11, Default apps on Windows 10, and answers ok, not default yet", async () => {
    const h = host();
    const mail = new WindowsDefaultMail(answering({ name: "Mail", path: "C:\\x\\mail.exe" }), h);
    expect(await mail.make()).toEqual({ ok: true, state: { can: true, isDefault: false, current: "Mail" } });
    expect(h.openExternal).toHaveBeenCalledWith("ms-settings:defaultapps?registeredAppUser=Terno");
    expect(defaultAppsUrl(22000)).toBe("ms-settings:defaultapps?registeredAppUser=Terno");
    expect(defaultAppsUrl(19045)).toBe("ms-settings:defaultapps");
  });

  it("plan 368: the Store's copy opens its page by AUMID on 22H2 and later; earlier, or with no AUMID, Default apps", async () => {
    const aumid = "LuisiaccLLC.Terno_abcdefghjk123!Terno";
    const h = host({ storeAumid: async () => aumid });
    await new WindowsDefaultMail(answering({ name: "Mail", path: "C:\\x\\mail.exe" }), h).make();
    expect(h.openExternal).toHaveBeenCalledWith(`ms-settings:defaultapps?registeredAUMID=${encodeURIComponent(aumid)}`);
    expect(storeDefaultAppsUrl(22621, aumid)).toBe(`ms-settings:defaultapps?registeredAUMID=${encodeURIComponent(aumid)}`);
    expect(storeDefaultAppsUrl(22000, aumid)).toBe("ms-settings:defaultapps");
    expect(storeDefaultAppsUrl(26100, null)).toBe("ms-settings:defaultapps");
  });

  it("the installer registers what this reads, under the names it uses, and an uninstall (never an update) takes them away", () => {
    const nsh = readFileSync(join(__dirname, "..", "resources", "installer.nsh"), "utf8");
    const install = nsh.slice(nsh.indexOf("!macro customInstall"), nsh.indexOf("!macro customUnInstall"));
    const uninstall = nsh.slice(nsh.indexOf("!macro customUnInstall"));
    // Microsoft's Default Programs registration: ProgID, Capabilities (ApplicationDescription is required), URLAssociations, RegisteredApplications
    expect(install).toContain(`WriteRegStr HKCU "Software\\RegisteredApplications" "${REGISTERED_APP}" "Software\\Terno\\Capabilities"`);
    expect(install).toContain('"Software\\Terno\\Capabilities" "ApplicationDescription"');
    expect(install).toContain('WriteRegStr HKCU "Software\\Terno\\Capabilities\\URLAssociations" "mailto" "Terno.mailto"');
    // the link reaches Terno as its argument after "--", which mail-links.ts reads
    expect(install).toMatch(/Terno\.mailto\\shell\\open\\command" "" ".*" -- \$\\"%1\$\\""/);
    expect(uninstall.indexOf("${IfNot} ${isUpdated}")).toBeLessThan(uninstall.indexOf("Terno.mailto"));
    for (const line of ['DeleteRegKey HKCU "Software\\Classes\\Terno.mailto"', `DeleteRegValue HKCU "Software\\RegisteredApplications" "${REGISTERED_APP}"`, `CurrentVersion\\Run" "${WINDOWS_APP_ID}"`, `StartupApproved\\Run" "${WINDOWS_APP_ID}"`])
      expect(uninstall, line).toContain(line);
  });

  it("Settings that won't open is not ok", async () => {
    const mail = new WindowsDefaultMail(answering({ name: "Mail", path: "C:\\x\\mail.exe" }), host({ openExternal: async () => { throw new Error("no"); } }));
    expect(await mail.make()).toMatchObject({ ok: false });
  });

  it("never on a dev run, a test build, the demo or a test's profile, nor off Windows: nothing asked, nothing opened", async () => {
    for (const over of [{ packaged: false }, { demo: true }, { testBuild: true }, { explicitProfile: true }, { platform: "darwin" as const }]) {
      const app = answering({ name: "Terno", path: EXE });
      const h = host(over);
      const mail = new WindowsDefaultMail(app, h);
      expect(await mail.state()).toEqual({ can: false, isDefault: false, current: null });
      expect(await mail.make()).toEqual({ ok: false, state: { can: false, isDefault: false, current: null } });
      expect(app.getApplicationInfoForProtocol).not.toHaveBeenCalled();
      expect(h.openExternal).not.toHaveBeenCalled();
    }
  });
});
