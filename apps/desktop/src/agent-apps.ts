/**
 * Plan 330: Terno added to an agent app's MCP settings in one click. Each app is changed only the way its docs say:
 * Claude Code and Codex through their own CLIs (`claude mcp add-json/remove --scope user`, `codex mcp add/get/remove`),
 * Claude Desktop through its documented `claude_desktop_config.json`. Every entry names this profile
 * (`TERNO_USER_DATA`), so the agent reaches this Terno whatever its own environment says, and never carries a token.
 * Only the user's own profile in a release (or a test's seam) is offered: an entry written from the demo or a test
 * build would point the user's agents at the wrong mailbox.
 */
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { access, lstat, mkdir, open, readFile, rename, rm, rmdir, stat, unlink, writeFile } from "node:fs/promises";
import { basename, delimiter, dirname, join } from "node:path";
import { cmdLine, envGet, findOnWindowsPath, killTree, spawnsDirectly, system32, windowsPath } from "./agent-apps-win";

export const AGENT_APP_IDS = ["claude-code", "codex", "claude-desktop"] as const;
export type AgentAppId = (typeof AGENT_APP_IDS)[number];

/**
 * set-up: Terno's entry, this copy and this profile · absent: found, no entry · other: a plain Terno entry for another
 * copy or profile, or turned off (Update) · conflict: a server named terno that isn't Terno's, or one with settings of
 * its own an update would lose (left alone) · elsewhere: the app keeps its settings where Terno can't establish (by
 * hand) · unknown: the read failed · missing: not on this computer
 */
export const AGENT_APP_STATUSES = ["set-up", "absent", "other", "conflict", "elsewhere", "unknown", "missing"] as const;
export type AgentAppStatus = (typeof AGENT_APP_STATUSES)[number];
/** Claude Code's skill: current, missing, an older one Terno wrote, or the user's own (never touched) */
export type SkillStatus = "current" | "missing" | "old" | "user";
export type AgentAppError = "not-found" | "timed-out" | "failed" | "unreadable" | "changed" | "bridge-missing" | "elsewhere" | "conflict" | "unavailable";

export interface AgentAppState {
  id: AgentAppId;
  status: AgentAppStatus;
  /** Claude Code only, once it's found */
  skill?: SkillStatus;
}
/** `seq` counts main's changes: the page drops an answer older than the newest it has */
export interface AgentAppsRead {
  can: boolean;
  seq: number;
  app: AgentAppState | null;
}
export interface AgentAppsResult {
  ok: boolean;
  error?: AgentAppError;
  /** Claude Code: the entry was written but the skill wasn't */
  skillError?: AgentAppError;
  seq: number;
  app: AgentAppState | null;
}

/** What `can` is decided from (plan 313's grounds: the entry reaches the default profile unless told otherwise). */
export interface AgentAppsGate {
  platform: NodeJS.Platform;
  packaged: boolean;
  demo: boolean;
  testBuild: boolean;
  /** TERNO_USER_DATA or TERNO_TEST_APP_DATA: a profile a test or script chose */
  explicitProfile: boolean;
  /** TERNO_AGENT_APPS_HOME: a test's home with fake apps, honoured only in a test build or a dev run */
  seam: boolean;
}

export function canConnectAgents(g: AgentAppsGate): boolean {
  if (g.platform !== "darwin" && g.platform !== "linux" && g.platform !== "win32") return false;
  if (g.seam) return g.testBuild || !g.packaged;
  return g.packaged && !g.demo && !g.testBuild && !g.explicitProfile;
}

/** The login shell's view: where the user's `claude` and `codex` are, and the folders they keep settings in. */
export interface ShellEnv {
  path: string;
  codexHome: string | null;
  claudeConfigDir: string | null;
}

