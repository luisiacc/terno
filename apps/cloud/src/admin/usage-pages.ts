/**
 * Plan 305: the usage pages. Metrics only: what Terno AI cost, per user, feature and model, from the totals. No content
 * exists to show: none is stored.
 */
import { barChart, lineChart, meter, share, type Point } from "./charts";
import { day, href, html, type Html, type PageContent } from "./html";
import { accountLabel, type AccountView } from "./read";
import {
  addMonths,
  avgDuration,
  avgFirstByte,
  cacheRate,
  D1_MAX_BYTES,
  GROUPINGS,
  perCall,
  NEAR_GUARD,
  monthPrice,
  PRO_PRICE_MICROS,
  TOP,
  type AccountUsage,
  type Counters,
  type GroupRow,
  type Grouping,
  type UsageOverview,
  type UserRow,
} from "./usage-read";

// ---- formats

/** dollars: cents from a dollar up, more places below one, so a call's cost isn't shown as $0.00 */
export function money(micros: number): string {
  const d = micros / 1_000_000;
  if (d === 0) return "$0";
  if (Math.abs(d) >= 1) return `${d < 0 ? "−" : ""}$${Math.abs(d).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (Math.abs(d) >= 0.01) return `${d < 0 ? "−" : ""}$${Math.abs(d).toFixed(2)}`;
  return `${d < 0 ? "−" : ""}$${Math.abs(d).toPrecision(2)}`;
}
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat("en-US");
export const count = (v: number): string => (v < 10_000 ? whole.format(v) : compact.format(v));
/** a share; one that isn't nothing never shows as 0% */
const pct = (v: number | null): string => (v === null ? "—" : v > 0 && v < 0.005 ? "<1%" : `${Math.round(v * 100)}%`);
const ms = (v: number | null): string => (v === null ? "—" : v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`);
const bytes = (v: number): string => (v >= 1024 ** 3 ? `${(v / 1024 ** 3).toFixed(2)} GB` : v >= 1024 ** 2 ? `${(v / 1024 ** 2).toFixed(1)} MB` : `${Math.max(1, Math.round(v / 1024))} KB`);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthIndex = (m: string) => Number(m.slice(5, 7)) - 1;
const short = (m: string) => MONTHS[monthIndex(m)]!;
export const longMonth = (m: string) => `${LONG[monthIndex(m)]!} ${m.slice(0, 4)}`;
/** "Jan" on the axis, with the year where it turns (the first column's year is in the tooltips and the title) */
const axisLabel = (m: string, _i: number) => (m.endsWith("-01") ? `${short(m)} ’${m.slice(2, 4)}` : short(m));

/**
 * Each job by the feature the owner sees in the app (the owner, 2026-11-28: "ask, filters, reply, writing" said nothing),
 * with a line on what it does.
 */
const FEATURES: Record<string, { name: string; what: string }> = {
  summary: { name: "Summaries", what: "A conversation's summary card, and who has to act" },
  categorize: { name: "Sorting into categories", what: "New mail placed in its category" },
  filter: { name: "Filter from a description", what: "A filter rule written from a sentence" },
  followup: { name: "Follow-ups", what: "Promises found in mail, yours and theirs" },
  dated: { name: "Dates and deadlines", what: "Due dates and events read for What matters" },
  digest: { name: "Newsletter digest", what: "The newsletters section of What matters" },
  replyCheck: { name: "Reply ready: needs a reply?", what: "Decides whether a message needs an answer" },
  reply: { name: "Reply ready: drafts", what: "The reply prepared before you open the message" },
  writing: { name: "Write with AI", what: "Drafting and rewriting in the composer" },
  intent: { name: "Write with AI: your note", what: "Reads the instruction typed for AI in a draft" },
  voice: { name: "Your writing style", what: "Learns how you write, so drafts sound like you" },
  ask: { name: "Ask: answers and actions", what: "Answering a question about your mail, and acting on a sentence (archive, move…)" },
  askPlan: { name: "Ask: searching", what: "Plans the search behind an answer, and tells a question from a request" },
  askTask: { name: "Ask: tasks", what: "Turns a sentence into a draft, a reply, a forward or a reminder" },
  other: { name: "Other", what: "Requests that didn't say which feature" },
};
const featureName = (f: string | undefined): Html => {
  const known = f ? FEATURES[f] : undefined;
  return known ? html`${known.name}<div class="muted small">${known.what}</div>` : html`${f ?? "—"}`;
};

