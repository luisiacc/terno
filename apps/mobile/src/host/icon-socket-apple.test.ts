import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createNet } from "node:net";
import { createServer, type Server } from "node:https";
import type { TLSSocket } from "node:tls";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Plan 445: terno-socket's icon connection on iOS (`openPinned`, Network.framework, which macOS runs too), built with a
 * small driver against an HTTPS fixture for example.com: connected to the address by number, SNI and the certificate for
 * the name; a name the certificate doesn't hold, an untrusted certificate, a host name where a number belongs and a closed
 * port all fail; `resolve` answers for localhost and fails for a name that doesn't exist. Macs only. The certificate lives
 * two days: Apple's TLS policy refuses a server certificate valid for longer than 398 days.
 */
const socket = join(dirname(fileURLToPath(import.meta.url)), "../../modules/terno-socket");

describe.runIf(process.platform === "darwin")("terno-socket on iOS: pinned icon connections", () => {
  const dir = mkdtempSync(join(tmpdir(), "terno-pinned-"));
  const harness = join(dir, "harness");
  let server: Server;
  const names: (string | false)[] = [];
  beforeAll(async () => {
    const run = (...args: string[]) => execFileSync("openssl", args, { cwd: dir, timeout: 10_000, stdio: "pipe" });
    run("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.pem", "-days", "2", "-subj", "/CN=Terno synthetic icon CA");
    run("req", "-newkey", "rsa:2048", "-nodes", "-keyout", "server.key", "-out", "server.csr", "-subj", "/CN=example.com");
    writeFileSync(join(dir, "server.ext"), "basicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:example.com\n");
    run("x509", "-req", "-in", "server.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-out", "server.pem", "-days", "2", "-extfile", "server.ext");
    execFileSync("swiftc", ["-O", "-swift-version", "5", "-o", harness, join(socket, "ios/MailSocketCore.swift"), join(socket, "ios/PinnedConnection.swift"), join(socket, "test/pinned/main.swift")], { stdio: "pipe" });
    server = createServer({ key: readFileSync(join(dir, "server.key")), cert: readFileSync(join(dir, "server.pem")) }, (req, res) => {
      names.push((req.socket as TLSSocket).servername);
      res.writeHead(200, { "content-length": "5" }).end("hello");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  }, 180_000);
  afterAll(() => {
    server?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("connects by number with TLS for the name, and refuses everything else", async () => {
    const closed = createNet();
    await new Promise<void>((r) => closed.listen(0, "127.0.0.1", r));
    const closedPort = (closed.address() as { port: number }).port;
    await new Promise((r) => closed.close(r));
    const port = (server.address() as { port: number }).port;
    const out = await new Promise<string>((resolve, reject) => execFile(harness, [join(dir, "ca.pem"), String(port), String(closedPort)], { timeout: 60_000 }, (error, stdout) => (error ? reject(error) : resolve(stdout))));
    const lines = Object.fromEntries(out.trim().split("\n").map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 1).trim()]));
    expect(lines.pinned).toBe("ok status=200 body=hello");
    expect(names[0]).toBe("example.com");
    expect(lines.wrongname).toBe("fail:ERR_TLS_CERT_ALTNAME_INVALID");
    expect(lines.untrusted).toMatch(/^fail:(UNABLE_TO_VERIFY_LEAF_SIGNATURE|DEPTH_ZERO_SELF_SIGNED_CERT)$/);
    expect(lines.name).toBe("fail:EINVAL");
    expect(lines.refused).toMatch(/^fail:(ECONNREFUSED|ECONNRESET)$/);
    expect(lines.resolve).toBe("ok");
    expect(lines.unresolved).toBe("fail:ENOTFOUND");
    // the server saw one request: the refusals sent nothing
    expect(names).toHaveLength(1);
  }, 90_000);
});