export interface AgentAppsHost {
  can: boolean;
  platform: NodeJS.Platform;
  home: string;
  /** the profile every entry is bound to */
  profile: string;
  mcpCommand: string;
  skillSource: string;
  /** agent-apps.json in the profile: the skill hashes Terno wrote */
  recordPath: string;
  /** the GUI process's env (PATH fallback, TMPDIR, LANG, and CODEX_HOME / CLAUDE_CONFIG_DIR when the shell can't say) */
  env: NodeJS.ProcessEnv;
  /** where Claude Desktop may be installed on a Mac (/Applications, ~/Applications) */
  desktopApps: string[];
  /** the login shell's env, read once a run; a test passes a fixed one */
  shellEnv: () => Promise<ShellEnv | null>;
  /** a CLI's bound (20 s; a test shortens it) */
  cliMs?: number;
  /**
   * plan 368: the Microsoft Store's copy. Claude Desktop's settings live in AppData, where Windows keeps a file a
   * packaged app creates (a temp file renamed over the config is one) in the package's private copy: Claude Desktop
   * would never see it, so Terno reads it as kept elsewhere and the user sets it up by hand.
   */
  store?: boolean;
}

const CLI_MS = 20_000;
/** plan 365: the variables a CLI on Windows reads to find the system, the user's folders and its own settings */
const WINDOWS_ENV = ["SystemRoot", "windir", "ComSpec", "PATHEXT", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "HOMEDRIVE", "HOMEPATH", "USERNAME", "ProgramData", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "SystemDrive"] as const;
const OUTPUT_MAX = 256 * 1024;
const CLAUDE_JSON_MAX = 32 * 1024 * 1024;
const DESKTOP_JSON_MAX = 1024 * 1024;
const SKILL_HASHES_MAX = 20;
const NAME = "terno";

type Entry = Record<string, unknown>;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Where a GUI app may not see the shell's PATH, these hold most installs (Claude's installer, Homebrew). */
export function fallbackPath(env: NodeJS.ProcessEnv, home: string): string {
  return [env.PATH ?? "", join(home, ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"].filter(Boolean).join(delimiter);
}

/** An executable on `path`, by walking it (never through a shell). */
export async function findOnPath(name: string, path: string): Promise<string | null> {
  for (const dir of path.split(delimiter)) {
    if (!dir || !dir.startsWith("/")) continue;
    const file = join(dir, name);
    try {
      await access(file, constants.X_OK);
      if ((await stat(file)).isFile()) return file;
    } catch {
      /* not here */
    }
  }
  return null;
}

/** `env`'s output between the markers, whatever the rc files printed around it: PATH, CODEX_HOME, CLAUDE_CONFIG_DIR. */
export function parseShellOutput(out: string, marker: string): ShellEnv | null {
  const start = out.indexOf(marker);
  const end = out.indexOf(marker, start + marker.length);
  if (start < 0 || end < 0) return null;
  const vars = new Map<string, string>();
  for (const line of out.slice(start + marker.length, end).split("\n")) {
    const eq = line.indexOf("=");
    if (eq > 0) vars.set(line.slice(0, eq), line.slice(eq + 1));
  }
  const path = vars.get("PATH");
  if (!path) return null;
  return { path, codexHome: vars.get("CODEX_HOME") || null, claudeConfigDir: vars.get("CLAUDE_CONFIG_DIR") || null };
}

/** Kills a detached child's whole process group (a launcher's own children with it). */
function killPosixGroup(pid: number | undefined): void {
  try {
    if (pid) process.kill(-pid, "SIGKILL");
  } catch {
    /* already gone */
  }
}

/**
 * The login shell's env, as editors read it: `-ilc` (fnm and nvm often live in interactive rc files) running `env`
 * between markers (any shell runs that, fish too), stdin closed, its own process group killed whole at the bound,
 * output capped. Null when it fails: the GUI env is used.
 */
export function readLoginShell(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, ms = 5000): Promise<ShellEnv | null> {
  // plan 365: Windows has no login shell; the registry holds the user's PATH as it is now
  if (platform === "win32") return windowsPath(env).then((path) => ({ path, codexHome: envGet(env, "CODEX_HOME") || null, claudeConfigDir: envGet(env, "CLAUDE_CONFIG_DIR") || null }));
  const shell = env.SHELL && env.SHELL.startsWith("/") ? env.SHELL : platform === "darwin" ? "/bin/zsh" : "/bin/sh";
  const marker = `__terno_${randomBytes(8).toString("hex")}__`;
  const script = `printf '%s\\n' '${marker}'; env; printf '%s\\n' '${marker}'`;
  return new Promise((resolve) => {
    let out = "";
    let done = false;
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(shell, ["-ilc", script], { detached: true, stdio: ["ignore", "pipe", "ignore"], env: { ...env, TERM: "dumb" } });
    } catch {
      return resolve(null);
    }
    const finish = (value: ShellEnv | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      killPosixGroup(child.pid);
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), ms);
    child.stdout!.on("data", (chunk: Buffer) => {
      out += chunk.toString("utf8");
      if (out.length > OUTPUT_MAX) return finish(null);
      const parsed = parseShellOutput(out, marker);
      if (parsed) finish(parsed);
    });
    child.on("error", () => finish(null));
    child.on("close", () => finish(parseShellOutput(out, marker)));
  });
}