const OUTCOME_NAMES: Record<string, string> = {
  ok: "Answered",
  no_usage: "Answered, usage not reported",
  provider_error: "Provider error",
  failed: "Provider unreachable",
  stopped: "Stopped by the app",
  lost: "Lost (settled later)",
  refused: "Refused by the guard",
  unknown: "Before plan 305",
};
const outcomeName = (o: string) => OUTCOME_NAMES[o] ?? o;

// ---- pieces

function stat(value: string | Html, label: string, note?: string | Html, o: { name?: boolean } = {}): Html {
  return html`<div class="stat"><b${o.name ? html` class="name"` : ""}>${value}</b><span class="muted">${label}</span>${note ? html`<small>${note}</small>` : ""}</div>`;
}

/** ‹ month › : the month the page is about, and the ones on either side (never past this month) */
function monthNav(month: string, now: string, link: (m: string) => string): Html {
  const next = addMonths(month, 1);
  return html`<nav class="months" aria-label="Month"><a href="${link(addMonths(month, -1))}" aria-label="Previous month">‹</a><strong>${longMonth(month)}</strong>${next <= now ? html`<a href="${link(next)}" aria-label="Next month">›</a>` : html`<span class="off" aria-hidden="true">›</span>`}</nav>`;
}

const GROUP_LABELS: Record<Grouping, string> = { user: "By user", feature: "By feature", model: "By model" };

function switcher(month: string, by: Grouping): Html {
  return html`<nav class="switch" aria-label="Group by">${GROUPINGS.map((g) => html`<a href="${href("/admin/usage", { month, by: g === "user" ? undefined : g })}"${g === by ? html` aria-current="page"` : ""}>${GROUP_LABELS[g]}</a>`)}</nav>`;
}

/** calls, cost, cost per call, tokens, cache, latency, errors: the columns a feature or a model has */
function groupTable(rows: GroupRow[], total: number, name: (r: GroupRow) => Html | string, first: string): Html {
  if (!rows.length) return html`<p class="muted">No AI this month.</p>`;
  return html`<div class="table-wrap"><table><thead><tr><th>${first}</th><th class="num">Cost</th><th>Share</th><th class="num">Calls</th><th class="num">Per call</th><th class="num">Tokens in</th><th class="num">Tokens out</th><th class="num">Cache</th><th class="num">Latency</th><th class="num">First byte</th><th class="num">Errors</th><th class="num">Refused</th></tr></thead><tbody>${rows.map(
    (r) =>
      html`<tr><td>${name(r)}</td><td class="num">${money(r.cost_micros)}</td><td class="nowrap">${share(total > 0 ? r.cost_micros / total : 0)}<span class="muted">${pct(total > 0 ? r.cost_micros / total : null)}</span></td><td class="num">${count(r.requests)}</td><td class="num">${perCall(r) === null ? "—" : money(perCall(r)!)}</td><td class="num">${count(r.input_tokens + r.cache_read_tokens + r.cache_write_tokens)}</td><td class="num">${count(r.output_tokens)}</td><td class="num">${pct(cacheRate(r))}</td><td class="num">${ms(avgDuration(r))}</td><td class="num">${ms(avgFirstByte(r))}</td><td class="num">${r.errors ? count(r.errors) : "—"}</td><td class="num">${r.refused ? count(r.refused) : "—"}</td></tr>`,
  )}</tbody></table></div>`;
}

const modelName = (r: GroupRow) => html`${r.model ?? "—"} <span class="muted">${r.upstream ?? ""}</span>`;

