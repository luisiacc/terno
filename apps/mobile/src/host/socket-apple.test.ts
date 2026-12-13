import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { smtpCertificates, startSmtpFixture } from "../../../../packages/mail/src/test/smtp-starttls.fixture";

/**
 * Plan 387: terno-socket's iOS side (modules/terno-socket/ios/MailSocketCore.swift) is URLSessionStreamTask, which
 * macOS's CFNetwork runs too: this builds it with a small driver and runs it against the SMTP fixture. STARTTLS after
 * cleartext replies, TLS from the start, and verified TLS as a condition of both (revision 3): a certificate for another
 * name on the upgraded connection, an untrusted one, and a refused STARTTLS, each with no credential written; a handshake
 * that never comes ends at its deadline; first opens at once each get their own trust answer. Macs only.
 */
const socket = join(dirname(fileURLToPath(import.meta.url)), "../../modules/terno-socket");

describe.runIf(process.platform === "darwin")("terno-socket on iOS: URLSessionStreamTask", () => {
  const dir = mkdtempSync(join(tmpdir(), "terno-socket-"));
  const harness = join(dir, "harness");
  let certificates: ReturnType<typeof smtpCertificates>;
  beforeAll(() => {
    certificates = smtpCertificates();
    writeFileSync(join(dir, "ca.pem"), certificates.ca);
    execFileSync("swiftc", ["-O", "-swift-version", "5", "-o", harness, join(socket, "ios/MailSocketCore.swift"), join(socket, "ios/PinnedConnection.swift"), join(socket, "test/main.swift")], { stdio: "pipe" });
  }, 180_000);
  afterAll(() => {
    certificates?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("STARTTLS, TLS from the start and every refusal, with no credential sent over unverified TLS", async () => {
    const good = await startSmtpFixture(certificates);
    const implicit = await startSmtpFixture(certificates, () => ({ implicit: true }));
    const wrong = await startSmtpFixture({ ...certificates, cert: certificates.wrongCert });
    const refuse = await startSmtpFixture(certificates, () => ({ upgrade: "refuse" }));
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const closedPort = (closed.address() as { port: number }).port;
    await new Promise((resolve) => closed.close(resolve));
    // a server that takes the connection and says nothing, and one that closes it at once (Codex code review 3)
    const held: import("node:net").Socket[] = [];
    const silent = createServer((s) => { held.push(s); s.on("error", () => {}); });
    const shut = createServer((s) => { s.on("error", () => {}); s.end(); });
    for (const server of [silent, shut]) await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const portOf = (server: typeof silent) => String((server.address() as { port: number }).port);
    try {
      const ports = [good, implicit, wrong, refuse].map((f) => String(f.port));
      const out = await new Promise<string>((resolve, reject) => execFile(harness, [join(dir, "ca.pem"), ...ports, String(closedPort), portOf(silent), portOf(shut)], { timeout: 60_000 }, (error, stdout) => (error ? reject(error) : resolve(stdout))));
      expect(out.trim().split("\n")).toEqual([
        "starttls: ok authorized=true ehlo=250",
        "implicit: ok authorized=true greeting=220",
        "wrongname: fail:ERR_TLS_CERT_ALTNAME_INVALID",
        "refused: refused:454",
        "closed: fail:ECONNREFUSED",
        "closedtls: fail:ECONNREFUSED",
        "untrusted: fail:UNABLE_TO_VERIFY_LEAF_SIGNATURE",
        "stalled: fail:ETIMEDOUT inTime=true",
        "eof: fail inTime=true",
        "concurrent: ok",
      ]);
      const trace = (f: typeof good) => f.sessions.flatMap((s) => s.events.map((e) => `${e.tls ? "tls" : "plain"}:${e.command}`));
      expect(trace(good)).toEqual(["plain:EHLO [127.0.0.1]", "plain:STARTTLS", "tls:[TLS established]", "tls:EHLO [127.0.0.1]", "tls:QUIT"]);
      // nothing after the refused upgrade: the EHLO the harness would send next never left
      for (const f of [wrong, refuse]) expect(trace(f)).toEqual(["plain:EHLO [127.0.0.1]", "plain:STARTTLS"]);
      for (const f of [good, implicit, wrong, refuse]) expect(f.sessions.flatMap((s) => s.credentials)).toEqual([]);
    } finally {
      for (const s of held) s.destroy();
      await Promise.all([silent, shut].map((server) => new Promise((resolve) => server.close(resolve))));
      await Promise.all([good, implicit, wrong, refuse].map((f) => f.close()));
    }
  }, 90_000);
});
