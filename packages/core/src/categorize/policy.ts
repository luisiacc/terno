import { DOMAIN_MIN_SENDERS, SOURCE_WEIGHT, type CategoryScore } from "./model";

export type AutoCategorize = "off" | "suggest" | "auto";
export type DecisionKind = "auto" | "suggest" | "none";

export const POLICY = {
  autoP: 0.97,
  suggestP: 0.8,
  /** with 5–10 examples the eval makes no false positives and auto recall stays low: conservative by design */
  autoMinPositives: 5,
  suggestMinPositives: 3,
  /** identity path: calibrated share of the key's mail the user files there (upper bound) */
  identityMinFit: 0.9,
  identityMinSupport: 3,
  /** a domain speaks for a category only once several of its senders are in it (clients: yes; uber.com receipts vs promos: no) */
  domainMinSenders: DOMAIN_MIN_SENDERS,
  /** below this calibrated share the identity is counter-evidence */
  counterIdentityShare: 0.3,
  contentMinEvidence: 4,
  /** to suggest against the sender's own history, content and intents must both nearly max out */
  counterContentEvidence: 5,
  contentMinPositives: 30,
  /**
   * Plan 325: a category is kept to its senders once the user said "not this category" to this many senders never filed
   * there, more than `senderBoundRatio` times those they took a suggestion from (in the sender-veto window)
   */
  senderBoundStrangers: 3,
  senderBoundRatio: 2,
  /** plan 325: content evidence a suggestion needs when the sender (list, domain) doesn't speak for the category */
  contentMinSuggest: 1,
  /** plan 325: filing on content needs this many of the category's own words, not formats and intents */
  contentMinWords: 3,
  /** plan 325: … making up this share of the mail's words (a promo's footer "questions? contact support" is not a receipt) */
  contentMinCoverage: 1 / 4,
  /** plan 325: … and its content evidence on its own, beside an intent of the category's agreeing */
  contentMinC: 2,
  contentMinSenders: 5,
  /** below this many examples/background threads a sender is unknown */
  knownSenderSupport: 3,
  maxSuggestionsPerThread: 2,
  /** only new inbox mail this recent may be auto-applied (older mail is backfill) */
  autoWindowDays: 14,
  senderVetoDays: 90,
  senderVetoRemovals: 2,
  /** an auto decision removed within this window is a revert; afterwards it matured as kept */
  revertWindowDays: 30,
  /** the valve says nothing until this many auto decisions have an outcome */
  valveMinMatured: 10,
  valveFloor: 0.9,
  valveQuantile: 0.05,
} as const;

export interface Vetoes {
  /** the user once removed this thread from the category */
  hard: boolean;
  /** removals of this sender's threads from the category in the last POLICY.senderVetoDays */
  senderRemovals: number;
  /** this sender's threads the user put in the category, however long ago (plan 325) */
  senderPositives: number;
  /**
   * Plan 325: those negatives weighed as the model weighs them (a removal 3, a rejection 1): what has to reach the
   * positives. Absent: the count.
   */
  senderNegativeWeight?: number;
  /** plan 282: the user said "Don't file {sender} automatically" here: a suggestion at most */
  kept?: boolean;
}

export const NO_VETOES: Vetoes = { hard: false, senderRemovals: 0, senderPositives: 0 };

/**
 * Plan 325: a sender's history in a category, for its veto. Removals (in the window) speak for all its mail; a rejected
 * suggestion only for mail of the same kind (`subjectKind`): two "no" to Amazon's shipping notices leave its invoices.
 * Positives count however old.
 */
export interface SenderHistory {
  positives: number;
  removals: number;
  rejected: ReadonlyMap<string, number>;
}

/** The negatives that count against mail of this kind from the sender: how many, and their weight against its positives. */
export function senderNegatives(h: SenderHistory, kind: string): { count: number; weight: number } {
  const rejected = h.rejected.get(kind) ?? 0;
  return { count: h.removals + rejected, weight: h.removals * SOURCE_WEIGHT.removal + rejected * SOURCE_WEIGHT.reject };
}

export interface CategoryPolicy {
  autoApply: boolean;
  /** outcomes of this category's past auto decisions */
  kept: number;
  reverted: number;
  /**
   * Plan 325: the user keeps it to certain senders (`senderBound`): no suggesting or filing a newcomer on its words alone,
   * only senders, lists and companies already filed there.
   */
  bySender?: boolean;
}