function userTable(o: UsageOverview, rows: UserRow[]): Html {
  if (!rows.length) return html`<p class="muted">No AI this month.</p>`;
  return html`<div class="table-wrap"><table><thead><tr><th>User</th><th class="num">Cost</th><th class="num">Margin</th><th class="num">Calls</th><th class="num">Tokens in</th><th class="num">Tokens out</th><th class="num">Cache</th><th class="num">All time</th></tr></thead><tbody>${rows.map((r) => {
    // plan 307: against what their month brings ($12 billed yearly, $15 monthly or not known)
    const margin = monthPrice(r.interval) - r.cost_micros;
    return html`<tr><td><a href="${href("/admin/usage/account", { id: r.account_id, month: o.month })}">${r.email ?? r.account_id}</a></td><td class="num">${money(r.cost_micros)}</td><td class="num ${r.paid ? (margin < 0 ? "bad" : "") : "muted"}">${r.paid ? money(margin) : "given"}</td><td class="num">${count(r.requests)}</td><td class="num">${count(r.input_tokens + r.cache_read_tokens + r.cache_write_tokens)}</td><td class="num">${count(r.output_tokens)}</td><td class="num">${pct(cacheRate(r))}</td><td class="num">${money(r.all_cost ?? 0)}</td></tr>`;
  })}</tbody></table></div>${o.more ? html`<p class="muted">The ${TOP} costliest users this month are shown.</p>` : ""}`;
}

function nearGuard(o: UsageOverview): Html {
  if (!o.near.length) return html`<p class="muted">Nobody has used ${pct(NEAR_GUARD)} of their period's guard.</p>`;
  return html`<div class="table-wrap"><table><thead><tr><th>User</th><th>This period</th><th class="num">Spent</th><th>Period ends</th></tr></thead><tbody>${o.near.map(
    (n) =>
      html`<tr><td><a href="${href("/admin/account", { id: n.account_id })}">${n.email}</a></td><td>${meter(n.spent / n.ceiling)}<span class="${n.spent >= n.ceiling ? "bad" : "warn"}">${n.spent >= n.ceiling ? "At the guard" : `${pct(n.spent / n.ceiling)} used`}</span></td><td class="num">${money(n.spent)} <span class="muted">of ${money(n.ceiling)}</span></td><td>${day(n.end)}</td></tr>`,
  )}</tbody></table></div>`;
}

/** cost per month, and the average per user against the price: two charts, one axis each */
function trendCharts(points: (Counters & { month: string; users: number })[], current: string, who: string): Html {
  const costs: Point[] = points.map((p, i) => ({ label: axisLabel(p.month, i), value: p.cost_micros, current: p.month === current, title: `${longMonth(p.month)}: ${money(p.cost_micros)}, ${count(p.requests)} calls` }));
  const perUser: Point[] = points.map((p, i) => ({
    label: axisLabel(p.month, i),
    value: p.users > 0 ? p.cost_micros / p.users : -1,
    current: p.month === current,
    title: p.users > 0 ? `${longMonth(p.month)}: ${money(p.cost_micros / p.users)} a user (${count(p.users)} users)` : `${longMonth(p.month)}: no users`,
  }));
  const last = points.find((p) => p.month === current) ?? points.at(-1)!;
  return html`<div class="charts">
    <section><h2>Cost by month</h2><p class="muted">${who}, the last twelve months.</p>${barChart({ label: "AI cost by month", summary: `From ${money(points[0]!.cost_micros)} in ${longMonth(points[0]!.month)} to ${money(last.cost_micros)} in ${longMonth(last.month)}.`, points: costs, format: axisMoney })}</section>
    <section><h2>Cost per user</h2><p class="muted">The average user's AI against the $${PRO_PRICE_MICROS / 1_000_000} Pro price.</p>${lineChart({ label: "Average AI cost per user by month", summary: `${longMonth(last.month)}: ${last.users ? money(last.cost_micros / last.users) : "no users"} a user, against $${PRO_PRICE_MICROS / 1_000_000}.`, points: perUser, format: axisMoney, reference: { value: PRO_PRICE_MICROS, label: `Pro $${PRO_PRICE_MICROS / 1_000_000}` } })}</section>
  </div>`;
}

