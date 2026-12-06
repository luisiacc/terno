import { readReplyAnswers, replyAnswersJson, type PreparedReply, type ReplyState } from "@terno/core";
import { replyBodyOf, replyEvictions, summaryBlocked, type ReplyFinish, type ReplyWrite } from "@terno/store";
import { summarySources } from "./ai-summaries";
import { T, type Ctx, type R } from "./mail";

/** Plan 144 on IndexedDB: see packages/store/src/replies.ts. */

const rowOf = (r: R): PreparedReply => ({
  rowId: r.row_id,
  threadId: r.thread_id,
  sourceStamp: r.source_stamp,
  generationKey: r.generation_key,
  answeringMessageId: r.answering_message_id,
  state: r.state,
  body: r.body ?? null,
  used: r.used_json ? JSON.parse(r.used_json) : null,
  checks: r.checks_json ? JSON.parse(r.checks_json) : null,
  to: JSON.parse(r.to_json),
  cc: JSON.parse(r.cc_json),
  model: r.model ?? null,
  provider: r.provider ?? null,
  promptVersion: r.prompt_version ?? null,
  generatedAt: r.generated_at,
  revision: r.revision,
  // plan 339: rows from before have none
  answers: readReplyAnswers(r.answers_json),
});

export function getReply(c: Ctx, threadId: number): PreparedReply | null {
  const r = T(c, "ai_prepared_replies").get(threadId);
  return r ? rowOf(r) : null;
}

export function finishReply(c: Ctx, w: ReplyWrite): ReplyFinish {
  const sources = summarySources(c, w.threadId);
  if (!sources) return "gone";
  if (summaryBlocked(sources) || sources.stamp !== w.sourceStamp) return "moved";
  // plan 215: as SQL's: a conversation that no longer waits gets none, whatever its sources say
  if (T(c, "threads").get(w.threadId)?.waiting_since == null) return "moved";
  const table = T(c, "ai_prepared_replies");
  const prior = table.get(w.threadId);
  if ((prior?.row_id ?? null) !== (w.expect?.rowId ?? null) || (prior && prior.revision !== w.expect?.revision)) return "moved";
  if (prior) table.delete(w.threadId);
  table.insert({ thread_id: w.threadId, row_id: w.rowId, source_stamp: w.sourceStamp, generation_key: w.generationKey, answering_message_id: w.answeringMessageId, state: w.state, body: replyBodyOf(w.body), used_json: w.used ? JSON.stringify(w.used) : null, checks_json: w.checks ? JSON.stringify(w.checks) : null, to_json: JSON.stringify(w.to), cc_json: JSON.stringify(w.cc), model: w.model, provider: w.provider, prompt_version: w.promptVersion, generated_at: w.generatedAt, revision: 0, answers_json: replyAnswersJson(w.answers) });
  const { drop, forgetBody } = replyEvictions([...table.all()].map((r) => ({ threadId: r.thread_id, state: r.state, hasBody: (r.body !== null && r.body !== undefined) || (r.answers_json !== null && r.answers_json !== undefined), generatedAt: r.generated_at })));
  for (const id of drop) table.delete(id);
  for (const id of forgetBody) {
    const r = table.get(id);
    if (r) table.update(r, { body: null, answers_json: null });
  }
  return "written";
}

export function transitionReply(c: Ctx, threadId: number, from: { rowId: string; state: ReplyState; revision: number }, to: ReplyState): PreparedReply | null {
  const table = T(c, "ai_prepared_replies");
  const r = table.get(threadId);
  if (!r || r.row_id !== from.rowId || r.state !== from.state || r.revision !== from.revision) return null;
  // plan 215: as SQL's, never ready again for a conversation that no longer waits
  if (to === "ready" && T(c, "threads").get(threadId)?.waiting_since == null) return null;
  table.update(r, { state: to, revision: r.revision + 1 });
  return getReply(c, threadId);
}

export function clearReplies(c: Ctx): void {
  const table = T(c, "ai_prepared_replies");
  for (const r of table.all()) table.delete(r.thread_id);
}
