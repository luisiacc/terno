// Plan 387: the Node mail socket's own behaviour (the SMTP suites cover it under the client).
import { createServer, type Socket } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { nodeMailSockets } from "./node-mail-socket";

const closes: (() => Promise<void>)[] = [];
afterEach(async () => { for (const close of closes.splice(0)) await close(); });

describe("the Node mail socket (plan 387)", () => {
  it("Codex code review 12: closing with the server's bytes still unread drains them and ends with a FIN, never a reset", async () => {
    const peers: { socket: Socket; error: Error | null; ended: boolean }[] = [];
    const server = createServer((socket) => {
      const peer = { socket, error: null as Error | null, ended: false };
      peers.push(peer);
      socket.on("error", (error) => (peer.error = error));
      // our FIN: the server ends its side, as a mail server does after QUIT
      socket.on("end", () => { peer.ended = true; socket.end(); });
      socket.write("220 hello\r\n");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    closes.push(() => new Promise<void>((resolve) => { for (const p of peers) p.socket.destroy(); server.close(() => resolve()); }));
    const port = (server.address() as { port: number }).port;

    const made = nodeMailSockets().open({ host: "127.0.0.1", port, secure: false });
    const reader = (await made.opened).readable.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("220 hello\r\n");
    // bytes the client will never read
    peers[0]!.socket.write("250 trailing\r\n".repeat(1000));
    await new Promise((r) => setTimeout(r, 50));
    const started = performance.now();
    made.close();
    await made.closed;
    // closed by the exchange of FINs, long before the forced cut (2 s)
    expect(performance.now() - started).toBeLessThan(1000);
    expect(peers[0]!.ended).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    expect(peers[0]!.error).toBeNull();
  });
});
