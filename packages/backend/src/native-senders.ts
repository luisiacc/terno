import { connectionMembers, nativePrefs, nativeRef, sameNativeSender, sameSender, senderConnection, SMTP_PRESETS, validSenderAddress, type NativeSender } from "@terno/core";
import { RpcError, smtpLogin, type ParsedParamsOf } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import { ProviderAuthError, ProviderError, submitSmtp, type ProviderOp, type ProviderRegistry, type SendPayload } from "@terno/mail/portable";
import { assertCanAddSender, senderSecret, type MailStore, type SenderChange, type SenderSnapshot } from "@terno/store";
import { SecretUnreadableError } from "./keychain";
import { SecretStorageError, type SecretAccess } from "./secret-access";

type Input = ParsedParamsOf<"accounts.testSender">;
type Login = ReturnType<typeof smtpLogin.parse>;
interface Setup {
  login?: Login;
  expected?: SenderSnapshot;
  sender: NativeSender;
  owner: string;
  code: string;
  challenge: string;
  tries: number;
  expires: number;
  live(): boolean;
  clear(): void;
  delivered: boolean;
}
interface Host {
  smtp?: ProviderRegistry["smtp"];
  store: MailStore;
  secrets: SecretAccess;
  open(name: string): Promise<{ plain: string; blob: Uint8Array } | null>;
  signal(id: number): AbortSignal;
  write(id: number, work: () => Promise<void>): Promise<void>;
  changed(removed: boolean): Promise<void>;
  now(): number;
}

export class SenderPaused extends Error {}

const expired = () => new RpcError("BAD_REQUEST", L("smtpSender.expired"));
const gone = () => new ProviderError(L("smtpSender.gone"), false);
function credentials(input: Exclude<Input, { connectionId: string }>): Login {
  if ("preset" in input) {
    return input.preset === "cloudflare" ? { ...SMTP_PRESETS.cloudflare, password: input.password }
      : { ...SMTP_PRESETS.smtp2go, user: input.user, password: input.password };
  }
  const { host, port, secure, user, password } = input;
  return { host, port, secure, user, password };
}

