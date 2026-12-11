// Plan 387: the phone's mail socket adapter (mail-socket.ts) over a stand-in for the native module that keeps its
// contract on real sockets (Node's, verified TLS, demand-driven reads): the portable SMTP client runs over it against the
// SMTP fixture, and verified TLS is a condition of a session (revision 3): a certificate for another name on the
// upgraded connection, and a refused STARTTLS, each with no credential written.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { nodeMailSockets } from "../../../../packages/mail/src/node-mail-socket";
import { verifyOverSmtp } from "../../../../packages/mail/src/smtp-send";
import { smtpCertificates, startSmtpFixture } from "../../../../packages/mail/src/test/smtp-starttls.fixture";
import type { MailSocketInfo, MailSocketReader, MailSocketWriter } from "@terno/mail/mobile";
import type { TernoSocketNative } from "../../modules/terno-socket";
import { nativeMailSockets } from "./mail-socket";

/** the native module's contract on Node sockets */
function nodeNative(ca?: Buffer): TernoSocketNative & { closed: number[] } {
  const api = nodeMailSockets({ ca });
  const open = new Map<number, { socket: ReturnType<typeof api.open>; reader: MailSocketReader; writer: MailSocketWriter }>();
  let next = 1;
  const attach = async (socket: ReturnType<typeof api.open>, id: number) => {
    const info: MailSocketInfo = await socket.opened;
    open.set(id, { socket, reader: info.readable.getReader(), writer: info.writable.getWriter() });
    return info;
  };
  const closed: number[] = [];
  return {
    closed,
    async open(host, port, secure) {
      const id = next++;
      const info = await attach(api.open({ host, port, secure }), id);
      return { id, ...(info.tls ? { tls: { authorized: info.tls.authorized } } : {}) };
    },
    async read(id) {
      const r = await open.get(id)!.reader.read();
      return r.done ? null : r.value!;
    },
    write: (id, data) => open.get(id)!.writer.write(data),
    async startTls(id) {
      const info = await attach(api.upgrade!(open.get(id)!.socket, { host: "127.0.0.1", port: 0 }), id).catch((error: unknown) => {
        open.get(id)?.socket.close();
        throw error;
      });
      return { tls: { authorized: info.tls!.authorized } };
    },
    close(id) {
      closed.push(id);
      open.get(id)?.socket.close();
      open.delete(id);
    },
  };
}

let certificates: ReturnType<typeof smtpCertificates>;
const fixtures: Awaited<ReturnType<typeof startSmtpFixture>>[] = [];
beforeAll(() => { certificates = smtpCertificates(); });
afterAll(() => certificates?.close());
afterEach(async () => { await Promise.all(fixtures.splice(0).map((f) => f.close())); });

describe("the phone's mail socket (plan 387)", () => {
  it("the portable client signs in over it after STARTTLS", async () => {
    const fixture = await startSmtpFixture(certificates);
    fixtures.push(fixture);
    const native = nodeNative(certificates.ca);
    await verifyOverSmtp({ host: "127.0.0.1", port: fixture.port, secure: false, user: "synthetic-user", password: "synthetic-password" }, { sockets: nativeMailSockets(native) });
    await fixture.sessions[0]!.closed;
    expect(fixture.sessions[0]!.credentials).toMatchObject([{ tls: true, user: "synthetic-user" }]);
    expect(native.closed).toEqual([1]);
  });

  it.each(["wrong name on the upgraded connection", "STARTTLS refused"] as const)("%s: no credential is written (revision 3)", async (fault) => {
    const fixture = await startSmtpFixture({ ...certificates, cert: fault === "STARTTLS refused" ? certificates.cert : certificates.wrongCert }, () => (fault === "STARTTLS refused" ? { upgrade: "refuse" } : {}));
    fixtures.push(fixture);
    const error = await verifyOverSmtp({ host: "127.0.0.1", port: fixture.port, secure: false, user: "synthetic-user", password: "synthetic-password" }, { sockets: nativeMailSockets(nodeNative(certificates.ca)) }).catch((e: unknown) => e);
    expect(error).toMatchObject(fault === "STARTTLS refused" ? { code: "ETLS" } : { code: "ESOCKET", originalCode: "ERR_TLS_CERT_ALTNAME_INVALID" });
    await fixture.sessions[0]!.closed;
    expect(fixture.sessions[0]!.credentials).toEqual([]);
    expect(fixture.sessions[0]!.events.map((e) => e.command)).toEqual(["EHLO [127.0.0.1]", "STARTTLS"]);
  });

  it("opened never resolves with TLS asked for and not verified; a failure keeps the native code; a late open is closed", async () => {
    const close = vi.fn();
    const native = {
      open: vi.fn(async (_h: string, _p: number, secure: boolean) => (secure ? { id: 7 } : { id: 8 })),
      read: vi.fn(async () => null),
      write: vi.fn(async () => {}),
      startTls: vi.fn(async () => { throw Object.assign(new Error("expired"), { code: "CERT_HAS_EXPIRED" }); }),
      close,
    } satisfies TernoSocketNative;
    const api = nativeMailSockets(native);
    await expect(api.open({ host: "mail.example.test", port: 993, secure: true }).opened).rejects.toMatchObject({ code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" });
    expect(close).toHaveBeenCalledWith(7);
    const plain = api.open({ host: "mail.example.test", port: 143, secure: false });
    const reader = (await plain.opened).readable.getReader();
    expect(await reader.read()).toEqual({ done: true });
    await expect(api.upgrade!(plain, { host: "mail.example.test", port: 143 }).opened).rejects.toMatchObject({ code: "CERT_HAS_EXPIRED" });
    native.open.mockImplementationOnce(async () => { throw Object.assign(new Error("refused"), { code: "ECONNREFUSED" }); });
    await expect(api.open({ host: "mail.example.test", port: 993, secure: false }).opened).rejects.toMatchObject({ code: "ECONNREFUSED" });
    const late = api.open({ host: "mail.example.test", port: 143, secure: false });
    late.close();
    await expect(late.opened).rejects.toMatchObject({ code: "ECONNRESET" });
    expect(close).toHaveBeenLastCalledWith(8);
  });

  it("Codex code review 3: closing during STARTTLS's handshake closes the connection at once, not after the handshake", async () => {
    let handshake!: (tls: { tls: { authorized: boolean } }) => void;
    const close = vi.fn();
    const native = {
      open: vi.fn(async () => ({ id: 4 })),
      read: vi.fn(async () => null),
      write: vi.fn(async () => {}),
      // a handshake the server never finishes
      startTls: vi.fn(() => new Promise<{ tls: { authorized: boolean } }>((resolve) => (handshake = resolve))),
      close,
    } satisfies TernoSocketNative;
    const api = nativeMailSockets(native);
    const plain = api.open({ host: "mail.example.test", port: 587, secure: false });
    await plain.opened;
    const upgraded = api.upgrade!(plain, { host: "mail.example.test", port: 587 });
    await vi.waitFor(() => expect(native.startTls).toHaveBeenCalledWith(4));
    upgraded.close();
    await vi.waitFor(() => expect(close).toHaveBeenCalledWith(4));
    handshake({ tls: { authorized: true } });
    await expect(upgraded.opened).rejects.toMatchObject({ code: "ECONNRESET" });
  });
});
