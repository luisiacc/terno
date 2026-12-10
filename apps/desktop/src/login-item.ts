/**
 * Plan 366: Terno opens when the user signs in to Windows, in the tray (no window), so mail and code notices arrive
 * after a restart. Off until the user turns it on (Settings → General): Terno never adds itself to startup unasked.
 *
 * The entry is Windows' own (the registry's Run key, through Electron), named by Terno's AppUserModelID and carrying
 * `--terno-at-login`, which a launch reads to stay in the tray. Windows' Startup apps setting can turn the entry off
 * behind Terno's back: the row then says where to turn it on again. macOS and Linux never offer it.
 */
import { usersOwnCopy } from "./default-mail";
import type { StartupState, StorePackage } from "./store-package";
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
  /** plan 368 (the Store's copy): Terno can't change it; the user can in Windows' Startup apps, or only their organization */
  managed?: "windows" | "policy";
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

/**
 * Plan 368: the Store's copy. Its Run-key entry would land in the package's private registry, which Windows never reads
 * at sign-in, so it's the manifest's startup task (Enabled="false" until asked; launched with --terno-at-login), through
 * WinRT's StartupTask (the helper). A user who turned it off in Windows' Startup apps is the only one who can turn it
 * back on, and policy outranks both: those states are shown, never offered as a switch. When Windows doesn't answer,
 * the row isn't shown: a change Terno can't read back never looks done.
 */
export function stateOfStartupTask(state: StartupState | null): LoginItemState {
  switch (state) {
    case "enabled":
      return { can: true, on: true, blocked: false };
    case "disabled":
      return { can: true, on: false, blocked: false };
    case "disabled-by-user":
      return { can: true, on: true, blocked: true, managed: "windows" };
    case "enabled-by-policy":
      return { can: true, on: true, blocked: false, managed: "policy" };
    case "disabled-by-policy":
      return { can: true, on: false, blocked: false, managed: "policy" };
    default:
      return NONE;
  }
}

export class StoreLoginItem {
  constructor(private readonly pkg: Pick<StorePackage, "startupState" | "setStartup">, private readonly host: Omit<LoginItemHost, "exePath">) {}

  async state(): Promise<LoginItemState> {
    if (!canOpenAtLogin({ ...this.host, exePath: "" })) return NONE;
    return stateOfStartupTask(await this.pkg.startupState());
  }

  /** One change at a time, read, change and read back together: two windows' opposite asks never interleave (Codex code review #4). */
  set(on: boolean): Promise<LoginItemState> {
    const next = this.changing.then(async () => {
      const now = await this.state();
      // nothing to change, or not Terno's to change
      if (!now.can || now.managed || now.on === on) return now;
      await this.pkg.setStartup(on);
      // what Windows says now, never what was asked
      return this.state();
    });
    this.changing = next.catch(() => undefined);
    return next;
  }

  private changing: Promise<unknown> = Promise.resolve();
}
