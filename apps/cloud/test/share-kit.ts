/** Plan 320: devices of one Terno account talking to its share object through the real Worker, signing as the app does. */
import { formatHlc, toBase64Url, type ShareSignedRoute } from "@terno/cloud-protocol";
import { deriveShareKeys, newRoot, signRequest, type ShareKeys } from "@terno/sync";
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
  async share(route: string, body: unknown, o: { keys?: ShareKeys; sigRoute?: ShareSignedRoute; epoch?: number; installId?: string; sig?: string } = {}): Promise<Answer> {
    const text = JSON.stringify(body);
    const headers: Record<string, string> = {};
    if (o.sig !== undefined) headers["x-terno-sig"] = o.sig;
    else if (o.keys) {
      const epoch = o.epoch ?? (body as { epoch?: number }).epoch ?? 1;
      headers["x-terno-sig"] = await signRequest(o.keys.signingKey, o.sigRoute ?? (route as ShareSignedRoute), epoch, o.installId ?? this.id, utf8.encode(text));
    }
    const res = await this.h.post(`/v1/share/${route}`, text, this.auth, headers);
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  }

  /** step-up, written as `step-up/verify` would (its own test sends the code) */
  async stepUp(at = Date.now()): Promise<void> {
    await this.h.db.prepare("UPDATE sessions SET step_up_at = ? WHERE install_id = ? AND account_id = ?").bind(at, this.id, this.accountId).run();
  }
}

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

/** A Pro account whose first device bootstrapped sharing (step-up, epoch 1) and has its pairing open. */
export async function bootstrapped(h: Harness, tag: string): Promise<{ email: string; O: Device; keys: ShareKeys; verifyKey: string; pairingId: string; nO: string }> {
  const address = email(tag);
  const pro = await proAccount(h, address);
  const O = new Device(h, pro.ins, pro.session, pro.accountId);
  await O.stepUp();
  const keys = await deriveShareKeys(newRoot());
  const verifyKey = toBase64Url(keys.verifyKey);
  const pairingId = pid();
  const nO = nonce();
  const res = await O.share("pair/open", { bootstrap: true, verifyKey, pairingId, nO }, { keys });
  if (res.status !== 200) throw new Error(`bootstrap: ${res.status} ${JSON.stringify(res.body)}`);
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
