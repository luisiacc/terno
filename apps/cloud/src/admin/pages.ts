/**
 * Plan 301: the admin's pages, in English (the owner's tool, not the product: revision 11 and the plan's Copy).
 */
import { appleIntervalOf } from "@terno/cloud-protocol";
import type { SubscriptionRow } from "../billing";
import type { Eligibility } from "../eligibility";
import type { ActionName } from "./actions";
import { day, dollars, href, html, time, type Html, type PageContent } from "./html";

const page = (title: string, body: Html): PageContent => ({ title, body });
import { accountLabel, unproven, type AccountRow, type AccountView, type ClaimView, type LogEntry, type LookSubscription, type NeedsLook, type Overview } from "./read";
import { PLAN_ACTION_NAMES } from "./plans";

/** a notice above a page: what an action did, or why it didn't */
export type Notice = { kind: "good" | "bad"; text: string; detail?: string | null } | null;

const ACTION_NAMES: Record<ActionName, string> = {
  grant: "Gave Pro",
  end: "Ended Pro",
  undo_end: "Undid End Pro",
  move_grant: "Moved Pro",
  give_claim: "Gave a paid purchase",
  sign_out: "Signed out everywhere",
  lift: "Lifted the AI limit",
  resync: "Read again from Creem",
  set_email: "Set the address",
  restore: "Restored Pro after a refund or dispute",
  check_claim: "Checked with Creem",
};
/** plan 308: the Plans page's */
export const actionName = (a: string) => ACTION_NAMES[a as ActionName] ?? (PLAN_ACTION_NAMES as Record<string, string>)[a] ?? a;

function notice(n: Notice): Html {
  if (!n) return html``;
  return html`<div class="notice ${n.kind}" role="status"><strong>${n.text}</strong>${n.detail ? html`<div class="mono muted">${n.detail}</div>` : ""}</div>`;
}

const accountLink = (id: string, label: string | Html) => html`<a href="${href("/admin/account", { id })}">${label}</a>`;
/** plan 344: an account by its proven address, or "Not proven" and the address its purchase claimed */
const accountName = (a: AccountRow) => (unproven(a) ? html`<span class="muted">Not proven</span> ${a.claimed_email ?? "no address claimed"}` : a.email);
const claimLink = (id: string) => html`<a class="mono" href="${href("/admin/claim", { id })}">${id}</a>`;

/** a purchase's own ids at Creem, as its dashboard shows them, to match a payment to it */
function creemIds(c: { customer_id: string | null; subscription_id: string | null; checkout_id: string | null }): Html {
  const line = (label: string, id: string | null) => (id ? html`<div><span class="muted">${label}</span> ${id}</div>` : "");
  return html`${line("customer", c.customer_id)}${line("subscription", c.subscription_id)}${line("checkout", c.checkout_id)}`;
}

function searchForm(q = ""): Html {
  return html`<form class="search" method="get" action="/admin"><label class="muted" for="q" style="align-self:center">Find</label><input id="q" name="q" value="${q}" placeholder="Email, or an id: account, purchase, Creem customer, subscription or checkout, or an App Store original transaction" autocomplete="off"><button type="submit">Search</button></form>`;
}

/** Plan 349: a listed subscription: its id, who holds it (or nobody), its purchase, and when Creem was last read */
function lookRow(s: LookSubscription, next: Html | string): Html {
  const where = s.account_id ? accountLink(s.account_id, s.label ?? s.account_id) : s.claim_id ? html`nobody · ${claimLink(s.claim_id)}` : html`<span class="muted">nobody, no purchase here</span>`;
  return html`<tr><td class="mono">${s.id}${subIds(s)}</td><td>${where}</td><td>${s.status}${s.revoked ? html` · <span class="bad">${s.revoked}</span>` : ""}${s.suspended_at ? html` · <span class="bad">ended here</span>` : ""}</td><td>${time(s.synced_at)}</td><td class="muted">${next}</td></tr>`;
}

const LOOK_HEAD = html`<thead><tr><th>Subscription</th><th>Held by</th><th>As last read</th><th>Read from Creem</th><th>Next</th></tr></thead>`;
const TWICE_LABEL = { account: "One account", customer: "One Creem customer", address: "One address, several accounts" } as const;
const CANT_LABEL = { none: "nothing for a code to go to", taken: "its address has its own account", shadowed: "another purchase's account claims the address first" } as const;

