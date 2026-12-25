import { captureError, log } from "@terno/core/diag";
import { costAt, priceOf } from "@terno/ai";
import { RpcError, type CallContext, type Draft, type Handlers, type ParsedParamsOf, type ContactsAccess } from "@terno/core/rpc";
import { planState } from "./plan";
import { sameSender, accountScope, emailDomain, inAccountScope, SPACE_ACCOUNTS_MAX, SPACES_MAX, hasTab, agentRefusal, agentsMaySend, proOfferEligible, nextColor, signatureBlock, capFilterName, categoryRule, folderRule, isFilterable, similarValue, COUNT_CAP, type AlwaysScope, LEARNED_FILTER_NAME, messageOf, proposeLearnedFilters, listFilterOf, LIST_FILTERS, matchExcerpt, parseSearch, resolveSearch, rowMatchOf, unshownNeedles, searchWithFilter, type MatchNeedle, type ThreadAction, type AccountPrefs, PINS_MAX, REMINDERS_MAX, SCHEDULED_MAX, FORWARD_ADDRESSES_MAX_CHARS, ruleHash, type PutAwayDetail } from "@terno/core";
import { L } from "@terno/i18n";
import { draftContents, CLASSIFY_SENDER, UNCLASSIFY_SENDER, type SenderClassificationPayload, movedNothing, SearchCancelledError, StaleCursorError, wantedAsDated, type AddedBy, type DraftRow, type FolderMoved, type MessageState, type PutAwayMembership, type PutAwayWithdrawn } from "@terno/store";
import type { GmailAccountConfig, ImapAccountConfig, OutlookAccountConfig } from "@terno/mail";
import { BackendCore as Backend } from "./core";
import { DEMO_CORPUS_REVISION_KEY } from "./demo";
import { dismissOffer } from "./offer-dismissals";
import { sinkChanges } from "./sync/changes";
import { alreadyConnected, bringCalendar, keepCalendarGrant, refusedWithCalendar } from "./account-calendar";
import { forgetSignInVersion, signInVersion, admitBrowserGoogle, beginSignIn, endSignIn, oauthAdmission, changeOwnerTo, gmailClaim, googleFlowActive, imapClaim, loginFailed, microsoftClaim, microsoftFlowActive, reconnectAccount, validateGoogleConnection, validateMicrosoftConnection } from "./identity";
import { accountLabel } from "./account-label";
import { agentNeeds } from "./agent-needs";
import { toRpcError } from "./ai-service";
import { exportMailbox, importMailbox, restorePending } from "./import";
import { countThreadScope, progressReporter, resolveThreadScope, SCOPE_CAP, UndoJournal } from "./scope";
import { inboxPartCounts, inboxWhere, notNewsletterThreads, readsAsNewsletter } from "./inbox-parts";
import { followFolderFilters, SimilarFilters } from "./similar";
import { forwardingCategoryIds, UI_LOCALE_KEY } from "./forwarding";
import { findUnsubscribe, runUnsubscribe } from "./unsubscribe";
import { gather, leaveTop, leftNothing, nothingLeft, returnTop, type TopLeft } from "./inbox-top";
import { finishedNothing, type ArchivedItems } from "./today";
import { StorageMaintenance } from "./storage";
import { AGENT_ATTACHMENT, AgentFileCancelled, locateForAgent } from "./agent-attachments";
import { FolderExports } from "./folder-export";
import { deleteSnippet, listSnippets, saveSnippet } from "./snippets";
import { fetchSignature } from "./signature-import";
import { linksOf, resolveLink } from "./links";
import { editStoredSpaces, followFavoriteFolders, readAgents, readAutoCategorize, readCalendarEnabled, readGeneral, readSettings, setContactPhotos } from "./settings";
import { updateAccountSettings } from "./settings-commands";
import { NoContactsSource } from "./icons/contact-photos";
import { countFolder, createFolder, deleteFolder, favoriteFolder, renameFolder } from "./folders";
import { oauthClientFor } from "./oauth-clients";
import { beginGoogleRemoval, googleGrantOf, removalMark, removedSince, revokesSettled, withdrawGoogleGrant } from "./google-revoke";
import { FileAsks } from "./file-ask";

/** How long a recipient lookup waits for the index's first build (then answers with what it has: nothing). */
const FIRST_BUILD_WAIT_MS = 250;
/** plan 161: the sender check's wait for a cold index (it isn't typing: the preview shows meanwhile) */
const SENDERS_WAIT_MS = 2000;

/** More ids than this and a bulk command runs in time-budgeted slices (plan 02 §6, plan 06). */
const ONE_GO = 20;
/** plans 87, 142, 179: what ends what the Inbox's top holds (the conversation put away; reading or starring it doesn't) */
const ENDS_TOP: ReadonlySet<ThreadAction> = new Set(["archive", "trash", "spam"]);
/** Messages a similar sweep reads per page while resolving its scope (plan 63). */
const SIMILAR_PAGE = 2000;

/** Plan 237 (it reverses plan 158's neutral slate): a new account takes the next color after the last one's, as a category does. */
const newAccountColor = (accounts: readonly { color: string }[]) => nextColor(accounts.map((a) => a.color));

const ADDED_BY = { picker: "user", dnd: "user", suggestion: "suggestion", snackbar: "bulk" } as const;

/** A sweep that failed after its filter was made: the error names the filter too (and the slices that committed), so Undo takes back both. */
function withFilterUndo(error: unknown, filterUndo: number | null): unknown {
  if (filterUndo === null) return error;
  const undoId = error instanceof RpcError ? ((error.details as { undoId?: number } | undefined)?.undoId ?? null) : null;
  if (error instanceof RpcError) return new RpcError(error.code, error.message, { undoId, filterUndo }, { expected: error.expected, diag: error.diag, i18n: error.i18n, cause: error });
  return new RpcError("INTERNAL", error instanceof Error ? error.message : String(error), { undoId, filterUndo }, { expected: false, cause: error });
}


function toDraft(r: DraftRow): Draft {
  return {
    id: r.id,
    generation: r.generation ?? "",
    revision: r.revision,
    format: r.format === 1 ? 1 : 2,
    presentationThreadId: r.presentation_thread_id ?? null,
    updatedAt: r.updated_at,
    ...draftContents(r),
  };
}

/** Plan 433 & 545: a draft as another caller than the app sees it: without composer-only UI state. */
const appDraft = (d: Draft, origin: string): Draft => (origin === "renderer" ? d : { ...d, checks: undefined, forwardExcluded: undefined });

/** Matching messages read per thread for its excerpt: with the 10 threads an ask holds, what plan 141's gate measures (30 messages). */
const EXCERPT_MESSAGES = 3;

/** plan 282: the newest placement the Inbox's line has shown (dismissed, or Put away opened) */
const PUT_AWAY_SEEN = "putAway.seen";

