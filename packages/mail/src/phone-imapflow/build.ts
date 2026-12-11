/**
 * Plan 387 (spike): imapflow for the phone, as one module with no imports. esbuild bundles imapflow with its dependencies
 * (libmime, iconv-lite, mailsplit, pino's browser build) and gives each Node module it imports a portable stand-in:
 * streams, events, buffer and string_decoder are the npm packages Node's own are ported to; crypto's createHash is
 * @noble's; zlib has no DEFLATE (imapflow then skips COMPRESS); net, tls, dns and socks throw, since the phone always
 * passes the native transport and never a proxy. `Buffer` and `process` are bound inside the bundle (inject), never
 * installed on the phone's globalThis. A Node module without a stand-in fails the build.
 */
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Metafile, type Plugin } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const shim = (name: string) => join(here, "shims", `${name}.ts`);

/** each Node module imapflow's graph imports, and what it is on the phone */
export const PHONE_NODE_MODULES: Record<string, () => string> = {
  stream: () => require.resolve("readable-stream"),
  events: () => require.resolve("events/"),
  buffer: () => require.resolve("buffer/"),
  string_decoder: () => require.resolve("string_decoder/"),
  process: () => require.resolve("process/browser.js"),
  crypto: () => shim("crypto"),
  zlib: () => shim("zlib"),
  path: () => shim("path"),
  net: () => shim("unavailable"),
  tls: () => shim("unavailable"),
  dns: () => shim("unavailable"),
};
/** packages swapped whole: socks only serves a proxy */
const SWAPPED: Record<string, () => string> = { socks: () => shim("unavailable") };

export interface PhoneImapflowBuild {
  js: string;
  metafile: Metafile;
  /** Node modules something asked for, by importer (each was given its stand-in) */
  standIns: string[];
}

export async function buildPhoneImapflow(options: { format?: "esm" | "cjs" } = {}): Promise<PhoneImapflowBuild> {
  const standIns: string[] = [];
  const nodeModules: Plugin = {
    name: "phone-node-modules",
    setup(b) {
      b.onResolve({ filter: /^(node:)?[a-z_]+\/?$/ }, (args) => {
        const bare = args.path.replace(/^node:/, "").replace(/\/$/, "");
        // the stand-in packages' own requires of themselves ("buffer/", "events/") resolve normally
        if (args.path.endsWith("/") && !args.path.startsWith("node:")) return undefined;
        const swapped = SWAPPED[bare];
        if (swapped) return { path: swapped() };
        const standIn = PHONE_NODE_MODULES[bare];
        if (standIn) {
          standIns.push(`${bare} ← ${args.importer.split("node_modules/").pop()}`);
          return { path: standIn() };
        }
        if (args.path.startsWith("node:")) return { errors: [{ text: `${args.path} has no stand-in on the phone (imported by ${args.importer})` }] };
        return undefined;
      });
    },
  };
  const result = await build({
    entryPoints: [join(here, "entry.ts")],
    bundle: true,
    write: false,
    metafile: true,
    platform: "neutral",
    mainFields: ["browser", "module", "main"],
    conditions: ["react-native", "browser", "import", "require"],
    format: options.format ?? "esm",
    // Hermes: Babel lowers the app's own code, but this module is plain JavaScript in the graph
    target: "es2020",
    define: { "process.env.NODE_ENV": '"production"', global: "globalThis" },
    inject: [shim("inject")],
    plugins: [nodeModules],
    minify: true,
    legalComments: "none",
    logLevel: "silent",
  });
  return { js: result.outputFiles[0]!.text, metafile: result.metafile, standIns: [...new Set(standIns)].sort() };
}