/** Plan 349: what the stored state shows going wrong, with the next step for each; nothing when all is well. */
function needsLookSection(l: NeedsLook): Html {
  const lists: Html[] = [];
  if (l.chargedNoPro.length)
    lists.push(html`<h3>Charged, no Pro</h3><p class="muted">Creem was still billing these when last read, but they give no Pro (refunded, disputed, or ended here). Read again from Creem; then cancel it in Creem, or restore Pro once a payment has gone through since.</p>
      <table>${LOOK_HEAD}<tbody>${l.chargedNoPro.map((s) => lookRow(s, s.revoked ? "Read again; cancel in Creem or Restore" : "Cancel in Creem, or Undo End Pro"))}</tbody></table>`);
  if (l.nobodyHas.length)
    lists.push(html`<h3>Paid for, nobody has it</h3><p class="muted">These give Pro, but no account holds them and the app won't start them (no purchase within its 30 days). Find the payer in Creem by the customer id, then give it to their address.</p>
      <table>${LOOK_HEAD}<tbody>${l.nobodyHas.map((s) =>
        // Codex code review #8: one with no purchase here has no page of its own, so its Move is here
        lookRow(s, s.claim_id ? (s.claim_status === "paid" ? "Open the purchase: Give it to their address" : "Open the purchase: Move Pro to their address") : moveForm(s, "overview")),
      )}</tbody></table>`);
  if (l.twice.length)
    lists.push(html`<h3>Billed twice</h3><p class="muted">More than one subscription still billing for the same person. Refund and cancel the extra one in Creem. One address across accounts is a lead, not proof: check the payers in Creem.</p>
      <table><thead><tr><th>What</th><th>Who</th><th>Subscriptions</th></tr></thead><tbody>${l.twice.map(
        (t) => html`<tr><td>${TWICE_LABEL[t.kind]}</td><td>${t.kind === "account" ? accountLink(t.key, t.label ?? t.key) : html`<a class="mono" href="${href("/admin", { q: t.key })}">${t.key}</a>`}</td><td>${t.n}</td></tr>`,
      )}</tbody></table>`);
  if (l.cantRestore.length)
    lists.push(html`<h3>Can't be restored</h3><p class="muted">Pro started on one Mac, but a code from another Mac can't reach this account. Set its address (a code to it then proves it), or move Pro to the address its owner uses.</p>
      <table><thead><tr><th>Account</th><th>Why</th><th>Since</th></tr></thead><tbody>${l.cantRestore.map(
        (a) => html`<tr><td>${accountLink(a.id, accountName(a))}</td><td>${CANT_LABEL[a.why]}</td><td>${day(a.created_at)}</td></tr>`,
      )}</tbody></table>`);
  return lists.length ? html`<h2>Needs a look</h2>${lists}` : html``;
}

