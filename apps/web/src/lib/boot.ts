import { goingPolicy } from "~/lib/going";
import { discoverSenders } from "@terno/client/boot";
import { installActionPreview } from "~/lib/action-preview";
import { applyPlan } from "~/lib/pro-account";
import { installAsk } from "~/lib/ask";
import { installReplies } from "~/lib/replies";
import { installToday } from "~/state/today";
import { installPeople } from "~/lib/people";
import { installShownSenders } from "~/state/shown-senders";
import { installPersonRules } from "~/state/person-rules";
import { installSendWarnings } from "./send-warning";
import { opNotice } from "~/lib/op-notice";
import { reconcileAccounts, rememberFocus, restoredFocus } from "~/lib/account-folders";
import { installSpaces, restoredSpace, spaceAccounts } from "~/lib/spaces";
import { reconcileAccountsUi } from "~/lib/account-ui-storage";
import { followNewAccounts, followSettings as followSidebarAccounts } from "~/lib/sidebar-accounts";
import { followPeoplePins } from "~/lib/people-pins";
import { setSyncProgress } from "~/state/sync-progress";
import { t } from "@terno/i18n";
import { FREE_PLAN, leadScreen, type Account, type DesignId } from "@terno/core";
import { acquireDraftHold, trackDraftComposition, draftsSaved, dropRemovedDrafts, flushAllDrafts, loadDrafts, shownDraftKey, useDrafts } from "~/lib/drafts";
import { installQueryRecovery } from "~/rpc/reconnect";
import { client, connectBackend } from "~/rpc/connection";
import { removeFromCategory } from "~/lib/categorize";
import { getApp, navigate, setAccounts, setApp, setCategories, setFolders, type AppState } from "~/state/app";
import { listAsks, refreshList, reloadList, useList } from "~/state/list";
import { leftOnPill } from "~/state/inbox-pills";
import { bootPage, installPage, listCovered, readerShown, reloadedPlace, reloadsConversation } from "~/lib/page";
import { invalidateThreads, loadThread, useThreads } from "~/state/threads";
import { snack } from "~/lib/snack";
import { adoptSettings, applyAppearance, installAppearanceListeners, launchSettings, updateAppearance } from "~/lib/appearance";
import { exposeForTests, regressions } from "~/lib/render-probe";
import { captureUi } from "~/lib/diag";
import { startDiag } from "~/state/diag";
import { setMailboxBridgeForTests } from "~/lib/mailbox";
import { setBridgeForTests, startUpdates } from "~/lib/updates";
import { supportedFilters } from "~/lib/unread-filter";
import { accountsChanged, announceParkedSend } from "~/lib/sign-in";
import { withPendingEdits } from "~/lib/accounts";
import { withPendingOrder } from "~/lib/reorder";
import { acceptNextFavorites, applyFavoriteFolders, applyFolderRenames } from "~/lib/folders";
import { installNativeReload } from "~/lib/native-reload";
import { openFromNotice, startAttention } from "~/lib/notify";
import { setDefaultMailBridgeForTests, startDefaultMail } from "~/lib/default-mail";
import { setAgentAppsBridgeForTests } from "~/lib/agent-apps";
import { openMailto } from "~/lib/write-to";
import { applyFollowups, loadFollowups } from "~/lib/followups";
import { applyReminders, loadReminders } from "~/lib/reminders";
import { applyPins, loadPins } from "~/lib/pins";
import { snippetsSaved } from "~/lib/snippets";
import { installSignatures, signaturesSaved } from "~/lib/signatures";
import { applyForwards, loadForwards, shareLocale } from "~/lib/forwards";
import { applyForwardSync, loadForwardSync } from "~/lib/forward-sync";
import { summaryReady } from "~/lib/summaries";
import { loadDraftingEnabled } from "~/lib/ai-draft-state";
import { todayOffered } from "~/lib/ai";
import { applyScheduled, loadScheduled } from "~/lib/scheduled";
import { heldWent, settleOverdue } from "~/lib/held-sends";
import { markWindowControls } from "~/lib/window-controls";

