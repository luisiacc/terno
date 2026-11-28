# Agents (MCP and Skill)

Terno ships an MCP server so **Claude Code** and **Codex** get one access point to all your email.

## Setup

With Terno running:

```bash
claude mcp add terno -- /Applications/Terno.app/Contents/Resources/bin/terno-mcp
```

For Codex, add this to `~/.codex/config.toml`:

```toml
[mcp_servers.terno]
command = "/Applications/Terno.app/Contents/Resources/bin/terno-mcp"
```

## Tools

Read (every level): `list_accounts` (accounts, categories, the user's time and zone), `needs_you` (what What matters and the follow-ups track: plan 299), `search_emails` and `list_threads` (pages by cursor, quick filters, notes on how a query was read), `get_thread` (up to 10 conversations, quoted history left out), `get_attachment`, `wait_for_new_mail` (5–45 s, plan 191), `list_filters`, `list_drafts`.

**Read and organize**: `update_threads`, `categorize`, `undo` (only the session's own actions), `create_draft`, `update_draft` and `delete_draft` (only the session's own drafts, untouched by the user), `create_filter` (a dry run needs only read) and `apply_filter`.

**Read, organize and send**: `send_email`, which names the user's words that asked for it and adds the account's signature.

Agents are allowed by default at **Read only**; the level is chosen in Settings → Agents (where "Change token" also cuts off every connected agent). Agents never unsubscribe (plan 96: only the user's click): `get_thread` says where the conversation's Unsubscribe is. Plan 299 has how this surface came from an evaluation with Claude Code and Codex.

## How it runs (plan 293)

The MCP server runs inside Terno (its backend process). `terno-mcp` is a small native program (`apps/desktop/native/terno-mcp.c`, compiled at packaging and signed with the app) that only carries the agent's stdio to Terno's agent socket after the per-start token from the profile's 0600 token file. No Node and no Electron run for it. While Terno is closed (or agents are off), it answers `initialize` and `tools/list` itself and every tool call says to open Terno; the next call after Terno opens works.

[`packages/mcp/SKILL.md`](../packages/mcp/SKILL.md) teaches Claude Code the search syntax and etiquette.