export interface PolicyInput {
  mode: AutoCategorize;
  /** new inbound inbox mail within the auto window */
  autoEligible: boolean;
  scores: readonly CategoryScore[];
  categories: ReadonlyMap<number, CategoryPolicy>;
  vetoes: ReadonlyMap<number, Vetoes>;
  lookAlike: boolean;
  /** examples + background threads from this sender */
  senderSupport: number;
  /** plan 325: the sender is a machine's or a role's address (`automatedSender`): its domain is a platform, not a company */
  automatedSender: boolean;
}

export type Gate =
  | "auto:identity"
  | "auto:content"
  | "suggest"
  | "off"
  | "low"
  | "few-examples"
  | "no-evidence"
  | "weak-content"
  | "by-sender"
  | "veto:hard"
  | "veto:sender"
  | "veto:look-alike"
  | "veto:kept"
  | "paused"
  | "category-auto-off"
  | "not-eligible"
  | "mode-suggest"
  | "weak-identity"
  | "counter-identity"
  | "content-shared"
  | "suggestion-limit";

export interface Decision {
  categoryId: number;
  decision: DecisionKind;
  p: number;
  gate: Gate;
}

/** Thresholded p alone, before vetoes: the categories worth looking up vetoes for. */
export function candidateCategories(scores: readonly CategoryScore[]): number[] {
  return scores.filter((s) => s.p >= POLICY.suggestP && s.positives >= POLICY.suggestMinPositives).map((s) => s.categoryId);
}

export function senderVetoed(v: Vetoes): boolean {
  return v.senderRemovals >= POLICY.senderVetoRemovals && (v.senderNegativeWeight ?? v.senderRemovals) >= v.senderPositives;
}

/**
 * Safety valve: auto pauses for a category when the 5th percentile of
 * Beta(1 + kept, 1 + reverted) is below 0.90. Without a minimum number of
 * matured outcomes the very first revert would pause it; without a revert the
 * quantile only measures sample size (28 clean keeps are needed to clear 0.90),
 * so a category can't be paused by its own success.
 */
export function valvePaused(kept: number, reverted: number): boolean {
  if (reverted === 0 || kept + reverted < POLICY.valveMinMatured) return false;
  return betaQuantile(1 + kept, 1 + reverted, POLICY.valveQuantile) < POLICY.valveFloor;
}

function autoGate(s: CategoryScore, input: PolicyInput, policy: CategoryPolicy): Gate {
  if (input.mode !== "auto") return "mode-suggest";
  if (!input.autoEligible) return "not-eligible";
  if (!policy.autoApply) return "category-auto-off";
  if (valvePaused(policy.kept, policy.reverted)) return "paused";
  if (s.positives < POLICY.autoMinPositives) return "few-examples";
  if (s.p < POLICY.autoP) return "low";
  if (s.identity && s.identityShare <= POLICY.counterIdentityShare) return "counter-identity";
  // plan 325: a domain files a new person at a company, never a platform's machine mail (stripe.com sends every merchant's
  // receipts and its own notices from receipts+acct_…@, notifications@), and only what reads like the rest
  const identity =
    s.identityFit >= POLICY.identityMinFit &&
    s.identitySupport >= POLICY.identityMinSupport &&
    (s.identity !== "domain" || (s.domainSenders >= POLICY.domainMinSenders && !input.automatedSender && s.words >= POLICY.contentMinWords));
  if (identity) return "auto:identity";
  // plan 325: two kinds of evidence agree (words, and an intent of the category's), the words are a good part of the mail,
  // and the sender isn't a person at a consumer address (their words are anyone's)
  const content =
    input.senderSupport < POLICY.knownSenderSupport &&
    !s.consumer &&
    s.C + s.Nint >= POLICY.contentMinEvidence &&
    s.C >= POLICY.contentMinC &&
    s.Nint > 0 &&
    s.words >= POLICY.contentMinWords &&
    s.coverage >= POLICY.contentMinCoverage &&
    s.positives >= POLICY.contentMinPositives &&
    s.positiveSenders >= POLICY.contentMinSenders;
  return content ? "auto:content" : "weak-identity";
}

