import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { AGENT_ACCESS_LABEL, filterRuleSchema, type AgentAccess } from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import { z } from "zod";
import { summarize } from "../format";
import { AgentMistake, answer, failure, type Session } from "../session";

export const needs = (level: AgentAccess) => ` Needs '${AGENT_ACCESS_LABEL[level]}' access in Terno.`;

const threadIds = z.array(z.number().int().positive()).min(1).max(500).describe("Thread ids from search_emails/list_threads");

/** What undo can take back, said where each id is handed out (plan 299, Codex critique #3: each kind's own lifetime). */
const UNDO_ACTION = "undo with this undoId takes it back (Terno keeps the last 16 actions, until it restarts)";
const UNDO_FILING = "undo with this batchId takes the filing back";

export function registerOrganizeTools(server: McpServer, session: Session): void {
  const { app } = session;

  server.registerTool(
    "update_threads",
    {
      title: "Archive, trash, mark read…",
      description: "Applies an action to conversations: archive, trash, spam, notSpam, moveToInbox, markRead, markUnread, star, unstar. Changes sync to the mail server. Returns an undoId for undo." + needs("organize"),
      inputSchema: { threadIds, action: z.enum(["archive", "trash", "spam", "notSpam", "moveToInbox", "markRead", "markUnread", "star", "unstar"]) },
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    async (args) => {
      try {
        const r = await app.call("threads.act", args);
        if (r.undoId !== null) session.undoIds.add(r.undoId);
        return answer({ affected: r.affected, ...(r.undoId !== null ? { undoId: r.undoId, note: UNDO_ACTION } : {}) });
      } catch (e) {
        return failure(e);
      }
    },
  );

  server.registerTool(
    "categorize",
    {
      title: "Add to / remove from a category",
      description: "Adds or removes conversations from a cross-account category. Pass categoryName to create the category if it doesn't exist. An addition returns a batchId for undo; a removal can't be undone with undo (add them back instead)." + needs("organize"),
      inputSchema: {
        threadIds,
        categoryId: z.number().int().positive().optional(),
        categoryName: z.string().min(1).max(60).optional(),
        remove: z.boolean().default(false),
      },
    },
    async ({ threadIds, categoryId, categoryName, remove }) => {
      try {
        let id = categoryId;
        if (!id && categoryName) {
          const b = await session.bootstrap();
          id = b.categories.find((c) => c.name.toLowerCase() === categoryName.toLowerCase())?.id;
          if (!id && !remove) {
            id = (await app.call("categories.create", { name: categoryName })).id;
            session.forget();
          }
        }
        if (!id) throw new AgentMistake("Unknown category. Pass categoryId or categoryName (list_accounts lists them).");
        if (remove) return answer({ ...(await app.call("categories.removeThreads", { categoryId: id, threadIds })), categoryId: id });
        const r = await app.call("categories.addThreads", { categoryId: id, threadIds });
        const name = (await session.bootstrap()).categories.find((c) => c.id === id)?.name ?? categoryName ?? "";
        if (r.batchId !== null) session.batches.set(r.batchId, { categoryId: id, name });
        return answer({ added: r.added, categoryId: id, ...(r.batchId !== null ? { batchId: r.batchId, note: UNDO_FILING } : {}) });
      } catch (e) {
        return failure(e);
      }
    },
  );

  server.registerTool(
    "undo",
    {
      title: "Undo",
      description: "Takes back what update_threads (its undoId), categorize's addition (its batchId) or a calendar change (create_event, update_event, delete_event: its calendarUndoId) did in this session. Only your own actions: the user's are theirs to undo." + needs("organize"),
      inputSchema: { undoId: z.number().int().positive().optional(), batchId: z.number().int().positive().optional(), calendarUndoId: z.string().min(1).max(64).optional() },
      annotations: { destructiveHint: true },
    },
    async ({ undoId, batchId, calendarUndoId }) => {
      try {
        if ([undoId, batchId, calendarUndoId].filter((x) => x !== undefined).length !== 1) throw new AgentMistake("Pass one of undoId (from update_threads), batchId (from categorize) or calendarUndoId (from a calendar change).");
        if (calendarUndoId !== undefined) {
          if (!session.calendarUndos.has(calendarUndoId)) throw new AgentMistake("That calendarUndoId isn't one a calendar change gave in this session: only your own changes can be undone.");
          const undone = await session.calendarTurn(() => app.call("calendar.undo", { token: calendarUndoId }));
          session.calendarUndos.delete(calendarUndoId);
          return answer(undone ? { undone: true } : { undone: false, note: "It can't be taken back: the event changed since (or Terno restarted)." });
        }
        if (undoId !== undefined) {
          if (!session.undoIds.has(undoId)) throw new AgentMistake("That undoId isn't one update_threads gave in this session: only your own actions can be undone.");
          const r = await app.call("threads.undo", { undoId });
          session.undoIds.delete(undoId);
          return answer({ restored: r.restored });
        }
        const filed = session.batches.get(batchId!);
        if (!filed) throw new AgentMistake("That batchId isn't one categorize gave in this session: only your own filings can be undone.");
        if (!(await session.bootstrap(true)).categories.some((c) => c.id === filed.categoryId && c.name === filed.name)) {
          session.batches.delete(batchId!);
          throw new AgentMistake(`That filing can't be undone: its category ('${filed.name}') was deleted or renamed since.`);
        }
        const r = await app.call("categorize.undo", { batchId: batchId! });
        session.batches.delete(batchId!);
        return answer({ removed: r.removed });
      } catch (e) {
        return failure(e);
      }
    },
  );

  server.registerTool(
    "create_filter",
    {
      title: "Create a filter",
      description:
        "Creates a filter for incoming mail. rule = { match: 'all'|'any', conditions: [{ field: from|fromDomain|recipients|subject|body|listId, op: contains|equals|startsWith|endsWith, value, negate? } | { field: 'hasAttachment', op: 'is', value: boolean } | { field: 'ageDays', op: 'gt'|'lt', value: number }], actions: [{ type: archive|trash|spam|markRead|star } | { type: 'addCategory', categoryId }] }. " +
        "Set dryRun to preview matches without saving (that needs only read access). A filter acts on new mail; applyToExisting: true also applies it to the mail already there." +
        needs("organize"),
      inputSchema: { name: z.string().min(1).max(120), rule: filterRuleSchema, dryRun: z.boolean().default(false), applyToExisting: z.boolean().default(false) },
    },
    async ({ name, rule, dryRun, applyToExisting }) => {
      try {
        const preview = await app.call("filters.preview", { rule, limit: dryRun ? 100 : 1 });
        if (dryRun) {
          // (the second evaluation) the Inbox among every match when they fit a page, said as such when they don't
          const inbox = preview.sample.filter((t) => t.inInbox && !t.inSpam && !t.inTrash).length;
          const sample = await summarize(session, preview.sample.slice(0, 10), { brief: true });
          return answer({ wouldMatch: preview.count, ...(preview.count <= preview.sample.length ? { inInbox: inbox } : { inInboxOfNewest100: inbox }), sample });
        }
        const f = await app.call("filters.save", { name, enabled: true, source: "ai", rule });
        session.filters.set(f.id, { name: f.name, rule: JSON.stringify(f.rule) });
        if (!applyToExisting) return answer({ filterId: f.id, matchesExisting: preview.count, note: "Acts on new mail. applyToExisting: true (or apply_filter with this filterId) also applies it to the mail already there." });
        return answer({ filterId: f.id, ...(await apply(session, f.id)) });
      } catch (e) {
        return failure(e);
      }
    },
  );

  server.registerTool(
    "apply_filter",
    {
      title: "Apply a filter to existing mail",
      description: "Applies a filter you created in this session (its filterId) to the mail already there, as it applies to new mail." + needs("organize"),
      inputSchema: { filterId: z.number().int().positive() },
      annotations: { destructiveHint: true },
    },
    async ({ filterId }) => {
      try {
        const made = session.filters.get(filterId);
        if (!made) throw new AgentMistake("That filterId isn't one you created in this session: only your own filters can be applied here (the user applies theirs in Terno).");
        // still the filter it made: not deleted, not changed by the user, not another one under its old id
        const now = (await app.call("filters.list", {})).find((f) => f.id === filterId);
        if (!now || now.name !== made.name || JSON.stringify(now.rule) !== made.rule) {
          session.filters.delete(filterId);
          throw new AgentMistake("That filter was deleted or changed in Terno since you made it, so it isn't yours to apply now.");
        }
        return answer({ filterId, ...(await apply(session, filterId)) });
      } catch (e) {
        return failure(e);
      }
    },
  );
}

/**
 * Plan 299 (Codex critique #2): an apply that stops part way isn't an error to retry by creating the filter again: the
 * filter is saved, and apply_filter goes on.
 */
async function apply(session: Session, id: number) {
  try {
    const r = await session.app.call("filters.apply", { id });
    return { applied: { matchedMessages: r.matchedMessages, affectedThreads: r.affectedThreads } };
  } catch (e) {
    // (Codex code review #14) what the chunks that finished already changed, as the backend counted it
    const done = e instanceof RpcError ? (e.details as { matchedMessages?: number; affectedThreads?: number } | undefined) : undefined;
    return {
      applied: false,
      ...(done?.affectedThreads !== undefined ? { appliedSoFar: { matchedMessages: done.matchedMessages ?? 0, affectedThreads: done.affectedThreads } } : {}),
      note: `The filter is saved (don't create it again), but applying it to existing mail stopped${done?.affectedThreads !== undefined ? " part way" : ""}: ${e instanceof Error ? e.message : String(e)} apply_filter with this filterId tries again.`,
    };
  }
}
