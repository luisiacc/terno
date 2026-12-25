import { addressKey, BODY_TAIL_TOKENS, bodyMatches, canonicalEmail, fromIsAddress, normalizeText, openingText, patternMatches, recipientsMatch, ruleDomain, ruleValue, subjectKey, tokenize, type Condition, type FilterRule, type TextOp } from "@terno/core";
import type { Db, Param } from "./sqlite";

const DAY_MS = 86_400_000;
/** the body of messages m, for the few rules FTS5 alone can't decide exactly */
const CAPTURE = "(SELECT capture_id FROM body_heads WHERE message_id=m.id)";
const BODY = "(SELECT body_text FROM message_bodies WHERE message_id = m.id)";

function textSql(op: TextOp, column: string, value: string, params: Param[]): string {
  switch (op) {
    case "contains":
      params.push(value);
      return `instr(${column}, ?) > 0`;
    case "equals":
      params.push(value);
      return `${column} = ?`;
    case "startsWith":
      params.push(value, value);
      return `substr(${column}, 1, length(?)) = ?`;
    case "endsWith":
      params.push(value, value);
      return `substr(${column}, -length(?)) = ?`;
    case "matches":
      // plan 89: the same matcher as core's (checked pattern, cut input), as a function
      params.push(value);
      return `terno_matches(?, ${column}) = 1`;
  }
}

/** Plan 393, core's `inDomain` on the sender's stored domain: the domain or one of its subdomains. */
const IN_DOMAIN = "(m.from_domain = ? OR substr(m.from_domain, -length(?)) = ?)";

/**
 * The sender's domain is in `domain`. Over the whole mailbox a lone (or all-of) condition walks the small domain index for
 * the domains that are, then seeks them: the OR alone would scan every message. A probe or a window tests its rows.
 */
function inDomainSql(domain: string, params: Param[], indexed: boolean): string {
  params.push(domain, `.${domain}`, `.${domain}`);
  return indexed ? `m.from_domain IN (SELECT m.from_domain FROM messages m INDEXED BY messages_domain WHERE ${IN_DOMAIN})` : IN_DOMAIN;
}

/** Messages whose FTS row matches `query`, bounded like the rule (a scoped probe, an id range, or all). */
function ftsSql(query: string, params: Param[], range?: { from: number; to: number }, scoped = false): string {
  params.push(query);
  // Exact probes also bound sparse batches of repaired, older messages.
  if (scoped) return "EXISTS (SELECT 1 FROM messages_fts WHERE messages_fts MATCH ? AND rowid = m.id)";
  if (range) {
    params.push(Math.trunc(range.from), Math.trunc(range.to));
    return "m.id IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ? AND rowid BETWEEN ? AND ?)";
  }
  return "m.id IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?)";
}

function conditionSql(c: Condition, now: number, params: Param[], range?: { from: number; to: number }, scoped = false, indexed = false): string {
  if (c.field === "body" && c.op !== "matches") {
    const ordinary = conditionOrdinarySql(c, now, params, range, scoped);
    params.push(c.op, c.value);
    return `(CASE WHEN ${CAPTURE} IS NULL THEN (${ordinary}) ELSE terno_part_match(${CAPTURE},?,?,0) END)`;
  }
  if (c.field === "text") {
    const ordinary = conditionOrdinarySql(c, now, params, range, scoped);
    params.push("contains", c.value);
    return `(${ordinary} OR (m.body_state='full' AND ${CAPTURE} IS NOT NULL AND terno_part_match(${CAPTURE},?,?,0)))`;
  }
  return conditionOrdinarySql(c, now, params, range, scoped, indexed);
}

