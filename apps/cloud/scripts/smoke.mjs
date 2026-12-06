/**
 * `pnpm --filter @terno/cloud smoke` (plan 298): against the running local Worker and Creem's test mode, creates an
 * install and a checkout and prints only the checkout URL (pay it with Creem's test card, 4111 1111 1111 1111), then
 * asks claims/status until the claim is paid or the time runs out, and prints the state. The install's and the
 * claim's secrets stay in this process.
 *
 *   --origin <url>     the Worker (default http://127.0.0.1:8789)
 *   --timeout <min>    how long to wait for the payment (default 15)
 *   --no-wait          stop after printing the URL
 *   --live             production (plan 340): one monthly checkout in Creem's live mode, left unpaid; its URL is
 *                      checked (Creem's own HTTPS page) and never printed
 */
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { origin: { type: "string", default: "http://127.0.0.1:8789" }, timeout: { type: "string", default: "15" }, "no-wait": { type: "boolean", default: false }, live: { type: "boolean", default: false } } });
const origin = new URL(values.origin).origin;
// plan 340 (Codex's code review, 12): production is smoked only as production (one live checkout, nothing printed), and
// --live means production
if ((origin === "https://cloud.terno.app") !== values.live) {
  console.error(values.live ? "smoke: --live is for https://cloud.terno.app" : "smoke: https://cloud.terno.app is Creem's live mode: pass --live (one checkout, left unpaid, not printed)");
  process.exit(1);
}

async function post(path, body, auth) {
  const res = await fetch(`${origin}${path}`, { method: "POST", headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) }, body: JSON.stringify(body), redirect: "error" });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${path}: ${res.status} ${json?.error ?? ""}`.trim());
  return json;
}

try {
  const { installId, installSecret } = await post("/v1/installs", {});
  const auth = `Install ${installId}:${installSecret}`;
  const { claimId, claimSecret, checkoutUrl } = await post("/v1/checkout", {}, auth);
  if (values.live) {
    const page = new URL(checkoutUrl);
    if (page.protocol !== "https:" || !(page.hostname === "creem.io" || page.hostname.endsWith(".creem.io"))) throw new Error("the checkout isn't on Creem's own page");
    console.log("smoke: an install and a live monthly checkout were made (left unpaid)");
    process.exit(0);
  }
  console.log(checkoutUrl);
  // plan 307: yearly sells too, as its own checkout (never the monthly one offered again); made, not printed (Codex
  // review #12: the run below waits on the monthly one it printed)
  const yearly = await post("/v1/checkout", { interval: "year" }, auth);
  if (yearly.interval !== "year" || yearly.checkoutUrl === checkoutUrl) throw new Error("smoke: the yearly checkout isn't yearly");
  if (values["no-wait"]) process.exit(0);
  console.error(`Waiting for the payment (up to ${values.timeout} min)…`);
  const deadline = Date.now() + Number(values.timeout) * 60_000;
  let state = "pending";
  while (Date.now() < deadline) {
    ({ state } = await post("/v1/claims/status", { claimId, claimSecret }, auth));
    if (state !== "pending") break;
    await new Promise((r) => setTimeout(r, 5_000));
  }
  console.log(`claim: ${state}`);
  process.exit(state === "paid" || state === "redeemed" ? 0 : 2);
} catch (error) {
  console.error(`smoke: ${error.message}${error.cause ? ` (${error.cause.code ?? error.cause.message})` : ""}`);
  process.exit(1);
}
