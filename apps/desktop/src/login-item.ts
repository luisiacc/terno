/**
 * Plan 366: Terno opens when the user signs in to Windows, in the tray (no window), so mail and code notices arrive
 * after a restart. Off until the user turns it on (Settings → General): Terno never adds itself to startup unasked.
 *
 * The entry is Windows' own (the registry's Run key, through Electron), named by Terno's AppUserModelID and carrying
 * `--terno-at-login`, which a launch reads to stay in the tray. Windows' Startup apps setting can turn the entry off
 * behind Terno's back: the row then says where to turn it on again. macOS and Linux never offer it.
 */
import { usersOwnCopy } from "./default-mail";
import { WINDOWS_APP_ID } from "./tray";

export const AT_LOGIN_FLAG = "--terno-at-login";

/** A launch Windows made at sign-in (only Windows writes the flag; a Mac never reads it). */
export const atLogin = (platform: NodeJS.Platform, argv: readonly string[]): boolean => platform === "win32" && argv.includes(AT_LOGIN_FLAG);

export interface LoginItemState {
  /** offered here: a packaged Windows app on the user's own profile */
  can: boolean;
  /** Terno's entry is there */
  on: boolean;
  /** …but Windows' Startup apps setting turned it off */
  blocked: boolean;
}

/** Electron's `app`, as much of it as this needs. */
export interface LoginItemApp {
  getLoginItemSettings(options?: { path?: string; args?: string[] }): {
    openAtLogin: boolean;
    launchItems?: { name: string; path: string; args: string[]; scope: string; enabled: boolean }[];
  };
  setLoginItemSettings(settings: { openAtLogin: boolean; path?: string; args?: string[]; name?: string; enabled?: boolean }): void;
}

export interface LoginItemHost {
  platform: NodeJS.Platform;
  packaged: boolean;
  demo: boolean;
  testBuild: boolean;
  /** TERNO_USER_DATA: a profile chosen by a test or a script (its launch at sign-in would open that profile) */
  explicitProfile: boolean;
  /** this Terno.exe */
  exePath: string;
}

const NONE: LoginItemState = { can: false, on: false, blocked: false };

/** On the same terms as the default email app (plan 313): never a dev run, a test build, the demo or a test's profile. */
export function canOpenAtLogin(h: LoginItemHost): boolean {
  return h.platform === "win32" && usersOwnCopy(h);
}

export class LoginItem {
  constructor(private readonly app: LoginItemApp, private readonly host: LoginItemHost) {}

  /** Terno's own entry (by name, the user's): a machine-wide one, or another copy's, isn't the switch's (Codex critique #8) */
  state(): LoginItemState {
    if (!canOpenAtLogin(this.host)) return NONE;
    try {
      const settings = this.app.getLoginItemSettings({ path: this.host.exePath, args: [AT_LOGIN_FLAG] });
      const mine = (settings.launchItems ?? []).find((i) => i.name === WINDOWS_APP_ID && i.scope === "user");
      if (!mine) return { can: true, on: false, blocked: false };
      return { can: true, on: true, blocked: !mine.enabled };
    } catch {
      return { can: true, on: false, blocked: false };
    }
  }

  set(on: boolean): LoginItemState {
    if (!canOpenAtLogin(this.host)) return NONE;
    try {
      this.app.setLoginItemSettings({ openAtLogin: on, path: this.host.exePath, args: [AT_LOGIN_FLAG], name: WINDOWS_APP_ID });
    } catch {
      /* the registry refused: the state read next says so */
    }
    return this.state();
  }
}