function conditionOrdinarySql(c: Condition, now: number, params: Param[], range?: { from: number; to: number }, scoped = false, indexed = false): string {
  switch (c.field) {
    case "hasAttachment":
      params.push(c.value ? 1 : 0);
      return "m.has_attachments = ?";
    case "account":
      params.push(c.value);
      return "m.account_id = ?";
    case "ageDays":
      params.push(now - c.value * DAY_MS);
      return c.op === "gt" ? "m.date < ?" : "m.date > ?";
    case "from": {
      const canon = c.op === "matches" ? c.value : canonicalEmail(c.value);
      if (fromIsAddress(c.op, canon)) return textSql(c.op, "m.from_email", canon, params);
      const domain = ruleDomain("from", c.op, canon);
      if (domain !== null) return inDomainSql(domain, params, indexed);
      const v = ruleValue(c.op, c.value);
      return `(${textSql(c.op, "m.from_name_norm", v, params)} OR ${textSql(c.op, "coalesce(m.from_email_norm, m.from_email)", v, params)})`;
    }
    case "fromDomain": {
      const canon = c.op === "matches" ? c.value : canonicalEmail(c.value);
      const domain = ruleDomain("fromDomain", c.op, canon);
      return domain !== null ? inDomainSql(domain, params, indexed) : textSql(c.op, "m.from_domain", canon, params);
    }
    case "recipients": {
      const v = ruleValue(c.op, c.value);
      if (c.op === "contains" || c.op === "matches") return textSql(c.op, "m.recipients_norm", v, params);
      // plan 393: any one recipient (core's recipientsMatch); the C substring test first keeps the JS call off most rows
      params.push(ruleDomain("recipients", c.op, v) ?? v, c.op, v);
      return "(instr(m.recipients_norm, ?) > 0 AND terno_recipients_match(?, m.recipients_norm, ?) = 1)";
    }
    case "subject":
      return textSql(c.op, "m.subject_norm", ruleValue(c.op, c.value), params);
    case "listId":
      return textSql(c.op, "coalesce(m.list_id, '')", ruleValue(c.op, c.value), params);
    case "opening":
      params.push(c.op === "matches" ? c.value : "");
      return "terno_opening(?, m.subject, m.snippet) = 1";
    case "text": {
      // plan 89: a search word's columns: subject, sender and recipients now, the body once it's complete (token semantics, like body)
      const phrase = c.value.replaceAll('"', '""');
      return `(${ftsSql(`{subject from_text recipients} : "${phrase}"`, params, range, scoped)} OR (m.body_state = 'full' AND ${ftsSql(`body : "${phrase}"`, params, range, scoped)}))`;
    }
    case "body": {
      const phrase = c.value.replaceAll('"', '""');
      const fts = (query: string) => ftsSql(query, params, range, scoped);
      switch (c.op) {
        // refused by the schema: never a match (as core's bodyMatches)
        case "matches":
          return "0";
        case "contains":
          return fts(`body : "${phrase}"`);
        case "startsWith":
          // FTS5 '^' anchors the phrase at the column's first token: exact, no verification needed
          return fts(`body : ^ "${phrase}"`);
        case "equals": {
          const candidate = fts(`body : ^ "${phrase}"`);
          params.push("equals", c.value);
          return `(${candidate} AND terno_body_match(?, ${BODY}, ?) = 1)`;
        }
        case "endsWith": {
          const needle = tokenize(c.value);
          if (needle.length > 0 && needle.length <= BODY_TAIL_TOKENS) {
            // body_tail_norm holds the last tokens space-joined: an exact suffix test on token boundaries
            const suffix = ` ${needle.join(" ")}`;
            params.push(suffix, suffix);
            return "substr(' ' || m.body_tail_norm, -length(?)) = ?";
          }
          const candidate = fts(`body : "${phrase}"`);
          params.push("endsWith", c.value);
          return `(${candidate} AND terno_body_match(?, ${BODY}, ?) = 1)`;
        }
      }
    }
  }
}

export interface CompiledRule {
  where: string;
  params: Param[];
}

/** Compiles a rule to a predicate over `messages m`. Must agree with core's evaluateRule. */
export function compileRuleToSql(rule: FilterRule, now: number, range?: { from: number; to: number }): CompiledRule {
  return compileRule(rule, now, range);
}

