// Plan 370: what the phone and the web bundle from this package reaches nothing that needs Node. The walk follows
// every runtime import (types are erased) from the entry points through this package's own modules.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const src = dirname(fileURLToPath(import.meta.url));
const NODE_ONLY = /^(node:|imapflow$|nodemailer$|nodemailer\/)/;

/** Runtime specifiers in a module: import/export … from, bare imports; `import type`/`export type` are skipped. */
export function runtimeImports(code: string): string[] {
  const out: string[] = [];
  const statement = /(?:^|\n)\s*(import|export)\s+(type\s+)?([^;]*?)\s*from\s*["']([^"']+)["']|(?:^|\n)\s*import\s*["']([^"']+)["']/g;
  for (const m of code.matchAll(statement)) {
    if (m[5]) { out.push(m[5]); continue; }
    if (m[2]) continue;
    // `import { type A, type B } from` brings nothing at runtime
    const names = m[3]!.match(/^\{([^}]*)\}$/);
    if (names && names[1]!.split(",").map((n) => n.trim()).filter(Boolean).every((n) => n.startsWith("type "))) continue;
    out.push(m[4]!);
  }
  return out;
}

function reach(entry: string): { modules: Set<string>; nodeOnly: string[] } {
  const modules = new Set<string>();
  const nodeOnly: string[] = [];
  const visit = (file: string) => {
    if (modules.has(file)) return;
    modules.add(file);
    for (const spec of runtimeImports(readFileSync(join(src, file), "utf8"))) {
      if (NODE_ONLY.test(spec)) nodeOnly.push(`${file} → ${spec}`);
      else if (spec.startsWith("./")) visit(`${spec.slice(2)}.ts`);
    }
  };
  visit(entry);
  return { modules, nodeOnly };
}

describe("the portable entry points (plan 370)", () => {
  it.each(["mobile.ts", "portable.ts"])("%s reaches no Node-only module", (entry) => {
    const { modules, nodeOnly } = reach(entry);
    expect(nodeOnly).toEqual([]);
    expect(modules.has("oauth-loopback.ts")).toBe(false);
    expect(modules.has("compose.ts")).toBe(false);
  });

  it("the phone's registry reaches Gmail's and Graph's providers and both sign-ins", () => {
    const { modules } = reach("mobile.ts");
    for (const m of ["gmail-session.ts", "gmail-sign-in.ts", "graph-api.ts", "microsoft-sign-in.ts", "compose-portable.ts"]) expect(modules.has(m), m).toBe(true);
  });

  it("the desktop's registry still reaches the loopback and nodemailer (the walk sees through it)", () => {
    const { modules, nodeOnly } = reach("registry.ts");
    expect(modules.has("oauth-loopback.ts")).toBe(true);
    expect(nodeOnly.some((n) => n.includes("node:http"))).toBe(true);
  });

  it("reads runtime imports and skips type-only ones", () => {
    expect(runtimeImports(`import { a } from "./a";\nimport type { B } from "./b";\nimport { type C } from "./c";\nexport * from "./d";\nexport type { E } from "./e";\nimport "./f";`)).toEqual(["./a", "./d", "./f"]);
  });
});