export function overviewPage(o: Overview, now: number, q: string, found: { email: string; id: string; created_at: number }[] | null, look: NeedsLook): PageContent {
  // plan 349: past their 30 days, the ones still giving Pro are under "Needs a look" (Paid for, nobody has it)
  const within = o.unredeemed.filter((c) => c.expires_at > now);
  const unredeemedTable = (rows: typeof o.unredeemed) =>
    html`<table><thead><tr><th>Purchase</th><th>Paid</th><th>Redeemable until</th><th>In Creem</th></tr></thead><tbody>${rows.map(
      (c) =>
        html`<tr><td>${claimLink(c.id)}</td><td>${time(c.paid_at)}</td><td>${day(c.expires_at)}</td><td class="mono">${creemIds(c)}</td></tr>`,
    )}</tbody></table>`;
  return page(
    "Overview",
    html`<h1>Overview</h1>
      <p class="muted">Accounts, purchases and Pro. Production's data is Creem's live mode (real money); every other is its test mode.</p>
      ${searchForm(q)}
      ${found === null
        ? ""
        : found.length === 0
          ? html`<p class="muted">Nothing matches that.</p>`
          : html`<table><thead><tr><th>Email</th><th>Account</th><th>Since</th></tr></thead><tbody>${found.map(
              (a) => html`<tr><td>${accountLink(a.id, accountName(a))}</td><td class="mono">${a.id}</td><td>${day(a.created_at)}</td></tr>`,
            )}</tbody></table>`}
      <div class="stats">
        <div class="stat"><b>${o.accounts}</b><span class="muted">Accounts</span></div>
        <div class="stat"><b>${o.proNow}</b><span class="muted">Pro now</span></div>
        <div class="stat"><b>${o.waiting}</b><span class="muted">Paid, not redeemed</span></div>
        <div class="stat"><b>${dollars(o.spentThisMonth)}</b><span class="muted">AI spend this month</span></div>
      </div>
      <p class="muted">Last Creem event processed: ${look.lastEvent ? time(look.lastEvent) : "none yet"}. Failed deliveries are in Creem's dashboard, under webhooks.</p>
      ${needsLookSection(look)}
      <h2>Paid, not redeemed</h2>
      <p class="muted">Someone paid and Pro hasn't started yet (within 30 days the app starts it by itself once it's opened with an email account). Find the payment in Creem's dashboard by the payer's email, and match it here by its customer, subscription or checkout id (or paste any of them into Find). Open one to give it to an email.</p>
      ${within.length === 0 ? html`<p class="muted">None.</p>` : unredeemedTable(within)}
      <h2>Recent accounts</h2>
      ${o.recent.length === 0
        ? html`<p class="muted">No accounts yet.</p>`
        : html`<table><thead><tr><th>Email</th><th>Pro</th><th>Since</th></tr></thead><tbody>${o.recent.map(
            (a) =>
              html`<tr><td>${accountLink(a.id, accountName(a))}</td><td>${a.pro ? html`<span class="good">Pro</span> <span class="muted">${proWhen(a.pro, a.periodEnd)}</span>` : html`<span class="muted">Free</span>`}</td><td>${day(a.created_at)}</td></tr>`,
          )}</tbody></table>`}`,
  );
}

/** One action as a disclosure with its form: a reason always, and whatever else it needs. */
function actionForm(o: { action: ActionName; title: string; hint: string; back: string; target: Record<string, string>; fields?: Html; danger?: boolean; button: string }): Html {
  return html`<details class="action"><summary>${o.title}</summary><p class="muted">${o.hint}</p>
    <form method="post" action="/admin/action">
      <input type="hidden" name="action" value="${o.action}"><input type="hidden" name="back" value="${o.back}">
      ${Object.entries(o.target).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}
      ${o.fields ?? ""}
      <label>Reason (goes to the log)<input name="reason" required minlength="3" maxlength="500"></label>
      <button type="submit" class="${o.danger ? "danger" : "primary"}">${o.button}</button>
    </form></details>`;
}

/** Renewing: when it renews (Pro holds through the grace after). Not renewing: when Pro ends. */
function proWhen(elig: Eligibility, periodEnd: number | null): string {
  if (elig.status === "past_due") return `renewal failed; Pro until ${day(elig.until)}`;
  return elig.renews && periodEnd ? `renews ${day(periodEnd)}` : `until ${day(elig.until)}`;
}

function subscriptionState(s: AccountView["subscriptions"][number], now: number): Html {
  if (s.revoked) return html`<span class="bad">Ended by ${s.revoked}</span>`;
  if (s.suspended_at) return html`<span class="bad">Ended here ${day(s.suspended_at)}</span>`;
  if (s.elig && now < s.elig.until) return html`<span class="good">Pro</span> <span class="muted">${proWhen(s.elig, s.period_end)}</span>`;
  return html`<span class="muted">Not Pro</span>`;
}

/** where it came from, and how it's billed (plan 307; a Creem row from before plan 307 doesn't say; plan 461: Apple's too) */
const sourceLabel = (s: SubscriptionRow) =>
  (s.source === "grant"
    ? "Given here"
    : // plan 372: bought through Apple, and a TestFlight or App Review purchase says so ($1 of AI)
      s.source === "apple"
      ? `App Store · ${s.interval === "year" ? "yearly" : "monthly"}${s.store_env === "sandbox" ? " · Sandbox" : ""}`
      : s.interval === "year"
        ? "Creem · yearly"
        : s.interval === "month"
          ? "Creem · monthly"
          : "Creem") + (s.tier && s.tier !== "pro" ? ` · ${s.tier}` : "");

/** plan 372: what Pro comes from, in a sentence */
const fromLabel = (s: SubscriptionRow) => (s.source === "grant" ? "Pro given here" : s.source === "apple" ? "an App Store subscription" : "a Creem subscription");

