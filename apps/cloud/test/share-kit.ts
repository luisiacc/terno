/** Plan 320: devices of one Terno account talking to its share object through the real Worker, signing as the app does. */
import { formatHlc, toBase64Url, type ShareSigRoute } from "@terno/cloud-protocol";
import { deriveShareKeys, joinProof, joinPublicKey, newRoot, signRequest, type ShareKeys } from "@terno/sync";
import { install, proAccount, signIn, type Harness, type Install } from "./harness";

const utf8 = new TextEncoder();
export const rand = (n = 32) => {
  const bytes = new Uint8Array(n);
  for (let i = 0; i < n; i += 65_536) crypto.getRandomValues(bytes.subarray(i, i + 65_536));
  return toBase64Url(bytes);
};
/** a nonce, a pairing id */
export const nonce = () => rand(16);
export const pid = () => `pair_${rand(12)}`;
export const DAY = 24 * 60 * 60_000;
/** hex SHA-256, as the Worker hashes a session token */
export async function sha256Hex(text: string): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", utf8.encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export const HOUR = 60 * 60_000;

export interface Answer {
  status: number;
  body: Record<string, any>;
}

export class Device {
  constructor(
    readonly h: Harness,
    readonly ins: Install,
    public session: string,
    readonly accountId: string,
  ) {}

  get id(): string {
    return this.ins.id;
  }

  get auth(): string {
    return `Session ${this.session}`;
  }

  /** a share route; with `keys`, signed as the app signs (the body's epoch, or 1 for the bootstrap) */
  async share(route: string, body: unknown, o: { keys?: ShareKeys; sigRoute?: ShareSigRoute; epoch?: number; installId?: string; sig?: string } = {}): Promise<Answer> {
    const text = JSON.stringify(body);
    const headers: Record<string, string> = {};
    if (o.sig !== undefined) headers["x-terno-sig"] = o.sig;
    else if (o.keys) {
      const epoch = o.epoch ?? (body as { epoch?: number }).epoch ?? 1;
      headers["x-terno-sig"] = await signRequest(o.keys.signingKey, o.sigRoute ?? (route as ShareSigRoute), epoch, o.installId ?? this.id, utf8.encode(text));
    }
    const res = await this.h.post(`/v1/share/${route}`, text, this.auth, headers);
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  }

  /** step-up, written as `step-up/verify` would (its own test sends the code) */
  async stepUp(at = Date.now()): Promise<void> {
    await this.h.db.prepare("UPDATE sessions SET step_up_at = ? WHERE install_id = ? AND account_id = ?").bind(at, this.id, this.accountId).run();
  }

  /** no step-up: a session signed in long enough ago (a fresh sign-in counts as step-up, §4.7 item 2) */
  async noStepUp(): Promise<void> {
    await this.h.db.prepare("UPDATE sessions SET step_up_at = NULL, created_at = created_at - 11 * 60000 WHERE install_id = ? AND account_id = ?").bind(this.id, this.accountId).run();
  }
}

const bytes = (n: number, v: number) => new Uint8Array(n).fill(v);

/** a mailbox-mode join as N asks it (§4.7 item 3), with the proof only its mailbox secret gives */
export async function askJoin(N: Device, o: { cN?: Uint8Array; seed?: Uint8Array } = {}): Promise<{ joinId: string; proof: string; nN: string; ek: string; cN: Uint8Array; seed: Uint8Array; res: Answer }> {
  const seed = o.seed ?? crypto.getRandomValues(new Uint8Array(32));
  const cN = o.cN ?? crypto.getRandomValues(new Uint8Array(32));
  const joinIdBytes = crypto.getRandomValues(new Uint8Array(16));
  const joinId = toBase64Url(joinIdBytes);
  const proof = toBase64Url(joinProof(cN, joinIdBytes));
  const nN = nonce();
  const ek = toBase64Url(joinPublicKey(seed));
  const res = await N.share("join/ask", { mode: "mailbox", joinId, nN, ek, ptr: { kind: "gmail", id: `m_${rand(8)}` }, proof });
  return { joinId, proof, nN, ek, cN, seed, res };
}
export { bytes };

/** another install signed in to the same Terno account (Pro is the account's) */
export async function another(h: Harness, of: Device, email: string): Promise<Device> {
  const ins = await install(h);
  const { session } = await signIn(h, ins, email);
  return new Device(h, ins, session, of.accountId);
}

