/**
 * Plan 330: stand-ins for `claude` and `codex` in a test's home, acting on JSON files there the way the real CLIs
 * act on theirs (the documented subcommands only), each call logged as one JSON line. Shared by the unit tests and
 * the packaged smoke (`TERNO_AGENT_APPS_HOME`).
 */
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const CLAUDE = String.raw`
const fs = require("fs"), path = require("path");
const home = process.env.HOME, file = path.join(home, ".claude.json"), argv = process.argv.slice(2);
fs.appendFileSync(path.join(home, "claude.log"), JSON.stringify(argv) + "\n");
const read = () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {});
const write = (d) => fs.writeFileSync(file, JSON.stringify(d, null, 2));
const fail = (name) => { const f = path.join(home, name); if (fs.existsSync(f)) { fs.rmSync(f); process.exit(1); } };
if (argv[0] !== "mcp") process.exit(2);
if (argv[1] === "add-json") {
  fail("claude.fail-add");
  const scope = argv[argv.indexOf("--scope") + 1], rest = argv.slice(2).filter((a, i, all) => a !== "--scope" && all[i - 1] !== "--scope");
  if (scope !== "user") process.exit(3);
  const [name, json] = rest, d = read();
  d.mcpServers = d.mcpServers || {};
  if (d.mcpServers[name]) { process.stderr.write("MCP server " + name + " already exists in user config\n"); process.exit(1); }
  d.mcpServers[name] = JSON.parse(json);
  write(d);
} else if (argv[1] === "remove") {
  fail("claude.fail-remove");
  const name = argv[2], d = read();
  if (!d.mcpServers || !d.mcpServers[name]) process.exit(1);
  delete d.mcpServers[name];
  write(d);
} else process.exit(2);
`;

const CODEX = String.raw`
const fs = require("fs"), path = require("path");
const home = process.env.HOME, file = path.join(process.env.CODEX_HOME || path.join(home, ".codex"), "servers.json"), argv = process.argv.slice(2);
fs.appendFileSync(path.join(home, "codex.log"), JSON.stringify(argv) + "\n");
const read = () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {});
const write = (d) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(d)); };
const fail = (name) => { const f = path.join(home, name); if (fs.existsSync(f)) { fs.rmSync(f); process.exit(1); } };
if (argv[0] !== "mcp") process.exit(2);
if (argv[1] === "list") {
  fail("codex.fail-list");
  if (fs.existsSync(path.join(home, "codex.hang"))) setTimeout(() => {}, 60000);
  else process.stdout.write(JSON.stringify(Object.entries(read()).map(([name, s]) => ({ name, enabled: s.enabled !== false, transport: { type: "stdio", command: s.command, args: s.args, env: s.env } }))));
} else if (argv[1] === "add") {
  fail("codex.fail-add");
  const name = argv[2], dash = argv.indexOf("--"), env = {};
  for (let i = 3; i < dash; i++) if (argv[i] === "--env") { const [k, ...v] = argv[++i].split("="); env[k] = v.join("="); }
  const d = read();
  d[name] = { command: argv[dash + 1], args: argv.slice(dash + 2), env };
  write(d);
} else if (argv[1] === "remove") {
  const d = read();
  if (!d[argv[2]]) process.exit(1);
  delete d[argv[2]];
  write(d);
} else process.exit(2);
`;

/** Writes `bin/claude` and `bin/codex` (run by `node`, the absolute path given) into `home`; returns the bin folder. */
export function installFakeAgentClis(home: string, node: string, which: ("claude" | "codex")[] = ["claude", "codex"]): string {
  const bin = join(home, "bin");
  mkdirSync(bin, { recursive: true });
  for (const name of which) {
    // a shell wrapper: node's path may hold a space, which a #! line can't
    const script = join(bin, `.${name}.cjs`);
    writeFileSync(script, name === "claude" ? CLAUDE : CODEX);
    const file = join(bin, name);
    writeFileSync(file, `#!/bin/sh\nexec "${node}" "${script}" "$@"\n`);
    chmodSync(file, 0o755);
  }
  return bin;
}

/** Claude Desktop "installed" for a test: an empty Claude.app under `home/Applications`. */
export function installFakeClaudeDesktop(home: string): string {
  const apps = join(home, "Applications");
  mkdirSync(join(apps, "Claude.app"), { recursive: true });
  return apps;
}
