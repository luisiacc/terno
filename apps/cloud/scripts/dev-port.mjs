/**
 * The local Worker's port (plan 298): 8789 when it's free, else the next free one. Free means free on both loopbacks:
 * Creem sends the browser back to `localhost`, which macOS tries on ::1 first, so a port held there by another program
 * would get the return page. (The same check as apps/desktop/src/dev-port.ts, for a package that doesn't depend on it.)
 */
import { createServer } from "node:net";

export const DEFAULT_PORT = 8789;

export async function portFree(port) {
  for (const host of ["127.0.0.1", "::1"]) {
    const free = await new Promise((resolve) => {
      const server = createServer();
      server.unref();
      // no IPv6 here: nothing can hold ::1
      server.once("error", (e) => resolve(e.code === "EADDRNOTAVAIL" || e.code === "EAFNOSUPPORT"));
      server.listen({ port, host, exclusive: true }, () => server.close(() => resolve(true)));
    });
    if (!free) return false;
  }
  return true;
}

export async function devPort({ start = DEFAULT_PORT, tries = 20, free = portFree } = {}) {
  for (let port = start; port < start + tries; port++) if (await free(port)) return port;
  throw new Error(`no free port in ${start}–${start + tries - 1} on 127.0.0.1 and ::1`);
}
