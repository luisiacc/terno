/**
 * Plan 305: a year of Terno AI for the mock admin, as the totals the relay keeps (it keeps no row per request). Monthly
 * totals per user, feature, model and outcome go in through `ai_usage_add`, the same path a settled request takes, so
 * the three totals tables agree as they would live. Fictional users at example.com join through the year (the base
 * grows), each with a persona; the jobs run on Pro's routing. Deterministic for a given `now`.
 */
import { MODEL_PRICES } from "@terno/cloud-protocol";

const DAY = 24 * 60 * 60_000;

/** each job: its share of a user's calls, its model on Pro's routing, and a call's typical tokens and timings */
const JOBS = [
  { feature: "summary", share: 0.3, upstream: "openai", model: "gpt-6-luna", input: 1800, output: 120, cached: 0.45, ms: 900, firstByte: 350 },
  { feature: "categorize", share: 0.17, upstream: "jev", model: "jev-latest", input: 900, output: 0, cached: 0, ms: 420, firstByte: 160 },
  { feature: "followup", share: 0.1, upstream: "openai", model: "gpt-6-luna", input: 1500, output: 80, cached: 0.4, ms: 800, firstByte: 330 },
  { feature: "dated", share: 0.08, upstream: "openai", model: "gpt-6-luna", input: 1400, output: 60, cached: 0.4, ms: 760, firstByte: 320 },
  { feature: "replyCheck", share: 0.08, upstream: "openai", model: "gpt-6-luna", input: 1200, output: 20, cached: 0.35, ms: 620, firstByte: 300 },
  { feature: "filter", share: 0.06, upstream: "anthropic", model: "claude-opus-5-5", input: 2500, output: 60, cached: 0.5, ms: 2900, firstByte: 900 },
  { feature: "reply", share: 0.06, upstream: "anthropic", model: "claude-sonnet-5-5", input: 3500, output: 300, cached: 0.6, ms: 4600, firstByte: 700 },
  { feature: "writing", share: 0.04, upstream: "anthropic", model: "claude-sonnet-5-5", input: 3000, output: 350, cached: 0.55, ms: 5200, firstByte: 680 },
  { feature: "ask", share: 0.04, upstream: "anthropic", model: "claude-sonnet-5-5", input: 5000, output: 400, cached: 0.3, ms: 6100, firstByte: 820 },
  { feature: "digest", share: 0.02, upstream: "openai", model: "gpt-6-luna", input: 6000, output: 400, cached: 0.2, ms: 2400, firstByte: 380 },
  { feature: "intent", share: 0.02, upstream: "openai", model: "gpt-6-luna", input: 600, output: 40, cached: 0.3, ms: 520, firstByte: 280 },
  { feature: "voice", share: 0.02, upstream: "anthropic", model: "claude-sonnet-5-5", input: 8000, output: 600, cached: 0.5, ms: 7800, firstByte: 760 },
  { feature: "askPlan", share: 0.01, upstream: "anthropic", model: "claude-haiku-5-5", input: 2000, output: 150, cached: 0.3, ms: 1300, firstByte: 300 },
];

/** how calls end, as a share of them */
const OUTCOMES = [
  ["ok", 0.965],
  ["provider_error", 0.012],
  ["no_usage", 0.008],
  ["stopped", 0.01],
  ["failed", 0.005],
];

/** calls a day, and how far a month strays from it */
const PERSONAS = { light: [12, 0.4], normal: [55, 0.3], heavy: [180, 0.25], power: [420, 0.2] };

const FIRST = ["amara", "bruno", "chloe", "dev", "elena", "felix", "grace", "hugo", "iris", "jonas", "kai", "lena", "marco", "nadia", "oscar", "paula", "quinn", "rosa", "samir", "tara", "umar", "vera", "wen", "ximena", "yusuf", "zoe", "aiden", "bea", "carlos", "dina"];
const LAST = ["ahmed", "berg", "costa", "dubois", "evans", "fischer", "gupta", "haddad", "ito", "jensen", "kowalski", "lopez", "moreau", "novak", "okafor", "park", "quist", "rossi", "silva", "tanaka", "ueda", "varga", "weber", "xu", "yilmaz", "zimmer", "adams", "bauer", "cruz", "diaz"];

