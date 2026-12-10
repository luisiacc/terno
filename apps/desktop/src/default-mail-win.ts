/**
 * Plan 366: Terno as the default email app on Windows. Windows 10 and 11 don't let an app make itself the default: the
 * installer registers Terno as able to open `mailto` (installer.nsh: a ProgID, Capabilities, RegisteredApplications)
 * and the user picks it in Settings, which Terno opens at its own page where Windows has one. Windows says who opens
 * `mailto:` now through Electron's association query; Terno is the default when that's this Terno.exe. The page's flow
 * is plan 313's: after asking, it reads the state again when Terno comes back to the front. macOS keeps `DefaultMail`.
 * Plan 368: the Store's copy declares `mailto` in its manifest instead, and Settings names it by its AUMID.
 */
import { usersOwnCopy, type DefaultMailHost, type DefaultMailState } from "./default-mail";

/** RegisteredApplications' value name (installer.nsh writes it) */
export const REGISTERED_APP = "Terno";

export interface WindowsProtocolApp {
  getApplicationInfoForProtocol(url: string): Promise<{ name: string; path: string }>;
}

export interface WindowsDefaultMailHost extends DefaultMailHost {
  exePath: string;
  /** Windows' build number (os.release()'s third part): the deep link needs Windows 11 */
  build: number;
  /** the name Windows shows for this app ("Terno"), to tell another copy of it from another app */
  appName?: string;
  openExternal(url: string): Promise<void>;
  /** plan 368: the Store's copy, the AUMID Settings knows it by (null when the package didn't say) */
  storeAumid?: () => Promise<string | null>;
}

const NONE: DefaultMailState = { can: false, isDefault: false, current: null };

/**
 * Settings at Terno's own default-apps page: Windows 11 takes the app's registered name (Microsoft documents it from
 * 21H2 and 22H2 with the April 2023 update, and 23H2 on); Windows 10 opens Default apps (Codex critique #2).
 */
export function defaultAppsUrl(build: number): string {
  return build >= 22000 ? `ms-settings:defaultapps?registeredAppUser=${encodeURIComponent(REGISTERED_APP)}` : "ms-settings:defaultapps";
}

/**
 * Plan 368: a packaged app's page takes its AUMID, which Microsoft documents from Windows 11 22H2 (build 22621) with
 * the April 2023 update; earlier builds, or an AUMID the package didn't give, open Default apps.
 */
export function storeDefaultAppsUrl(build: number, aumid: string | null): string {
  return aumid && build >= 22621 ? `ms-settings:defaultapps?registeredAUMID=${encodeURIComponent(aumid)}` : "ms-settings:defaultapps";
}

/** a Windows path as Windows compares them: separators and case don't matter */
const samePath = (a: string, b: string) => a.replace(/\//g, "\\").toLowerCase() === b.replace(/\//g, "\\").toLowerCase();

export class WindowsDefaultMail {
  constructor(private readonly app: WindowsProtocolApp, private readonly host: WindowsDefaultMailHost) {}

  /** Offered on plan 313's terms, on Windows: a packaged app on the user's own profile. */
  private get can(): boolean {
    return this.host.platform === "win32" && usersOwnCopy(this.host);
  }

  async state(): Promise<DefaultMailState> {
    if (!this.can) return NONE;
    try {
      const info = await this.app.getApplicationInfoForProtocol("mailto:");
      if (info.path && samePath(info.path, this.host.exePath)) return { can: true, isDefault: true, current: null };
      const current = info.name.trim() || null;
      // plan 368: the installer's Terno and the Store's both say "Terno"; naming it would read as this one
      if (current && current.toLowerCase() === this.host.appName?.toLowerCase()) return { can: true, isDefault: false, current, otherCopy: true };
      return { can: true, isDefault: false, current };
    } catch {
      // nothing opens email links, or Windows didn't answer: not the default, no app named
      return { can: true, isDefault: false, current: null };
    }
  }

  /** Opens Settings where the user chooses: ok (the choice is theirs, read on return), or not when Settings didn't open. */
  async make(): Promise<{ ok: boolean; state: DefaultMailState }> {
    if (!this.can) return { ok: false, state: NONE };
    let ok = true;
    try {
      const store = this.host.storeAumid;
      await this.host.openExternal(store ? storeDefaultAppsUrl(this.host.build, await store()) : defaultAppsUrl(this.host.build));
    } catch {
      ok = false;
    }
    return { ok, state: await this.state() };
  }
}
