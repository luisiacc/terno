import { changeSenders, deliveryOf, RevisionError } from "@terno/store";
import { aliasDraft, refusedAliasDraft } from "@terno/store";
import { endPlacements, hiddenCategorySet, inboxVisible, keepSender, listKeptSenders, placedVisible, placementOf, placementPage, placementsByRule, placementsNeedingLook, PlacementWatch, refileHiddenFilings, releaseHiddenFilings, removeKeptSender, unkeepSender } from "./put-away";
import { checkAnswer, noteSeenRows, writeAnswer } from "@terno/store";
import { idbInvitationRows, invitationRecords } from "./invitations";
import { idbCalendarRows } from "./calendar";
import { calendarStore } from "@terno/store";
import { decidedByPerson, mergedOutcome, ruleCanPlace, ruleNote, withoutJoinMessages, type SyncChange } from "@terno/store";
import { ASK_MATCH_MESSAGES, ASK_MATCH_PARTS, CORPUS_TEXTS_MAX, finishBodyClose, rankSentFiles, rankSentRefs, readPassages, readThreadContext, SENT_FILES_MAX, SENT_FILES_SCAN, SentHeadersTally, type SentRef } from "@terno/store";
import { sentFileIds, sentFilesAsker, sentFilesInSlice, sentFilesParts, sentFileThreadIds, type SentFilesFound } from "./sent-files";
import { ClosedOrder } from "./closed-order";
import { actOnItems, decidedItems, fromOf, itemIdentities, itemMembers, linkItems, liveAmong, restoreItems, needsCount, needsWalk, type NeedsWalk, messagesHere, senders, allDigests, beginDigest, clearDigests, digestFacts, digestLive, digestRead, getDigest, latestDigest, pendingDigestDays, pruneDigests, waitingAmong, waitingPage, writeDigest } from "./today";
import { actOnWaiting, applySyncedWaiting, recentWaiting, restoreWaiting, waitingDonePage, waitingMoments, waitingRows } from "./waiting-acts";
import { scheduleItems, unscheduleItems } from "./schedule";
import { clearReplies, finishReply, getReply, transitionReply } from "./replies";
import { addShown, listShown, removeShown, trustedSenders } from "./shown-senders";
import { listRules, removeRule, restoreRule, setRule } from "./person-rules";
import { activeWanted, actWanted, addWantedMark, clearLookMarks, clearVerdicts, clearWanted, countWantedMarks, finishWanted, getDraft, getPreferences, getVerdicts, getWanted, pruneVerdicts, pruneWantedMarks, putDraft, putVerdicts, reconcileWanted, restoreWanted, savePreferences, threadWanted, wantedLookCandidates, wantedMarkPage } from "./what-matters";
import { clearOwedMarks, consumeOwedMark, finishOwed, markOwedMail, openOwedFor, readableOwed, owedMarkCount, owedMarkPage, owedScanCandidates, owedSource, pruneOwedMarks, queueOwedScan, requeueOwed } from "./owed";
import { backfillRoutes, listRoutes, markDatedEarly, pendingRouteRepairs, queueRouteRereads, removeRoute, restoreRoute, routeRepairCandidates, routeRepairEligible, routeRepaired, routeReread, routeRereading, routesIdle, routesOf, startRouteBackfill } from "./routes";
import { activeDated, addDatedMute, datedMutes, removeDatedMute, closedDatedPage, claimDatedLook, releaseDatedLook, clearDated, datedMarkCount, datedMarksAmong, datedPendingOn, datedMarkPage, datedMarksRaw, datedScanCandidates, datedSource, finishDated, getDated, markDatedMail, openDatedFor, pruneDated, pruneDatedMarks, queueDatedScan, restoreDated, threadDated, datedWritten, updateDated } from "./dated";
import { activeFollowups, closedFollowupPage, claimFollowupNotice, clearFollowups, closeAnsweredFollowups, endFollowupTop, finishFollowups, followupLiveSent, followupsInTrashOrSpam, followupScanCandidates, followupSendConfirmed, followupSource, getFollowup, makeFollowupsDue, nextFollowupDue, pruneFollowups, pruneSentMarks, queueScan, restoreFollowups, sentMarkCount, sentMarkPage, sentMarksYoursIn, threadFollowups, updateFollowup } from "./followups";
import { findLinked, newestLinked } from "./links";
import { addAskTurn, askAccountsOf, askCandidates, askHeaders, askNewest, askTurnCount, askTurns, clearAsk, listAskConversations, removeAskConversation, removeAskForAccount, restoreAskConversation } from "./ask";
import { ACCOUNT_OPS, bodyCode, codeSubject, storedReply, projectBodyTokens, messageBodiesReleased } from "@terno/store";
import { releaseIndexBodies, releaseBodyChanges, type IndexChange } from "@terno/store";
import { releaseMessageBodies } from "@terno/store";
import { BodyProtocol, BodyEpochChanged, BODY_FACT_TABLES, publishBody, type BodyTicket } from "@terno/store";
import { unsubscribeBodyParts } from "@terno/store";
import { bodyPreview, validateBodyInput, bodyPrefix, SENT_TEXT_MAX } from "@terno/store";
import { bodyOwnership } from "./body-ownership";
import { sameSender, canonicalMessageId, iterateBodyTokens, type TextOp } from "@terno/core";
import { bodyPartRange, decodeBodyPart, assembleBody, prepareBodySnippet, bodyPartWrites, bodyPartCount, BODY_PART_UNITS, bodyTestKey, matchBodyParts, type BodyPartSource, type BodyTest, type BodyTestResults, prepareBodyTokens, browserBodyPreparationFactory } from "@terno/store";
import { idbCaptureRepairs, idbCaptureStorage, idbCapturePage } from "./capture-repair";
import { isFolderOp, movesToFolder, type FolderFilterMove } from "@terno/store";
import { leaveFolder, moveMessagesToFolder, moveThreadsToFolder, settleFolderOp } from "./folder-move";
import { exportBody, exportIds, exportMessages, sliceBody } from "./folder-export";
import { completeCapture, retryCapture } from "@terno/store";
class CredentialAdmissionExpired extends Error {}
import { recipientReceiptParts, reserveRecipientReceipt, publishRecipientReceipt, retireRecipientSlice, finishRecipientRetirement, requireRecoverySource, rejectedRecipientSelection } from "@terno/store";
import { idbRecipientReceipts } from "./recipient-receipts";
import { MESSAGE_ID_RE, type AnsweredRead } from "@terno/store";
import { idbSendCopies } from "./send-copies";
import { reserveSendCopy, startCopyWire, appendCopyWire, sealCopyWire, acceptCopySubmission, recordCopy, forgetCopySlice, pruneSavedCopySlice, resetCopyWireSlice, copyWarningText, clearRecipientWarning, sendWarningFlags, submissionAccepted, submissionInfo } from "@terno/store";
import { addMessageLabels, carryFolder, clearFolder, confirmRebuilt, countFolderMessages, fillSentDates, listFolders, rebuildFolders, replaceFolders, sentDatesPending, startSentDates } from "./folders";
import { placeMessage } from "./message-folders";
import { COOLDOWN_TICKETS, bindCooldown, decodeCooldown, encodeCooldown, mailboxDigest, mailboxKeyValid, PROVIDER_COOLDOWN_KEY, copyOpAdmission } from "@terno/store";
import { keptThreads, resolveSimilarPage, similarOffers, similarScopesOf } from "./similar";
import { removeStorage, storageThreads } from "./storage";
import { assetAccounting } from "./asset-accounting";
import { attachmentMessageBudgetAsync, parseHandoff, isOAuthKind } from "@terno/core";
import { oauthAdmits, oauthAdmittedConfig } from "@terno/store";
import { handoffConfirmed } from "./handoff";
import { mergeBefore, sameImapLocations, reaffirmSavedFlagIntent, acceptFlagObservation, flagEpochs, flagReconciliation, flagObservationValid, flagTick, initializeFlagStep, rearmFlagEffects, settleFlagEffects, startFlagObservation } from "@terno/store";
import { bindIdbPromotedFlags, idbFlags, idbFlagSnapshots, prepareIdbFlagPage } from "./flag-intents";
import { appendAsset, assetError, assetRef, assetRow, createAsset, ASSET_CLEANUP_STEPS, cleanupAssets, validateAssetCreation, linkAssets, sealAsset, stageAttachments, validateAssets } from "@terno/store";
import { idbAssets, replaceAttachments } from "./attachments";
import { categoryOf, COUNT_CAP, filterState, FORWARD_MAX_AGE_MS, LIST_FILTERS, sameFilterState, parseSearch, searchTerms, resolvable, resolveSearch, senderVetoed, sparesCorrespondents, type Address, type Filter, type FilterAction, type ResolvedSearch, type FilterRule, type ListFilter, type SearchView, type ThreadAction, type ThreadFilter, type ThreadSummary } from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import type { MockDataset } from "@terno/mock-data";
import {
  type ClassifierInput,
  type ClassifyResult,
  type Cursor,
  type IncomingMessage,
  type LocalFlagField,
  type IndexBatch,
  type MailStore,
  type ModelDelta,
  type Platform,
  type ProviderStore,
  type Revision,
  type SearchBuild,
  type SearchCursor,
  type SearchFeed,
  type SearchMessageDoc,
  type SearchRequest,
  type SearchThreadDoc,
  type StoreCapabilities,
  type StoreSearchPage,
  type StoreSnapshot,
} from "@terno/store";
import { InstantSearch, instantCovers, WEB_SEARCH_MEMORY, type InstantSearchOptions } from "@terno/store/instant";
import {
  addToCategory,
  aiCandidate,
  aiFilingBar,
  categoryEvidence,
  autoReasons,
  backfillCandidates,
  dropSnapshot,
  recheckSuggestions,
  suggestionKeys,
  backfillExamples,
  backfillRows,
  backgroundCandidates,
  batchThreads,
  beginMove,
  categoryStats,
  classifyNewThreads,
  countOf,
  createBatch,
  examplesFingerprint,
  finishBatch,
  finishUndo,
  loadExamples,
  loadExamplesPage,
  loadSnapshot,
  matureDecisions,
  movePending,
  moveOutcome,
  movePhase,
  pendingSuggestions,
  predictThread,
  quickActions,
  rejectSuggestion,
  removeFromCategory,
  restoreMoveSlice,
  rootRefs,
  saveSnapshot,
  scopeOpen,
  scopeThreads,
  suggestBackfill,
  threadFeatures,
  trainMoveSlice,
  undoBatchPart,
  undoMoveBegin,
  undoMoveSlice,
  abandonMove,
  applyMoveSlice,
  unfinishedMoves,
  vetoesFor,
} from "./categorize";
import {
  adoptProviderThread,
  applyMessageAction,
  applyThreadAction,
  restoreMessages,
  untabThreads,
  awaitAuthOp,
  releaseOp,
  deferOp,
  changeOwner,
  claimFilterApplications,
  claimOwner,
  claimReadyOps,
  completeOp,
  createAccount,
  createCategory,
  deleteMessages,
  enqueueOp,
  failOp,
  findRuleMatches,
  withoutCorrespondents,
  getAccount,
  getAccountConfig,
  getCounts,
  inboxPartCounts,
  newsletterSenders,
  NEWSLETTER_ROW,
  getFilter,
  getOp,
  getOwner,
  getSetting,
  getThread,
  unsubscribeCandidate,
  requireIdbGmailRefresh,
  ingestMessages,
  findIngestMessage,
  listAccounts,
  listCategories,
  listDrafts,
  listDraftsForThread,
  listFilters,
  listRecentOps,
  listThreads,
  scopeThreadIds,
  loadUserActions,
  markOpUnknown,
  messageDoc,
  messagesWithPendingOps,
  pendingFlagFields,
  recomputeThreads,
  recordUserActions,
  recoverOps,
  resumeAuthOps,
  resumeNetworkOps,
  awaitHomeOp,
  resumeHomeOps,
  nextOpAttemptAt,
  ruleNeedsBody,
  ruleAwaitsBody,
  ruleReadsBody,
  saveDraft,
  draftRow,
  saveFilter,
  setMessageBody,
  setSetting,
  summariesInOrder,
  T,
  ThreadOrder,
  sentKey,
  VIEW_TEST,
  ScopeIndex,
  FILTER_TEST,
  threadDoc,
  toSummary,
  updateAccount,
  updateCategory,
  reorderCategories,
  reorderAccounts,
  type ActionResult,
  type Ctx,
  type R,
} from "./mail";
import type { Key, MemDb } from "./mem";
import { idbCachedPage, IdbProviderStore } from "./provider-store";
import { createMemDb, EARLY_TABLES, idbExists, LATE_TABLES, LOGICAL_SCHEMA, loadAll, ON_DEMAND_TABLES, PartialCommit, SEARCH_SCHEMA, openIdb, persist, readAll, readLazy, writeMeta } from "./schema";
import { UncertainWriteError } from "./uncertainty";
import { clearJudgments, clearWriting, commitGeneration, commitProfiles, corpusHeaders, corpusUsable, editProfile, everWrittenTo, exactInSlice, fromAddress, generationForDraft, generationForMessage, generationPairs, hasBody, judgeProfile, listProfiles, liveThreads, readProfiles, resetProfile, restoreProfiles, sentHeadersInSlice, sentIds, sentIdsIn, sentNeedles, threadRecipients, transferGeneration, type ExactProgress } from "./writing";
import { attemptSummary, clearNewMail, clearSummaries, consumeNewMail, dropPendingSummaries, dropSummary, failSummary, finishSummary, getSummary, lastSummaryFailure, markNewMail, newMailPage, pendingSummaries, pendingSummaryCount, pruneNewMail, pruneSummaries, readySummaryBodies, summarySources } from "./ai-summaries";
import { forwardBacklog, forwardSendCancelled, lastMark, leaveHome, markedThrough, settledThrough, unfinishedSince } from "./forwards";
import { forwardOfTarget, readRuleState, receivedTimes } from "@terno/store";
import { DONE_KIND, isMailboxAction, mailboxTargets, type FilterRun } from "@terno/store";
import { cancelWaiting, filesReady, waitingCount, forwardRuleGone, forwardWork, approveRule, cancelForwards, claimForward, eligiblePage, failForward, forwardHolds, forwardSendOpen, forwardsActive, getForward, linkForwardSend, listForwards, markEligible, nextForwardDue, planForwards, pruneForwards, retryForward, setCategoryForward, stopRule, waitForFiles } from "./forwards";
import { assertScheduledShare, cancelLaterScheduled, deleteScheduled, failScheduled, getScheduled, keepCancel, listScheduled, publishedScheduled, putScheduled, rescheduleScheduled, scheduledReplies, settleScheduled, shareScheduled, stillScheduled } from "./scheduled";
import { assertSharedOpen, beginSendReport, deleteSendCancel, deleteSendReport, deleteSharedSend, getSendReport, getSharedSend, linkSharedSend, listSendCancels, listSendReports, listSharedSends, putSharedSend, replyThreading, sendReportByOp, settleOpReport, settleSendReport } from "./shared-sends";
import { answeredReminders, deleteExactReminders, deleteReminders, listReminders, putReminders } from "./reminders";
import { addPins, deleteExactPins, deletePins, listPins } from "./pins";
import { findMessages, identityMessages, identityThread, sharedRfc, threadByProvider } from "./sync-identity";
import type { SyncRecord } from "@terno/store";
import { batchSlicePreview, fillSyncIds, personFiledThreads, reconcileThreadCategories, setSyncId, threadMemberships } from "./category-sync";
import { ackSyncOutbox, allSyncState, anchorRecordKeys, applySyncPage, bindSyncThread, clearSyncAccount, countSyncOutbox, enqueueSyncOutbox, forgetSyncRecords, getSyncState, hasWaitingSync, nextSyncOutbox, pruneSyncActs, pruneSyncWaiting, putSyncRecords, queuedSyncOutbox, restampSyncOutbox, setSyncState, SYNC_VALUES, syncKindRows, syncRecordsOf, syncRowOf, syncRowsOf, syncThreadRows, syncValueKeys, waitingSyncRows, withSync, withThreadSync, writeSyncChange } from "./sync-records";
import { requestTabRefresh, startTabsBackfill, tabsIdle, tabsSlice } from "./tabs";
import { answeredThreads, arrivalRows, backfillSlice, FactsQueue, factsIdle, latestCode, newsletterPendingRow, ownMailChanged, referencesOfOwn, resetFacts, stampRules, startRescan } from "./facts";
import { sameRevision, SearchCancelledError, type AutocompleteSource, type ContactBatch, type ContactMessage, type SentText } from "@terno/store";
import { contactOf, isLearnable, sentOf } from "./autocomplete";
import { appendOutbox, checkCursor, columnsOf, materializeChanges, pageOf, planScan, scanPage, searchChangeIds, searchHead } from "./search";

class IdbStoreClosed extends Error { constructor() { super("the store is closed"); } }

const PENDING_BODIES_CAP = 1000;
/** bodies kept in memory after a unit of work (read ahead or written), by count and bytes; the rest stay in IndexedDB */
const BODY_CACHE = 2000;
const BODY_CACHE_BYTES = 8 * 1024 * 1024;
/** export sessions whose body being written is held at once (plan 107, Codex code review round 27 #3); one more lets the oldest go */
export const EXPORT_LEASES_MAX = 4;
/** ids per exclusive slice when the feed reads bodies */
const SLICE = 500;
/** plan 419: thread columns no search document reads (`threadDoc`): a write of them alone marks nothing for search */
const SEARCH_QUIET_COLUMNS: ReadonlySet<string> = new Set(["newsletter", "newsletter_from"]);
/** Plan 133: sent rows looked at per unit: the substring test is cheap, and what passes it is rare */
const WRITING_SLICE_ROWS = 4000;
/** a scan's slice: this long at most, in chunks of this many messages, before yielding */
const SCAN_SLICE_MS = 8;
const SCAN_CHUNK = 256;

const FLAG_COLUMNS: Record<string, string> = { isRead: "is_read", isStarred: "is_starred", inInbox: "in_inbox", isTrash: "is_trash", isSpam: "is_spam", isSent: "is_sent", isDraft: "is_draft" };
const NO_CLASSIFICATION: ClassifyResult = { deltas: [], auto: new Map(), touched: new Set(), suggested: 0, backfill: 0 };

export interface IdbMailStoreOptions {
  /** the mailbox: one IndexedDB database per name (terno-<name>) */
  name: string;
  signal?: AbortSignal;
  legacyUpgrade?: (name: string, signal?: AbortSignal) => Promise<void>;
  /** the browser's indexedDB (fake-indexeddb in Node tests) */
  factory: IDBFactory;
  platform: Pick<Platform, "uuid" | "yield" | "files" | "bodyPreparation">;
  /** answer searches from the instant index when it is current (default); the exact scan otherwise */
  instantSearch?: boolean | Omit<InstantSearchOptions, "feed" | "platform" | "snapshotPath" | "identity" | "phrases" | "log">;
  log?: (level: "info" | "warn" | "error", message: string, extra?: unknown) => void;
}

/**
 * MailStore on IndexedDB, natively: one object store per table, written in
 * one readwrite transaction per command. Every table but message bodies is
 * mirrored in memory on open, so a command runs synchronously (nothing
 * interleaves inside it, as with SQLite) and is acknowledged only after
 * IndexedDB committed it; bodies are read when a command, a search scan or
 * the index needs them. Commands are serialized (one writer), reads wait
 * for the command in flight. Search: the instant index at the store's
 * revision, otherwise an exact scan; never an incomplete page.
 */
/** plan 282: the user's own moves out of the Inbox */
const ENDS_PLACEMENT = new Set<ThreadAction>(["archive", "trash", "spam"]);

export class IdbMailStore implements MailStore {
  private cooldownActions = 0;
  private cooldownAction<V>(fn: () => Promise<V>): Promise<V> {
    if (this.cooldownActions >= COOLDOWN_TICKETS) return Promise.reject(new Error("Private cooldown action capacity"));
    this.cooldownActions++;
    return Promise.resolve().then(fn).catch(() => { throw new Error("Private cooldown action failed"); }).finally(() => { this.cooldownActions--; });
  }

  readonly capabilities: StoreCapabilities;
  readonly instant: InstantSearch | null;
  private readonly c: Ctx;
  private queue: Promise<unknown> = Promise.resolve();
  /** the late tables (messages and their satellites) are in memory */
  private loaded: Promise<void> = Promise.resolve();
  /** plan 68: a mailbox from before schema 24, its Gmail memberships still to add (the labelled messages, how far) */
  private backfill: { scan: Iterator<R> | null; done: boolean; pending: number[] | null } | null = null;
  private inflight: Promise<unknown> | null = null;
  private open = true;
  private bodyClosing = false;
  private bodyClose: Promise<void> | undefined;
  private bodyCleanupFailure: { error: unknown } | undefined;
  private readonly bodyCommands = new Set<Promise<unknown>>();
  private readonly bodyStages = new Map<string, () => void>();
  private readonly bodyProtocol = new BodyProtocol(() => String(this.db.table("body_protocol").get(1)?.epoch ?? "0"), (id) => {
    if (this.isOpen && bodyOwnership(this.db).isOrphan(id)) this.queueBodyGarbage(true);
  });
  private readonly preparedTickets = new WeakMap<BodyTestResults, BodyTicket>();
  private bodyCleanup: Promise<void> = Promise.resolve();
  private bodyGarbage: Promise<void> | undefined;
  private bodyGarbageAgain = false;
  private queueBodyGarbage(retired = false): void {
    if (this.bodyClosing) return;
    if (this.bodyGarbage) { this.bodyGarbageAgain ||= retired; return; }
    const task = Promise.resolve().then(() => this.cleanupBodies()).catch((error: unknown) => { this.bodyCleanupFailure ??= { error }; this.log("warn", "Body cleanup will resume after reopening the mailbox"); }).finally(() => { if (this.bodyGarbage === task) this.bodyGarbage = undefined; if (this.bodyGarbageAgain) { this.bodyGarbageAgain = false; this.queueBodyGarbage(); } });
    this.bodyGarbage = task;
  }

  private bodyCommand<V>(work: () => Promise<V>): Promise<V> {
    if (this.bodyClosing) return Promise.reject(new Error("The store is closing"));
    const command = work(); this.bodyCommands.add(command);
    void command.finally(() => this.bodyCommands.delete(command)).catch(() => {});
    return command;
  }
  private unusable = false;
  private seeding = false;
  /**
   * plan 107: each export session's body being written, held outside the body cache (one past its budget went after
   * every call, so a 20 MB body was read again for each 256 KB stretch: Codex code review round 27 #3). One a session,
   * at most `EXPORT_LEASES_MAX`; a write to the message lets it go.
   */
  private readonly exportLeases = new Map<string, { id: number; body: { body_text: string | null; body_html: string | null } }>();
  private readonly providerStores = new Map<number, ProviderStore>();
  private readonly log: NonNullable<IdbMailStoreOptions["log"]>;
  /** how long opening took: reading IndexedDB, building the in-memory tables */
  readonly openTimings: Record<string, number> = {};

  private constructor(
    private readonly idb: IDBDatabase,
    private readonly db: MemDb,
    private readonly o: IdbMailStoreOptions,
  ) {
    this.log = o.log ?? (() => {});
    bodyOwnership(db).onRetired = () => this.queueBodyGarbage(true);
    const order = new ThreadOrder(db);
    const filterOrders = Object.fromEntries(LIST_FILTERS.map((f) => [f, new ThreadOrder(db, FILTER_TEST[f])])) as Record<ListFilter, ThreadOrder>;
    const sentOrder = new ThreadOrder(db, VIEW_TEST.sent, sentKey);
    const facts = new FactsQueue(db);
    // plan 419: the threads whose newsletter fact isn't worked out, and the Inbox's newsletters newest first
    const newsletters = new FactsQueue(db, newsletterPendingRow);
    const newsletterOrder = new ThreadOrder(db, NEWSLETTER_ROW);
    const scopes = new ScopeIndex(db);
    const decided = (r: R) => decidedByPerson({ state: r.state, closedReason: r.closed_reason ?? null });
    const closedOrders = {
      dated: new ClosedOrder(db, "dated_items", (r) => r.state !== "open"),
      followups: new ClosedOrder(db, "followups", (r) => r.kind === "promise" && (r.state === "done" || r.state === "dismissed")),
      waiting: new ClosedOrder(db, "waiting_acts", (r) => r.state === "done", { key: "message_id", at: "at" }),
      decided: { dated: new ClosedOrder(db, "dated_items", decided), promise: new ClosedOrder(db, "followups", decided), wanted: new ClosedOrder(db, "wanted_items", decided) },
    };
    const bodies = db.table<R>("message_bodies");
    this.c = {
      db,
      order,
      filterOrders,
      sentOrder,
      closedOrders,
      facts,
      newsletters,
      newsletterOrder,
      scopes,
      uuid: () => o.platform.uuid(),
      bodyProjection: (capture) => projectBodyTokens(this.bodyProtocol.retain(capture), () => this.bodyPartSource(capture, 2)),
      body: (id) => {
        const r = bodies.get(id);
        if (r) return { body_text: r.body_text ?? null, body_html: r.body_html ?? null, body_preview: r.body_preview ?? null, capture_id: r.capture_id ?? null };
        if (bodies.absent.has(id)) return null;
        throw new Error(`the body of message ${id} was not read ahead`);
      },
    };
    if (o.instantSearch !== false) {
      this.instant = new InstantSearch({
        memory: WEB_SEARCH_MEMORY,
        ...(o.instantSearch === true || o.instantSearch === undefined ? {} : o.instantSearch),
        feed: this.feed,
        platform: o.platform,
        snapshotPath: o.platform.files ? `/${o.name}.idb.search` : null,
        identity: `idb-schema-${SEARCH_SCHEMA}`,
        log: this.log,
      });
      this.instant.start();
    } else this.instant = null;
    this.autocomplete = this.autocompleteSource();
    this.capabilities = { engine: "indexeddb", search: this.instant ? "instant+scan" : "scan", bulkRuleScan: "scan", imapLocations: true, externalReaders: false, durability: "browser" };
  }

