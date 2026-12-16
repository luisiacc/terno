# Agents (MCP and Skill)

Terno ships an MCP server so **Claude Code** and **Codex** get one access point to all your email.

## Setup

**In one click** (plan 330): Settings → Agents → Connect lists Claude Code, Codex and Claude Desktop when they're on this computer, each with **Add**. Terno changes each app only the way that app documents: Claude Code through `claude mcp add-json --scope user` (and its skill in `~/.claude/skills/terno/`), Codex through `codex mcp add`, and Claude Desktop through `claude_desktop_config.json`. Each entry names Terno's profile (`TERNO_USER_DATA`) and never holds a token. **Update** fixes an entry left by another copy of Terno, and **Remove** takes Terno's entry out again. A server named `terno` that isn't Terno's is never touched.

**By hand** (any other app, or under "Set up by hand"):

```bash
claude mcp add --scope user terno -e TERNO_USER_DATA="$HOME/Library/Application Support/Terno" -- /Applications/Terno.app/Contents/Resources/bin/terno-mcp
```

For Codex, add this to `~/.codex/config.toml`:

```toml
[mcp_servers.terno]
command = "/Applications/Terno.app/Contents/Resources/bin/terno-mcp"

[mcp_servers.terno.env]
TERNO_USER_DATA = "/Users/you/Library/Application Support/Terno"
```

Without `TERNO_USER_DATA`, `terno-mcp` reaches the default profile (`~/Library/Application Support/Terno`, or `~/.config/Terno` on Linux).

## Tools

Read (every level): `list_accounts` (accounts, categories, the user's time and zone), `needs_you` (what What matters and the follow-ups track: plan 299), `search_emails` and `list_threads` (pages by cursor, quick filters, notes on how a query was read), `get_thread` (up to 10 conversations, quoted history left out), `get_attachment`, `wait_for_new_mail` (5–45 s, plan 191), `list_filters`, `list_drafts`; and, while the user has Calendar on (plan 475), `list_calendars`, `list_events` (each occurrence on its own, in the user's local time), `get_event`, `find_free_time` and `list_invitations` (one mail thread, including the organizer, current answer and revision).

**Read and organize**: `update_threads`, `categorize`, `undo` (only the session's own actions), `create_draft`, `update_draft` and `delete_draft` (only the session's own drafts, untouched by the user), `create_filter` (a dry run needs only read) and `apply_filter`; `create_event`, `update_event` and `delete_event` (a repeating event names its scope), which notify no one and go through the user's own Undo (`undo` with the `calendarUndoId`); an event's `guests` are kept with it, told nothing.

**Read, organize and send**: `send_email`, which names the user's words that asked for it and adds the account's signature; `send_invitations` (plan 475 stage 6), which tells an event's guests from its IMAP account's calendar (the invitation, an update after a change they'd see, or with `cancel` its cancellation and the event deleted). With Calendar on, `answer_invitation` accepts, tentatively accepts or declines an invitation in Mail. It needs the user’s explicit request and the revision from `list_invitations`. The organizer receives the answer by email or through the connected provider.

Agents are allowed by default at **Read only**; the level is chosen in Settings → Agents (where "Change token" also cuts off every connected agent). Agents never unsubscribe (plan 96: only the user's click): `get_thread` says where the conversation's Unsubscribe is. Plan 299 has how this surface came from an evaluation with Claude Code and Codex.

## How it runs (plan 293)

The MCP server runs inside Terno (its backend process). `terno-mcp` is a small native program (`apps/desktop/native/terno-mcp.c`, compiled at packaging and signed with the app) that only carries the agent's stdio to Terno's agent socket after the per-start token from the profile's 0600 token file. No Node and no Electron run for it. While Terno is closed (or agents are off), it answers `initialize` and `tools/list` itself and every tool call says to open Terno; the next call after Terno opens works.

[`packages/mcp/SKILL.md`](../packages/mcp/SKILL.md) teaches Claude Code the search syntax and etiquette.
