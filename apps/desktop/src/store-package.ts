/**
 * Plan 368: Terno from the Microsoft Store, an MSIX package. Electron says so (`process.windowsStore`); the package's
 * identity and its startup task come from `terno-package.exe` (native/terno-package.c), a helper the Store package
 * carries, since Node has no WinRT and PowerShell is blocked in Windows' S mode, where the Store is the only way in.
 * Nothing here runs for any other copy: macOS, Linux and the NSIS installer never see it.
 */
import { execFile } from "node:child_process";
import { win32 } from "node:path";

/** The package's applications (scripts/store-manifest.mjs writes them): the app, and the agents' bridge's alias. */
export const STORE_APP_ID = "Terno";
export const BRIDGE_ALIAS = "terno-mcp.exe";
/** the manifest's startup task (store-manifest.mjs STARTUP_TASK_ID): the helper names it, never an argument */
export const HELPER_FILE = "terno-package.exe";

/** This copy is the Store's: Windows, running as an MSIX package. */
export function isStorePackage(proc: { platform: NodeJS.Platform; windowsStore?: boolean }): boolean {
  return proc.platform === "win32" && proc.windowsStore === true;
}

/** A package family name as Windows gives it: <Name>_<PublisherId>. */
const FAMILY = /^[A-Za-z0-9.-]{3,50}_[a-z0-9]{13}$/;

/** The package's AppUserModelID for the app: what Settings' Default apps page and notifications name it by. */
export const storeAumid = (family: string) => `${family}!${STORE_APP_ID}`;

/**
 * The agents' bridge as its package-qualified execution alias, %LOCALAPPDATA%\Microsoft\WindowsApps\<family>\
 * terno-mcp.exe: Windows keeps it across updates (the package's own folder has its version in its name) and it names
 * its package, so an agent's entry can't be taken over by another package's alias of the same name. Without the family
 * (the helper didn't answer) it's the alias Windows puts on PATH, the same file unless another package claims the name.
 */
export function bridgeAliasPath(localAppData: string, family: string | null): string {
  return family ? win32.join(localAppData, "Microsoft", "WindowsApps", family, BRIDGE_ALIAS) : win32.join(localAppData, "Microsoft", "WindowsApps", BRIDGE_ALIAS);
}

/** StartupTaskState, as Windows numbers it (Windows.ApplicationModel.StartupTaskState). */
export const STARTUP_STATES = ["disabled", "disabled-by-user", "enabled", "disabled-by-policy", "enabled-by-policy"] as const;
export type StartupState = (typeof STARTUP_STATES)[number];

export type HelperVerb = "family" | "startup-state" | "startup-enable" | "startup-disable";
/** runs the helper with one verb: its one line of output, or null (missing, refused, timed out, unreadable) */
export type HelperRunner = (verb: HelperVerb) => Promise<string | null>;

export const HELPER_TIMEOUT_MS = 10_000;
const HELPER_MAX_OUTPUT = 256;

/**
 * Runs `exe` with a fixed verb, Windows' own folder as its whole environment (no secret of Terno's reaches it), bounded
 * in time and output. It runs inside Terno's package (a packaged app's children keep its identity), which WinRT's
 * StartupTask needs.
 */
export function helperRunner(exe: string, systemRoot: string | undefined): HelperRunner {
  return (verb) =>
    new Promise((resolve) => {
      execFile(exe, [verb], { env: systemRoot ? { SystemRoot: systemRoot } : {}, timeout: HELPER_TIMEOUT_MS, maxBuffer: HELPER_MAX_OUTPUT, windowsHide: true, encoding: "utf8" }, (error, stdout) => {
        if (error) return resolve(null);
        const line = stdout.trim();
        resolve(line && !line.includes("\n") ? line : null);
      });
    });
}

/** The helper's answers, read and checked. One call at a time: a toggle never overlaps a read. */
export class StorePackage {
  private family_: Promise<string | null> | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly run: HelperRunner) {}

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** The package family name (asked once; a failure is asked again next time). */
  family(): Promise<string | null> {
    this.family_ ??= this.serial(() => this.run("family")).then((out) => {
      const family = out && FAMILY.test(out) ? out : null;
      if (!family) this.family_ = null;
      return family;
    });
    return this.family_;
  }

  /** The startup task's state, or null when Windows didn't say. */
  startupState(): Promise<StartupState | null> {
    return this.serial(() => this.run("startup-state")).then(parseState);
  }

  /** Asks Windows to turn the startup task on or off; answers the state it then has (null: unknown). */
  setStartup(on: boolean): Promise<StartupState | null> {
    return this.serial(() => this.run(on ? "startup-enable" : "startup-disable")).then(parseState);
  }
}

function parseState(out: string | null): StartupState | null {
  return out !== null && /^[0-4]$/.test(out) ? STARTUP_STATES[Number(out)]! : null;
}