function compileRule(rule: FilterRule, now: number, range?: { from: number; to: number }, scoped = false): CompiledRule {
  const params: Param[] = [];
  // a condition every match must meet, over the whole mailbox: worth an index (plan 393)
  const indexed = !scoped && !range && (rule.match === "all" || rule.conditions.length === 1);
  const parts = rule.conditions.map((c) => {
    const sql = conditionSql(c, now, params, range, scoped, indexed && !c.negate);
    return c.negate ? `NOT (${sql})` : `(${sql})`;
  });
  const predicate = parts.join(rule.match === "all" ? " AND " : " OR ");
  return { where: rule.conditions.some((c) => c.field === "body") ? `m.body_state = 'full' AND (${predicate})` : predicate, params };
}

/** Registers SQL functions the rule compiler relies on. Called once per connection. */
export function registerFunctions(db: Db): void {
  db.function("terno_body_match", { deterministic: true }, (op, body, value) =>
    bodyMatches(op as TextOp, (body as string | null) ?? null, String(value)) ? 1 : 0,
  );
  db.function("terno_matches", { deterministic: true }, (pattern, text) => (patternMatches(String(pattern), normalizeText(String(text ?? ""))) ? 1 : 0));
  db.function("terno_recipients_match", { deterministic: true }, (op, text, value) => (recipientsMatch(op as "equals" | "startsWith" | "endsWith", String(text ?? ""), String(value)) ? 1 : 0));
  db.function("terno_opening", { deterministic: true }, (pattern, subject, snippet) => (patternMatches(String(pattern), openingText(String(subject ?? ""), String(snippet ?? ""))) ? 1 : 0));
  db.function("terno_subject_key", { deterministic: true }, (subject) => subjectKey(String(subject ?? "")));
  // plan 240: an address as both stores compare senders (lowercased, a +tag dropped)
  db.function("terno_address_key", { deterministic: true }, (email) => addressKey(String(email ?? "")));
  db.function("terno_address_key_nfd", { deterministic: true }, (email) => addressKey(String(email ?? "")).normalize("NFD"));
}

export interface RuleMatches {
  messageIds: number[];
  threadIds: number[];
}

/** Messages matching a rule, never in Trash or Spam (spam triggers nothing: plan 154); optionally restricted to a set of message ids. */
export function findRuleMatches(
  db: Db,
  rule: FilterRule,
  now: number,
  onlyMessageIds?: readonly number[],
  idRange?: { from: number; to: number },
): RuleMatches {
  if (onlyMessageIds?.length === 0 || (idRange && idRange.from > idRange.to)) return { messageIds: [], threadIds: [] };
  const { where, params } = compileRule(rule, now, idRange, onlyMessageIds !== undefined);
  let scope = "";
  const scopeParams: Param[] = [];
  if (onlyMessageIds) {
    scope = ` AND m.id IN (SELECT value FROM json_each(?))`;
    scopeParams.push(JSON.stringify(onlyMessageIds));
  }
  if (idRange) {
    scope += " AND m.id BETWEEN ? AND ?";
    scopeParams.push(idRange.from, idRange.to);
  }
  const rows = db.all<{ id: number; thread_id: number }>(
    `SELECT m.id, m.thread_id FROM messages m WHERE m.is_trash = 0 AND m.is_spam = 0 AND (${where})${scope}`,
    ...params,
    ...scopeParams,
  );
  return { messageIds: rows.map((r) => r.id), threadIds: [...new Set(rows.map((r) => r.thread_id))] };
}

/**
 * Plan 282: of these messages, those in conversations no one you've written to took part in (what a rule Terno made may
 * move: `sparesCorrespondents`). The conversation, not the message: a notification in a colleague's thread would
 * otherwise file the whole thread.
 */
export function withoutCorrespondents(db: Db, messageIds: readonly number[]): number[] {
  if (messageIds.length === 0) return [];
  return db
    .all<{ id: number }>(
      `SELECT m.id FROM messages m WHERE m.id IN (SELECT value FROM json_each(?))
       AND NOT EXISTS (
         SELECT 1 FROM messages o INDEXED BY messages_thread
         JOIN correspondents c ON c.email IN (terno_address_key(o.from_email), terno_address_key_nfd(o.from_email))
         WHERE o.thread_id = m.thread_id AND o.is_sent = 0 AND c.written = 1 AND c.own = 0)`,
      JSON.stringify(messageIds),
    )
    .map((r) => r.id);
}