/** a subscription's own ids: Creem's customer, or (plan 372) the App Store's original transaction, which App Store Connect finds */
const subIds = (s: SubscriptionRow) =>
  html`${s.customer_id ? html`<div class="muted">customer ${s.customer_id}</div>` : ""}${s.apple_original_tx ? html`<div class="muted">original transaction ${s.apple_original_tx}</div>` : ""}`;

function logTable(rows: (LogEntry & { email?: string | null })[], withAccount: boolean): Html {
  if (!rows.length) return html`<p class="muted">Nothing yet.</p>`;
  return html`<table><thead><tr><th>When</th><th>Action</th>${withAccount ? html`<th>Account</th>` : ""}<th>Reason</th><th>Detail</th></tr></thead><tbody>${rows.map(
    (r) =>
      html`<tr><td>${time(r.at)}</td><td>${actionName(r.action)}${r.subject ? html`<div class="mono muted">${r.subject}</div>` : ""}</td>${withAccount ? html`<td>${r.account_id ? accountLink(r.account_id, r.email ?? r.account_id) : "—"}</td>` : ""}<td>${r.reason}</td><td class="mono muted">${r.detail ?? ""}</td></tr>`,
  )}</tbody></table>`;
}

export function accountPage(v: AccountView, now: number, n: Notice): PageContent {
  const back = `account:${v.account.id}`;
  const target = { account: v.account.id };
  const hasCreem = v.subscriptions.some((s) => s.source === "creem");
  const b = v.budget;
  return page(
    accountLabel(v.account),
    html`<p><a href="${href("/admin")}">← Overview</a></p>
      <h1>${accountName(v.account)}</h1>
      <p class="muted"><span class="mono">${v.account.id}</span> · since ${day(v.account.created_at)}${unproven(v.account) ? html` · made by the purchase ${claimLink(v.account.started_by!)}; a code to its address proves it` : v.account.adopted_at ? html` · proven by a code ${day(v.account.adopted_at)}` : ""}</p>
      ${notice(n)}
      <p>${v.pro
        ? html`<span class="pill good">Pro</span> ${proWhen(v.pro.elig, v.pro.row.period_end)} · from ${fromLabel(v.pro.row)}`
        : html`<span class="pill">Free</span>`}</p>

      <h2>Subscriptions</h2>
      ${v.subscriptions.length === 0
        ? html`<p class="muted">None.</p>`
        : html`<table><thead><tr><th>Subscription</th><th>From</th><th>Status</th><th>Period</th><th>State</th><th>Read from Creem</th></tr></thead><tbody>${v.subscriptions.map(
            (s) =>
              html`<tr><td class="mono">${s.id}${subIds(s)}</td><td>${sourceLabel(s)}</td><td>${s.status}</td><td>${day(s.period_start)} – ${day(s.period_end)}</td><td>${subscriptionState(s, now)}</td><td>${s.source === "creem" ? time(s.synced_at) : s.source === "apple" ? html`<span class="muted">Apple's word</span> ${time(s.synced_at)}` : "—"}</td></tr>`,
          )}</tbody></table>`}

      <h2>Actions</h2>
      <p class="muted">When the app notices: Pro given or restored, the next time the app comes to the front (at most hourly) for an account it doesn't hold Pro for. Pro ended, AI requests are refused at once and the app follows within the hour (its next AI credential is refused, which makes it ask again); a request already under way finishes. Signed out, the app asks for a code at its next request. After the $50 guard, the app's AI stays paused until it restarts or the period ends, even once lifted.</p>
      <div class="actions">
        ${actionForm({ action: "grant", title: "Give Pro until a date", hint: "Pro without a purchase, not renewing. Creem never sees it.", back, target, button: "Give Pro", fields: html`<label>Until (the end of that day, UTC)<input type="date" name="until" required></label>` })}
        ${b ? actionForm({ action: "lift", title: "Lift this period's AI limit", hint: `Adds what's been spent so far, so the account has a fresh ${dollars(b.ceiling - b.lifted)} until ${day(b.end)}.`, back, target, button: "Lift the limit" }) : ""}
        ${hasCreem ? actionForm({ action: "resync", title: "Read again from Creem", hint: "Asks Creem for each of its subscriptions now and stores what it says.", back, target, button: "Read again" }) : ""}
        ${actionForm({ action: "sign_out", title: "Sign out everywhere", hint: "Every session and AI credential ends. The app asks for a code next time.", back, target, danger: true, button: "Sign out everywhere" })}
        ${v.subscriptions.map((s) =>
          s.suspended_at
            ? actionForm({ action: "undo_end", title: `Undo End Pro on ${s.id}`, hint: "Pro comes back by the usual rule (a refund still counts).", back, target: { subscription: s.id }, button: "Undo" })
            : s.elig && now < s.elig.until
              ? actionForm({
                  action: "end",
                  title: `End Pro now on ${s.id}`,
                  hint:
                    s.source === "creem"
                      ? `Ends Pro here only. Billing isn't touched: cancel or refund it in Creem's dashboard too (customer ${s.customer_id ?? "unknown"}).`
                      : s.source === "apple"
                        ? "Ends Pro here only. Apple keeps billing: the person cancels in their Apple ID's subscriptions, and refunds are Apple's (reportaproblem.apple.com)."
                        : "The grant stops now.",
                  back,
                  target: { subscription: s.id },
                  danger: true,
                  button: "End Pro now",
                })
              : "",
        )}
        ${v.subscriptions.filter((s) => s.source === "creem" && s.revoked).map((s) => restoreForm(s.id, back))}
        ${v.subscriptions.filter((s) => s.source === "grant" || !s.revoked).map((s) => moveForm(s, back))}
        ${actionForm({
          action: "set_email",
          title: unproven(v.account) ? "Set the address" : "Change the address",
          hint: unproven(v.account)
            ? "The address a code proves this account by. Its owner then restores Pro on any Mac with a code to it. Refused when that address has its own account (move Pro there instead)."
            : "Who signs in to this account changes: every session ends now, and its owner signs in again with a code to the new address. Check it's them first (reply from the old address, or Creem's receipt).",
          back,
          target,
          button: unproven(v.account) ? "Set it" : "Change it",
          fields: html`<label>Email<input type="email" name="email" required></label>`,
        })}
      </div>

      <h2>AI this period</h2>
      ${b
        ? html`<p>${dollars(b.spent)} spent${b.inFlight ? html` and ${dollars(b.inFlight)} in flight` : ""} of ${dollars(b.ceiling)}${b.lifted ? html` <span class="muted">(${dollars(b.ceiling - b.lifted)} plus ${dollars(b.lifted)} lifted)</span>` : ""} · the period ends ${day(b.end)}</p>
            <p class="muted mono">${b.period}</p>`
        : html`<p class="muted">Not Pro, so no AI through Terno.</p>`}
      <p><a href="${href("/admin/usage/account", { id: v.account.id })}">Usage: cost by month, feature and model →</a></p>

      <h2>Purchases</h2>
      ${v.claims.length === 0
        ? html`<p class="muted">None redeemed here.</p>`
        : html`<table><thead><tr><th>Purchase</th><th>Status</th><th>Paid</th><th>Redeemed</th></tr></thead><tbody>${v.claims.map(
            (c) => html`<tr><td>${claimLink(c.id)}</td><td>${c.status}</td><td>${time(c.paid_at)}</td><td>${time(c.redeemed_at)}</td></tr>`,
          )}</tbody></table>`}

      <h2>Sessions</h2>
      ${v.sessions.length === 0
        ? html`<p class="muted">None.</p>`
        : html`<table><thead><tr><th>Install</th><th>Signed in</th><th>Last used</th><th>State</th></tr></thead><tbody>${v.sessions.map(
            (s) =>
              html`<tr><td class="mono">${s.install_id}</td><td>${time(s.created_at)}</td><td>${time(s.used_at)}</td><td>${s.revoked_at ? html`<span class="muted">Signed out ${day(s.revoked_at)}</span>` : s.expires_at <= now ? html`<span class="muted">Expired</span>` : html`<span class="good">Live</span> <span class="muted">until ${day(s.expires_at)}</span>`}</td></tr>`,
          )}</tbody></table>`}

      <h2>Log</h2>
      ${logTable(v.log, false)}`,
  );
}

/** Plan 349: Pro (a grant, or a Creem subscription with its purchases and its customer's others here) to another address */
function moveForm(s: SubscriptionRow, back: string): Html {
  return actionForm({
    action: "move_grant",
    title: `Move ${s.id} to another email`,
    hint:
      s.source === "grant"
        ? "The account for that address is made if there's none."
        : s.source === "apple"
          ? "Its purchase and renewals go with it (one App Store subscription, one account). The account for that address is made if there's none; its AI limit starts fresh this period. Check it's the payer first (Apple's receipt email)."
          : "Its purchase, renewals, receipts and Manage subscription go with it, and so do this Creem customer's other subscriptions here. The account for that address is made if there's none; its AI limit starts fresh this period. Check it's the payer first (Creem's receipt).",
    back,
    target: { subscription: s.id },
    button: "Move",
    fields: html`<label>Email<input type="email" name="email" required></label>`,
  });
}

/** Plan 349: a refund or dispute undone, on Creem's word that a payment went through since */
function restoreForm(id: string, back: string): Html {
  return actionForm({
    action: "restore",
    title: `Restore Pro on ${id} after a refund or dispute`,
    hint: "Asks Creem first: only when it still gives Pro and its last payment is paid (a renewal went through since, or the dispute was won). A later refund or dispute ends it again. For goodwill within this period, give Pro until a date instead.",
    back,
    target: { subscription: id },
    button: "Restore Pro",
  });
}

export function claimPage(v: ClaimView, now: number, n: Notice): PageContent {
  const c = v.claim;
  const back = `claim:${c.id}`;
  const sub = v.subscription;
  return page(
    `Purchase ${c.id}`,
    html`<p><a href="${href("/admin")}">← Overview</a></p>
      <h1>Purchase</h1>
      <p class="mono muted">${c.id}</p>
      ${notice(n)}
      <table><tbody>
        <tr><th>Status</th><td>${c.status}${c.status === "paid" && c.expires_at <= now ? html` <span class="bad">(its 30 days are over: the app won't start it, the admin can still give it)</span>` : ""}</td></tr>
        <tr><th>Started</th><td>${time(c.created_at)} on install <span class="mono">${c.install_id}</span></td></tr>
        <tr><th>Creem customer</th><td class="mono">${c.customer_id ?? "—"}</td></tr>
        <tr><th>Creem checkout</th><td class="mono">${c.checkout_id ?? "—"}</td></tr>
        <tr><th>Paid</th><td>${time(c.paid_at)}</td></tr>
        <tr><th>Redeemable until</th><td>${day(c.expires_at)}</td></tr>
        <tr><th>Creem subscription</th><td class="mono">${c.subscription_id ?? "—"}${v.subscription ? html` <span class="muted">(${v.subscription.status})</span>` : ""}</td></tr>
        <tr><th>Account</th><td>${v.account ? accountLink(v.account.id, accountName(v.account)) : "—"}</td></tr>
      </tbody></table>
      <h2>Actions</h2>
      <div class="actions">
        ${(c.checkout_id || c.subscription_id) && appleIntervalOf(c.product) === null
          ? actionForm({ action: "check_claim", title: "Check with Creem", hint: c.status === "pending" ? "Asks Creem whether its checkout was paid, for a payment the app never confirmed." : "Reads its subscription from Creem again now.", back, target: { claim: c.id }, button: "Check" })
          : ""}
        ${c.status === "paid"
          ? actionForm({
              action: "give_claim",
              title: "Give it to an email",
              hint: "Redeems it for that address's account (made if there's none), as the app would after a code, after its 30 days too. Creem is asked first: its subscription must still give Pro. Its owner signs in with that address to use Pro.",
              back,
              target: { claim: c.id },
              button: "Give it",
              fields: html`<label>Email<input type="email" name="email" required></label>`,
            })
          : ""}
        ${sub && !sub.account_id && sub.source === "creem" ? (sub.revoked ? restoreForm(sub.id, back) : c.status !== "paid" ? moveForm(sub, back) : "") : ""}
      </div>
      <h2>Log</h2>
      ${logTable(v.log, true)}`,
  );
}

export function logListPage(rows: (LogEntry & { email: string | null })[], next: number | null): PageContent {
  return page(
    "Log",
    html`<h1>Log</h1><p class="muted">Every admin action, newest first.</p>${logTable(rows, true)}${next !== null ? html`<p><a href="${href("/admin/log", { before: next })}">Older →</a></p>` : ""}`,
  );
}

export function messagePage(title: string, text: string): PageContent {
  return page(title, html`<h1>${title}</h1><p>${text}</p>`);
}
