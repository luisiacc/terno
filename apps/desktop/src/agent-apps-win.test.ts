import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cmdArgument, cmdLine, envGet, findOnWindowsPath, mergePaths, parseRegPath, spawnsDirectly, system32, windowsPath } from "./agent-apps-win";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("plan 365: Windows' environment", () => {
  it("envGet finds a variable whatever the case of its name (Path, PATH, PathExt)", () => {
    expect(envGet({ Path: "C:\\a" }, "PATH")).toBe("C:\\a");
    expect(envGet({ PATH: "C:\\b" }, "Path")).toBe("C:\\b");
    expect(envGet({ pathext: ".EXE" }, "PATHEXT")).toBe(".EXE");
    expect(envGet({ Path: "x" }, "SystemRoot")).toBeUndefined();
  });

  it("system tools are named by their own path under SystemRoot, never through PATH", () => {
    expect(system32({ SystemRoot: "D:\\Win" }, "reg.exe")).toBe("D:\\Win\\System32\\reg.exe");
    expect(system32({ systemroot: "D:\\Win" }, "cmd.exe")).toBe("D:\\Win\\System32\\cmd.exe");
    expect(system32({}, "taskkill.exe")).toBe("C:\\Windows\\System32\\taskkill.exe");
  });

  it("parseRegPath reads REG_EXPAND_SZ and REG_SZ, expands %VARS% from the environment and keeps unknown ones", () => {
    const env = { USERPROFILE: "C:\\Users\\me" };
    const expand = "\r\nHKEY_CURRENT_USER\\Environment\r\n    Path    REG_EXPAND_SZ    %USERPROFILE%\\bin;%NOPE%\\x;C:\\Tools\r\n\r\n";
    expect(parseRegPath(expand, env)).toBe("C:\\Users\\me\\bin;%NOPE%\\x;C:\\Tools");
    expect(parseRegPath("HKEY_LOCAL_MACHINE\\x\n    Path    REG_SZ    C:\\Windows;C:\\Windows\\System32\n", {})).toBe("C:\\Windows;C:\\Windows\\System32");
    // the variable's name is matched like Windows does
    expect(parseRegPath("    Path    REG_EXPAND_SZ    %userprofile%\\bin\n", env)).toBe("C:\\Users\\me\\bin");
    // other values, other types and no answer at all
    expect(parseRegPath("    TEMP    REG_EXPAND_SZ    C:\\t\n", env)).toBeNull();
    expect(parseRegPath("    Path    REG_DWORD    0x1\n", env)).toBeNull();
    expect(parseRegPath("", env)).toBeNull();
  });

  it("mergePaths keeps the order, each folder once (case-insensitive) and no blanks", () => {
    expect(mergePaths("C:\\a;C:\\b;;", null, "c:\\A; C:\\c ;C:\\B", undefined, "")).toBe("C:\\a;C:\\b;C:\\c");
    expect(mergePaths()).toBe("");
  });

  it("windowsPath is the app's PATH, then the user's, then the machine's from the registry, via reg.exe's own path", async () => {
    const env = { SystemRoot: "C:\\Windows", Path: "C:\\app;C:\\Shared", USERPROFILE: "C:\\Users\\me" };
    const run = vi.fn(async (_exe: string, args: string[]) =>
      args[1] === "HKCU\\Environment"
        ? "HKEY_CURRENT_USER\\Environment\r\n    Path    REG_EXPAND_SZ    %USERPROFILE%\\AppData\\npm;c:\\shared\r\n"
        : "HKEY_LOCAL_MACHINE\\SYSTEM\\x\r\n    Path    REG_EXPAND_SZ    C:\\Windows\\system32;C:\\APP\r\n",
    );
    expect(await windowsPath(env, run)).toBe("C:\\app;C:\\Shared;C:\\Users\\me\\AppData\\npm;C:\\Windows\\system32");
    expect(run).toHaveBeenCalledTimes(2);
    for (const [exe, args] of run.mock.calls) {
      expect(exe).toBe("C:\\Windows\\System32\\reg.exe");
      expect(args.slice(0, 1)).toEqual(["query"]);
      expect(args.slice(2)).toEqual(["/v", "Path"]);
    }
    expect(run.mock.calls.map(([, a]) => a[1])).toEqual(["HKCU\\Environment", "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment"]);
  });

  it("windowsPath keeps the app's PATH when the registry says nothing (reg.exe failed)", async () => {
    expect(await windowsPath({ Path: "C:\\app" }, async () => "")).toBe("C:\\app");
  });
});

