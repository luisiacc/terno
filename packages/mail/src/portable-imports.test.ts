// Plan 370: what the phone and the web bundle from this package reaches nothing that needs Node. The check is the
// bundler's own graph (esbuild, browser and react-native conditions), through every workspace package it pulls in:
// a Node builtin (with or without `node:`), imapflow or nodemailer anywhere in it fails, whoever imports it, however
// the import is written (an `import { type X }` still leaves `import {} from` behind) (Astra review #5, #6).
import { builtinModules } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin } from "esbuild";
import { describe, expect, it } from "vitest";

const src = dirname(fileURLToPath(import.meta.url));
const root = join(src, "../../..");
const BUILTIN = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));
const NODE_ONLY = (spec: string) => BUILTIN.has(spec) || spec.startsWith("node:") || /^(imapflow|nodemailer)(\/|$)/.test(spec);

async function reach(entry: string): Promise<{ inputs: string[]; nodeOnly: string[] }> {
  const nodeOnly: string[] = [];
  const watch: Plugin = {
    name: "node-only",
    setup(b) {
      b.onResolve({ filter: /.*/ }, (args) => {
        if (!NODE_ONLY(args.path)) return undefined;
        nodeOnly.push(`${relative(root, args.importer)} → ${args.path}`);
        return { path: args.path, external: true };
      });
    },
  };
  const result = await build({
    entryPoints: [join(src, entry)], bundle: true, write: false, metafile: true, logLevel: "silent",
    platform: "browser", format: "esm", conditions: ["react-native", "browser", "import"], plugins: [watch],
  });
  return { inputs: Object.keys(result.metafile.inputs).map((i) => relative(src, join(process.cwd(), i))), nodeOnly };
}

describe("the portable entry points (plan 370)", () => {
  it.each(["mobile.ts", "portable.ts"])("%s bundles without anything Node-only", async (entry) => {
    const { inputs, nodeOnly } = await reach(entry);
    expect(nodeOnly).toEqual([]);
    expect(inputs).not.toContain("oauth-loopback.ts");
    expect(inputs).not.toContain("compose.ts");
  }, 30_000);

  it("the phone's bundle holds Gmail's and Graph's providers and both sign-ins", async () => {
    const { inputs } = await reach("mobile.ts");
    for (const m of ["gmail-session.ts", "gmail-sign-in.ts", "gmail-renewal.ts", "google-revoke.ts", "graph-api.ts", "microsoft-sign-in.ts", "compose-portable.ts"]) expect(inputs, m).toContain(m);
  }, 30_000);

  it("plan 387: and IMAP with SMTP: imap.ts on imapflow's phone build, the portable SMTP client, never smtp.ts or the Node socket", async () => {
    const { inputs, nodeOnly } = await reach("mobile.ts");
    expect(nodeOnly).toEqual([]);
    for (const m of ["imap.ts", "imap-join.ts", "imap-runtime-phone.ts", "phone-imapflow/imapflow.phone.js", "smtp-client.ts", "smtp-send.ts", "smtp-outcomes.ts", "smtp-wire.ts"]) expect(inputs, m).toContain(m);
    for (const m of ["smtp.ts", "imap-runtime-node.ts", "node-mail-socket.ts"]) expect(inputs, m).not.toContain(m);
  }, 30_000);

  it("the desktop's registry is caught (the check sees through package imports and every spelling)", async () => {
    const { nodeOnly } = await reach("registry.ts");
    expect(nodeOnly.some((n) => n.endsWith("→ node:http"))).toBe(true);
    expect(nodeOnly.some((n) => n.endsWith("→ imapflow"))).toBe(true);
    // plan 387: nodemailer only builds MIME now (its composer, a deep import); SMTP goes over Node's own sockets
    expect(nodeOnly.some((n) => /→ nodemailer\//.test(n))).toBe(true);
    expect(nodeOnly.some((n) => n.endsWith("node-mail-socket.ts → node:tls"))).toBe(true);
  }, 30_000);
});
