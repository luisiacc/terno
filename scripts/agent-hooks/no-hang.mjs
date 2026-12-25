/**
 * Commands that can only end at the tool's timeout, 20 minutes later, told to the agent before they run
 * (.claude/settings.json). Two, both from this repo's own sessions:
 *
 * - `cat > file` with nothing to read: an agent's shell has an open stdin nobody writes to.
 * - a loop that waits for `pgrep -f "text"` to find nothing: it finds every other shell waiting on the same text (an
 *   earlier wait that timed out goes on in the background), and each waits for the other.
 */

/** the command without what its heredocs and quotes hold: that's data, not commands */
function bare(command) {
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
  return lines.join("\n").replace(/\\\n/g, " ").replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, "Q");
}

/** @param {string} command @returns {string | null} what would hang, and what to write instead */
export function hang(command) {
  const text = bare(command);
  // each simple command, with the operator before it
  for (const [, before, words] of text.matchAll(/(^|\|\||&&|[;|&\n(){}]|\b(?:do|then|else)\b)[ \t]*(cat\b(?:&?>&?|[^;|&\n(){}])*)/g)) {
    if (before === "|" || words.includes("<")) continue;
    const args = words.replace(/\d*&?>>?&?\s*\S+/g, " ").trim().split(/\s+/).slice(1).filter((word) => !word.startsWith("-"));
    if (words.includes(">") && args.length === 0) return `\`${words.trim()}\` has nothing to read, so it waits on stdin until the timeout. To empty or create a file use \`: > file\`; to write one, a heredoc.`;
  }
  // the pattern may sit in quotes, so this one reads the loop's head as written
  const loop = /\b(?:until\s+!|while)\s+pgrep\s+(?:-\w+\s+)*-\w*f\w*\s+("[^"]*"|'[^']*'|\S+)/.exec(command);
  if (loop && /\b(?:until\s+!|while)\s+pgrep\b/.test(text) && !loop[1].includes("[")) {
    return `This loop also finds every other shell waiting on ${loop[1]}, and they wait for each other. Start the work with run_in_background and be told when it ends, or keep its PID (\`cmd & pid=$!\`) and loop on \`kill -0 $pid\`.`;
  }
  return null;
}

if (import.meta.main) {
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