  /** Opens (creating) the mailbox and mirrors it in memory. */
  static async open(o: IdbMailStoreOptions): Promise<IdbMailStore> {
    o.signal?.throwIfAborted();
    await o.legacyUpgrade?.(o.name, o.signal);
    o.signal?.throwIfAborted();
    const idb = await openIdb(o.factory, o.name);
    try {
      const pending = await new Promise<{ pending?: boolean } | undefined>((resolve, reject) => { const query = idb.transaction("meta", "readonly").objectStore("meta").get("bodyPartsUpgrade"); query.onsuccess = () => resolve(query.result); query.onerror = () => reject(query.error); });
      if (pending?.pending) throw new Error("This mailbox needs asynchronous body upgrade admission");
      o.signal?.throwIfAborted();
      const db = createMemDb();
      const timings: Record<string, number> = {};
      const meta = await loadAll(idb, db, timings, EARLY_TABLES, () => o.platform.yield());
      if (!db.table("search_state").get(1)) {
        // a new database: its epoch, the search log's head
        db.tx(() => db.table("search_state").insert({ id: 1, epoch: o.platform.uuid(), seq: 0, bytes: 0 }));
        const commit = db.takeCommit()!;
        await persist(idb, commit, "strict", o.platform);
        db.confirm();
      }
      // plan 68 (SQL v24): a mailbox from before gets its Gmail memberships once, after its messages load; the mark
      // goes in with the upgrade and comes off only when they're saved, so a close or a failure meanwhile resumes (Codex R1)
      const foldersPending = (typeof meta.logicalSchema === "number" && meta.logicalSchema < 24) || meta.foldersPending === true;
      // plan 86 (SQL v37): a mailbox from before gets its Gmail tabs once; the mark is saved before the schema moves on
      // plan 256 (SQL v78): one from before writes whether each Inbox thread is only yours, in the backfill's threads phase
      const tabsFrom = typeof meta.logicalSchema === "number" && meta.logicalSchema < 78 ? meta.logicalSchema : null;
      if (tabsFrom !== null) {
        db.tx(() => (tabsFrom < 37 ? startTabsBackfill(db) : requestTabRefresh(db)));
        const commit = db.takeCommit();
        if (commit) {
          await persist(idb, commit, "strict", o.platform);
          db.confirm();
        }
      }
      // plan 391 (SQL v94): one from before gets the date of your last sent message on each Sent thread, in folders.rebuild's slices
      if (typeof meta.logicalSchema === "number" && meta.logicalSchema < 94) {
        db.tx(() => startSentDates(db));
        const commit = db.takeCommit();
        if (commit) {
          await persist(idb, commit, "strict", o.platform);
          db.confirm();
        }
      }
      // plan 484 (SQL v103): one from before reads its stored mail for the addresses that reach you, in routes.backfill's slices
      if (typeof meta.logicalSchema === "number" && meta.logicalSchema < 103) {
        db.tx(() => startRouteBackfill(db));
        const commit = db.takeCommit();
        if (commit) {
          await persist(idb, commit, "strict", o.platform);
          db.confirm();
        }
      }
      // plan 546 (SQL v109): record the pre-upgrade message id high-water mark so legacy stripped senders match twins without conflating newly ingested ASCII senders
      if (typeof meta.logicalSchema === "number" && meta.logicalSchema < 109) {
        const hwm = Number(JSON.parse((db.table("settings").get("message_id_hwm")?.value_json as string | undefined) ?? "0")) || 0;
        if (hwm > 0) {
          db.tx(() => db.table("settings").put({ key: "plan546_legacy_max_id", value_json: JSON.stringify(hwm) }));
          const commit = db.takeCommit();
          if (commit) {
            await persist(idb, commit, "strict", o.platform);
            db.confirm();
          }
        }
      }
      if (meta.logicalSchema === undefined) await writeMeta(idb, { logicalSchema: LOGICAL_SCHEMA, createdAt: Date.now() });
      else if (meta.logicalSchema !== LOGICAL_SCHEMA || foldersPending) await writeMeta(idb, { logicalSchema: LOGICAL_SCHEMA, ...(foldersPending && { foldersPending: true }) });
      o.signal?.throwIfAborted();
      const store = new IdbMailStore(idb, db, o);
      Object.assign(store.openTimings, timings);
      // the first screen needs none of it: messages load while it paints (writes to these tables wait for them)
      store.c.late = { loaded: false };
      store.loaded = loadAll(idb, db, {}, LATE_TABLES, () => o.platform.yield()).then(
        () => {
          store.c.late!.loaded = true;
        },
        (error: unknown) => {
          store.log("error", "could not load the mailbox", error instanceof Error ? error.message : error);
          throw error;
        },
      );
      // the upgrade's backfill goes through folders.rebuild (the backend's runner: a slice a turn, what it touched
      // published), a batch of messages at a time once no folder job is left (Codex R17)
      if (foldersPending) store.backfill = { scan: null, done: false, pending: null };
      store.bodyCleanup = store.loaded.then(() => store.cleanupBodies());
      void store.bodyCleanup.catch(() => {});
      if (o.signal?.aborted) { await store.close(); o.signal.throwIfAborted(); }
      return store;
    } catch (error) {
      idb.close();
      throw error instanceof PartialCommit ? error.original : error;
    }
  }

  static exists(factory: IDBFactory, name: string): Promise<boolean> {
    return idbExists(factory, name);
  }

  get isOpen(): boolean {
    return this.open && !this.unusable;
  }

  get name(): string {
    return this.o.name;
  }

  /** resolves once every table is in memory (messages load after open) */
  async whenLoaded(): Promise<void> {
    await this.loaded;
    await this.settled();
  }

  close(): Promise<void> {
    if (this.bodyClose) return this.bodyClose;
    if (!this.open) return Promise.resolve();
    this.exportLeases.clear();
    this.bodyClosing = true;
    return this.bodyClose = finishBodyClose([
      () => Promise.allSettled(this.bodyCommands),
      () => this.instant?.close(),
      () => this.bodyCleanup,
      () => this.bodyGarbage,
      () => this.loaded,
      // First-use calendar commands wait for these tables before joining the queue.
      () => this.calendarLoad,
      () => this.queue,
      () => { if (!this.unusable) return this.cleanupBodies(); },
      () => this.queue,
      () => { if (this.bodyCleanupFailure) throw this.bodyCleanupFailure.error; },
      () => { if (!this.unusable) this.idb.close(); this.open = false; },
    ]);
  }

  // ───────────────────────────── units of work ─────────────────────────────

  /** One at a time: commands, scans and feed slices never interleave with a command. `early` units touch only early tables. */
  private exclusive<V>(fn: () => Promise<V>, early = false): Promise<V> {
    // a unit that needs the late tables waits for them before queueing, so it never holds up early units
    const enqueue = () => {
      const run = this.queue.then(async () => {
        this.assertUsable();
        try {
          return await fn();
        } finally {
          // whatever the unit read ahead, the cache goes back within its budget
          this.evictBodies();
        }
      });
      this.queue = run.catch(() => {});
      return run;
    };
    return early ? enqueue() : this.loaded.then(enqueue);
  }

  /**
   * A store command: optional reads ahead (bodies), then the synchronous
   * unit, its search outbox batch, and one IndexedDB transaction. Resolves
   * after IndexedDB committed; if it fails, memory is put back.
   */
  private command<V>(fn: () => V, o: { prefetch?: () => Promise<void>; durability?: "strict" | "relaxed"; early?: boolean; check?: () => void; bodyTicket?: BodyTicket } = {}): Promise<V> {
    return this.exclusive(async () => {
      await o.prefetch?.();
      const epoch = this.bodyProtocol.ticket().epoch;
      let result: V;
      try { result = this.db.tx(() => { if (o.bodyTicket) this.bodyProtocol.validate(o.bodyTicket); o.check?.(); return fn(); }); }
      // an admission that expired before the unit ran is a refusal, as it is at persistence
      catch (error) { if (error instanceof CredentialAdmissionExpired) return false as V; throw error; }
      if ([...this.db.touched(BODY_FACT_TABLES).values()].some((keys) => keys.length)) this.db.tx(() => {
        const table = this.db.table("body_protocol"), row = table.get(1)!;
        table.update(row, { epoch: this.o.platform.uuid() });
      });
      const touched = this.db.touched(["messages", "message_bodies", "threads", "thread_categories"]);
      const messageIds = new Set<number>([...touched.get("messages")!, ...touched.get("message_bodies")!].map(Number));
      // a body held for an export is read again once its message is written (round 27 #3)
      if (this.exportLeases.size) for (const [k, l] of this.exportLeases) if (messageIds.has(l.id)) this.exportLeases.delete(k);
      // plan 419: a thread whose row changed only in what search holds none of (its newsletter fact) isn't search's news
      const quiet = this.db.onlyChanged("threads", touched.get("threads")!, SEARCH_QUIET_COLUMNS);
      const threadIds = new Set<number>([...touched.get("threads")!.filter((k) => !quiet.has(k)).map(Number), ...touched.get("thread_categories")!.map((k) => (JSON.parse(k as string) as number[])[0]!)]);
      if (messageIds.size || threadIds.size) this.db.tx(() => appendOutbox(this.c, [...messageIds].sort((a, b) => a - b), [...threadIds].sort((a, b) => a - b), Date.now()));
      const commit = this.db.takeCommit();
      if (commit) {
        let release!: () => void;
        this.inflight = new Promise<void>((resolve) => { release = resolve; });
        try {
          await persist(this.idb, commit, o.durability ?? "strict", this.o.platform, o.check, epoch);
          this.db.confirm();
        } catch (error) {
          if (error instanceof PartialCommit || error instanceof UncertainWriteError) {
            this.unusable = true;
            this.idb.close();
            throw error instanceof PartialCommit ? error.original : error;
          }
          this.db.revert();
          if (error instanceof BodyEpochChanged && error.durable) {
            this.unusable = true; this.idb.close();
            throw new RpcError("STALE", L("errors.mail.processingBusy"), { reason: "revision" });
          }
          if (error instanceof CredentialAdmissionExpired) return false as V;
          throw error;
        } finally {
          this.inflight = null;
          release();
        }
        if (messageIds.size || threadIds.size) this.instant?.notify();
      }
      this.evictBodies();
      return result;
    }, o.early);
  }

  /** Reads see only committed state: they wait for the command whose transaction is in flight. */
  private async settled(): Promise<void> {
    while (this.inflight) await this.inflight.catch(() => {});
    this.assertUsable();
  }

  private assertUsable(): void {
    if (!this.open || this.unusable) throw new IdbStoreClosed();
  }

  /** `early`: reads only early tables (answers while messages load) */
  private async read<V>(fn: () => V, early = false): Promise<V> {
    if (!early) await this.loaded;
    for (;;) {
      await this.settled();
      if (this.inflight) continue;
      this.assertUsable();
      return fn();
    }
  }

  private early<V>(fn: () => V): Promise<V> {
    return this.read(fn, true);
  }

  private evictBodies(): void {
    if (this.seeding || this.db.inTransaction) return;
    const parts = this.db.table("body_parts");
    parts.evict([...parts.rows.keys()]); parts.absent.clear();
    const chunks = this.db.table("attachment_bytes");
    chunks.evict([...chunks.rows.keys()]);
    // No pending undo remains here; cold-delete keys need not outlive their committed unit.
    chunks.absent.clear();
    const detail = this.db.table("recipient_receipt_parts");
    detail.evict([...detail.rows.keys()]);
    detail.absent.clear();
    const wire = this.db.table("send_copy_bytes");
    wire.evict([...wire.rows.keys()]);
    wire.absent.clear();
    // plan 320's substrate review, G9: the records sync's values are read for a read and let go after it
    const values = this.db.table(SYNC_VALUES);
    values.evict([...values.rows.keys()]);
    values.absent.clear();
    const bodies = this.db.table<R>("message_bodies");
    let { count, bytes } = this.bodyCache();
    if (count <= BODY_CACHE && bytes <= BODY_CACHE_BYTES) return;
    // oldest first (insertion order)
    const keys: Key[] = [];
    for (const [k, r] of bodies.rows) {
      if (count <= BODY_CACHE && bytes <= BODY_CACHE_BYTES) break;
      keys.push(k);
      count--;
      bytes -= bodyBytes(r);
    }
    bodies.evict(keys);
  }

  /** what the body cache holds (bytes as UTF-16) and may hold */
  bodyCache(): { count: number; bytes: number; budgetBytes: number } {
    let bytes = 0;
    const bodies = this.db.table<R>("message_bodies");
    for (const r of bodies.rows.values()) bytes += bodyBytes(r);
    return { count: bodies.size, bytes, budgetBytes: BODY_CACHE_BYTES };
  }

  private searchMessageDoc(id: number): SearchMessageDoc {
    const body = this.c.body(id);
    return { ...messageDoc(T(this.c, "messages").get(id)!, body?.body_text ?? null), ...(body?.capture_id ? this.c.bodyProjection!(body.capture_id) : {}) };
  }

  private bodyPartSource(capture: string, field: number): BodyPartSource {
    const row = T(this.c, "body_captures").get(capture);
    if (!row?.ready) throw new Error("Body source changed before it was read");
    const release = this.bodyProtocol.retain(capture);
    const expected = field === 0 ? row.text_parts : field === 1 ? row.html_parts : row.token_parts;
    return { close: release, read: async (after) => {
      if (expected == null || after + 1 >= expected) return null;
      const table = this.db.table("body_parts"), key = JSON.stringify([capture, field, after + 1]);
      await readLazy(this.idb, table, [key]);
      const part = table.get(capture, field, after + 1);
      table.evict([key]); table.absent.delete(key);
      if (!part) throw new Error("Incomplete body parts");
      await this.o.platform.yield();
      return { ordinal: after + 1, value: part.value as Uint8Array };
    } };
  }

  private async stageBody<M extends Pick<IncomingMessage, "accountId" | "bodyText" | "bodyHtml" | "snippet" | "preparedBodyTokens" | "bodyParts"> & { subject?: string; inReplyTo?: string | null; references?: readonly string[] }>(message: M, check?: () => void): Promise<M & Pick<IncomingMessage, "bodyCapture">> {
    validateBodyInput(message);
    if (!message.bodyParts && Math.max(message.bodyText?.length ?? 0, message.bodyHtml?.length ?? 0) <= BODY_PART_UNITS) return message;
    const id = this.o.platform.uuid();
    check?.();
    this.bodyStages.set(id, this.bodyProtocol.retain(id));
    let tokenCount = 0; const acknowledged = [0, 0, 0];
    try {
    await this.command(() => T(this.c, "body_captures").insert({ id, account_id: message.accountId, message_id: null, text_parts: bodyPartCount(message.bodyText, message.bodyParts?.text), html_parts: bodyPartCount(message.bodyHtml, message.bodyParts?.html), token_parts: 0, ready: 0 }), { check });
      for await (const part of bodyPartWrites(message.bodyText, message.bodyHtml, message.preparedBodyTokens ?? (message.bodyParts?.text || (message.bodyText && message.bodyText.length > BODY_PART_UNITS) ? prepareBodyTokens(message.bodyParts?.text ?? message.bodyText!, this.o.platform.yield, this.o.platform.bodyPreparation ?? browserBodyPreparationFactory, check) : iterateBodyTokens(message.bodyText ?? "")), message.bodyParts)) {
        await this.command(() => { check?.(); T(this.c, "body_parts").insert({ capture_id: id, ...part }); }, { check });
        if (part.ordinal !== acknowledged[part.field]!) throw new Error("Body acknowledgement is not contiguous");
        acknowledged[part.field]!++;
        if (part.field === 2) tokenCount = part.ordinal + 1;
        await this.o.platform.yield();
      }
      if (acknowledged[0] !== (bodyPartCount(message.bodyText, message.bodyParts?.text) ?? 0) || acknowledged[1] !== (bodyPartCount(message.bodyHtml, message.bodyParts?.html) ?? 0)) throw new Error("Body acknowledgements are incomplete");
      await this.command(() => { check?.(); const row = T(this.c, "body_captures").get(id)!; T(this.c, "body_captures").update(row, { token_parts: tokenCount, ready: 1 }); }, { check });
      return { ...message, bodyText: null, bodyHtml: null, bodyParts: undefined, preparedBodyTokens: undefined, bodyCapture: { id, preview: bodyPreview(message.bodyText, message.bodyParts), snippet: await prepareBodySnippet(message.snippet || message.bodyText, this.o.platform.yield, message.snippet ? undefined : message.bodyParts?.text), tail: "", ...(message.subject !== undefined ? { code: bodyCode(codeSubject(message.subject, message), message.bodyText, message.bodyParts?.text) } : {}) } };
    } catch (error) { if (this.isOpen && !this.unusable) await this.finishBodyStage(id); throw error; }
  }

  private async finishBodyStage(id: string): Promise<void> {
    this.bodyStages.get(id)?.();
    this.bodyStages.delete(id);
    await this.discardBody(id);
    await this.cleanupBodies();
  }

  private async cleanupBodies(): Promise<void> {
    await this.loaded;
    const candidates = bodyOwnership(this.db).candidates();
    let remaining = bodyOwnership(this.db).count();
    for (const id of candidates) {
      if (remaining-- === 0) break;
      try { await this.discardBody(id); }
      catch (error) { if (this.unusable && error instanceof IdbStoreClosed) return; throw error; }
      await this.o.platform.yield();
    }
  }

