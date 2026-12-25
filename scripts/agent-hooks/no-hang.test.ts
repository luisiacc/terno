import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { hang } from "./no-hang.mjs";

describe("commands that would hang an agent's shell", () => {
  it.each([
    "cat > /tmp/x.ts 2>/dev/null; mkdir -p a && cat > a/x.ts <<'EOF'\nimport x\nEOF",
    "cat > out.txt",
    "cd a && cat >out.txt && ls",
    "cat >> log 2>&1; echo done",
    "(cat > x)",
    "cat -n > x",
    "cat   > x",
    "cat > x # empty it",
    "cat > ${TMPDIR}/x; ls",
    "cat <<'EOF' > a\ntext\nEOF\ncat > b; ls",
  ])("a cat with nothing to read: %s", (command) => expect(hang(command)).toMatch(/nothing to read/));

  it.each([
    'until ! pgrep -f "scripts/test-all.mjs" >/dev/null; do sleep 20; done; tail log',
    "while pgrep -f 'codex exec' >/dev/null; do sleep 5; done",
    "until ! pgrep -lf codex; do sleep 1; done",
    "while pgrep -f '[c]odex' >/dev/null; do sleep 1; done; while pgrep -f vite >/dev/null; do sleep 1; done",
    'until ! pgrep -f "x" >/dev/null && [ -s out ]; do sleep 1; done',
  ])("a wait that finds the other waits: %s", (command) => expect(hang(command)).toMatch(/kill -0/));

  it.each([
    "cat > a.ts <<'EOF'\nimport x\nEOF",
    "cat <<EOF > a.ts\nx\nEOF",
    "cat > a <<-EOF\n\tx\n\tEOF\nls",
    "echo hi | cat > a",
    "cat > a < b",
    "cat a b > c",
    "cat -n a > c",
    "cat a",
    "cat <<< hi > a",
    // what a heredoc or a string holds isn't run here
    "cat > run.sh <<'EOF'\ncat > x\nwhile pgrep -f y; do sleep 1; done\nEOF",
    "echo 'cat > x'",
    'git commit -m "no more cat > file; ls"',
    'pgrep -f "vite" | head -1',
    'until ! pgrep -f "[c]odex exec" >/dev/null; do sleep 5; done',
    "cat > ${TMPDIR}/run.sh <<'EOF'\nx\nEOF",
    "while pgrep -f '^node scripts/test-all'; do sleep 1; done",
    'until ! pgrep -f "vite" >/dev/null || [ $((++i)) -gt 40 ]; do sleep 1; done',
    'echo "while pgrep -f x; do sleep 1; done"',
    "echo a#b; cat a#b > c",
    "sleep 100 & pid=$!; while kill -0 $pid; do sleep 1; done",
    "until grep -q done log; do sleep 5; done",
  ])("leaves alone: %s", (command) => expect(hang(command)).toBeNull());

  const hook = (input: string) => spawnSync("/bin/sh", [fileURLToPath(new URL("./no-hang.sh", import.meta.url))], { input, encoding: "utf8" });
  const call = (command: string) => JSON.stringify({ tool_name: "Bash", tool_input: { command } });

  it("refuses through the hook, saying what to write instead, and lets everything else by", () => {
    expect(hook(call("cat > x; ls"))).toMatchObject({ status: 2, stderr: expect.stringContaining("heredoc") });
    expect(hook(call("cat -n > x"))).toMatchObject({ status: 2 });
    expect(hook(call("cat   > x"))).toMatchObject({ status: 2 });
    expect(hook(call("cat > x <<'EOF'\ny\nEOF"))).toMatchObject({ status: 0, stderr: "" });
    expect(hook(call("ls -la"))).toMatchObject({ status: 0, stdout: "", stderr: "" });
    expect(hook("cat > not json")).toMatchObject({ status: 0, stderr: "" });
  });
});
