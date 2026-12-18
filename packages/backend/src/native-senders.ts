import { nativeRef, sameSender, validSenderAddress, type NativeSender } from "@terno/core";
import { RpcError, type ParsedParamsOf } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import { ProviderAuthError, ProviderError, submitSmtp, type ProviderOp, type ProviderRegistry, type SendPayload } from "@terno/mail/portable";
import { assertCanAddSender, senderSecret, type MailStore } from "@terno/store";
import type { SecretAccess } from "./secret-access";

type Input = ParsedParamsOf<"accounts.testSender">;
interface Setup {
  input: Input;
  sender: NativeSender;
  owner: string;
  code: string;
  challenge: string;
  tries: number;
  expires: number;
  signal: AbortSignal;
  clear(): void;
  delivered: boolean;
}
interface Host {
  smtp?: ProviderRegistry["smtp"];
  store: MailStore;
  secrets: SecretAccess;
  open(name: string): Promise<string | null>;
  signal(id: number): AbortSignal;
  write(id: number, work: () => Promise<void>): Promise<void>;
  changed(removed: boolean): Promise<void>;
  now(): number;
}

export class SenderPaused extends Error {}

const expired = () => new RpcError("BAD_REQUEST", L("smtpSender.expired"));
const gone = () => new ProviderError(L("smtpSender.gone"), false);
const credentials = ({ host, port, secure, user, password }: Input) => ({ host, port, secure, user, password });

/** Pending proof is scoped to one window and account lifetime. Only the confirmed record can enter the outbox. */
export class NativeSenders {
  private readonly pending = new Map<number, Setup>();
  private readonly recent: number[] = [];
  private readonly active = new Map<string, Set<AbortController>>();
  private readonly removing = new Set<string>();

  constructor(private readonly host: Host) {}

  stop(): void {
    for (const setup of this.pending.values()) setup.clear();
    for (const set of this.active.values()) for (const c of set) c.abort();
  }

