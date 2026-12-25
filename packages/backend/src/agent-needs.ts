import type { AgentNeed, AgentNeeds, FollowupRow, ThreadSummary, TodayItem } from "@terno/core";
import type { BackendCore } from "./core";
import { readFeatureFlags } from "./settings";

/** Plan 299: the follow-up rows `needs_you` reads (what you're waiting on, what was promised to you). */
const OWED: readonly FollowupRow["kind"][] = ["awaiting", "theirs"];

/**
 * Plan 299: what needs the user, for an agent: What matters' rows as its list shows them, then the replies they're
 * waiting for and what others promised them, by the follow-ups' own account rule. Spam and Trash are left out (the
 * projection's own rule, and each owed row's conversation as stored now). Reads only: nothing is closed, made due,
 * announced or refreshed.
 */
export async function agentNeeds(b: BackendCore): Promise<AgentNeeds> {
  const items = await b.today.agentItems();
  const out: AgentNeed[] = (items ?? []).map(fromToday);
  // the follow-ups are offered as What matters is: with the AI on (the renderer's `followupsOffered`)
  const followups = items !== null && (await readFeatureFlags(b.store)).followups?.enabled === true;
  if (followups) out.push(...(await owed(b)));
  return { whatMatters: items !== null, followups, items: out };
}

function fromToday(i: TodayItem): AgentNeed {
  const w = i.why;
  const base = { threadId: i.thread.id, accountId: i.thread.accountId, subject: i.thread.subject, dueAt: w.dueAt ?? null, late: w.missed === true };
  const sender = i.from ?? (i.thread.fromEmail ? { name: i.thread.fromName, email: i.thread.fromEmail } : null);
  switch (w.kind) {
    case "promise":
      return { ...base, kind: "yourPromise", what: w.text ?? null, who: w.personEmail ? { name: w.personName ?? "", email: w.personEmail } : null, since: w.sentAt ?? null };
    case "waiting":
      return { ...base, kind: "needsReply", what: null, who: sender, since: w.reply?.since ?? null };
    case "reminder":
      return { ...base, kind: "reminder", what: null, who: null, since: null };
    default:
      return { ...base, kind: "dated", what: [w.text, ...(w.with ? (i.also ?? []).map((a) => a.text) : [])].filter(Boolean).join("; ") || null, who: sender, since: w.came ?? null };
  }
}

async function owed(b: BackendCore): Promise<AgentNeed[]> {
  const rows = (await b.followups.openRows()).filter((r) => OWED.includes(r.kind));
  if (!rows.length) return [];
  const threads = new Map<number, ThreadSummary>((await b.store.threads.summaries([...new Set(rows.map((r) => r.threadId))])).map((t) => [t.id, t]));
  const wanted = new Map<number, boolean>();
  const out: AgentNeed[] = [];
  for (const r of rows.sort((x, y) => x.sentAt - y.sentAt || x.id - y.id)) {
    const t = threads.get(r.threadId);
    if (!t || t.inSpam || t.inTrash) continue;
    if (!wanted.has(t.accountId)) wanted.set(t.accountId, await b.followupsWanted(t.accountId));
    if (!wanted.get(t.accountId)) continue;
    out.push({
      kind: r.kind === "theirs" ? "theyOwe" : "awaitingReply",
      what: r.text || null,
      who: r.personEmail ? { name: r.personName ?? "", email: r.personEmail } : null,
      // a reply you wait for has no due day of its own (its `dueAt` is when Terno nudges); what they owe you, when it named one
      dueAt: r.kind === "theirs" && r.dated ? r.dueAt : null,
      // as the follow-ups list counts it late (apps/web lib/followups.ts): a reply you wait for once due; what they owe
      // you only when it named a day, firmly, and nothing suggests it came
      late: r.state === "due" && (r.kind !== "theirs" || (r.firm !== false && r.dated === true && r.arrivedHint == null)),
      since: r.sentAt,
      threadId: t.id,
      accountId: t.accountId,
      subject: t.subject,
    });
  }
  return out;
}
