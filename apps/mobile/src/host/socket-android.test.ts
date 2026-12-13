import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Plan 387: terno-socket's Android side (MailSockets.kt) can't run here. An SSLSocket doesn't check the host name by
 * default, so this reads that both ways to TLS (from the start, and STARTTLS) go through the one function that sets it
 * and checks it again after the handshake; and that reads are demand-driven (revision 2): no thread reads ahead.
 */
const dir = join(dirname(fileURLToPath(import.meta.url)), "../../modules/terno-socket/android/src/main/java/dev/terno/socket");
const sockets = readFileSync(join(dir, "MailSockets.kt"), "utf8");
const module = readFileSync(join(dir, "TernoSocketModule.kt"), "utf8");
const body = (name: string) => {
  const start = sockets.indexOf(`fun ${name}(`);
  let depth = 0;
  for (let i = sockets.indexOf("{", start); i < sockets.length; i++) {
    if (sockets[i] === "{") depth++;
    if (sockets[i] === "}" && --depth === 0) return sockets.slice(start, i + 1);
  }
  throw new Error(name);
};

describe("terno-socket on Android", () => {
  it("TLS checks the host name in the handshake and after it, on both paths", () => {
    const secure = body("secureOver");
    expect(secure).toMatch(/endpointIdentificationAlgorithm = "HTTPS"/);
    expect(secure).toMatch(/tls\.sslParameters = params\s+tls\.soTimeout = handshakeMs\s+tls\.startHandshake\(\)/);
    // a mail socket's handshake keeps its 30 s
    expect(secure).toMatch(/handshakeMs: Int = HANDSHAKE_MS/);
    expect(secure).toMatch(/getDefaultHostnameVerifier\(\)\.verify\(host, tls\.session\)/);
    expect(secure).toMatch(/SNIHostName\(host\)/);
    expect(body("open")).toMatch(/if \(secure\) secureOver\(plain, host, port\) else plain/);
    expect(body("startTls")).toMatch(/c\.socket = secureOver\(c\.socket, c\.host, c\.port\)/);
    // the platform's trust only: no TrustManager or HostnameVerifier of its own
    expect(sockets).not.toMatch(/X509TrustManager|TrustManagerFactory|HostnameVerifier \{|setHostnameVerifier|ALLOW_ALL/);
  });

  it("plan 445: an icon connection goes to a number only, through the same verified TLS", () => {
    const pinned = body("openPinned");
    expect(pinned).toMatch(/if \(!isIpLiteral\(address\)\) throw MailSocketFailure\("EINVAL"/);
    expect(pinned).toMatch(/InetSocketAddress\(InetAddress\.getByName\(address\), port\)/);
    // the handshake gets what's left of the icon's time, not a mail socket's 30 s (Codex's review, 5)
    expect(pinned).toMatch(/secureOver\(plain, serverName, port, left\.coerceAtMost\(HANDSHAKE_MS\)\)/);
    expect(body("secureOver")).toMatch(/tls\.soTimeout = handshakeMs/);
    expect(body("resolve")).toMatch(/InetAddress\.getAllByName\(host\)/);
    expect(module).toMatch(/AsyncFunction\("openPinned"\)/);
    expect(module).toMatch(/AsyncFunction\("resolve"\)/);
  });

  it("reads only when asked: no reader thread, no buffer ahead", () => {
    expect(sockets).not.toMatch(/Thread\(|thread \{|\.start\(\)|BufferedInputStream/);
    expect(sockets.match(/getInputStream\(\)\.read\(/g)).toHaveLength(1);
    expect(body("read")).toMatch(/getInputStream\(\)\.read\(buffer\)/);
    // reads, connects and handshakes run on the module's pool, writes in order on the socket's own executor
    expect(module).toMatch(/AsyncFunction\("read"\)[\s\S]*?run\(promise\) \{ sockets\.read\(id\) \}/);
    expect(module).toMatch(/run\(promise, writer\) \{ sockets\.write\(id, data\); null \}/);
  });

  it("a certificate failure is never read as the network", () => {
    const certificate = body("certificateCode");
    expect(certificate).not.toMatch(/"E(CONN|NET|HOST|TIMEDOUT|PIPE)/);
    expect(certificate).toMatch(/return "EPROTO"/);
  });
});
