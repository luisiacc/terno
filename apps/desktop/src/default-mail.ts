/**
 * Plan 313: Terno as the default email app (the `mailto` handler). macOS never asks by itself: Terno offers it (Settings
 * → General, and once after the first mail shows) and LaunchServices changes it, asking the user itself when it wants
 * consent (macOS 26.4's Use / Keep). That answer comes after the call returns, so the page reads the state again when the
 * window comes back to the front.
 */

/** What the page is told. */
export interface DefaultMailState {
  /** Terno can be made the default here: a packaged Mac app on the user's own profile (not the demo, a test build or a test's profile) */
  can: boolean;
  isDefault: boolean;
  /** the app that opens email links now ("Mail"), when the system says */
  current: string | null;
  /** plan 368 (Windows): that app is another copy of Terno (the installer's beside the Store's), not this one */
  otherCopy?: boolean;
}

/** Electron's `app`, as much of it as this needs. */
export interface ProtocolApp {
  isDefaultProtocolClient(protocol: string): boolean;
  setAsDefaultProtocolClient(protocol: string): boolean;
  getApplicationNameForProtocol(url: string): string;
}

export interface DefaultMailHost {
  platform: NodeJS.Platform;
  packaged: boolean;
  demo: boolean;
  testBuild: boolean;
  /** TERNO_USER_DATA: a profile chosen by a test or a script */
  explicitProfile: boolean;
}

const NONE: DefaultMailState = { can: false, isDefault: false, current: null };

/**
 * A dev run is Electron.app (it would take every email link for Electron); a test build, the demo mailbox and a profile a
 * test or script chose are never the user's mail, and LaunchServices knows Terno by its bundle id, which every copy of
 * the app shares: a copy run for a test must never take the user's links. Windows has its own (default-mail-win.ts, plan 366); Linux isn't offered.
 */
export function canBeDefault(h: DefaultMailHost): boolean {
  return h.platform === "darwin" && usersOwnCopy(h);
}

/** A packaged Terno on the user's own profile: never a dev run, a test build, the demo or a test's profile (plan 366: Windows asks the same). */
export function usersOwnCopy(h: Omit<DefaultMailHost, "platform">): boolean {
  return h.packaged && !h.demo && !h.testBuild && !h.explicitProfile;
}

export class DefaultMail {
  constructor(private readonly app: ProtocolApp, private readonly host: DefaultMailHost) {}

  state(): DefaultMailState {
    if (!canBeDefault(this.host)) return NONE;
    let isDefault = false, current: string | null = null;
    try {
      isDefault = this.app.isDefaultProtocolClient("mailto");
      current = this.app.getApplicationNameForProtocol("mailto:").replace(/\.app$/i, "").trim() || null;
    } catch {
      /* LaunchServices didn't answer: shown as not the default, the app unnamed */
    }
    return { can: true, isDefault, current };
  }

  /** `ok` false: LaunchServices refused; true with `isDefault` false: the system may still be asking the user. */
  make(): { ok: boolean; state: DefaultMailState } {
    if (!canBeDefault(this.host)) return { ok: false, state: NONE };
    let ok = false;
    try {
      ok = this.app.setAsDefaultProtocolClient("mailto");
    } catch {
      ok = false;
    }
    return { ok, state: this.state() };
  }
}