/** axis ticks: whole dollars where they're round */
const axisMoney = (micros: number) => {
  const d = micros / 1_000_000;
  return d >= 1000 ? `$${compact.format(d)}` : d >= 10 || Number.isInteger(d) ? `$${Math.round(d)}` : `$${d.toFixed(d >= 1 ? 1 : 2)}`;
};

// ---- pages

export function usagePage(o: UsageOverview, by: Grouping): PageContent {
  const t = o.totals;
  const avg = o.users > 0 ? t.cost_micros / o.users : null;
  const top = o.byModel[0];
  const link = (m: string) => href("/admin/usage", { month: m, by: by === "user" ? undefined : by });
  return {
    title: `Usage · ${longMonth(o.month)}`,
    body: html`<div class="bar-head"><h1>AI usage</h1>${monthNav(o.month, o.now, link)}</div>
      <p class="muted">What Terno AI cost, from the totals the relay keeps as each request ends. Metrics only: no content is stored.${o.month === o.now ? " This month so far." : ""}</p>
      <div class="stats usage">
        ${stat(money(t.cost_micros), "AI cost", `${count(t.requests)} calls`)}
        ${stat(count(o.users), "Users with AI", avg === null ? "—" : `${money(avg)} a user on average`)}
        ${stat(avg === null ? "—" : money(PRO_PRICE_MICROS - avg), "Margin per user", avg === null ? `against $${PRO_PRICE_MICROS / 1_000_000}` : `${pct((PRO_PRICE_MICROS - avg) / PRO_PRICE_MICROS)} of $${PRO_PRICE_MICROS / 1_000_000}, before fees`)}
        ${stat(pct(cacheRate(t)), "Cache hit rate", "Input tokens read from the cache")}
        ${stat(top ? top.model ?? "—" : "—", "Costliest model", top ? `${money(top.cost_micros)} · ${pct(t.cost_micros > 0 ? top.cost_micros / t.cost_micros : null)} of the cost` : "No AI this month", { name: true })}
        ${stat(count(t.refused), "Refused by the guard", t.errors ? `${count(t.errors)} provider errors` : "No provider errors")}
      </div>
      ${trendCharts(o.trend, o.month, "Everyone")}
      <h2>Near the AI limit</h2>
      ${nearGuard(o)}
      <div class="bar-head"><h2>${longMonth(o.month)}</h2>${switcher(o.month, by)}</div>
      ${by === "user" ? userTable(o, o.rows as UserRow[]) : by === "feature" ? groupTable(o.rows as GroupRow[], t.cost_micros, (r) => featureName(r.feature), "Feature") : groupTable(o.rows as GroupRow[], t.cost_micros, modelName, "Model")}
      <h2>All time</h2>
      <div class="stats usage">
        ${stat(money(o.allTime.cost_micros), "AI cost")}
        ${stat(count(o.allTime.requests), "Calls")}
        ${stat(count(o.allTime.input_tokens + o.allTime.cache_read_tokens + o.allTime.cache_write_tokens), "Tokens in", `${count(o.allTime.output_tokens)} out`)}
        ${stat(o.dbBytes === null ? "—" : bytes(o.dbBytes), "Database", `of D1's ${bytes(D1_MAX_BYTES)}`)}
      </div>`,
  };
}

export function accountUsagePage(v: AccountView, u: AccountUsage, now: string): PageContent {
  const t = u.totals;
  const b = v.budget;
  const id = v.account.id;
  const link = (m: string) => href("/admin/usage/account", { id, month: m });
  // the months it has, the last twelve at most, with the empty ones between kept
  const lastMonth = u.months.at(-1)?.month ?? u.month;
  const end = u.month > lastMonth ? u.month : lastMonth;
  const firstHad = u.months[0]?.month ?? end;
  const span: string[] = [];
  for (let m = end; m >= firstHad && span.length < 12; m = addMonths(m, -1)) span.unshift(m);
  const byMonth = new Map(u.months.map((r) => [r.month, r]));
  const points: Point[] = span.map((m, i) => {
    const r = byMonth.get(m);
    return { label: axisLabel(m, i), value: r?.cost_micros ?? 0, current: m === u.month, title: `${longMonth(m)}: ${money(r?.cost_micros ?? 0)}, ${count(r?.requests ?? 0)} calls` };
  });
  // bought (Creem, or plan 372's App Store), not given
  const paid = v.subscriptions.some((s) => s.source !== "grant");
  // plan 307: their latest purchase's billing sets what a month brings
  // (one refunded never before one that holds: Codex review #8)
  const latest = v.subscriptions.filter((s) => s.source !== "grant").sort((a, b) => Number(a.revoked !== null) - Number(b.revoked !== null) || (b.period_end ?? 0) - (a.period_end ?? 0))[0];
  const price = monthPrice(latest?.interval);
  return {
    title: `Usage · ${accountLabel(v.account)}`,
    body: html`<p><a href="${href("/admin/usage", { month: u.month })}">← Usage</a> · <a href="${href("/admin/account", { id })}">Account</a></p>
      <div class="bar-head"><h1>${accountLabel(v.account)}</h1>${monthNav(u.month, now, link)}</div>
      <p class="muted">Their AI through Terno, in totals. Metrics only: no content is stored.${paid ? "" : " Their Pro was given, not bought."}</p>
      <div class="stats usage">
        ${stat(money(t.cost_micros), `AI cost in ${short(u.month)}`, `${count(t.requests)} calls${t.refused ? ` · ${count(t.refused)} refused` : ""}`)}
        ${stat(paid ? money(price - t.cost_micros) : "given", "Margin", paid ? `against $${price / 1_000_000} a month${latest?.interval === "year" ? " (billed yearly)" : ""}` : "No revenue")}
        ${stat(pct(cacheRate(t)), "Cache hit rate")}
        ${stat(ms(avgDuration(t)), "Average call", `first byte ${ms(avgFirstByte(t))}`)}
        ${stat(money(u.allTime.cost_micros), "All time", `${count(u.allTime.requests)} calls since ${u.months[0] ? longMonth(u.months[0].month) : "—"}`)}
      </div>
      ${b
        ? html`<p>${meter(b.spent / b.ceiling)}This period: ${money(b.spent)} of ${money(b.ceiling)}${b.inFlight ? html` <span class="muted">(${money(b.inFlight)} in flight)</span>` : ""} · ends ${day(b.end)}</p>`
        : html`<p class="muted">Not Pro now.</p>`}
      <div class="charts"><section><h2>Cost by month</h2>${u.months.length ? barChart({ label: `AI cost by month for ${accountLabel(v.account)}`, summary: `${money(u.allTime.cost_micros)} in all, over ${u.months.length} months.`, points, format: axisMoney }) : html`<p class="muted">No AI through Terno yet.</p>`}</section></div>
      <h2>By feature</h2>
      ${groupTable(u.byFeature, t.cost_micros, (r) => featureName(r.feature), "Feature")}
      <h2>By model</h2>
      ${groupTable(u.byModel, t.cost_micros, modelName, "Model")}
      <h2>How calls ended</h2>
      ${u.byOutcome.length
        ? html`<div class="table-wrap"><table><thead><tr><th>Outcome</th><th class="num">Calls</th><th class="num">Refused</th><th class="num">Cost</th><th class="num">Tokens in</th><th class="num">Tokens out</th><th class="num">Cache read</th><th class="num">Cache written</th><th class="num">Latency</th></tr></thead><tbody>${u.byOutcome.map(
            (r) =>
              html`<tr><td>${outcomeName(r.outcome)}</td><td class="num">${r.requests ? count(r.requests) : "—"}</td><td class="num">${r.refused ? count(r.refused) : "—"}</td><td class="num">${money(r.cost_micros)}</td><td class="num">${count(r.input_tokens)}</td><td class="num">${count(r.output_tokens)}</td><td class="num">${count(r.cache_read_tokens)}</td><td class="num">${count(r.cache_write_tokens)}</td><td class="num">${ms(avgDuration(r))}</td></tr>`,
          )}</tbody></table></div>`
        : html`<p class="muted">No AI this month.</p>`}`,
  };
}