export async function boot(): Promise<void> {
  markWindowControls();
  startDiag();
  trackDraftComposition();
  installNativeReload();
  // Registered before readiness: an update cannot miss a document still starting.
  // plan 93: snippets an editor hasn't saved yet go too
  window.ternoDesktop?.onFlushDrafts?.(async () => (await Promise.all([draftsSaved(4000), snippetsSaved(4000), signaturesSaved(4000)])).every(Boolean), acquireDraftHold);
  let offEarlyAccounts: (() => void) | null = null;
  try {
    await connectBackend();
    // plan 549 (Codex review #2): subscribe before app.bootstrap so an accounts update arriving during bootstrap or
    // launchSettings isn't dropped (healthy idle passes no longer re-broadcast it)
    let earlyAccounts: Account[] | null = null;
    offEarlyAccounts = client.on("accounts", (accounts) => { earlyAccounts = accounts; });
    const b = await client.call("app.bootstrap", {});
    // what theme.js painted from the launch cache is normally these settings already; when not, their faces first
    const settings = await launchSettings(b.settings, 150);
    const initialAccounts = earlyAccounts ?? b.accounts;
    applyAppearance(settings);
    acceptNextFavorites();
    // plan 207: the first screen, in the same change as the rest (one first list, never the Inbox's and then the feed's).
    // A reload that brings a conversation back (List's address) keeps it; a remembered focus on an account waits for the
    // next launch on the Inbox (What matters is every account's)
    // plan 473: Back or Forward to an entry from before a reload loads the page: that entry's place, before any of these
    const kept = reloadedPlace({ accounts: initialAccounts, categories: b.categories, folders: b.folders ?? [], spaces: settings.spaces, settings, devAi: b.devAi ?? null });
    const launch = !kept && leadScreen(settings.firstScreen, todayOffered({ settings, devAi: b.devAi ?? null })) === "whatMatters" && !reloadsConversation();
    // plan 326: the remembered space first (a remembered focus outside it isn't taken: the space wins)
    const space = kept ? {} : restoredSpace({ settings, spaces: settings.spaces, accounts: initialAccounts });
    const place: Partial<AppState> = kept ?? (launch ? { today: true, view: "all", accountId: null } : restoredFocus(initialAccounts));
    setApp({ ready: true, accounts: initialAccounts, categories: b.categories, folders: b.folders ?? [], counts: b.counts, wholeCounts: b.counts, settings, owner: b.owner, demo: b.demo, devAi: b.devAi ?? null, plan: b.plan ?? FREE_PLAN, version: b.version, host: b.host, supportedFilters: supportedFilters(b.filters), spaces: settings.spaces, ...space, ...(space.spaceId ? withinSpace(place, space.spaceId, settings, initialAccounts) : place) });
    if (kept) setApp((s) => leftOnPill(s, kept));
    // plan 108: focus on an account is remembered however it changes (the menu, the back arrow, leaving for another)
    rememberFocus();
    // plan 443: Accounts collapsed and the accounts kept in view, from the settings as they change; a new account opens it
    followSidebarAccounts();
    // plan 456: the people pinned to People's top, as the settings change them (another window, another device)
    followPeoplePins();
    followNewAccounts(initialAccounts);
    // plan 326: spaces as the backend changes them, the active one remembered, its counts
    installSpaces();
    // plan 351: the signatures, there before any composer opens, and as the backend changes them
    installSignatures(b.signatures);
    // a remembered open account that's no longer there (plan 67)
    reconcileAccounts(initialAccounts);
    // plan 293 (CASA 6.6.1): what storage keeps of an account that's gone goes
    reconcileAccountsUi(initialAccounts);
    installAppearanceListeners();
    // every stored draft comes back: replies onto their conversations, new ones to the drafts strip
    void loadDrafts().catch((error) => console.warn("[drafts] could not load", error));
    // best effort when the page goes away (the autosave pause may not have ended)
    window.addEventListener("pagehide", () => {
      void flushAllDrafts();
      void snippetsSaved();
      void signaturesSaved();
    });
    // desktop: main pushes the update state (nothing is checked here)
    startUpdates();
    exposeForTests({
      regressions,
      acquireDraftHold,
      updateAppearance,
      getApp,
      // plan 108: a notification's click, as main or the page would make it
      openFromNotice,
      loadedIds: () => useList.getState().items.map((t) => t.id),
      // the reader specs wait on what the cache holds (a refetch that changes nothing on screen)
      threadDetail: (id: number) => useThreads.getState().details.get(id),
      // plan 180: who a draft goes to and what it answers; plan 284: what it's about and whose account it's from
      draft: (threadId?: number) => {
        const s = getApp();
        const key = threadId === undefined ? s.compose?.key : shownDraftKey(useDrafts.getState().drafts, threadId, s.draftShown);
        const d = key ? useDrafts.getState().drafts[key] : undefined;
        return d && { toText: d.toText, ccText: d.ccText, bccText: d.bccText, inReplyToMessageId: d.inReplyToMessageId, mode: d.mode, subject: d.subject, accountId: d.accountId };
      },
      updatesBridge: setBridgeForTests,
      mailboxBridge: setMailboxBridgeForTests,
      // plan 313: Default email app's stand-in for main, and an email link from another app as main hands it over
      defaultMailBridge: setDefaultMailBridgeForTests,
      // plan 330: Settings → Agents' one-click rows against a stand-in for main
      agentAppsBridge: setAgentAppsBridgeForTests,
      openMailto,
      // the perf gate times the switch itself (no save, no font wait)
      setDesign: (design: DesignId) => {
        const settings = { ...getApp().settings!, design };
        setApp({ settings });
        applyAppearance(settings);
      },
    });

    void loadDraftingEnabled();

    let refreshQueued = false;
    const arrivedNow = new Set<number>();
    /** the list's asks when the last change was heard of */
    const heardAt = { asks: 0 };
    client.on("changed", ({ threadIds, arrived }) => {
      // plan 195: live mail that came meanwhile, for the frame's one refresh
      for (const id of arrived ?? []) arrivedNow.add(id);
      invalidateThreads(threadIds);
      const selected = getApp().selectedId;
      // the conversation on screen refetches now; in List's list page the cursor is only a row (plan 24, R12)
      // (its row follows the refetched detail: loadThread)
      if (selected !== null && threadIds.includes(selected) && readerShown()) void loadThread(selected, true);
      heardAt.asks = listAsks();
      // coalesce bursts (imports) into one refresh per frame
      if (refreshQueued) return;
      refreshQueued = true;
      requestAnimationFrame(() => {
        refreshQueued = false;
        const arrivedIds = [...arrivedNow];
        arrivedNow.clear();
        // plan 581: an Undo (or a visit) asked for the list since, after the change: that answer has it, and a second read
        // would only throw it away
        if (!arrivedIds.length && listAsks() !== heardAt.asks) return;
        // a page covering the list: one refresh when it shows again (plan 24, R4); new mail in it arrives (plan 195)
        refreshList(listCovered(), { arrived: arrivedIds });
      });
    });
    installQueryRecovery({ covered: listCovered, readerShown });
    const discover = discoverSenders(client);
    discover(initialAccounts, b.demo);
    offEarlyAccounts();
    offEarlyAccounts = null;
    client.on("accounts", (accounts) => {
      // plan 106: a rename or color still on its way stays shown
      // plan 169: and an order still on its way stays shown
      setAccounts(withPendingOrder("accounts", withPendingEdits(accounts)));
      reconcileAccounts(accounts);
      reconcileAccountsUi(accounts);
      followNewAccounts(accounts);
      // plan 25: an account that works again ends what was said about its sign-in
      accountsChanged(accounts);
      discover(accounts, b.demo);
    });
    client.on("categories", (categories) => setCategories(withPendingOrder("categories", categories)));
    // plan 103: live sync progress, for the sync card alone
    client.on("syncProgress", ({ accountId, progress }) => setSyncProgress(accountId, progress));
    // plan 107: a rename's mapping first, so the list you're in follows it before the new catalog lands
    client.on("foldersRenamed", (renamed) => applyFolderRenames(renamed));
    client.on("folders", (folders) => setFolders(folders));
    // the backend's favorites whenever it changed them (a partial delete, another window)
    client.on("favoriteFolders", applyFavoriteFolders);
    // plan 87: the reminders (bells, the sidebar's count, the Inbox's top); a failure leaves the Inbox as it is
    client.on("reminders", applyReminders);
    // plan 142: follow-ups: the Inbox's top, its row and each conversation's lines
    client.on("followups", applyFollowups);
    installToday();
    installPeople();
    installShownSenders();
    installPersonRules();
    installReplies();
    installAsk();
    installActionPreview();
    void loadFollowups().catch((error) => console.warn("[followups] could not load", error));
    // before the first list, so the Inbox opens with its due ones on top (one local call)
    const reminders = loadReminders().catch((error) => console.warn("[reminders] could not load", error));
    // plan 179: the pinned conversations, before the first list too (the Inbox opens with Pinned on top)
    client.on("pins", applyPins);
    const pins = loadPins().catch((error) => console.warn("[pins] could not load", error));
    // plan 94: scheduled sends (the strip, the reader's line; drafts scheduled elsewhere leave the composers)
    client.on("scheduled", applyScheduled);
    // plan 182: a held send went: its card gives way to the copy
    client.on("scheduledSent", heldWent);
    client.onAttach(settleOverdue);
    void loadScheduled().catch((error) => console.warn("[scheduled] could not load", error));
    // plan 116: forwards (the notice with Cancel, the reader's line, the cap's question)
    client.on("forwards", applyForwards);
    client.on("aiSummary", summaryReady);
    void loadForwards().catch((error) => console.warn("[forwards] could not load", error));
    // plan 321: where each account's forwards go from, a take-over to offer, a forward to turn on here
    client.on("forwardSync", applyForwardSync);
    void loadForwardSync().catch((error) => console.warn("[forwards] could not load their homes", error));
    shareLocale();
    client.on("owner", (owner) => setApp({ owner }));
    // plan 298: Terno AI started, ended, got its yes or paused: the gates read the backend's AI settings as they now are
    client.on("aiSettings", ({ ai }) => setApp((state) => (state.settings ? { settings: { ...state.settings, ai } } : {})));
    // plan 298: the purchase moved on (paid, confirmed, Pro started or ended, Terno AI's yes)
    client.on("plan", applyPlan);
    // plan 320: where this Mac stands with the Terno account's devices (a pairing's steps, another device's start over)
    client.on("devices", (devices) => setApp({ devices }));
    // plan 348: settings another device changed: painted at once, like a change made here
    client.on("settings", adoptSettings);
    // drafts added elsewhere (an import, an agent, in this window or another): merged in as they are; one an agent
    // deleted (plan 299) leaves where this window holds it unchanged
    client.on("drafts", ({ removed }) => {
      if (removed?.length) dropRemovedDrafts(removed);
      void loadDrafts();
    });
    client.on("categorized", ({ categoryId, threadIds }) => {
      const name = getApp().categories.find((c) => c.id === categoryId)?.name;
      if (!name) return;
      snack(t("category.auto", { count: threadIds.length, category: name }), {
        id: `auto-${categoryId}`,
        duration: 8000,
        background: true,
        // undoing the engine is a correction: it learns from it
        action: { label: t("common.undo"), name: t("category.autoUndo", { category: name }), onClick: () => void removeFromCategory(categoryId, threadIds, "user") },
        // plan 282: a filing into a category kept out of the Inbox is reviewed in Put away, with why each went
        secondary: { label: t("common.view"), name: t("category.view", { category: name }), onClick: () => navigate(getApp().categories.find((c) => c.id === categoryId)?.showInInbox === false ? { putAway: true } : { categoryId }) },
      });
    });
    installSendWarnings();
    client.on("op", (op) => {
      // plan 25: a send waiting for its account's sign-in says so (once per account, until it signs in)
      if (op.kind === "send" && op.awaitingAuth) {
        const account = getApp().accounts.find((a) => a.id === op.accountId);
        if (account) announceParkedSend(account);
      }
      const notice = opNotice(op);
      if (notice?.tone === "warning") snack.warning(notice.title, { description: notice.description, duration: 10_000, background: true });
      else if (notice) snack.error(notice.title, { description: notice.description, background: true });
    });
    // plan 24: history and pages; a reload on a conversation (List) reopens it before the list's first answer can pick row 0
    installPage();
    // plan 581: from here on a gesture brings its list with it
    goingPolicy.waits = true;
    const reopened = bootPage();
    // (the Inbox's top is pins and due reminders: follow-ups load beside the first list, plan 350)
    await Promise.all([reminders, pins]);
    await reloadList({ keepSelection: reopened !== null });
    // the frame that paints the first rows, if there are any: what a launch is measured to (startup.perf.ts)
    requestAnimationFrame(() => {
      if (document.querySelector("[data-testid=thread-row]")) performance.mark("terno:first-rows");
    });
    // plan 41: the badge and notifications; a click main held for this window opens now, after the first list
    startAttention();
    // plan 313: whether Terno is the default email app (Settings); once per install, after the first mail shows, it asks
    startDefaultMail();
  } catch (error) {
    captureUi(error, { code: "boot.failed" });
    setApp({ fatal: error instanceof Error ? error.message : String(error) });
  } finally {
    offEarlyAccounts?.();
  }
}

/** Plan 326: a restored place inside the restored space, or its Inbox (a remembered focus on another account isn't taken). */
function withinSpace(place: Partial<AppState>, spaceId: string, settings: AppState["settings"], accounts: AppState["accounts"]): Partial<AppState> {
  const ids = spaceAccounts({ settings, spaces: settings?.spaces ?? [], spaceId, accounts }) ?? [];
  const outside = (id: number | null | undefined) => id != null && !ids.includes(id);
  return outside(place.accountId) || outside(place.soloAccountId) ? { ...place, accountId: null, soloAccountId: null } : place;
}