export interface Shared {
  email: string;
  O: Device;
  N: Device;
  keys: ShareKeys;
  verifyKey: string;
}

let n = 0;
export const email = (tag: string) => `${tag}-${Date.now()}-${n++}@example.com`;

/**
 * A Pro account whose first device bootstrapped sharing (§4.7 item 4: for another install's mailbox join, whose proof it
 * read; that join then withdrawn) and has a pairing open, as a member.
 */
export async function bootstrapped(h: Harness, tag: string): Promise<{ email: string; O: Device; keys: ShareKeys; verifyKey: string; pairingId: string; nO: string }> {
  const address = email(tag);
  const pro = await proAccount(h, address);
  const O = new Device(h, pro.ins, pro.session, pro.accountId);
  await O.stepUp();
  const keys = await deriveShareKeys(newRoot());
  const verifyKey = toBase64Url(keys.verifyKey);
  const first = await another(h, O, address);
  const join = await askJoin(first);
  if (join.res.status !== 200) throw new Error(`join: ${join.res.status} ${JSON.stringify(join.res.body)}`);
  const boot = await O.share("bootstrap", { joinId: join.joinId, proof: join.proof, verifyKey }, { keys });
  if (boot.status !== 200) throw new Error(`bootstrap: ${boot.status} ${JSON.stringify(boot.body)}`);
  await first.share("join/cancel", { joinId: join.joinId });
  const pairingId = pid();
  const nO = nonce();
  const res = await O.share("pair/open", { epoch: 1, pairingId, nO }, { keys });
  if (res.status !== 200) throw new Error(`open: ${res.status} ${JSON.stringify(res.body)}`);
  return { email: address, O, keys, verifyKey, pairingId, nO };
}

/** CPace's four messages through the object, in order (the object only keeps the order) */
export async function exchange(O: Device, N: Device, pairingId: string): Promise<void> {
  for (const [step, by] of [["ya", N], ["yb", O], ["confirmN", N], ["confirmO", O]] as const) {
    const res = await by.share("pair/msg", { pairingId, step, data: rand(32) });
    if (res.status !== 200) throw new Error(`${step}: ${res.status} ${JSON.stringify(res.body)}`);
  }
}

/** Bootstrapped, and a second device added by a code: two members of epoch 1. */
export async function shared(h: Harness, tag: string): Promise<Shared> {
  const b = await bootstrapped(h, tag);
  const N = await another(h, b.O, b.email);
  const joined = await N.share("pair/join", { nN: nonce() });
  if (joined.status !== 200) throw new Error(`join: ${joined.status}`);
  await exchange(b.O, N, b.pairingId);
  const commit = await b.O.share("pair/commit", { epoch: 1, pairingId: b.pairingId, installN: N.id, sealed: rand(80) }, { keys: b.keys });
  if (commit.status !== 200) throw new Error(`commit: ${commit.status}`);
  return { email: b.email, O: b.O, N, keys: b.keys, verifyKey: b.verifyKey };
}

export const hlc = (wall: number, installId: string, counter = 0) => formatHlc({ wall, counter, installId });

/** a record as a device pushes it */
export const record = (o: { id?: string; kind?: string; holds?: string; wall?: number; by?: string; ct?: string; expires?: number; thread?: 0 | 1 | 2 } = {}) => ({
  id: o.id ?? rand(),
  kind: o.kind ?? "setting",
  holds: o.holds ?? "",
  hlc: hlc(o.wall ?? Date.now(), o.by ?? "inst_testdevice"),
  ct: o.ct ?? rand(64),
  ...(o.expires !== undefined ? { expires: o.expires } : {}),
  ...(o.thread !== undefined ? { thread: o.thread } : {}),
});

/** the account's object's own SQL (the test hook) */
export async function objectSql(h: Harness, accountId: string, sql: string, ...params: unknown[]): Promise<Record<string, any>[]> {
  return (await (await h.shareObject(accountId)).debug({ sql, params })) as Record<string, any>[];
}

export async function advance(h: Harness, accountId: string, ms: number): Promise<void> {
  await (await h.shareObject(accountId)).debug({ advance: ms });
}

export async function alarmOf(h: Harness, accountId: string): Promise<{ alarmAt: number | null; waiting: number }> {
  return (await (await h.shareObject(accountId)).debug({})) as { alarmAt: number | null; waiting: number };
}