  private async discardBody(id: string): Promise<void> {
    while (this.open && !this.unusable) {
      if (this.bodyProtocol.held(id)) return;
      const capture = await this.read(() => T(this.c, "body_captures").get(id));
      if (!capture) return;
      if (await this.read(() => T(this.c, "body_heads").by("capture", id).length > 0)) return;
      const tx = this.idb.transaction("body_parts", "readonly");
      const keys = await new Promise<IDBValidKey[]>((resolve, reject) => { const request = tx.objectStore("body_parts").getAllKeys(IDBKeyRange.bound([id], [id, 3]), 16); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
      const ticket = this.bodyProtocol.ticket();
      let removed: boolean, releaseReclaim: (() => void) | undefined;
      try { removed = await this.command(() => {
        if (this.bodyProtocol.held(id) || !T(this.c, "body_captures").get(id) || T(this.c, "body_heads").by("capture", id).length) return false;
        releaseReclaim = this.bodyProtocol.claimReclaim(id);
        if (!keys.length) T(this.c, "body_captures").delete(id);
        else for (const key of keys) T(this.c, "body_parts").delete(...key as (string | number)[]);
        return true;
      }, { bodyTicket: ticket, check: () => { if (this.bodyProtocol.held(id)) throw new BodyEpochChanged(); } });
      } catch (error) { if (error instanceof BodyEpochChanged) return; throw error; }
      finally { releaseReclaim?.(); }
      if (!removed || !keys.length) return;
      await this.o.platform.yield();
    }
  }

  private ruleTests(rules: readonly import("@terno/core").FilterRule[]): BodyTest[] {
    return rules.flatMap((rule) => rule.conditions.flatMap((c) => c.field === "body" ? [{ op: c.op, value: c.value }] : c.field === "text" ? [{ op: "contains" as const, value: c.value }] : []));
  }
  private async prepareBodyTests(tests: readonly BodyTest[], ids?: readonly number[], onlyCaptures?: readonly string[], cache: BodyTestResults = new Map(), ticket = this.bodyProtocol.ticket()): Promise<BodyTestResults> {
    const results: BodyTestResults = new Map();
    this.preparedTickets.set(results, ticket);
    if (!tests.length) return results;
    const captures = onlyCaptures ? new Set(onlyCaptures) : ids ? new Set(ids.flatMap((id) => { const body = this.c.body(id); return body?.capture_id ? [body.capture_id] : []; })) : new Set([...T(this.c, "body_captures").all()].filter((r) => r.ready).map((r) => String(r.id)));
    for (const id of captures) {
      const matches = cache.get(id) ?? new Map<string, boolean>(); results.set(id, matches); cache.set(id, matches);
      for (const test of tests) { const key = bodyTestKey(test.op, test.value, test.prefix); if (!matches.has(key)) matches.set(key, await matchBodyParts(this.bodyPartSource(id, 2), test.op, test.value, test.prefix)); }
    }
    return results;
  }
  private preparedBodyTest(results: BodyTestResults, id: string, op: TextOp, value: string, prefix = false): boolean {
    const result = results.get(id)?.get(bodyTestKey(op, value, prefix));
    if (result === undefined) throw new Error("Body match was not prepared at this content revision");
    return result;
  }
  private withBodyTests<V>(results: BodyTestResults, work: () => V): V {
    return this.db.tx(() => {
    const ticket = this.preparedTickets.get(results); if (ticket) this.bodyProtocol.validate(ticket);
    const prior = this.c.bodyTest;
    this.c.bodyTest = (id, op, value, prefix) => this.preparedBodyTest(results, id, op, value, prefix);
    try { return work(); } finally { this.c.bodyTest = prior; }
    });
  }

  private readBodies(ids: Iterable<number>): Promise<void> {
    return readLazy(this.idb, this.db.table("message_bodies"), [...ids]);
  }

  /** the roots' bodies, for anything that derives categorization features */
  private prefetchRoots(threadIds: Iterable<number>): Promise<void> {
    return this.readBodies(rootRefs(this.c, threadIds).map((r) => r.messageId));
  }

  // ───────────────────────────── autocomplete (plan 18) ─────────────────────────────

  /** Headers from the in-memory rows, sent text through the lazy bodies (32 per exclusive unit, so commands interleave). */
  readonly autocomplete: AutocompleteSource;

  private autocompleteSource(): AutocompleteSource {
    const source: AutocompleteSource = {
      snapshotBase: this.o.platform.files ? `/${this.o.name}.idb` : null,
      identity: `idb-${SEARCH_SCHEMA}`,
      head: async () => this.early(() => this.revision()),
      changes: async (after, through, maxCommits) => {
        const ids = await this.read(() => {
          const repairSeq = getSetting<number>(this.c, "contacts_repair_seq", 0);
          if (repairSeq > after.seq && repairSeq <= through.seq) throw new RevisionError("gap", "sender address repaired");
          return searchChangeIds(this.c, after, through, maxCommits);
        });
        const out: ContactBatch[] = [];
        for (const b of ids) {
          const messages: ContactMessage[] = [];
          const removed: number[] = [];
          const spamSenders = new Set<string>();
          for (let i = 0; i < Math.max(b.messageIds.length, b.threadIds.length); i += SLICE) {
            const mIds = b.messageIds.slice(i, i + SLICE);
            const tIds = b.threadIds.slice(i, i + SLICE);
            await this.read(() => {
              const rows = this.db.table<R>("messages");
              for (const id of mIds) {
                const m = rows.get(id);
                if (m) messages.push(contactOf(m));
                else removed.push(id);
              }
              const threads = this.db.table<R>("threads");
              for (const t of tIds) {
                if (threads.get(t)?.in_spam !== 1) continue;
                for (const m of rows.by("fk_thread_id", t)) if (m.is_sent !== 1) spamSenders.add(m.from_email as string);
              }
            });
            await this.o.platform.yield();
          }
          out.push({ from: b.from, to: b.to, messages, removed, spamSenders: [...spamSenders] });
        }
        return out;
      },
      beginBuild: async () => {
        const { from, lease, messageIds } = await this.exclusive(async () => {
          const from = this.revision();
          const row: R = { id: undefined, from_seq: from.seq, created_at: Date.now() };
          this.db.tx(() => this.db.table("search_leases").insert(row));
          this.db.takeCommit();
          this.db.confirm();
          return { from, lease: row.id as number, messageIds: Int32Array.from(this.db.table("messages").rows.keys() as Iterable<number>).sort() };
        });
        const page = (at: number) =>
          this.read(() => {
            const rows = this.db.table<R>("messages");
            const docs: ContactMessage[] = [];
            const end = Math.min(messageIds.length, at + SLICE);
            for (let i = at; i < end; i++) {
              const m = rows.get(messageIds[i]!);
              if (m) docs.push(contactOf(m));
            }
            return { docs, next: end };
          });
        const release = async () => {
          if (!this.open) return;
          await this.exclusive(async () => {
            this.db.tx(() => this.db.table("search_leases").delete(lease));
            this.db.takeCommit();
            this.db.confirm();
          });
        };
        return {
          from,
          async *messages() {
            for (let at = 0; at < messageIds.length; ) {
              const p = await page(at);
              at = p.next;
              if (p.docs.length) yield p.docs;
            }
          },
          release,
        };
      },
      sentTexts: async (ids) => {
        const out: SentText[] = [];
        // 8 bodies per exclusive unit: commands interleave between units, and what stays is cut to 64 KB each
        for (let i = 0; i < ids.length; i += 8) {
          const chunk = ids.slice(i, i + 8);
          out.push(
            ...(await this.exclusive(async () => {
              const rows = this.db.table<R>("messages");
              const learnable = chunk.filter((id) => {
                const m = rows.get(id);
                return m !== undefined && isLearnable(m);
              });
              await this.readBodies(learnable);
              const texts: SentText[] = [];
              for (const id of learnable) {
                const stored = this.c.body(id);
                const body = stored?.capture_id ? await bodyPrefix(this.bodyPartSource(stored.capture_id, 0), SENT_TEXT_MAX) : stored?.body_text;
                if (body) texts.push(sentOf(rows.get(id)!, body));
              }
              return texts;
            })),
          );
        }
        return out;
      },
    };
    return { ...source, sentTexts: (...args) => this.bodyCommand(() => source.sentTexts(...args)) };
  }

  // ───────────────────────────── search ─────────────────────────────

  private revision(): Revision {
    return searchHead(this.c);
  }

  readonly feed: SearchFeed = {
    head: async () => this.early(() => this.revision()),
    changes: async (after, through, maxCommits) => {
      const ids = await this.read(() => searchChangeIds(this.c, after, through, maxCommits));
      const batches: IndexBatch[] = [];
      let pending: IndexChange[] = [];
      try {
      for (const b of ids) {
        const changes: IndexChange[] = pending = [];
        for (let m = 0, t = 0; m < Math.max(1, b.messageIds.length) || t < b.threadIds.length; m += SLICE, t += SLICE) {
          const mIds = b.messageIds.slice(m, m + SLICE);
          const tIds = b.threadIds.slice(t, t + SLICE);
          if (!mIds.length && !tIds.length) break;
          // each slice is the newest committed state when read, never older than its batch (replay converges)
          changes.push(
            ...(await this.exclusive(async () => {
              await this.readBodies(mIds);
              return materializeChanges(this.c, mIds, tIds);
            })),
          );
        }
        batches.push({ from: b.from, to: b.to, changes });
        pending = [];
      }
      return batches;
      } catch (error) {
        await releaseIndexBodies(batches, this.o.platform.yield);
        await releaseBodyChanges(pending, this.o.platform.yield);
        throw error;
      }
    },
    beginBuild: async () => {
      const { from, lease, messageIds, threadIds } = await this.exclusive(async () => {
        const from = this.revision();
        const row: R = { id: undefined, from_seq: from.seq, created_at: Date.now() };
        this.db.tx(() => this.db.table("search_leases").insert(row));
        this.db.takeCommit();
        this.db.confirm();
        const sorted = (t: string) => Int32Array.from(this.db.table(t).rows.keys() as Iterable<number>).sort();
        return { from, lease: row.id as number, messageIds: [...sorted("messages")], threadIds: [...sorted("threads")] };
      });
      // the ids as of the lease, in order, once: rows written later come through the replay of (from, head]
      const page = async <D,>(table: string, ids: number[], at: number, read: (id: number) => D | null, before?: (ids: number[]) => Promise<void>) =>
        this.exclusive(async () => {
          const slice = ids.slice(at, at + SLICE);
          await before?.(slice);
          const docs: D[] = [];
          for (const id of slice) {
            const d = this.db.table<R>(table).has(id) ? read(id) : null;
            if (d) docs.push(d);
          }
          return { docs, next: at + slice.length };
        });
      const messagesAt = (at: number) =>
        page<SearchMessageDoc>("messages", messageIds, at, (id) => this.searchMessageDoc(id), (slice) => this.readBodies(slice));
      const threadsAt = (at: number) => page<SearchThreadDoc>("threads", threadIds, at, (id) => threadDoc(this.c, this.db.table<R>("threads").get(id)!));
      const held = new Set<readonly SearchMessageDoc[]>();
      const release = async () => {
        for (const page of held) await releaseMessageBodies(page, this.o.platform.yield);
        held.clear();
        if (!this.open) return;
        await this.exclusive(async () => {
          this.db.tx(() => this.db.table("search_leases").delete(lease));
          this.db.takeCommit();
          this.db.confirm();
        });
      };
      const build: SearchBuild = {
        from,
        async *messages() {
          for (let at = 0; at < messageIds.length; ) {
            const p = await messagesAt(at);
            at = p.next;
            if (p.docs.length) {
              held.add(p.docs);
              try { yield p.docs; } finally { if (messageBodiesReleased(p.docs)) held.delete(p.docs); }
            }
          }
        },
        async *threads() {
          for (let at = 0; at < threadIds.length; ) {
            const p = await threadsAt(at);
            at = p.next;
            if (p.docs.length) yield p.docs;
          }
        },
        release,
      };
      return build;
    },
  };

  /**
   * The exact scan, as one exclusive unit so no write lands between the
   * revision it answers at and its result. Bodies are read in slices only
   * when a term needs them.
   */
  private async scan<X>(req: SearchRequest, finish: (ids: number[], revision: Revision) => X, extra?: (t: R) => boolean, limit = req.limit + 1, signal?: { readonly aborted: boolean }): Promise<X> {
    for (let attempt = 0; ; attempt++) {
      // writes kept landing under two passes: the third holds the queue (still yielding to the event loop between slices)
      const out = await this.scanPass(req, finish, extra, limit, attempt >= 2, signal);
      if (out.done) return out.value;
    }
  }

  /**
   * One pass of the exact scan in time slices. Each slice is its own unit
   * (commands run between them) and checks that the revision it started at
   * still holds; the result is read in a final unit at that revision, or the
   * pass reports it must start over.
   */
  private async scanPass<X>(req: SearchRequest, finish: (ids: number[], revision: Revision) => X, extra: ((t: R) => boolean) | undefined, limit: number, hold: boolean, signal?: { readonly aborted: boolean }): Promise<{ done: true; value: X } | { done: false }> {
    const pass = async (unit: <V>(f: () => Promise<V>) => Promise<V>): Promise<{ done: true; value: X } | { done: false }> => {
      const messages = this.db.table<R>("messages");
      const start = await unit(async () => {
        const revision = this.revision();
        checkCursor(req, revision);
        return { revision, plan: planScan(this.c, req.search), ids: [...messages.rows.keys()] as number[] };
      });
      const { plan, ids, revision } = start;
      const matched = plan.messageLevel ? new Set<number>() : null;
      const excluded = new Set<number>();
      for (let i = 0; i < ids.length && !plan.impossible; ) {
        if (signal?.aborted) throw new SearchCancelledError();
        const current = await unit(async () => {
          if (!sameRevision(this.revision(), revision)) return false;
          const sliceStarted = performance.now();
          while (i < ids.length && performance.now() - sliceStarted < SCAN_SLICE_MS) {
            const chunk = ids.slice(i, i + SCAN_CHUNK);
            if (plan.needsBodies) await this.readBodies(chunk);
            const prepared = plan.needsBodies ? await this.prepareBodyTests(searchTerms(req.search.query).filter((t) => t.field === "text").map((t) => ({ op: "contains" as const, value: t.value, prefix: t.prefix })), chunk) : new Map();
            for (const id of chunk) {
              const m = messages.get(id);
              if (!m) continue;
              let cols: ReturnType<typeof columnsOf> | null = null;
              const columns = () => {
                if (cols) return cols;
                const body = plan.needsBodies ? this.c.body(id) : null;
                cols = columnsOf(m, body?.body_text ?? null);
                if (body?.capture_id) cols.bodyTest = (value, prefix) => this.preparedBodyTest(prepared, body.capture_id!, "contains", value, prefix);
                return cols;
              };
              if (matched) {
                if (!matched.has(m.thread_id) && plan.messageOk(m, columns)) matched.add(m.thread_id);
              } else if (!excluded.has(m.thread_id) && plan.excludes(m, columns)) excluded.add(m.thread_id);
            }
            i += chunk.length;
          }
          return true;
        });
        if (!current) return { done: false };
        if (hold) this.evictBodies();
        await this.o.platform.yield();
      }
      return unit(async () => {
        if (!sameRevision(this.revision(), revision)) return { done: false } as const;
        return { done: true, value: finish(plan.impossible ? [] : scanPage(this.c, plan, matched, excluded, req.cursor, limit, extra), revision) } as const;
      });
    };
    return hold ? this.exclusive(() => pass((f) => f())) : pass((f) => this.exclusive(f));
  }

  private async searchPage(req: SearchRequest, signal?: { readonly aborted: boolean }): Promise<StoreSearchPage> {
    // the index answers from early tables (threads, memberships); a scan or the pending-body count waits for messages
    const initial = await this.early(() => {
      const revision = this.revision();
      const ram = instantCovers(req.search) ? this.instant?.at(revision) : null;
      if (!ram) return { revision, page: null };
      const ids = ram.search(req, revision);
      return { revision, page: { items: summariesInOrder(this.c, ids.threadIds), nextCursor: ids.nextCursor, strategy: ids.strategy } };
    });
    let revision = initial.revision;
    let page: { items: ThreadSummary[]; nextCursor: SearchCursor | null; strategy: string };
    if (initial.page) {
      page = initial.page;
    } else {
      const threads = T(this.c, "threads");
      // the page is read in the scan's last unit, at the revision the scan answered for
      const scanned = await this.scan(req, (ids, at) => {
        const p = pageOf(ids, req, at, (id) => threads.get(id)!);
        return { at, items: summariesInOrder(this.c, p.threadIds), nextCursor: p.nextCursor };
      }, undefined, req.limit + 1, signal);
      revision = scanned.at;
      page = { items: scanned.items, nextCursor: scanned.nextCursor, strategy: "scan" };
    }
    const pendingBodies = await this.read(() => {
      const messages = T(this.c, "messages");
      return Math.min(PENDING_BODIES_CAP, messages.count("body_state", "none") + messages.count("body_state", "partial"));
    });
    return { items: page.items, nextCursor: page.nextCursor, revision, strategy: page.strategy, complete: true, pendingBodies };
  }

  /**
   * Plan 565: batched newest-thread `lastDate` per email (`place: "all"`), resolving scope once
   * inside `early` with no `summariesInOrder` and no `pendingBodies`. Uses InstantSearch when
   * current at the revision (rechecking between scans if it catches up), and restarts cleanly
   * (up to 2 times) if a concurrent write changes the revision mid-batch.
   */
  private async lastDatesByEmail(emails: readonly string[], o: { accountIds?: readonly number[]; now: number }): Promise<Record<string, number>> {
    const unique = [...new Set(emails)];
    if (!unique.length) return {};
    const MAX_RESTARTS = 2;

    for (let attempt = 0; ; attempt++) {
      const out: Record<string, number> = {};
      const setDate = (email: string, date: number) => {
        Object.defineProperty(out, email, { value: date, enumerable: true, writable: true, configurable: true });
      };
      let answered = 0;
      const initial = await this.early(() => {
        const lookup = {
          accounts: [...T(this.c, "accounts").all()].map((a) => ({ id: a.id as number, email: a.email as string, display_name: a.display_name as string })),
          categories: [...T(this.c, "categories").all()].map((x) => ({ id: x.id as number, name: x.name as string })),
        };
        const revision = this.revision();
        const ram = this.instant?.at(revision) ?? null;
        const fallback: { email: string; search: ResolvedSearch }[] = [];
        for (const email of unique) {
          const search = resolveSearch(parseSearch(email, o.now), email, { place: "all", accountIds: o.accountIds }, lookup);
          if (search.impossible) continue;
          if (ram && instantCovers(search)) {
            const ids = ram.search({ search, limit: 1 }, revision);
            if (ids.threadIds.length > 0) {
              const date = ram.lastDate(ids.threadIds[0]!);
              if (date !== undefined) setDate(email, date);
            }
            answered++;
          } else {
            fallback.push({ email, search });
          }
        }
        return { revision, fallback };
      });

      let batchRev = initial.revision;
      let remaining = initial.fallback;
      let scannedOne = false;
      let restart = false;

      while (remaining.length > 0) {
        const entry = remaining[0]!;
        // If InstantSearch caught up during an earlier scan, drain all remaining covered entries from RAM in one early read.
        if (scannedOne && this.instant && instantCovers(entry.search)) {
          const drained = await this.early(() => {
            const rev = this.revision();
            const ram = this.instant?.at(rev) ?? null;
            if (!ram) return null;
            if (answered > 0 && !sameRevision(rev, batchRev) && attempt < MAX_RESTARTS) return { restart: true as const, rev, left: remaining };
            const left: { email: string; search: ResolvedSearch }[] = [];
            for (const item of remaining) {
              if (instantCovers(item.search)) {
                const ids = ram.search({ search: item.search, limit: 1 }, rev);
                if (ids.threadIds.length > 0) {
                  const date = ram.lastDate(ids.threadIds[0]!);
                  if (date !== undefined) setDate(item.email, date);
                }
                answered++;
              } else {
                left.push(item);
              }
            }
            return { restart: false as const, rev, left };
          });
          if (drained) {
            if (drained.restart) {
              restart = true;
              break;
            }
            batchRev = drained.rev;
            remaining = drained.left;
            continue;
          }
        }

        remaining = remaining.slice(1);
        // scanPage returns at most limit + 1 threads: limit 0 stops the final thread walk after the single newest match.
        const scanned = await this.scan(
          { search: entry.search, limit: 1 },
          (ids, at) => ({ at, date: ids.length ? (T(this.c, "threads").get(ids[0]!)?.last_date as number | undefined) : undefined }),
          undefined,
          0,
        );
        scannedOne = true;
        if (answered > 0 && !sameRevision(scanned.at, batchRev) && attempt < MAX_RESTARTS) {
          restart = true;
          break;
        }
        batchRev = scanned.at;
        if (scanned.date !== undefined) setDate(entry.email, scanned.date);
        answered++;
      }

      if (!restart) return out;
    }
  }

  private resolve(p: { query: string; accountId?: number; accountIds?: readonly number[]; categoryId?: number; threadAttachments?: boolean; threadFilter?: ThreadFilter; now?: number; place?: SearchView }) {
    const lookup = {
      accounts: [...T(this.c, "accounts").all()].map((a) => ({ id: a.id as number, email: a.email as string, display_name: a.display_name as string })),
      categories: [...T(this.c, "categories").all()].map((x) => ({ id: x.id as number, name: x.name as string })),
    };
    return resolveSearch(parseSearch(p.query, p.now), p.query, p, lookup);
  }

  // ───────────────────────────── threads ─────────────────────────────

  readonly threads: MailStore["threads"] = {
    list: (p) => this.early(() => listThreads(this.c, p)),
    scopeIds: (p) => this.early(() => scopeThreadIds(this.c, p)),
    scopeCount: (p) => this.early(() => scopeThreadIds(this.c, p).length),
    summaries: (ids) => this.early(() => summariesInOrder(this.c, ids)),
    get: async (id, options) => this.bodyCommand(async () => {
      await this.settled();
      // exclusive: no command can add a message (or evict a body) between reading the bodies and the thread
      return this.exclusive(async () => {
        await this.readBodies(T(this.c, "messages").by("fk_thread_id", id).map((m) => m.id as number));
        const thread = getThread(this.c, id);
        if (!thread) return null;
        for (const message of thread.messages) {
          const body = this.c.body(message.id);
          if (body?.capture_id) {
            const capture = T(this.c, "body_captures").get(body.capture_id)!;
            if (options?.bodyFormat === "parts") { message.bodyReference = { version: body.capture_id, textParts: capture.text_parts, htmlParts: capture.html_parts }; continue; }
            message.bodyText = capture.text_parts === null ? null : await assembleBody(this.bodyPartSource(body.capture_id, 0));
            message.bodyHtml = capture.html_parts === null ? null : await assembleBody(this.bodyPartSource(body.capture_id, 1));
          }
        }
        return { ...thread, categorization: { auto: autoReasons(this.c, id), suggestions: pendingSuggestions(this.c, { threadId: id, limit: 5 }) } };
      });
    }),
    unsubscribeSource: async (id) => this.bodyCommand(async () => {
      await this.settled();
      return this.exclusive(async () => {
        const pick = unsubscribeCandidate(this.c, id);
        if (!pick) return null;
        // only without the header: that one message's body, never the thread's
        if (!pick.unsubscribe) await this.readBodies([pick.row.id]);
        const body = pick.unsubscribe ? undefined : T(this.c, "message_bodies").get(pick.row.id);
        return {
          messageId: pick.row.id,
          accountId: pick.row.account_id,
          fromName: pick.row.from_name,
          fromEmail: pick.row.from_email,
          unsubscribe: pick.unsubscribe,
          bodyHtml: body?.capture_id ? (T(this.c, "body_captures").get(body.capture_id)!.html_parts === null ? null : await unsubscribeBodyParts(this.bodyPartSource(String(body.capture_id), 1), true)) : (body?.body_html as string | null | undefined) ?? null,
          bodyText: body?.capture_id ? (T(this.c, "body_captures").get(body.capture_id)!.text_parts === null ? null : await unsubscribeBodyParts(this.bodyPartSource(String(body.capture_id), 0), false)) : (body?.body_text as string | null | undefined) ?? null,
        };
      });
    }),
    bodyPart: async (input) => this.bodyCommand(() => this.exclusive(async () => {
      const message = T(this.c, "messages").get(input.messageId);
      if (!message || message.account_id !== input.accountId) throw new RpcError("STALE", L("errors.originalGone"));
      await this.readBodies([input.messageId]);
      if (this.c.body(input.messageId)?.capture_id !== input.version) throw new RpcError("STALE", L("errors.originalGone"));
      const source = this.bodyPartSource(input.version, input.field === "text" ? 0 : 1);
      try {
        const part = await source.read(input.ordinal - 1);
        if (!part) throw new RpcError("STALE", L("errors.originalGone"));
        return decodeBodyPart(part.value);
      } finally { source.close?.(); }
    })),
    counts: (now, accounts) => this.early(() => getCounts(this.c, now, accounts)),
    inboxPartCounts: (s) => this.early(() => inboxPartCounts(this.c, s)),
    newsletterSenders: (ids) => this.read(() => newsletterSenders(this.c, ids)),
    search: (req) => this.bodyCommand(() => this.searchPage(req)),
    searchText: async (p) => this.bodyCommand(async () => {
      // resolving account:/category: reads early tables only
      const { search, cursor } = await this.early(() => {
        const search = this.resolve(p);
        const cursor = p.cursor ? { lastDate: p.cursor.lastDate, id: p.cursor.id, queryKey: p.cursor.queryKey ?? search.key, revision: p.cursor.revision ?? this.revision() } : undefined;
        return { search, cursor };
      });
      return this.searchPage({ search, cursor, limit: p.limit }, p.signal);
    }),
    lastDatesByEmail: (emails, o) => this.bodyCommand(() => this.lastDatesByEmail(emails, o)),
    act: ({ threadIds, action, signal, now }) =>
      this.command(() => {
        const flagBefore = flagEpochs(idbFlags(this.c));
        const ids = [...new Set(threadIds)];
        // plan 282: put-away conversations this may take out of the Inbox view
        const visible = ENDS_PLACEMENT.has(action) ? placedVisible(this.c, ids) : null;
        const r = applyThreadAction(this.c, ids, action);
        if (signal && r.threadIds.length) recordUserActions(this.c, r.threadIds, signal, now);
        // the user's own move out of the Inbox ends a placement; a move between places it was already out of keeps it
        if (visible?.size) endPlacements(this.c, r.threadIds.filter((t) => visible.has(t)));
        const opIds = this.queueActionOps(r, action, now);
        if (action !== "moveToInbox") return { threadIds: r.threadIds, opIds, before: r.before, ...flagReconciliation(idbFlags(this.c), flagBefore) };
        // plan 86: into the Inbox means out of Gmail's tabs too, in the same command and the same undo
        const u = untabThreads(this.c, ids);
        return { threadIds: [...new Set([...r.threadIds, ...u.threadIds])], opIds: [...opIds, ...this.queueActionOps(u, "toPrimary", now)], before: mergeBefore(r.before, u.before), ...flagReconciliation(idbFlags(this.c), flagBefore) };
      }),
    restore: ({ messages, now }) =>
      this.command(() => {
        const flagBefore = flagEpochs(idbFlags(this.c));
        const r = restoreMessages(this.c, messages);
        const opIds: string[] = [];
        const versions = new Map<number, number>();
        reaffirmSavedFlagIntent(idbFlags(this.c), messages, versions);
        for (const op of r.ops) {
          if (!versions.has(op.accountId) && idbFlags(this.c).clock(op.accountId)) versions.set(op.accountId, flagTick(idbFlags(this.c), op.accountId));
          const id = enqueueOp(this.c, { accountId: op.accountId, kind: op.kind, target: { messageIds: op.messageIds }, ...(op.payload && { payload: op.payload }) }, now, versions.get(op.accountId));
          if (id) opIds.push(id);
        }
        // plan 259: membership reads a folder op on its way: an Outlook message back in its folder shows there now
        if (r.ops.some((op) => isFolderOp(op.kind))) recomputeThreads(this.c, r.threadIds);
        return { threadIds: r.threadIds, opIds, ...flagReconciliation(idbFlags(this.c), flagBefore) };
      }),
    moveToFolder: (o) =>
      this.command(() => {
        const flagBefore = flagEpochs(idbFlags(this.c));
        const visible = placedVisible(this.c, o.threadIds);
        const r = moveThreadsToFolder(this.c, o);
        if (visible.size) endPlacements(this.c, r.threadIds.filter((t) => visible.has(t)));
        return { threadIds: r.threadIds, opIds: r.opIds, before: r.archived.before, moved: r.moved, kept: r.kept, leftInbox: r.archived.threadIds, ...flagReconciliation(idbFlags(this.c), flagBefore) };
      }),
    leaveFolder: (o) => this.command(() => leaveFolder(this.c, o)),
  };

  /** Plan 392 (SendCommand.readAnswered): inside queueSend's command. */
  private readAnswered(messageId: number, now: number): AnsweredRead {
    const flagBefore = flagEpochs(idbFlags(this.c));
    const ref = T(this.c, "messages").get(messageId);
    // the cutoff comes first: a later message never reaches the flag intents or a Gmail op (they take what they're given)
    const ids = ref ? T(this.c, "messages").by("fk_thread_id", ref.thread_id).filter((m) => !m.is_read && ((m.date as number) < (ref.date as number) || (m.date === ref.date && (m.id as number) <= messageId))).map((m) => m.id as number).sort((x, y) => x - y) : [];
    if (!ids.length) return { threadIds: [], opIds: [] };
    const r = applyMessageAction(this.c, ids, "markRead");
    return { threadIds: r.threadIds, opIds: this.queueActionOps(r, "markRead", now), ...flagReconciliation(idbFlags(this.c), flagBefore) };
  }

  private queueActionOps(result: ActionResult, action: ThreadAction, now: number): string[] {
    const ids: string[] = [];
    for (const target of result.targets) {
      const id = enqueueOp(this.c, { accountId: target.accountId, kind: action, target: { messageIds: target.messageIds } }, now);
      if (id) ids.push(id);
    }
    return ids;
  }

  /** Plan 282: a command's placement watch, only when it can place anything (an enabled rule on new mail, the engine filing on its own). */
  private placementWatch(applyFilters: boolean, classifier: ClassifierInput | null, threads: () => number[]): PlacementWatch | null {
    const rules = applyFilters && [...T(this.c, "filters").all()].some((f) => f.enabled === 1);
    if (!rules && classifier?.mode !== "auto") return null;
    return new PlacementWatch(this.c, threads());
  }

  private applyFiltersTo(messageIds: readonly number[], onlyBodyFilters: boolean, now: number, opIds: string[], folderMoves: FolderFilterMove[], watch: PlacementWatch | null = null, run: FilterRun | null = null): Set<number> {
    const touched = new Set<number>();
    if (messageIds.length === 0) return touched;
    const filters = listFilters(this.c).filter((f) => f.enabled && (!onlyBodyFilters || ruleAwaitsBody(f.rule)));
    // plan 128: what reached the Inbox, read before any filter acts: an archive (or another folder's) doesn't change who else moves
    const messages = T(this.c, "messages");
    const inbox = filters.some((f) => movesToFolder(f.rule)) ? new Set(messageIds.filter((id) => messages.get(id)?.in_inbox === 1)) : null;
    for (const filter of filters) {
      const found = findRuleMatches(this.c, filter.rule, now, messageIds).messageIds;
      const matched = sparesCorrespondents(filter) ? withoutCorrespondents(this.c, found) : found;
      if (matched.length === 0) continue;
      try {
        const moves: FolderFilterMove[] = [];
        // plan 321 §5: mail a syncing device's filter may not act on (not live) is filed, never claimed (as packages/db's)
        const quiet = run && filter.rule.actions.some(isMailboxAction) ? new Set(matched.filter((id) => !run.live(id))) : null;
        const claim = () => (quiet?.size ? [...claimFilterApplications(this.c, filter.id, matched.filter((id) => !quiet.has(id)), now), ...quiet] : claimFilterApplications(this.c, filter.id, matched, now));
        const changed = this.db.tx(() => this.runFilterActions(filter.rule.actions, claim(), now, opIds, moves, inbox, watch ? { watch, filter } : null, run ? { run, filter } : null));
        // only once its savepoint held: a later action failing leaves no move behind
        folderMoves.push(...moves);
        for (const id of changed) touched.add(id);
      } catch (error) {
        this.log("warn", `filter ${filter.id} (${filter.name}) failed`, error instanceof Error ? error.message : error);
      }
    }
    return touched;
  }

  private runFilterActions(actions: FilterAction[], messageIds: number[], now: number, opIds: string[], folderMoves: FolderFilterMove[], inbox: ReadonlySet<number> | null, placing: { watch: PlacementWatch; filter: Filter } | null = null, synced: { run: FilterRun; filter: Filter } | null = null): Set<number> {
    const touched = new Set<number>();
    if (messageIds.length === 0) return touched;
    const messages = T(this.c, "messages");
    // plan 321 §5: on a syncing device the mailbox actions run on live mail no device acted on yet, and say so
    const targets = synced && actions.some(isMailboxAction) ? this.mailboxTargets(synced.run, synced.filter, messageIds) : null;
    const acting = targets?.ids ?? messageIds;
    for (const action of actions) {
      // plan 116: a forward is decided after the commit, from what the mail is then (forwards.plan)
      if (action.type === "forward") continue;
      // plan 128: made last (flushFolderMoves), when the categories that keep a thread in the Inbox are all known
      if (action.type === "moveToFolder") {
        const ids = inbox ? acting.filter((id) => inbox.has(id)) : acting;
        if (ids.length) folderMoves.push({ accountId: action.accountId, folder: action.folder, messageIds: ids, ...(placing && { filter: placing.filter }), ...(targets && { done: ids.flatMap((id) => targets.keys.get(id) ?? []) }) });
        continue;
      }
      if (action.type === "addCategory") {
        if (!T(this.c, "categories").has(action.categoryId)) throw new Error(`category ${action.categoryId} doesn't exist`);
        const threads = [...new Set(messageIds.map((id) => messages.get(id)?.thread_id as number).filter((t) => t !== undefined))];
        const added = addToCategory(this.c, { categoryId: action.categoryId, threadIds: threads, addedBy: "filter", now }).added;
        // plan 282: only the conversations it actually filed
        if (placing) placing.watch.note(added, ruleNote(placing.filter, action, placing.watch.hidden()));
        for (const t of threads) touched.add(t);
      } else {
        if (!acting.length) continue;
        const result = applyMessageAction(this.c, acting, action.type);
        opIds.push(...this.queueActionOps(result, action.type, now));
        if (placing) placing.watch.note(result.threadIds, ruleNote(placing.filter, action, placing.watch.hidden()));
        for (const t of result.threadIds) touched.add(t);
      }
    }
    // the move's own once it holds (flushFolderMoves)
    if (targets && actions.some((a) => isMailboxAction(a) && a.type !== "moveToFolder")) for (const id of acting) {
      const k = targets.keys.get(id);
      if (k) synced!.run.done.push(k);
    }
    return touched;
  }

  /** plan 321 §5: of what a filter matched, what its mailbox actions run on (as packages/db's) */
  private mailboxTargets(run: FilterRun, filter: Filter, messageIds: readonly number[]): { ids: number[]; keys: Map<number, { key: string; holds: string }> } {
    const messages = T(this.c, "messages");
    const rows = messageIds.flatMap((id) => {
      const m = messages.get(id);
      return m ? [{ id, accountId: m.account_id as number, providerMsgId: (m.provider_msg_id as string | null) ?? null, rfcMessageId: (m.rfc_message_id as string | null) ?? null }] : [];
    });
    const mirror = T(this.c, "sync_local");
    return mailboxTargets(run, filter.syncId, rows, (key) => {
      const r = mirror.get(run.sync.acct, DONE_KIND, key);
      return !!r && r.deleted !== 1;
    });
  }

  /** plan 321 §5: live mail whose body hasn't come yet, while a body filter may act on it (as packages/db's) */
  private noteLive(inserted: readonly number[], now: number): void {
    if (!inserted.length || !listFilters(this.c).some((f) => f.enabled && ruleAwaitsBody(f.rule) && f.rule.actions.some(isMailboxAction))) return;
    const live = T(this.c, "filter_live");
    // a handful at most (live mail awaiting its body): a walk, no index
    for (const r of Array.from(live.all())) if ((r.at as number) < now - FORWARD_MAX_AGE_MS) live.deleteRow(r);
    const messages = T(this.c, "messages");
    for (const id of inserted) if (messages.get(id) && messages.get(id)!.body_state !== "full") live.put({ message_id: id, at: now });
  }

  /** plan 321 §5: of these messages whose body just came, those that came in live (their marks used up; as packages/db's) */
  private takeLive(messageIds: readonly number[]): Set<number> {
    const live = T(this.c, "filter_live");
    return new Set(messageIds.filter((id) => !!live.delete(id)));
  }

  /** plan 321 §5: the unit's done records, written with it */
  private writeDone(run: FilterRun | null): void {
    if (!run?.done.length) return;
    const change = run.sync.done(run.done);
    if (change) writeSyncChange(this.c, change);
  }

  /** Plan 128: the collected moves. One failing, or a folder that isn't there, stops only that one: the mail stays where it is, and ingest goes on. */
  private flushFolderMoves(moves: readonly FolderFilterMove[], now: number, opIds: string[], touched: Set<number>, watch: PlacementWatch | null = null, run: FilterRun | null = null): void {
    for (const { filter, ...move } of moves) {
      try {
        const r = this.db.tx(() => moveMessagesToFolder(this.c, { ...move, now }));
        if (!r) {
          this.log("warn", `filter move: folder not found on account ${move.accountId}`);
          continue;
        }
        opIds.push(...r.opIds);
        if (move.done?.length) run?.done.push(...move.done);
        // plan 282: a move that held
        if (watch && filter) watch.note(r.threadIds, ruleNote(filter, { type: "moveToFolder", accountId: move.accountId, folder: move.folder }, watch.hidden()));
        for (const t of r.threadIds) touched.add(t);
      } catch (error) {
        this.log("warn", `filter move failed on account ${move.accountId}`, error instanceof Error ? error.message : error);
      }
    }
  }

  private classify(classifier: ClassifierInput | null, inserted: readonly number[], bodyCompleted: readonly number[], now: number): ClassifyResult {
    if (!classifier) return NO_CLASSIFICATION;
    return classifyNewThreads(this.c, { inserted, bodyCompleted, now, mode: classifier.mode, model: classifier.model });
  }

  // ───────────────────────────── sync ─────────────────────────────

  readonly sync: MailStore["sync"] = {
    beginObservation: async (accountId, options) => {
      const repo = idbFlags(this.c);
      const check = () => { if (options.signal?.aborted) throw options.signal.reason ?? new Error("Flag observation cancelled."); };
      check();
      const clock = await this.command(() => startFlagObservation(repo, accountId, options.authoritativeFlags));
      if (!clock) return null;
      for (;;) {
        check();
        const current = await this.read(() => repo.clock(accountId));
        if (!current) throw new Error("Account no longer exists.");
        if (current.phase) break;
        await this.command(() => { try { check(); return initializeFlagStep(repo, accountId); } finally { repo.preparation = null; } }, { prefetch: async () => {
          const current = repo.clock(accountId);
          if (!current) throw new Error("Account no longer exists.");
          if (!current.phase) repo.preparation = await prepareIdbFlagPage(this.idb, repo, current);
        } });
        await this.o.platform.yield();
      }
      check();
      return this.command(() => {
        check();
        const current = repo.clock(accountId);
        if (!current) throw new Error("Account no longer exists.");
        return { accountId, protocolId: current.protocol_id, epoch: flagTick(repo, accountId) };
      });
    },
    ingest: async (batch, { applyFilters, now, classifier, observation, check, forwardEligible, newMail, liveSent, datedMail, owedMail, filterSync }) => this.bodyCommand(async () => {
      const callerCheck = check; check = () => { if (this.bodyClosing) throw new Error("The store is closing"); callerCheck?.(); };
      // plan 320 §4.7 item 6: a hidden join message never becomes a row
      batch = withoutJoinMessages(batch);
      await this.bodyCleanup;
      const staged: IncomingMessage[] = [];
      try {
      for (const m of batch) {
        const existing = !m.captureUnavailable && m.attachments?.length ? await this.read(() => findIngestMessage(this.c, m)) : undefined;
        staged.push(await this.stageBody(m.captureUnavailable || m.attachments === undefined ? m : { ...m, attachments: await stageAttachments(this, m.accountId, m.attachments, now, this.o.platform.yield, existing ? await this.attachments.current(m.accountId, { id: existing.id }) : []) }, check));
      }
      const cache: BodyTestResults = new Map();
      return await publishBody(async () => {
      const { tests, ticket } = await this.read(() => ({ tests: applyFilters ? this.ruleTests(listFilters(this.c).filter((f) => f.enabled).map((f) => f.rule)) : [], ticket: this.bodyProtocol.ticket(check) }));
      const prepared = await this.prepareBodyTests(tests, undefined, staged.flatMap((m) => m.bodyCapture ? [m.bodyCapture.id] : []), cache, ticket);
      return await this.command(
        () => this.withBodyTests(prepared, () => {
          check?.();
          const flagBefore = flagEpochs(idbFlags(this.c));
          for (const m of staged) completeCapture(idbCaptureStorage(this.c), m.accountId, m.repair);
          const result = ingestMessages(this.c, staged as IncomingMessage[], now, observation);
          // plan 116: live mail that may be forwarded, marked with its insertion (never later, by an upsert)
          if (forwardEligible) markEligible(this.c, result.inserted, now, receivedTimes(staged));
          // plan 131 revision 5: the same for the AI features, whether or not its text is here or a classifier is ready
          if (newMail) markNewMail(this.c, result.inserted, now, newMail);
        // plan 142: mail you sent from elsewhere ends the waits before it, and is read if the feature is on
        if (liveSent) followupLiveSent(this.c, result.inserted, now, liveSent.wanted, liveSent.since);
        // plan 204: received mail the dated reader wants, by the same rule as new mail's
        if (datedMail) markDatedMail(this.c, result.inserted, now, datedMail.since);
        // plan 280 (revision 1): as SQL's
        if (owedMail) markOwedMail(this.c, result.inserted, now, owedMail.since);
          const touched = new Set(result.touchedThreads);
          const opIds: string[] = [];
          const folderMoves: FolderFilterMove[] = [];
          // plan 282: what new mail's rules and the engine take out of the Inbox
          const messages = T(this.c, "messages");
          const watch = this.placementWatch(applyFilters, classifier, () => [...result.inserted, ...result.bodyCompleted].flatMap((id) => { const m = messages.get(id); return m ? [m.thread_id as number] : []; }));
          // plan 321 §5: a syncing device's filters act on live mail only (a first sync's and a backfill's file into categories)
          const run: FilterRun | null = filterSync ? { sync: filterSync, live: () => filterSync.live, done: [] } : null;
          // a body completed by an upsert acts as its message came in (as packages/db's)
          const liveBodies = this.takeLive(result.bodyCompleted);
          const bodyRun: FilterRun | null = run ? { ...run, live: (id) => liveBodies.has(id) } : null;
          if (applyFilters) {
            for (const t of this.applyFiltersTo(result.inserted, false, now, opIds, folderMoves, watch, run)) touched.add(t);
            for (const t of this.applyFiltersTo(result.bodyCompleted, true, now, opIds, folderMoves, watch, bodyRun)) touched.add(t);
            if (filterSync?.live) this.noteLive(result.inserted, now);
          }
          const c = this.classify(classifier, result.inserted, result.bodyCompleted, now);
          for (const t of c.touched) touched.add(t);
          watch?.noteTerno(c.auto);
          this.flushFolderMoves(folderMoves, now, opIds, touched, watch, run);
          this.writeDone(run);
          const placed = watch?.commit(now) ?? [];
          return { inserted: result.inserted, touched: [...touched], deltas: [...result.deltas, ...c.deltas], auto: c.auto, backfill: c.backfill, opIds, placed, ...mergedOutcome(result.mergedThreads), ...flagReconciliation(idbFlags(this.c), flagBefore) };
        }),
        { durability: "relaxed", check, bodyTicket: this.preparedTickets.get(prepared) },
      );
      }, check); } finally { for (const m of staged) if (m.bodyCapture && this.isOpen && !this.unusable) await this.finishBodyStage(m.bodyCapture.id); }
    }),
    setBody: async (messageId, text, html, { now, classifier, attachments, bodyParts, preparedBodyTokens, captureUnavailable, repair, check, expected, filterSync }) => this.bodyCommand(async () => {
      const callerCheck = check; check = () => { if (this.bodyClosing) throw new Error("The store is closing"); callerCheck?.(); };
      await this.bodyCleanup;
      // plan 261: the subject finds the body's code while staging holds the text
      const held = await this.read(() => { const m = T(this.c, "messages").get(messageId); return m ? { accountId: m.account_id as number, subject: m.subject as string, reply: storedReply(m) } : undefined; });
      const accountId = held?.accountId;
      const staged = !captureUnavailable && attachments !== undefined && accountId !== undefined ? await stageAttachments(this, accountId, attachments, now, this.o.platform.yield, await this.attachments.current(accountId, { id: messageId })) : undefined;
      const body = !captureUnavailable && accountId !== undefined ? await this.stageBody({ accountId, subject: held!.subject, ...held!.reply, bodyText: text, bodyHtml: html, bodyParts, snippet: "", preparedBodyTokens }, check) : { bodyText: text, bodyHtml: html, bodyCapture: undefined };
      const cache: BodyTestResults = new Map();
      try {
      return await publishBody(async () => {
      const { tests, ticket } = await this.read(() => ({ tests: this.ruleTests(listFilters(this.c).filter((f) => f.enabled).map((f) => f.rule)), ticket: this.bodyProtocol.ticket(check) }));
      const prepared = await this.prepareBodyTests(tests, undefined, body.bodyCapture ? [body.bodyCapture.id] : [], cache, ticket); return await this.command(
        () => this.withBodyTests(prepared, () => {
          check?.();
          const flagBefore = flagEpochs(idbFlags(this.c));
          const current = expected ? T(this.c, "messages").get(messageId) : undefined;
          if (expected && (!current || current.body_state === "full" || current.account_id !== expected.accountId || current.thread_id !== expected.threadId || current.provider_msg_id !== expected.providerMsgId)) return { touched: [], deltas: [], auto: new Map(), opIds: [] };
          if (accountId !== undefined) completeCapture(idbCaptureStorage(this.c), accountId, repair);
          if (T(this.c, "imap_identity_holds").has(messageId)) return { touched: [], deltas: [], auto: new Map(), opIds: [] };
          // plan 419 (Astra's code review 1): a body can move its conversation between the Inbox's parts (a code it brings)
          const newsletterOf = () => { const m = T(this.c, "messages").get(messageId); return m !== undefined && T(this.c, "threads").get(m.thread_id)?.newsletter === 1; };
          const wasNewsletter = newsletterOf();
          if (!captureUnavailable) setMessageBody(this.c, messageId, body.bodyText, body.bodyHtml, "full", body.bodyCapture);
          if (staged !== undefined && !captureUnavailable) replaceAttachments(this.db, messageId, staged);
          const owner = T(this.c, "messages").get(messageId);
          if (captureUnavailable && owner) T(this.c, "messages").update(owner, { attachments_captured: 2, attachment_pending: 0 });
          if (owner) recomputeThreads(this.c, [owner.thread_id]);
          const newsletterChanged = newsletterOf() !== wasNewsletter;
          if (captureUnavailable) return { touched: owner ? [owner.thread_id] : [], deltas: [], auto: new Map(), opIds: [], newsletterChanged };
          const opIds: string[] = [];
          const folderMoves: FolderFilterMove[] = [];
          const watch = this.placementWatch(true, classifier, () => (owner ? [owner.thread_id as number] : []));
          // plan 321 §5: on a syncing device a body filter acts only on mail that came in live
          const live = this.takeLive([messageId]).has(messageId);
          const run: FilterRun | null = filterSync ? { sync: filterSync, live: () => live, done: [] } : null;
          const touched = this.applyFiltersTo([messageId], true, now, opIds, folderMoves, watch, run);
          const c = this.classify(classifier, [], [messageId], now);
          for (const t of c.touched) touched.add(t);
          watch?.noteTerno(c.auto);
          this.flushFolderMoves(folderMoves, now, opIds, touched, watch, run);
          this.writeDone(run);
          const placed = watch?.commit(now) ?? [];
          if (owner) touched.add(owner.thread_id);
          return { touched: [...touched], deltas: c.deltas, auto: c.auto, opIds, placed, newsletterChanged, ...flagReconciliation(idbFlags(this.c), flagBefore) };
        }),
        { durability: "relaxed", check, bodyTicket: this.preparedTickets.get(prepared) },
      );
      }, check); } finally { if (body.bodyCapture && this.isOpen && !this.unusable) await this.finishBodyStage(body.bodyCapture.id); }
    }),
    updateFlags: (accountId, updates, observation, check) =>
      this.command(
        () => {
          check?.();
          const messages = T(this.c, "messages");
          const threads = new Set<number>();
          const reconciliation: { flagReconcileAccounts?: number[] } = {};
          for (const u of updates) {
            if (T(this.c, "imap_identity_holds").has(u.messageId)) continue;
            const identity = messages.get(u.messageId);
            if (observation && (!flagObservationValid(idbFlags(this.c), accountId, observation) || !u.expectedProviderMsgId)) continue;
            if (identity?.account_id !== accountId || (u.expectedProviderMsgId !== undefined && identity.provider_msg_id !== u.expectedProviderMsgId)) continue;
            if (u.expectedImapLocations && !sameImapLocations(u.expectedImapLocations, T(this.c, "message_locations").by("fk_message_id", u.messageId).map((row) => ({ mailbox: row.mailbox as string, uidvalidity: row.uidvalidity as number, uid: row.uid as number })))) continue;
            const pending = pendingFlagFields(this.c, accountId, u.messageId);
            const sets: [string, number | string][] = Object.entries(u.flags)
              .filter(([k, v]) => FLAG_COLUMNS[k] && !pending.has(k as LocalFlagField) && acceptFlagObservation(idbFlags(this.c), u.messageId, k as LocalFlagField, observation, Boolean(v), () => { reconciliation.flagReconcileAccounts ??= [accountId]; }))
              .map(([k, v]) => [FLAG_COLUMNS[k]!, v ? 1 : 0]);
            // plan 17 (Codex review 1, #8): Gmail's category moves change who a message is from
            if (u.gmailLabels) {
              sets.push(["gmail_labels", JSON.stringify(u.gmailLabels)]);
              // plan 86: the category, unless a move of the user's owns it until Gmail confirms it
              const category = categoryOf(u.gmailLabels)!;
              if (!pending.has("category") && acceptFlagObservation(idbFlags(this.c), u.messageId, "category", observation, category, () => { reconciliation.flagReconcileAccounts ??= [accountId]; })) sets.push(["category", category]);
            } else if (u.category !== undefined && !pending.has("category") && acceptFlagObservation(idbFlags(this.c), u.messageId, "category", observation, u.category, () => { reconciliation.flagReconcileAccounts ??= [accountId]; })) {
              // plan 275: Outlook's classification as Graph says it now, under the same owner and epoch checks
              sets.push(["category", u.category]);
            }
            // plan 259 stage 2a: an Outlook message's folder as the server has it now (a pending move is replayed over it)
            if (u.folder !== undefined && placeMessage(this.c, u.messageId, { accountId, folder: u.folder }) && !sets.length) threads.add(identity.thread_id as number);
            if (!sets.length) continue;
            const m = messages.get(u.messageId);
            if (!m || m.account_id !== accountId) continue;
            const after = messages.update(m, Object.fromEntries(sets));
            threads.add(m.thread_id);
            // plan 17 (Codex R4): a message becoming sent, or a draft, or spam (plan 154), is your mail appearing or going
            if (after.is_sent !== m.is_sent || after.is_draft !== m.is_draft || after.is_spam !== m.is_spam) for (const t of ownMailChanged(this.db, m.id)) threads.add(t);
          }
          recomputeThreads(this.c, threads);
          // plan 282: back in the Inbox by the server's word (another device, the webmail): what put it away is over
          const back = placedVisible(this.c, [...threads]);
          if (back.size) endPlacements(this.c, [...back]);
          return { touched: [...threads], ...reconciliation };
        },
        { durability: "relaxed" },
      ),
    remove: (ids, check) => this.command(() => { check?.(); return { touched: [...deleteMessages(this.c, ids)] }; }, { durability: "relaxed" }),
    pendingMessageIds: (accountId) => this.read(() => messagesWithPendingOps(this.c, accountId)),
    arrivals: (ids) => this.read(() => arrivalRows(this.db, ids)),
    latestCode: (p) => this.read(() => latestCode(this.db, p)),
  };

  // ───────────────────────────── ops ─────────────────────────────

  private async preparedFlagOutcome<T>(id: string, run: () => T): Promise<T> {
    for (;;) {
      const result = await this.command(() => {
        const op = getOp(this.c, id);
        const clock = op && op.kind !== "send" ? idbFlags(this.c).clock(op.account_id) : null;
        if (clock && !clock.phase) return { kind: "prepare", accountId: op!.account_id } as const;
        return { kind: "value", value: run() } as const;
      });
      if (result.kind === "value") return result.value;
      await this.sync.beginObservation(result.accountId, { authoritativeFlags: true });
    }
  }

  private async recoverFlagOperations(now: number) {
    let loaded = false;
    for (;;) {
      const result = await this.command(() => {
        const clocks = idbFlags(this.c).clocks();
        if (!loaded && clocks.length) return { kind: "load" } as const;
        const initializing = clocks.find((clock) => !clock.phase);
        if (initializing) return { kind: "prepare", accountId: initializing.account_id } as const;
        return { kind: "value", value: recoverOps(this.c, now) } as const;
      }, { early: !loaded });
      if (result.kind === "value") return result.value;
      if (result.kind === "load") { await this.loaded; loaded = true; }
      else await this.sync.beginObservation(result.accountId, { authoritativeFlags: true });
    }
  }

  readonly ops: MailStore["ops"] = {
    claimReady: async (now, limit, admission) => {
      const snapshot = admission && copyOpAdmission(admission);
      return this.command(() => claimReadyOps(this.c, now, limit, snapshot), { early: true });
    },
    get: (id) => this.early(() => this.copyOp(getOp(this.c, id))),
    sendSubmission: (id) => this.early(() => {
      const op = getOp(this.c, id);
      return submissionInfo(op);
    }),
    // (Codex code review round 2 #3) a loaded read: the messages table may still be loading for an early one
    sentSeen: (id) => this.read(() => {
      const op = getOp(this.c, id);
      const messageId = op?.kind === "send" ? (JSON.parse(op.payload_json) as { messageId?: unknown } | null)?.messageId : undefined;
      const rfc = typeof messageId === "string" ? canonicalMessageId(messageId) : null;
      if (!op || !rfc) return false;
      return T(this.c, "messages").by("rfc", op.account_id, rfc).some((m) => m.is_draft !== 1 && !String(m.provider_msg_id ?? "local:").toLowerCase().startsWith("local:"));
    }),
    complete: (id, result, now, o) =>
      this.preparedFlagOutcome(id, () => {
        const op = getOp(this.c, id);
        if (op?.kind === "send" && op.state !== "running") return { touched: [], deltas: [] };
        completeOp(this.c, id, now);
        const touched: number[] = [];
        const deltas: ModelDelta[] = [];
        if (!op) return { touched, deltas };
        // plan 127: Gmail's labels change now, and membership stops reading the op
        if (isFolderOp(op.kind)) touched.push(...settleFolderOp(this.c, op, true));
        if (op.kind === "send") idbAssets(this.db).unlink("op", id);
        // plan 371 (Astra's review 9): as SQL's: a shared send's claim knows it went, in the commit that says so
        if (op.kind === "send") settleOpReport(this.c, id, "sent", null);
        if (op.kind === "send" && result?.sendAccepted) { idbSendCopies(this.db).markSubmissionAccepted(id); publishRecipientReceipt(idbRecipientReceipts(this.db), id, result.sendAccepted.outcomes, result.sendAccepted.warning); }
        const receipt = idbSendCopies(this.db).get(id);
        if (op.kind === "send" && result?.sendAccepted && receipt?.submission === "pending" && (receipt.copyRequested || receipt.ready)) acceptCopySubmission(idbSendCopies(this.db), id, result.sendAccepted.warning);
        const ops = T(this.c, "ops");
        if (result?.warning) ops.update(ops.get(id)!, { last_error: result.warning });
        let refreshNeeded = false;
        const localId = (JSON.parse(op.target_json) as { messageIds?: number[] }).messageIds?.[0];
        // plan 142 revision 3: only a confirmed send closes a wait, in the commit that records it
        if (op.kind === "send" && localId) followupSendConfirmed(this.c, localId, now, o?.followup === true, o?.since);
        // plan 210 (iteration 4): as SQL's: a forward's hand-off closes its items here, and nowhere else
        const handed = op.kind === "send" && !!localId && handoffConfirmed(this.c, op.target_json, localId, now, o ?? {});
        if (op.kind === "send" && result && localId) {
          const messages = T(this.c, "messages");
          const local = messages.get(localId);
          // plan 392 (Codex critique #5): a copy synced while the send looked in Sent already holds the key; the local row keeps its own
          if (result.providerMsgId && local && String(local.provider_msg_id ?? "").startsWith("local:") && !messages.by("provider", op.account_id, result.providerMsgId).length) {
            messages.update(local, { provider_msg_id: result.providerMsgId });
            bindIdbPromotedFlags(this.c, localId);
            refreshNeeded = requireIdbGmailRefresh(this.c, [localId]);
          }
          if (result.providerThreadId) {
            const row = messages.get(localId);
            if (row) touched.push(adoptProviderThread(this.c, row.thread_id, op.account_id, result.providerThreadId, undefined, deltas));
          }
        }
        const sentThread = op.kind === "send" && localId ? (T(this.c, "messages").get(localId)?.thread_id as number | undefined) : undefined;
        return { touched, deltas, ...(handed && { handed }), ...(sentThread !== undefined && { sentThread }), ...(refreshNeeded && { flagReconcileAccounts: [op.account_id] }) };
      }),
    fail: (id, error, retryable, now, park) =>
      this.preparedFlagOutcome(id, () => {
        const current = getOp(this.c, id);
        if (current && current.state !== "running") return current.state;
        const state = failOp(this.c, id, error, retryable, now, park);
        if (state === "failed" && current && isFolderOp(current.kind)) settleFolderOp(this.c, current, false);
        // plan 17 (Codex R8): a send that failed answered nobody; its thread and what it replied to count again
        const op = state === "failed" ? T(this.c, "ops").get(id) : undefined;
        // plan 371 (Astra's review 9): as SQL's
        if (op?.kind === "send") {
          settleOpReport(this.c, id, "givenBack", error);
          const draft = refusedAliasDraft(op.payload_json, error);
          if (draft) saveDraft(this.c, draft, now);
        }
        const localId = op?.kind === "send" ? (JSON.parse(op.target_json) as { messageIds?: number[] }).messageIds?.[0] : undefined;
        if (localId !== undefined) {
          const m = T(this.c, "messages").get(localId);
          recomputeThreads(this.c, new Set([...(m ? [m.thread_id as number] : []), ...answeredThreads(this.db, referencesOfOwn(this.db, [localId]))]));
        }
        return state;
      }),
    markUnknown: (id, error, now, sendAccepted) => this.preparedFlagOutcome(id, () => {
      const op = getOp(this.c, id);
      if (op?.kind === "send" && op.state === "running" && sendAccepted) { idbSendCopies(this.db).markSubmissionAccepted(id); publishRecipientReceipt(idbRecipientReceipts(this.db), id, sendAccepted.outcomes, sendAccepted.warning); }
      const receipt = idbSendCopies(this.db).get(id);
      if (op?.state === "running" && sendAccepted && receipt?.submission === "pending" && (receipt.copyRequested || receipt.ready)) acceptCopySubmission(idbSendCopies(this.db), id, sendAccepted.warning);
      markOpUnknown(this.c, id, error, now);
      // plan 127: no longer counted as on its way: the folder shows what's known until a pass finds where it is
      if (op && isFolderOp(op.kind)) settleFolderOp(this.c, op, false);
    }),
    awaitAuth: (id, error, now) => this.command(() => awaitAuthOp(this.c, id, error, now), { early: true }),
    release: (id, now) => this.command(() => releaseOp(this.c, id, now), { early: true }),
    resumeAuth: (accountId, now) => this.command(() => resumeAuthOps(this.c, accountId, now), { early: true }),
    resumeNetwork: (accountId, now) => this.command(() => resumeNetworkOps(this.c, accountId, now), { early: true }),
    awaitHome: (id, error, now) => this.command(() => awaitHomeOp(this.c, id, error, now), { early: true }),
    resumeHome: (accountId, now) => this.command(() => resumeHomeOps(this.c, accountId, now), { early: true }),
    cancelForwardOp: (id, reason, now) => this.command(() => {
      const op = getOp(this.c, id);
      const forward = op?.kind === "send" && op.state === "queued" ? forwardOfTarget(op.target_json) : null;
      // dispatched once (accepted, or its copy says so): it may have gone, and is never taken back
      if (!op || !forward || submissionAccepted(op) || idbSendCopies(this.db).get(id)?.submission === "accepted") return { cancelled: false, touched: [] as number[] };
      // its IMAP reservations (the recipients' receipt, the Sent copy's room and any wire an earlier try prepared)
      const receipts = idbRecipientReceipts(this.db);
      if (receipts.get(id)) {
        while (retireRecipientSlice(receipts, id, true));
        receipts.remove(id);
      }
      while (forgetCopySlice(idbSendCopies(this.db), id, true));
      idbAssets(this.db).unlink("op", id);
      const targets = T(this.c, "op_targets");
      for (const t of targets.by("fk_op_id", id)) targets.deleteRow(t);
      T(this.c, "ops").delete(id);
      forwardSendCancelled(this.c, forward, id, reason, now);
      // the optimistic Sent copy goes, and its thread with it when it was alone (as discarding an unknown send does)
      const local = (JSON.parse(op.target_json) as { messageIds?: number[] }).messageIds?.[0];
      const row = local === undefined ? undefined : T(this.c, "messages").get(local);
      return { cancelled: true, touched: row && String(row.provider_msg_id ?? "").startsWith("local:") ? [...deleteMessages(this.c, [row.id])] : [] };
    }),
    recover: (now) => this.recoverFlagOperations(now),
    nextAttemptAt: async (admission) => {
      const snapshot = admission && copyOpAdmission(admission);
      return this.read(() => nextOpAttemptAt(this.c, snapshot));
    },
    defer: (id, now, o) => {
      const refund = o.refundClaim;
      return this.command(() => deferOp(this.c, id, now, refund), { early: true });
    },
    recent: (limit) => this.early(() => listRecentOps(this.c, limit).map((op) => this.copyOp(op)!)),
    enqueueAccount: ({ accountId, kind, payload, now }) => this.command(() => {
      if (!ACCOUNT_OPS.has(kind)) throw new Error(`Not an account op: ${kind}`);
      // the newest for a sender wins: an older one still queued (in backoff) is dropped, never run after it (code review #3)
      const address = (payload as { address?: unknown } | null)?.address;
      const ops = T(this.c, "ops");
      if (typeof address === "string") {
        for (const old of ops.by("fk_account_id", accountId)) {
          if (old.state === "queued" && ACCOUNT_OPS.has(old.kind as string) && (JSON.parse(old.payload_json as string) as { address?: unknown }).address === address) ops.delete(old.id);
        }
      }
      return enqueueOp(this.c, { accountId, kind, target: { messageIds: [] }, payload }, now)!;
    }),
    resolveUnknown: (id, resolution, now) =>
      this.preparedFlagOutcome(id, () => {
        const flagBefore = flagEpochs(idbFlags(this.c));
        const op = getOp(this.c, id);
        if (!op || op.state !== "unknown") throw new RpcError("NOT_FOUND", L("errors.opResolved"));
        const ops = T(this.c, "ops");
        if (resolution === "markSent") {
          if (op.kind !== "send" && idbFlags(this.c).clock(op.account_id)) throw new RpcError("STALE", L("errors.opResolved"));
          completeOp(this.c, id, now);
          if (op.kind === "send") idbAssets(this.db).unlink("op", id);
          const receipt = idbSendCopies(this.db).get(id);
          if (receipt?.submission === "accepted") idbSendCopies(this.db).markSubmissionAccepted(id);
          if (receipt?.submission === "accepted") T(this.c, "ops").update(T(this.c, "ops").get(id)!, { last_error: copyWarningText(receipt) });
          return { touched: [] };
        }
        if (resolution === "retry") {
          if (op.kind === "send" && JSON.parse(op.target_json).smtpSender !== undefined) throw new RpcError("BAD_REQUEST", L("smtpSender.unknown"));
          if (submissionAccepted(op) || (op.kind === "send" && typeof (JSON.parse(op.target_json) as { recoveryParentId?: unknown }).recoveryParentId === "string") || idbSendCopies(this.db).get(id)?.submission === "accepted") throw new RpcError("BAD_REQUEST", L("errors.send.alreadyAccepted"));
          if (op.kind !== "send" && idbFlags(this.c).clock(op.account_id)) {
            const ids = rearmFlagEffects(idbFlags(this.c), op);
            if (ids === null) throw new RpcError("STALE", L("errors.opResolved"));
            if (ids.length) {
              ops.update(ops.get(id)!, { target_json: JSON.stringify({ ...JSON.parse(op.target_json), messageIds: ids }) });
              const remaining = new Set(ids), targets = T(this.c, "op_targets");
              for (const target of targets.by("fk_op_id", id)) if (!remaining.has(target.message_id as number)) targets.deleteRow(target);
            }
          }
          ops.update(ops.get(id)!, { state: "queued", next_attempt_at: 0, last_error: null });
          const touched = [...new Set(T(this.c, "op_targets").by("fk_op_id", id).map((target) => T(this.c, "messages").get(target.message_id)?.thread_id as number).filter(Boolean))];
          recomputeThreads(this.c, touched);
          return { touched, ...flagReconciliation(idbFlags(this.c), flagBefore) };
        }
        settleFlagEffects(idbFlags(this.c), op, "removed");
        ops.update(ops.get(id)!, { state: "failed", last_error: "Discarded by user" });
        const target = JSON.parse(op.target_json) as { messageIds?: number[] };
        if (op.kind === "send" && target.messageIds?.length) {
          const local = T(this.c, "messages").get(target.messageIds[0]!);
          if (local && String(local.provider_msg_id ?? "").startsWith("local:")) return { touched: [...deleteMessages(this.c, [local.id])] };
        }
        return { touched: [], ...flagReconciliation(idbFlags(this.c), flagBefore) };
      }),
  };

  // ───────────────────────────── compose ─────────────────────────────

  get captureRepairs(): MailStore["captureRepairs"] { return idbCaptureRepairs(this.c, (fn, options) => this.command(fn, options), (fn) => this.read(fn), (a,after,state) => this.exclusive(() => idbCapturePage(this.idb,a,after,state))); }

  readonly attachments: MailStore["attachments"] = {
    current: (accountId, message) => this.read(() => {
      const m = "id" in message ? T(this.c, "messages").get(message.id) : T(this.c, "messages").by("provider", accountId, message.providerMsgId)[0];
      if (!m || m.account_id !== accountId) return [];
      return T(this.c, "attachments").by("fk_message_id", m.id).sort((a,b) => a.id - b.id).map((a) => ({ filename: a.filename as string, mime: a.mime as string, size: a.size as number, assetId: a.asset_id as string | undefined, contentId: a.content_id as string | null }));
    }),
    retry: (accountId, messageId, check) => this.command(() => {
      check?.();
      const r = T(this.c, "messages").get(messageId);
      if (r?.account_id !== accountId) throw assetError();
      for (const repair of T(this.c,"capture_repairs").by("fk_message_id",messageId)) if(repair.state === "blocked") retryCapture(idbCaptureStorage(this.c),accountId,repair.key,repair.revision);
      T(this.c, "messages").update(r, { attachments_captured: 0, attachment_pending: 1 });
    }, {check}),
    create: async (p) => {
      p = { ...p };
      await this.command(() => { const db = idbAssets(this.db); validateAssetCreation(db, p); db.beginOrphanGrace(p.accountId, p.now); });
      // Finite even if another caller adds backdated uploads between maintenance units.
      for (let remaining = ASSET_CLEANUP_STEPS; remaining > 0; remaining--) {
        if (!await this.command(() => cleanupAssets(idbAssets(this.db), p.accountId, p.now))) break;
        await this.o.platform.yield();
      }
      return this.command(() => createAsset(idbAssets(this.db), () => this.c.uuid(), p));
    },
    append: async (accountId, id, index, data) => this.command(() => appendAsset(idbAssets(this.db), accountId, id, index, data), { prefetch: () => readLazy(this.idb, this.db.table("attachment_bytes"), [`${id}:${index}`]) }),
    seal: async (accountId, id) => this.command(() => sealAsset(idbAssets(this.db), accountId, id)),
    info: async (accountId, id) => this.read(() => assetRef(assetRow(idbAssets(this.db), accountId, id))),
    read: async (accountId, id, index) => this.exclusive(async () => { assetRow(idbAssets(this.db), accountId, id); if (!Number.isSafeInteger(index) || index < 0) throw assetError(); const key = `${id}:${index}`; await readLazy(this.idb, this.db.table("attachment_bytes"), [key]); return idbAssets(this.db).chunk(key) ?? null; }),
    discard: async (accountId, id) => this.command(() => { const db = idbAssets(this.db); assetRow(db, accountId, id, false); if (db.pinned(id)) throw assetError(); db.remove(id); }),
    // plan 434: the account's sent index walked whole, in slices (an unordered set: no newest page to stop at)
    sentFiles: async (p) => {
      const asker = await this.read(() => sentFilesAsker(this.c, p.replyTo, p.accountId));
      if (!asker) return [];
      const found: SentFilesFound = [];
      const limit = Math.min(p.limit, SENT_FILES_MAX);
      const want = { accountId: p.accountId, asker };
      if (p.only !== undefined) await this.read(() => sentFilesInSlice(this.c, [p.only!], want, found));
      else {
        await this.read(() => sentFilesInSlice(this.c, sentFileThreadIds(this.c, p.threadId), want, found));
        // the newest SENT_FILES_SCAN sent messages with files: at least SQLite's window (it counts those without too)
        const ids = (await this.read(() => sentFileIds(this.c, p.accountId))).slice(0, SENT_FILES_SCAN);
        const others = () => found.reduce((n, m) => n + (m.threadId !== p.threadId ? 1 : 0), 0);
        // newest first, in a scan's slices (SCAN_SLICE_MS at most): long recipient lists cost what they cost, never a
        // frame; it stops once the limit is met
        for (let i = 0; i < ids.length && others() < limit; ) {
          if (i) await this.o.platform.yield();
          await this.read(() => {
            const started = performance.now();
            while (i < ids.length && performance.now() - started < SCAN_SLICE_MS && others() < limit) {
              const chunk = ids.slice(i, i + SCAN_CHUNK).filter((id) => T(this.c, "messages").get(id)?.thread_id !== p.threadId);
              sentFilesInSlice(this.c, chunk, want, found);
              i += SCAN_CHUNK;
            }
          });
        }
      }
      const ranked = rankSentFiles(found, p.threadId, limit);
      return this.read(() => sentFilesParts(this.c, ranked));
    },
  };

  private copyOp(op: import("@terno/store").OpRow | null): import("@terno/store").OpRow | null {
    if (!op || op.kind !== "send") return op;
    const receipt = idbSendCopies(this.db).get(op.id);
    const flags = sendWarningFlags(receipt?.warning ?? op.last_error);
    const summary = JSON.parse(op.target_json) as { recipientPartial?: boolean; recipientOutcomeUnknown?: boolean };
    flags.partial ||= summary.recipientPartial === true;
    flags.unknown ||= summary.recipientOutcomeUnknown === true;
    if (!receipt && !flags.partial && !flags.unknown) return op;
    return { ...op, ...(receipt && receipt.copyRequested && !receipt.retiring && { sent_copy: receipt.copy }), send_partial: flags.partial, send_recipient_unknown: flags.unknown };
  }

  readonly recipientReceipts: MailStore["recipientReceipts"] = {
    claimRecovery: async (id, expected, now, active) => {
      const previous = await this.early(() => T(this.c, "ops").get(id));
      const existing = previous?.kind === "send" && typeof previous.target_json === "string" ? (JSON.parse(previous.target_json) as { recipientRecoveryChild?: unknown }).recipientRecoveryChild : null;
      if (typeof existing === "string") return existing;
      const selected = await rejectedRecipientSelection(expected, (kind, index) => this.recipientReceipts.readPart(id, kind, index), this.o.platform.yield);
      if (!selected.length) throw new RpcError("BAD_REQUEST", L("errors.recipientReceipt.unavailable"));
      const fields: { to: Address[]; cc: Address[]; bcc: Address[] } = { to: [], cc: [], bcc: [] };
      for (const entry of selected) fields[entry.role].push({ name: entry.name, email: entry.original });
      const prepared = await recipientReceiptParts(fields, this.o.platform.yield);
      return this.command(() => {
      active?.();
      const ops = T(this.c, "ops"), op = ops.get(id);
      if (!op || typeof op.target_json !== "string" || !submissionAccepted({ kind: String(op.kind), target_json: op.target_json })) throw new RpcError("BAD_REQUEST", L("errors.recipientReceipt.unavailable"));
      const target = JSON.parse(op.target_json) as Record<string, unknown>;
      if (typeof target.recipientRecoveryChild === "string") return target.recipientRecoveryChild;
      const receipts = idbRecipientReceipts(this.db), row = requireRecoverySource(receipts.get(id), expected, idbSendCopies(this.db).get(expected.wireOwnerId ?? id));
      if (row.accountId !== op.account_id) throw new RpcError("BAD_REQUEST", L("errors.recipientReceipt.unavailable"));
      const child = enqueueOp(this.c, { accountId: row.accountId, kind: "send", target: { messageIds: [], recoveryParentId: id, smtpSender: target.smtpSender }, payload: { recoveryParentId: id, smtpSender: target.smtpSender } }, now)!;
      reserveRecipientReceipt(receipts, child, row.accountId, now, prepared, row.wireOwnerId ?? id);
      receipts.put({ ...row, childOpId: child });
      ops.update(op, { target_json: JSON.stringify({ ...target, recipientRecoveryChild: child }) });
      return child;
      });
    },
    get: (id) => this.early(() => idbRecipientReceipts(this.db).get(id)),
    list: (accountId) => this.early(() => idbRecipientReceipts(this.db).all().filter((row) => row.accountId === accountId)),
    readPart: async (id, kind, index) => this.exclusive(async () => { const header = idbRecipientReceipts(this.db).get(id); if (!header || header.retired || !Number.isSafeInteger(index) || index < 0 || index >= (kind === "envelope" ? header.parts : Math.ceil(header.count / 128))) return null; const tx = this.idb.transaction("recipient_receipt_parts", "readonly"); const done = new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error ?? new Error("Recipient read aborted")); tx.onerror = () => {}; }); const request = tx.objectStore("recipient_receipt_parts").get(`${id}:${kind}:${index}`); const value = new Promise<unknown>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); }); const [row] = await Promise.all([value, done]); return row && typeof row === "object" && "data" in row && typeof row.data === "string" ? row.data : null; }),
    finishRetire: async (id) => this.command(() => finishRecipientRetirement(idbRecipientReceipts(this.db), id, idbSendCopies(this.db).get(idbRecipientReceipts(this.db).get(id)?.wireOwnerId ?? id), idbSendCopies(this.db).wirePinned(idbRecipientReceipts(this.db).get(id)?.wireOwnerId ?? id))),
    retireSlice: async (id, force) => this.command(() => {
      const receipt = idbRecipientReceipts(this.db).get(id), copy = idbSendCopies(this.db).get(id), ops = T(this.c, "ops"), op = ops.get(id);
      if (receipt && !receipt.retired) {
        if (op) ops.update(op, { last_error: clearRecipientWarning(op.last_error as string | null) });
        if (copy) idbSendCopies(this.db).put({ ...copy, warning: clearRecipientWarning(copy.warning) });
      }
      return retireRecipientSlice(idbRecipientReceipts(this.db), id, force);
    }),
  };

  readonly sendCopies: MailStore["sendCopies"] = {
    pinned: (id) => this.early(() => idbSendCopies(this.db).wirePinned(id)),
    get: (id) => this.early(() => idbSendCopies(this.db).get(id)),
    list: (accountId) => this.early(() => idbSendCopies(this.db).all().filter((r) => r.accountId === accountId && r.copyRequested).map(({ opId, accountId, submission, copy, createdAt, retiring }) => ({ opId, accountId, submission, copy, createdAt, retiring }))),
    resetWireSlice: async (id) => this.command(() => resetCopyWireSlice(idbSendCopies(this.db), id)),
    startWire: async (id, size) => this.command(() => startCopyWire(idbSendCopies(this.db), id, size)),
    appendWire: async (id, index, data) => this.command(() => appendCopyWire(idbSendCopies(this.db), id, index, data)),
    sealWire: async (id) => this.command(() => sealCopyWire(idbSendCopies(this.db), id)),
    readWire: async (id, index) => this.exclusive(async () => { const key = `${id}:${index}`; const tx = this.idb.transaction("send_copy_bytes", "readonly"); const done = new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error ?? new Error("Sent-copy read aborted")); tx.onerror = () => {}; }); const request = tx.objectStore("send_copy_bytes").get(key); const value = new Promise<unknown>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); }); const [row] = await Promise.all([value, done]); return row && typeof row === "object" && "data" in row && typeof row.data === "string" ? row.data : null; }),
    accepted: async (id, warning) => this.command(() => acceptCopySubmission(idbSendCopies(this.db), id, warning)),
    record: async (id, copy, identity) => this.command(() => { recordCopy(idbSendCopies(this.db), id, copy, identity); const op = T(this.c, "ops").get(id); if (op?.state === "succeeded") T(this.c, "ops").update(op, { last_error: copyWarningText(idbSendCopies(this.db).get(id)!) }); }),
    forgetSlice: async (id, force) => this.command(() => forgetCopySlice(idbSendCopies(this.db), id, force)),
    pruneSavedSlice: async (id) => this.command(() => pruneSavedCopySlice(idbSendCopies(this.db), id)),
  };

  readonly compose: MailStore["compose"] = {
    queueSend: async (p) => this.bodyCommand(async () => {
      p = structuredClone(p);
      const mailbox = await this.accounts.get(p.accountId);
      const preparedRecipients = mailbox && deliveryOf(mailbox, p.sendAs).smtp ? await recipientReceiptParts(p, this.o.platform.yield) : null;
      if (!await attachmentMessageBudgetAsync(p.bodyText, p.bodyHtml, p.attachments ?? [], this.o.platform.yield)) throw new RpcError("BAD_REQUEST", L("attachments.tooLarge"));
      const check = () => { if (this.bodyClosing) throw new Error("The store is closing"); };
      const body = await this.stageBody({ accountId: p.accountId, bodyText: p.bodyText, bodyHtml: p.bodyHtml || null, snippet: "" }, check);
      try {
      return await this.command(() => {
        check();
        // a draft is sent once: sending deletes it, so a second send of the same draft finds nothing
        const draft = p.draftId === undefined ? undefined : T(this.c, "drafts").get(p.draftId);
        if (p.draftId !== undefined && (!draft || (draft.generation ?? "") !== (p.draftGeneration ?? ""))) throw new RpcError("STALE", L("errors.draftGone"), { reason: "draftMissing" });
        if (p.scheduled !== undefined && !stillScheduled(this.c, p.draftId, p.scheduled)) throw new RpcError("STALE", L("errors.draftGone"), { reason: "unscheduled" });
        if (p.forward && !forwardSendOpen(this.c, p.forward)) throw new RpcError("STALE", L("errors.forwardGone"), { reason: "forwardGone" });
        // plan 371: a shared send goes only under this device's claim, and another device's only while it's held here as claimed
        assertScheduledShare(this.c, p.draftId, p.shared);
        if (p.shared) assertSharedOpen(this.c, p.shared);
        if (draft && (draft.account_id !== p.accountId || !sameSender(draft.send_as, p.sendAs) || (p.draftRevision !== undefined && p.draftRevision !== draft.revision))) throw new RpcError("STALE", L("errors.draftGone"), { reason: "draftRevision" });
        // plan 464: an answer overtaken, or sent already, goes no further
        if (p.invitation) checkAnswer(idbInvitationRows(this.c), p.accountId, p.invitation.answer);
        const account = getAccount(this.c, p.accountId);
        if (!account) throw new RpcError("NOT_FOUND", L("errors.accountGone"));
        const { from, replyTo, route, smtp } = deliveryOf(account, p.sendAs);
        if (draft && p.attachments === undefined && JSON.parse(draft.attachments_json ?? "[]").length) throw assetError();
        const attachments = validateAssets(idbAssets(this.db), p.accountId, p.attachments ?? []);
        // plan 371 revision 5: another device's send comes with its threading worked out where it was scheduled
        // plan 392: `answered`, the message it answers here (none for another device's send: no local source)
        const { inReplyTo, references, providerThreadId, replyThreadId, answered } = p.threading ? { ...p.threading, replyThreadId: null, answered: null } : replyThreading(this.c, p, draft);
        // i18n-ignore: a caller's mistake, never shown
        if (p.messageId !== undefined && !MESSAGE_ID_RE.test(p.messageId)) throw new Error("not a Message-ID");
        const messageId = p.messageId ?? `${this.c.uuid()}@${from.email.split("@")[1] || "terno.local"}`;
        const recovery = p.sendAs && draft ? aliasDraft(draftRow(draft), p.bodyText, p.bodyHtml) : undefined;
        const payload = { ...route, aliasDraft: recovery, ...(attachments.length ? { attachments } : {}), from, ...(replyTo && { replyTo }), to: p.to, cc: p.cc, bcc: p.bcc, subject: p.subject, text: p.bodyText, ...(p.bodyHtml ? { html: p.bodyHtml } : {}), ...(p.invitation ? { calendar: { method: "REPLY" as const, ics: p.invitation.ics } } : p.calendar ? { calendar: { method: p.calendar.method, ics: p.calendar.ics } } : {}), messageId, inReplyTo, references, providerThreadId };
        const ingest = ingestMessages(
          this.c,
          [
            {
              accountId: p.accountId,
              providerMsgId: route.smtpSender ? "local:smtp:" + messageId : `local:${messageId}`,
              providerThreadId,
              rfcMessageId: messageId,
              inReplyTo,
              references,
              from,
              to: p.to,
              ...(replyTo && { replyTo: [{ name: "", email: replyTo }] }),
              cc: p.cc,
              bcc: p.bcc,
              subject: p.subject,
              date: p.now,
              snippet: "",
              bodyText: body.bodyText,
              bodyCapture: body.bodyCapture,
              // the sent copy reads as written (the reader sanitizes it like any mail)
              bodyHtml: body.bodyHtml,
              bodyState: "full",
              listId: null,
              isRead: true,
              isStarred: false,
              inInbox: false,
              isSent: true,
              isDraft: false,
              isTrash: false,
              isSpam: false,
              hasAttachments: attachments.length > 0,
              attachments,
              size: p.bodyText.length + (p.bodyHtml?.length ?? 0),
            },
          ],
          p.now,
          undefined,
          preparedRecipients ?? undefined,
        );
        const localId = ingest.inserted[0]!;
        // plan 210 (iteration 4): the forward's hand-off goes with its send, its draft's as it was at this revision
        const handoff = draft?.mode === "forward" ? parseHandoff(draft.handoff_json ?? null) : null;
        // plan 321 §5: a forward's send names its forward, so the ops worker checks this device may send it
        const opId = enqueueOp(this.c, { accountId: p.accountId, kind: "send", target: { ...route, messageIds: [localId], ...(handoff && { handoff }), ...(p.forward && { forward: { id: p.forward.id, chunk: p.forward.chunk } }) }, payload }, p.now)!;
        if (smtp) { if (!preparedRecipients) throw new RpcError("BAD_REQUEST", L("errors.accountGone")); reserveRecipientReceipt(idbRecipientReceipts(this.db), opId, p.accountId, p.now, preparedRecipients); }
        if (smtp) reserveSendCopy(idbSendCopies(this.db), opId, p.accountId, p.now, p.to.length + p.cc.length + p.bcc.length, !route.smtpSender && !!getAccountConfig<{ appendToSent?: boolean }>(this.c, p.accountId)!.config.appendToSent);
        linkAssets(idbAssets(this.db), "op", opId, attachments);
        if (p.draftId) transferGeneration(this.c, { draftId: p.draftId, draftGeneration: p.draftGeneration ?? "", messageId: localId, opId, transfer: p.writing, now: p.now });
        // sent: its scheduled row goes with it (no cancel kept: it went under its claim, or was never shared)
        if (p.draftId) T(this.c, "scheduled_sends").delete(p.draftId);
        if (p.draftId) T(this.c, "drafts").delete(p.draftId);
        if (p.forward) linkForwardSend(this.c, p.forward, opId, p.now);
        if (p.shared) linkSharedSend(this.c, p.shared, opId);
        if (p.invitation) writeAnswer(idbInvitationRows(this.c), p.accountId, p.invitation.answer, opId, p.now);
        if (replyThreadId && p.recordReply) recordUserActions(this.c, [replyThreadId], "reply", p.now);
        const read = answered !== null && p.readAnswered ? this.readAnswered(answered, p.now) : undefined;
        return { opId, threadId: T(this.c, "messages").get(localId)!.thread_id as number, messageId: localId, deltas: ingest.deltas, ...(read && { read }) };
      });
      } finally { if (body.bodyCapture && this.isOpen && !this.unusable) await this.finishBodyStage(body.bodyCapture.id); }
    }),
    threading: (p) => this.read(() => {
      const t = replyThreading(this.c, p, p.draftId === undefined ? undefined : T(this.c, "drafts").get(p.draftId));
      return { inReplyTo: t.inReplyTo, references: t.references, providerThreadId: t.providerThreadId };
    }),
  };

  // ───────────────────────────── filters ─────────────────────────────

  /** A rule over every message (or an id window), reading bodies in slices only if the rule looks at them. */
  private async matchAll(rule: Parameters<typeof findRuleMatches>[1], now: number, window?: { from: number; to: number }) {
    await this.settled();
    return this.exclusive(async () => {
      const messages = T(this.c, "messages");
      const needsBody = ruleNeedsBody(rule);
      const readsBody = ruleReadsBody(rule);
      // a window's ids only (no copy and sort of every key per window: a pattern's apply walks many small windows)
      const ids: number[] = [];
      for (const k of messages.rows.keys()) {
        const id = Number(k);
        if (!window || (id >= window.from && id <= window.to)) ids.push(id);
      }
      ids.sort((a, b) => a - b);
      const out = { messageIds: [] as number[], threadIds: new Set<number>() };
      for (let i = 0; i < ids.length; i += SLICE) {
        const candidates = ids.slice(i, i + SLICE);
        const slice = needsBody ? candidates.filter((id) => {
          const message = messages.get(id);
          return message?.body_state === "full" && !message.is_trash;
        }) : candidates;
        // a text rule (plan 89) reads the complete bodies only
        const full = readsBody && !needsBody ? slice.filter((id) => messages.get(id)?.body_state === "full") : slice;
        if (readsBody && full.length) await this.readBodies(full);
        const prepared = readsBody ? await this.prepareBodyTests(this.ruleTests([rule]), full) : new Map();
        const m = this.withBodyTests(prepared, () => findRuleMatches(this.c, rule, now, slice));
        out.messageIds.push(...m.messageIds);
        for (const t of m.threadIds) out.threadIds.add(t);
        if (needsBody) {
          this.evictBodies();
          if (i + SLICE < ids.length) await this.o.platform.yield();
        }
      }
      return out;
    });
  }

  readonly filters: MailStore["filters"] = {
    list: () => this.early(() => listFilters(this.c)),
    get: (id) => this.early(() => getFilter(this.c, id)),
    save: (f, now, sync) => this.command(() => withSync(this.c, saveFilter(this.c, f, now), () => true, sync)),
    delete: (id, expect, sync) =>
      this.command(() => {
        const current = expect ? getFilter(this.c, id) : null;
        // plan 90: an automatic delete only takes what it made, unchanged (an edit meanwhile wins)
        if (expect && current && !sameFilterState(filterState(current), expect)) throw new RpcError("CANCELLED", L("errors.filterChanged"));
        T(this.c, "filters").delete(id);
        // plan 116: its forwards never go
        forwardRuleGone(this.c, { kind: "filter", id }, Date.now());
        withSync(this.c, true, () => true, sync);
      }),
    preview: async (rule, now, limit) => this.bodyCommand(async () => {
      const matches = await this.matchAll(rule, now);
      return this.read(() => {
        const threads = T(this.c, "threads");
        const top = [...matches.threadIds]
          .filter((id) => threads.has(id))
          .sort((x, y) => threads.get(y)!.last_date - threads.get(x)!.last_date || y - x)
          .slice(0, limit);
        return { count: matches.threadIds.size, sample: summariesInOrder(this.c, top) };
      });
    }),
    messageIdRange: () =>
      this.read(() => {
        let lo: number | null = null;
        let hi: number | null = null;
        for (const k of T(this.c, "messages").rows.keys()) {
          const id = k as number;
          lo = lo === null ? id : Math.min(lo, id);
          hi = hi === null ? id : Math.max(hi, id);
        }
        return lo === null || hi === null ? null : { lo, hi };
      }),
    matchWindow: async (rule, now, window) => this.bodyCommand(async () => (await this.matchAll(rule, now, window)).messageIds),
    messageWalk: () => {
      // the ids once, sorted once: a walk's windows don't each enumerate the mailbox, and what arrives after it began isn't in it
      let ids: Float64Array | null = null;
      let at = 0;
      return {
        next: async (limit) => {
          ids ??= await this.read(() => Float64Array.from(T(this.c, "messages").rows.keys(), Number).sort().reverse());
          const page = [...ids.subarray(at, at + limit)];
          at += page.length;
          return page;
        },
      };
    },
    threadsOf: (ids) =>
      this.read(() => {
        const messages = T(this.c, "messages");
        return [...new Set(ids.flatMap((id) => messages.get(id)?.thread_id ?? []))] as number[];
      }),
    actionFacts: (ids, categoryId) =>
      this.read(() => {
        const threads = T(this.c, "threads");
        const memberships = T(this.c, "thread_categories");
        return [...new Set(ids)].flatMap((id) => {
          const t = threads.get(id);
          if (!t) return [];
          return [{ id, accountId: t.account_id, subject: t.subject, lastDate: t.last_date, lastFromName: t.last_from_name, lastFromEmail: t.last_from_email, messageCount: t.message_count, unread: t.unread_count > 0, starred: !!t.is_starred, replied: !!t.has_sent, inInbox: !!t.in_inbox, inTrash: !!t.in_trash, inSpam: !!t.in_spam, inCategory: categoryId !== undefined && memberships.has(id, categoryId) }];
        });
      }),
    matchMessages: async (rule, now, messageIds) => this.bodyCommand(async () => {
      await this.settled();
      return this.exclusive(async () => {
        const full = ruleReadsBody(rule) ? messageIds.filter((id) => T(this.c, "messages").get(id)?.body_state === "full") : [];
        if (full.length) await this.readBodies(full);
        const prepared = await this.prepareBodyTests(this.ruleTests([rule]), full);
        return this.withBodyTests(prepared, () => findRuleMatches(this.c, rule, now, messageIds).messageIds);
      });
    }),
    applyChunk: (id, ruleJson, messageIds, now, o) =>
      this.command(() => {
        const flagBefore = flagEpochs(idbFlags(this.c));
        const current = T(this.c, "filters").get(id);
        if (!current || current.rule_json !== ruleJson) throw new RpcError("CANCELLED", L("errors.filterChanged"));
        const rule = JSON.parse(ruleJson) as FilterRule;
        const eligible = ruleNeedsBody(rule) ? messageIds.filter((messageId) => T(this.c, "messages").get(messageId)?.body_state === "full") : messageIds;
        const filter = getFilter(this.c, id)!;
        const ids = claimFilterApplications(this.c, id, sparesCorrespondents(filter) ? withoutCorrespondents(this.c, eligible) : eligible, now);
        const opIds: string[] = [];
        const folderMoves: FolderFilterMove[] = [];
        // plan 282 (the owner, after the QA panel): what a rule run by hand takes out of the Inbox is put away too, with its fixes
        const messages = T(this.c, "messages");
        const watch = ids.length && ruleCanPlace(rule.actions, hiddenCategorySet(this.c)) ? new PlacementWatch(this.c, ids.flatMap((m) => { const row = messages.get(m); return row ? [row.thread_id as number] : []; })) : null;
        // asked for by hand: wherever the mail is now, not only the Inbox (plan 128)
        // plan 321 §5: asked for here, so it acts here, writing done records (never forwarding)
        const run: FilterRun | null = o?.filterSync ? { sync: o.filterSync, live: () => true, done: [] } : null;
        const touched = this.runFilterActions(rule.actions, ids, now, opIds, folderMoves, null, watch ? { watch, filter } : null, run ? { run, filter } : null);
        this.flushFolderMoves(folderMoves, now, opIds, touched, watch, run);
        this.writeDone(run);
        const placed = watch?.commit(now) ?? [];
        return { applied: ids.length, touched: [...touched], opIds, placed, ...flagReconciliation(idbFlags(this.c), flagBefore) };
      }),
  };

  // ───────────────────────────── categories ─────────────────────────────

  readonly folders: MailStore["folders"] = {
    list: () => this.early(() => listFolders(this.c)),
    replace: (accountId, folders, carried, rebuild) => this.command(() => replaceFolders(this.c, accountId, folders, carried, rebuild)),
    count: (accountId, keys, after, limit) => this.read(() => countFolderMessages(this.c, accountId, keys, after, limit)),
    carry: (accountId, from, to, after, limit) => this.command(() => carryFolder(this.c, accountId, from, to, after, limit)),
    clear: (accountId, key, limit) => this.command(() => clearFolder(this.c, accountId, key, limit)),
    rebuild: async (limit) => {
      const r = await this.command(() => {
        const own = rebuildFolders(this.c, limit);
        const fill = this.backfill;
        if (own.more) return own;
        // plan 391: Sent's dates once the folder work and the labels are done
        if (!fill) {
          const sent = fillSentDates(this.c, limit);
          return { more: sent.more, touched: [...own.touched, ...sent.touched] };
        }
        // a bounded stretch of the messages each slice, the scan kept between slices (Codex R45: one command scanning
        // every message first); at most a batch of labelled ones written a slice (by message: Codex R15)
        // a batch scanned but not saved yet (its command rolled back) is written again first (Codex R18)
        if (!fill.pending) {
          fill.scan ??= T(this.c, "messages").all();
          const batch: number[] = [];
          for (let looked = 0; batch.length < Math.max(1, Math.floor(limit / 5)) && looked < 5000; looked++) {
            const next = fill.scan.next();
            if (next.done) {
              fill.done = true;
              break;
            }
            const m = next.value;
            if (typeof m.gmail_labels === "string" && m.gmail_labels.includes("Label_")) batch.push(m.id as number);
          }
          fill.pending = batch;
        }
        return { more: !fill.done || sentDatesPending(this.c), touched: [...own.touched, ...addMessageLabels(this.c, fill.pending)] };
      });
      // saved: the batch, and the folder walk's slice, are done with
      if (this.backfill) this.backfill.pending = null;
      confirmRebuilt(this.c);
      // done: the mark comes off only now, so a close before resumes the next time it opens (a batch rolled back is
      // scanned again then: Codex R18)
      if (this.backfill?.done) {
        this.backfill = null;
        await writeMeta(this.idb, { foldersPending: false });
      }
      return r;
    },
  };

  readonly folderExport: MailStore["folderExport"] = {
    ids: (target, after, limit) => this.read(() => exportIds(this.c, target, after, limit)),
    messages: async (ids) => this.bodyCommand(async () => {
      await this.settled();
      // exclusive: no command can evict a body between reading it and the message
      return this.exclusive(async () => {
        await this.readBodies(ids);
        return exportMessages(this.c, ids);
      });
    }),
    body: async (id, part, at, size, lease) => this.bodyCommand(async () => {
      await this.settled();
      return this.exclusive(async () => {
        await this.readBodies([id]);
        const current = this.c.body(id);
        if (current?.capture_id) {
          const capture = T(this.c, "body_captures").get(current.capture_id)!;
          const count = part === "text" ? capture.text_parts : capture.html_parts;
          return count == null ? null : bodyPartRange(this.bodyPartSource(current.capture_id, part === "text" ? 0 : 1), count, at, size);
        }
        if (lease === undefined) {
          await this.readBodies([id]);
          return exportBody(this.c, id, part, at, size);
        }
        // the cache's copy if it has one, else the session's (no write since: it'd have let it go), else a read
        const bodies = this.db.table<R>("message_bodies");
        const held = this.exportLeases.get(lease);
        let body = held?.id === id && !bodies.rows.has(id) ? held.body : undefined;
        if (!body) {
          await this.readBodies([id]);
          body = this.c.body(id) ?? undefined;
        }
        this.exportLeases.delete(lease);
        if (body) {
          this.exportLeases.set(lease, { id, body });
          if (this.exportLeases.size > EXPORT_LEASES_MAX) this.exportLeases.delete(this.exportLeases.keys().next().value!);
        }
        return sliceBody(body ?? null, part, at, size);
      });
    }),
    release: (lease) => void this.exportLeases.delete(lease),
  };

  // plan 320 §5.2a: what names threads and messages across devices (reads messages: waits for them)
  readonly syncIdentity: MailStore["syncIdentity"] = {
    thread: (threadId) => this.read(() => identityThread(this.c, threadId)),
    messages: (ids) => this.read(() => identityMessages(this.c, ids)),
    sharedRfc: (accountId, rfcIds) => this.read(() => sharedRfc(this.c, accountId, rfcIds)),
    find: (accountId, by, keys) => this.read(() => findMessages(this.c, accountId, by, keys)),
    threadByProvider: (accountId, id) => this.read(() => threadByProvider(this.c, accountId, id)),
  };

  // a write that carries its sync record is a late unit (the mirror is a late table)
  readonly reminders: MailStore["reminders"] = {
    list: () => this.early(() => listReminders(this.c)),
    // the records of the threads it changed only (as packages/db's)
    put: (rows, cap, o) => this.command(() => withThreadSync(this.c, putReminders(this.c, rows, cap, o?.ifAbsent), (r) => (r.ok ? r.put : []), o?.sync), { early: !o?.sync }),
    delete: (threadIds, o) => this.command(() => withThreadSync(this.c, deleteReminders(this.c, threadIds, o?.dueBy), (r) => r.map((x) => x.threadId), o?.sync), { early: !o?.sync }),
    deleteExact: (rows, sync) => this.command(() => withThreadSync(this.c, deleteExactReminders(this.c, rows), (r) => r.map((x) => x.threadId), sync), { early: !sync }),
    // reads messages: waits for them
    answered: (rows) => this.read(() => answeredReminders(this.c, rows)),
  };

  readonly pins: MailStore["pins"] = {
    list: () => this.early(() => listPins(this.c)),
    add: (rows, cap, sync) => this.command(() => withThreadSync(this.c, addPins(this.c, rows, cap), (r) => (r.ok ? r.added.map((p) => p.threadId) : []), sync), { early: !sync }),
    delete: (threadIds, sync) => this.command(() => withThreadSync(this.c, deletePins(this.c, threadIds), (r) => r.map((p) => p.threadId), sync), { early: !sync }),
    deleteExact: (rows, sync) => this.command(() => withThreadSync(this.c, deleteExactPins(this.c, rows), (r) => r.map((p) => p.threadId), sync), { early: !sync }),
  };

  /** plan 320's substrate review, G9: the mirror's slim rows a read picks, their values read ahead in the same unit */
  private syncRead(pick: () => R[] | Promise<R[]>): Promise<SyncRecord[]> {
    return this.exclusive(async () => {
      const rows = await pick();
      await readLazy(this.idb, this.db.table(SYNC_VALUES), syncValueKeys(this.c, rows));
      return syncRecordsOf(this.c, rows);
    });
  }

  // plan 320 §5.3: the records layer's mirror, push queue and state (late tables: a binding names a thread)
  readonly syncRecords: MailStore["syncRecords"] = {
    get: async (acct, kind, key) => (await this.syncRead(() => syncRowOf(this.c, acct, kind, key)))[0] ?? null,
    getMany: (acct, keys) => this.syncRead(() => syncRowsOf(this.c, acct, keys)),
    listByKind: (acct, kind, after, limit) => this.syncRead(() => syncKindRows(this.c, acct, kind, after, limit)),
    byThread: (acct, threadId) => this.syncRead(() => syncThreadRows(this.c, acct, threadId)),
    put: (acct, writes, now) => this.command(() => putSyncRecords(this.c, acct, writes, now)),
    applyPage: (acct, page, now) => this.command(() => applySyncPage(this.c, acct, page, now)),
    writeLocal: (change) => this.command(() => writeSyncChange(this.c, change)),
    // off IndexedDB's index of anchors only while the account has a record waiting (most reads ask nothing)
    waiting: (acct, msgKeys) => this.syncRead(async () => (hasWaitingSync(this.c, acct) && msgKeys.length ? waitingSyncRows(this.c, await anchorRecordKeys(this.idb, acct, msgKeys)) : [])),
    bindThread: (acct, kind, key, threadId, o) => this.command(() => bindSyncThread(this.c, acct, kind, key, threadId, o)),
    pruneWaiting: (acct, o) => this.command(() => pruneSyncWaiting(this.c, acct, o)),
    pruneWaitingActs: (acct, o) => this.command(() => pruneSyncActs(this.c, acct, o)),
    forget: (acct, refs) => this.command(() => forgetSyncRecords(this.c, acct, refs)),
    outbox: {
      enqueue: (acct, items, now) => this.command(() => enqueueSyncOutbox(this.c, acct, items, now)),
      next: (acct, limit) => this.read(() => nextSyncOutbox(this.c, acct, limit)),
      ack: (acct, refs) => this.command(() => ackSyncOutbox(this.c, acct, refs)),
      restamp: (acct, items, state) => this.command(() => restampSyncOutbox(this.c, acct, items, state)),
      count: (acct) => this.read(() => countSyncOutbox(this.c, acct)),
      queued: (acct, refs) => this.read(() => queuedSyncOutbox(this.c, acct, refs)),
    },
    state: {
      get: (acct, k) => this.read(() => getSyncState(this.c, acct, k)),
      all: (acct) => this.read(() => allSyncState(this.c, acct)),
      set: (acct, writes) => this.command(() => setSyncState(this.c, acct, writes)),
    },
    clearAccount: (acct, limit) => this.command(() => clearSyncAccount(this.c, acct, limit)),
  };

  // plans 131, 132: they read messages, so they wait for them
  readonly newMail: MailStore["newMail"] = {
    page: (want, after, limit) => this.read(() => newMailPage(this.c, want, after, limit)),
    consume: (want, messageIds) => this.command(() => consumeNewMail(this.c, want, messageIds)),
    clear: (want) => this.command(() => clearNewMail(this.c, want)),
    prune: (now) => this.command(() => pruneNewMail(this.c, now)),
  };

  private summaryClears = 0;

  private followupClears = 0;

  private digestClears = 0;
  /**
   * Needs you (plan 204, the second panel round): a plain read, unless a waiting thread starts like an acknowledgment;
   * then its message's body is read ahead, in a unit no command enters between reading it and deciding.
   */
  private async needs<V>(now: number, work: (walk: NeedsWalk) => V, accounts?: readonly number[]): Promise<V> {
    const quick = await this.read(() => {
      const walk = needsWalk(this.c, now, accounts);
      return walk.acks.size ? null : { value: work(walk) };
    });
    if (quick) return quick.value;
    return this.bodyCommand(async () => {
      await this.settled();
      return this.exclusive(async () => {
        const walk = needsWalk(this.c, now, accounts);
        await this.readBodies(walk.acks.values());
        return work(walk);
      });
    });
  }

  readonly today: MailStore["today"] = {
    // plan 240: the facts it recomputes read messages, so the commands wait for them as any command does
    shown: {
      list: () => this.early(() => listShown(this.c)),
      add: (s, sync) => this.command(() => withSync(this.c, addShown(this.c, s), (r) => r !== "full" && r.added !== null, sync)),
      remove: (key, id, mute, sync) => this.command(() => withSync(this.c, removeShown(this.c, key, id, mute), (r) => r.removed !== null, sync)),
    },
    waitingPage: (o) => this.needs(o.now, (walk) => waitingPage(this.c, o, walk), o.accounts),
    waitingAmong: (ids, now) => this.needs(now, (walk) => waitingAmong(this.c, ids, walk)),
    liveAmong: (ids) => this.read(() => liveAmong(this.c, ids)),
    // plan 210 (iteration 2): items and promises are early tables; a write is one command over both
    members: (keys) => this.early(() => itemMembers(this.c, keys)),
    link: (o) => this.command(() => linkItems(this.c, o)),
    act: (changes, sync) => this.command(() => withSync(this.c, actOnItems(this.c, changes), (r) => r !== null, sync)),
    restore: (snapshots, sync) => this.command(() => withSync(this.c, restoreItems(this.c, snapshots), (r) => r, sync)),
    // plan 210 (iteration 4, Change…): one command over both tables, as an act
    schedule: (changes, sync) => this.command(() => withSync(this.c, scheduleItems(this.c, changes), (r) => r !== null, sync)),
    unschedule: (snapshots, sync) => this.command(() => withSync(this.c, unscheduleItems(this.c, snapshots), (r) => r, sync)),
    identities: (o) => this.read(() => itemIdentities(this.c, o)),
    decided: (o) => this.read(() => decidedItems(this.c, o)),
    needsCount: (now) => this.needs(now, (walk) => needsCount(this.c, walk)),
    digestFacts: (ids) => this.read(() => digestFacts(this.c, ids)),
    digestLive: (ids) => this.read(() => digestLive(this.c, ids)),
    digestRead: (ids) => this.read(() => digestRead(this.c, ids)),
    messagesHere: (ids) => this.read(() => messagesHere(this.c, ids)),
    senders: (ids) => this.read(() => senders(this.c, ids)),
    fromOf: (ids) => this.read(() => fromOf(this.c, ids)),
    // plan 215: an act and its Undo are one command (the facts, the record and the reader's items together)
    waiting: {
      act: (o, sync) => this.command(() => withSync(this.c, actOnWaiting(this.c, o), (r) => r !== null, sync)),
      restore: (s, sync) => this.command(() => withSync(this.c, restoreWaiting(this.c, s), (r) => r !== null, sync)),
      applySynced: (o) => this.command(() => applySyncedWaiting(this.c, o)),
      recent: (o) => this.read(() => recentWaiting(this.c, o)),
      rows: (threads, now, o) => this.read(() => waitingRows(this.c, threads, now, o)),
      moments: (now, limit) => this.read(() => waitingMoments(this.c, now, limit)),
      donePage: (o) => this.read(() => waitingDonePage(this.c, o)),
    },
    digest: {
      get: (day) => this.read(() => getDigest(this.c, day)),
      latest: (day) => this.read(() => latestDigest(this.c, day)),
      begin: (day, watermark, pending, generation) => this.command(() => generation === this.digestClears && beginDigest(this.c, day, watermark, pending)),
      write: (row, generation) =>
        this.command(() => {
          if (generation !== this.digestClears) return false;
          writeDigest(this.c, row);
          return true;
        }),
      pendingDays: () => this.read(() => pendingDigestDays(this.c)),
      all: () => this.read(() => allDigests(this.c)),
      prune: (keepFrom) => this.command(() => pruneDigests(this.c, keepFrom)),
      clear: () => {
        this.digestClears++;
        return this.command(() => clearDigests(this.c));
      },
      clearGeneration: () => this.digestClears,
    },
  };
  private replyClears = 0;
  readonly replies: MailStore["replies"] = {
    get: (threadId) => this.read(() => getReply(this.c, threadId)),
    finish: (w) => this.command(() => (w.clearGeneration === this.replyClears ? finishReply(this.c, w) : "cleared")),
    transition: (threadId, from, to, sync) => this.command(() => withSync(this.c, transitionReply(this.c, threadId, from, to), (r) => r !== null, sync)),
    clear: () => {
      this.replyClears++;
      return this.command(() => clearReplies(this.c));
    },
    clearGeneration: () => this.replyClears,
  };
  readonly followups: MailStore["followups"] = {
    // plan 280: what reads or writes messages waits for them (as the dated reader's)
    owed: {
      marks: {
        page: (after, limit) => this.read(() => owedMarkPage(this.c, after, limit)),
        count: () => this.read(() => owedMarkCount(this.c)),
        queueScan: (ids, now) => this.command(() => queueOwedScan(this.c, ids, now)),
        requeue: (person, accountId, since, now) => this.command(() => requeueOwed(this.c, person, accountId, since, now)),
        consume: (id) => this.command(() => consumeOwedMark(this.c, id)),
        clear: () => this.command(() => clearOwedMarks(this.c)),
        prune: (now) => this.command(() => pruneOwedMarks(this.c, now)),
      },
      scanCandidates: (since, limit, accountId) => this.read(() => owedScanCandidates(this.c, since, limit, accountId)),
      source: (id) => this.read(() => owedSource(this.c, id)),
      openFor: (o) => this.read(() => openOwedFor(this.c, o)),
      readable: (ids, accountId) => this.read(() => readableOwed(this.c, ids, accountId)),
      finish: (w) => this.command(() => (w.clearGeneration === this.followupClears ? finishOwed(this.c, w) : "gone")),
    },
    marks: {
      page: (after, limit) => this.read(() => sentMarkPage(this.c, after, limit)),
      count: () => this.read(() => sentMarkCount(this.c)),
      queueScan: (ids, now) => this.command(() => queueScan(this.c, ids, now)),
      yoursIn: (ids) => this.read(() => sentMarksYoursIn(this.c, ids)),
      consume: (id) => this.command(() => void T(this.c, "ai_sent_mail").delete(id)),
      clear: () => this.command(() => {
        const marks = T(this.c, "ai_sent_mail");
        for (const r of marks.all()) marks.deleteRow(r);
      }),
      prune: (now) => this.command(() => pruneSentMarks(this.c, now)),
    },
    scanCandidates: (since, limit, accountId) => this.read(() => followupScanCandidates(this.c, since, limit, accountId)),
    source: (id, o) => this.read(() => followupSource(this.c, id, o?.alsoOwn)),
    finish: (w) => this.command(() => (w.clearGeneration === this.followupClears ? finishFollowups(this.c, w) : "gone")),
    active: () => this.early(() => activeFollowups(this.c)),
    ofThread: (id) => this.early(() => threadFollowups(this.c, id)),
    closedPage: (o) => this.early(() => closedFollowupPage(this.c, o)),
    get: (id) => this.early(() => getFollowup(this.c, id)),
    nextDue: () => this.early(() => nextFollowupDue(this.c)),
    makeDue: (now) => this.command(() => makeFollowupsDue(this.c, now)),
    claimNotice: (ids, now) => this.command(() => claimFollowupNotice(this.c, ids, now)),
    closeAnswered: (ids, now) => this.command(() => closeAnsweredFollowups(this.c, ids, now)),
    endTop: (ids) => this.command(() => endFollowupTop(this.c, ids)),
    // (plan 277: the thread records only, an early read)
    inTrashOrSpam: (ids) => this.early(() => followupsInTrashOrSpam(this.c, ids)),
    update: (id, revision, patch, sync) => this.command(() => withSync(this.c, updateFollowup(this.c, id, revision, patch), (r) => r !== null, sync)),
    // plan 320 §6 (G10b): each row's records only with that row
    restore: (rows) =>
      this.command(() => {
        const done = restoreFollowups(this.c, rows);
        for (const i of done) if (rows[i]!.sync) writeSyncChange(this.c, rows[i]!.sync!);
        return done.length;
      }),
    prune: (now) => this.command(() => pruneFollowups(this.c, now)),
    clear: () => this.command(() => {
      this.followupClears++;
      clearFollowups(this.c);
    }),
    clearGeneration: () => this.followupClears,
  };

  private datedClears = 0;
  // plan 204: what reads or writes messages waits for them; the items alone are early, as follow-ups'
  readonly dated: MailStore["dated"] = {
    // plan 210 (iteration 4): a small early table, as the items
    mutes: {
      list: () => this.early(() => datedMutes(this.c)),
      add: (m, sync) => this.command(() => withSync(this.c, addDatedMute(this.c, m), (r) => r === "added", sync)),
      remove: (on, key, sync) => this.command(() => withSync(this.c, removeDatedMute(this.c, on, key), (r) => r !== null, sync)),
    },
    marks: {
      page: (after, limit) => this.read(() => datedMarkPage(this.c, after, limit)),
      raw: (after, limit) => this.read(() => datedMarksRaw(this.c, after, limit)),
      count: () => this.read(() => datedMarkCount(this.c)),
      queueScan: (ids, now) => this.command(() => queueDatedScan(this.c, ids, now)),
      consume: (id) => this.command(() => void T(this.c, "ai_dated_mail").delete(id)),
      clear: () => this.command(() => {
        const marks = T(this.c, "ai_dated_mail");
        for (const r of marks.all()) marks.deleteRow(r);
      }),
      prune: (now) => this.command(() => pruneDatedMarks(this.c, now)),
      pendingOn: (threadId, before) => this.read(() => datedPendingOn(this.c, threadId, before)),
      among: (ids) => this.read(() => datedMarksAmong(this.c, ids)),
      claimLook: (id, now) => this.command(() => claimDatedLook(this.c, id, now)),
      releaseLook: (id, claimedAt) => this.command(() => releaseDatedLook(this.c, id, claimedAt)),
    },
    scanCandidates: (since, limit, accountId) => this.read(() => datedScanCandidates(this.c, since, limit, accountId)),
    source: (id) => this.read(() => datedSource(this.c, id)),
    openFor: (o) => this.early(() => openDatedFor(this.c, o)),
    finish: (w) => this.command(() => (w.clearGeneration === this.datedClears ? finishDated(this.c, w) : "gone")),
    active: () => this.early(() => activeDated(this.c)),
    ofThread: (id) => this.early(() => threadDated(this.c, id)),
    closedPage: (o) => this.early(() => closedDatedPage(this.c, o)),
    written: (keys) => this.early(() => datedWritten(this.c, keys)),
    trusted: (keys) => this.early(() => trustedSenders(this.c, keys)),
    get: (id) => this.early(() => getDated(this.c, id)),
    update: (id, revision, patch, schedule) => this.command(() => updateDated(this.c, id, revision, patch, schedule)),
    restore: (rows) => this.command(() => restoreDated(this.c, rows)),
    markEarly: (ids) => this.command(() => markDatedEarly(this.c, ids)),
    prune: (now) => this.command(() => pruneDated(this.c, now)),
    // the generation moves at once: a finish queued before it is refused, as on SQL
    clear: () => {
      this.datedClears++;
      return this.command(() => clearDated(this.c));
    },
    clearGeneration: () => this.datedClears,
  };

  // plan 484: late tables (the evidence and the rereads hang off what ingest and the dated reader write)
  readonly routes: MailStore["routes"] = {
    list: () => this.read(() => listRoutes(this.c)),
    of: (accountId) => this.read(() => routesOf(this.c, accountId)),
    remove: (accountId, address, now) => this.command(() => removeRoute(this.c, accountId, address, now)),
    restore: (accountId, address) => this.command(() => restoreRoute(this.c, accountId, address)),
    backfill: (o) => this.command(() => backfillRoutes(this.c, o.limit, o.now)),
    idle: () => this.read(() => routesIdle(this.c)),
    repairs: {
      pending: () => this.read(() => pendingRouteRepairs(this.c)),
      done: (accountId, address) => this.command(() => routeRepaired(this.c, accountId, address)),
      candidates: (o) => this.read(() => routeRepairCandidates(this.c, o)),
      eligible: (id) => this.read(() => routeRepairEligible(this.c, id)),
      queue: (ids, now) => this.command(() => queueRouteRereads(this.c, ids, now)),
      rereading: (id) => this.read(() => routeRereading(this.c, id)),
      reread: (id) => this.command(() => routeReread(this.c, id)),
    },
  };

  // plan 249: the record, the verdicts and the items are early tables; what reads or writes a mark waits for the messages
  readonly whatMatters: MailStore["whatMatters"] = {
    preferences: {
      get: () => this.early(() => getPreferences(this.c)),
      // with a records write, after the late tables (the mirror and the outbox) are loaded
      save: (next, expect, sync) => this.command(() => withSync(this.c, savePreferences(this.c, next, expect), (r) => r !== null, sync), { early: !sync }),
      draft: {
        get: () => this.early(() => getDraft(this.c)),
        put: (draft) => this.command(() => putDraft(this.c, draft), { early: true }),
      },
    },
    verdicts: {
      get: (targets) => this.early(() => getVerdicts(this.c, targets)),
      put: (rows, expect) => this.command(() => putVerdicts(this.c, rows, expect), { early: true }),
      prune: (basis, keep, max) => this.command(() => pruneVerdicts(this.c, basis, keep, max), { early: true }),
      clear: () => this.command(() => clearVerdicts(this.c), { early: true }),
    },
    wanted: {
      active: () => this.early(() => activeWanted(this.c)),
      get: (id) => this.early(() => getWanted(this.c, id)),
      ofThread: (id) => this.early(() => threadWanted(this.c, id)),
      finish: (w) => this.command(() => finishWanted(this.c, w)),
      act: (changes, sync) => this.command(() => withSync(this.c, actWanted(this.c, changes), (r) => r !== null, sync), { early: !sync }),
      restore: (before, sync) => this.command(() => withSync(this.c, restoreWanted(this.c, before), (r) => r, sync), { early: !sync }),
      reconcile: (current, now) => this.command(() => reconcileWanted(this.c, current, now), { early: true }),
      clear: () => this.command(() => clearWanted(this.c)),
      marks: {
        add: (m, now) => this.command(() => addWantedMark(this.c, m, now)),
        page: (limit) => this.read(() => wantedMarkPage(this.c, limit)),
        consume: (id) => this.command(() => void T(this.c, "wanted_marks").delete(id)),
        prune: (now) => this.command(() => pruneWantedMarks(this.c, now)),
        clearLook: () => this.command(() => clearLookMarks(this.c)),
        count: (source) => this.read(() => countWantedMarks(this.c, source)),
      },
      lookCandidates: (from, walk) => this.read(() => wantedLookCandidates(this.c, from, walk)),
    },
  };

  private askClears = 0;

  /**
   * Plan 141 revision 5: the query's whole predicate on each of these threads' messages, in slices: each its own unit
   * (commands run between them), at most a frame, and only as far as the work's limit.
   */
  private async askMatching(query: ResolvedSearch, threadIds: readonly number[], signal?: { readonly aborted: boolean }, workParts = ASK_MATCH_PARTS): Promise<{ ids: { id: number; threadId: number }[]; incomplete: boolean }> {
    const plan = await this.read(() => planScan(this.c, query));
    if (plan.impossible) return { ids: [], incomplete: false };
    const candidates = await this.read(() => askCandidates(this.c, threadIds).map((m) => m.id as number));
    let incomplete = candidates.length > ASK_MATCH_MESSAGES;
    const tests = searchTerms(query.query).filter((t) => t.field === "text").map((t) => ({ op: "contains" as const, value: t.value, prefix: t.prefix }));
    const messages = this.db.table<R>("messages");
    const ids: { id: number; threadId: number }[] = [];
    const walk = Math.min(candidates.length, ASK_MATCH_MESSAGES);
    let partsSeen = 0;
    for (let i = 0; i < walk; ) {
      if (signal?.aborted) return { ids, incomplete: true };
      await this.exclusive(async () => {
        const started = performance.now();
        while (i < walk && performance.now() - started < SCAN_SLICE_MS) {
          const chunk = candidates.slice(i, i + SCAN_CHUNK);
          if (plan.needsBodies) await this.readBodies(chunk);
          // a captured body is a unit of its own, so what waits behind it, and a stop, wait for one body at most
          const at = plan.needsBodies ? chunk.findIndex((id) => this.c.body(id)?.capture_id) : -1;
          const unit = at < 0 ? chunk : chunk.slice(0, at + 1);
          const capture = at < 0 ? null : (this.c.body(chunk[at]!)!.capture_id as string);
          const parts = capture === null ? 0 : (T(this.c, "body_captures").get(capture)?.token_parts as number | undefined) ?? 0;
          // past the work's limit a captured body isn't read, nor any after it, newest first as SQLite does; the answer says so
          partsSeen += parts;
          const reading = capture !== null && partsSeen <= workParts;
          if (capture !== null && !reading) incomplete = true;
          const prepared = reading ? await this.prepareBodyTests(tests, unit) : new Map();
          for (const id of unit) {
            const m = messages.get(id);
            if (!m) continue;
            let cols: ReturnType<typeof columnsOf> | null = null;
            const columns = () => {
              if (cols) return cols;
              const body = plan.needsBodies ? this.c.body(id) : null;
              cols = columnsOf(m, body?.body_text ?? null);
              if (body?.capture_id) cols.bodyTest = reading ? (value, prefix) => this.preparedBodyTest(prepared, body.capture_id!, "contains", value, prefix) : () => false;
              return cols;
            };
            if (plan.messageOk(m, columns)) ids.push({ id, threadId: m.thread_id });
          }
          i += unit.length;
          if (capture !== null) break;
        }
      });
      await this.o.platform.yield();
    }
    return { ids, incomplete };
  }

  readonly ask: MailStore["ask"] = {
    passages: (req) => this.bodyCommand(() => readPassages(req, {
      matching: (query, threadIds, signal, workParts) => this.askMatching(query, threadIds, signal, workParts),
      newest: (threadIds) => this.read(() => askNewest(this.c, threadIds)),
      headers: (ids) => this.read(() => askHeaders(this.c, ids)),
      text: (id) => this.exclusive(async () => {
        await this.readBodies([id]);
        const body = this.c.body(id);
        if (!body) return null;
        if (!body.capture_id) return (body.body_text as string | null | undefined) ?? null;
        return T(this.c, "body_captures").get(body.capture_id)!.text_parts === null ? null : this.bodyPartSource(body.capture_id, 0);
      }),
      yieldTo: () => this.o.platform.yield(),
    })),
    sourceStates: (ids) => this.read(() => new Map([...askHeaders(this.c, ids)].map(([id, m]) => [id, { state: m.spam ? "spam" : m.trash ? "trash" : "ok", threadId: m.threadId }] as const))),
    history: {
      // inside the command: commands run one at a time, so a clear can't land between the check and the write
      add: (write) => this.command(() => (write.clearGeneration === this.askClears ? addAskTurn(this.c, write) : null)),
      list: () => this.read(() => listAskConversations(this.c)),
      turns: (id) => this.read(() => askTurns(this.c, id)),
      turnCount: (id) => this.read(() => askTurnCount(this.c, id)),
      accountsOf: (id) => this.read(() => askAccountsOf(this.c, id)),
      remove: (id) => this.command(() => removeAskConversation(this.c, id)),
      restore: (copy) => this.command(() => restoreAskConversation(this.c, copy)),
      removeForAccount: (accountId) => this.command(() => removeAskForAccount(this.c, accountId)),
      clear: () => this.command(() => {
        this.askClears++;
        clearAsk(this.c);
      }),
      clearGeneration: () => this.askClears,
    },
  };

  readonly aiSummaries: MailStore["aiSummaries"] = {
    get: (threadId) => this.read(() => getSummary(this.c, threadId)),
    sources: (threadId) => this.read(() => summarySources(this.c, threadId)),
    readyBodies: (threadIds) => this.read(() => readySummaryBodies(this.c, threadIds)),
    text: (requests) => this.bodyCommand(() => this.exclusive(async () => {
      await this.readBodies(requests.map((r) => r.messageId));
      const out = new Map<number, string | null>();
      for (const { messageId, limit } of requests) {
        const body = this.c.body(messageId);
        if (!body) { out.set(messageId, null); continue; }
        if (!body.capture_id) { out.set(messageId, body.body_text?.slice(0, limit) ?? null); continue; }
        const capture = T(this.c, "body_captures").get(body.capture_id)!;
        out.set(messageId, capture.text_parts === null ? null : await bodyPrefix(this.bodyPartSource(body.capture_id, 0), limit));
      }
      return out;
    })),
    pending: (after, limit) => this.read(() => pendingSummaries(this.c, after, limit)),
    pendingCount: () => this.read(() => pendingSummaryCount(this.c)),
    lastFailure: () => this.read(() => lastSummaryFailure(this.c)),
    attempt: (threadId, kind, max, now) => this.command(() => attemptSummary(this.c, threadId, kind, max, now)),
    fail: (threadId, kind, now) => this.command(() => failSummary(this.c, threadId, kind, now)),
    drop: (threadId, expectThrough) => this.command(() => dropSummary(this.c, threadId, expectThrough)),
    // inside the command: commands run one at a time, so a clear can't land between the check and the write
    finish: (write) => this.command(() => (write.clearGeneration === this.summaryClears ? finishSummary(this.c, write) : "gone")),
    dropPending: () => this.command(() => dropPendingSummaries(this.c)),
    clear: () => {
      // at once, not when its turn comes: a finish queued ahead of it is about to write what this clears
      this.summaryClears++;
      return this.command(() => clearSummaries(this.c));
    },
    clearGeneration: () => this.summaryClears,
    prune: (now, maxRows) => this.command(() => pruneSummaries(this.c, now, maxRows)),
  };

  /** Plan 133: mail to these addresses exactly, over the account's sent rows, in slices: this is the backend's only thread. */
  private async exactSent(p: { addresses: readonly string[]; accountId?: number }): Promise<ExactProgress> {
    const addresses = new Set(p.addresses.map((a) => a.toLowerCase()));
    const out: ExactProgress = { refs: [], sawLong: false };
    if (!addresses.size) return out;
    const needles = sentNeedles([...addresses]);
    const ids = await this.read(() => sentIds(this.c, p.accountId));
    for (let i = 0; i < ids.length; i += WRITING_SLICE_ROWS) {
      if (i) await this.o.platform.yield();
      await this.read(() => exactInSlice(this.c, ids.slice(i, i + WRITING_SLICE_ROWS), { addresses, needles }, out));
    }
    return out;
  }

  readonly writing: MailStore["writing"] = {
    corpus: {
      headers: (p) => this.read(() => corpusHeaders(this.c, p)),
      texts: async (ids) => (await this.autocomplete.sentTexts(ids.slice(0, CORPUS_TEXTS_MAX))).map((t) => ({ id: t.id, text: t.text })),
      usable: (ids) => this.read(() => corpusUsable(this.c, ids)),
    },
    sentTo: async (p) => {
      const { refs, sawLong } = await this.exactSent(p);
      if (!refs.length) return { refs: [], state: sawLong && (await this.read(() => everWrittenTo(this.c, p.addresses))) ? "unavailable" : "none" };
      const usable = await this.read(() => refs.filter((r) => hasBody(this.c, r.id)));
      if (!usable.length) return { refs: [], state: "unavailable" };
      // what's left has a body in the database: read one at a time, for those it picks only
      const ranked = rankSentRefs(usable, usable.length);
      const kept: SentRef[] = [];
      for (let i = 0; i < ranked.length && kept.length < p.limit; i += CORPUS_TEXTS_MAX) {
        const chunk = ranked.slice(i, i + CORPUS_TEXTS_MAX);
        const texts = new Set((await this.writing.corpus.texts(chunk.map((r) => r.id))).filter((t) => t.text.length > 0).map((t) => t.id));
        for (const r of chunk) if (texts.has(r.id)) kept.push(r);
      }
      return kept.length ? { refs: kept.slice(0, p.limit), state: "found" } : { refs: [], state: "unavailable" };
    },
    sentHeadersTo: async (address, accounts) => {
      const tally = new SentHeadersTally(address);
      if (!tally.address || accounts?.length === 0) return tally.result(false);
      const needle = sentNeedles([tally.address])[0]!;
      const ids = await this.read(() => sentIdsIn(this.c, accounts));
      for (let i = 0; i < ids.length; i += WRITING_SLICE_ROWS) {
        if (i) await this.o.platform.yield();
        await this.read(() => sentHeadersInSlice(this.c, ids.slice(i, i + WRITING_SLICE_ROWS), needle, tally));
      }
      // every sent row read: nothing cuts it short here
      return tally.result(false);
    },
    threadsWith: async (p) => {
      const { refs } = await this.exactSent({ addresses: [p.address], ...(p.accountId !== undefined ? { accountId: p.accountId } : {}) });
      return this.read(() => {
        const latest = new Map<number, number>();
        const note = (threadId: number, date: number) => {
          if (threadId !== p.exclude && date > (latest.get(threadId) ?? -Infinity)) latest.set(threadId, date);
        };
        for (const r of refs) note(r.threadId, r.date);
        for (const r of fromAddress(this.c, p.address, p.accountId)) note(r.threadId, r.date);
        const threads = liveThreads(this.c, latest.keys());
        return [...latest].filter(([id]) => threads.has(id)).sort((a, b) => b[1] - a[1] || b[0] - a[0]).slice(0, p.limit).map(([id]) => id);
      });
    },
    threadContext: async (threadId, budget) => {
      const sources = await this.aiSummaries.sources(threadId);
      if (!sources) return null;
      return readThreadContext(sources, await this.read(() => threadRecipients(this.c, threadId)), budget, (requests) => this.aiSummaries.text(requests));
    },
    profiles: {
      read: (keys) => this.read(() => readProfiles(this.c, keys)),
      list: (p) => this.read(() => listProfiles(this.c, p)),
      commit: (c) => this.command(() => commitProfiles(this.c, c)),
      judge: (w) => this.command(() => judgeProfile(this.c, w)),
      edit: (e) => this.command(() => editProfile(this.c, e)),
      reset: (scopeKey, language) => this.command(() => resetProfile(this.c, scopeKey, language)),
      restore: (rows) => this.command(() => restoreProfiles(this.c, rows)),
      clearJudgments: (accountId) => this.command(() => clearJudgments(this.c, accountId)),
      clear: (stateKeys) => this.command(() => clearWriting(this.c, stateKeys)),
    },
    generations: {
      commit: (g) => this.command(() => commitGeneration(this.c, g)),
      forDraft: (draftId) => this.read(() => generationForDraft(this.c, draftId)),
      forMessage: (messageId) => this.read(() => generationForMessage(this.c, messageId)),
      pairs: (p) => this.read(() => generationPairs(this.c, p)),
    },
  };

  // plan 116: messages are read by most of these, so they wait for them (the list and the next due don't)
  readonly forwards: MailStore["forwards"] = {
    active: () => this.early(() => forwardsActive(this.c)),
    setCategory: (categoryId, forward, now, sync) => this.command(() => withSync(this.c, setCategoryForward(this.c, categoryId, forward, now), (r) => r !== null, sync)),
    plan: (p) => this.command(() => planForwards(this.c, p)),
    backlog: (p) => (p.plan ? this.command(() => forwardBacklog(this.c, p)) : this.read(() => forwardBacklog(this.c, p))),
    markedThrough: (accountId) => this.read(() => markedThrough(this.c, accountId)),
    settledThrough: (accountId) => this.read(() => settledThrough(this.c, accountId)),
    lastMark: () => this.read(() => lastMark(this.c)),
    eligiblePage: (now, after, limit) => this.read(() => eligiblePage(this.c, now, after, limit)),
    list: (_now, limit) => this.early(() => listForwards(this.c, limit)),
    holds: (now) => this.early(() => forwardHolds(this.c, now)),
    work: (now, limit, after) => this.read(() => forwardWork(this.c, now, limit, after)),
    waitingCount: () => this.early(() => waitingCount(this.c)),
    cancelWaiting: (upTo, now) => this.command(() => cancelWaiting(this.c, upTo, now)),
    filesReady: (p, now) => this.command(() => filesReady(this.c, p, now)),
    nextDue: (o) => this.early(() => nextForwardDue(this.c, o?.skipAccounts)),
    ruleGone: (rule, now) => this.command(() => forwardRuleGone(this.c, rule, now)),
    setSince: (rule, since) => this.command(() => {
      const table = T(this.c, rule.kind === "category" ? "categories" : "filters");
      const row = table.get(rule.id);
      const state = row ? readRuleState(row.forward_json) : null;
      if (!row || !state) return false;
      table.update(row, { forward_json: JSON.stringify({ ...state, since }) });
      return true;
    }),
    cancel: (ids, now) => this.command(() => cancelForwards(this.c, ids, now)),
    claim: (id, now, o) => this.command(() => claimForward(this.c, id, now, o)),
    waitForFiles: (id, until, now) => this.command(() => waitForFiles(this.c, id, until, now)),
    fail: (id, reason, now) => this.command(() => failForward(this.c, id, reason, now)),
    retry: (id, now, failedOps) => this.command(() => retryForward(this.c, id, now, failedOps)),
    approve: (rule, now) => this.command(() => approveRule(this.c, rule, now)),
    stop: (rule, now) => this.command(() => stopRule(this.c, rule, now)),
    prune: (now, o) => this.command(() => pruneForwards(this.c, now, o?.keepAccounts)),
    unfinishedSince: (accountId, o) => this.read(() => unfinishedSince(this.c, accountId, o.bodies, o.unplannedAfter)),
    leaveHome: (accountId, reason, now) => this.command(() => leaveHome(this.c, accountId, reason, now)),
    get: (id) => this.early(() => getForward(this.c, id)),
  };

  readonly scheduled: MailStore["scheduled"] = {
    list: () => this.early(() => listScheduled(this.c)),
    get: (draftId) => this.early(() => getScheduled(this.c, draftId)),
    // plan 435: a conditional one reads its conversation (late tables) for its lines
    put: (row, cap) => this.command(() => putScheduled(this.c, row, cap), { early: !row.unlessReply }),
    reschedule: (draftId, sendAt, expectedSendAt) => this.command(() => rescheduleScheduled(this.c, draftId, sendAt, expectedSendAt), { early: true }),
    fail: (expected, error, retryAt) => this.command(() => failScheduled(this.c, expected, error, retryAt), { early: true }),
    delete: (draftId, expected) => this.command(() => deleteScheduled(this.c, draftId, expected), { early: true }),
    share: (draftId, shared) => this.command(() => shareScheduled(this.c, draftId, shared), { early: true }),
    published: (draftId, syncId, revision) => this.command(() => publishedScheduled(this.c, draftId, syncId, revision), { early: true }),
    cancelLater: (draftId, syncId, at) => this.command(() => cancelLaterScheduled(this.c, draftId, syncId, at), { early: true }),
    settle: (draftId, syncId, outcome) => this.command(() => settleScheduled(this.c, draftId, syncId, outcome), { early: true }),
    // plan 435: reads the messages (late tables)
    replies: (q) => this.read(() => scheduledReplies(this.c, q)),
  };

  // plan 371
  readonly sharedSends: MailStore["sharedSends"] = {
    list: () => this.early(() => listSharedSends(this.c)),
    get: (sendId) => this.early(() => getSharedSend(this.c, sendId)),
    put: (row, now) => this.command(() => putSharedSend(this.c, row, now), { early: true }),
    delete: (sendId) => this.command(() => deleteSharedSend(this.c, sendId), { early: true }),
    reports: {
      list: () => this.early(() => listSendReports(this.c)),
      get: (sendId) => this.early(() => getSendReport(this.c, sendId)),
      byOp: (opId) => this.early(() => sendReportByOp(this.c, opId)),
      begin: (r) => this.command(() => beginSendReport(this.c, r), { early: true }),
      settle: (sendId, outcome, detail) => this.command(() => settleSendReport(this.c, sendId, outcome, detail), { early: true }),
      delete: (sendId) => this.command(() => deleteSendReport(this.c, sendId), { early: true }),
    },
    cancels: {
      list: () => this.early(() => listSendCancels(this.c)),
      delete: (sendId) => this.command(() => deleteSendCancel(this.c, sendId), { early: true }),
    },
  };

  readonly categories: MailStore["categories"] = {
    list: () => this.early(() => listCategories(this.c)),
    exists: (id) => this.early(() => T(this.c, "categories").has(id)),
    hasThreads: (id) => this.early(() => T(this.c, "thread_categories").by("fk_category_id", id).length > 0),
    create: (name, color, options, sync) => this.command(() => withSync(this.c, createCategory(this.c, name, color, options), () => true, sync)),
    update: (id, patch, sync) => this.command(() => withSync(this.c, updateCategory(this.c, id, patch), (c) => c !== null, sync)),
    reorder: (ids, sync) => this.command(() => withSync(this.c, reorderCategories(this.c, ids), () => true, sync)),
    delete: (id, sync) => this.command(() => {
      const existed = T(this.c, "categories").delete(id);
      // plan 116: what its trigger waited or held never goes
      forwardRuleGone(this.c, { kind: "category", id }, Date.now());
      withSync(this.c, existed, (x) => !!x, sync);
    }),
    createBatch: (categoryId, source, scope, now) => this.command(() => createBatch(this.c, categoryId, source, scope, now)),
    add: (a, sync) =>
      this.command(
        () => {
          const r = addToCategory(this.c, a);
          if (a.batchId != null) finishBatch(this.c, a.batchId, r.added.length);
          return withSync(this.c, r, (x) => x.added.length > 0, sync);
        },
        { prefetch: () => this.prefetchRoots(a.threadIds) },
      ),
    remove: (r, sync) => this.command(() => withSync(this.c, removeFromCategory(this.c, r), (x) => x.removed.length > 0, sync), { prefetch: () => this.prefetchRoots(r.threadIds) }),
    batchThreads: (batchId) => this.read(() => batchThreads(this.c, batchId)),
    undoBatchPart: (batchId, threadIds, now, sync) => this.command(() => withSync(this.c, undoBatchPart(this.c, batchId, threadIds, now), (x) => x.removed.length > 0, sync), { prefetch: () => this.prefetchRoots(threadIds) }),
    finishUndo: (batchId, now) => this.command(() => finishUndo(this.c, batchId, now)),
    beginMove: (m) => this.command(() => beginMove(this.c, m)),
    moveOutcome: (batchId) => this.read(() => moveOutcome(this.c, batchId)),
    movePhase: (batchId) => this.early(() => movePhase(this.c, batchId)),
    movePending: (batchId) => this.read(() => movePending(this.c, batchId)),
    unfinishedMoves: () => this.early(() => unfinishedMoves(this.c)),
    trainMoveSlice: (batchId, threadIds, now) => this.command(() => trainMoveSlice(this.c, batchId, threadIds, now), { prefetch: () => this.prefetchRoots(threadIds) }),
    abandonMove: (batchId) => this.command(() => abandonMove(this.c, batchId)),
    applyMoveSlice: (batchId, threadIds, now, sync) => this.command(() => withSync(this.c, applyMoveSlice(this.c, batchId, threadIds, now), () => true, sync)),
    undoMoveBegin: (batchId, now) => this.command(() => undoMoveBegin(this.c, batchId, now)),
    undoMoveSlice: (batchId, threadIds, now, sync) => this.command(() => withSync(this.c, undoMoveSlice(this.c, batchId, threadIds, now), () => true, sync), { prefetch: () => this.prefetchRoots(threadIds) }),
    restoreMoveSlice: (batchId, threadIds) => this.command(() => restoreMoveSlice(this.c, batchId, threadIds)),
    fillSyncIds: (limit) => this.command(() => fillSyncIds(this.c, limit)),
    setSyncId: (kind, id, syncId) => this.command(() => setSyncId(this.c, kind, id, syncId)),
    memberships: (threadIds) => this.early(() => threadMemberships(this.c, threadIds)),
    slicePreview: (batchId, threadIds) => this.read(() => batchSlicePreview(this.c, batchId, threadIds)),
    personFiled: (after, limit) => this.early(() => personFiledThreads(this.c, after, limit)),
    reconcileThread: (r, sync) => this.command(() => withSync(this.c, reconcileThreadCategories(this.c, r), () => true, sync), { prefetch: () => this.prefetchRoots([r.threadId]) }),
  };

  readonly similar: MailStore["similar"] = {
    // the message indexes (late tables) must be in
    offers: (threadIds, action) => this.read(() => similarOffers(this.c, threadIds, action)),
    scopes: (threadIds) => this.read(() => similarScopesOf(this.c, threadIds)),
    resolvePage: (scope, action, targets, cursor, limit) => this.read(() => resolveSimilarPage(this.c, scope, action, targets, cursor, limit)),
    kept: (threadIds) => this.read(() => keptThreads(this.c, threadIds)),
    roots: (threadIds) => this.read(() => rootRefs(this.c, threadIds).map((r) => r.messageId)),
    // a thread whose facts aren't computed yet (person null, before the backfill) may well be a person's
    automated: (threadIds) =>
      this.read(() => {
        const ids = [...new Set(threadIds)];
        return ids.length > 0 && ids.every((id) => T(this.c, "threads").get(id)?.person === 0);
      }),
  };

  readonly storage: MailStore["storage"] = {
    // the message tables (late) must be in
    threads: (after, limit) => this.read(() => storageThreads(this.c, after, limit)),
    // strict: what it removed is gone for good once it says so (Codex R7)
    remove: (r) => this.command(() => removeStorage(this.c, r)),
    collect: (now) =>
      this.command(() => {
        const accounting = assetAccounting(this.db);
        for (const a of T(this.c, "accounts").all()) {
          if (accounting.aged(a.id as number, now - 86_400_000).length) return cleanupAssets(idbAssets(this.db), a.id as number, now);
        }
        return false;
      }),
    // the browser's own measure of everything this origin keeps (it compacts IndexedDB itself)
    footprint: async () => {
      const usage = (await globalThis.navigator?.storage?.estimate?.())?.usage;
      return typeof usage === "number" ? { bytes: usage, free: 0 } : null;
    },
    compact: async () => ({ more: false, onRestart: false }),
    compactPending: async () => false,
  };

  readonly categorize: MailStore["categorize"] = {
    quickActions: async (categoryId, threadIds, model) => {
      await this.settled();
      return this.exclusive(async () => {
        await this.prefetchRoots(threadIds.slice(0, 200));
        return quickActions(this.c, categoryId, threadIds, model);
      });
    },
    countScope: async (categoryId, given, now) => this.bodyCommand(async () => {
      const scope = resolvable(given);
      if (scope.kind === "query") return countOf((await this.categorize.resolveScope(categoryId, scope, now, COUNT_CAP + 1)).length);
      return countOf((await this.read(() => scopeThreads(this.c, categoryId, scope, COUNT_CAP + 1)))!.length);
    }),
    resolveScope: async (categoryId, given, now, limit = -1) => this.bodyCommand(async () => {
      const scope = resolvable(given);
      // sender/domain/list scopes read the message indexes: the late tables must be in
      const prepared = await this.read(() => {
        const direct = scopeThreads(this.c, categoryId, scope);
        if (direct) return { ids: direct, search: null };
        if (scope.kind !== "query") return { ids: [], search: null };
        const search = this.resolve({ query: scope.query, now });
        return { ids: instantCovers(search) && this.instant?.at(this.revision()) ? this.queryIdsFromIndex(search, categoryId, limit) : null, search };
      });
      const ids = prepared.ids ?? await this.scan({ search: prepared.search!, limit: limit < 0 ? Number.MAX_SAFE_INTEGER : limit }, (found) => found, (t) => scopeOpen(this.c, categoryId, t), limit);
      return limit < 0 ? ids : ids.slice(0, limit);
    }),
    predict: async (threadId, model, mode, now) => {
      await this.settled();
      return this.exclusive(async () => {
        await this.prefetchRoots([threadId]);
        return predictThread(this.c, threadId, model, mode, now);
      });
    },
    pendingSuggestions: (o) => this.early(() => pendingSuggestions(this.c, o)),
    reject: (threadId, categoryId, now, sync) => this.command(() => withSync(this.c, rejectSuggestion(this.c, threadId, categoryId, now), () => true, sync), { prefetch: () => this.prefetchRoots([threadId]) }),
    stats: () => this.early(() => categoryStats(this.c)),
    loadSnapshot: () => this.early(() => ({ snapshot: loadSnapshot(this.c), fingerprint: examplesFingerprint(this.c) })),
    saveSnapshot: (s) => this.command(() => saveSnapshot(this.c, { ...s, fingerprint: examplesFingerprint(this.c) })),
    dropSnapshot: () => this.command(() => dropSnapshot(this.c)),
    backfillExamples: async (limit) => {
      await this.settled();
      let rows: R[] = [];
      return this.command(() => backfillExamples(this.c, rows), {
        prefetch: async () => {
          rows = backfillRows(this.c, limit);
          await this.prefetchRoots(rows.map((r) => r.thread_id as number));
        },
      });
    },
    examples: () => this.early(() => loadExamples(this.c)),
    examplesPage: (after, limit) => this.early(() => loadExamplesPage(this.c, after, limit)),
    backgroundCandidates: (now) => this.read(() => backgroundCandidates(this.c, now)),
    threadFeatures: async (threadIds) => {
      await this.settled();
      return this.exclusive(async () => {
        await this.prefetchRoots(threadIds);
        return threadFeatures(this.c, threadIds);
      });
    },
    backfillCandidates: (now) => this.read(() => backfillCandidates(this.c, now)),
    suggestBackfill: (r) => this.command(() => ({ touched: [...suggestBackfill(this.c, r).touched] }), { prefetch: () => this.prefetchRoots(r.threadIds) }),
    suggestionKeys: (o) => this.read(() => suggestionKeys(this.c, o)),
    recheckSuggestions: (r) => this.command(() => recheckSuggestions(this.c, r), { prefetch: () => this.prefetchRoots(r.pairs.map((p) => p.threadId)) }),
    matureDecisions: (now) => this.command(() => matureDecisions(this.c, now)),
    aiCandidate: (threadId) => this.read(() => aiCandidate(this.c, threadId)),
    vetoes: (threadId, sender, categoryIds, now) => this.read(() => vetoesFor(this.c, threadId, sender, categoryIds, now)),
    recordAiSuggestion: (s) =>
      this.command(() => {
        if (!aiCandidate(this.c, s.threadId)) return false;
        const v = vetoesFor(this.c, s.threadId, s.sender, [s.categoryId], s.now).get(s.categoryId);
        if (v?.hard || (v && senderVetoed(v)) || s.model.lookAlike(s.encoded)) return false;
        return T(this.c, "cls_decisions").insert({ thread_id: s.threadId, category_id: s.categoryId, kind: "suggest", p: s.p, explain_json: JSON.stringify(s.explain), at: s.now, outcome: null });
      }),
    recordAiFiling: (f) =>
      this.command(() => {
        const none = { outcome: "none" as const, deltas: [] };
        if (!aiCandidate(this.c, f.threadId)) return none;
        const v = vetoesFor(this.c, f.threadId, f.sender, [f.categoryId], f.now).get(f.categoryId);
        if (v?.hard || (v && senderVetoed(v)) || f.model.lookAlike(f.encoded)) return none;
        const bar = aiFilingBar(this.c, f.categoryId, f.sender);
        if (bar === "gone") return none;
        const decide = (kind: "auto" | "suggest", explain: typeof f.explain) => T(this.c, "cls_decisions").insert({ thread_id: f.threadId, category_id: f.categoryId, kind, p: f.p, explain_json: JSON.stringify(explain), at: f.now, outcome: null });
        if (bar === "suggest") {
          decide("suggest", f.suggestExplain);
          return { outcome: "suggested" as const, deltas: [] };
        }
        decide("auto", f.explain);
        T(this.c, "thread_categories").insert({ thread_id: f.threadId, category_id: f.categoryId, added_by: "auto", added_at: f.now, batch_id: null });
        return { outcome: "filed" as const, deltas: [{ op: "unbackground" as const, threadId: f.threadId }] };
      }),
    categoryEvidence: (o) => this.read(() => categoryEvidence(this.c, o)),
  };

  /** every match of a query through the index (bulk scopes read past one page) */
  private queryIdsFromIndex(search: ReturnType<IdbMailStore["resolve"]>, categoryId: number, limit: number): number[] {
    const revision = this.revision();
    const ram = this.instant!.at(revision)!;
    const threads = T(this.c, "threads");
    const out: number[] = [];
    let cursor: SearchCursor | undefined;
    do {
      const page = ram.search({ search, cursor, limit: 500 }, revision);
      for (const id of page.threadIds) if (scopeOpen(this.c, categoryId, threads.get(id))) out.push(id);
      cursor = page.nextCursor ?? undefined;
    } while (cursor && (limit < 0 || out.length < limit));
    return out;
  }

  // ───────────────────────────── accounts, owner, drafts, settings, secrets, learning ─────────────────────────────

  readonly accounts: MailStore["accounts"] = {
    list: () => this.early(() => listAccounts(this.c)),
    get: (id) => this.early(() => getAccount(this.c, id)),
    config: <V,>(id: number) => this.early(() => getAccountConfig<V>(this.c, id)),
    stamp: (id) =>
      this.early(() => {
        const r = T(this.c, "accounts").get(id);
        return r ? { id, email: r.email as string, createdAt: r.created_at as number } : null;
      }),
    create: (a) =>
      this.command(() => {
        const account = createAccount(this.c, a, a.now);
        // plan 17 (Codex R3): a new address of yours: every thread's facts are checked again, in slices
        startRescan(this.db);
        if (a.secret) T(this.c, "secrets").put({ name: `account:${account.id}:${a.secret.key}`, blob: a.secret.blob });
        const claimed = a.ownerClaim ? claimOwner(this.c, { ...a.ownerClaim, email: account.email, accountId: account.id }, a.now) : false;
        return { account, claimed };
      }),
    changeSender: (id, change) => this.command(() => {
      const { json, key, revoked, deleteLogin } = changeSenders(getAccount(this.c, id), change, (name) => (T(this.c, "secrets").get(name)?.blob as Uint8Array | undefined) ?? null);
      const accounts = T(this.c, "accounts");
      accounts.update(accounts.get(id)!, { native_senders: json });
      const secrets = T(this.c, "secrets");
      if (change.sealed) secrets.put({ name: key, blob: change.sealed });
      else if (deleteLogin) secrets.delete(key);
      if (revoked) {
        const scheduled = T(this.c, "scheduled_sends");
        const drafts = T(this.c, "drafts");
        for (const row of scheduled.all()) {
          const draft = drafts.get(row.draft_id);
          if (!row.sync_id && draft?.account_id === id && sameSender(draft.send_as, revoked)) scheduled.deleteRow(row);
        }
      }
    }, { check: change.check }),
    update: (id, patch, sync) => this.command(() => withSync(this.c, updateAccount(this.c, id, patch), (a) => a !== null, sync)),
    reorder: (ids) => this.command(() => reorderAccounts(this.c, ids)),
    remove: (id) => this.bodyCommand(async () => {
      // its Terno calendar stays, unbound (the key's SET NULL): the calendar's rows must be in memory for it
      await this.calendarLoaded();
      for (const row of await this.early(() => idbRecipientReceipts(this.db).all().filter((r) => r.accountId === id))) while (await this.recipientReceipts.retireSlice(row.opId, true)) await this.o.platform.yield();
      for (const row of await this.early(() => idbSendCopies(this.db).all().filter((r) => r.accountId === id))) while (await this.sendCopies.forgetSlice(row.opId, true)) await this.o.platform.yield();
      for (const row of await this.early(() => idbRecipientReceipts(this.db).all().filter((r) => r.accountId === id))) await this.recipientReceipts.finishRetire(row.opId);
      return this.command(() => {
        T(this.c, "accounts").delete(id);
        // plan 17 (Codex R3, R5): one address fewer, and its replies gone: every thread's facts are checked again
        startRescan(this.db);
        const secrets = T(this.c, "secrets");
        // a Map skips entries deleted while iterating
        for (const s of secrets.all()) if (String(s.name).startsWith(`account:${id}:`)) secrets.deleteRow(s);
        this.providerStores.delete(id);
      });
    }),
    admitOAuth: (stamp, input) => {
      const admission = { ...input }; stamp = { ...stamp };
      return this.command(() => {
      const account = T(this.c, "accounts").get(stamp.id);
      const config = getAccountConfig<Record<string, unknown>>(this.c, stamp.id)?.config;
      const kind = account?.kind as string | undefined;
      if (!account || account.email !== stamp.email || account.created_at !== stamp.createdAt || !isOAuthKind(kind) || !oauthAdmits(kind, config, admission)) return false;
      const next = oauthAdmittedConfig(kind, config!, admission.subject);
      if (next) T(this.c, "accounts").update(account, { provider_config: JSON.stringify(next) });
      return true;
      }, { early: true, check: () => { if (admission.eligible && !admission.eligible()) throw new CredentialAdmissionExpired(); } });
    },
    setSyncState: (id, patch) =>
      this.command(() => {
        const accounts = T(this.c, "accounts");
        const r = accounts.get(id);
        if (r) accounts.update(r, { sync_state: JSON.stringify({ ...getAccount(this.c, id)!.syncState, ...patch }) });
      }),
    setProviderConfig: (id, config) =>
      this.command(() => {
        const accounts = T(this.c, "accounts");
        const r = accounts.get(id);
        if (r) accounts.update(r, { provider_config: JSON.stringify(config) });
      }),
    // merged into the latest stored config in one command: preferences saved meanwhile stay
    setCursor: (id, cursor, check) =>
      this.command(() => {
        check?.();
        const accounts = T(this.c, "accounts");
        const r = accounts.get(id);
        if (r) accounts.update(r, { provider_config: JSON.stringify({ ...(JSON.parse(r.provider_config) as object), cursor }) });
      }),
  };

  readonly owner: MailStore["owner"] = {
    get: () => this.early(() => getOwner(this.c)),
    confirm: (o) => {
      const stamp = { ...o.stamp }, claim = { ...o.claim, evidence: { ...o.claim.evidence } }, now = o.now;
      const secret = { kind: "retain" as const, oauth: o.secret.oauth && { kind: o.secret.oauth.kind, expectedSubject: o.secret.oauth.subject, subject: o.secret.oauth.subject }, name: o.secret.name, expectedBlob: Uint8Array.from(o.secret.kind === "retain" ? o.secret.expectedBlob : o.secret.blob) };
      return this.early(() => {
        const r = T(this.c, "owner").get(1);
        return !!r && r.account_id === claim.accountId && r.email === claim.email.toLowerCase() && r.display_name === claim.displayName && r.provider === claim.provider && r.verified_by === claim.verifiedBy && r.evidence_json === JSON.stringify(claim.evidence) && r.verified_at === now && r.updated_at === now && this.commitSecret(secret, { ...stamp, id: claim.accountId });
      });
    },
    change: (o) => {
      const stamp = { ...o.stamp }, claim = { ...o.claim, evidence: { ...o.claim.evidence } }, eligible = o.eligible;
      const secret = o.secret.kind === "retain" ? { ...o.secret, expectedBlob: Uint8Array.from(o.secret.expectedBlob) } : { ...o.secret, expectedBlob: o.secret.expectedBlob && Uint8Array.from(o.secret.expectedBlob), blob: Uint8Array.from(o.secret.blob) };
      return this.command(() => {
        const r = T(this.c, "accounts").get(claim.accountId);
        if (!r || r.created_at !== stamp.createdAt || r.email !== stamp.email) throw new RpcError("NOT_FOUND", L("errors.accountRemovedWhileVerifying", { email: stamp.email }));
        if (eligible && eligible() !== true) return false;
        if (!this.commitSecret(secret, { ...stamp, id: claim.accountId })) return false;
        changeOwner(this.c, claim, o.reason, o.now);
        return true;
      }, { check: () => { if ((eligible && eligible() !== true) || (secret.oauth?.eligible && !secret.oauth.eligible())) throw new CredentialAdmissionExpired(); } });
    },
  };

  readonly drafts: MailStore["drafts"] = {
    save: (d, now) => this.command(() => saveDraft(this.c, d, now)),
    // waits for the messages: an orphan (its original gone) is told apart from a draft whose original is loading
    list: (options) => this.read(() => listDrafts(this.c, options)),
    listForThread: (threadId, options) => this.read(() => listDraftsForThread(this.c, threadId, options)),
    sourceContext: (id) => this.read(() => {
      const message = T(this.c, "messages").get(id);
      const thread = message ? T(this.c, "threads").get(message.thread_id) : undefined;
      return message && thread && message.account_id === thread.account_id ? { threadId: thread.id, accountId: thread.account_id } : null;
    }),
    delete: (id, generation, revision) => this.command(() => {
      const drafts = T(this.c, "drafts");
      const row = drafts.get(id);
      if (row && generation !== undefined && (row.generation ?? "") !== generation) throw new RpcError("STALE", L("errors.draftGone"), { reason: "draftMissing" });
      // plan 299: with a revision, only that revision (an agent's delete never takes a save made after it looked)
      if (row && generation !== undefined && revision !== undefined && row.revision !== revision) throw new RpcError("STALE", L("errors.draftGone"), { reason: "draftChanged" });
      // plan 371 (Astra's review 6): a shared scheduled send going with its draft leaves its cancel for the server
      if (row) keepCancel(this.c, id);
      drafts.delete(id);
    }),
    messageRef: (id) => this.read(() => (T(this.c, "messages").get(id)?.rfc_message_id as string | null | undefined) ?? null),
    messageSource: (id) =>
      this.read(() => {
        const m = T(this.c, "messages").get(id);
        return m ? { rfcMessageId: (m.rfc_message_id as string | null | undefined) ?? null, accountId: m.account_id as number } : null;
      }),
    findMessage: (accountId, rfc) =>
      this.read(() => {
        const id = canonicalMessageId(rfc) ?? "";
        const m = T(this.c, "messages")
          .by("rfc", accountId, id)
          .sort((x, y) => y.id - x.id)[0];
        return m ? { id: m.id as number, threadId: m.thread_id as number } : null;
      }),
  };

  readonly links: MailStore["links"] = {
    find: (rfc) => this.read(() => findLinked(this.c, rfc)),
    newest: (threadIds) => this.read(() => newestLinked(this.c, threadIds)),
  };

  // plan 464
  readonly invitations: MailStore["invitations"] = {
    get: (accountId, keys) => this.read(() => invitationRecords(this.c, accountId, keys)),
    noteSeen: (accountId, revisions) => this.command(() => noteSeenRows(idbInvitationRows(this.c), accountId, revisions)),
  };

  // plan 475: the calendar's tables load the first time it's used (Calendar on), after the rest
  private calendarLoad: Promise<void> | null = null;
  private calendarLoaded(): Promise<void> {
    this.calendarLoad ??= this.loaded.then(async () => {
      await loadAll(this.idb, this.db, {}, ON_DEMAND_TABLES, () => this.o.platform.yield());
    });
    return this.calendarLoad;
  }
  /** for tests: whether the calendar's rows are in memory */
  get calendarInMemory(): boolean {
    return this.calendarLoad !== null;
  }

  readonly calendar: MailStore["calendar"] = calendarStore(
    async (fn) => (await this.calendarLoaded(), this.read(() => fn(idbCalendarRows(this.c)))),
    async (fn) => (await this.calendarLoaded(), this.command(() => fn(idbCalendarRows(this.c)))),
  );

  // plan 282: Put away
  readonly putAway: MailStore["putAway"] = {
    of: (threadId, now) => this.read(() => placementOf(this.c, threadId, now)),
    byRule: (filterId, hash, now, accounts) => this.read(() => placementsByRule(this.c, filterId, hash, now, accounts)),
    inInbox: (threadIds) => this.read(() => [...inboxVisible(this.c, threadIds)]),
    page: (p) => this.read(() => placementPage(this.c, p)),
    needsLook: (p) => this.read(() => placementsNeedingLook(this.c, p)),
    release: (threadIds) => this.command(() => releaseHiddenFilings(this.c, threadIds)),
    refile: (rows) => this.command(() => refileHiddenFilings(this.c, rows)),
    keep: (p, sync) => this.command(() => withSync(this.c, keepSender(this.c, p), (r) => r.added, sync)),
    unkeep: (p, sync) => this.command(() => withSync(this.c, unkeepSender(this.c, p), () => p.added, sync)),
    kept: () => this.read(() => listKeptSenders(this.c)),
    removeKept: (categoryId, sender, sync) => this.command(() => withSync(this.c, removeKeptSender(this.c, categoryId, sender), (r) => r, sync)),
  };

  readonly providerCooldown: MailStore["providerCooldown"] = {
    read: () => this.cooldownAction(() => this.early(() => { const encoded = getSetting<string | null>(this.c, PROVIDER_COOLDOWN_KEY, null); decodeCooldown(encoded); return encoded; })),
    update: (fn) => this.cooldownAction(() => this.command(() => {
      const current = getSetting<string | null>(this.c, PROVIDER_COOLDOWN_KEY, null);
      decodeCooldown(current);
      const next = fn(current);
      if (!next || typeof next !== "object" || "then" in next) throw new Error("Cooldown callback must be synchronous");
      if (next.result !== null && (typeof next.result === "object" || typeof next.result === "function") && "then" in next.result) throw new Error("Cooldown result must be synchronous");
      encodeCooldown(decodeCooldown(next.encoded));
      setSetting(this.c, PROVIDER_COOLDOWN_KEY, next.encoded);
      return next.result;
    }, { early: true })),
    bind: (input, mailboxKey, current = () => true) => {
      const captured = { ...input };
      return this.cooldownAction(async () => {
        const stamp = captured;
        if (!mailboxKeyValid(mailboxKey)) throw new Error("Invalid private mailbox key");
        const digest = await mailboxDigest(stamp.email, (bytes) => crypto.subtle.digest("SHA-256", bytes));
        if (digest !== mailboxKey) return false;
        return this.command(() => {
          const account = T(this.c, "accounts").get(stamp.id);
          if (!current() || !account || !isOAuthKind(account.kind as string) || account.email !== stamp.email || account.created_at !== stamp.createdAt) return false;
          const next = bindCooldown(getSetting<string | null>(this.c, PROVIDER_COOLDOWN_KEY, null), stamp, digest, mailboxKey);
          setSetting(this.c, PROVIDER_COOLDOWN_KEY, next);
          return decodeCooldown(next).bindings.some((b) => b.id === stamp.id && b.createdAt === stamp.createdAt && b.mailboxKey === mailboxKey && b.emailDigest === digest);
        }, { early: true });
      });
    },
  };

  readonly settings: MailStore["settings"] = {
    get: <V,>(key: string, fallback: V) => this.early(() => getSetting(this.c, key, fallback)),
    set: (key, value) => this.command(() => setSetting(this.c, key, value)),
    update: <V, Res>(key: string, fallback: V, fn: (current: V) => { value: V; result: Res }, sync?: SyncChange | null) =>
      this.command(() => {
        const { value, result } = fn(getSetting(this.c, key, fallback));
        setSetting(this.c, key, value);
        if (sync) writeSyncChange(this.c, sync);
        return result;
      }),
  };

  private commitSecret(intent: import("@terno/store").SecretIntent, stamp: { id: number; email: string; createdAt: number }): boolean {
    const account = T(this.c, "accounts").get(stamp.id);
    if (!account || account.email !== stamp.email || account.created_at !== stamp.createdAt) return false;
    const config = getAccountConfig<Record<string, unknown>>(this.c, stamp.id)?.config;
    const kind = account.kind as string;
    if (intent.oauth && !oauthAdmits(kind, config, intent.oauth)) return false;
    const secrets = T(this.c, "secrets");
    const current = secrets.get(intent.name)?.blob as Uint8Array | undefined;
    const expected = intent.expectedBlob;
    if (expected === null ? current !== undefined : !current || current.length !== expected.length || !current.every((b, i) => b === expected[i])) return false;
    const admitted = intent.oauth && isOAuthKind(kind) ? oauthAdmittedConfig(kind, config!, intent.oauth.subject) : null;
    if (admitted) T(this.c, "accounts").update(account, { provider_config: JSON.stringify(admitted) });
    if (intent.kind === "replace" && (!current || current.length !== intent.blob.length || !current.every((b, i) => b === intent.blob[i]))) secrets.put({ name: intent.name, blob: intent.blob });
    return true;
  }

  readonly secrets: MailStore["secrets"] = {
    commit: (intent, stamp) => {
      const copy = intent.kind === "retain" ? { ...intent, expectedBlob: Uint8Array.from(intent.expectedBlob) } : { ...intent, expectedBlob: intent.expectedBlob && Uint8Array.from(intent.expectedBlob), blob: Uint8Array.from(intent.blob) };
      const account = { ...stamp };
      return this.command(() => this.commitSecret(copy, account), { early: true, check: () => { if (copy.oauth?.eligible && !copy.oauth.eligible()) throw new CredentialAdmissionExpired(); } });
    },
    names: () => this.early(() => [...T(this.c, "secrets").all()].map((s) => String(s.name)).sort()),
    get: (name) => this.early(() => (T(this.c, "secrets").get(name)?.blob as Uint8Array | undefined) ?? null),
    has: (name) => this.early(() => T(this.c, "secrets").has(name)),
    put: (name, blob) => this.command(() => void T(this.c, "secrets").put({ name, blob })),
    replace: (name, expectedBlob, nextBlob, accountStamp) => {
      const expected = Uint8Array.from(expectedBlob), next = Uint8Array.from(nextBlob);
      const stamp = accountStamp ? { ...accountStamp } : undefined;
      return this.command(() => {
        if (stamp) {
          const account = T(this.c, "accounts").get(stamp.id);
          if (!account || account.email !== stamp.email || account.created_at !== stamp.createdAt) return false;
        }
        const secrets = T(this.c, "secrets");
        const blob = secrets.get(name)?.blob as Uint8Array | undefined;
        if (!blob || blob.length !== expected.length || !blob.every((b, i) => b === expected[i])) return false;
        if (expected.length !== next.length || !expected.every((b, i) => b === next[i])) secrets.put({ name, blob: next });
        return true;
      }, { early: true });
    },
    delete: (name) => this.command(() => void T(this.c, "secrets").delete(name)),
    remove: (name, expectedBlob) => {
      const expected = Uint8Array.from(expectedBlob);
      return this.command(() => {
        const secrets = T(this.c, "secrets");
        const blob = secrets.get(name)?.blob as Uint8Array | undefined;
        if (!blob || blob.length !== expected.length || !blob.every((b, i) => b === expected[i])) return false;
        secrets.delete(name);
        return true;
      }, { early: true });
    },
  };

  readonly learning: MailStore["learning"] = {
    actionsSince: (since) => this.read(() => loadUserActions(this.c, since)),
    excludedKeys: () =>
      this.read(() => new Set([...[...T(this.c, "dismissed_suggestions").all()].map((r) => r.key as string), ...[...T(this.c, "filters").all()].map((f) => f.learned_key as string | null).filter((k): k is string => !!k)])),
    dismissed: () => this.read(() => [...T(this.c, "dismissed_suggestions").all()].map((r) => ({ key: r.key as string, at: r.at as number }))),
    dismiss: (key, now, sync) => this.command(() => void withSync(this.c, T(this.c, "dismissed_suggestions").put({ key, at: now }), () => true, sync)),
  };

  providerStore(accountId: number): ProviderStore {
    let s = this.providerStores.get(accountId);
    if (!s) this.providerStores.set(accountId, (s = new IdbProviderStore(this.c, accountId, (a,after,state) => this.exclusive(() => idbCapturePage(this.idb,a,after,state)), (fn, options) => this.command(fn, options), (fn) => this.read(fn), (after) => this.exclusive(() => idbCachedPage(this.idb, this.c, accountId, after)), (request) => this.exclusive(() => idbFlagSnapshots(this.idb, idbFlags(this.c), accountId, request)))));
    if (!Object.prototype.hasOwnProperty.call(s, "setting")) {
      const read = s.setting.bind(s);
      s.setting = <V,>(key: string): Promise<V | null> => key === PROVIDER_COOLDOWN_KEY ? Promise.resolve(null) : read<V>(key);
    }
    return s;
  }

  // ───────────────────────────── debug, dev ─────────────────────────────

  readonly debug: MailStore["debug"] = {
    snapshot: async () => this.bodyCommand(async () => {
      await this.settled();
      return this.exclusive(async () => {
        await this.readBodies([...T(this.c, "messages").rows.keys()].map(Number));
        const snap = storeSnapshot(this.c);
        for (const message of snap.messages) {
          const body = this.c.body(message.id);
          if (!body?.capture_id) continue;
          const capture = T(this.c, "body_captures").get(body.capture_id)!;
          message.bodyText = capture.text_parts === null ? null : await assembleBody(this.bodyPartSource(body.capture_id, 0));
          const doc = snap.search.messages.find((doc) => doc.messageId === message.id); if (doc) { doc.body = message.bodyText ?? ""; doc.releaseBody?.(); delete doc.releaseBody; delete doc.bodyTokenParts; }
        }
        this.evictBodies();
        return snap;
      });
    }),
    verify: async () => {
      await this.settled();
      // memory and IndexedDB hold the same rows, and every index agrees with its table
      await this.exclusive(async () => {
        await this.calendarLoaded();
        const stored = await readAll(this.idb, this.o.platform);
        for (const [name, rows] of stored) {
          const t = this.db.table<R>(name);
          if (rows.length !== t.size) throw new Error(`${name}: ${rows.length} rows in IndexedDB, ${t.size} in memory`);
          for (const row of rows) {
            const mine = t.rows.get(t.keyOfRow(row));
            if (!mine || JSON.stringify(mine, bytes) !== JSON.stringify(row, bytes)) throw new Error(`${name}: row ${String(t.keyOfRow(row))} differs between IndexedDB and memory`);
          }
        }
        const threads = T(this.c, "threads");
        const order = this.c.order.current(threads);
        if (order.length !== threads.size) throw new Error("the recency order lost a thread");
        for (let i = 1; i < order.length; i++) {
          const a = threads.get(order[i - 1]!)!;
          const b = threads.get(order[i]!)!;
          if (a.last_date < b.last_date || (a.last_date === b.last_date && a.id < b.id)) throw new Error("the recency order is out of order");
        }
        // each filter's order is the recency order's threads it keeps, exactly; its scope ids are those threads, ascending
        for (const f of LIST_FILTERS) {
          const filtered = this.c.filterOrders[f].current(threads);
          const expected = order.filter((id) => FILTER_TEST[f](threads.get(id)));
          if (filtered.length !== expected.length || filtered.some((id, i) => id !== expected[i])) throw new Error(`the ${f} order differs from the recency order's ${f} threads`);
          const scoped = this.c.scopes.matching(this.c, f);
          const ascending = [...expected].sort((a, b) => a - b);
          if (scoped.length !== ascending.length || scoped.some((id, i) => id !== ascending[i])) throw new Error(`the ${f} scope ids differ from the ${f} threads`);
        }
      });
    },
    resetFacts: () => this.command(() => resetFacts(this.db)),
    stampRules: (version) => this.command(() => stampRules(this.db, version)),
  };

  // ───────────────────────────── facts (plan 17) ─────────────────────────────

  /** Backfill slices are commands on the late tables: they wait for messages to load (R10), like every unit that reads them. */
  readonly facts: MailStore["facts"] = {
    backfill: ({ limit }) => this.command(() => backfillSlice(this.db, this.c.facts, this.c.order, limit, this.c.newsletters), { durability: "relaxed" }),
    idle: () => this.early(() => factsIdle(this.db, this.c.facts, this.c.newsletters)),
    // plan 278: the facts it recomputes read messages, so the changes wait for them as any command does
    rules: {
      list: () => this.early(() => listRules(this.c)),
      set: (r, sync) => this.command(() => withSync(this.c, setRule(this.c, r), (x) => x !== "full" && x.set !== null, sync)),
      remove: (key, id, sync) => this.command(() => withSync(this.c, removeRule(this.c, key, id), (x) => x.removed !== null, sync)),
      restore: (key, expect, to, sync) => this.command(() => withSync(this.c, restoreRule(this.c, key, expect, to), (x) => x.restored, sync)),
    },
  };

  readonly tabs: MailStore["tabs"] = {
    backfill: ({ limit }) => this.command(() => tabsSlice(this.db, limit), { durability: "relaxed" }),
    idle: () => this.early(() => tabsIdle(this.db)),
  };

  readonly dev: MailStore["dev"] = {
    seed: async (data, options) => {
      const dataset = data as MockDataset;
      const now = options.now ?? Date.now();
      const rate = options.categorizeRate ?? 0.7;
      this.seeding = true;
      try {
        const accountIds = await this.command(() => dataset.accounts.map((a) => createAccount(this.c, { kind: a.kind, email: a.email, displayName: a.displayName, color: a.color }, now).id));
        // plan 68: listed before the mail, so IMAP locations in them are membership as they're written
        await this.command(() => dataset.accounts.forEach((a, i) => a.folders && replaceFolders(this.c, accountIds[i]!, a.folders.map(({ key, path, selectable }) => ({ key, path, selectable })))));
        const categories = await this.command(() => dataset.categories.map((cat) => ({ ...cat, id: createCategory(this.c, cat.name, cat.color).id })));
        const threadTags = new Map<number, Set<string>>();
        for (let i = 0; i < dataset.messages.length; i += 1000) {
          const chunk = dataset.messages.slice(i, i + 1000);
          await this.command(
            () => {
              const result = ingestMessages(this.c, chunk.map((m) => ({ ...m, accountId: accountIds[m.accountIndex]! })), now);
              const messages = T(this.c, "messages");
              result.inserted.forEach((messageId, j) => {
                const threadId = messages.get(messageId)!.thread_id as number;
                const tags = threadTags.get(threadId) ?? new Set();
                for (const t of chunk[j]!.tags) tags.add(t);
                threadTags.set(threadId, tags);
              });
            },
            { durability: "relaxed" },
          );
          await this.o.platform.yield();
        }
        const keep = (threadId: number) => ((threadId * 2654435761) >>> 0) / 4294967296 < rate;
        for (const cat of categories) {
          const ids = [...threadTags].filter(([id, tags]) => keep(id) && cat.tags.some((t) => tags.has(t))).map(([id]) => id);
          await this.categories.add({ categoryId: cat.id, threadIds: ids, addedBy: "user", now });
        }
        if (options.learningSignals) {
          await this.command(() => {
            const brew = [...new Set(T(this.c, "messages").by("from", options.learningSender ?? "crew@morningbrew.com").sort((x, y) => y.date - x.date || y.id - x.id).map((m) => m.thread_id as number))].slice(0, 8);
            recordUserActions(this.c, brew, "archive", now - 86_400_000);
          });
        }
        return { accountIds, categoryIds: categories.map((cat) => cat.id), messageCount: T(this.c, "messages").size, threadCount: T(this.c, "threads").size };
      } finally {
        this.seeding = false;
        this.evictBodies();
      }
    },
  };
}