/** AUTO / SUGGEST / NOTHING per category, precision first. Pure: the caller fetched the vetoes. */
export function decide(input: PolicyInput): Decision[] {
  const out: Decision[] = [];
  for (const s of input.scores) {
    const d = (decision: DecisionKind, gate: Gate): Decision => ({ categoryId: s.categoryId, decision, p: s.p, gate });
    const policy = input.categories.get(s.categoryId);
    if (input.mode === "off" || !policy) {
      out.push(d("none", "off"));
      continue;
    }
    if (s.p < POLICY.suggestP) {
      out.push(d("none", "low"));
      continue;
    }
    if (s.positives < POLICY.suggestMinPositives) {
      out.push(d("none", "few-examples"));
      continue;
    }
    // plan 325: the mail must give the category something of its own: its sender (list, domain), or words it has seen.
    // The prior, an intent (an amount, a PDF) or a number's shape is what mail of every kind has
    // a domain alone vouches for nothing: Stripe's terms update shares no word with its merchants' receipts
    if ((s.I <= 0 || s.identity === "domain") && s.words === 0) {
      out.push(d("none", "no-evidence"));
      continue;
    }
    // without the sender's support the words must carry it: intents repeat them ("receipt" is a word and an intent)
    if (s.I <= 0 && s.C < POLICY.contentMinSuggest) {
      out.push(d("none", "weak-content"));
      continue;
    }
    // a category kept to its senders takes no newcomer: a platform's domain (stripe.com) is no company already filed
    if (policy.bySender && !(s.I > 0 && (s.identity === "sender" || s.identity === "list" || (s.identity === "domain" && !input.automatedSender)))) {
      out.push(d("none", "by-sender"));
      continue;
    }
    const v = input.vetoes.get(s.categoryId) ?? NO_VETOES;
    if (v.hard) {
      out.push(d("none", "veto:hard"));
      continue;
    }
    if (senderVetoed(v)) {
      out.push(d("none", "veto:sender"));
      continue;
    }
    if (input.lookAlike) {
      out.push(d("none", "veto:look-alike"));
      continue;
    }
    // against the sender's own history only content this strong is worth a question (Amazon's invoices among its shipping notices)
    if (s.identity && s.identityShare <= POLICY.counterIdentityShare && s.C + s.Nint < POLICY.counterContentEvidence) {
      out.push(d("none", "counter-identity"));
      continue;
    }
    const gate = autoGate(s, input, policy);
    // plan 282: a sender the user keeps out of this category's automatic filing is asked about, never filed
    if ((gate === "auto:identity" || gate === "auto:content") && v.kept) out.push(d("suggest", "veto:kept"));
    else out.push(gate === "auto:identity" || gate === "auto:content" ? d("auto", gate) : d("suggest", "suggest"));
  }
  // plan 325: two categories filing the same mail on content alone is the same generic evidence twice: ask instead
  const byContent = out.filter((x) => x.gate === "auto:content");
  if (byContent.length > 1) for (const x of byContent) Object.assign(x, { decision: "suggest", gate: "content-shared" });
  // at most two suggestions per thread, the most likely ones
  const suggestions = out.filter((x) => x.decision === "suggest").sort((a, b) => b.p - a.p || a.categoryId - b.categoryId);
  for (const extra of suggestions.slice(POLICY.maxSuggestionsPerThread)) {
    extra.decision = "none";
    extra.gate = "suggestion-limit";
  }
  return out;
}

// ───────────────────────────── Beta quantile ─────────────────────────────

function lnGamma(x: number): number {
  // Lanczos approximation (g = 7, n = 9)
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lnGamma(1 - x);
  x -= 1;
  let a = c[0]!;
  const t = x + 7.5;
  for (let i = 1; i < 9; i++) a += c[i]! / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Continued fraction for the regularized incomplete beta (Numerical Recipes betacf). */
function betaCf(a: number, b: number, x: number): number {
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < 1e-30) d = 1e-30;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 300; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-12) break;
  }
  return h;
}

/** Regularized incomplete beta I_x(a, b): the Beta(a, b) CDF. */
export function betaCdf(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? (front * betaCf(a, b, x)) / a : 1 - (front * betaCf(b, a, 1 - x)) / b;
}

export function betaQuantile(a: number, b: number, q: number): number {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (betaCdf(mid, a, b) < q) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}