/** Legacy single-sender records become shared only after another address is confirmed. */
function readLogin(plain: string, id: number, connectionId: string, members: readonly NativeSender[]): Login | null {
  try {
    const record = JSON.parse(plain);
    if (record.id !== id || !members.length) return null;
    const legacy = record.sender !== undefined && record.connectionId === undefined;
    if ((legacy ? record.sender.id : record.connectionId) !== connectionId) return null;
    const { nativeSenders } = nativePrefs(JSON.stringify(legacy ? [record.sender] : record.senders));
    if (!nativeSenders || members.some((s) => !nativeSenders.some((grant) => sameNativeSender(s, grant)))) return null;
    const parsed = smtpLogin.safeParse(record.smtp);
    if (!parsed.success) return null;
    const login = parsed.data;
    const { preset } = members[0]!;
    if (preset) {
      const server = SMTP_PRESETS[preset];
      if (login.host !== server.host || login.port !== server.port || !login.secure || ("user" in server && login.user !== server.user)) return null;
    }
    return login;
  } catch { return null; }
}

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
    const sender: NativeSender = {
      email, name, id: crypto.randomUUID(),
      ...("connectionId" in input && { connectionId: input.connectionId }),
      ...("preset" in input && { preset: input.preset }),
    };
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
    const senderLive = (): boolean => !signal.aborted && this.pending.get(id) === setup && this.host.now() < expires;
    const setup: Setup = { owner, live: senderLive, sender, challenge, code, expires, clear, tries: 0, delivered: false };
    this.pending.set(id, setup);
    try {
      const account = await store.accounts.get(id);
      if (!account || !senderLive()) throw expired();
      assertCanAddSender(account, sender);
      if ("connectionId" in input) {
        const members = connectionMembers(account, input.connectionId);
        if (!members.length || members.some((s) => this.removing.has(senderSecret(id, s.id)))) throw expired();
        const opened = await this.host.open(senderSecret(id, input.connectionId));
        const login = opened && readLogin(opened.plain, id, input.connectionId, members);
        if (!opened || !login || !senderLive()) throw new RpcError("BAD_REQUEST", L("smtpSender.changed"));
        if (members[0]!.preset) sender.preset = members[0]!.preset;
        setup.expected = { members, blob: opened.blob };
        setup.login = login;
      } else setup.login = credentials(input);
      const address = { name: "", email };
      const result = await smtp({ ...setup.login, senderLive }, {
        from: address, to: [address], cc: [], bcc: [], text: L("smtpSender.body", { code }).message,
        subject: L("smtpSender.subject").message, messageId: crypto.randomUUID() + "@" + email.split("@")[1],
        inReplyTo: null, references: [], providerThreadId: null,
      });
      if (result.rejected.length || result.recipientOutcomeUnknown || !senderLive()) throw expired();
      setup.delivered = true;
      return { challenge };
    } catch (error) {
      const live = senderLive();
      clear();
      if (!live) throw expired();
      if (error instanceof RpcError) throw error;
      if (error instanceof ProviderAuthError) {
        throw new RpcError("BAD_REQUEST", L(sender.preset === "cloudflare" ? "smtpSender.tokenRefused" : "smtpSender.auth"));
      }
      throw new RpcError("BAD_REQUEST", L("smtpSender.temporary"));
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
    if (!setup?.delivered || setup.owner !== owner || setup.challenge !== challenge || !setup.live() || !setup.login) throw expired();
    if (setup.code !== code.toUpperCase()) {
      if (++setup.tries >= 5) { setup.clear(); throw expired(); }
      throw new RpcError("BAD_REQUEST", L("smtpSender.wrong"));
    }
    // Consume the proof now, but allow cancellation until the transaction actually runs.
    setup.delivered = false;
    const { sender, expected, login } = setup;
    const connectionId = senderConnection(sender);
    const key = senderSecret(id, connectionId);
    const check = () => { if (!setup.live()) throw expired(); };
    try {
      const senders = [...(expected?.members ?? []), sender];
      const sealed = await this.host.secrets.seal(key, JSON.stringify({ id, connectionId, senders, smtp: login }), "signIn");
      check();
      await this.commit(id, key, { sender, sealed, expected, check });
    } finally { setup.clear(); }
  }

  async remove({ id, senderId }: ParsedParamsOf<"accounts.removeSender">) {
    const submission = senderSecret(id, senderId);
    if (this.removing.has(submission)) throw expired();
    this.removing.add(submission);
    for (const c of this.active.get(submission) ?? []) c.abort();
    const signal = this.host.signal(id);
    const check = () => { if (signal.aborted) throw expired(); };
    try {
      const account = await this.host.store.accounts.get(id);
      const sender = account?.nativeSenders?.find((s) => s.id === senderId);
      if (!account || !sender) throw new RpcError("NOT_FOUND", L("smtpSender.gone"));
      const connectionId = senderConnection(sender);
      const key = senderSecret(id, connectionId);
      const pending = this.pending.get(id);
      if (pending?.sender.connectionId === connectionId) pending.clear();
      const members = connectionMembers(account, connectionId);
      const change: SenderChange = { remove: senderId, expected: { members }, check };
      if (members.length > 1) {
        // If the keychain is unavailable, leave the opaque login for siblings. Only live grants can be used.
        const opened = await this.host.open(key).catch((error) => {
          if (error instanceof SecretUnreadableError) return null;
          throw error;
        });
        const senders = members.filter((s) => s.id !== senderId);
        const smtp = opened && readLogin(opened.plain, id, connectionId, senders);
        if (opened && smtp) {
          change.expected = { members, blob: opened.blob };
          try {
            change.sealed = await this.host.secrets.seal(key, JSON.stringify({ id, connectionId, senders, smtp }), "signIn");
          } catch (error) {
            if (!(error instanceof SecretStorageError)) throw error;
          }
        }
      }
      check();
      await this.commit(id, key, change);
    } finally { this.removing.delete(submission); }
  }

  private async commit(id: number, key: string, change: SenderChange) {
    const op = change.sealed ? "write" : change.expected?.members.length === 1 ? "delete" : undefined;
    try { await this.host.write(id, () => this.host.store.accounts.changeSender(id, change)); }
    catch (error) { if (op) this.host.secrets.committed(op, key, "signIn", "failed"); throw error; }
    if (op) this.host.secrets.committed(op, key, "signIn");
    await this.host.changed("remove" in change);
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
      const connectionId = senderConnection(sender);
      const opened = await this.host.open(senderSecret(id, connectionId));
      const login = opened && readLogin(opened.plain, id, connectionId, [sender]);
      if (!login || !senderLive()) throw gone();
      const { warning } = await submitSmtp(smtp, { ...login, senderLive }, payload, op);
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