/** plan 68: an upgrade's folder backfill: threads per batch, and the time a command keeps taking batches */

const bodyBytes = (r: R) => 2 * ((r.body_text?.length ?? 0) + (r.body_html?.length ?? 0) + (r.body_preview?.length ?? 0));

/** Uint8Arrays compared by content */
const bytes = (_k: string, v: unknown) => (v instanceof Uint8Array ? [...v] : v);

function storeSnapshot(c: Ctx): StoreSnapshot {
  const b = (v: unknown) => v === 1;
  const byId = <X extends R>(rows: Iterable<X>) => [...rows].sort((x, y) => x.id - y.id);
  const memberships = [...T(c, "thread_categories").all()].sort((x, y) => x.thread_id - y.thread_id || x.category_id - y.category_id);
  const cats = new Map<number, number[]>();
  for (const r of memberships) cats.set(r.thread_id, [...(cats.get(r.thread_id) ?? []), r.category_id]);
  const messages = byId(T(c, "messages").all());
  const threads = byId(T(c, "threads").all());
  return {
    accounts: byId(T(c, "accounts").all()).map((a) => ({ id: a.id, email: a.email, display_name: a.display_name })),
    categories: byId(T(c, "categories").all()).map((x) => ({ id: x.id, name: x.name })),
    messages: messages.map((m) => ({
      id: m.id,
      threadId: m.thread_id,
      accountId: m.account_id,
      providerMsgId: m.provider_msg_id,
      rfcMessageId: m.rfc_message_id,
      date: m.date,
      fromName: m.from_name,
      fromEmail: m.from_email,
      recipients: m.recipients_text,
      subject: m.subject,
      bodyText: c.body(m.id)?.body_text ?? null,
      bodyState: m.body_state,
      listId: m.list_id,
      hasAttachments: b(m.has_attachments),
      isRead: b(m.is_read),
      isStarred: b(m.is_starred),
      inInbox: b(m.in_inbox),
      isSent: b(m.is_sent),
      isDraft: b(m.is_draft),
      isTrash: b(m.is_trash),
      isSpam: b(m.is_spam),
      toJson: m.to_json,
      ccJson: m.cc_json,
      replyToJson: m.reply_to_json ?? "[]",
      isBulk: b(m.is_bulk ?? 0),
      unsubscribe: m.unsubscribe ?? null,
      gmailLabels: m.gmail_labels ?? null,
      inReplyTo: m.in_reply_to ?? null,
      references: JSON.parse(m.references_json) as string[],
    })),
    threads: threads.map((t) => ({
      id: t.id,
      accountId: t.account_id,
      providerThreadId: t.provider_thread_id,
      subject: t.subject,
      snippet: t.snippet,
      lastDate: t.last_date,
      lastFromName: t.last_from_name,
      lastFromEmail: t.last_from_email,
      messageCount: t.message_count,
      unreadCount: t.unread_count,
      hasAttachments: b(t.has_attachments),
      isStarred: b(t.is_starred),
      inInbox: b(t.in_inbox),
      hasSent: b(t.has_sent),
      inTrash: b(t.in_trash),
      inSpam: b(t.in_spam),
      categoryIds: cats.get(t.id) ?? [],
      person: t.person == null ? null : t.person === 1,
      waitingSince: t.waiting_since ?? null,
    })),
    memberships: memberships.map((r) => ({ threadId: r.thread_id, categoryId: r.category_id, addedBy: r.added_by, batchId: r.batch_id })),
    examples: [...T(c, "cls_examples").all()]
      .sort((x, y) => x.thread_id - y.thread_id || x.category_id - y.category_id)
      .map((e) => ({ threadId: e.thread_id, categoryId: e.category_id, label: e.label, source: e.source, weight: e.weight, content: e.content === 1, sender: e.sender, batchId: e.batch_id })),
    ops: [...T(c, "ops").all()].sort((x, y) => x.seq - y.seq).map((o) => ({ id: o.id, accountId: o.account_id, kind: o.kind, state: o.state, attempts: o.attempts, messageIds: (JSON.parse(o.target_json) as { messageIds?: number[] }).messageIds ?? [] })),
    search: { messages: messages.map((m) => messageDoc(m, c.body(m.id)?.body_text ?? null)), threads: threads.map((t) => threadDoc(c, t)) },
  };
}

export type { Cursor };
export { toSummary };
