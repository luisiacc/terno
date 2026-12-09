/**
 * Plan 365: what one-click agents (plan 330) need on Windows, kept apart so it's unit-tested on any machine.
 *
 * - No login shell: the user's PATH is the app's own plus what the registry holds now (an installer updates the
 *   registry, and an app started before the install never sees it: t3code #37632), read each time the Agents settings
 *   ask, by reg.exe's absolute path.
 * - Windows' environment names are case-insensitive (Path, PATH); a command is found with PATHEXT's extensions.
 * - npm installs `codex.cmd`/`claude.cmd` shims, which Node spawns only through cmd.exe (CVE-2024-27980), and cmd
 *   re-reads every argument: each is quoted for CommandLineToArgvW and its metacharacters escaped for cmd, twice for a
 *   shim (cross-spawn's rules). A real .exe is spawned directly.
 * - No process groups: a CLI's whole tree is ended with taskkill /T.
 */
import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { join, win32 } from "node:path";

/** a variable from a Windows environment, whatever its name's case */
export function envGet(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const key = Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : env[key];
}

/** %SystemRoot%\System32\<exe>: system tools by their own path, never through PATH or the working folder */
export function system32(env: NodeJS.ProcessEnv, exe: string): string {
  return win32.join(envGet(env, "SystemRoot") || "C:\\Windows", "System32", exe);
}

/** `reg query <key> /v Path`'s value, %VARS% expanded from `env`; null when there's none. */
export function parseRegPath(out: string, env: NodeJS.ProcessEnv): string | null {
  const m = /^\s+Path\s+REG_(?:EXPAND_)?SZ\s+(.*)$/im.exec(out);
  if (!m) return null;
  return m[1]!.trim().replace(/%([^%]+)%/g, (whole, name: string) => envGet(env, name) ?? whole);
}

/** Directories in order, each once (case-insensitive, as Windows compares them). */
export function mergePaths(...lists: (string | null | undefined)[]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    for (const dir of (list ?? "").split(";")) {
      const d = dir.trim();
      if (!d || seen.has(d.toLowerCase())) continue;
      seen.add(d.toLowerCase());
      out.push(d);
    }
  }
  return out.join(";");
}

export type RunText = (exe: string, args: string[]) => Promise<string>;

const runText: RunText = (exe, args) =>
  new Promise((resolve) => execFile(exe, args, { timeout: 5000, windowsHide: true, encoding: "utf8" }, (error, stdout) => resolve(error ? "" : stdout)));

/** The PATH a CLI the user installed is on: the app's, then the user's and the machine's from the registry. */
export async function windowsPath(env: NodeJS.ProcessEnv, run: RunText = runText): Promise<string> {
  const reg = system32(env, "reg.exe");
  const [user, machine] = await Promise.all([
    run(reg, ["query", "HKCU\\Environment", "/v", "Path"]),
    run(reg, ["query", "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment", "/v", "Path"]),
  ]);
  return mergePaths(envGet(env, "PATH"), parseRegPath(user, env), parseRegPath(machine, env));
}

const DEFAULT_PATHEXT = ".COM;.EXE;.BAT;.CMD";

/** A command on a Windows PATH, with PATHEXT's extensions in their order (codex.exe before codex.cmd in one folder). */
export async function findOnWindowsPath(name: string, path: string, pathext: string | undefined): Promise<string | null> {
  const exts = (pathext || DEFAULT_PATHEXT).split(";").map((e) => e.trim().toLowerCase()).filter((e) => /^\.[a-z0-9]+$/.test(e));
  for (const dir of path.split(";")) {
    const d = dir.trim().replace(/^"(.*)"$/, "$1");
    // only absolute folders (a drive or a share): a relative one would search wherever the app happens to be
    if (!win32.isAbsolute(d)) continue;
    for (const ext of exts) {
      const file = join(d, name + ext);
      try {
        if ((await stat(file)).isFile()) return file;
      } catch {
        /* not here */
      }
    }
  }
  return null;
}

/** whether Node can spawn this file directly (anything else on PATHEXT runs through cmd.exe) */
export const spawnsDirectly = (file: string): boolean => /\.(exe|com)$/i.test(file);

const CMD_META = /([()\][%!^"`<>&|;, *?])/g;

/** One argument as cmd.exe and then CommandLineToArgvW read it back exactly (cross-spawn's escapeArgument). */
export function cmdArgument(arg: string, shim: boolean): string {
  let a = arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1");
  a = `"${a}"`.replace(CMD_META, "^$1");
  return shim ? a.replace(CMD_META, "^$1") : a;
}

/** cmd.exe's arguments that run `file` (a .cmd or .bat) with `args`, for spawn with windowsVerbatimArguments. */
export function cmdLine(file: string, args: readonly string[]): string[] {
  const command = file.replace(CMD_META, "^$1");
  return ["/d", "/s", "/c", `"${[command, ...args.map((a) => cmdArgument(a, true))].join(" ")}"`];
}

/** Ends a process and everything it started (no process groups on Windows); resolves once taskkill is done. */
export function killTree(pid: number | undefined, env: NodeJS.ProcessEnv): Promise<void> {
  if (!pid) return Promise.resolve();
  return new Promise((resolve) => execFile(system32(env, "taskkill.exe"), ["/T", "/F", "/PID", String(pid)], { windowsHide: true, timeout: 10_000 }, () => resolve()));
}
