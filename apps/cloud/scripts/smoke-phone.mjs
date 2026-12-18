/** pnpm --filter @terno/cloud exec tsx scripts/smoke-phone.mjs
 * Staging only. Two synthetic installs, real login, pairing and encrypted record storage. Never sends to APNs.
 */
import { spawnSync } from "node:child_process";
import { toBase64Url, fromBase64Url } from "@terno/cloud-protocol";
import { deriveShareKeys, newRoot, sealRecord, openRecord } from "@terno/sync";
import { Device, askJoin, exchange, pid, nonce, record, rand } from "../test/share-kit.ts";

const origin = "https://cloud.staging.terno.app";
const tag = crypto.randomUUID();
const email = `smoke-phone-${tag}@example.com`;
const grant = `grant_${tag}`;
const account = `(SELECT id FROM accounts WHERE email = '${email}')`;
function sql(command) {
  const out = spawnSync("wrangler", ["d1", "execute", "DB", "--remote", "--env", "staging", "--json", "--command", command], { encoding: "utf8" });
  if (out.status !== 0) throw new Error("Staging D1 operation failed");
  return JSON.parse(out.stdout)[0].results;
}
const h = {
  async post(path, body, auth, headers) {
    const res = await fetch(origin + path, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(20000),
      headers: { "content-type": "application/json", ...(auth && { authorization: auth }), ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${path} HTTP ${res.status} ${(await res.json().catch(() => null))?.error ?? ""}`);
    return res;
  },
};
async function device() {
  const { installId, installSecret } = await (await h.post("/v1/installs", {})).json();
  const auth = `Install ${installId}:${installSecret}`;
  await h.post("/v1/auth/code", { email }, auth);
  const result = spawnSync(process.execPath, ["scripts/last-code.mjs", "--env", "staging", email], { encoding: "utf8" });
  const code = /^\d{6}/.exec(result.stdout)?.[0];
  if (!code) throw new Error("Synthetic staging code unavailable");
  const { session, accountId } = await (await h.post("/v1/auth/code/verify", { email, code }, auth)).json();
  return new Device(h, { id: installId, auth }, session, accountId);
}
try {
  const O = await device();
  const N = await device();
  const now = Date.now();
  sql(`INSERT INTO subscriptions(id,account_id,status,period_start,period_end,creem_updated_at,eligible_until,synced_at,source)
    VALUES ('${grant}',${account},'granted',${now},${now + 600000},0,${now + 600000},${now},'grant')`);
  const keys = await deriveShareKeys(newRoot());
  const { joinId, proof } = await askJoin(N);
  await O.share("bootstrap", { joinId, proof, verifyKey: toBase64Url(keys.verifyKey) }, { keys });
  await N.share("join/cancel", { joinId });
  const pairingId = pid();
  await O.share("pair/open", { epoch: 1, pairingId, nO: nonce() }, { keys });
  await N.share("pair/join", { nN: nonce() });
  await exchange(O, N, pairingId);
  await O.share("pair/commit", { epoch: 1, pairingId, installN: N.id, sealed: rand(80) }, { keys });
  console.log("Synthetic staging members paired");
  const phone = async (input) => (await N.share("phone", input)).body;
  const registered = await phone({ epoch: 1, target: { token: "0".repeat(64), sandbox: true } });
  if (!registered.registered || registered.delivered) throw new Error("Expected a fresh destination");
  const row = record({ kind: "act", by: O.id });
  const ad = { epoch: 1, kind: row.kind, id: fromBase64Url(row.id), hlc: row.hlc, holds: row.holds };
  const body = new TextEncoder().encode(JSON.stringify({ done: true }));
  row.ct = toBase64Url(await sealRecord(keys.kSeal, ad, body));
  const started = Date.now();
  await O.share("records/push", { epoch: 1, records: [row] }, { keys });
  while (!(await phone({ status: true })).delivered) {
    if (Date.now() - started > 20000) throw new Error("Staging alarm did not deliver");
    await new Promise((resolve) => setTimeout(resolve, 750));
  }
  console.log("Staging receipt after signed decision in", Date.now() - started, "ms");
  const page = (await N.share("records/pull", { kinds: ["act"], cursors: [{ holds: "", after: 0 }] })).body;
  if (page.records.length !== 1 || page.records[0].id !== row.id ||
      !Buffer.from(body).equals(await openRecord(keys.kSeal, ad, fromBase64Url(page.records[0].ct)))) throw new Error("Decision round trip failed");
  if ((await phone({ epoch: 1, target: null })).registered) throw new Error("Withdrawal failed");
  console.log("Decrypted decision and withdrew destination");
} finally {
  // The normal share cron wipes the expired fixture object. No permission to use either session remains.
  sql(`DELETE FROM subscriptions WHERE id = '${grant}' AND account_id = ${account};
    DELETE FROM sessions WHERE account_id = ${account};
    UPDATE share_objects SET pro_seen_at = 0 WHERE account_id = ${account};
    DELETE FROM dev_outbox WHERE to_email = '${email}';
    DELETE FROM email_challenges WHERE email = '${email}'`);
  console.log("Removed synthetic grant and sessions and scheduled object cleanup");
}