/** a small seeded generator, so a seed made twice at the same time is the same */
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const monthOf = (ms) => new Date(ms).toISOString().slice(0, 7);
const monthStart = (y, m) => Date.UTC(y, m, 1);

/** the months to `now`'s, oldest first, each with the share of it that has happened */
export function monthsTo(now, n) {
  const d = new Date(now);
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const start = monthStart(d.getUTCFullYear(), d.getUTCMonth() - i);
    const end = monthStart(d.getUTCFullYear(), d.getUTCMonth() - i + 1);
    out.push({ month: monthOf(start), start, end, days: (Math.min(end, now) - start) / DAY });
  }
  return out;
}

/** A call's cost in micros, cache included, at the model's prices. */
function callMicros(job, input, output, read, write) {
  const p = MODEL_PRICES[job.model];
  return input * p.input + output * p.output + read * (p.cacheRead ?? p.input) + write * (p.cacheWrite ?? p.input);
}

/**
 * One user-month's totals rows: [feature, upstream, model, outcome, requests, refused, metered, in, out, read, write,
 * cost, duration, firstByte, timed]. `scale` spreads a persona's calls over the month's days.
 */
function monthRows(rand, calls, refusals) {
  const rows = [];
  for (const job of JOBS) {
    const jobCalls = Math.round(calls * job.share * (0.85 + rand() * 0.3));
    if (jobCalls <= 0) continue;
    for (const [outcome, part] of OUTCOMES) {
      const n = outcome === "ok" ? Math.round(jobCalls * part) : Math.floor(jobCalls * part + rand());
      if (n <= 0) continue;
      const per = job.input * (0.8 + rand() * 0.4);
      const read = Math.round(per * job.cached);
      const write = Math.round(per * job.cached * 0.15);
      const fresh = Math.round(per - read - write);
      const out = Math.round(job.output * (0.8 + rand() * 0.4));
      const each = callMicros(job, fresh, out, read, write);
      const ms = Math.round(job.ms * (0.85 + rand() * 0.3));
      const fb = Math.round(job.firstByte * (0.85 + rand() * 0.3));
      if (outcome === "ok") rows.push([job.feature, job.upstream, job.model, outcome, n, 0, n, fresh * n, out * n, read * n, write * n, Math.ceil(each * n), ms * n, fb * n, n]);
      // the provider's error: not billed, answered quickly, no usage
      else if (outcome === "provider_error") rows.push([job.feature, job.upstream, job.model, outcome, n, 0, 0, 0, 0, 0, 0, 0, Math.round(fb * 1.2) * n, fb * n, n]);
      // answered without usage: charged its maximum (about three calls' worth)
      else if (outcome === "no_usage") rows.push([job.feature, job.upstream, job.model, outcome, n, 0, 0, 0, 0, 0, 0, Math.ceil(each * 3 * n), ms * n, fb * n, n]);
      // the app went away: charged an estimate, no tokens recorded
      else if (outcome === "stopped") rows.push([job.feature, job.upstream, job.model, outcome, n, 0, 0, 0, 0, 0, 0, Math.ceil(each * 1.6 * n), Math.round(ms * 0.5) * n, fb * n, n]);
      // unreachable: its maximum, never answered
      else rows.push([job.feature, job.upstream, job.model, outcome, n, 0, 0, 0, 0, 0, 0, Math.ceil(each * 3 * n), 0, 0, 0]);
    }
  }
  if (refusals > 0) rows.push(["reply", "anthropic", "claude-sonnet-5-5", "refused", 0, refusals, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  return rows;
}

/**
 * The generated users and the history of the named ones. `person` and `bought` are mock-data.mjs's own makers; `named`
 * lists the named personas' accounts with their persona and when they joined. Returns the SQL to append.
 */
export function usageSql(now, { person, bought, insert, named }) {
  const out = [];
  const values = [];
  const add = (accountId, month, row) => values.push(`(${[accountId, month, ...row].map((v) => (typeof v === "number" ? String(Math.round(v)) : `'${String(v).replace(/'/g, "''")}'`)).join(", ")})`);
  const months = monthsTo(now, 12);
  const current = months.at(-1).month;

  // the named personas: their months before this one (this month's comes from their ledger rows, through the triggers)
  for (const [i, p] of named.entries()) {
    const rand = random(1000 + i);
    const [perDay, spread] = PERSONAS[p.persona];
    for (const m of months) {
      if (m.month === current || m.end <= now - p.since) continue;
      const days = Math.min(m.days, (m.end - Math.max(m.start, now - p.since)) / DAY);
      for (const row of monthRows(rand, perDay * days * (1 - spread + rand() * spread * 2), 0)) add(p.account, m.month, row);
    }
  }

  // thirty more, joining through the year (more of them lately), a few gone again
  const kinds = ["light", "normal", "normal", "normal", "heavy", "normal", "light", "heavy", "normal", "power"];
  for (let i = 0; i < 30; i++) {
    const rand = random(i + 1);
    const persona = kinds[i % kinds.length];
    // joined: spread over the year, weighted to recent months
    const joinedDaysAgo = Math.round(365 * (1 - Math.sqrt((i + 1) / 31)) + rand() * 20);
    const left = i % 9 === 4 && joinedDaysAgo > 120 ? Math.round(joinedDaysAgo / 3) : null;
    const email = `${FIRST[i]}.${LAST[(i * 7) % LAST.length]}@example.com`;
    const p = person(email, joinedDaysAgo * DAY);
    // its subscription: renewing on the day it joined, or ended when it left
    const periodStart = now - (joinedDaysAgo % 30) * DAY;
    const sub = left
      ? bought(p, { status: "canceled", periodStart: now - left * DAY - 30 * DAY, periodEnd: now - left * DAY, eligibleUntil: 0 })
      : bought(p, { status: "active", periodStart, periodEnd: periodStart + 30 * DAY, eligibleUntil: periodStart + 44 * DAY });
    const [perDay, spread] = PERSONAS[persona];
    let periodSpend = 0;
    for (const m of months) {
      const from = Math.max(m.start, now - joinedDaysAgo * DAY);
      const to = Math.min(m.end, now, left ? now - left * DAY : now);
      if (to <= from) continue;
      // a slow climb as they find the features
      const ramp = Math.min(1, 0.55 + ((to - (now - joinedDaysAgo * DAY)) / DAY) / 120);
      const rows = monthRows(rand, perDay * ((to - from) / DAY) * ramp * (1 - spread + rand() * spread * 2), 0);
      for (const row of rows) add(p.account, m.month, row);
      // this period's spend, for the guard's counter: the part of the month inside it
      if (!left && to > periodStart) periodSpend += rows.reduce((n, r) => n + r[11], 0) * Math.min(1, (to - Math.max(from, periodStart)) / (to - from));
    }
    if (!left && periodSpend > 0) out.push(insert("ai_spend", { account_id: p.account, period: sub.period, settled_micros: Math.round(periodSpend), in_flight_micros: 0 }));
  }

  // the one at the guard was refused a few times this month
  const atGuard = named.find((p) => p.refusals);
  if (atGuard) add(atGuard.account, current, ["reply", "anthropic", "claude-sonnet-5-5", "refused", 0, atGuard.refusals, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

  // a few hundred rows to a statement: each fires the view's trigger once per row
  for (let i = 0; i < values.length; i += 300) out.push(`INSERT INTO ai_usage_add VALUES ${values.slice(i, i + 300).join(", ")};`);
  return out;
}
