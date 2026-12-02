import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentApps, type AgentAppsHost, canConnectAgents, classify, findOnPath, parseShellOutput, readLoginShell } from "./agent-apps";
import { installFakeAgentClis, installFakeClaudeDesktop } from "./test/fake-agent-apps";

const RELEASE = { platform: "darwin" as const, packaged: true, demo: false, testBuild: false, explicitProfile: false, seam: false };

describe("canConnectAgents", () => {
  it("only a release on the user's own profile, on a Mac or Linux; a test's seam only outside a release", () => {
    expect(canConnectAgents(RELEASE)).toBe(true);
    expect(canConnectAgents({ ...RELEASE, platform: "linux" })).toBe(true);
    expect(canConnectAgents({ ...RELEASE, platform: "win32" })).toBe(false);
    expect(canConnectAgents({ ...RELEASE, packaged: false })).toBe(false);
    expect(canConnectAgents({ ...RELEASE, demo: true })).toBe(false);
    expect(canConnectAgents({ ...RELEASE, testBuild: true })).toBe(false);
    expect(canConnectAgents({ ...RELEASE, explicitProfile: true })).toBe(false);
    expect(canConnectAgents({ ...RELEASE, seam: true })).toBe(false);
    expect(canConnectAgents({ ...RELEASE, seam: true, testBuild: true })).toBe(true);
    expect(canConnectAgents({ ...RELEASE, seam: true, packaged: false })).toBe(true);
  });
});

describe("the login shell", () => {
  it("reads the markers' payload through whatever the rc files print", () => {
    expect(parseShellOutput("welcome!\nMK/a:/b\n/c\n\nMKbye", "MK")).toEqual({ path: "/a:/b", codexHome: "/c", claudeConfigDir: null });
    expect(parseShellOutput("MK/a", "MK")).toBeNull();
    expect(parseShellOutput("noise", "MK")).toBeNull();
  });

  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "terno-shell-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("runs the user's shell with -ilc and reads PATH, CODEX_HOME and CLAUDE_CONFIG_DIR", async () => {
    const shell = join(dir, "shell");
    writeFileSync(shell, `#!/bin/sh\necho "rc noise"\n[ "$1" = "-ilc" ] || exit 9\nPATH=/x/bin:/y CODEX_HOME=/codex exec /bin/sh -c "$2"\n`);
    chmodSync(shell, 0o755);
    expect(await readLoginShell({ SHELL: shell }, "darwin")).toEqual({ path: "/x/bin:/y", codexHome: "/codex", claudeConfigDir: null });
  });

  it("gives up at its bound and kills the shell's whole group", async () => {
    const shell = join(dir, "shell");
    const pidFile = join(dir, "child.pid");
    writeFileSync(shell, `#!/bin/sh\nsleep 30 &\necho $! > ${pidFile}\nwait\n`);
    chmodSync(shell, 0o755);
    const started = Date.now();
    expect(await readLoginShell({ SHELL: shell }, "darwin", 300)).toBeNull();
    expect(Date.now() - started).toBeLessThan(3000);
    const pid = Number(readFileSync(pidFile, "utf8"));
    await new Promise((r) => setTimeout(r, 100));
    expect(() => process.kill(pid, 0)).toThrow();
  });

  it("finds an executable by walking the folders, never a folder or a plain file", async () => {
    mkdirSync(join(dir, "a", "claude"), { recursive: true });
    mkdirSync(join(dir, "b"));
    writeFileSync(join(dir, "b", "claude"), "");
    mkdirSync(join(dir, "c"));
    writeFileSync(join(dir, "c", "claude"), "#!/bin/sh\n");
    chmodSync(join(dir, "c", "claude"), 0o755);
    expect(await findOnPath("claude", [join(dir, "a"), join(dir, "b"), "relative", join(dir, "c")].join(":"))).toBe(join(dir, "c", "claude"));
    expect(await findOnPath("codex", join(dir, "c"))).toBeNull();
  });
});

describe("classify", () => {
  const host = { mcpCommand: "/T.app/bin/terno-mcp", profile: "/p" };
  const ours = { command: "/T.app/bin/terno-mcp", args: [], env: { TERNO_USER_DATA: "/p" } };
  it("ours, another copy or profile, someone else's", () => {
    expect(classify(null, host)).toBe("absent");
    expect(classify(ours, host)).toBe("set-up");
    expect(classify({ ...ours, type: "stdio" }, host)).toBe("set-up");
    expect(classify({ ...ours, command: "/Old.app/bin/terno-mcp" }, host)).toBe("other");
    expect(classify({ ...ours, env: { TERNO_USER_DATA: "/q" } }, host)).toBe("other");
    expect(classify({ ...ours, env: {} }, host)).toBe("other");
    expect(classify({ ...ours, args: ["x"] }, host)).toBe("other");
    expect(classify({ ...ours, enabled: false }, host)).toBe("other");
    expect(classify({ command: "node", args: ["my-terno.js"] }, host)).toBe("conflict");
    expect(classify({ type: "http", url: "https://x.example/mcp" }, host)).toBe("conflict");
  });
});

