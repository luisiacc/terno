/**
 * Plan 156: what main forks: the backend's bundle, through the code cache for this build (main says where, and the
 * version). Plan 426: the cache's key is main's first message, never an argument; the bundle runs once it's here.
 */
import { join } from "node:path";
import { runBundle, type CacheOutcome } from "./code-cache";
import type { BackendToMain } from "./ipc";

type Port = { postMessage(m: BackendToMain): void; once(e: "message", l: (e: { data: unknown }) => void): void };
const port = (process as unknown as { parentPort: Port }).parentPort;
const [dir, version] = process.argv.slice(2);
const boot = (cache?: { dir: string; version: string; key: Buffer }) => {
  const outcome: CacheOutcome = runBundle(join(__dirname, "backend.cjs"), cache);
  port.postMessage({ type: "code-cache", outcome });
};
if (dir && version) {
  port.once("message", (e) => {
    const m = e.data as { type?: unknown; key?: unknown } | null;
    boot(m?.type === "code-cache-key" && typeof m.key === "string" ? { dir, version, key: Buffer.from(m.key, "base64") } : undefined);
  });
} else boot();