  async test(input: Input, owner: string) {
    const { id, email, name } = input;
    const { smtp, store } = this.host;
    if (!smtp) throw new RpcError("UNAVAILABLE", L("errors.imapNeedsDesktop"));
    const signal = this.host.signal(id);
    if (signal.aborted || !validSenderAddress(email)) throw expired();
    const sender = { email, name, id: crypto.randomUUID() };
    const now = this.host.now();
    while (this.recent.length && this.recent[0]! <= now - 60_000) this.recent.shift();
    if (this.recent.length >= 3 || this.pending.size >= 10) throw new RpcError("BAD_REQUEST", L("smtpSender.wait"));
    this.recent.push(now);
    this.pending.get(id)?.clear();
    const code = crypto.randomUUID().slice(0, 8).toUpperCase();
    const challenge = input.requestId;
    const expires = now + 600_000;
    const clear = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", clear);
      if (this.pending.get(id) === setup) this.pending.delete(id);
    };
    const timer = setTimeout(clear, expires - now);
    signal.addEventListener("abort", clear, { once: true });
    const setup: Setup = { input, owner, signal, sender, challenge, code, expires, clear, tries: 0, delivered: false };
    this.pending.set(id, setup);
    const senderLive = () => !signal.aborted && this.pending.get(id) === setup && this.host.now() < expires;
    try {
      const account = await store.accounts.get(id);
      if (!account || !senderLive()) throw expired();
      assertCanAddSender(account, sender);
      const address = { name: "", email };
      const result = await smtp({ ...credentials(input), senderLive }, {
        from: address, to: [address], cc: [], bcc: [], text: L("smtpSender.body", { code }).message,
        subject: L("smtpSender.subject").message, messageId: crypto.randomUUID() + "@" + email.split("@")[1],
        inReplyTo: null, references: [], providerThreadId: null,
      });
      if (result.rejected.length || result.recipientOutcomeUnknown || !senderLive()) throw expired();
      setup.delivered = true;
      return { challenge };
    } catch (error) {
      clear();
      if (error instanceof RpcError) throw error;
      throw new RpcError("BAD_REQUEST", L(error instanceof ProviderAuthError ? "smtpSender.auth" : "smtpSender.temporary"));
    }
  }

  disconnected(owner: string) {
    for (const setup of this.pending.values()) if (setup.owner === owner) setup.clear();
  }

  cancel({ id, challenge }: ParsedParamsOf<"accounts.cancelSender">, owner: string) {
    const setup = this.pending.get(id);
    if (setup?.challenge === challenge && setup.owner === owner) setup.clear();
  }

  async confirm({ id, challenge, code }: ParsedParamsOf<"accounts.confirmSender">, owner: string) {
    const setup = this.pending.get(id);
    if (!setup?.delivered || setup.owner !== owner || setup.challenge !== challenge || setup.signal.aborted || this.host.now() >= setup.expires) throw expired();
    if (setup.code !== code.toUpperCase()) {
      if (++setup.tries >= 5) { setup.clear(); throw expired(); }
      throw new RpcError("BAD_REQUEST", L("smtpSender.wrong"));
    }
    setup.clear();
    const { sender, input } = setup;
    const key = senderSecret(id, sender.id);
    const sealed = await this.host.secrets.seal(key, JSON.stringify({ id, sender, smtp: credentials(input) }), "signIn");
    if (setup.signal.aborted || this.host.now() >= setup.expires) throw expired();
    await this.commit(id, key, { sender, sealed });
  }

  async remove({ id, senderId }: ParsedParamsOf<"accounts.removeSender">) {
    const key = senderSecret(id, senderId);
    if (this.removing.has(key)) throw expired();
    this.removing.add(key);
    for (const c of this.active.get(key) ?? []) c.abort();
    try { await this.commit(id, key, { remove: senderId }); }
    finally { this.removing.delete(key); }
  }

  private async commit(id: number, key: string, change: Parameters<MailStore["accounts"]["changeSender"]>[1]) {
    const op = "sealed" in change ? "write" : "delete";
    try { await this.host.write(id, () => this.host.store.accounts.changeSender(id, change)); }
    catch (error) { this.host.secrets.committed(op, key, "signIn", "failed"); throw error; }
    this.host.secrets.committed(op, key, "signIn");
    await this.host.changed(op === "delete");
  }

  async deliver(id: number, ref: string, op: ProviderOp, live: () => boolean) {
    const payload = op.payload as SendPayload;
    const account = await this.host.store.accounts.get(id);
    const sender = account?.nativeSenders?.find((s) => sameSender(nativeRef(s), ref));
    const { smtp } = this.host;
    if (!smtp || !sender || sender.email !== payload.from.email || sender.name !== payload.from.name) throw gone();
    if (!live()) throw new SenderPaused();
    const key = senderSecret(id, sender.id);
    if (this.removing.has(key)) throw gone();
    const controller = new AbortController();
    const active = this.active.get(key) ?? new Set<AbortController>();
    active.add(controller);
    this.active.set(key, active);
    let paused = false;
    const senderLive = () => {
      paused ||= !live();
      return !paused && !controller.signal.aborted;
    };
    try {
      const record = JSON.parse(await this.host.open(key) ?? "null") as { id: number; sender: NativeSender; smtp: Input } | null;
      if (record?.id !== id || record.sender.id !== sender.id || record.sender.name !== sender.name || record.sender.email !== sender.email || !senderLive()) throw gone();
      const { warning } = await submitSmtp(smtp, { ...credentials(record.smtp), senderLive }, payload, op);
      return { warning };
    } catch (error) {
      // Never pass a server transcript or a sender's login refusal to the mailbox status machinery.
      if (error instanceof ProviderError && error.ambiguous) throw new ProviderError(L("smtpSender.unknown"), false, true);
      if (controller.signal.aborted) throw gone();
      if (paused || !live()) throw new SenderPaused();
      if (error instanceof ProviderError && error.i18n?.key === "smtpSender.gone") throw gone();
      if (error instanceof ProviderError && error.retryable) throw ProviderError.deferred(L("smtpSender.temporary"));
      throw new ProviderError(L("smtpSender.refused"), false);
    } finally {
      active.delete(controller);
      if (!active.size) this.active.delete(key);
    }
  }
}