interface Ran {
  code: number;
  stdout: string;
  timedOut: boolean;
}

/**
 * Runs a CLI by absolute path in its own process group, no shell; at the bound the whole group is killed (an npm
 * launcher's native child too) before the answer is given, so nothing it started can still write afterwards.
 */
export function runCli(bin: string, args: string[], env: NodeJS.ProcessEnv, cwd: string, ms = CLI_MS, platform: NodeJS.Platform = process.platform): Promise<Ran> {
  // plan 365: on Windows a .exe directly, a .cmd shim through cmd.exe with every argument escaped; no process group
  // (detached would open a console), the tree ended with taskkill instead
  const windows = platform === "win32";
  // Windows: at the bound the tree is ended and only then is the timeout reported, so nothing it started can still
  // write afterwards (Astra's review); after a normal exit there's no tree left for taskkill to walk
  let ending: Promise<void> | null = null;
  const killGroup = windows ? (pid: number | undefined, timedOut = false) => void (timedOut && (ending ??= killTree(pid, env))) : killPosixGroup;
  return new Promise((resolve) => {
    let stdout = "";
    let done = false;
    let child: ReturnType<typeof spawn>;
    try {
      child =
        windows && !spawnsDirectly(bin)
          ? spawn(system32(env, "cmd.exe"), cmdLine(bin, args), { env, cwd, windowsHide: true, windowsVerbatimArguments: true, stdio: ["ignore", "pipe", "ignore"] })
          : spawn(bin, args, { env, cwd, detached: !windows, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      return resolve({ code: 1, stdout: "", timedOut: false });
    }
    const finish = (r: Ran) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(r);
    };
    const timer = setTimeout(() => {
      killGroup(child.pid, true);
      if (ending) void ending.then(() => finish({ code: 1, stdout, timedOut: true }));
      else finish({ code: 1, stdout, timedOut: true });
    }, ms);
    child.stdout!.on("data", (chunk: Buffer) => {
      if (stdout.length < OUTPUT_MAX) stdout += chunk.toString("utf8");
    });
    child.on("error", () => finish({ code: 1, stdout, timedOut: false }));
    child.on("close", (code) => {
      // a launcher that exits leaves nothing of its own behind
      killGroup(child.pid);
      // (on Windows, a close after the bound waits for the tree's end, which reports the timeout)
      if (!ending) finish({ code: code ?? 1, stdout, timedOut: false });
    });
  });
}

/** The expected entry: this command, no args, this profile. */
function expected(host: AgentAppsHost): { command: string; args: string[]; env: Record<string, string> } {
  return { command: host.mcpCommand, args: [], env: { TERNO_USER_DATA: host.profile } };
}

/** The keys a plain entry has: anything else (a timeout, allowed tools…) is the user's, which an update would lose. */
const PLAIN_KEYS = new Set(["type", "command", "args", "env", "enabled"]);

/** An entry's standing against what this Terno would write. */
export function classify(entry: Entry | null | undefined, host: Pick<AgentAppsHost, "mcpCommand" | "profile"> & Partial<Pick<AgentAppsHost, "platform">>): AgentAppStatus {
  if (!entry) return "absent";
  const command = typeof entry.command === "string" ? entry.command : null;
  // plan 365: Windows' bridge is terno-mcp.exe, its path written with backslashes; elsewhere exactly as before
  const windows = host.platform === "win32";
  const file = command ? (windows ? command.split(/[\\/]/).pop() : basename(command)) : undefined;
  if (!command || file !== (windows ? "terno-mcp.exe" : "terno-mcp") || typeof entry.url === "string") return "conflict";
  const args = Array.isArray(entry.args) ? entry.args : [];
  const env = isObject(entry.env) ? entry.env : {};
  const envKeys = Object.keys(env);
  const same = command === host.mcpCommand && args.length === 0 && envKeys.length === 1 && env.TERNO_USER_DATA === host.profile && entry.enabled !== false;
  if (same) return "set-up";
  return Object.keys(entry).every((k) => PLAIN_KEYS.has(k)) ? "other" : "conflict";
}

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/** Writes `text` beside `file` in a new temp file (wx, `mode`), then renames it into place. */
async function replaceFile(file: string, text: string, mode: number): Promise<void> {
  const temp = join(dirname(file), `.${basename(file)}.terno-${randomBytes(6).toString("hex")}`);
  const handle = await open(temp, "wx", mode);
  try {
    await handle.writeFile(text, "utf8");
  } finally {
    await handle.close();
  }
  try {
    await rename(temp, file);
  } catch (e) {
    await unlink(temp).catch(() => {});
    throw e;
  }
}

class Failure extends Error {
  constructor(readonly code: AgentAppError) {
    super(code);
  }
}

export class AgentApps {
  /** one queue per app: each changes its own settings, so a slow Codex never holds back Claude */
  private chains = new Map<AgentAppId, Promise<unknown>>();
  /** each app's changes, counted apart: an answer is stale only against a newer change to the same app */
  private seqs = new Map<AgentAppId, number>();
  private shell: Promise<ShellEnv | null> | null = null;
  private reads = new Map<AgentAppId, Promise<AgentAppsRead>>();

  constructor(private readonly host: AgentAppsHost) {}

  private seqOf(id: AgentAppId): number {
    return this.seqs.get(id) ?? 0;
  }

  /** One app's state, read in turn with its writes; a read already waiting is shared. */
  read(id: AgentAppId): Promise<AgentAppsRead> {
    if (!this.host.can) return Promise.resolve({ can: false, seq: this.seqOf(id), app: null });
    const waiting = this.reads.get(id);
    if (waiting) return waiting;
    const p = this.queue(id, async () => {
      this.reads.delete(id);
      return { can: true, seq: this.seqOf(id), app: await this.state(id) };
    });
    this.reads.set(id, p);
    return p;
  }

  /** Adds (or updates) Terno's entry; `seen` is the status the row showed, and a different one now is "changed". */
  add(id: AgentAppId, seen: AgentAppStatus): Promise<AgentAppsResult> {
    return this.change(id, seen, "set-up", (now) => this.addNow(id, now));
  }

  remove(id: AgentAppId, seen: AgentAppStatus): Promise<AgentAppsResult> {
    return this.change(id, seen, "absent", (now) => this.removeNow(id, now));
  }

  /** Claude Code's skill alone (the row's Add skill). */
  addSkill(): Promise<AgentAppsResult> {
    return this.change("claude-code", "set-up", "set-up", async () => {
      await this.installSkill();
      return {};
    });
  }

  /** At launch: an older skill Terno wrote is brought up to this version; anything else is left. */
  refreshSkill(): Promise<void> {
    if (!this.host.can) return Promise.resolve();
    return this.queue("claude-code", async () => {
      if (!(await this.record()).skillHashes.length) return;
      if ((await this.skillStatus()) === "old") await this.installSkill().catch(() => {});
    });
  }

  private queue<T>(id: AgentAppId, work: () => Promise<T>): Promise<T> {
    const next = (this.chains.get(id) ?? Promise.resolve()).then(work, work);
    this.chains.set(id, next.catch(() => {}));
    return next;
  }

  /** A change runs only from the status the row showed, and is a success only when the app reads as it should after. */
  private change(id: AgentAppId, seen: AgentAppStatus, want: "set-up" | "absent", work: (now: AgentAppState) => Promise<{ skillError?: AgentAppError }>): Promise<AgentAppsResult> {
    if (!this.host.can) return Promise.resolve({ ok: false, error: "unavailable", seq: this.seqOf(id), app: null });
    return this.queue(id, async () => {
      let error: AgentAppError | undefined;
      let skillError: AgentAppError | undefined;
      try {
        const now = await this.state(id);
        if (now.status !== seen) throw new Failure("changed");
        ({ skillError } = await work(now));
      } catch (e) {
        error = e instanceof Failure ? e.code : "failed";
      }
      this.seqs.set(id, this.seqOf(id) + 1);
      const app = await this.state(id).catch(() => null);
      // the CLI said yes but the app still reads otherwise (an entry from a config it doesn't edit): not done
      if (!error && app?.status !== want) error = "elsewhere";
      return { ok: !error, ...(error ? { error } : {}), ...(skillError ? { skillError } : {}), seq: this.seqOf(id), app };
    });
  }

  private env(): Promise<ShellEnv> {
    // plan 365: Windows reads the registry again each time (cheap): a CLI installed while Terno sat in the tray is found
    if (this.host.platform === "win32") this.shell = null;
    this.shell ??= this.host.shellEnv().then((s) => {
      // a failed read is tried again the next time
      if (!s) this.shell = null;
      return s;
    });
    const gui = this.host.env;
    return this.shell.then(
      (s) => s ?? { path: fallbackPath(gui, this.host.home), codexHome: gui.CODEX_HOME || null, claudeConfigDir: gui.CLAUDE_CONFIG_DIR || null },
    );
  }

  private async cliEnv(): Promise<NodeJS.ProcessEnv> {
    const s = await this.env();
    const env: NodeJS.ProcessEnv = { PATH: s.path, HOME: this.host.home };
    for (const k of ["USER", "LOGNAME", "LANG", "TMPDIR"] as const) if (this.host.env[k]) env[k] = this.host.env[k];
    // plan 365: what a Windows program needs to find its own folders and the system's (names as Windows spells them)
    if (this.host.platform === "win32") for (const k of WINDOWS_ENV) { const v = envGet(this.host.env, k); if (v) env[k] = v; }
    if (s.codexHome) env.CODEX_HOME = s.codexHome;
    return env;
  }

  private async bin(name: "claude" | "codex"): Promise<string | null> {
    const path = (await this.env()).path;
    return this.host.platform === "win32" ? findOnWindowsPath(name, path, envGet(this.host.env, "PATHEXT")) : findOnPath(name, path);
  }

  private async run(bin: string, args: string[]): Promise<Ran> {
    return runCli(bin, args, await this.cliEnv(), this.host.home, this.host.cliMs ?? CLI_MS, this.host.platform);
  }

  private async must(bin: string, args: string[]): Promise<Ran> {
    const r = await this.run(bin, args);
    if (r.timedOut) throw new Failure("timed-out");
    if (r.code !== 0) throw new Failure("failed");
    return r;
  }

  private async bridgeReady(): Promise<void> {
    try {
      await access(this.host.mcpCommand, constants.X_OK);
    } catch {
      throw new Failure("bridge-missing");
    }
  }

  // ───────────────────────────── reading ─────────────────────────────

  private async state(id: AgentAppId): Promise<AgentAppState> {
    try {
      if (id === "claude-code") return await this.claudeCode();
      if (id === "codex") return await this.codex();
      return await this.claudeDesktop();
    } catch {
      return { id, status: "unknown" };
    }
  }

  private async claudeCode(): Promise<AgentAppState> {
    const id = "claude-code";
    if (!(await this.bin("claude"))) return { id, status: "missing" };
    const skill = await this.skillStatus();
    if ((await this.env()).claudeConfigDir) return { id, status: "elsewhere", skill };
    const entry = await this.claudeEntry();
    if (entry === undefined) return { id, status: "unknown", skill };
    return { id, status: classify(entry, this.host), skill };
  }

  /** `~/.claude.json`'s user-scope entry: null when there's none, undefined when the file can't be read. */
  private async claudeEntry(): Promise<Entry | null | undefined> {
    const file = join(this.host.home, ".claude.json");
    let text: string;
    try {
      if ((await stat(file)).size > CLAUDE_JSON_MAX) return undefined;
      text = await readFile(file, "utf8");
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === "ENOENT" ? null : undefined;
    }
    try {
      const data: unknown = JSON.parse(text);
      if (!isObject(data)) return undefined;
      const servers = data.mcpServers;
      return isObject(servers) && isObject(servers[NAME]) ? (servers[NAME] as Entry) : null;
    } catch {
      return undefined;
    }
  }

  private async codex(): Promise<AgentAppState> {
    const id = "codex";
    const bin = await this.bin("codex");
    if (!bin) return { id, status: "missing" };
    const entry = await this.codexEntry(bin);
    return { id, status: entry === undefined ? "unknown" : classify(entry, this.host) };
  }

  /**
   * `codex mcp get terno --json` as an entry (null: none, undefined: no answer in time). `get` reads the config alone;
   * `list` would also ask every remote server the user set up in Codex about its sign-in. A Codex setting beyond the
   * plain ones (allowed tools, timeouts, a working folder) is kept as a key, so it reads as the user's own.
   */
  private async codexEntry(bin: string): Promise<Entry | null | undefined> {
    const r = await this.run(bin, ["mcp", "get", NAME, "--json"]);
    if (r.timedOut) return undefined;
    // `get` fails both for "no such server" and for a config it can't read: none only when the config can't hold one
    if (r.code !== 0) return (await this.codexConfigNamesTerno()) ? undefined : null;
    try {
      const data: unknown = JSON.parse(r.stdout);
      if (!isObject(data)) return undefined;
      const t = isObject(data.transport) ? data.transport : {};
      const entry: Entry = { command: t.command, args: t.args, env: t.env, enabled: data.enabled };
      if (typeof t.url === "string") entry.url = t.url;
      for (const k of ["enabled_tools", "disabled_tools", "startup_timeout_sec", "tool_timeout_sec"]) if (data[k] != null) entry[k] = data[k];
      if (t.cwd != null) entry.cwd = t.cwd;
      if (Array.isArray(t.env_vars) && t.env_vars.length) entry.env_vars = t.env_vars;
      return entry;
    } catch {
      return undefined;
    }
  }

  /** Whether Codex's documented config (`$CODEX_HOME/config.toml`, else `~/.codex/config.toml`) mentions terno at all. */
  private async codexConfigNamesTerno(): Promise<boolean> {
    const dir = (await this.env()).codexHome ?? join(this.host.home, ".codex");
    try {
      return (await readFile(join(dir, "config.toml"), "utf8")).includes(NAME);
    } catch (e) {
      return (e as NodeJS.ErrnoException).code !== "ENOENT";
    }
  }

  private desktopConfig(): string {
    // plan 365: Claude Desktop keeps it in %APPDATA%\Claude on Windows
    if (this.host.platform === "win32") return join(envGet(this.host.env, "APPDATA") || join(this.host.home, "AppData", "Roaming"), "Claude", "claude_desktop_config.json");
    return this.host.platform === "darwin"
      ? join(this.host.home, "Library", "Application Support", "Claude", "claude_desktop_config.json")
      : join(this.host.home, ".config", "Claude", "claude_desktop_config.json");
  }

  private async desktopInstalled(): Promise<boolean> {
    const places = this.host.platform === "darwin" ? this.host.desktopApps.map((dir) => join(dir, "Claude.app")) : [dirname(this.desktopConfig())];
    for (const p of places) {
      try {
        if ((await stat(p)).isDirectory()) return true;
      } catch {
        /* not here */
      }
    }
    return false;
  }

  private async claudeDesktop(): Promise<AgentAppState> {
    const id = "claude-desktop";
    if (!(await this.desktopInstalled())) return { id, status: "missing" };
    if (this.host.store) return { id, status: "elsewhere" };
    const read = await this.readDesktop();
    if (read.kind === "elsewhere") return { id, status: "elsewhere" };
    if (read.kind === "unreadable") return { id, status: "unknown" };
    return { id, status: classify(desktopEntry(read.data), this.host) };
  }

  /** The config as it is: absent, a parsed object (with its bytes and mode), not a regular file, or unreadable. */
  private async readDesktop(): Promise<
    { kind: "absent"; data: null } | { kind: "file"; data: Record<string, unknown>; text: string; mode: number } | { kind: "elsewhere" } | { kind: "unreadable" }
  > {
    const file = this.desktopConfig();
    let info;
    try {
      info = await lstat(file);
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === "ENOENT" ? { kind: "absent", data: null } : { kind: "unreadable" };
    }
    if (!info.isFile()) return { kind: "elsewhere" };
    if (info.size > DESKTOP_JSON_MAX) return { kind: "unreadable" };
    try {
      const text = await readFile(file, "utf8");
      const data: unknown = JSON.parse(text);
      if (!isObject(data) || (data.mcpServers !== undefined && !isObject(data.mcpServers))) return { kind: "unreadable" };
      return { kind: "file", data, text, mode: info.mode & 0o777 };
    } catch {
      return { kind: "unreadable" };
    }
  }

  // ───────────────────────────── writing ─────────────────────────────

  private async addNow(id: AgentAppId, now: AgentAppState): Promise<{ skillError?: AgentAppError }> {
    refuse(now.status);
    if (id === "claude-code") {
      if (now.status !== "set-up") {
        await this.bridgeReady();
        await this.claudeCodeWrite(now.status);
      }
      if (now.skill === "missing" || now.skill === "old") {
        try {
          await this.installSkill();
        } catch (e) {
          return { skillError: e instanceof Failure ? e.code : "failed" };
        }
      }
      return {};
    }
    if (now.status === "set-up") return {};
    // `codex mcp get` doesn't show every setting an entry can hold, so an older one is never replaced from here
    if (id === "codex" && now.status === "other") throw new Failure("conflict");
    await this.bridgeReady();
    if (id === "codex") await this.codexWrite();
    else await this.desktopWrite(now.status, (servers) => ({ ...servers, [NAME]: expected(this.host) }));
    return {};
  }

  private async removeNow(id: AgentAppId, now: AgentAppState): Promise<{ skillError?: AgentAppError }> {
    refuse(now.status);
    if (id === "claude-code") {
      if (now.status !== "absent") {
        if (classify(await this.claudeEntry(), this.host) !== now.status) throw new Failure("changed");
        await this.must((await this.bin("claude"))!, ["mcp", "remove", NAME, "--scope", "user"]);
      }
      await this.removeSkill();
      return {};
    }
    if (now.status === "absent") return {};
    if (id === "codex") {
      const bin = (await this.bin("codex"))!;
      if (classify(await this.codexEntry(bin), this.host) !== now.status) throw new Failure("changed");
      await this.must(bin, ["mcp", "remove", NAME]);
    } else
      await this.desktopWrite(now.status, (servers) => {
        const next = { ...servers };
        delete next[NAME];
        return next;
      });
    return {};
  }

  /**
   * `claude mcp add-json --scope user` (one documented JSON, no variadic flags). An update reads the entry again just
   * before it removes it, and puts that exact entry back if the add fails.
   */
  private async claudeCodeWrite(seen: AgentAppStatus): Promise<void> {
    const bin = (await this.bin("claude"))!;
    const previous = await this.claudeEntry();
    if (previous === undefined || classify(previous, this.host) !== seen) throw new Failure("changed");
    if (previous) await this.must(bin, ["mcp", "remove", NAME, "--scope", "user"]);
    try {
      await this.must(bin, ["mcp", "add-json", "--scope", "user", NAME, JSON.stringify({ type: "stdio", ...expected(this.host) })]);
    } catch (e) {
      if (previous) await this.run(bin, ["mcp", "add-json", "--scope", "user", NAME, JSON.stringify(previous)]);
      throw e;
    }
  }

  /** `codex mcp add terno --env … -- <command>`, only where there's still none (an older entry is the user's to change). */
  private async codexWrite(): Promise<void> {
    const bin = (await this.bin("codex"))!;
    if ((await this.codexEntry(bin)) !== null) throw new Failure("changed");
    const want = expected(this.host);
    await this.must(bin, ["mcp", "add", NAME, ...envArgs(want.env), "--", want.command, ...want.args]);
  }

  /**
   * Changes `mcpServers.terno` only, on one snapshot: a regular file and an object, whose entry still reads as the row
   * showed, unchanged again just before the rename; a temp file with its mode, then rename.
   */
  private async desktopWrite(seen: AgentAppStatus, change: (servers: Record<string, unknown>) => Record<string, unknown>): Promise<void> {
    if (this.host.store) throw new Failure("elsewhere");
    const file = this.desktopConfig();
    const read = await this.readDesktop();
    if (read.kind === "elsewhere") throw new Failure("elsewhere");
    if (read.kind === "unreadable") throw new Failure("unreadable");
    if (classify(desktopEntry(read.data), this.host) !== seen) throw new Failure("changed");
    const data = read.kind === "file" ? read.data : {};
    const servers = isObject(data.mcpServers) ? data.mcpServers : {};
    const text = `${JSON.stringify({ ...data, mcpServers: change(servers) }, null, 2)}\n`;
    await mkdir(dirname(file), { recursive: true });
    const before = read.kind === "file" ? read.text : null;
    const temp = join(dirname(file), `.${basename(file)}.terno-${randomBytes(6).toString("hex")}`);
    const handle = await open(temp, "wx", read.kind === "file" ? read.mode : 0o600);
    try {
      await handle.writeFile(text, "utf8");
    } finally {
      await handle.close();
    }
    try {
      const current = await readFile(file, "utf8").catch((e: NodeJS.ErrnoException) => (e.code === "ENOENT" ? null : Promise.reject(e)));
      if (current !== before) throw new Failure("changed");
      await rename(temp, file);
    } catch (e) {
      await unlink(temp).catch(() => {});
      throw e;
    }
  }

  // ───────────────────────────── the skill ─────────────────────────────

  private skillFile(): string {
    return join(this.host.home, ".claude", "skills", NAME, "SKILL.md");
  }

  private async record(): Promise<{ skillHashes: string[] }> {
    try {
      const data: unknown = JSON.parse(await readFile(this.host.recordPath, "utf8"));
      const hashes = isObject(data) && Array.isArray(data.skillHashes) ? data.skillHashes.filter((h): h is string => typeof h === "string") : [];
      return { skillHashes: hashes.slice(-SKILL_HASHES_MAX) };
    } catch {
      return { skillHashes: [] };
    }
  }

  /** The skill file's hash, or null when there's none. */
  private async skillHash(): Promise<string | null> {
    try {
      return sha(await readFile(this.skillFile(), "utf8"));
    } catch {
      return null;
    }
  }

  private async skillStatus(): Promise<SkillStatus> {
    const have = await this.skillHash();
    if (!have) return "missing";
    if (have === sha(await readFile(this.host.skillSource, "utf8"))) return "current";
    return (await this.record()).skillHashes.includes(have) ? "old" : "user";
  }

  /** Written over nothing or over Terno's own; the hash is recorded first, so a crash never makes ours look like the user's. */
  private async installSkill(): Promise<void> {
    const status = await this.skillStatus();
    if (status === "current") return;
    if (status === "user") throw new Failure("conflict");
    const text = await readFile(this.host.skillSource, "utf8");
    const record = await this.record();
    const hashes = [...record.skillHashes.filter((h) => h !== sha(text)), sha(text)].slice(-SKILL_HASHES_MAX);
    await mkdir(dirname(this.host.recordPath), { recursive: true });
    await writeFile(this.host.recordPath, `${JSON.stringify({ skillHashes: hashes })}\n`, { mode: 0o600 });
    await mkdir(dirname(this.skillFile()), { recursive: true });
    await replaceFile(this.skillFile(), text, 0o644);
  }

  /** Only a file Terno recorded writing goes (a copy the user made by hand stays), and its folder when that leaves it empty. */
  private async removeSkill(): Promise<void> {
    const have = await this.skillHash();
    if (!have || !(await this.record()).skillHashes.includes(have)) return;
    await rm(this.skillFile(), { force: true });
    await rmdir(dirname(this.skillFile())).catch(() => {});
  }
}

/** What can't be changed in a click, said as the error the row gets. */
function refuse(status: AgentAppStatus): void {
  if (status === "conflict") throw new Failure("conflict");
  if (status === "elsewhere") throw new Failure("elsewhere");
  if (status === "unknown") throw new Failure("unreadable");
  if (status === "missing") throw new Failure("not-found");
}

function desktopEntry(data: Record<string, unknown> | null): Entry | null {
  const servers = data?.mcpServers;
  return isObject(servers) && isObject(servers[NAME]) ? (servers[NAME] as Entry) : null;
}

function envArgs(env: Record<string, string>): string[] {
  return Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`]);
}
