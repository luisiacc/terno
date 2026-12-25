/** The renderer's test build (render probe on) for this tree, built only if no run has yet; prints its directory. */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { inputsKey, kept } from "./e2e-cache.mjs";

const web = fileURLToPath(new URL("..", import.meta.url));
// a commit alone changes nothing a test sees
const env = { ...process.env, VITE_RENDER_PROBE: "1", TERNO_BUILD_SHA: process.env.TERNO_BUILD_SHA || "e2e" };

const read = Object.entries(env).filter(([name]) => name.startsWith("VITE_") || ["NODE_ENV", "TERNO_BUILD_SHA", "TERNO_RELEASE"].includes(name)).sort();
// Vite reads these too, and git ignores them
const dotEnv = readdirSync(web).filter((name) => name.startsWith(".env")).sort().map((name) => [name, readFileSync(join(web, name), "utf8")]);

const key = inputsKey(["apps/web", "packages", "patches", "scripts", "package.json", "tsconfig.base.json", ":!apps/web/e2e", ":!apps/web/e2e-web", ":!packages/mock-data/demo-corpus"], { read, dotEnv });
const dir = await kept("build", key, (out) => {
  // stdout is this script's answer, so the build's goes to stderr
  const built = spawnSync("pnpm", ["exec", "vite", "build", "--outDir", out, "--emptyOutDir"], { cwd: web, env, stdio: ["ignore", 2, 2] });
  if (built.status !== 0 || !existsSync(join(out, "index.html"))) throw new Error("the e2e build failed");
  // two thirds of its size, and nothing reads them here
  for (const file of readdirSync(out, { recursive: true, encoding: "utf8" })) if (file.endsWith(".map")) rmSync(join(out, file));
});
console.log(dir);
