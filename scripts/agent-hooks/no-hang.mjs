/**
 * Commands that can only end at the tool's timeout, 20 minutes later, told to the agent before they run
 * (.claude/settings.json). Two, both from this repo's own sessions:
 *
 * - `cat > file` with nothing to read: an agent's shell has an open stdin nobody writes to.
 * - a loop that waits for `pgrep -f "text"` to find nothing: it finds every other shell waiting on the same text (an
 *   earlier wait that timed out goes on in the background), and each waits for the other.
 */
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** the command without its heredocs, comments and what its quotes hold (kept aside): that's data, not commands */
function parse(command) {
  const lines = [];
  let ends = [];
  for (const line of command.split("\n")) {
    if (ends.length) {
      if (line.replace(/^\t+/, "") === ends[0]) ends.shift();
      continue;
    }
    lines.push(line);
    ends = [...line.matchAll(/(?<!<)<<-?\s*(["']?)([A-Za-z_]\w*)\1/g)].map((m) => m[2]);
  }
  const quoted = [];
  const text = lines.join("\n").replace(/\\\n/g, " ")
    .replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, (q) => `Q${quoted.push(q.slice(1, -1)) - 1}Q`)
    .replace(/\$\{[^{}]*\}/g, "V")
    .replace(/(^|\s)#.*/g, "$1");
  return { text, unquote: (word) => word.replace(/Q(\d+)Q/g, (_, i) => quoted[i]) };
}

/** @param {string} command @returns {string | null} what would hang, and what to write instead */
export function hang(command) {
  const { text, unquote } = parse(command);
  // each `cat`, with the operator before it
  for (const [, before, words] of text.matchAll(/(^|\|\||&&|[;|&\n(){}]|\b(?:do|then|else)\b)[ \t]*(cat\b(?:&?>&?|[^;|&\n(){}])*)/g)) {
    if (before === "|" || words.includes("<")) continue;
    const args = words.replace(/\d*&?>>?&?\s*\S+/g, " ").trim().split(/\s+/).slice(1).filter((word) => !word.startsWith("-"));
    if (words.includes(">") && args.length === 0) return `\`${unquote(words.trim())}\` has nothing to read, so it waits on stdin until the timeout. To empty or create a file use \`: > file\`; to write one, a heredoc.`;
  }
  for (const [, word, pattern, rest] of text.matchAll(/\b(until\s+!|while)\s+pgrep\s+(?:-\w+\s+)*-\w*f\w*\s+(\S+)([^\n]*?)(?=;|\n|$)/g)) {
    // [c]odex and ^node don't find a shell that only mentions them; `|| [ $((++i)) -gt 40 ]` gives up by itself
    const own = /\[|^\^/.test(unquote(pattern));
    const bounded = rest.includes(word === "while" ? "&&" : "||");
    if (!own && !bounded) return `This loop also finds every other shell waiting on "${unquote(pattern)}", and they wait for each other. Start the work with run_in_background and be told when it ends, or keep its PID (\`cmd & pid=$!\`) and loop on \`kill -0 $pid\`.`;
  }
  return null;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  let why = null;
  try {
    why = hang(JSON.parse(input).tool_input.command);
  } catch {
    // not a call this understands: never in its way
  }
  if (why) {
    console.error(why);
    process.exitCode = 2; // refuses the call and hands stderr to the agent
  }
}
