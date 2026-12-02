# Plan 330: connect an agent app in one click

- **Status:** built. The sections after "Design" (the Codex revisions, what changed while building, both review rounds) override it where they differ.
- **Builds on:** plan 183 (Allow agents), plan 293 (`terno-mcp`, the native bridge), plan 299 (the MCP surface and its skill), plan 313 (a desktop-only Settings row over a main module, guarded to the user's own profile).

## The request (verbatim)

The owner, after a competitor scan found an email client whose Settings add its MCP server to Claude, Codex and Cursor with an Add button ("No setup files, no Terminal"):

> lets do the on click mcp.

## What exists

- **Settings → Agents** (`apps/web/src/components/settings/agents-tab.tsx`): the Allow agents switch, the access level, the token, and a Connect group of copy blocks. Claude Code gets `claude mcp add terno -- "<path>"`, Codex a `[mcp_servers.terno]` TOML snippet "in ~/.codex/config.toml", Other apps a generic `mcpServers` JSON, and the skill an `mkdir … && cp …` command. Connecting means opening a terminal or a config file.
- **`terno-mcp`** (`apps/desktop/native/terno-mcp.c`): it takes no arguments. Without `TERNO_USER_DATA`, `TERNO_SOCKET` or `TERNO_TOKEN_FILE`, it reaches the **default profile** (`~/Library/Application Support/Terno`, or `$XDG_CONFIG_HOME/Terno` / `~/.config/Terno` on Linux). An entry written for a demo, a test build or a scripted profile would send the user's agents to their real mailbox, or to nothing.
- **`terno:agent-info`** (main): `{ mcpCommand, socketPath, skillPath }`, from `resourcesDir()` (the bundle's `Resources/bin/terno-mcp` and `Resources/mcp/SKILL.md`).
- **Plan 313's model:** `DefaultMail` is a main module over an injected host. `canBeDefault` requires packaged, not the demo, not a test build and not an explicit profile. A `trusted(e)` IPC handle and a preload object serve it, and a renderer row is tested against a stand-in bridge.

## What each app documents (read 2026-12-02)

Terno builds only on what the apps document ([no undocumented behaviour](../../AGENTS.md)).

| App | Write | Read state | Picks it up |
|---|---|---|---|
| **Claude Code** | `claude mcp add --scope user terno -- <path>`; `claude mcp remove terno --scope user` (code.claude.com/docs/en/mcp) | user scope lives in `~/.claude.json`, `mcpServers.<name>` (same page, scope table) | next session |
| **Claude Code skill** | `~/.claude/skills/<name>/SKILL.md` (code.claude.com/docs/en/skills) | the file | live, within the session |
| **Codex** (CLI, IDE extension and ChatGPT desktop app share one config) | `codex mcp add terno -- <path>`; `codex mcp remove terno` (learn.chatgpt.com/docs/extend/mcp, `codex mcp --help`) | `codex mcp get terno --json` | the desktop app and the IDE extension need a restart |
| **Claude Desktop** | `mcpServers.<name>: { command, args }` in `~/Library/Application Support/Claude/claude_desktop_config.json` (`~/.config/Claude/…` on Linux), absolute paths (modelcontextprotocol.io/docs/develop/connect-local-servers) | the same file | "completely quit Claude Desktop and restart it" |

**Not in this plan:**
- **Cursor:** its docs URL now redirects to another product's site, so no current documentation could be read.
- **VS Code:** `code --add-mcp` writes a location its own docs now steer new setups away from.
- **Desktop Extensions (`.mcpb`):** the spec doesn't say whether a manifest may point at an installed binary outside the bundle.

All three keep the copy-by-hand blocks.

## Design

### 1. `AgentApps` (desktop main, `apps/desktop/src/agent-apps.ts`)

One module over an injected host (`home`, `platform`, `env`, `readFile`, `writeFile`/`rename`, `execFile`, `mcpCommand`, `skillSource`, `statePath`), with no Electron import, so it's tested with temp directories and fake executables.

```ts
type AgentAppId = "claude-code" | "codex" | "claude-desktop";
type AgentAppStatus =
  | "connected"     // our entry, with this copy's command
  | "other"         // an entry named terno with another command (an older or moved copy): Connect updates it
  | "absent"        // installed, no entry
  | "missing";      // not found on this computer: the row isn't shown
interface AgentAppState { id: AgentAppId; status: AgentAppStatus; restart: boolean /* the app must restart to see a change */ }
interface AgentAppsState { can: boolean; apps: AgentAppState[] }
```

- **`can`** (`canConnectAgents(host)`): `darwin` or `linux`, packaged, not the demo, not a test build, not an explicit profile (`TERNO_USER_DATA`, `TERNO_TEST_APP_DATA`). These are plan 313's grounds, because the entry has no profile in it and reaches the default one. With `can` false the page shows only the copy blocks, as today.
- **Finding a CLI:** a GUI app doesn't inherit the shell's `PATH`, and Node managers (fnm, nvm, Volta) and `~/.local/bin` live there. Main reads the login shell's `PATH` once per run, the way editors do: `$SHELL -ilc` (falling back to `/bin/zsh` on macOS and `/bin/sh` on Linux when `SHELL` isn't an absolute executable), printing `PATH` between two random markers, with stdin closed and a **5 s** bound. If the shell fails or times out, `process.env.PATH` plus `~/.local/bin`, `/opt/homebrew/bin` and `/usr/local/bin` are used. A binary is looked up by walking those directories (`access X_OK`), never through a shell. The CLI is then run with `execFile` (no shell), that `PATH` in its env (`codex` is a Node script), fixed arguments, a **20 s** bound and stdout/stderr capped at 64 KB. The `PATH` is cached for main's run once read; a miss is read again the next time Settings → Agents opens.
- **State per app:**
  - **Claude Code:** `missing` without a `claude` binary. Otherwise, `~/.claude.json` is read (at most 32 MB, else treated as unreadable) and `mcpServers.terno` is compared to `{ command: mcpCommand }` (`type` absent or `stdio`, no args). An unreadable or unparsable file is `absent`; Connect then goes through the CLI, which owns the file.
  - **Codex:** `missing` without a `codex` binary. Otherwise `codex mcp get terno --json`: a non-zero exit is `absent`; JSON whose stdio command equals `mcpCommand` with no args is `connected`; anything else is `other`.
  - **Claude Desktop:** `missing` unless `/Applications/Claude.app` or `~/Applications/Claude.app` (macOS) or the config's directory (Linux) exists. Otherwise the config is read: a missing file or no `mcpServers.terno` is `absent`, and the comparison follows Claude Code's.
  - The three are read in parallel; one failing never hides the others.
- **`connect(id)`** (it reads the state first):
  - **Claude Code:** on `other`, `claude mcp remove terno --scope user`, then `claude mcp add --scope user terno -- <mcpCommand>`. Then the skill (§2).
  - **Codex:** on `other`, `codex mcp remove terno`, then `codex mcp add terno -- <mcpCommand>`.
  - **Claude Desktop:** read, parse and change only `mcpServers.terno`, then write a temp file beside it and `rename` it in place. Every other key is kept, and the file is written back with two-space JSON indentation. A file that exists but doesn't parse is **never written**: the result says so (§3). A missing file is created with `{ "mcpServers": { "terno": … } }`.
  - **Then:** the state is read again and returned. Success means the new state is `connected`. A CLI's non-zero exit is an error carrying its first stderr line, cut at 200 characters.
- **`disconnect(id)`:** `claude mcp remove terno --scope user` and the skill (§2); `codex mcp remove terno`; Claude Desktop's key deleted the same careful way. Only an entry named `terno` is removed, and only from the user scope. A project's `.mcp.json` is the user's own.
- **One at a time:** calls queue on one promise chain, so two clicks never interleave two CLIs on one config.

### 2. The Claude Code skill

Connecting Claude Code also installs plan 299's skill. That's half of what "connect" means for it, and today it's a separate copy command.

- It's written to `~/.claude/skills/terno/SKILL.md` (temp file plus rename) only when that file is missing or is one Terno wrote. `agent-apps.json` in the profile keeps the SHA-256 of what Terno last wrote there. A file the user wrote, or changed since, is left alone, and the snack says so (§3).
- **Kept current:** after an update the bundle's skill may change. At launch, only when `agent-apps.json` records a skill, main compares once in the background (one small read). If the file still matches the recorded hash and differs from the bundle's, it's rewritten. No record means nothing is read.
- **Disconnect** removes the file, and its folder when empty, only when it still matches the record.

### 3. Settings → Agents (renderer)

The Connect group, when `can`:

- **One row per found app**, in the table's order: the app's name; a hint that is its state; one button.

  | State | Hint | Button |
  |---|---|---|
  | `connected` | Connected | **Disconnect** (outline) |
  | `absent` | Not connected | **Connect** (primary small) |
  | `other` | Connected to another copy of Terno | **Update** |

  While a call runs, its button is disabled and shows BoardUI's spinner. The row keeps its height.
- **When Allow agents is off,** Connect turns it on in the same step. The user asked for an agent to reach Terno, and a connected app that gets "open Terno and turn on Allow agents" would feel broken. The snack says so. Disconnect never turns it off.
- **Snacks** (en/es): "Claude Code can use Terno now." / "Quit and reopen Claude to use Terno." / "Restart Codex if it's open, and it can use Terno." Plus ", and Allow agents is on." when it was turned on. On disconnect: "{App} no longer uses Terno." Errors say what happened and what to do:
  - "Claude Code couldn't add Terno: {line}. You can add it by hand under Set up by hand."
  - "Claude's settings file couldn't be read, so Terno left it unchanged. Fix or remove it, then try again."
  - "Terno didn't replace your own Terno skill for Claude Code."
- **"Set up by hand"** (BoardUI disclosure, closed): today's copy blocks unchanged (Claude Code, Codex, Other apps, the skill). When `can` is false, or no app is found, the blocks show as now, without the disclosure.
- **Reading the state:** when the tab opens, and again when the window comes back to the front (the user may have run `claude mcp remove`), as the default-mail row does. Until the first answer, the rows aren't shown; the group keeps its height with one line in the hint's type: "Looking for agent apps…". No poll.
- The row's hint is its accessible description. The buttons are named "Connect Claude Code", "Disconnect Codex" and so on, and keyboard order is the rows' order.

### 4. IPC and preload

- `ipcMain.handle("terno:agent-apps", (e, action, id))` with `trusted(e)`. `action` is one of `state | connect | disconnect`, and `id` one of the three. Anything else returns null.
- Preload: `agentApps?: { state(), connect(id), disconnect(id) }`. `DesktopBridge` gains it, optional, as an older shell lacks it.
- The renderer's client store is `lib/agent-apps.ts`, like `lib/default-mail.ts`.

### 5. Docs and site

`docs/MCP.md` Setup leads with Settings → Agents → Connect, with the commands kept below for anything else. The site's agents section says "One click in Settings → Agents" and keeps the command as the by-hand way. Both in English and Spanish, following each one's copy rules.

## Tests

- **desktop unit** (`agent-apps.test.ts`), with a temp home and fake `claude` and `codex` executables (shell scripts that log their argv and emulate add, remove and get against a JSON file):
  - `can` by platform, packaged, demo, test build and both profile variables
  - PATH: the shell's markers parsed through noise around them; the timeout falls back; a binary found only in the shell's PATH
  - each app's four states, including a parse failure and an oversized `~/.claude.json`
  - connect and disconnect run exactly the documented arguments; `other` removes before adding
  - Claude Desktop keeps every other key, refuses a broken file untouched, creates a missing one, and writes by rename
  - the skill: written, not over a user's file, refreshed only when ours, removed only when ours
  - the queue serializes two connects
  - a CLI failure's message is cut
- **renderer component test** (`agent-apps-row.test.tsx`, beside `default-mail-row.test.tsx`):
  - hidden without the bridge or `can`
  - the three states' hints and buttons
  - Connect turns Allow agents on when off
  - spinner and disabled while running
  - focus re-reads the state
  - errors snack
  - "Set up by hand" holds the blocks
- **e2e** (`settings.spec.ts`): the web build has no bridge, so the existing copy-block assertion stays as is. No new spec.
- **packaged smoke** (extends `packaged.smoke.ts`, no new launch): a test build shows no Connect rows (`can` false), only the blocks.

## Perf and resources

- Nothing runs until Settings → Agents opens: one login-shell read per run, then at most two short CLI calls and two file reads per look. The launch-time skill check reads one file, and only for a user who connected Claude Code.
- No poll and no watcher; the read is repeated only on focus while the tab is open.
- Main's event loop never waits on a child: everything is async with bounds.

## Out of scope

Cursor, VS Code and Windsurf rows (until their docs can be read), `.mcpb` packaging, Windows (no build yet), project-scope entries, and running the agent apps for the user.

## Revisions after the Codex review

Codex's plan critique raised 11 points. Each is answered here, and these answers replace the sections above where they differ.

1. **The entry names its profile.** `terno-mcp` resolves its socket in the agent's process, where `XDG_CONFIG_HOME` (Linux) or a stray `TERNO_*` variable may differ from Terno's. Every entry Terno writes therefore carries `TERNO_USER_DATA=<this profile>` (`claude mcp add -e`, `codex mcp add --env`, Claude Desktop's `env`). It replaces the default profile in `terno-mcp`'s lookup (`HOME`, `XDG_CONFIG_HOME`). Only `TERNO_SOCKET` and `TERNO_TOKEN_FILE`, which only tests set, still come before it. No token is ever written. "Ours and current" means this command, no args, and exactly that env. Before writing, main checks that the bundled `terno-mcp` exists and is executable; if not, the row says "Terno's agent bridge is missing. Reinstall Terno." The profile guard (`can`) stays on every call.
2. **Allow agents stays the user's.** Add turns Allow agents on only when it's off, and says so with the level: "…, and Allow agents is on (Read only)." Updating or removing an entry never touches it. After turning it on, the row reads `agents.status` and says plainly when the socket didn't start (the existing `startFailed` text).
3. **Ownership before any change.** A `terno` entry whose command isn't a `terno-mcp` (a user's own server, a remote URL) is `conflict`. Its hint is "Another server named terno is set up here" and it has no button; it's left for by-hand setup. An entry that is a `terno-mcp` with another path or env is `other` and gets Update. The state is read again inside the queued call, right before writing, and a call that no longer matches what the row showed ends with "Changed elsewhere. Look again." Remove deletes only an entry that is a `terno-mcp`.
4. **No destructive gap.** Updating an entry means remove, then add. When the add fails, the entry read just before is put back exactly: `claude mcp add-json --scope user terno '<previous>'`, or `codex mcp add` with its previous command, args and env. A unit test makes the add fail after the remove.
5. **Writing Claude Desktop's file safely.** Before writing:
   - read at most 1 MB
   - `lstat`: a regular file only; a symlink or anything else is "set up by hand"
   - parse: the top level must be an object, and `mcpServers`, when present, an object
   - write the change to an exclusive temp file (`wx`) beside it, with the original's mode (0600 when new)
   - re-read the original just before the rename: if its bytes changed, the write is dropped and the result says "Changed elsewhere. Look again."

   Claude rewrites this file itself only from its own Settings, so the race window is that instant. The snack already asks to quit and reopen Claude.
6. **The login shell runs once, out of the way.** The shell's `PATH` (and `CODEX_HOME`, `CLAUDE_CONFIG_DIR`) is read lazily the first time Settings → Agents opens in a run, never on focus, and is cached for the run. The shell runs `-ilc` (fnm and nvm often live in interactive rc files) in its own process group, with stdin closed, output capped at 64 KB and a 5 s bound; the whole group is killed on timeout. Before and while it runs, the GUI `PATH` plus `~/.local/bin`, `/opt/homebrew/bin` and `/usr/local/bin` are tried. CLIs run by absolute path, with `cwd` = home and a small env: `PATH`, `HOME`, `USER`, `LANG`, `TMPDIR`, plus `CODEX_HOME` when the shell has it. Errors come back as codes, never the CLI's stderr: `not-found`, `timed-out`, `failed`, `unreadable`, `changed`, `bridge-missing`. Each has its own en/es text, and nothing a CLI prints is shown or logged.
7. **Read where the write goes.** Codex runs with `cwd` = home and the shell's `CODEX_HOME`, as the user's own `codex` would, so `get` and `add` see the same global config. An entry with `enabled = false` counts as `other`. For Claude Code, when the shell sets `CLAUDE_CONFIG_DIR`, the user-scope file's place isn't established by the docs Terno relies on: the row says "Claude Code keeps its settings elsewhere here. Set it up by hand." with no button. A read that times out or can't parse is `unknown` ("Terno couldn't check {App}."), never `absent`.
8. **One coordinator, newest answer wins.**
   - Main holds the queue. Reads and writes go through it, and a read already waiting is shared, not repeated.
   - The page asks for each app separately and paints each row when its answer comes, so a slow Codex never holds back Claude.
   - Every answer carries main's change number; the page drops any answer older than the newest it has.
   - After a write, main tells every window (`terno:agent-apps-changed`) and each reads again.
   - Tests: a slow read finishing after an Add, and a failed Add followed by a successful one.
9. **The skill on its own.**
   - Claude Code's row shows the skill's state too. When the entry is set up but the skill is missing or out of date, a second button, **Add skill**, puts it in.
   - Ownership is the set of hashes Terno has written (the last 20). Each is recorded before its file is renamed into place, so a crash between the two never makes Terno's own file look like the user's.
   - The launch-time refresh stays and goes through the same profile gate, queue and ownership check.
   - A test interrupts between the record and the file.
10. **Words for what happened.**
    - Buttons: **Add** / **Remove** / **Update** (the apps' own verbs), named for screen readers "Add Terno to Claude Code" and so on.
    - Hints: "Set up" / "Not set up" / "Set up for another copy of Terno".
    - Snacks:
      - "Terno is set up in Claude Code. Start a new session to use it."
      - "Terno is set up in Claude. Quit and reopen Claude to use it."
      - "Terno is set up in Codex. Restart Codex if it's open."
      - On remove: "Removed from {App}'s settings.", with the description "Sessions already open keep Terno until they end. Allow agents turns every agent off at once."
    - The by-hand Claude Code command gains `--scope user` and the `-e TERNO_USER_DATA=…` binding. Its paths are quoted for the shell and escaped for TOML.
11. **The enabled path in the packaged smoke.** A test-only seam, `TERNO_AGENT_APPS_HOME`, is honoured only in a test build or a dev run, never in a release. It gives the home and a `bin/` of fake `claude` and `codex` executables that act on JSON files there. It makes `can` true and binds entries to the test's profile. The existing packaged launch, with no new launch:
    - adds Claude Code and Claude Desktop through the page, preload and main
    - checks the arguments and the written file
    - runs the written command (`terno-mcp` with its env) and sees `initialize` answered by that test's Terno
    - removes Claude Code
    - sends a malformed action and gets null

    "A test build shows no rows without the seam" stays as its own check.

## Changed while building

- **Codex's state comes from `codex mcp list --json`**, not `codex mcp get terno --json`. `get` exits non-zero both for "no such server" and for a broken config, so it can't tell `absent` from `unknown`. `list` answers the whole list, or fails as a whole (`unknown`).
- **Claude Code is written with `claude mcp add-json --scope user terno '<json>'`.** `claude mcp add -e` takes several values, so the server's name would have to come before it. The JSON form is documented and has no such trap, and it's also how an update puts the old entry back.
- **The packaged smoke runs a release build**, and a release ignores `TERNO_AGENT_APPS_HOME` by design, so the enabled path can't run there. The smoke checks instead:
  - this run (demo, a test's profile) shows no one-click rows and main answers `can: false`
  - a bad app id or status is refused with null
  - the by-hand command is bound to the profile
  - `terno-mcp` started with only what an entry holds (`TERNO_USER_DATA`, a bare `PATH` and a foreign `HOME`) reaches this Terno

  The enabled path is covered against real executables by the unit tests (fake `claude` and `codex` acting on files) and through the page by `e2e/agent-apps.spec.ts` (a stand-in for main, light and dark, with axe).
- **The site keeps its terminal demo.** Its setup line is the real by-hand command. Turning it into "one click" is a copy change for the owner to choose.

## What Codex's code review changed

Eleven findings. Ten were fixed, each with a test that fails without the fix:

1. **A failed Codex update could lose the user's own settings.** The restore after a failed add brought back only the command, args and env. Any entry with settings of the user's own now reads as `conflict`, which is left for by hand, so an update only ever replaces a plain entry, which it can restore exactly. That covers Codex's allowed or blocked tools, timeouts, working folder and env-var names, and any key beyond `type/command/args/env/enabled` elsewhere.
2. **An Add in flight could turn Allow agents back on after the user turned it off.** The page counts the user's own moves of the switch. An Add turns Allow agents on only if the switch hasn't moved since the click, and only if it is still off when the Add returns.
3. **A change between the row's read and the write could hit another server.** Each write checks again what it is about to change, on the same snapshot it writes from:
   - Claude Desktop's file
   - Claude Code's entry before its remove
   - Codex's entry before its remove

   An entry that no longer reads as the row showed ends the call with "changed".
4. **Opening the tab could reach remote servers.** `codex mcp list` asks every remote MCP server set up in Codex about its sign-in. State now comes from `codex mcp get terno --json`, which reads only the config. A non-zero exit reads as `absent`; an Add that then fails says so.
5. **A remove could report success while the entry stayed.** This happens when it comes from a config the CLI doesn't edit. Every change now ends with a read, and it's a success only when the app reads `set-up` after an add or `absent` after a remove. Otherwise the error is `elsewhere`.
6. **A CLI could write after its timeout.** An npm launcher's native child could outlive the launcher. CLIs now run detached in their own process group, and the whole group is killed at the bound and again on exit.
7. **Remove deleted a skill the user had copied by hand.** That copy has the same text but was never recorded. Only a file whose hash Terno recorded is removed now.
8. **Fish broke the shell probe.** fish rejects `${VAR-}`. The probe is now `printf` and `env` between markers, which any shell runs. When the shell can't be read, the GUI's own `CODEX_HOME` and `CLAUDE_CONFIG_DIR` are kept.
9. **One queue for all three apps.** A Codex hanging for 20 seconds held back Claude Desktop. Each app now has its own queue.
10. **Search could land inside the closed disclosure.** "Other apps" now stands outside "Set up by hand", always visible. The disclosure holds only what the one-click rows stand for.

Not fixed: **11, a successful Add through Electron IPC in a packaged run.** The smoke's app is a release, which ignores the seam by design. A test build of its own would mean another packaging pass, and there's no harness that drives an unpackaged Electron. The preload's four calls and main's validation are each one line over a module the unit tests cover against real executables. The smoke checks main's refusals and an entry's bare env through the real IPC.

### A second, short round

Codex reviewed the fix commit alone and raised five points. Three were fixed with tests:

- **Codex isn't asked to update.** `codex mcp get --json` doesn't show every setting an entry can hold, such as `required` or per-tool approvals. An older Codex entry therefore reads "Set up for another copy of Terno. Change it by hand." and has no button. Codex now only ever adds where there is no entry, or removes Terno's own current one, so there's no rollback path left.
- **A failed `get` isn't read as "none" by default.** It counts as none only when Codex's documented config (`$CODEX_HOME/config.toml`, else `~/.codex/config.toml`) doesn't mention terno at all. Otherwise it's `unknown`, so a check after a remove can't confirm a removal it couldn't see.
- **Freshness is per app**, in main and on the page. A slow Codex read is no longer dropped because Claude Desktop changed in the meantime. The test is ordered by events, with no wall clock.

Left as known, being very rare:

- Another editor could replace `terno` in Claude Code's or Codex's config in the instant between Terno's check and the CLI's own remove. The CLIs have no conditional remove.
- Settings search could lose its focus on "Other apps" when detection finishes with no app found, because the row moves into the by-hand layout.
