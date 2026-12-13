import { AiError, type FileAskCandidate } from "@terno/ai";
import { aiCanRun } from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import { toRpcError } from "./ai-service";
import type { BackendCore as Backend } from "./core";
import { readSettings } from "./settings";

/**
 * Plan 434 (revision): which of the files the user sent a reply's asker their message asks for, read by a small model
 * where AI is offered (the renderer's rules run otherwise). The renderer names the files by id; each is read again here
 * through the store's own rule, so what reaches the model is what the user sent that asker, for a source that can ask.
 */

/** from the start, under the RPC's 30 s: a slow answer is no answer, and the renderer's rules run */
export const FILE_ASK_DEADLINE_MS = 15_000;
/** a reply opens one look; more than this at once is a burst, refused (the rules run) rather than queued */
export const FILE_ASK_AT_ONCE = 2;
/** JEV's probability under which its pick is no pick (set from the eval, plan 434's revision) */
export const FILE_ASK_MIN_P = 0.5;

export interface FileAskParams {
  accountId: number;
  replyTo: number;
  threadId: number;
  /** when the asker wrote it (ms): "yesterday" is theirs, and nothing sent after it can be what they ask for */
  asked: number;
  text: string;
  files: { messageId: number; partId: number }[];
}

export class FileAsks {
  private running = 0;

  constructor(private readonly b: Backend) {}

  async pick(p: FileAskParams, origin: string, clientId: string): Promise<{ index: number | null }> {
    // what the user sent whom is mail content: the composer's alone
    if (origin !== "renderer") throw new RpcError("FORBIDDEN", L("attachments.unavailable"));
    if (this.running >= FILE_ASK_AT_ONCE) throw new RpcError("UNAVAILABLE", L("errors.ai.managed.busy"), { aiErrorKind: "rate_limited" });
    this.running++;
    const deadline = AbortSignal.timeout(FILE_ASK_DEADLINE_MS);
    // a provider changed (nothing more goes where the user just left) or the window closed stops it, as any request the
    // AI service began (Codex code review 1), and so does a key coming or going, which may route the job elsewhere (round
    // 2); the account's switch turned off too, from the start (Codex critique 2)
    const begun = this.b.aiService.begin(`fileAsk:${crypto.randomUUID()}`, clientId);
    const { signal, done } = this.b.writing.underPermission(p.accountId, AbortSignal.any([deadline, begun.signal, this.b.aiService.reroutes()]));
    try {
      return await this.run(p, signal);
    } catch (error) {
      if (deadline.aborted) throw toRpcError(new AiError(L("errors.ai.tooSlow"), "timeout"));
      if (signal.aborted) throw toRpcError(new AiError(L("errors.ai.cancelled"), "cancelled"));
      throw toRpcError(error);
    } finally {
      done();
      begun.release();
      this.running--;
    }
  }

  private async run(p: FileAskParams, signal: AbortSignal): Promise<{ index: number | null }> {
    const { store, gate } = this.b;
    if (!gate.ai(p.accountId)) throw new AiError(L("errors.ai.accountOff"), "not_configured");
    // the renderer's gate, read again here: `forTask` alone would fall back to the configured provider (Codex critique 3)
    if (!aiCanRun("fileAsk", (await readSettings(store)).ai)) throw new AiError(L("errors.ai.notConfigured"), "not_configured");
    // spam triggers nothing: the conversation replied in, in this account, out of Spam and Trash
    const [thread] = await store.threads.summaries([p.threadId]);
    if (!thread || thread.accountId !== p.accountId || thread.inSpam || thread.inTrash) return { index: null };
    // stopped while getting ready is no verdict: the renderer's rules read the ask then (Codex code review, round 2)
    const candidates = await this.candidates(p, signal);
    signal.throwIfAborted();
    if (!candidates.length) return { index: null };
    const ai = await this.b.aiService.forTask("fileAsk", { foreground: true });
    signal.throwIfAborted();
    const picked = await ai.pickAskedFile({ text: p.text, asked: p.asked, files: candidates.map((c) => c.file) }, signal);
    if (picked.index === null || (picked.confidence !== null && picked.confidence < FILE_ASK_MIN_P)) return { index: null };
    return { index: candidates[picked.index]?.at ?? null };
  }

  /**
   * Each file the renderer named, read again through `attachments.sentFiles`' own rule for its message (`only`): the source
   * is someone else's, not Spam, Trash, a list's or bulk, and the message went to them. A file that isn't there (its
   * message captured again since) is left out; its place in the renderer's list is kept.
   */
  private async candidates(p: FileAskParams, signal: AbortSignal): Promise<{ at: number; file: FileAskCandidate }[]> {
    const messages = new Map<number, Awaited<ReturnType<Backend["store"]["attachments"]["sentFiles"]>>[number] | null>();
    for (const messageId of new Set(p.files.map((f) => f.messageId))) {
      signal.throwIfAborted();
      const [sent] = await this.b.store.attachments.sentFiles({ accountId: p.accountId, replyTo: p.replyTo, threadId: p.threadId, only: messageId, limit: 1 });
      messages.set(messageId, sent?.messageId === messageId ? sent : null);
    }
    return p.files.flatMap((f, at) => {
      const message = messages.get(f.messageId);
      const part = message?.files.find((x) => x.id === f.partId);
      // sent after they wrote: not what they ask for (Codex code review 10)
      if (!message || !part || message.date > p.asked) return [];
      const inText = !!part.contentId && part.mime.toLowerCase().startsWith("image/");
      return [{ at, file: { name: part.filename, date: message.date, here: message.threadId === p.threadId, inText } }];
    });
  }
}
