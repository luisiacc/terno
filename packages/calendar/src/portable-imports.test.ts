// Plan 475: the calendar package runs on the desktop's backend, in the web worker and in the phone's Hermes engine, so
// nothing it reaches may need Node (plan 370's check, as packages/mail does it): the bundler's own graph, browser and
// react-native conditions, through every workspace package each module pulls in.
import { builtinModules } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin } from "esbuild";
import { describe, expect, it } from "vitest";

const src = dirname(fileURLToPath(import.meta.url));
const root = join(src, "../../..");
const BUILTIN = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));
const NODE_ONLY = (spec: string) => BUILTIN.has(spec) || spec.startsWith("node:") || /^(imapflow|nodemailer)(\/|$)/.test(spec);
const exported = Object.values(JSON.parse(readFileSync(join(src, "../package.json"), "utf8")).exports as Record<string, string>);

async function nodeOnlyImports(entry: string): Promise<string[]> {
  const found: string[] = [];
  const watch: Plugin = {
    name: "node-only",
    setup(b) {
      b.onResolve({ filter: /.*/ }, (args) => {
        if (!NODE_ONLY(args.path)) return undefined;
        found.push(`${relative(root, args.importer)} → ${args.path}`);
        return { path: args.path, external: true };
      });
    },
  };
  await build({
    entryPoints: [join(src, "..", entry)], bundle: true, write: false, logLevel: "silent",
    platform: "browser", format: "esm", conditions: ["react-native", "browser", "import"], plugins: [watch],
  });
  return found;
}

describe("@terno/calendar is portable (plan 475)", () => {
  it("exports every module", () => {
    expect(exported).toEqual(expect.arrayContaining(["./src/model.ts", "./src/recurrence.ts", "./src/ical-read.ts", "./src/ical-write.ts", "./src/zones.ts"]));
  });

  it.each(exported)("%s bundles without anything Node-only", async (entry) => {
    expect(await nodeOnlyImports(entry)).toEqual([]);
  }, 30_000);

  it("the check catches a Node import", async () => {
    expect((await nodeOnlyImports("src/portable-imports.test.ts")).some((n) => n.endsWith("→ node:module"))).toBe(true);
  }, 30_000);
});