describe("plan 365: finding a command on a Windows PATH", () => {
  function tree() {
    const root = mkdtempSync(join(tmpdir(), "terno-winpath-"));
    dirs.push(root);
    const bin = join(root, "bin");
    mkdirSync(bin);
    return { root, bin };
  }

  it("takes the first extension of PATHEXT that exists: codex.exe before codex.cmd, or the other way round", async () => {
    const { bin } = tree();
    writeFileSync(join(bin, "codex.cmd"), "");
    writeFileSync(join(bin, "codex.exe"), "");
    expect(await findOnWindowsPath("codex", bin, ".COM;.EXE;.BAT;.CMD")).toBe(join(bin, "codex.exe"));
    expect(await findOnWindowsPath("codex", bin, ".CMD;.EXE")).toBe(join(bin, "codex.cmd"));
    // PATHEXT unset: the usual list
    expect(await findOnWindowsPath("codex", bin, undefined)).toBe(join(bin, "codex.exe"));
  });

  it("walks the folders in order, unquotes a quoted one, and returns null when it's nowhere", async () => {
    const { root, bin } = tree();
    const other = join(root, "other");
    mkdirSync(other);
    writeFileSync(join(other, "claude.cmd"), "");
    expect(await findOnWindowsPath("claude", `${bin};"${other}"`, ".CMD")).toBe(join(other, "claude.cmd"));
    expect(await findOnWindowsPath("claude", `${bin};`, ".CMD")).toBeNull();
    expect(await findOnWindowsPath("claude", "", ".CMD")).toBeNull();
  });

  it("never looks in a relative folder (it would search wherever the app happens to be), nor takes a folder named like a command", async () => {
    const { bin } = tree();
    writeFileSync(join(bin, "codex.exe"), "");
    mkdirSync(join(bin, "claude.exe"));
    const rel = relative(process.cwd(), bin);
    expect(rel).not.toMatch(/^\//);
    expect(await findOnWindowsPath("codex", rel, ".EXE")).toBeNull();
    expect(await findOnWindowsPath("claude", bin, ".EXE")).toBeNull();
  });

  it("ignores PATHEXT entries that aren't extensions", async () => {
    const { bin } = tree();
    writeFileSync(join(bin, "codex.exe"), "");
    expect(await findOnWindowsPath("codex", bin, "exe;..\\x;.EXE")).toBe(join(bin, "codex.exe"));
  });

  it("a .exe or .com is spawned directly; a .cmd or .bat goes through cmd.exe", () => {
    for (const f of ["C:\\a\\codex.exe", "C:\\a\\CODEX.EXE", "C:\\a\\x.com"]) expect(spawnsDirectly(f), f).toBe(true);
    for (const f of ["C:\\a\\codex.cmd", "C:\\a\\x.BAT", "C:\\a\\codex"]) expect(spawnsDirectly(f), f).toBe(false);
  });
});

describe("plan 365: arguments for cmd.exe (cross-spawn's escaping)", () => {
  it("quotes a plain argument, escaping the quotes' own carets for cmd", () => {
    expect(cmdArgument("mcp", false)).toBe('^"mcp^"');
  });

  it("a path with a space: each cmd metacharacter gets a caret, twice when a shim re-reads it", () => {
    expect(cmdArgument("C:\\Program Files\\x", false)).toBe('^"C:\\Program^ Files\\x^"');
    expect(cmdArgument("C:\\Program Files\\x", true)).toBe('^^^"C:\\Program^^^ Files\\x^^^"');
  });

  it("a trailing backslash is doubled so it can't escape the closing quote", () => {
    expect(cmdArgument("C:\\dir\\", false)).toBe('^"C:\\dir\\\\^"');
  });

  it("an embedded quote is backslash-escaped (and backslashes before it doubled)", () => {
    expect(cmdArgument('say "hi"', false)).toBe('^"say^ \\^"hi\\^"^"');
    expect(cmdArgument('a\\"b', false)).toBe('^"a\\\\\\^"b^"');
  });

  it("cmd's own operators can't escape: & | < > % ^ ! ( ) are all caret-escaped", () => {
    const out = cmdArgument("a&b|c<d>e%f^g!h(i)", false);
    for (const c of "&|<>%^!()") expect(out, c).toContain(`^${c}`);
    // not one metacharacter stands bare
    expect(out.replace(/\^./g, "")).not.toMatch(/[&|<>%!()]/);
  });

  it("cmdLine runs the file with /d /s /c and wraps the whole command in quotes (the /s rule)", () => {
    const line = cmdLine("C:\\Tools\\codex.cmd", ["mcp", "list"]);
    expect(line.slice(0, 3)).toEqual(["/d", "/s", "/c"]);
    expect(line).toHaveLength(4);
    expect(line[3]).toBe('"C:\\Tools\\codex.cmd ^^^"mcp^^^" ^^^"list^^^""');
    expect(line[3]!.startsWith('"')).toBe(true);
    expect(line[3]!.endsWith('"')).toBe(true);
  });

  it("the shim's own path is escaped too, a space and a parenthesis included (they break cmd's IF blocks: t3code #45513)", () => {
    expect(cmdLine("C:\\Program Files (x86)\\n\\codex.cmd", [])[3]).toBe('"C:\\Program^ Files^ ^(x86^)\\n\\codex.cmd"');
  });
});
