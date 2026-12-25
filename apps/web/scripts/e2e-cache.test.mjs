import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { inputsKey, kept } from "./e2e-cache.mjs";

const scratch = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "terno-e2e-cache-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test("the key follows the sources, new files, what is installed and the salt, and nothing else", (t) => {
  const root = scratch(t);
  const write = (file, text) => { mkdirSync(join(root, file, ".."), { recursive: true }); writeFileSync(join(root, file), text); };
  execFileSync("git", ["init", "-q"], { cwd: root });
  write(".gitignore", "node_modules/\nout/\n");
  write("src/a.ts", "a");
  write("src/b.ts", "b");
  write("e2e/x.spec.ts", "x");
  write("node_modules/.pnpm/lock.yaml", "1");
  execFileSync("git", ["add", "."], { cwd: root });
  const key = (salt = 1) => inputsKey(["src", "e2e", ":!e2e"], salt, root);
  let last = key();
  const changed = (why) => { const now = key(); assert.notEqual(now, last, why); last = now; };
  const same = (why) => assert.equal(key(), last, why);

  same("the same tree");
  assert.notEqual(key(2), last, "the salt");
  write("e2e/x.spec.ts", "y");
  same("a file left out");
  write("src/out/c.ts", "c");
  same("a file git ignores");
  write("src/a.ts", "a2");
  changed("an edit not committed");
  write("src/new.ts", "n");
  changed("a file git doesn't have yet");
  rmSync(join(root, "src/b.ts"));
  changed("a deleted file still in the index");
  write("node_modules/.pnpm/lock.yaml", "2");
  changed("another install");
  symlinkSync(join(root, "src/out"), join(root, "src/node_modules"));
  same("a linked folder, which git lists as a file");
});

test("without git nothing is reused", (t) => {
  const root = scratch(t);
  assert.notEqual(inputsKey(["src"], 1, root), inputsKey(["src"], 1, root));
});

test("sources edited while it builds: this run has the build, no later one does", async (t) => {
  const base = scratch(t);
  let key = "before";
  const edited = await kept("thing", () => key, (dir) => { writeFileSync(join(dir, "f"), "mixed"); key = "after"; }, base);
  assert.equal(readFileSync(join(edited, "f"), "utf8"), "mixed");
  key = "before";
  const clean = await kept("thing", () => key, (dir) => writeFileSync(join(dir, "f"), "clean"), base);
  assert.equal(readFileSync(join(clean, "f"), "utf8"), "clean");
});

test("builds once, and a failed build leaves nothing to reuse", async (t) => {
  const base = scratch(t);
  let builds = 0;
  const build = (dir) => { builds++; writeFileSync(join(dir, "f"), "made"); };
  await assert.rejects(kept("thing", () => "k", (dir) => { build(dir); throw new Error("no"); }, base), /no/);
  assert.deepEqual(readdirSync(join(base, "terno-e2e-thing")), []);
  const dir = await kept("thing", () => "k", build, base);
  assert.equal(await kept("thing", () => "k", build, base), dir);
  assert.equal(builds, 2);
  assert.equal(readFileSync(join(dir, "f"), "utf8"), "made");
});

test("two runs at once both get the whole of one build", async (t) => {
  const base = scratch(t);
  const build = async (dir) => { await new Promise((r) => setTimeout(r, 5)); writeFileSync(join(dir, "f"), "made"); };
  const [a, b] = await Promise.all([kept("thing", () => "k", build, base), kept("thing", () => "k", build, base)]);
  assert.equal(a, b);
  assert.deepEqual(readdirSync(join(base, "terno-e2e-thing")), ["k"]);
});

test("old ones go, the last eight and any a run may still be serving stay", async (t) => {
  const base = scratch(t);
  const root = join(base, "terno-e2e-thing");
  const age = (name, hours) => { mkdirSync(join(root, name), { recursive: true }); const at = new Date(Date.now() - hours * 3_600_000); utimesSync(join(root, name), at, at); };
  for (let i = 0; i < 9; i++) age(`recent${i}`, 1);
  age("old", 13);
  await kept("thing", () => "now", () => {}, base);
  assert.equal(existsSync(join(root, "old")), false);
  assert.equal(readdirSync(root).length, 10);
});
