/**
 * The local Worker's port (plan 298): 8789 when it's free, else the next free one. Free means free on both loopbacks:
 * Creem sends the browser back to `localhost`, which macOS tries on ::1 first, so a port held there by another program
 * would get the return page. (The same check as apps/desktop/src/dev-port.ts, for a package that doesn't depend on it.)
 */
import { connect, createServer } from "node:net";

export const DEFAULT_PORT = 8789;

export async function portFree(port) {
  for (const host of ["127.0.0.1", "::1"]) {
    const free = await new Promise((resolve) => {
      const server = createServer();
      server.unref();
      // no IPv6 here: nothing can hold ::1 (127.0.0.1 failing to bind is never free: the Worker listens there)
      server.once("error", (e) => resolve(host === "::1" && (e.code === "EADDRNOTAVAIL" || e.code === "EAFNOSUPPORT")));
      server.listen({ port, host, exclusive: true }, () => server.close(() => resolve(true)));
    });
    if (!free) return false;
  }
  return true;
}

/**
 * Holds ::1 at the Worker's port for as long as it runs, passing each connection to the Worker on 127.0.0.1: wrangler
 * listens on 127.0.0.1 only, and a program taking ::1 later would otherwise get the browser's return to `localhost`.
 * Resolves to null where there's no IPv6 (nothing can hold ::1); rejects when ::1 has been taken since the check.
 */
export function holdIpv6(port) {
  const server = createServer((socket) => {
    const worker = connect(port, "127.0.0.1");
    socket.pipe(worker).pipe(socket);
    const end = () => (socket.destroy(), worker.destroy());
    socket.on("error", end);
    worker.on("error", end);
  });
  return new Promise((resolve, reject) => {
    server.once("error", (e) => (e.code === "EADDRNOTAVAIL" || e.code === "EAFNOSUPPORT" ? resolve(null) : reject(e)));
    server.listen({ port, host: "::1", exclusive: true }, () => resolve(server));
  });
}

export async function devPort({ start = DEFAULT_PORT, tries = 20, free = portFree } = {}) {
  for (let port = start; port < start + tries; port++) if (await free(port)) return port;
  throw new Error(`no free port in ${start}–${start + tries - 1} on 127.0.0.1 and ::1`);
}