describe("AgentApps", () => {
  let home: string;
  let profile: string;
  let bundle: string;
  const node = process.execPath;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "terno-agents-"));
    profile = join(home, "profile");
    bundle = join(home, "Terno.app");
    mkdirSync(join(bundle, "bin"), { recursive: true });
    writeFileSync(join(bundle, "bin", "terno-mcp"), "#!/bin/sh\n");
    chmodSync(join(bundle, "bin", "terno-mcp"), 0o755);
    writeFileSync(join(bundle, "SKILL.md"), "---\nname: terno\n---\nv2\n");
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  const make = (over: Partial<AgentAppsHost> = {}, shell: { codexHome?: string; claudeConfigDir?: string } = {}) =>
    new AgentApps({
      can: true,
      platform: "darwin",
      home,
      profile,
      mcpCommand: join(bundle, "bin", "terno-mcp"),
      skillSource: join(bundle, "SKILL.md"),
      recordPath: join(profile, "agent-apps.json"),
      env: {},
      desktopApps: [join(home, "Applications")],
      shellEnv: async () => ({ path: join(home, "bin"), codexHome: shell.codexHome ?? null, claudeConfigDir: shell.claudeConfigDir ?? null }),
      ...over,
    });
  const ours = () => ({ command: join(bundle, "bin", "terno-mcp"), args: [], env: { TERNO_USER_DATA: profile } });
  const log = (name: "claude" | "codex") => (existsSync(join(home, `${name}.log`)) ? readFileSync(join(home, `${name}.log`), "utf8").trim().split("\n").map((l) => JSON.parse(l) as string[]) : []);
  const claudeJson = () => JSON.parse(readFileSync(join(home, ".claude.json"), "utf8")) as { mcpServers?: Record<string, unknown> };
  let skill: string;
  let desktop: string;
  beforeEach(() => {
    skill = join(home, ".claude", "skills", "terno", "SKILL.md");
    desktop = join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json");
  });

  it("can false: nothing is read or run, and a change is refused", async () => {
    installFakeAgentClis(home, node);
    const apps = make({ can: false });
    expect(await apps.read("claude-code")).toEqual({ can: false, seq: 0, app: null });
    expect(await apps.add("claude-code", "absent")).toMatchObject({ ok: false, error: "unavailable" });
    expect(log("claude")).toEqual([]);
  });

  it("an app that isn't installed is missing", async () => {
    const apps = make();
    for (const id of ["claude-code", "codex", "claude-desktop"] as const) expect((await apps.read(id)).app).toEqual(expect.objectContaining({ id, status: "missing" }));
  });

  describe("Claude Code", () => {
    beforeEach(() => void installFakeAgentClis(home, node, ["claude"]));

    it("adds through `claude mcp add-json --scope user`, bound to the profile, with the skill; removes both", async () => {
      const apps = make();
      expect((await apps.read("claude-code")).app).toEqual({ id: "claude-code", status: "absent", skill: "missing" });
      const added = await apps.add("claude-code", "absent");
      expect(added).toMatchObject({ ok: true, seq: 1, app: { status: "set-up", skill: "current" } });
      expect(log("claude")).toEqual([["mcp", "add-json", "--scope", "user", "terno", JSON.stringify({ type: "stdio", ...ours() })]]);
      expect(claudeJson().mcpServers!.terno).toEqual({ type: "stdio", ...ours() });
      expect(readFileSync(skill, "utf8")).toContain("v2");
      const removed = await apps.remove("claude-code", "set-up");
      expect(removed).toMatchObject({ ok: true, app: { status: "absent", skill: "missing" } });
      expect(log("claude").at(-1)).toEqual(["mcp", "remove", "terno", "--scope", "user"]);
      expect(existsSync(join(home, ".claude", "skills", "terno"))).toBe(false);
    });

    it("updates another copy's entry: remove, then add; a failed add puts the old one back exactly", async () => {
      const old = { type: "stdio", command: "/Old.app/bin/terno-mcp", args: [], env: {} };
      writeFileSync(join(home, ".claude.json"), JSON.stringify({ projects: { keep: 1 }, mcpServers: { terno: old } }));
      const apps = make();
      expect((await apps.read("claude-code")).app!.status).toBe("other");
      writeFileSync(join(home, "claude.fail-add"), "");
      expect(await apps.add("claude-code", "other")).toMatchObject({ ok: false, error: "failed", app: { status: "other" } });
      expect(claudeJson().mcpServers!.terno).toEqual(old);
      expect(log("claude").map((a) => a[1])).toEqual(["remove", "add-json", "add-json"]);
      expect(await apps.add("claude-code", "other")).toMatchObject({ ok: true, app: { status: "set-up" } });
      expect(claudeJson()).toMatchObject({ projects: { keep: 1 } });
    });

    it("someone else's server named terno is left alone", async () => {
      writeFileSync(join(home, ".claude.json"), JSON.stringify({ mcpServers: { terno: { command: "node", args: ["mine.js"] } } }));
      const apps = make();
      expect((await apps.read("claude-code")).app!.status).toBe("conflict");
      expect(await apps.add("claude-code", "conflict")).toMatchObject({ ok: false, error: "conflict" });
      expect(await apps.remove("claude-code", "conflict")).toMatchObject({ ok: false, error: "conflict" });
      expect(log("claude")).toEqual([]);
    });

    it("settings kept elsewhere (CLAUDE_CONFIG_DIR) or a file that can't be read: no change", async () => {
      expect((await make({}, { claudeConfigDir: "/elsewhere" }).read("claude-code")).app!.status).toBe("elsewhere");
      writeFileSync(join(home, ".claude.json"), "{ not json");
      const apps = make();
      expect((await apps.read("claude-code")).app!.status).toBe("unknown");
      expect(await apps.add("claude-code", "unknown")).toMatchObject({ ok: false, error: "unreadable" });
      expect(log("claude")).toEqual([]);
    });

    it("a status that changed since the row showed it is refused", async () => {
      const apps = make();
      expect(await apps.add("claude-code", "set-up")).toMatchObject({ ok: false, error: "changed", app: { status: "absent" } });
      expect(log("claude")).toEqual([]);
    });

    it("two clicks never interleave: the second finds the first done", async () => {
      const apps = make();
      const [a, b] = await Promise.all([apps.add("claude-code", "absent"), apps.add("claude-code", "absent")]);
      expect(a).toMatchObject({ ok: true, seq: 1 });
      expect(b).toMatchObject({ ok: false, error: "changed", seq: 2 });
      expect(log("claude").filter((a) => a[1] === "add-json")).toHaveLength(1);
    });

    it("a read waiting behind a change answers after it, with its number", async () => {
      const apps = make();
      const change = apps.add("claude-code", "absent");
      const read = apps.read("claude-code");
      expect(await change).toMatchObject({ seq: 1 });
      expect(await read).toMatchObject({ seq: 1, app: { status: "set-up" } });
    });

    it("a missing bridge is said, and nothing is written", async () => {
      rmSync(join(bundle, "bin", "terno-mcp"));
      expect(await make().add("claude-code", "absent")).toMatchObject({ ok: false, error: "bridge-missing" });
      expect(log("claude")).toEqual([]);
    });
  });

  describe("the skill", () => {
    beforeEach(() => void installFakeAgentClis(home, node, ["claude"]));
    const hash = (t: string) => createHash("sha256").update(t).digest("hex");

    it("the user's own file is kept, and Add skill says so", async () => {
      mkdirSync(join(home, ".claude", "skills", "terno"), { recursive: true });
      writeFileSync(skill, "mine");
      const apps = make();
      expect(await apps.add("claude-code", "absent")).toMatchObject({ ok: true, app: { status: "set-up", skill: "user" } });
      expect(await apps.addSkill()).toMatchObject({ ok: false, error: "conflict" });
      expect(await apps.remove("claude-code", "set-up")).toMatchObject({ ok: true });
      expect(readFileSync(skill, "utf8")).toBe("mine");
    });

    it("an older one Terno wrote is ours: brought up to date at launch, removed with the entry", async () => {
      // the record holds v1's hash and the file is v1, as after a crash between the two writes of a later version
      mkdirSync(profile, { recursive: true });
      writeFileSync(join(profile, "agent-apps.json"), JSON.stringify({ skillHashes: [hash("v1")] }));
      mkdirSync(join(home, ".claude", "skills", "terno"), { recursive: true });
      writeFileSync(skill, "v1");
      const apps = make();
      expect((await apps.read("claude-code")).app!.skill).toBe("old");
      await apps.refreshSkill();
      expect(readFileSync(skill, "utf8")).toContain("v2");
      expect((JSON.parse(readFileSync(join(profile, "agent-apps.json"), "utf8")) as { skillHashes: string[] }).skillHashes).toHaveLength(2);
    });

    it("no record: launch reads nothing and writes nothing", async () => {
      mkdirSync(join(home, ".claude", "skills", "terno"), { recursive: true });
      writeFileSync(skill, "v1");
      await make().refreshSkill();
      expect(readFileSync(skill, "utf8")).toBe("v1");
    });

    it("a failed skill write leaves the entry and says so; Add skill puts it in later", async () => {
      mkdirSync(join(home, ".claude"), { recursive: true });
      writeFileSync(join(home, ".claude", "skills"), "a file where the folder goes");
      const apps = make();
      expect(await apps.add("claude-code", "absent")).toMatchObject({ ok: true, skillError: "failed", app: { status: "set-up", skill: "missing" } });
      rmSync(join(home, ".claude", "skills"));
      expect(await apps.addSkill()).toMatchObject({ ok: true, app: { skill: "current" } });
    });
  });

  describe("Codex", () => {
    beforeEach(() => void installFakeAgentClis(home, node, ["codex"]));

    it("adds through `codex mcp add terno --env … -- <command>` and removes through `codex mcp remove`", async () => {
      const apps = make();
      expect((await apps.read("codex")).app).toEqual({ id: "codex", status: "absent" });
      expect(await apps.add("codex", "absent")).toMatchObject({ ok: true, app: { status: "set-up" } });
      expect(log("codex").filter((a) => a[1] === "add")).toEqual([["mcp", "add", "terno", "--env", `TERNO_USER_DATA=${profile}`, "--", ours().command]]);
      expect(await apps.remove("codex", "set-up")).toMatchObject({ ok: true, app: { status: "absent" } });
      expect(log("codex").filter((a) => a[1] === "remove")).toEqual([["mcp", "remove", "terno"]]);
    });

    it("runs in the user's CODEX_HOME, as their own codex would", async () => {
      const codexHome = join(home, "elsewhere-codex");
      await make({}, { codexHome }).add("codex", "absent");
      expect(existsSync(join(codexHome, "servers.json"))).toBe(true);
    });

    it("a failed update puts the old command back; a list that fails is unknown, never absent", async () => {
      mkdirSync(join(home, ".codex"), { recursive: true });
      writeFileSync(join(home, ".codex", "servers.json"), JSON.stringify({ terno: { command: "/Old.app/bin/terno-mcp", args: [], env: { A: "1" } } }));
      const apps = make();
      expect((await apps.read("codex")).app!.status).toBe("other");
      writeFileSync(join(home, "codex.fail-add"), "");
      expect(await apps.add("codex", "other")).toMatchObject({ ok: false, error: "failed" });
      expect(JSON.parse(readFileSync(join(home, ".codex", "servers.json"), "utf8"))).toEqual({ terno: { command: "/Old.app/bin/terno-mcp", args: [], env: { A: "1" } } });
      writeFileSync(join(home, "codex.fail-list"), "");
      expect((await apps.read("codex")).app!.status).toBe("unknown");
    });
  });

  describe("Claude Desktop", () => {
    beforeEach(() => void installFakeClaudeDesktop(home));

    it("creates the documented file (0600) when there is none, and removes only Terno's key", async () => {
      const apps = make();
      expect((await apps.read("claude-desktop")).app!.status).toBe("absent");
      expect(await apps.add("claude-desktop", "absent")).toMatchObject({ ok: true, app: { status: "set-up" } });
      expect(JSON.parse(readFileSync(desktop, "utf8"))).toEqual({ mcpServers: { terno: ours() } });
      expect(statSync(desktop).mode & 0o777).toBe(0o600);
      expect(await apps.remove("claude-desktop", "set-up")).toMatchObject({ ok: true, app: { status: "absent" } });
      expect(JSON.parse(readFileSync(desktop, "utf8"))).toEqual({ mcpServers: {} });
    });

    it("keeps every other key and the file's mode", async () => {
      mkdirSync(join(desktop, ".."), { recursive: true });
      writeFileSync(desktop, JSON.stringify({ globalShortcut: "x", mcpServers: { other: { command: "o" } } }));
      chmodSync(desktop, 0o640);
      await make().add("claude-desktop", "absent");
      expect(JSON.parse(readFileSync(desktop, "utf8"))).toEqual({ globalShortcut: "x", mcpServers: { other: { command: "o" }, terno: ours() } });
      expect(statSync(desktop).mode & 0o777).toBe(0o640);
    });

    it("never writes a file it can't read as an object, nor through a symlink", async () => {
      mkdirSync(join(desktop, ".."), { recursive: true });
      for (const bad of ["{ broken", "[]", JSON.stringify({ mcpServers: [] })]) {
        writeFileSync(desktop, bad);
        const apps = make();
        expect((await apps.read("claude-desktop")).app!.status).toBe("unknown");
        expect(await apps.add("claude-desktop", "unknown")).toMatchObject({ ok: false, error: "unreadable" });
        expect(readFileSync(desktop, "utf8")).toBe(bad);
      }
      rmSync(desktop);
      writeFileSync(join(home, "real.json"), "{}");
      symlinkSync(join(home, "real.json"), desktop);
      expect((await make().read("claude-desktop")).app!.status).toBe("elsewhere");
      expect(lstatSync(desktop).isSymbolicLink()).toBe(true);
    });
  });
});
