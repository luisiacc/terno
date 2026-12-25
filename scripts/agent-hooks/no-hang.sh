#!/bin/sh
# Runs for an agent's Bash calls with a `cat` or a `pgrep` in them (.claude/settings.json); only what could hang costs a Node.
IFS= read -r input
case $input in
  *"cat >"* | *"cat  "* | *"cat>"* | *"cat -"*">"* | *pgrep*) printf '%s' "$input" | node "${0%.sh}.mjs" ;;
esac