export function createHandlers(b: Backend): Handlers {
  const store = b.store;

  // Mail's cards work with Calendar off. Agent access also requires the device's Calendar switch.
  async function requireInvitationAccess(ctx: CallContext) {
    if (ctx.origin === "renderer") return;
    if (ctx.origin !== "mcp") throw new RpcError("FORBIDDEN", L("invitation.refused.cantAnswer"));
    if (!(await readCalendarEnabled(store))) throw new RpcError("FORBIDDEN", L("calendar.refused.off"));
  }
  /** plan 393: the domains of the user's own addresses (a learned domain rule never reaches one) */
  const ownDomains = async () => new Set((await store.accounts.list()).map((a) => emailDomain(a.email)));
  /** One search, its query read with the quick filter, stopped by `abort` on the slow paths that honour it. */
  const searchThreads = async ({ unreadOnly, filter: asked, accountId: oneAccount, accounts, ...p }: ParsedParamsOf<"threads.search">, ctx: CallContext, abort: AbortController) => {
    const started = performance.now();
    // plan 326: a space's search is in its accounts (an account named inside it, that one; outside it, none)
    const scope = accountScope({ accountId: oneAccount, accounts });
    if (scope.kind === "none") return { items: [], nextCursor: null, strategy: "none", tookMs: performance.now() - started, complete: true };
    const within = scope.kind === "one" ? { accountId: scope.id } : scope.kind === "set" ? { accountIds: scope.ids } : {};
    // the quick filter is part of the query (cursors and the instant engine see one query); asking for its opposite too matches nothing
    const filter = listFilterOf({ filter: asked, unreadOnly });
    const { query, threadFilter } = filter ? searchWithFilter(p.query, filter, b.now()) : { query: p.query, threadFilter: undefined };
    if (query === null) return { items: [], nextCursor: null, strategy: "none", tookMs: performance.now() - started, complete: true };
    try {
      // attachments, people, waiting are the conversation's: the engine keeps those threads before paging
      // plan 185 (the owner's call): an agent's search leaves Spam and Trash out unless it names them (in:spam, in:trash)
      const page = await store.threads.searchText({ ...p, ...within, query, threadFilter, ...(ctx.origin === "mcp" ? { place: "all" as const } : {}), now: b.now(), signal: abort.signal });
      return {
        items: page.items,
        nextCursor: page.nextCursor,
        strategy: page.strategy,
        tookMs: performance.now() - started,
        // what the user sees: every stored body is searchable and the answer is exact
        complete: page.complete && page.pendingBodies === 0,
      };
    } catch (error) {
      // the renderer refetches from the top and reconciles its window (live-list policy)
      if (error instanceof StaleCursorError) throw new RpcError("STALE", error.message, { reason: error.reason });
      if (error instanceof SearchCancelledError) throw new RpcError("CANCELLED", error.message);
      throw error;
    }
  };
  const storage = new StorageMaintenance(b);
  const folderExports = new FolderExports(b);
  let attachmentCalls = 0;
  const attachmentCall = async <T,>(origin: string, work: () => Promise<T>): Promise<T> => {
    if (origin !== "renderer" || attachmentCalls >= 2) throw new RpcError("UNAVAILABLE", L("attachments.busy"));
    attachmentCalls++;
    try { return await work(); } finally { attachmentCalls--; }
  };
  // plan 434: the composer's look for a file the user sent before, the renderer's alone, one at a time on its own count
  // (it starts by itself when a reply opens: never in the slots the user's reads and uploads share). Another window's
  // look, or Attach's, waits its turn (Codex code review: refused, it read as "nothing sent"); past a few, it's refused
  let sentFileCalls = 0, sentFilesTurn: Promise<unknown> = Promise.resolve();
  const sentFilesCall = async <T,>(origin: string, work: () => Promise<T>): Promise<T> => {
    if (origin !== "renderer") throw new RpcError("FORBIDDEN", L("attachments.unavailable"));
    if (sentFileCalls >= 5) throw new RpcError("UNAVAILABLE", L("attachments.busy"));
    sentFileCalls++;
    const run = sentFilesTurn.then(work);
    sentFilesTurn = run.catch(() => {});
    try { return await run; } finally { sentFileCalls--; }
  };
  // plan 434 (revision): the model's reading of which file a reply's asker means, the renderer's alone, two at a time
  const fileAsks = new FileAsks(b);
  // plan 185: agents read files on their own budget (two calls at once), never taking the user's
  let agentAttachmentCalls = 0;
  const agentAttachmentCall = async <T,>(origin: string, work: () => Promise<T>): Promise<T> => {
    if (origin !== "mcp") throw new RpcError("FORBIDDEN", L("attachments.unavailable"));
    if (agentAttachmentCalls >= 2) throw new RpcError("UNAVAILABLE", AGENT_ATTACHMENT.busy);
    agentAttachmentCalls++;
    try { return await work(); } finally { agentAttachmentCalls--; }
  };
  const requireCategory = async (id: number) => {
    if (!(await store.categories.exists(id))) throw new RpcError("NOT_FOUND", L("errors.categoryGone"));
  };
  /** A handful in one go (same tick), more through time-budgeted slices (a thread's filing trains on its features). */
  const sliced = async <T,>(items: T[], work: (chunk: T[]) => Promise<void>) => {
    if (items.length <= ONE_GO) await work(items);
    else await b.runBudgeted(items, work);
  };
  /**
   * The one store command behind every UI way of filing threads; returns
   * what changed for undo. Above ONE_GO ids it runs in time slices (one
   * batch, several transactions) so interactive RPCs keep flowing.
   */
  /** plans 87, 142, 179: what the Inbox's top held for what a filing into a category hidden from the Inbox took out of it, by batch, for its undo */
  const filedTop = new Map<number, TopLeft>();
  /**
   * Plan 179 (Codex review): the pinned ones among these that the Inbox shows now (in it, and in no category hidden from
   * it), read before a filing into a hidden category: only those leave the Inbox by it, so only their pins end.
   */
  const pinsShown = async (categoryId: number, threadIds: readonly number[]): Promise<number[]> => {
    const pinned = b.pins.among(threadIds);
    if (!pinned.length) return [];
    const categories = await store.categories.list();
    if (!categories.some((c) => c.id === categoryId && !c.showInInbox)) return [];
    const hidden = new Set(categories.filter((c) => !c.showInInbox).map((c) => c.id));
    return (await store.threads.summaries(pinned)).filter((t) => t.inInbox !== false && !t.inTrash && !t.inSpam && !t.categoryIds.some((id) => hidden.has(id))).map((t) => t.id);
  };
  const endTopIfHidden = async (categoryId: number, threadIds: readonly number[], batchId: number | null, shownPins: readonly number[]) => {
    if (batchId === null || !(await store.categories.list()).some((c) => c.id === categoryId && !c.showInInbox)) return;
    const filed = new Set(threadIds);
    const left = await leaveTop(b, threadIds, shownPins.filter((id) => filed.has(id)));
    if (leftNothing(left)) return;
    filedTop.set(batchId, left);
    for (const key of filedTop.keys()) if (filedTop.size > 16) filedTop.delete(key);
  };
  /** Its undo, around the filing's: what the top held first (refused by a cap, nothing is taken back) */
  const undoFiled = async <R,>(batchId: number, filing: () => Promise<R>): Promise<R> => {
    const r = await returnTop(b, filedTop.get(batchId) ?? nothingLeft(), filing);
    filedTop.delete(batchId);
    return r;
  };
  /** Plan 116: an agent sets up no filing into a category that forwards, unless agents may send. */
  const agentMayFile = async (categoryIds: readonly number[]) => {
    if (!categoryIds.length || agentsMaySend(await readAgents(store))) return;
    const forwarding = await forwardingCategoryIds(store);
    if (categoryIds.some((id) => forwarding.has(id))) throw new RpcError("FORBIDDEN", L("errors.forwardAgent"));
  };
  const fileThreads = async (categoryId: number, threadIds: readonly number[], addedBy: AddedBy, source: string, progress?: (done: number) => void) => {
    await requireCategory(categoryId);
    const shownPins = await pinsShown(categoryId, threadIds);
    const batchId = await store.categories.createBatch(categoryId, source, { kind: "threads" }, b.now());
    const added: number[] = [];
    let done = 0;
    const distinct = [...new Set(threadIds)];
    await sliced(distinct, async (chunk) => {
      // plan 321 §2: a person's filing recorded with it (a filter's and the machine's aren't), on one conversation only when
      // the act was (a bulk add's last slice of one isn't, the code review's A6)
      const r = await b.filings.add({ categoryId, threadIds: chunk, addedBy, now: b.now(), batchId }, { one: distinct.length === 1 });
      b.categorizer.apply(r.deltas);
      added.push(...r.added);
      b.notifyChanged(chunk);
      progress?.((done += chunk.length));
    });
    await endTopIfHidden(categoryId, added, added.length ? batchId : null, shownPins);
    // plan 116: new mail filed here may go (one conversation by hand, a suggestion, an agent; never a bulk filing)
    if (added.length && addedBy !== "bulk" && !(addedBy === "user" && threadIds.length > 1)) b.planForwards({ threadIds: added, filed: addedBy === "user" ? added.map((threadId) => ({ threadId, categoryIds: [categoryId] })) : [] });
    return { added: added.length, addedIds: added, batchId: added.length ? batchId : null };
  };
  /**
   * A thread action over many threads: one store command (transaction, ops
   * per account) per slice. Explicit renderer picks are a learning signal;
   * scope sweeps and agents are not.
   */
  const actOn = async (
    threadIds: readonly number[],
    action: ThreadAction,
    signal: ReturnType<typeof Backend.learningSignal> | null,
    progress?: (done: number) => void,
    alwaysSliced = false,
    o: { narrow?: (chunk: number[]) => Promise<number[]>; partialUndo?: boolean } = {},
  ) => {
    const changed = new Set<number>();
    const before: MessageState[] = [];
    // plans 87, 142, 179: what the Inbox's top held ends when its conversation is put away (else the top brings it back); Undo restores it
    const left = nothingLeft();
    // plan 410: what What matters showed of the archived mail, Done with it once the slices are through (one projection,
    // only over the conversations that have an item, read once); Undo opens it again
    const items: ArchivedItems = { rows: [], wanted: [] };
    // (a What matters read that fails never stops the archive: its items are only left open)
    const itemThreads = action === "archive" ? await b.today.itemThreads().catch((error: unknown) => (captureError(error, { code: "ai.failed" }), null)) : null;
    const withItems: number[] = [];
    // (a consequence of the archive, never its failure: the mail has moved)
    const finishItems = async () => {
      if (withItems.length) await b.today.archived(withItems.splice(0), items).catch((error: unknown) => captureError(error, { code: "ai.failed" }));
    };
    let done = 0;
    const run = async (slice: number[]) => {
      // a sweep re-reads what it may still touch, in the same turn as the act (plan 63: a star added meanwhile wins)
      const chunk = o.narrow ? await o.narrow(slice) : slice;
      const r = chunk.length ? await store.threads.act({ threadIds: chunk, action, signal: signal ?? null, now: b.now() }) : { threadIds: [], before: [], opIds: [], flagReconcileAccounts: [] };
      for (const t of r.threadIds) changed.add(t);
      for (const m of r.before) before.push(m);
      b.opsQueued(r.opIds);
      b.reconcileFlags(r.flagReconcileAccounts);
      b.notifyChanged(r.threadIds);
      // (gathered as the mail commits: a failure after it still finishes these with the partial Undo)
      if (itemThreads?.size) for (const t of chunk) if (itemThreads.has(t)) withItems.push(t);
      if (ENDS_TOP.has(action)) gather(left, await leaveTop(b, chunk));
      progress?.((done += slice.length));
    };
    try {
      // a handful in one go; more in time-budgeted slices (an action recomputes every thread it touches and writes their ops)
      if (threadIds.length <= ONE_GO && !alwaysSliced) await run([...threadIds]);
      else await b.runBudgeted([...threadIds], run);
    } catch (error) {
      // the slices that committed stay undoable: the error carries their undo
      if (o.partialUndo) await finishItems();
      if (!o.partialUndo || (before.length === 0 && leftNothing(left) && finishedNothing(items))) throw error;
      const undoId = remember(before, left, items);
      if (error instanceof RpcError) throw new RpcError(error.code, error.message, { undoId }, { expected: error.expected, diag: error.diag, i18n: error.i18n, cause: error });
      throw new RpcError("INTERNAL", error instanceof Error ? error.message : String(error), { undoId }, { expected: false, cause: error });
    }
    await finishItems();
    // what an undo puts back: these messages, exactly as they were
    return { threads: [...changed], undoId: before.length || !leftNothing(left) || !finishedNothing(items) ? remember(before, left, items) : null };
  };
  const undoJournal = new UndoJournal();
  /** plans 87, 142, 179: what the Inbox's top held that an action ended, by its undo id (as many as the journal keeps) */
  const endedTop = new Map<number, TopLeft>();
  /** plan 410: What matters' items an archive finished, by its undo id */
  const endedItems = new Map<number, ArchivedItems>();
  const remember = (before: MessageState[], left: TopLeft = nothingLeft(), items: ArchivedItems | null = null) => {
    const id = undoJournal.remember(before);
    if (!leftNothing(left)) endedTop.set(id, left);
    for (const key of endedTop.keys()) if (endedTop.size > 16) endedTop.delete(key);
    if (items && !finishedNothing(items)) endedItems.set(id, items);
    for (const key of endedItems.keys()) if (endedItems.size > 16) endedItems.delete(key);
    return id;
  };
  /** Puts these messages back as they were: one store command (transaction, ops per account) per slice, like the action. */
  const restore = async (before: MessageState[], jobId: string | undefined) => {
    const progress = progressReporter(b, jobId, before.length);
    const restored = new Set<number>();
    let done = 0;
    progress(0);
    await b.runBudgeted(
      before,
      async (chunk) => {
        const r = await store.threads.restore({ messages: chunk, now: b.now() });
        for (const t of r.threadIds) restored.add(t);
        b.opsQueued(r.opIds);
        b.reconcileFlags(r.flagReconcileAccounts);
        b.notifyChanged(r.threadIds);
        progress((done += chunk.length));
      },
      // a message costs less than a thread: a bigger first probe
      { initial: 16 },
    );
    return restored;
  };
  /** plan 127: what each slice of a folder move changed, by its undo id: an undo takes it out of the folder first */
  const folderMoves = new Map<number, FolderMoved[]>();
  /**
   * Plan 127: a folder move over these threads, one store command per slice. Never a learning signal. An undo id holds
   * it all, also after a failure partway (the slices that committed stay undoable).
   */
  const requireFolder = async (accountId: number, folder: string) => {
    const listed = (await store.folders.list()).filter((f) => f.accountId === accountId);
    if (!listed.some((f) => f.key === folder && f.selectable)) throw new RpcError("NOT_FOUND", L("errors.folderExport.gone"));
    return listed;
  };
  const moveToFolder = async (accountId: number, folder: string, from: string | null, threadIds: readonly number[], progress?: (done: number) => void, narrow?: (chunk: number[]) => Promise<number[]>) => {
    const listed = await requireFolder(accountId, folder);
    const source = from !== null && from !== folder && listed.some((f) => f.key === from) ? from : null;
    const moved: FolderMoved[] = [];
    const before: MessageState[] = [];
    const left = nothingLeft();
    const changed = new Set<number>();
    let kept = 0;
    let done = 0;
    const save = () => {
      if (!moved.length && !before.length && leftNothing(left)) return null;
      const id = remember(before, left);
      folderMoves.set(id, moved);
      for (const key of folderMoves.keys()) if (folderMoves.size > 16) folderMoves.delete(key);
      return id;
    };
    try {
      await b.runBudgeted([...threadIds], async (slice) => {
        // plan 143: what may still move is read again before each slice
        const chunk = narrow ? await narrow(slice) : slice;
        if (!chunk.length) return void progress?.((done += slice.length));
        const r = await store.threads.moveToFolder({ threadIds: chunk, accountId, folder, from: source, now: b.now() });
        for (const t of r.threadIds) changed.add(t);
        for (const m of r.before) before.push(m);
        if (!movedNothing(r.moved)) moved.push(r.moved);
        kept += r.kept.length;
        b.opsQueued(r.opIds);
        b.reconcileFlags(r.flagReconcileAccounts);
        b.notifyChanged(r.threadIds);
        // what the Inbox's top held ends when its conversation leaves the Inbox, as an archive's does (one the Inbox keeps, its pin stays)
        if (r.leftInbox.length) gather(left, await leaveTop(b, r.leftInbox));
        progress?.((done += slice.length));
      });
    } catch (error) {
      const undoId = save();
      if (undoId === null) throw error;
      if (error instanceof RpcError) throw new RpcError(error.code, error.message, { undoId }, { expected: error.expected, diag: error.diag, i18n: error.i18n, cause: error });
      throw new RpcError("INTERNAL", error instanceof Error ? error.message : String(error), { undoId }, { expected: false, cause: error });
    }
    return { affected: changed.size, kept, undoId: save() };
  };
  /** Takes back an action by its undo id: its messages, then the reminders it ended (plan 87). How many threads came back. */
  /** plan 275: the sender override each undo id asked Outlook for (its undo asks for it to go) */
  const senderOverrides = new Map<number, { accountId: number; address: string; as: "focused" | "other"; prior?: "focused" | "other" | null }>();
  /** plan 282: the hidden filings Back to Inbox took a conversation out of, whole, by its undo id (Undo files them back) */
  const refilings = new Map<number, PutAwayMembership[]>();
  /** plan 282: "Don't file … automatically", by its undo token */
  const keptUndos = new Map<string, { categoryId: number; sender: string; added: boolean; at: number; withdrawn: PutAwayWithdrawn | null }>();
  /** plan 282: the Inbox line's seen mark, one write at a time (two windows' acknowledgments never move it back) */
  let seenWrites: Promise<unknown> = Promise.resolve();
  /** plan 282: the placement a window showed, if it's still the one (a newer placement, or none, refuses the fix) */
  /** The reader's: how many conversations a rule that's off still keeps put away (Stop's second step); nobody else pays the scan */
  const withHolding = async (p: PutAwayDetail | null): Promise<PutAwayDetail | null> =>
    p?.detail.by === "rule" && p.ruleLive && !p.ruleEnabled ? { ...p, ruleHolding: (await store.putAway.byRule(p.detail.filterId, p.detail.ruleHash, b.now())).length } : p;
  /** A rule changed: forwards follow it, and Put away's boxes say it (a rule turned off in Rules, plan 282's third rating) */
  const rulesChanged = async () => {
    await b.forwards.rules();
    b.putAwayChanged({ rules: true });
    // plan 321 §5: which accounts' forwards are synced, and a first home where one was turned on
    b.forwardRulesChanged();
  };
  const placedAt = async (threadId: number, at: number) => {
    const placed = await store.putAway.of(threadId, b.now());
    if (!placed || placed.at !== at) throw new RpcError("BAD_REQUEST", L("errors.putAway.changed"));
    return placed;
  };
  const undoActs = async (undoId: number, jobId: string | undefined) => {
    const before = undoJournal.take(undoId);
    if (!before) throw new RpcError("NOT_FOUND", L("errors.undoGone"));
    const override = senderOverrides.get(undoId);
    const refile = refilings.get(undoId);
    try {
      // plan 282: Back to Inbox's other half, filed back as the rule had it
      if (refile) {
        await store.putAway.refile(refile);
        refilings.delete(undoId);
        b.notifyChanged([...new Set(refile.map((r) => r.threadId))]);
      }
      // the rule first, then the messages; a failure puts the undo back whole, and a retry asks again (code review #4)
      if (override) {
        const { accountId, ...payload } = override;
        b.opsQueued([await store.ops.enqueueAccount({ accountId, kind: UNCLASSIFY_SENDER, payload: payload satisfies SenderClassificationPayload, now: b.now() })]);
        senderOverrides.delete(undoId);
      }
      // what the top held first: refused (a cap), nothing is taken back and the Undo stays for a retry
      const count = await returnTop(b, endedTop.get(undoId) ?? nothingLeft(), async () => {
        // plan 127: out of the folder first: the moveToInbox the restore queues then finds each message in place
        const left = new Set<number>();
        for (const m of folderMoves.get(undoId) ?? []) {
          const r = await store.threads.leaveFolder({ moved: m, now: b.now() });
          for (const t of r.threadIds) left.add(t);
          b.opsQueued(r.opIds);
          b.notifyChanged(r.threadIds);
          await b.yieldTurn();
        }
        folderMoves.delete(undoId);
        const restored = before.length ? await restore(before, jobId) : new Set<number>();
        return new Set([...left, ...restored]).size;
      });
      endedTop.delete(undoId);
      // plan 410: the items it finished, once their mail is back (a failure keeps those not tried yet for the retry)
      const items = endedItems.get(undoId);
      if (items) await b.today.unarchived(items);
      endedItems.delete(undoId);
      return count;
    } catch (error) {
      // restoring is idempotent: a retry repeats all of it
      undoJournal.putBack(undoId, before);
      throw error;
    }
  };
  /** A move taken back, in slices: one cut short (a failure, a crash) picks up where it was. */
  const undoMove = async (batchId: number) => {
    // a move still being applied or trained finishes first
    const phase = await store.categories.movePhase(batchId);
    // its journal is gone: saying "undone" would be a lie
    if (phase === "expired") throw new RpcError("NOT_FOUND", L("errors.moveExpired"));
    if (phase === "moving" || phase === "training") await b.finishMove(batchId);
    if ((await store.categories.movePhase(batchId)) === "done") await store.categories.undoMoveBegin(batchId, b.now());
    // memberships and decisions come back in slices, then the examples
    const tally = { removed: new Set<number>(), restored: new Set<number>() };
    await b.finishMove(batchId, tally);
    return { removed: tally.removed.size, restored: tally.restored.size };
  };
  // plan 321: its filter writes are recorded for the account's other devices
  const similarFilters = new SimilarFilters(b.categorySync.recordedFilters(), () => b.now());
  /** plan 321: the category, filter, forward and kept-sender commands, each recording its change with it */
  const rules = b.categorySync.recorded;
  // plan 145: the same journal as any archive, read again right before each change
  b.today.bind({
    archive: async (ids, narrow, progress) => {
      const r = await actOn(ids, "archive", null, progress, true, { narrow, partialUndo: true });
      return { undoId: r.undoId };
    },
  });
  // plan 335: a code copied from its notification reads its conversation as the reader's copy does (plan 225), but only
  // while that code is still the one it offers: a newer message stays unread (Codex critique #10)
  b.bindCodeCopy(async (messageId) => {
    const [m] = await store.sync.arrivals([messageId]);
    if (!m?.code || m.isRead) return;
    const [thread] = await store.threads.summaries([m.threadId]);
    if (!thread?.unread || thread.code !== m.code || thread.lastDate !== m.date) return;
    await actOn([m.threadId], "markRead", null);
  });
  // plan 143: its steps go through these same journals; nothing about a sentence gets its own way of moving mail
  b.actions.bind({
    act: async (ids, action, narrow, progress) => {
      const r = await actOn(ids, action, null, progress, true, { narrow, partialUndo: true });
      return { undoId: r.undoId };
    },
    toFolder: async (accountId, folder, ids, narrow, progress) => {
      const r = await moveToFolder(accountId, folder, null, ids, progress, narrow);
      return { undoId: r.undoId };
    },
    toCategory: async (categoryId, slice, narrow, record) => {
      await requireCategory(categoryId);
      const shownPins = await pinsShown(categoryId, slice);
      // `bulk`, and nothing planned: a sentence never forwards (revision 1)
      const { batchId } = await store.categories.beginMove({ to: categoryId, threadIds: slice, addedBy: "bulk", now: b.now(), source: "sentence" });
      // read after the batch is written, and committed in that same turn (revision 10): nothing can arrive or Stop between them, in either store
      const threadIds = await narrow(slice);
      try {
        if (threadIds.length) {
          const r = await store.categories.applyMoveSlice(batchId, threadIds, b.now());
          b.categorizer.apply(r.deltas);
          b.notifyChanged(r.touched);
        }
      } finally {
        // what it didn't reach stays out of it: nothing's left for the next start. One slice is one transaction, so a failed one did nothing.
        await store.categories.abandonMove(batchId);
      }
      if (!threadIds.length) return;
      const hidden = (await store.categories.list()).some((c) => c.id === categoryId && !c.showInInbox);
      // committed: it counts and has its Undo, whatever training does next (revision 5). A failed training resumes at the next start.
      const moved = new Set(threadIds);
      record({ batchId, left: hidden ? await leaveTop(b, threadIds, shownPins.filter((id) => moved.has(id))) : nothingLeft() });
      await b.finishMove(batchId);
    },
    undoActs,
    // what the top held first: refused (a cap), nothing is taken back and the Undo stays for a retry
    undoMove: ({ batchId, left }) => returnTop(b, left, () => undoMove(batchId)).then((r) => r.restored + r.removed),
    ensureFilter: async (rule, name) => {
      const f = await similarFilters.ensureRule(rule, name, undefined, { asked: true });
      return { filterUndo: f.filterUndo };
    },
    undoFilter: (filterUndo) => similarFilters.undo(filterUndo),
    categoriesChanged: async () => {
      b.server.emit("categories", await store.categories.list());
      b.notifyChanged([]);
    },
  });
  /** filters being applied to existing mail (plan 89: one job each) */
  const applying = new Set<number>();
  let resolveQueue: Promise<unknown> = Promise.resolve();
  const resolving = <T,>(work: () => Promise<T>): Promise<T> => {
    const next = resolveQueue.then(work, work);
    resolveQueue = next.catch(() => undefined);
    return next;
  };
  /** accounts.remove's work; a Gmail account's grant is withdrawn at Google after it's gone here (plan 125) */
  const removeAccount = async (id: number, wasOwner: boolean, gmail: boolean): Promise<{ ok: true; google?: "revoked" | "failed" }> => {
    // plan 321 §5: its forward home is released first (signed, bounded), so the account's other devices may take it at once
    await b.forwardHomes.release(id).catch(() => {});
    await b.dropAccount(id, { remove: true });
    // plan 125: read once nothing can replace it (dropAccount ended the account's sign-ins and renewals)
    const grant = gmail ? await googleGrantOf(b, id) : undefined;
    // plan 107: and its favorite folders, in the one turn of its folder list with the account row (Codex code review
    // round 11 #3: a favorite waiting for the list found the account still there and was written after the cleanup)
    // plan 293: its secrets go with it, in the same transaction; each delete is recorded once it committed
    const secrets = (await store.secrets.names()).filter((name) => name.startsWith(`account:${id}:`));
    await b.withFolderList(id, async () => {
      await b.writeFavorites(() => followFavoriteFolders(store, id, { deleted: "all" }));
      await followFolderFilters(store, id, { deleted: "all" }, b.now(), (m, d) => b.log("warn", m, d));
      // the owner row survives: its account_id is cleared (ON DELETE SET NULL)
      try {
        await store.accounts.remove(id);
      } catch (error) {
        for (const name of secrets) b.secrets.committed("delete", name, "removal", "failed");
        throw error;
      }
    });
    for (const name of secrets) b.secrets.committed("delete", name, "removal");
    b.accountRemoved(id);
    // plan 141: what questions drew on it goes, and what's asking on it stops
    await b.ask.accountRemoved(id);
    b.tasks.accountOff(id);
    // plan 326: it leaves every space (announced: each window's space loses it at once)
    await b.writeSpaces(() => editStoredSpaces(store, { removedAccount: id }));
    b.actions.invalidate(id);
    await b.today.purgeGone();
    forgetSignInVersion(b, id);
    // nobody from a removed account lingers in suggestions
    await b.autocomplete.reset();
    await b.emitAccounts();
    if (wasOwner) await b.emitOwner();
    b.notifyChanged([]);
    // plan 125: gone here first; then Terno's access at Google is withdrawn (bounded, never undoing the removal)
    if (grant === undefined) return { ok: true as const };
    return { ok: true as const, google: await withdrawGoogleGrant(b, grant) };
  };

  return {
    "app.bootstrap": async (_p, ctx) => {
      const [accounts, categories, folders, counts, settings, owner] = await Promise.all([
        store.accounts.list(),
        store.categories.list(),
        store.folders.list(),
        store.threads.counts(b.now()).then((c) => b.today.withCount(c)),
        readSettings(store),
        // agents get the mailboxes, not the person's identity
        ctx.origin === "mcp" ? null : store.owner.get(),
      ]);
      return {
        host: { ...b.host, storage: store.capabilities.engine },
        accounts: await b.accountViews(accounts),
        categories,
        folders,
        counts,
        // plan 17 (Codex R12): the quick filters this backend knows; a renderer offers only these
        filters: [...LIST_FILTERS],
        settings,
        owner,
        demo: b.demo,
        signatures: ctx.origin === "mcp" ? undefined : await b.signatures.list(),
        demoCorpus: b.demo && ctx.origin !== "mcp" ? await store.settings.get<string | null>(DEMO_CORPUS_REVISION_KEY, null) : null,
        devAi: b.options.devAi && ctx.origin !== "mcp" ? { anthropic: Boolean(b.options.devAi.anthropic), openai: Boolean(b.options.devAi.openai), jev: Boolean(b.options.devAi.jev) } : null,
        plan: ctx.origin === "mcp" ? undefined : await planState(b),
        version: b.options.version,
        now: b.now(),
      };
    },

    // plan 297: from a click on Get Pro; the same rule as the surfaces that offer it, checked again here. Plan 298: the
    // purchase is made on Terno's server and kept before its checkout opens
    "plan.checkout": async ({ interval, tier, revision, price }) => {
      const settings = await readSettings(store);
      const eligible = proOfferEligible({ state: await planState(b), simulated: Boolean(b.options.devAi && settings.devAi), demo: b.demo });
      if (!eligible) throw new RpcError("BAD_REQUEST", L("errors.pro.unavailable"));
      await b.pro.checkout(interval, tier, revision, price);
      return { ok: true as const };
    },
    // plan 372: Get Pro on the iPhone, as plan.checkout's offer applies, never in a demo (a dev run's stand-in sells no App Store)
    "plan.applePrepare": async ({ interval }) => {
      const settings = await readSettings(store);
      const state = await planState(b);
      const eligible = proOfferEligible({ state, simulated: Boolean(b.options.devAi && settings.devAi), demo: b.demo });
      if (!eligible || b.demo || state.offer.standIn) throw new RpcError("BAD_REQUEST", L("errors.pro.unavailable"));
      return b.pro.applePrepare(interval);
    },
    // plan 372: StoreKit's transactions (a purchase, a renewal, Restore's): Terno's server says what each is
    "plan.appleSubmit": ({ jws, restore }) => b.pro.appleSubmit(jws, restore),
    // plan 308: each from a Pro screen opening or a click there
    "plan.catalog": () => b.pro.catalog(),
    "plan.change": ({ tier, revision, interval, price }) => b.pro.change(tier, revision, interval, price),
    "plan.dismissHint": () => b.pro.dismissHint(),
    // plan 298: the rest of the purchase, each from something the user did (or a window's wake-up for their purchase)
    "plan.claimStatus": () => b.pro.claimStatus(),
    "plan.sendCode": ({ email }) => b.pro.sendCode(email),
    "plan.verifyCode": ({ code, email }) => b.pro.verifyCode(code, email),
    "plan.deviceCode": async ({ code }) => {
      await b.devices.signInWithCode(code);
      return b.pro.state();
    },
    // plan 320 §3.5: the person's own sign-out (this Mac leaves the Terno account and unpairs)
    "plan.signOut": () => b.pro.signOut(),
    "plan.watchCode": (_p, ctx) => b.watchCode(ctx),
    "plan.stopCodeWatch": (_p, ctx) => b.stopCodeWatch(ctx),
    "plan.portal": async () => {
      await b.pro.portal();
      return { ok: true as const };
    },
    "plan.refresh": () => b.pro.refresh(),
    "plan.consentAi": ({ consent }) => b.pro.consentAi(consent),
    "plan.welcomeSeen": ({ at }) => b.pro.welcomeSeen(at),
    // plan 320 §3.5, §4.3–4.4: Settings → My Account → Devices (never an agent's: none is in AGENT_METHODS)
    "devices.state": () => b.devices.state(),
    "devices.current": () => b.devices.current(),
    "devices.list": () => b.devices.listNow(),
    "devices.cancelPairing": () => b.devices.cancelPairing(),
    "devices.enterCode": ({ code }) => b.devices.enterCode(code),
    "devices.useCode": () => b.devices.useCode(),
    "devices.joinAgain": () => b.devices.joinAgain(),
    "devices.showCodeHere": () => b.devices.showCodeHere(),
    "devices.notMe": () => b.devices.notMe(),
    "devices.dismissAdded": ({ installId }) => b.devices.dismissAdded(installId),
    "devices.dismissNotice": ({ notice }) => b.devices.dismissNotice(notice),
    "devices.sendCode": () => b.devices.sendCode(),
    "devices.verifyCode": ({ code }) => b.devices.verifyCode(code),
    "devices.remove": ({ installId, lostOrStolen }) => b.devices.remove(installId, lostOrStolen),
    "devices.startOver": () => b.devices.startOver(),
    "devices.setSwitch": (p) => b.devices.setSwitch(p.switch, p.on),
    "devices.restoreOwnSettings": () => b.devices.restoreOwnSettings(),
    "devices.signOutOthers": () => b.devices.signOutOthers(),
    "dev.standIn": async (_p, ctx) => ({ on: Boolean(b.options.devStandIn) && ctx.origin === "renderer" }),
    // plan 345: only a dev run with its stand-in as Pro's server, and only the window (never an agent)
    "dev.simulatePayment": async (_p, ctx) => {
      const standIn = b.options.devStandIn;
      if (!standIn || ctx.origin !== "renderer") throw new RpcError("FORBIDDEN", L("errors.pro.unavailable"));
      const claim = await b.pro.newestPendingClaim();
      if (!claim) throw new RpcError("BAD_REQUEST", L("errors.dev.noCheckout"));
      standIn.pay(claim);
      return b.pro.claimStatus();
    },

    "app.export": () => exportMailbox(b),

    "app.import": ({ data }) => importMailbox(b, data),

    // the Waiting filter reads its window from the backend's clock
    // plan 419: a tab across accounts and the Inbox's parts are resolved here, as select-all's are
    "threads.list": async (p) => store.threads.list({ ...(await inboxWhere(b, p)), now: b.now() }),

    "threads.search": async (params, ctx) => {
      // plan 299: an agent's searches run side by side (each answered), at most a few at once per session
      if (ctx.origin === "mcp") return b.agentSearches.run(ctx.clientId, () => searchThreads(params, ctx, new AbortController()));
      // Latest-wins per client: a query superseded while queued is not executed.
      const seq = (b.searchSeq.get(ctx.clientId) ?? 0) + 1;
      b.searchSeq.set(ctx.clientId, seq);
      await b.platform.yield();
      // i18n-ignore: never shown; the list drops CANCELLED (state/list.ts)
      if (b.searchSeq.get(ctx.clientId) !== seq) throw new RpcError("CANCELLED", "Superseded by a newer search");
      // this query supersedes the one still running, whatever it turns out to be
      b.searchAborts.get(ctx.clientId)?.abort();
      const abort = new AbortController();
      b.searchAborts.set(ctx.clientId, abort);
      try {
        return await searchThreads(params, ctx, abort);
      } finally {
        if (b.searchAborts.get(ctx.clientId) === abort) b.searchAborts.delete(ctx.clientId);
      }
    },

    // plan 158: the matching sentence of the rows on screen, after the search answered (it never waits for this). The
    // store's own bounded read for Ask, in both engines: never Spam or Trash, whose rows keep their own line
    "threads.excerpts": async ({ query, threadIds, lane }, ctx) => {
      // plan 331: the list's and the palette's asks are each latest-wins, apart
      const key = lane ? `${ctx.clientId}\u0000${lane}` : ctx.clientId;
      b.excerptAborts.get(key)?.abort();
      const abort = new AbortController();
      b.excerptAborts.set(key, abort);
      try {
        const parsed = parseSearch(query, b.now());
        const match = rowMatchOf(parsed);
        const needles = match?.body ?? [];
        if (!match || !needles.length || !threadIds.length) return { excerpts: [] };
        // these threads are the search's answer already: account: and category: have had their say
        const search = resolveSearch({ ...parsed, accounts: [], categories: [], excludeAccounts: [], excludeCategories: [] }, query, {}, { accounts: [], categories: [] });
        // a thread's newest few matches, newest first: a reply may hold the word only where it quotes it, and quotes aren't read
        const maxMessages = threadIds.length * EXCERPT_MESSAGES;
        const [{ messages }, summaries] = await Promise.all([store.ask.passages({ threadIds, queries: [search], maxMessages, maxChars: maxMessages * 2400, signal: abort.signal }), store.threads.summaries(threadIds)]);
        // plan 428: the sentence takes the preview's place, so it leads with what the sender and subject don't show (a
        // subject with "invoice", for `invoice overdue`, wants the sentence with "overdue"); any match does when none has it
        const rows = new Map(summaries.map((t) => [t.id, t]));
        const unshownBy = new Map<number, MatchNeedle[]>();
        const unshownOf = (id: number) => {
          let got = unshownBy.get(id);
          if (!got) {
            const t = rows.get(id);
            unshownBy.set(id, (got = t ? unshownNeedles(match, [t.fromName || t.fromEmail, t.subject]) : []));
          }
          return got;
        };
        const excerpts = new Map<number, { text: string; wanted: boolean }>();
        for (const m of messages) {
          const had = excerpts.get(m.threadId);
          if (had?.wanted) continue;
          // (what they don't show is some of the words, or all of them: then one look does)
          const unshown = unshownOf(m.threadId);
          const prefer = unshown.length ? unshown : needles;
          const text = matchExcerpt(m.text, prefer);
          if (text) excerpts.set(m.threadId, { text, wanted: true });
          else if (!had && prefer.length < needles.length) {
            const any = matchExcerpt(m.text, needles);
            if (any) excerpts.set(m.threadId, { text: any, wanted: false });
          }
        }
        return { excerpts: [...excerpts].map(([threadId, e]) => ({ threadId, text: e.text })) };
      } finally {
        if (b.excerptAborts.get(key) === abort) b.excerptAborts.delete(key);
      }
    },

    "reader.hydrate": async ({ threadId, messageId }, ctx) => {
      if (ctx.origin !== "renderer") throw new RpcError("FORBIDDEN", L("attachments.unavailable"));
      return b.hydrateBody(threadId, messageId);
    },
    // plan 272: the renderer's own Show original; its bytes are the opening client's alone
    "reader.original": (p, ctx) => {
      if (ctx.origin !== "renderer") throw new RpcError("FORBIDDEN", L("attachments.unavailable"));
      return b.originals.open(p, ctx.clientId);
    },
    "reader.originalPiece": async ({ requestId, index }, ctx) => {
      if (ctx.origin !== "renderer") throw new RpcError("FORBIDDEN", L("attachments.unavailable"));
      return b.originals.piece(requestId, index, ctx.clientId);
    },
    "reader.originalClose": async ({ requestId }, ctx) => {
      if (ctx.origin !== "renderer") throw new RpcError("FORBIDDEN", L("attachments.unavailable"));
      b.originals.close(requestId, ctx.clientId);
      return { ok: true as const };
    },

    "threads.get": async ({ threadId, bodyFormat }) => {
      const thread = await store.threads.get(threadId, { bodyFormat });
      if (!thread) throw new RpcError("NOT_FOUND", L("errors.threadGone"));
      const { categorization, newsletterFrom, ...detail } = thread;
      return {
        ...detail,
        // plan 282: why it's out of the Inbox, while that holds
        putAway: await withHolding(await store.putAway.of(threadId, b.now())),
        // plan 440 / 561: the phone reads a newsletter's one message as an article, using the fact already loaded by threads.get
        newsletter: await readsAsNewsletter(b, newsletterFrom, detail.messages.length),
        categorization: { auto: categorization.auto, suggestions: categorization.suggestions.map((s) => ({ categoryId: s.categoryId, p: s.p, reasons: s.reasons })) },
      };
    },

    "threads.bodyPart": (input) => store.threads.bodyPart(input),
    "links.resolve": ({ id }) => resolveLink(store, id),
    "links.of": (p) => linksOf(store, p),

    "threads.act": async ({ threadIds, action }, ctx) => {
      const signal = Backend.learningSignal(action);
      // only explicit renderer actions feed learned filters
      const learned = signal && ctx.origin === "renderer" ? signal : null;
      const r = await actOn([...new Set(threadIds)], action, learned);
      // plan 234: the offers read the kept actions, which can move while no count does (a read conversation archived)
      if (learned && r.threads.length) b.learningChanged();
      return { affected: r.threads.length, undoId: r.undoId };
    },
    "threads.scopeCount": ({ scope }) => countThreadScope(b, scope),
    "threads.actScope": async ({ scope, action, jobId }) => {
      const { ids, capped } = await resolveThreadScope(b, scope);
      if (capped) throw new RpcError("BAD_REQUEST", L("errors.tooManyThreads"));
      const progress = progressReporter(b, jobId, ids.length);
      progress(0);
      // a sweep over a whole view says nothing about senders: never a learning signal
      const r = await actOn(ids, action, null, progress, true);
      progress(ids.length);
      return { undoId: r.undoId, affected: r.threads.length, total: ids.length };
    },
    // plan 275: Focused Inbox's "always in the Inbox" / "always to Other" for one Outlook sender
    "threads.classifySender": async ({ threadIds, address, as }) => {
      const ids = [...new Set(threadIds)];
      const sender = address.toLowerCase();
      const accountIds = new Set((await store.threads.summaries(ids)).map((t) => t.accountId));
      const account = accountIds.size === 1 ? await store.accounts.get([...accountIds][0]!) : null;
      if (!account || !hasTab(account.kind, "other")) throw new RpcError("BAD_REQUEST", L("errors.tab.notThisAccount"));
      // the rule is for the one sender these conversations' mail is from (code review #5: an archived reply from another
      // person was the summary's sender)
      for (const id of ids) {
        const from = new Set((await store.threads.get(id))?.messages.filter((m) => !m.isSent && !m.isTrash && !m.isSpam).map((m) => m.from.email.toLowerCase()));
        if (from.size !== 1 || !from.has(sender)) throw new RpcError("BAD_REQUEST", L("errors.senderOverride.mixed"));
      }
      // the sender's rule before this one, so Undo puts it back (code review #2); unknown when it can't be read now
      const provider = await b.provider(account.id);
      const prior = await provider?.senderOverride?.(sender, b.abort.signal).catch(() => undefined);
      const moved = await actOn(ids, as === "other" ? "toOther" : "moveToInbox", null);
      // an undo id even when the conversations were already there: the rule is what it takes back
      const undoId = moved.undoId ?? remember([]);
      senderOverrides.set(undoId, { accountId: account.id, address: sender, as, ...(prior !== undefined && { prior }) });
      for (const key of senderOverrides.keys()) if (senderOverrides.size > 16) senderOverrides.delete(key);
      try {
        b.opsQueued([await store.ops.enqueueAccount({ accountId: account.id, kind: CLASSIFY_SENDER, payload: { address: sender, as } satisfies SenderClassificationPayload, now: b.now() })]);
      } catch (error) {
        // the move is done and stays undoable (code review #4): its Undo goes with the error
        senderOverrides.delete(undoId);
        throw new RpcError("INTERNAL", error instanceof Error ? error.message : String(error), { undoId }, { expected: false, cause: error });
      }
      return { undoId, affected: moved.threads.length };
    },
    "threads.undo": async ({ undoId, jobId }) => {
      return { restored: await undoActs(undoId, jobId) };
    },

    "reminders.list": () => b.reminders.refresh(),
    "reminders.set": async ({ threadIds, dueAt, kind }) => {
      const r = await b.reminders.set([...new Set(threadIds)], dueAt, kind);
      if (!r) throw new RpcError("BAD_REQUEST", L("errors.remindersFull", { max: REMINDERS_MAX }));
      return r;
    },
    "reminders.clear": async ({ threadIds, dueOnly, exact }) => ({ cleared: exact ? await b.reminders.clearExact(exact, dueOnly ?? false) : await b.reminders.clear(threadIds, dueOnly ?? false) }),
    "reminders.restore": async ({ drop, put }) => {
      if (!(await b.reminders.restore(drop, put))) throw new RpcError("BAD_REQUEST", L("errors.remindersFull", { max: REMINDERS_MAX }));
      return { ok: true as const };
    },
    "reminders.threads": async ({ dueOnly, accountId, accounts }) => {
      const now = b.now();
      const scope = accountScope({ accountId, accounts });
      const rows = (await b.reminders.refresh()).reminders.filter((r) => !dueOnly || r.dueAt <= now);
      const at = new Map(rows.map((r) => [r.threadId, r.dueAt]));
      const items = (await store.threads.summaries([...at.keys()])).filter((t) => !t.inTrash && !t.inSpam && inAccountScope(scope, t.accountId));
      // the Inbox's top: the newest due first; the Reminders list: the soonest first
      items.sort((x, y) => (dueOnly ? at.get(y.id)! - at.get(x.id)! : at.get(x.id)! - at.get(y.id)!) || y.id - x.id);
      return { items };
    },

    "pins.list": () => b.pins.refresh(),
    "pins.add": async ({ threadIds }) => {
      const added = await b.pins.add([...new Set(threadIds)]);
      if (!added) throw new RpcError("BAD_REQUEST", L("errors.pinsFull", { max: PINS_MAX }));
      return { added };
    },
    "pins.remove": async ({ threadIds }) => ({ removed: await b.pins.remove([...new Set(threadIds)]) }),
    "pins.restore": async ({ drop, put }) => {
      if (!(await b.pins.restore(drop, put))) throw new RpcError("BAD_REQUEST", L("errors.pinsFull", { max: PINS_MAX }));
      return { ok: true as const };
    },
    "pins.threads": async ({ accountId, accounts }) => {
      const scope = accountScope({ accountId, accounts });
      const at = new Map((await b.pins.refresh()).pins.map((p) => [p.threadId, p.pinnedAt]));
      // spam reaches nothing, and the trash is put away: neither shows on the top (they come back with their conversation)
      const items = (await store.threads.summaries([...at.keys()])).filter((t) => !t.inTrash && !t.inSpam && inAccountScope(scope, t.accountId));
      // the newest pin first
      items.sort((x, y) => at.get(y.id)! - at.get(x.id)! || y.id - x.id);
      return { items };
    },

    "folders.moveThreads": ({ accountId, folder, from, threadIds, jobId }) => {
      const progress = progressReporter(b, jobId, threadIds.length);
      return moveToFolder(accountId, folder, from, threadIds, progress);
    },
    "folders.moveScope": async ({ accountId, folder, from, scope, filterName, jobId }) => {
      await requireFolder(accountId, folder);
      // plan 128: the filter first, so mail that arrives while the set moves is caught by it (the set is fixed below)
      let filter: { id: number; filterUndo: number | null; retargeted: { from: string } | null } | null = null;
      let filterFailed = false;
      try {
        const f = await similarFilters.ensureRule(folderRule(scope, accountId, folder), filterName);
        filter = { id: f.filter.id, filterUndo: f.filterUndo, retargeted: f.retargetedFolder };
      } catch (error) {
        // the mail still moves and stays undoable: the result says the filter is missing
        filterFailed = true;
        const partial = error instanceof RpcError ? (error.details as { filterUndo?: unknown } | undefined)?.filterUndo : undefined;
        if (typeof partial === "number") filter = { id: 0, filterUndo: partial, retargeted: null };
        b.log("warn", "folder filter failed", error instanceof Error ? error.message : error);
      }
      try {
        // resolved once, as a sweep is: filing changes the scope's own "not in it yet"
        const ids = await resolving(async () => {
          const cap = b.options.similarCap ?? SCOPE_CAP;
          const found = new Set<number>();
          for (let cursor: number | null = null; ; ) {
            const page = await store.similar.resolvePage(scope, { accountId, folder }, [], cursor, b.options.similarPage ?? SIMILAR_PAGE);
            for (const id of page.ids) found.add(id);
            if (found.size > cap) throw new RpcError("BAD_REQUEST", L("errors.tooManyThreads"));
            if (page.next === null) break;
            cursor = page.next;
            await b.yieldTurn();
          }
          return [...found];
        });
        const progress = progressReporter(b, jobId, ids.length);
        progress(0);
        const r = await moveToFolder(accountId, folder, from, ids, progress);
        progress(ids.length);
        return { ...r, filter, filterFailed };
      } catch (error) {
        // what moved and the filter stay: the renderer can still undo both
        throw withFilterUndo(error, filter?.filterUndo ?? null);
      }
    },
    "similar.offers": ({ threadIds, action }) => store.similar.offers(threadIds, action),
    "similar.apply": async ({ threadIds, scope, action, jobId, filterName, always }) => {
      const targets = new Set(threadIds);
      // resolved once, in pages of the scope's messages with a turn between them, refused as soon as it passes the cap;
      // one sweep resolves at a time (a store keeps a few walks between pages: sweeps never crowd out each other's)
      const { ids, skipped } = await resolving(async () => {
        const cap = b.options.similarCap ?? SCOPE_CAP;
        const found = new Set<number>();
        // the valued threads left out, and only those (one found later, unstarred meanwhile, leaves it): bounded like the scope
        const left = new Set<number>();
        for (let cursor: number | null = null; ; ) {
          const page = await store.similar.resolvePage(scope, action, threadIds, cursor, b.options.similarPage ?? SIMILAR_PAGE);
          for (const id of page.ids) {
            found.add(id);
            left.delete(id);
          }
          for (const id of page.kept) if (!found.has(id) && left.size <= cap + COUNT_CAP) left.add(id);
          if (found.size > cap) throw new RpcError("BAD_REQUEST", L("errors.tooManyThreads"));
          if (page.next === null) break;
          cursor = page.next;
          await b.yieldTurn();
        }
        return { ids: [...found], skipped: left.size };
      });
      // plan 217: then the filter, before the sweep, so mail arriving while the set is swept is caught by it (a refusal
      // above made none: nothing to take back); spam always makes it, archive and delete when asked (the renderer's default)
      let filter: { id: number; filterUndo: number | null } | null = null;
      let filterFailed = false;
      if (action === "spam" || always) {
        try {
          const f = await similarFilters.ensure(scope, action, filterName);
          filter = { id: f.filter.id, filterUndo: f.filterUndo };
        } catch (error) {
          // the mail is still swept and undoable: the result says the filter is missing
          filterFailed = true;
          // what committed before the failure still comes back with Undo (Codex review)
          const partial = error instanceof RpcError ? (error.details as { filterUndo?: unknown } | undefined)?.filterUndo : undefined;
          if (typeof partial === "number") filter = { id: 0, filterUndo: partial };
          b.log("warn", "similar filter failed", error instanceof Error ? error.message : error);
        }
        // the filter holds back its learned offer (plan 234)
        b.learningChanged();
      }
      // from here a failure still names the filter made above, so Undo takes it back
      try {
        const progress = progressReporter(b, jobId, ids.length);
        progress(0);
        let late = 0;
        // a sweep, never a learning signal; what was starred or replied meanwhile stays (the targets don't)
        const narrow = async (chunk: number[]) => {
          const kept = new Set(await store.similar.kept(chunk.filter((id) => !targets.has(id))));
          late += kept.size;
          return chunk.filter((id) => !kept.has(id));
        };
        const r = await actOn(ids, action, null, progress, true, { narrow, partialUndo: true });
        progress(ids.length);
        return { affected: r.threads.length, skipped: Math.min(skipped + late, COUNT_CAP), undoId: r.undoId, filter, filterFailed };
      } catch (error) {
        throw withFilterUndo(error, filter?.filterUndo ?? null);
      }
    },
    "similar.undo": async ({ undoId, filterUndo, jobId }) => {
      // the filter first: no new mail is caught while the threads come back
      if (filterUndo !== null) {
        await similarFilters.undo(filterUndo);
        // its learned offer may come back (plan 234); a rule back on or off is Put away's news too
        b.learningChanged();
        await rulesChanged();
      }
      if (undoId === null) return { restored: 0 };
      return { restored: await undoActs(undoId, jobId) };
    },
    "categories.create": async ({ name, color, showInInbox }) => {
      const c = await rules.categories.create(name, color ?? nextColor((await store.categories.list()).map((x) => x.color)), { showInInbox });
      b.server.emit("categories", await store.categories.list());
      return c;
    },
    "categories.update": async ({ id, ...patch }) => {
      const c = await rules.categories.update(id, patch);
      if (!c) throw new RpcError("NOT_FOUND", L("errors.categoryGone"));
      b.server.emit("categories", await store.categories.list());
      // plan 83: the Inbox's lists and counts (and the Dock) follow what it shows
      if (patch.showInInbox !== undefined) b.notifyChanged([]);
      return c;
    },
    "categories.reorder": async ({ ids }) => {
      const list = await rules.categories.reorder(ids);
      b.server.emit("categories", list);
      return list;
    },
    "categories.delete": async ({ id }) => {
      await rules.categories.delete(id);
      await rulesChanged();
      b.categorizer.dropCategory(id);
      b.server.emit("categories", await store.categories.list());
      b.notifyChanged([]);
      return { ok: true as const };
    },
    "categories.addThreads": async ({ categoryId, threadIds, source }, ctx) => {
      // plan 183 (Codex critique #1): a later reply in a conversation an agent filed into a category that forwards goes too
      if (ctx.origin === "mcp") await agentMayFile([categoryId]);
      return fileThreads(categoryId, threadIds, ctx.origin === "mcp" ? "agent" : ADDED_BY[source], source);
    },
    "categories.moveThreads": async ({ to, threadIds, source }, ctx) => {
      await requireCategory(to);
      // don't add the move to the turn that parsed 5,000 ids, nor to what that turn scheduled
      await b.yieldTurn();
      const shownPins = await pinsShown(to, threadIds);
      // recorded at once; memberships move in slices (every other category left, each row journaled), then the training
      const { batchId } = await store.categories.beginMove({ to, threadIds, addedBy: ctx.origin === "mcp" ? "agent" : ADDED_BY[source], now: b.now(), source });
      await b.finishMove(batchId);
      const r = await store.categories.moveOutcome(batchId);
      await endTopIfHidden(to, threadIds, batchId, shownPins);
      // plan 116: one conversation dragged here by hand may go (a drag of several never)
      if (r.added.length && threadIds.length === 1) b.planForwards({ threadIds: r.added, filed: ctx.origin === "mcp" ? [] : r.added.map((threadId) => ({ threadId, categoryIds: [to] })) });
      return { added: r.added.length, addedIds: r.added, batchId, moved: r.moved };
    },
    "categories.addScope": async ({ categoryId, scope, jobId }) => {
      await requireCategory(categoryId);
      const { ids, capped } = await resolveThreadScope(b, scope);
      if (capped) throw new RpcError("BAD_REQUEST", L("errors.tooManyThreads"));
      const progress = progressReporter(b, jobId, ids.length);
      progress(0);
      // a selection of a whole view weighs like the snackbar's bulk adds
      const r = await fileThreads(categoryId, ids, "bulk", "selection", progress);
      progress(ids.length);
      return { added: r.added, batchId: r.batchId };
    },
    "categories.removeThreads": async ({ categoryId, threadIds, reason }) => {
      let removed = 0;
      await sliced([...new Set(threadIds)], async (chunk) => {
        const r = await b.filings.remove({ categoryId, threadIds: chunk, reason, now: b.now() });
        b.categorizer.apply(r.deltas);
        removed += r.removed.length;
        b.notifyChanged(chunk);
      });
      return { removed };
    },
    "categories.removeSender": async ({ categoryId, email }) => {
      await requireCategory(categoryId);
      // the set is fixed once, by the same search as "Search mail from X", inside the category
      const { ids, capped } = await resolveThreadScope(b, { kind: "search", query: `from:${email}`, categoryId });
      if (capped) throw new RpcError("BAD_REQUEST", L("errors.tooManyThreads"));
      // a move that only leaves: every row, example and decision journaled, so categorize.undo is exact
      const { batchId } = await store.categories.beginMove({ to: categoryId, threadIds: ids, addedBy: "user", now: b.now(), source: "sender", leave: true });
      try {
        await b.finishMove(batchId);
      } catch (error) {
        // what was applied stays journaled (and resumes at the next start): the renderer can still undo it
        throw new RpcError("INTERNAL", error instanceof Error ? error.message : String(error), { batchId }, { expected: false, cause: error });
      }
      const { moved } = await store.categories.moveOutcome(batchId);
      return { batchId: moved.length ? batchId : null, removed: moved };
    },
    "categorize.quickActions": async ({ categoryId, threadIds }) => {
      await requireCategory(categoryId);
      return store.categorize.quickActions(categoryId, threadIds, b.categorizer.model);
    },
    "categorize.count": ({ categoryId, scope }) => store.categorize.countScope(categoryId, scope, b.now()),
    "categorize.preview": async ({ categoryId, scope, limit }) => {
      const ids = await store.categorize.resolveScope(categoryId, scope, b.now(), COUNT_CAP + 1);
      return { count: Math.min(ids.length, COUNT_CAP), capped: ids.length > COUNT_CAP, sample: await store.threads.summaries(ids.slice(0, limit)) };
    },
    "categorize.apply": async ({ categoryId, scope, always, filterName, move }, ctx) => {
      await requireCategory(categoryId);
      // plan 183 (Codex critique #1): a later reply in a filed conversation forwards, so an agent's filing alone, not only
      // its "always", needs leave to send
      if (ctx.origin === "mcp") await agentMayFile([categoryId]);
      // plan 80: the filter first, so mail that arrives while the set is filed is caught by it (the set is fixed below)
      let filter: { id: number; filterUndo: number | null; retargeted: { from: number } | null } | null = null;
      let filterFailed = false;
      if (always && isFilterable(scope)) {
        try {
          const f = await similarFilters.ensureRule(categoryRule(scope, categoryId), filterName ?? (scope.kind === "words" ? scope.terms.join(", ") : similarValue(scope)));
          filter = { id: f.filter.id, filterUndo: f.filterUndo, retargeted: f.retargeted };
        } catch (error) {
          // the mail is still filed and undoable: the result says the filter is missing
          filterFailed = true;
          // what committed before the failure (a filter made, then another failing to turn off) still comes back with Undo
          const partial = error instanceof RpcError ? (error.details as { filterUndo?: unknown } | undefined)?.filterUndo : undefined;
          if (typeof partial === "number") filter = { id: 0, filterUndo: partial, retargeted: null };
          b.log("warn", "category filter failed", error instanceof Error ? error.message : error);
        }
      }
      const addedBy = ctx.origin === "mcp" ? "agent" : "bulk";
      let added = 0;
      let batchId = 0;
      // plan 91: a move's batch is journaled from its start: a failure partway still names it
      let moving = false;
      // from here a failure still names the filter made above (plan 81: resolving or the batch failing stranded it)
      try {
        // the set is fixed here, once: filing changes the scope's own "not yet in the category" predicate
        // never what's already in the category (plan 91, review): a thread deliberately in it and another keeps both
        const ids = await store.categorize.resolveScope(categoryId, scope, b.now());
        // that read can be a whole mailbox's: the first slice gets a turn of its own, so the two aren't one stall (plan 139)
        await b.platform.yield();
        if (move) {
          // plan 91: an exclusive move of the whole set, like a drag (other categories left, every row journaled)
          if (ids.length === 0) return { batchId: null, added: 0, filter, filterFailed };
          ({ batchId } = await store.categories.beginMove({ to: categoryId, threadIds: ids, addedBy, now: b.now(), source: "snackbar" }));
          moving = true;
          await b.finishMove(batchId);
          const r = await store.categories.moveOutcome(batchId);
          const changed = new Set([...r.added, ...r.moved]);
          return { batchId: changed.size ? batchId : null, added: changed.size, filter, filterFailed };
        }
        batchId = await store.categories.createBatch(categoryId, always ? "always" : "snackbar", scope, b.now());
        await b.runSliced(ids, 100, async (chunk) => {
          const r = await b.filings.add({ categoryId, threadIds: chunk, addedBy, now: b.now(), batchId }, { one: ids.length === 1 });
          b.categorizer.apply(r.deltas);
          added += r.added.length;
          b.notifyChanged(r.added);
        });
      } catch (error) {
        // what committed stays filed (a move's journal holds it), and the filter stays: the renderer can still undo both
        const details = { batchId: added || moving ? batchId : null, filterUndo: filter?.filterUndo ?? null };
        throw new RpcError("INTERNAL", error instanceof Error ? error.message : String(error), details, { expected: false, cause: error });
      }
      return { batchId: added ? batchId : null, added, filter, filterFailed };
    },
    /**
     * Plan 91: what one action offers next, the same everywhere (snackbars, menus): the scopes the targets share,
     * each with what it would change now, and whether every target came from a sender that isn't a person.
     */
    "offers.forAction": async ({ threadIds, action }) => {
      // known not to be a person's, every one (not merely "not known to be": the facts may still be coming)
      const automated = await store.similar.automated(threadIds);
      if (typeof action === "string" || "folder" in action) return { ...(await store.similar.offers(threadIds, action)), automated };
      await requireCategory(action.category);
      const { senderName, scopes } = await store.similar.scopes(threadIds);
      const offers = await Promise.all(
        // what it would still change: not the targets (already there), nothing already in the category
        scopes.map(async (scope) => ({ scope, ...(await store.categorize.countScope(action.category, scope, b.now())), skipped: 0 })),
      );
      return { senderName, offers, automated };
    },
    // what a model made of the user's mail is the reader's alone
    "scheduling.read": (p, ctx) => b.scheduling.read(p, ctx.origin === "renderer" ? ctx.clientId : null),
    "invitations.read": async ({ threadId }, ctx) => {
      await requireInvitationAccess(ctx);
      return ctx.origin === "mcp" ? b.invitations.preview(threadId) : b.invitations.read(threadId);
    },
    "invitations.answer": async (p, ctx) => {
      await requireInvitationAccess(ctx);
      if (ctx.origin === "mcp" && !p.expectedRevision) throw new RpcError("STALE", L("invitation.refused.changed"));
      return b.invitations.answer(p, ctx.origin === "mcp" ? async () => {
        await requireInvitationAccess(ctx);
        if (!agentsMaySend(await readAgents(store))) throw new RpcError("FORBIDDEN", agentRefusal("send", "invitations.answer"));
      } : undefined);
    },
    // plan 475: the calendar (agents read and change it through AGENT_METHODS, stage 4; files and calendar settings are the user's)
    "calendar.state": () => b.calendar.state(),
    "calendar.range": ({ fromMs, toMs, calendarIds, includeProtection }) => b.calendar.range(fromMs, toMs, calendarIds, includeProtection),
    "calendar.event": ({ id, occurrenceKey }) => b.calendar.event(id, occurrenceKey),
    "calendar.save": (p) => b.calendar.save(p),
    "calendar.delete": (p) => b.calendar.delete(p),
    "calendar.undo": ({ token }) => b.calendar.undo(token),
    "calendar.tellGuests": (p) => b.calendar.tellGuests(p),
    "calendar.editingCalendars": ({ ids }, ctx) => {
      b.calendar.editingCalendars(ctx.clientId, ids);
      return { ok: true as const };
    },
    "calendar.createCalendar": (p) => b.calendar.manageCalendar("create", p),
    "calendar.deleteCalendar": (p) => b.calendar.manageCalendar("delete", p),
    "calendar.setVisibility": ({ ids, only }) => b.calendar.setVisibility(ids, only),
    "calendar.reorder": async ({ ids }) => {
      if (await b.calendar.reorder(ids)) await b.emitAccounts();
      return { ok: true as const };
    },
    "calendar.updateCalendar": ({ id, ...patch }) => b.calendar.updateCalendar(id, patch),
    "calendar.import": ({ calendarId, ics }) => b.calendar.importIcs(calendarId, ics),
    "calendar.importFile": ({ accountId, assetId }) => b.calendar.importFile(accountId, assetId),
    "calendar.subscribe": (p) => b.calendar.subscribe(p),
    "calendar.refreshFeed": ({ id }) => b.calendar.refreshFeed(id),
    "calendar.schedules": (p) => b.calendar.schedules(p),
    "calendar.protect": (p) => b.calendar.protect(p),
    "calendar.organize": (p) => b.calendar.organize(p),
    "calendar.history": ({ ids, query, continuation }) => b.calendar.history(ids, query, continuation),
    "calendar.exportCalendar": ({ id, roster }) => b.calendar.exportCalendar(id, roster),
    "calendar.export": ({ id, schedule }) => b.calendar.exportIcs(id, schedule),
    "calendar.connect": async ({ accountId }) => {
      await b.calendar.canConnect(accountId);
      await reconnectAccount(b, accountId, undefined, { calendar: true, required: true });
      return b.calendar.state();
    },
    "calendar.disconnect": async ({ accountId }) => {
      const { kept } = await b.calendar.disconnect(accountId);
      return { state: await b.calendar.state(), kept };
    },
    "calendar.showing": ({ showing }, ctx) => {
      b.calendar.remote.show(ctx.clientId, showing);
      if (showing) void b.calendar.refreshSubscriptions().catch(() => {});
      return { ok: true as const };
    },
    "calendar.resolve": async ({ id, keep }) => {
      await b.calendar.resolve(id, keep);
      return { ok: true as const };
    },
    "calendar.refresh": () => {
      b.calendar.remote.refresh(true);
      return { ok: true as const };
    },
    "calendar.handOff": ({ max }) => b.calendar.handOff(max),
    "calendar.handed": async ({ alerts }) => {
      await b.calendar.handed(alerts);
      return { ok: true as const };
    },
    "calendar.takeBack": async ({ at, pending }) => {
      await b.calendar.takeBack(at, pending);
      return { ok: true as const };
    },
    "calendar.retrySync": async () => {
      await b.calendar.retrySync();
      return { ok: true as const };
    },
    /** Plan 96: what Unsubscribe would do here, read when the menu opens (no network). */
    "unsubscribe.find": ({ threadId }) => findUnsubscribe(store, threadId),
    "unsubscribe.run": ({ threadId, messageId, method, target }) =>
      runUnsubscribe(
        {
          store,
          transport: b.unsubscribeTransport,
          assert: (url) => b.net.assert("unsubscribe", url),
          signal: b.abort.signal,
          send: async (accountId, mail) => {
            const { opId, threadId: sent, deltas } = await store.compose.queueSend({ accountId, to: [{ name: "", email: mail.to }], cc: [], bcc: [], subject: mail.subject, bodyText: mail.body, recordReply: false, now: b.now() });
            b.categorizer.apply(deltas);
            b.notifyChanged([sent]);
            b.kickWorker();
            return opId;
          },
        },
        threadId,
        { messageId, method, target },
      ),
    "categorize.alwaysOffers": async ({ categoryId, threadId }) => {
      await requireCategory(categoryId);
      const { senderName, scopes } = await store.similar.scopes([threadId]);
      // the narrower first: the same subject from them, then everything from them
      const always = (["subject", "sender"] as const).flatMap((kind) => scopes.filter((s): s is AlwaysScope => s.kind === kind));
      const offers = await Promise.all(always.map(async (scope) => ({ scope, ...(await store.categorize.countScope(categoryId, scope, b.now())) })));
      return { senderName, offers };
    },
    "categorize.predict": async ({ threadId }) => {
      const model = b.categorizer.model;
      return model ? store.categorize.predict(threadId, model, await readAutoCategorize(store), b.now()) : [];
    },
    "categorize.suggestions": async ({ categoryId, limit, accounts }) => {
      // plan 323: To sort is an all-accounts list: an account out of that Inbox stays out of it; plan 326: a space's is its
      // accounts' (one out of the all-accounts Inbox too)
      const pending = await store.categorize.pendingSuggestions({ categoryId, limit, inAllInbox: true, ...(accounts && { accounts }) });
      const summaries = new Map((await store.threads.summaries([...new Set(pending.map((s) => s.threadId))])).map((t) => [t.id, t]));
      return {
        items: pending.flatMap((s) => {
          const t = summaries.get(s.threadId);
          return t ? [{ ...t, prediction: { categoryId: s.categoryId, p: s.p, decision: "suggest" as const, reasons: s.reasons } }] : [];
        }),
      };
    },
    "categorize.feedback": async ({ threadId, categoryId, verdict }) => {
      await requireCategory(categoryId);
      if (verdict === "accept") {
        await fileThreads(categoryId, [threadId], "suggestion", "suggestion");
        return { ok: true as const };
      }
      b.categorizer.apply(await b.filings.reject(threadId, categoryId, b.now()));
      b.notifyChanged([threadId]);
      return { ok: true as const };
    },
    "categorize.reject": async ({ categoryId, threadIds }) => {
      await requireCategory(categoryId);
      // one thread at a time, as `feedback` answers it, in the time-budgeted slices (each trains on its features: interactive
      // RPCs keep flowing, Codex code review #5); the ones done are told even when a later one fails (the client reloads,
      // and what's still pending comes back)
      const done: number[] = [];
      try {
        await sliced([...new Set(threadIds)], async (chunk) => {
          for (const threadId of chunk) {
            b.categorizer.apply(await b.filings.reject(threadId, categoryId, b.now()));
            done.push(threadId);
          }
        });
      } finally {
        if (done.length) b.notifyChanged(done);
      }
      return { ok: true as const };
    },
    "categorize.stats": () => store.categorize.stats(),
    "categorize.undo": ({ batchId }) =>
      undoFiled(batchId, async (): Promise<{ removed: number; restored?: number }> => {
        if ((await store.categories.movePhase(batchId)) !== null) {
          const { removed, restored } = await undoMove(batchId);
          return { removed, restored };
        }
        let removed = 0;
        await sliced(await store.categories.batchThreads(batchId), async (chunk) => {
          const r = await b.filings.slice(batchId, chunk, (sync) => store.categories.undoBatchPart(batchId, chunk, b.now(), sync));
          b.categorizer.apply(r.deltas);
          removed += r.removed.length;
          b.notifyChanged(r.removed);
        });
        await store.categories.finishUndo(batchId, b.now());
        return { removed };
      }),

    "counts.get": async ({ accounts }) => b.today.withCount(await store.threads.counts(b.now(), accounts), accounts),
    "counts.inboxParts": (p) => inboxPartCounts(b, p),

    "signatures.list": () => b.signatures.list(),
    "signatures.save": ({ id, base, force, name, html, text, restore, forAccount, forAlias }) => b.signatures.save({ id, base, force, name, html, text }, b.now(), { restore, forAccount, forAlias }),
    "signatures.use": async ({ id, accountId, sendAs }) => {
      await b.signatures.use(id, accountId, sendAs);
      return { ok: true as const };
    },
    "signatures.delete": async ({ id }) => ({ cleared: await b.signatures.remove(id) }),
    "signatures.putImage": ({ dataBase64 }) => b.signatures.putImage(dataBase64),
    "signatures.image": async ({ hash }) => {
      const img = await b.signatures.image(hash);
      return img && { mime: img.mime, dataBase64: img.data };
    },
    "signatures.attach": ({ accountId, hash }) => b.signatures.attach(accountId, hash, b.now()),
    "signatures.fetchFrom": async ({ accountId, sendAs }) => {
      const account = await store.accounts.get(accountId);
      if (!account) throw new RpcError("NOT_FOUND", L("errors.accountGone"));
      if (sendAs && !account.sendAs?.some((a) => sameSender(a.email, sendAs))) throw new RpcError("BAD_REQUEST", L("errors.gmail.sendAs"));
      const signal = AbortSignal.timeout(100_000);
      return b.runForAccount(accountId, (provider) => fetchSignature({ provider, email: account.email, sendAs, transport: b.options.iconTransport ?? null, signal }));
    },

    "snippets.list": () => listSnippets(store),
    "snippets.save": (p) => saveSnippet(store, p, b.now(), b.personal.writes),
    "snippets.delete": async ({ id }) => {
      await deleteSnippet(store, id, b.personal.writes);
      return { ok: true as const };
    },

    "filters.list": () => store.filters.list(),
    "filters.inactive": async () => ({ filters: await b.categorySync.inactive() }),
    "filters.save": async (p, ctx) => {
      // plan 116: an agent never sets up forwarding (a way to send mail elsewhere), nor changes a filter that forwards
      if (ctx.origin === "mcp") {
        const previous = p.id === undefined ? null : await store.filters.get(p.id);
        if (p.rule.actions.some((a) => a.type === "forward") || previous?.rule.actions.some((a) => a.type === "forward")) throw new RpcError("FORBIDDEN", L("errors.forwardAgent"));
        // nor files new mail into a category that forwards, unless agents may send (its filing would send mail elsewhere)
        await agentMayFile(p.rule.actions.flatMap((a) => (a.type === "addCategory" ? [a.categoryId] : [])));
      }
      // plan 128: a new target has to be there; one that went away since doesn't stop the filter being renamed
      const before = p.id === undefined ? [] : ((await store.filters.get(p.id))?.rule.actions ?? []);
      for (const a of p.rule.actions) if (a.type === "moveToFolder" && !before.some((x) => x.type === "moveToFolder" && x.accountId === a.accountId && x.folder === a.folder)) await requireFolder(a.accountId, a.folder);
      const f = await rules.filters.save(p, b.now());
      await rulesChanged();
      return f;
    },
    "filters.setEnabled": async ({ ids, enabled }) => {
      const r = await similarFilters.setEnabled(ids, enabled);
      await rulesChanged();
      return r;
    },
    "filters.autoFor": async ({ categoryId, threadIds }) => {
      const mine = (await store.filters.list()).filter((f) => f.auto && f.enabled && f.rule.actions.some((a) => a.type === "addCategory" && a.categoryId === categoryId));
      if (mine.length === 0) return { filters: [] };
      // what sender and subject rules decide on: each thread's root inbound message (≤ 200), the first match enough
      const roots = await store.similar.roots(threadIds);
      const found: { id: number; name: string }[] = [];
      for (const f of mine) {
        if ((await store.filters.matchMessages(f.rule, b.now(), roots)).length) found.push({ id: f.id, name: f.name });
        await b.yieldTurn();
      }
      return { filters: found };
    },
    "filters.delete": async ({ id }) => {
      await rules.filters.delete(id);
      // a learned filter gone: its offer may come back
      b.learningChanged();
      await rulesChanged();
      return { ok: true as const };
    },
    "filters.preview": ({ rule, limit }) => store.filters.preview(rule, b.now(), limit),
    "filters.apply": async ({ id, jobId }) => {
      // plan 89: one apply of a filter at a time (taken before the first await, released whatever happens)
      if (applying.has(id)) throw new RpcError("BAD_REQUEST", L("errors.filterApplying"));
      applying.add(id);
      let applied = 0;
      let placed = false;
      const touched = new Set<number>();
      try {
        const filter = await store.filters.get(id);
        if (!filter) throw new RpcError("NOT_FOUND", L("errors.filterGone"));
        // match in id windows, yielding between them: no single long synchronous scan; a pattern costs a JS call a message,
        // so its windows are smaller (perf gate: no stall over 50 ms while it runs)
        const bounds = await store.filters.messageIdRange();
        const step = filter.rule.conditions.some((c) => c.field !== "hasAttachment" && c.field !== "account" && c.field !== "ageDays" && c.op === "matches") ? 1000 : 4000;
        const span = bounds ? bounds.hi - bounds.lo + 1 : 0;
        const checking = progressReporter(b, jobId, span);
        checking(0);
        const matched: number[] = [];
        for (let from = bounds?.lo ?? 1; bounds && from <= bounds.hi; from += step) {
          matched.push(...(await store.filters.matchWindow(filter.rule, b.now(), { from, to: from + step - 1 })));
          checking(Math.min(span, from + step - bounds.lo));
          await b.platform.yield();
        }
        const progress = progressReporter(b, jobId, matched.length);
        let done = 0;
        // time-sliced so a huge bulk apply doesn't freeze list/search
        const capturedRule = JSON.stringify(filter.rule);
        // plan 321 §5: what it does to the mailbox here is recorded (done), so no other device does it again; it never forwards
        const filterSync = (await b.filings.filterSync()) ?? undefined;
        await b.runSliced(matched, 20, async (chunk) => {
          const r = await store.filters.applyChunk(id, capturedRule, chunk, b.now(), { filterSync });
          for (const t of r.touched) touched.add(t);
          applied += r.applied;
          placed ||= r.placed.length > 0;
          b.opsQueued(r.opIds);
          b.reconcileFlags(r.flagReconcileAccounts);
          progress((done += chunk.length));
        });
        return { matchedMessages: applied, affectedThreads: touched.size };
      } catch (error) {
        if (error instanceof RpcError && applied === 0) throw error;
        // what committed stays applied: the error says how much
        const details = { matchedMessages: applied, affectedThreads: touched.size };
        throw new RpcError("INTERNAL", error instanceof Error ? error.message : String(error), details, { expected: false, cause: error });
      } finally {
        applying.delete(id);
        b.notifyChanged(touched);
        // plan 282: once a run, not once a chunk
        if (placed) b.putAwayChanged();
      }
    },
    "filters.generate": ({ prompt }, ctx) => b.aiService.generateFilter(prompt, ctx.clientId),

    "learning.proposals": async () =>
      proposeLearnedFilters(await store.learning.actionsSince(b.now() - 60 * 86_400_000), {
        now: b.now(),
        excludedKeys: await store.learning.excludedKeys(),
        ownDomains: await ownDomains(),
      }),
    "learning.accept": async ({ key, name }) => {
      const proposal = proposeLearnedFilters(await store.learning.actionsSince(b.now() - 60 * 86_400_000), { now: b.now(), ownDomains: await ownDomains() }).find((p) => p.key === key);
      if (!proposal) throw new RpcError("NOT_FOUND", L("errors.suggestionGone"));
      const fallback = capFilterName(L(LEARNED_FILTER_NAME[proposal.action], { value: proposal.value }).message);
      const filter = await rules.filters.save({ name: name ?? fallback, enabled: true, source: "learned", rule: proposal.rule, learnedKey: key }, b.now());
      b.learningChanged();
      return filter;
    },
    "learning.dismiss": async ({ key }) => {
      await dismissOffer({ store, sync: sinkChanges(() => b.devices) }, key, b.now());
      b.learningChanged();
      return { ok: true as const };
    },

    "compose.send": async (p, ctx) => {
      if (ctx.origin === "mcp" && p.sendAs !== undefined) throw new RpcError("BAD_REQUEST", L("errors.gmail.sendAs"));
      // plan 351 (Codex critique 11): an agent's send gets the account's signature here, as the composer adds it at Send
      if (ctx.origin === "mcp") {
        const account = await store.accounts.get(p.accountId);
        const sig = account ? await b.signatures.textFor(account, p.inReplyToMessageId !== undefined || p.forwardOfMessageId !== undefined ? "reply" : "new") : "";
        p = { ...p, bodyText: [p.bodyText.replace(/\s+$/, ""), signatureBlock(sig)].filter(Boolean).join("\n\n") };
      }
      const r = await b.queueComposeSend(p, { renderer: ctx.origin === "renderer" });
      // a scheduled draft sent now (another window's Send): its row went with it
      if (p.draftId !== undefined && b.scheduled.has(p.draftId)) b.scheduled.poke();
      return r;
    },
    "compose.hold": async (p, ctx) => {
      if (ctx.origin === "mcp" && p.sendAs !== undefined) throw new RpcError("BAD_REQUEST", L("errors.gmail.sendAs"));
      const { holdSeconds, ...rest } = p;
      const params = ctx.origin === "renderer" ? rest : { ...rest, bodyHtml: undefined, authoredText: undefined };
      // plan 188: the window the renderer's countdown shows (it read the setting once for both, so a change mid-call can't
      // split them); from elsewhere, the user's setting
      const seconds = holdSeconds ?? (await readGeneral(store)).undoSendSeconds;
      // plan 293: refused now, not when Undo's window closes
      await b.assertGmailSendable(p.accountId, p.attachments, p.sendAs);
      const r = await b.scheduled.schedule(params, b.now() + seconds * 1000, true);
      if (r === "stale") throw new RpcError("STALE", L("errors.draftGone"), { reason: "draftRevision" });
      if (r === "ok") return { held: true as const };
      // no room to hold it: it goes as a plain send, with no Undo, rather than being refused
      const { threadId, messageId } = await b.queueComposeSend(p, { renderer: ctx.origin === "renderer" });
      return { held: false as const, threadId, messageId };
    },
    "compose.schedule": async ({ sendAt, unlessReply, ...p }, ctx) => {
      if (ctx.origin === "mcp" && p.sendAs !== undefined) throw new RpcError("BAD_REQUEST", L("errors.gmail.sendAs"));
      const params = ctx.origin === "renderer" ? p : { ...p, bodyHtml: undefined, authoredText: undefined };
      // plan 435: only a reply waits on one (a new message or a forward has nobody to wait on)
      if (unlessReply && p.inReplyToMessageId === undefined) throw new RpcError("BAD_REQUEST", L("errors.scheduledUnlessReplyNeedsReply"));
      // …and from the account its conversation is in: sent from another, the reply would never be seen (Codex code review #1)
      if (unlessReply && (await b.store.drafts.sourceContext(p.inReplyToMessageId!))?.accountId !== p.accountId) throw new RpcError("BAD_REQUEST", L("errors.scheduledUnlessReplyOtherAccount"));
      // plan 293: refused now, not at its time
      await b.assertGmailSendable(p.accountId, p.attachments, p.sendAs);
      const r = await b.scheduled.schedule(params, sendAt, false, unlessReply === true);
      if (r === "stale") throw new RpcError("STALE", L("errors.draftGone"), { reason: "draftRevision" });
      if (r === "full") throw new RpcError("BAD_REQUEST", L("errors.scheduledFull", { max: SCHEDULED_MAX }));
      return { ok: true as const };
    },
    // plan 116
    "forwards.list": () => b.forwards.refresh(),
    "forwards.cancel": async ({ ids }) => ({ cancelled: await b.forwards.cancel(ids) }),
    "forwards.cancelWaiting": async ({ upTo }) => ({ cancelled: await b.forwards.cancelWaiting(upTo) }),
    "forwards.retry": async ({ id }) => {
      if (!(await b.forwards.retry(id))) throw new RpcError("BAD_REQUEST", L("errors.forwardNotRetryable"));
      return { ok: true as const };
    },
    "forwards.answer": async ({ rule, keep }) => {
      await b.forwards.answer(rule, keep);
      // a category's trigger shows as off in the sidebar (Settings → Filters reads its list when it opens)
      if (!keep && rule.kind === "category") b.server.emit("categories", await store.categories.list());
      return { ok: true as const };
    },
    "forwards.syncState": () => b.forwardSyncState(),
    "forwards.approve": async ({ rule }) => {
      const ok = await b.categorySync.approve(rule);
      // review G6: the accounts it covers are managed now and may get their first home; what waited for the approval is
      // planned (only the home plans)
      b.forwardRulesChanged();
      if (ok) void b.forwards.sweep().catch(() => {});
      return { ok };
    },
    "forwards.forwardHere": async ({ accountId }) => ({ ok: await b.forwardHere(accountId) }),
    "forwards.takeOver": async ({ accountId }) => {
      const r = await b.takeover.take(accountId);
      if (!r.ok && r.failure.kind !== "notAway" && r.failure.kind !== "homeActive") throw new RpcError("UNAVAILABLE", L("forward.sync.takeFailed"));
      b.forwardSyncChanged();
      return { ok: r.ok };
    },
    "forwards.answerTakeOver": async ({ accountId, forward }) => ({ planned: await b.takeover.answer(accountId, forward) }),
    "forwards.moveHome": async ({ accountId, to }) => {
      const r = await b.forwardHomes.move(accountId, to);
      b.forwardSyncChanged();
      return r;
    },
    "categories.setForward": async ({ categoryId, forward }) => {
      if (forward && JSON.stringify(forward.addresses).length > FORWARD_ADDRESSES_MAX_CHARS) throw new RpcError("BAD_REQUEST", L("filters.invalid.forwardTooMany"));
      if (!(await rules.forwards.setCategory(categoryId, forward, b.now()))) throw new RpcError("NOT_FOUND", L("errors.categoryGone"));
      await rulesChanged();
      b.forwards.poke();
      const list = await store.categories.list();
      b.server.emit("categories", list);
      return list.find((c) => c.id === categoryId)!;
    },
    "app.locale": async ({ locale }) => {
      // the language a forward is written in when the setting follows the system (the backend can't see the system's)
      if ((await store.settings.get<string | null>(UI_LOCALE_KEY, null)) !== locale) await store.settings.set(UI_LOCALE_KEY, locale);
      return { ok: true as const };
    },
    "scheduled.list": () => b.scheduled.refresh(),
    "scheduled.reschedule": async ({ draftId, sendAt, now, expectedSendAt }) => {
      if (expectedSendAt !== undefined) {
        const r = await b.scheduled.undoReschedule(draftId, sendAt, expectedSendAt);
        if (r === "gone") throw new RpcError("NOT_FOUND", L("errors.scheduledGone"));
        if (r === "cancelling") throw new RpcError("STALE", L("sendLater.cancelling"), { reason: "cancelling" });
        if (r === "moved") throw new RpcError("STALE", L("sendLater.undoMoved"), { reason: "moved" });
        if (r === "past") throw new RpcError("STALE", L("sendLater.undoPast"), { reason: "past" });
        return { ok: true as const };
      }
      if (!(await b.scheduled.reschedule(draftId, sendAt, now === true))) throw new RpcError("NOT_FOUND", L("errors.scheduledGone"));
      return { ok: true as const };
    },
    "scheduled.unlessReply": async ({ draftId, on }) => {
      const r = await b.scheduled.setUnlessReply(draftId, on, async (params) => {
        // plan 435: compose.schedule's refusals: only a reply waits, and only from its conversation's account
        if (params.inReplyToMessageId === undefined) throw new RpcError("BAD_REQUEST", L("errors.scheduledUnlessReplyNeedsReply"));
        if ((await store.drafts.sourceContext(params.inReplyToMessageId))?.accountId !== params.accountId) throw new RpcError("BAD_REQUEST", L("errors.scheduledUnlessReplyOtherAccount"));
      });
      if (r === "gone") throw new RpcError("NOT_FOUND", L("errors.scheduledGone"));
      if (r === "stale") throw new RpcError("STALE", L("errors.draftGone"), { reason: "draftRevision" });
      if (r === "unanswered") throw new RpcError("BAD_REQUEST", L("errors.scheduledUnlessReplyNoConversation"));
      // plan 371: shared, it changed kind: the old record's cancel, kept by the put, goes now
      b.scheduledSync.cancelsChanged();
      return { ok: true as const };
    },
    "scheduled.cancel": async ({ draftId }) => {
      const r = await b.scheduled.cancel(draftId);
      if (!r) throw new RpcError("NOT_FOUND", L("errors.scheduledGone"));
      // plan 371 (Astra's review 3): a shared one's cancel waits for Terno; the draft comes back once it's done
      return r === "pending" ? { ok: true as const, pending: true as const } : { ok: true as const };
    },
    "scheduled.cancelElsewhere": async ({ sendId }) => ({ ok: await b.scheduledSync.cancelElsewhere(sendId) }),
    "scheduled.ackFailed": async ({ ids }) => {
      await b.scheduled.ackFailed(ids);
      return { ok: true as const };
    },

    "captureRepairs.list": (p, ctx) => attachmentCall(ctx.origin, () => b.listCaptureRepairs(p.accountId, p.after)),
    "captureRepairs.retry": (p, ctx) => attachmentCall(ctx.origin, async () => { return { repair: await b.retryCapture(p.accountId, p.key, p.revision) }; }),
    "attachments.retry": (p, ctx) => attachmentCall(ctx.origin, async () => {
      await b.retryAttachments(p.accountId, p.messageId);
      return { ok: true as const };
    }),
    "attachments.create": (p, ctx) => attachmentCall(ctx.origin, () => store.attachments.create({ ...p, now: b.now() })),
    "attachments.append": (p, ctx) => attachmentCall(ctx.origin, async () => { await store.attachments.append(p.accountId, p.assetId, p.index, p.dataBase64); return { ok: true as const }; }),
    "attachments.seal": (p, ctx) => attachmentCall(ctx.origin, async () => { await store.attachments.seal(p.accountId, p.assetId); return { ok: true as const }; }),
    "attachments.info": (p, ctx) => (ctx.origin === "mcp" ? agentAttachmentCall : attachmentCall)(ctx.origin, () => store.attachments.info(p.accountId, p.assetId)),
    "attachments.read": (p, ctx) => (ctx.origin === "mcp" ? agentAttachmentCall : attachmentCall)(ctx.origin, async () => ({ dataBase64: await store.attachments.read(p.accountId, p.assetId, p.index) })),
    "attachments.sentFiles": (p, ctx) => sentFilesCall(ctx.origin, async () => ({ sent: await store.attachments.sentFiles(p) })),
    "attachments.agentLocate": (p, ctx) => agentAttachmentCall(ctx.origin, () => locateForAgent(b, p)),
    "attachments.agentFile": (p, ctx) => agentAttachmentCall(ctx.origin, async () => {
      const files = b.agents?.files;
      if (!files) throw new RpcError("UNAVAILABLE", L("errors.agentsNeedDesktop"));
      // taken before locating: agents cut off meanwhile get no copy (Codex review #1)
      const ticket = files.ticket();
      const found = await locateForAgent(b, p);
      const ref = await store.attachments.info(found.accountId, found.assetId);
      try {
        return { ...found, path: await files.write(store, found.accountId, ref, () => b.platform.yield(), ticket) };
      } catch (error) {
        // i18n-ignore: for the agent
        if (error instanceof AgentFileCancelled) throw new RpcError("UNAVAILABLE", "Agents were cut off in Terno (turned off, or the token changed).");
        throw error;
      }
    }),
    "attachments.discard": (p, ctx) => attachmentCall(ctx.origin, async () => { await store.attachments.discard(p.accountId, p.assetId); return { ok: true as const }; }),

    "drafts.save": async (p, ctx) => {
      if (ctx.origin === "mcp" && p.sendAs !== undefined) throw new RpcError("BAD_REQUEST", L("errors.gmail.sendAs"));
      // a rich body only from the renderer (an agent's save is plain text, and rewrites the body)
      // (plan 210, iteration 4: a hand-off is set only by Hand to… in the app; an agent's save keeps what's stored)
      // (plan 351: and a signature is chosen only in the app's composer)
      // (plan 433: and a check is dismissed only there; an agent neither sets nor sees them)
      const saved = await store.drafts.save(ctx.origin === "renderer" ? p : { ...p, bodyHtml: "", handoff: undefined, signature: undefined, checks: undefined, forwardExcluded: undefined }, b.now());
      // plan 94: an edit to a scheduled draft (another window still had it open) wins: it is a draft again (the store
      // unschedules it in the save's own transaction, leaving a shared one's cancel: plan 371, Astra's review 6)
      if (saved && (b.scheduled.has(saved.id) || (p.id !== undefined && b.scheduled.has(p.id)))) {
        b.server.emit("drafts", { reason: "scheduled" });
        b.scheduled.poke();
        b.scheduledSync.cancelsChanged();
      }
      // plan 299: an agent's draft shows in an open window at once (the windows merge in what they don't have)
      if (saved && ctx.origin === "mcp") b.server.emit("drafts", { reason: "agent" });
      return saved ? appDraft(toDraft(saved), ctx.origin) : null;
    },
    "compose.warm": async () => {
      void b.warmAutocomplete();
      return { ok: true as const };
    },
    "compose.suggestRecipients": async ({ query, exclude, accountId, limit }) => {
      let r = b.autocomplete.suggestRecipients(query, { exclude, accountId, limit });
      if (!r.ready) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([b.warmAutocomplete(), new Promise((resolve) => (timer = setTimeout(resolve, FIRST_BUILD_WAIT_MS)))]);
        clearTimeout(timer);
        r = b.autocomplete.suggestRecipients(query, { exclude, accountId, limit });
      }
      return r;
    },
    "senders.named": async ({ phrases }) => {
      // a preview's check, off its list: the index restores or builds once (as a draft's would), and a cold one waits a
      // little, then names nobody (a name is only said when the mailbox has it)
      let r = await b.autocomplete.sendersNamed(phrases);
      if (r.state === "cold") {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([b.warmAutocomplete().catch(() => {}), new Promise((resolve) => (timer = setTimeout(resolve, SENDERS_WAIT_MS)))]);
        clearTimeout(timer);
        r = await b.autocomplete.sendersNamed(phrases);
      }
      return { named: r.named, ready: r.state === "ready" };
    },
    "compose.recipientInitials": async ({ accountId }) => {
      await b.warmAutocomplete();
      // enough per letter that the next few letters can narrow them on the client
      return b.autocomplete.initials({ accountId, limit: 20 });
    },
    // plan 94: a scheduled draft isn't for editing (it shows as scheduled); plan 562: scope by thread and filter in one store snapshot
    "drafts.list": async ({ threadId }, ctx) => {
      const drafts = threadId === undefined
        ? await store.drafts.list({ unscheduled: true })
        : await store.drafts.listForThread(threadId, { unscheduled: true });
      return drafts.map((d) => appDraft(toDraft(d), ctx.origin));
    },
    "drafts.sourceContext": ({ messageId }) => store.drafts.sourceContext(messageId),
    "drafts.delete": async ({ id, generation, revision }, ctx) => {
      await store.drafts.delete(id, generation ?? "", revision);
      b.scheduled.touched();
      // plan 371 (Astra's review 6): a shared scheduled send went with it: its cancel goes now
      b.scheduledSync.cancelsChanged();
      // plan 299: an agent's delete leaves the windows that hold the draft unchanged (an edited one stays theirs)
      if (ctx.origin === "mcp") b.server.emit("drafts", { reason: "agent", removed: [id] });
      return { ok: true as const };
    },

    "accounts.addImap": async (p) => {
      if (!b.host.capabilities.imap) throw new RpcError("UNAVAILABLE", L("errors.imapNeedsDesktop"));
      const config: ImapAccountConfig & AccountPrefs = {
        imap: p.imap,
        smtp: p.smtp,
        senderName: p.displayName || p.email,
        appendToSent: !/gmail\.com$/i.test(p.imap.host),
        // plan 79: the days asked for when connecting are this account's own window
        ...(p.syncWindowDays !== undefined && { syncWindowDays: p.syncWindowDays }),
      };
      if (p.verify) {
        try {
          await b.options.providers.verifyImap(config, p.password);
        } catch (error) {
          throw loginFailed("errors.couldNotConnect", p.email, error);
        }
      }
      // only a live login establishes the owner; it is claimed in the same transaction as the account
      const claim = p.verify && b.canClaimOwner();
      // encrypt first, so the account, its password and the ownership commit together (plan 293: a keychain failure is
      // the one generic SecretStorageError, and its write is recorded once the account is created)
      const blob = await b.secrets.seal("account:new:password", p.password, "signIn");
      const accounts = await store.accounts.list();
      const label = accountLabel(p.displayName || p.email, p.email, accounts);
      const { account, claimed } = await store.accounts.create({
        kind: "imap",
        email: p.email,
        displayName: label.displayName,
        color: newAccountColor(accounts),
        providerConfig: config,
        secret: { key: "password", blob },
        ownerClaim: claim ? imapClaim({ email: p.email }, config, p.displayName || p.email) : undefined,
        now: b.now(),
      }).catch((error: unknown) => {
        // the sealed secret never went in (Codex code review #11)
        b.secrets.committed("write", "account:new:password", "signIn", "failed");
        throw error;
      });
      b.secrets.committed("write", `account:${account.id}:password`, "signIn");
      // the account it now shares a name with shows its address too
      for (const r of label.renames) await store.accounts.update(r.id, { displayName: r.displayName });
      await b.emitAccounts();
      if (claimed) await b.emitOwner();
      // what an import kept for this mailbox goes in now
      await restorePending(b);
      // plan 348: what the Terno account's other devices set for this mailbox
      const added = await b.personal.accountAdded(account);
      // plan 321 §3: synced filters for this account resolve here now
      await b.categorySync.reresolveFilters().catch((error: unknown) => b.log("warn", "records sync: filters couldn't be resolved", error instanceof Error ? error.name : error));
      b.startAccount(added);
      const calendar = p.calendar ? { calendar: await bringCalendar(b, account.id, null) } : {};
      return { ...(await b.accountViews([added]))[0]!, ...calendar };
    },

    "accounts.connectGmail": async ({ syncWindowDays, calendar }) => {
      // plan 123: the client this build carries; a build without one can't connect Google
      const oauth = await oauthClientFor(b, "google");
      if (!oauth) throw new RpcError("BAD_REQUEST", L("errors.google.noClient"));
      if (!b.options.openExternal) throw new RpcError("UNAVAILABLE", L("errors.googleConnectNeedsDesktop"));
      // plan 125: a removal's revoke would end the grant this consent is about to make for the same person
      await revokesSettled(b);
      const mark = removalMark(b);
      // plan 320 (owner, 2026-12-08): Terno's one-time value in the sign-in, so its ID token can show Pro for this address
      const nonce = await b.pro.providerNonce();
      const google = await b.initialGoogleRequests(true);
      const result = await b.options.providers.connectGmail({
        clientId: oauth.clientId,
        clientSecret: oauth.clientSecret,
        openExternal: b.options.openExternal,
        signal: b.abort.signal,
        fetch: b.net.fetchFor("mail"),
        google,
        ...(nonce ? { nonce } : {}),
        ...(calendar && { calendar }),
      }).catch((error: unknown) => {
        throw calendar ? refusedWithCalendar("google", error) : error;
      }).finally(() => google.close());
      googleFlowActive(b);
      validateGoogleConnection(result, "initial");
      if (result.refreshToken === null) throw new RpcError("BAD_REQUEST", L("errors.google.invalidResponse"));
      // plan 125: removed while this consent was open: that removal's revoke ends the grant just made
      if (removedSince(b, mark, result.email)) {
        await revokesSettled(b);
        throw new RpcError("BAD_REQUEST", L("errors.google.removedWhileConnecting", { email: result.email }));
      }
      const existing = (await store.accounts.list()).find((a) => a.email === result.email.toLowerCase());
      if (existing) throw alreadyConnected(b, existing, "google", calendar);
      const config: GmailAccountConfig & AccountPrefs = { senderName: result.name || result.email, googleSubject: result.sub!, googleClientId: oauth.clientId, ...(syncWindowDays !== undefined && { syncWindowDays }) };
      const blob = await b.secrets.seal("account:new:refreshToken", result.refreshToken, "signIn");
      const accounts = await store.accounts.list();
      const color = newAccountColor(accounts);
      const label = accountLabel(result.email.split("@")[0]!, result.email, accounts);
      googleFlowActive(b);
      const { account, claimed } = await store.accounts.create({
        kind: "gmail",
        email: result.email,
        displayName: label.displayName,
        color,
        providerConfig: config,
        secret: { key: "refreshToken", blob },
        ownerClaim: b.canClaimOwner() ? gmailClaim({ ...result, name: result.name || result.email }) : undefined,
        now: b.now(),
      }).catch((error: unknown) => {
        // the sealed secret never went in (Codex code review #11)
        b.secrets.committed("write", "account:new:refreshToken", "signIn", "failed");
        throw error;
      });
      b.secrets.committed("write", `account:${account.id}:refreshToken`, "signIn");
      log.info("signin.stored", { provider: "google", encrypted: true, accountId: account.id });
      const granted = calendar ? await keepCalendarGrant(b, account.id, "google", result.grantedScopes ?? []) : null;
      // the account it now shares a name with shows its address too
      for (const r of label.renames) await store.accounts.update(r.id, { displayName: r.displayName });
      await b.emitAccounts();
      if (claimed) await b.emitOwner();
      // what an import kept for this mailbox goes in now
      await restorePending(b);
      // plan 348: what the Terno account's other devices set for this mailbox
      const added = await b.personal.accountAdded(account);
      // plan 321 §3: synced filters for this account resolve here now
      await b.categorySync.reresolveFilters().catch((error: unknown) => b.log("warn", "records sync: filters couldn't be resolved", error instanceof Error ? error.name : error));
      b.startAccount(added);
      // plan 320: this address's Pro, from the sign-in itself (in the background: the mailbox is connected either way)
      if (nonce && result.idToken) void b.pro.signInWithProvider("google", result.idToken, result.email);
      return { ...(await b.accountViews([added]))[0]!, ...(granted !== null && { calendar: await bringCalendar(b, account.id, granted) }) };
    },

    // plan 259: Outlook over Microsoft Graph. Microsoft has no grant to revoke, so no removal waits on one here.
    "accounts.connectMicrosoft": async ({ syncWindowDays, calendar }) => {
      const connect = b.options.providers.connectMicrosoft;
      if (!connect || !b.options.openExternal) throw new RpcError("UNAVAILABLE", L("errors.microsoft.needsDesktop"));
      // the app registration this build carries; a build without one can't connect Microsoft
      const oauth = await oauthClientFor(b, "microsoft");
      if (!oauth) throw new RpcError("BAD_REQUEST", L("errors.microsoft.noClient"));
      // admitted by the ledger as Google's sign-in is (review round 3)
      // plan 320 (owner, 2026-12-08): Terno's one-time value in the sign-in, so its ID token can show Pro for this address
      const nonce = await b.pro.providerNonce();
      const requests = await b.initialOAuthRequests("outlook", true);
      const result = await connect({ clientId: oauth.clientId, openExternal: b.options.openExternal, signal: b.abort.signal, fetch: b.net.fetchFor("mail"), requests, ...(nonce ? { nonce } : {}), ...(calendar && { calendar }) }).catch((error: unknown) => {
        throw calendar ? refusedWithCalendar("microsoft", error) : error;
      }).finally(() => requests.close());
      microsoftFlowActive(b);
      validateMicrosoftConnection(result);
      const existing = (await store.accounts.list()).find((a) => a.email === result.email.toLowerCase());
      if (existing) throw alreadyConnected(b, existing, "microsoft", calendar);
      const config: OutlookAccountConfig & AccountPrefs = { senderName: result.name || result.email, microsoftSubject: result.subject, microsoftClientId: oauth.clientId, tenant: result.tenant, ...(result.username && { microsoftUsername: result.username }), ...(syncWindowDays !== undefined && { syncWindowDays }) };
      const blob = await b.secrets.seal("account:new:refreshToken", result.refreshToken, "signIn");
      const accounts = await store.accounts.list();
      const color = newAccountColor(accounts);
      const label = accountLabel(result.email.split("@")[0]!, result.email, accounts);
      microsoftFlowActive(b);
      const { account, claimed } = await store.accounts.create({
        kind: "outlook",
        email: result.email,
        displayName: label.displayName,
        color,
        providerConfig: config,
        secret: { key: "refreshToken", blob },
        ownerClaim: b.canClaimOwner() ? microsoftClaim({ ...result, name: result.name || result.email }) : undefined,
        now: b.now(),
      }).catch((error: unknown) => {
        // the sealed secret never went in (Codex code review #11)
        b.secrets.committed("write", "account:new:refreshToken", "signIn", "failed");
        throw error;
      });
      b.secrets.committed("write", `account:${account.id}:refreshToken`, "signIn");
      log.info("signin.stored", { provider: "microsoft", encrypted: true, accountId: account.id });
      const granted = calendar ? await keepCalendarGrant(b, account.id, "microsoft", result.grantedScopes ?? []) : null;
      for (const r of label.renames) await store.accounts.update(r.id, { displayName: r.displayName });
      await b.emitAccounts();
      if (claimed) await b.emitOwner();
      await restorePending(b);
      // plan 348: what the Terno account's other devices set for this mailbox
      const added = await b.personal.accountAdded(account);
      // plan 321 §3: synced filters for this account resolve here now
      await b.categorySync.reresolveFilters().catch((error: unknown) => b.log("warn", "records sync: filters couldn't be resolved", error instanceof Error ? error.name : error));
      b.startAccount(added);
      // plan 320: this address's Pro, from the sign-in itself (in the background: the mailbox is connected either way)
      if (nonce && result.idToken) void b.pro.signInWithProvider("microsoft", result.idToken, result.email);
      return { ...(await b.accountViews([added]))[0]!, ...(granted !== null && { calendar: await bringCalendar(b, account.id, granted) }) };
    },

    "accounts.connectGmailToken": async ({ accessToken, expiresIn, accountId, syncWindowDays }) => {
      const tokens = b.options.providers.gmailTokens;
      // i18n-ignore: a wiring mistake (only the web build calls this, and it has the broker), for developers
      if (!tokens) throw new RpcError("UNAVAILABLE", "This host connects Gmail with accounts.connectGmail.");
      if (!/^[\x21-\x7e]+$/.test(accessToken) || (accountId !== undefined && (!Number.isSafeInteger(accountId) || accountId <= 0))) throw new RpcError("BAD_REQUEST", L("errors.google.invalidResponse"));
      const expiresAt = b.now() + expiresIn * 1000;
      const snapshots = new Map(await Promise.all((await store.accounts.list()).map(async (account) => [account.id, { generation: b.credentialsOf(account.id), version: signInVersion(b, account.id), stamp: (await store.accounts.stamp(account.id))!, config: (await store.accounts.config<GmailAccountConfig>(account.id))!.config }] as const)));
      let flow = accountId !== undefined ? beginSignIn(b, accountId) : undefined;
      let flowId = accountId;
      try {
        const google = await b.initialGoogleRequests(false, accountId);
        const who = await tokens.inspect(accessToken, b.net.fetchFor("mail"), { signal: b.abort.signal, google }).catch((error: unknown) => {
          throw new RpcError("BAD_REQUEST", messageOf(error));
        }).finally(() => google.close());
        googleFlowActive(b);
        validateGoogleConnection(who);
        if (expiresAt <= b.now()) throw new RpcError("BAD_REQUEST", L("errors.google.invalidResponse"));
        if (accountId !== undefined) {
          // plan 25: signing this account in again: another Google account picked in the popup changes nothing
          const expected = await store.accounts.get(accountId);
          if (!expected || expected.kind !== "gmail") throw new RpcError("NOT_FOUND", L("errors.accountGone"));
          if (expected.email.toLowerCase() !== who.email.toLowerCase()) throw new RpcError("BAD_REQUEST", L("errors.googleConnectedOther", { got: who.email, expected: expected.email }));
        }
        const existing = (await store.accounts.list()).find((a) => a.email === who.email.toLowerCase());
        if (accountId !== undefined && existing?.id !== accountId) throw new RpcError("NOT_FOUND", L("errors.accountGone"));
        if (existing) {
          if (existing.kind !== "gmail") throw new RpcError("BAD_REQUEST", L("errors.alreadyConnectedImap", { email: who.email }));
          const known = await b.initialGoogleRequests(false, existing.id);
          known.close();
          const snapshot = snapshots.get(existing.id);
          if (!snapshot || snapshot.generation !== b.credentialsOf(existing.id) || (accountId === undefined && snapshot.version !== signInVersion(b, existing.id))) throw new RpcError("BAD_REQUEST", L("errors.google.cancelled"));
          if (accountId === undefined && snapshot.config.googleSubject === undefined) throw new RpcError("BAD_REQUEST", L("errors.google.invalidResponse"));
          flow ??= beginSignIn(b, existing.id);
          flowId = existing.id;
          const admission = await oauthAdmission(b, existing.id, flow);
          if (admission.expectedSubject !== (snapshot.config.googleSubject ?? null)) throw new RpcError("BAD_REQUEST", L("errors.google.invalidResponse"));
          await admitBrowserGoogle(b, existing, who, accessToken, expiresAt, flow, { ...admission, stamp: snapshot.stamp });
          void b.syncAccount(existing.id);
          return (await b.accountViews([existing]))[0]!;
        }
        // a new mailbox only: one already here (reconnected above) keeps its window
        const config: GmailAccountConfig & AccountPrefs = { senderName: who.name || who.email, googleSubject: who.sub!, ...(syncWindowDays !== undefined && { syncWindowDays }) };
        const accounts = await store.accounts.list();
        const color = newAccountColor(accounts);
        const label = accountLabel(who.email.split("@")[0]!, who.email, accounts);
        googleFlowActive(b);
        if (expiresAt <= b.now()) throw new RpcError("BAD_REQUEST", L("errors.google.invalidResponse"));
        const { account, claimed } = await store.accounts.create({
          kind: "gmail",
          email: who.email,
          displayName: label.displayName,
          color,
          providerConfig: config,
          ownerClaim: b.canClaimOwner() ? gmailClaim({ ...who, name: who.name || who.email }) : undefined,
          now: b.now(),
        });
        for (const r of label.renames) await store.accounts.update(r.id, { displayName: r.displayName });
        tokens.set(account.id, accessToken, expiresAt);
        await b.emitAccounts();
        if (claimed) await b.emitOwner();
        // what an import kept for this mailbox goes in now
        await restorePending(b);
        // plan 348: what the Terno account's other devices set for this mailbox
        const added = await b.personal.accountAdded(account);
        // plan 321 §3: synced filters for this account resolve here now
        await b.categorySync.reresolveFilters().catch((error: unknown) => b.log("warn", "records sync: filters couldn't be resolved", error instanceof Error ? error.name : error));
        b.startAccount(added);
        return (await b.accountViews([added]))[0]!;
      } finally { if (flow && flowId !== undefined) await endSignIn(b, flowId, flow); }
    },

    "accounts.reconnect": async ({ id, password }) => (await b.accountViews([await reconnectAccount(b, id, password)]))[0]!,

    "accounts.testSender": (p, ctx) => b.nativeSenders.test(p, ctx.clientId),
    "accounts.confirmSender": async (p, ctx) => { await b.nativeSenders.confirm(p, ctx.clientId); return { ok: true as const }; },
    "accounts.cancelSender": (p, ctx) => { b.nativeSenders.cancel(p, ctx.clientId); return { ok: true as const }; },
    "accounts.removeSender": async (p) => { await b.nativeSenders.remove(p); return { ok: true as const }; },

    "accounts.refreshSendAs": async ({ id }) => {
      await b.refreshSendAs(id);
      return { ok: true as const };
    },

    "accounts.update": async ({ id, ...patch }) => {
      const result = await updateAccountSettings(b, id, patch);
      if (!result) throw new RpcError("NOT_FOUND", L("errors.accountGone"));
      return (await b.accountViews([result]))[0]!;
    },

    "accounts.routes": async ({ id }) => (await store.routes.list()).filter((r) => r.accountId === id && r.removedAt === null).map((r) => r.address),

    "accounts.removeRoute": async ({ id, address }) => {
      await store.routes.remove(id, address, b.now());
      return { ok: true as const };
    },

    "accounts.restoreRoute": async ({ id, address }) => {
      // its repair is queued again: the reader takes it on its next pass
      if (await store.routes.restore(id, address)) b.dated.wake();
      return { ok: true as const };
    },

    "accounts.reorder": async ({ ids }) => {
      await store.accounts.reorder(ids);
      await b.emitAccounts();
      await b.calendar.accountsReordered();
      // with their sync state, as the broadcast carries them
      return b.accountViews(await store.accounts.list());
    },

    "accounts.remove": async ({ id }) => {
      const wasOwner = (await store.owner.get())?.accountId === id;
      const before = await store.accounts.get(id);
      // plan 125: from the first step, a new Google sign-in waits for this removal and its revoke
      const removal = before?.kind === "gmail" && b.options.providers.revokeGoogle ? beginGoogleRemoval(b, before.email) : null;
      try {
        return await removeAccount(id, wasOwner, before?.kind === "gmail");
      } finally { removal?.end(); }
    },
    // plan 107: folder changes, favorites and the .mbox export (filled in by their commits)
    "folders.create": ({ accountId, parent, name }) => createFolder(b, accountId, parent, name),
    "folders.rename": ({ accountId, key, name }) => renameFolder(b, accountId, key, name),
    "folders.delete": ({ accountId, key }) => deleteFolder(b, accountId, key),
    "folders.count": ({ accountId, key }) => countFolder(b, accountId, key),
    "folders.favorite": ({ accountId, folder, view, on }) => favoriteFolder(b, { accountId, folder, view }, on),
    "spaces.list": () => b.spacesSnapshot(),
    // plan 326: one change by id, alone among the spaces' writes; what it can't do says why
    "spaces.edit": async ({ edit }) => {
      const live = new Set((await store.accounts.list()).map((a) => a.id));
      const r = await b.writeSpaces(() => editStoredSpaces(store, { edit, live, newId: () => b.platform.uuid() }, b.personal.writes));
      if (r && "error" in r) {
        if (r.error === "notFound") throw new RpcError("NOT_FOUND", L("space.errors.gone"));
        if (r.error === "full") throw new RpcError("BAD_REQUEST", L("space.errors.full", { max: SPACE_ACCOUNTS_MAX }));
        throw new RpcError("BAD_REQUEST", r.error === "tooMany" ? L("space.errors.tooMany", { max: SPACES_MAX }) : L(r.error === "nameTaken" ? "space.errors.nameTaken" : "space.errors.nameEmpty"));
      }
      return { snapshot: r!.snapshot, space: r!.space, index: r!.index, ...(r!.moved && { moved: r!.moved }) };
    },
    "folders.exportStart": (p, ctx) => folderExports.start(p.folder !== null ? { accountId: p.accountId, folder: p.folder } : { accountId: p.accountId, view: p.view! }, ctx.clientId, p.requestId),
    "folders.exportNext": (p, ctx) => folderExports.next(p.exportId, ctx.clientId),
    "folders.exportCancel": (p, ctx) => folderExports.cancel(p.exportId, ctx.clientId),

    "storage.report": () => storage.report(),
    "storage.remove": async ({ buckets, olderThanDays, jobId }) => {
      // plan 101: what the user removes isn't fetched back by a backfill still pending
      await b.cancelBackfills();
      await b.emitAccounts();
      return storage.remove({ buckets, olderThanDays, jobId });
    },

    // one at a time with the other settings writes (plan 348: another device's too), each with what it sets off
    "settings.update": (patch) => b.settingsCommands.update(patch),
    "ai.providers": () => b.aiService.providers(),
    "ai.listModels": ({ provider, baseURL, preset }) => b.aiService.listModels({ provider, baseURL, preset }),
    "ai.test": ({ provider, model, baseURL, preset }) => b.aiService.test({ provider, model, baseURL, preset }),
    "ai.setKey": async ({ provider, preset, value }) => {
      b.replies.credentialsChanged();
      const next = await b.aiService.setKey(provider, preset, value);
      b.today.settingsChanged();
      b.summaries.settingsChanged(next);
      b.followups.settingsChanged(next);
      b.dated.settingsChanged(next);
      void b.words.settingsChanged(next);
      b.ask.settingsChanged(next.ask.enabled);
      // plan 134: a JEV key chooses where categorization runs
      b.aiAssist.targetChanged();
      void b.writing.learner.aiChanged();
      return next;
    },
    "ai.cancel": ({ requestId }, ctx) => {
      b.aiService.cancel(requestId, ctx.clientId);
      return { ok: true };
    },
    "ai.usage": () => b.aiService.limiter.report(),
    "ai.confirmOwn": () => b.aiService.confirmOwn(),
    "ai.confirmKey": async ({ provider, preset }) => {
      b.replies.credentialsChanged();
      const next = await b.aiService.confirmKey(provider, preset);
      b.today.settingsChanged();
      b.summaries.settingsChanged(next);
      b.followups.settingsChanged(next);
      b.dated.settingsChanged(next);
      void b.words.settingsChanged(next);
      void b.writing.learner.aiChanged();
      return next;
    },
    "ai.summarize": ({ threadId, requestId, again, since }, ctx) => {
      // i18n-ignore: a caller's bug: only a local build offers this (plan 242)
      if (again && !b.options.devAi) throw new RpcError("BAD_REQUEST", "Dev mode is only for a local build");
      return b.summaries.request(threadId, requestId, ctx.clientId, { again: again === true, ...(since !== undefined ? { since } : {}) });
    },
    "ai.summaries.get": ({ threadId }) => b.summaries.read(threadId),
    "ai.summaries.status": () => b.summaries.status(),
    "ai.summaries.clear": async () => {
      await b.summaries.clear();
      await b.ask.clear();
      b.actions.invalidate(null);
      await b.followups.clear();
      await b.dated.clear();
      // plan 249: what AI made of the words (verdicts, wanted items); the words themselves stay
      await b.words.clearAiData();
      await b.replies.clear();
      await b.today.clear();
      // plan 320 §3.5: and the answers shared between this account's devices; one this Mac can't reach now is kept and goes
      // when it can (A8), none is used meanwhile, and the window says which
      const shared = await b.callShare.clear().catch((error: unknown): "pending" => {
        b.log("warn", "shared AI answers not cleared", error instanceof Error ? error.name : error);
        return "pending";
      });
      return shared === "none" ? { ok: true as const } : { ok: true as const, shared };
    },
    // plan 142: renderer only; none of these is in MCP_ALLOWED
    // plan 282: Put away
    "putAway.page": async ({ after, limit, accounts }) => {
      const page = await store.putAway.page({ now: b.now(), after: after ?? null, limit, ...(accounts && { accounts }) });
      return { items: page.items.map((i) => i.thread), placements: page.items.map((i) => i.placement), next: page.next };
    },
    "putAway.needsLook": async ({ accounts }) => store.putAway.needsLook({ now: b.now(), after: await store.settings.get<number>(PUT_AWAY_SEEN, 0), ...(accounts && { accounts }) }),
    "putAway.seen": async ({ through }) => {
      const write = seenWrites.then(async () => {
        if (through <= (await store.settings.get<number>(PUT_AWAY_SEEN, 0))) return false;
        await store.settings.set(PUT_AWAY_SEEN, through);
        return true;
      });
      seenWrites = write.catch(() => {});
      // every window's line follows the one that was seen
      if (await write) b.putAwayChanged();
      return { ok: true as const };
    },
    "putAway.back": async ({ items }) => {
      // each as the window showed it: a conversation put away again since, or moved, is left as it is now
      const ids: number[] = [];
      for (const { threadId, at } of items) if ((await store.putAway.of(threadId, b.now()))?.at === at) ids.push(threadId);
      if (ids.length === 0) throw new RpcError("BAD_REQUEST", L("errors.putAway.changed"));
      // out of every hidden category it's in first (no example: Back to Inbox isn't a correction), the rows whole
      const released = await store.putAway.release(ids);
      // then whatever still keeps it out of the Inbox view (archived, deleted, moved, or in a tab its account keeps apart:
      // Gmail's Promotions, Outlook's Other): the Inbox action, journaled as any (Codex review 3 #1)
      const visible = new Set(await store.putAway.inInbox(ids));
      const away = ids.filter((id) => !visible.has(id));
      let moved: { threads: number[]; undoId: number | null };
      try {
        moved = away.length ? await actOn(away, "moveToInbox", null) : { threads: [], undoId: null };
      } catch (error) {
        // nothing half done: the filings go back as they were
        await store.putAway.refile(released);
        throw error;
      }
      let undoId = moved.undoId;
      if (released.length) {
        undoId ??= remember([]);
        refilings.set(undoId, released);
        for (const key of refilings.keys()) if (refilings.size > 16) refilings.delete(key);
        b.notifyChanged([...new Set(released.map((r) => r.threadId))]);
      }
      const threadIds = [...new Set([...moved.threads, ...released.map((r) => r.threadId)])];
      return { undoId, affected: threadIds.length, threadIds };
    },
    "putAway.keep": async ({ threadId, at }) => {
      const placed = await placedAt(threadId, at);
      if (placed.detail.by !== "terno" || !placed.detail.sender) throw new RpcError("BAD_REQUEST", L("errors.putAway.changed"));
      const { categoryId, sender } = placed.detail;
      const r = await rules.putAway.keep({ categoryId, sender, threadId, now: b.now() });
      const undoId = crypto.randomUUID();
      keptUndos.set(undoId, { categoryId, sender, ...r });
      for (const key of keptUndos.keys()) if (keptUndos.size > 16) keptUndos.delete(key);
      b.notifyChanged([threadId]);
      return { undoId, inInbox: (await store.putAway.inInbox([threadId])).length > 0 };
    },
    "putAway.not": async ({ threadId, at }) => {
      const placed = await placedAt(threadId, at);
      if (placed.detail.by !== "terno") throw new RpcError("BAD_REQUEST", L("errors.putAway.changed"));
      // a correction, journaled whole (the membership as it was, the decision, the examples), so categorize.undo is exact
      const { batchId } = await store.categories.beginMove({ to: placed.detail.categoryId, threadIds: [threadId], addedBy: "user", now: b.now(), source: "putAway", leave: true });
      await b.finishMove(batchId);
      const { moved } = await store.categories.moveOutcome(batchId);
      return { batchId: moved.length ? batchId : null, inInbox: (await store.putAway.inInbox([threadId])).length > 0 };
    },
    "putAway.keepUndo": async ({ undoId }) => {
      const kept = keptUndos.get(undoId);
      if (!kept) throw new RpcError("NOT_FOUND", L("errors.undoGone"));
      await rules.putAway.unkeep(kept);
      keptUndos.delete(undoId);
      if (kept.withdrawn) b.notifyChanged([kept.withdrawn.threadId]);
      return { ok: true as const };
    },
    "putAway.stopRule": async ({ threadId, at }) => {
      const placed = await placedAt(threadId, at);
      // the rule as it was when it did this: an edit made since is the user's own word; already off (another window), nothing to do
      if (placed.detail.by !== "rule" || !placed.ruleLive) throw new RpcError("BAD_REQUEST", L("errors.putAway.changed"));
      if (!placed.ruleEnabled) return { filterUndo: null };
      const hash = placed.detail.ruleHash;
      // checked again where it's written (an edit between the two reads keeps the rule on)
      const r = await similarFilters.setEnabled([placed.detail.filterId], false, (f) => ruleHash(f.rule) === hash);
      if (r.changed === 0) throw new RpcError("BAD_REQUEST", L("errors.putAway.changed"));
      await rulesChanged();
      return { filterUndo: r.filterUndo };
    },
    "putAway.byRule": async ({ threadId, at, accounts }) => {
      const placed = await placedAt(threadId, at);
      // the rule as it was, and off: turned back on (another window), there's nothing to bring back for it
      if (placed.detail.by !== "rule" || !placed.ruleLive || placed.ruleEnabled) throw new RpcError("BAD_REQUEST", L("errors.putAway.changed"));
      // plan 326: from a space, its mail only (the rule is every account's; another space's mail stays put away)
      return { items: await store.putAway.byRule(placed.detail.filterId, placed.detail.ruleHash, b.now(), accounts) };
    },
    "putAway.kept": async () => ({ senders: await store.putAway.kept() }),
    "putAway.removeKept": async ({ categoryId, sender }) => ({ removed: await rules.putAway.removeKept(categoryId, sender) }),

    // plan 281
    "people.list": ({ known, filter }) => b.people.list(known, filter),
    "people.ready": () => b.people.ready(),
    "people.search": async ({ query, filter }, ctx) => {
      // latest wins per client: a query superseded while queued is not run (as threads.search)
      const seq = (b.peopleSeq.get(ctx.clientId) ?? 0) + 1;
      b.peopleSeq.set(ctx.clientId, seq);
      await b.platform.yield();
      // i18n-ignore: never shown; People drops CANCELLED
      if (b.peopleSeq.get(ctx.clientId) !== seq) throw new RpcError("CANCELLED", "Superseded by a newer search");
      return b.people.search(query, filter);
    },
    "people.lastEmails": ({ emails, filter }) => b.people.lastEmails(emails, filter),
    "people.pin": ({ email, name, on, at }) => b.settingsCommands.pinPerson({ email, name }, on, at),
    "people.person": ({ email, conversations, except, filter }) => b.people.person(email, conversations, except, filter),
    "followups.list": () => b.followups.look(),
    "followups.threads": async ({ onTop, accountId, accounts }) => ({ items: await b.followups.threads(onTop, accountScope({ accountId, accounts })) }),
    // plan 210 (iteration 2): a promise of yours is acted on with every item it's the same thing as (What matters' one act);
    // a wait, as plan 142's
    // (iteration 4) a reply's row names its other promises (`with`): one act, all or none
    "followups.act": async ({ id, revision, action, dueAt, with: others }) => {
      if ((await b.store.followups.get(id))?.kind !== "promise") return b.followups.act(id, revision, action, dueAt);
      const { undoId } = await b.today.act([{ source: "promise", id, revision }, ...(others ?? [])], action, action === "later" ? (dueAt ?? b.now()) : undefined);
      return { undoId, row: await b.store.followups.get(id) };
    },
    "followups.undo": async ({ undoId }) => {
      if (undoId.startsWith("t")) await b.today.undoAct(undoId);
      else await b.followups.undoAct(undoId);
      return { ok: true };
    },
    "followups.seen": async ({ threadId }) => {
      await b.followups.endTop([threadId]);
      return { ok: true };
    },
    "followups.status": () => b.followups.status(),
    "followups.get": async ({ id }) => {
      const row = await b.store.followups.get(id);
      return { row: row?.kind === "promise" ? row : null };
    },
    // plan 204: renderer only; none of these is in MCP_ALLOWED
    // plan 210 (iteration 2): an item is acted on with every item it's the same thing as, all or none (What matters' one act)
    // (plan 537) a mail's questions in one row: the others it shows go with it
    "dated.act": async ({ id, revision, action, until, with: others }) => {
      const { undoId } = await b.today.act([{ source: "dated", id, revision }, ...(others ?? [])], action, until);
      // plan 249: an item the user's words brought, by its negative id
      if (id < 0) {
        const wanted = await b.store.whatMatters.wanted.get(-id);
        return { undoId, row: wanted ? wantedAsDated(wanted) : null };
      }
      return { undoId, row: await b.store.dated.get(id) };
    },
    "dated.undo": async ({ undoId }) => {
      await b.today.undoAct(undoId);
      return { ok: true };
    },
    // plan 215
    "today.waitingAct": async (o) => b.today.waitingAct(o),
    "today.waitingUndo": async ({ undoId }) => {
      await b.today.waitingUndo(undoId);
      return { ok: true as const };
    },
    // plan 210 (iteration 4, Change…): its own act, with its own Undo
    "today.schedule": ({ item, to }) => b.today.schedule(item, "accept" in to ? { accept: true } : { day: to.day, time: to.time }),
    "today.scheduleUndo": async ({ undoId }) => {
      await b.today.undoSchedule(undoId);
      return { ok: true };
    },
    "dated.ofThread": async ({ threadId, include }) => ({ rows: await b.today.conversationItems(threadId, include) }),
    "dated.status": () => b.dated.status(),
    // plan 210 (iteration 4): renderer only, as the rest of What matters
    // plan 249: What matters in the user's words (renderer only)
    "whatMatters.words": () => b.words.state(),
    "whatMatters.words.draft": async ({ text, seq }) => ({ kept: await b.words.saveDraft(text, seq) }),
    "whatMatters.words.save": ({ text, revision }) => b.words.save(text, revision),
    "whatMatters.words.clear": ({ revision }) => b.words.clear(revision),
    "whatMatters.words.undoClear": ({ undoId, revision }) => b.words.undoClear(undoId, revision),
    "whatMatters.words.lookOffer": async () => {
      const offer = await b.words.lookOffer();
      if (!offer) return { offer: null };
      const target = await b.aiService.modelFor("dated").catch(() => null);
      // a local model costs nothing; a cloud one we don't know the price of says no amount
      const price = target && !target.local ? priceOf(target.model) : null;
      const usd = !target ? null : target.local ? 0 : price ? costAt(price, { inputTokens: offer.tokensIn, outputTokens: offer.tokensOut }) : null;
      return { offer: { count: offer.count, usd, revision: offer.revision, looked: offer.looked } };
    },
    "whatMatters.words.look": async ({ revision }) => {
      const queued = await b.words.look(revision);
      return queued === "stale" ? { stale: true as const } : { queued };
    },
    "dated.mutes": async () => ({ mutes: await b.mutes.list() }),
    "dated.muteOffer": async ({ id }) => ({ offer: await b.mutes.offer(id) }),
    "dated.mute": async ({ on, key, name, at }) => ({ mute: await b.mutes.mute({ on, key, ...(name !== undefined ? { name } : {}), ...(at !== undefined ? { at } : {}) }) }),
    "dated.unmute": async ({ on, key }) => ({ mute: await b.mutes.unmute(on, key) }),
    // plan 141: renderer only; none of these is in MCP_ALLOWED
    "ai.ask": (p, ctx) => b.ask.ask(p, ctx.clientId),
    "ai.askChoose": (p, ctx) => b.tasks.choose(p, ctx.clientId),
    "today.list": ({ held, history, accounts }) => b.today.list(held, { history, ...(accounts && { scope: accountScope({ accounts }) }) }),
    "today.history": ({ after, limit, held, accounts }) => b.today.history({ after, limit, held, ...(accounts && { scope: accountScope({ accounts }) }) }),
    "today.handoff": ({ with: others, ...seen }) => b.today.handoff(seen, others ?? []),
    "today.digest": ({ accounts }) => b.today.digestRow(accounts ? accountScope({ accounts }) : undefined),
    "today.digestRetry": async () => {
      await b.today.retry();
      return { ok: true as const };
    },
    "today.digestArchive": (p) => b.today.archive(p),
    "today.notNewsletter": (p) => b.today.notNewsletter(p),
    "today.notNewsletterThreads": ({ threadIds }) => notNewsletterThreads(b, threadIds),
    "today.newsletterAgain": (p) => b.today.newsletterAgain(p),
    "today.notNewslettersUndo": (p) => b.today.notNewslettersUndo(p),
    "today.notNewsletters": async () => ({ senders: await b.today.notNewsletters() }),
    "today.shownSenders": async () => ({ senders: await b.shown.list() }),
    "today.showSender": (p) => b.shown.show({ email: p.email, name: p.name, ...(p.id !== undefined ? { id: p.id } : {}), ...(p.at !== undefined ? { at: p.at } : {}) }),
    "today.stopShowingSender": (p) => b.shown.stop({ email: p.email, ...(p.id !== undefined ? { id: p.id } : {}), ...(p.mute ? { mute: p.mute } : {}) }),
    "people.rules": async () => ({ rules: await b.personRules.list() }),
    "people.setRule": (p) => b.personRules.set(p),
    "people.removeRule": (p) => b.personRules.remove({ email: p.email, ...(p.id !== undefined ? { id: p.id } : {}) }),
    "people.restoreRule": (p) => b.personRules.restore(p),
    "ai.prepareReply": (p, ctx) => b.replies.prepare(p, ctx.clientId),
    "ai.replyLeave": async (p, ctx) => {
      b.replies.leave(p.threadId, ctx.clientId);
      return { ok: true as const };
    },
    "ai.replyStop": async (p, ctx) => {
      await b.replies.stop(p.threadId, p.dismiss, ctx.clientId);
      return { ok: true as const };
    },
    "ai.replyAct": (p) => b.replies.act(p),
    "ai.replyStatus": () => b.replies.status(),
    "ai.actionStart": (p, ctx) => b.actions.start(p, ctx.clientId).catch((error: unknown) => { throw toRpcError(error); }),
    "ai.actionPage": (p, ctx) => b.actions.page(p.previewId, p.offset, p.limit, p.leftOut, ctx.clientId),
    "ai.actionToggle": async (p, ctx) => b.actions.toggle(p.previewId, p.threadId, p.included, ctx.clientId),
    "ai.actionIncludeSkipped": async (p, ctx) => b.actions.includeSkipped(p.previewId, p.included, ctx.clientId),
    "ai.actionCheck": (p, ctx) => b.actions.check(p, ctx.clientId).catch((error: unknown) => { throw toRpcError(error); }),
    "ai.actionApply": (p, ctx) => b.actions.apply(p, ctx.clientId),
    "ai.actionStop": async (p, ctx) => {
      b.actions.stop(p.previewId, ctx.clientId);
      return { ok: true as const };
    },
    "ai.actionCancel": async (p, ctx) => {
      b.actions.cancel(p.previewId, ctx.clientId);
      return { ok: true as const };
    },
    "ai.actionUndo": (p) => b.actions.undo(p.token, p.jobId),
    "ai.askOlder": (p, ctx) => b.ask.older(p, ctx.clientId),
    "ai.askHistory": ({ accounts }) => b.ask.history(accounts),
    "ai.askConversation": ({ conversationId }) => b.ask.conversation(conversationId),
    "ai.askSources": ({ messageIds }) => b.ask.sourceViews(messageIds),
    "ai.askDelete": async ({ conversationId }) => {
      await b.ask.remove(conversationId);
      return { ok: true };
    },
    "ai.askRestore": async ({ conversationId }) => {
      await b.ask.restore(conversationId);
      return { ok: true };
    },

    // plan 133: renderer only; none of these is in MCP_ALLOWED
    "ai.compose": (p, ctx) => b.writing.compose(p, ctx.clientId),
    "ai.composeEnd": ({ session }, ctx) => {
      b.writing.endSession(session, ctx.clientId);
      return { ok: true };
    },
    "ai.resolveIntent": (p, ctx) => b.writing.resolveIntent(p, ctx.clientId),
    "ai.readDraft": (p, ctx) => b.writing.readDraft(p, ctx.clientId),
    "ai.fileAsk": (p, ctx) => fileAsks.pick(p, ctx.origin, ctx.clientId),
    "writing.activate": async () => {
      await b.writing.learner.activate();
      return { ok: true };
    },
    "writing.prefs.get": () => b.writing.getPrefs(),
    "writing.prefs.set": (patch) => b.writing.setPrefs(patch),
    "writing.profiles.list": (p) => b.writing.listProfiles(p),
    "writing.profiles.edit": (p) => b.writing.editProfile(p),
    "writing.profiles.reset": async ({ scopeKey, language }) => ({ ok: true, undo: await b.writing.resetProfile(scopeKey, language) }),
    "writing.profiles.restore": async ({ undo }) => ({ ok: true, restored: await b.writing.restoreProfile(undo) }),
    "writing.profiles.rebuild": async ({ accountId }) => {
      await b.writing.learner.rebuild(accountId);
      return { ok: true };
    },
    "writing.profiles.clear": async () => {
      await b.writing.clearProfiles();
      return { ok: true };
    },
    "writing.studyStyle": async ({ requestId }, ctx) => {
      try {
        return await b.writing.learner.study({ requestId, clientId: ctx.clientId });
      } catch (error) {
        throw toRpcError(error);
      }
    },
    "writing.commitGeneration": async (p) => ({ ok: await b.writing.commitGeneration(p) }),

    "identity.get": () => store.owner.get(),
    "identity.changeOwner": ({ accountId, password }) => changeOwnerTo(b, accountId, password),

    "agents.needsYou": () => agentNeeds(b),

    "agents.status": async () => ({
      available: b.agentConnector !== null,
      enabled: (await readAgents(store)).enabled,
      running: b.agents !== null,
      connected: b.agents?.connected() ?? 0,
      tokenSince: b.agents?.tokenSince() ?? null,
    }),
    "agents.rotateToken": () => {
      if (!b.agents) throw new RpcError("UNAVAILABLE", L("errors.agentsNeedDesktop"));
      return b.agents.rotate();
    },

    "ops.recipientReceipts": async ({ accountId }) => {
      const rows = await store.recipientReceipts.list(accountId);
      return Promise.all(rows.map(async (row) => {
        const [source, op] = await Promise.all([store.sendCopies.get(row.wireOwnerId ?? row.opId), store.ops.sendSubmission(row.opId)]);
        return {
          opId: row.opId, createdAt: row.createdAt, count: row.count, parts: row.parts,
          state: row.state, retired: row.retired, childOpId: row.childOpId,
          sourceAvailable: !!source?.ready && !source.retiring && source.size > 0 && source.chunks > 0,
          outcomeUncertain: op?.state === "unknown" && !op.accepted,
          ...(op?.nativeSmtp && { nativeSmtp: true, settled: op.state === "succeeded" || op.state === "failed" }),
        };
      }));
    },
    "ops.recipientReceiptPart": ({ opId, kind, index }) => store.recipientReceipts.readPart(opId, kind, index),
    "ops.recoverRejectedRecipients": async ({ opId }) => ({ opId: await b.recoverRejectedRecipients(opId) }),
    "ops.forgetRecipientReceipt": async ({ opId }) => { await b.forgetRecipientReceipt(opId); return { ok: true as const }; },
    "ops.sentCopies": ({ accountId }) => store.sendCopies.list(accountId),
    "ops.repairSentCopy": async ({ opId }) => { return { copy: await b.repairSentCopy(opId) }; },
    "ops.forgetSentCopy": async ({ opId }) => { await b.forgetSentCopy(opId); return { ok: true as const }; },
    "ops.list": async () => (await store.ops.recent(100)).map((op) => b.opInfo(op)),
    "ops.resolveUnknown": async ({ opId, resolution }) => {
      // plan 392: a send is looked for before it's tried again: one that went is marked sent, never sent twice
      const sent = resolution === "retry" && (await b.sentAlready(opId));
      const r = await store.ops.resolveUnknown(opId, sent ? "markSent" : resolution, b.now());
      b.reconcileFlags(r.flagReconcileAccounts);
      if (resolution === "retry" && !sent) b.kickWorker();
      if (r.touched.length) b.notifyChanged(r.touched);
      return sent ? { ok: true as const, sent: true as const } : { ok: true as const };
    },

    "sync.now": async ({ accountId, reason, wait }) => {
      // plan 87: a window's focus looks at reminders too (a timer runs late while a laptop sleeps; the web hears of no wake)
      if (reason === "focus") {
        b.refreshReminders();
        b.scheduled.poke();
      }
      // An explicit refresh checks for decisions too, even when no mail arrives to trigger a pull.
      const records = reason === "user" ? b.devices.records()?.pull() : undefined;
      await b.retryNow(accountId ?? null, reason);
      if (wait) return { ok: true as const, failed: await b.passesEnded(accountId ?? null, records) };
      return { ok: true as const };
    },
    "sync.details": (_p, ctx) => {
      // i18n-ignore: never shown; agents get no view of the syncing
      if (ctx.origin !== "renderer") throw new RpcError("FORBIDDEN", "For the app only.");
      return b.syncDetails();
    },
    "sync.agentWait": ({ accountId, from, subject, waitSeconds }, ctx) => {
      // i18n-ignore: never shown; the renderer has no use for it
      if (ctx.origin !== "mcp") throw new RpcError("FORBIDDEN", "For agents only.");
      return b.waitForAgentMail({ ctx, accountId, match: { from, subject }, waitMs: waitSeconds * 1000 });
    },
    "sync.focus": ({ focused }, ctx) => {
      b.windowFocus(ctx.clientId, focused);
      return { ok: true as const };
    },
    "icons.lookup": ({ emails }) => b.icons.lookup(emails),
    "icons.people": ({ emails }) => b.icons.people(emails),
    "contactPhotos.enable": async () => {
      let access: ContactsAccess;
      try {
        access = await b.photos.enable(async (current) => {
          // written in the settings queue, after whatever was asked before it; off meanwhile, nothing is written
          await b.settingsCommands.queue(async () => {
            if (!current()) return;
            await setContactPhotos(store, true);
            b.photos.begin();
          });
        });
      } catch (error) {
        // i18n-ignore: a caller's bug: the switch shows only where a source is installed
        if (error instanceof NoContactsSource) throw new RpcError("BAD_REQUEST", "Photos from Contacts isn't available here");
        throw error;
      }
      // the answer waits for any settings write queued meanwhile, so it says what was committed
      await b.settingsCommands.idle();
      return { access, settings: await readSettings(store) };
    },
    "icons.data": ({ ids }) => b.icons.data(ids),
    "icons.forget": async () => {
      await b.icons.forget();
      return { ok: true as const };
    },

    "sync.network": ({ online }) => {
      b.networkChanged(online, online ? "online" : "offline");
      return { ok: true as const };
    },
  };
}
