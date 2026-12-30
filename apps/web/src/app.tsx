import { t } from "@terno/i18n";
import { TooltipProvider } from "@terno/ui/components/tooltip";
import { cn } from "@terno/ui/lib/utils";
import { Activity, useEffect, useLayoutEffect, useState } from "react";
import { Announcer } from "~/lib/announce";
import { installListSpeech } from "~/lib/list-speech";
import { reviewDrafts, useDraftRecovery } from "~/lib/draft-recovery-ui";
import { useAppearance } from "~/lib/appearance";
import { useUiSounds } from "~/lib/ui-sounds";
import { useSchedulingArrivals } from "~/calendar/mail-scheduling";
import { usePage, type Page } from "~/lib/page";
import { useSnack } from "~/lib/snack";
import { regressions } from "~/lib/render-probe";
import { onFiled, undoFiled } from "~/lib/categorize";
import { installFiledPills, withdrawFiledPills } from "~/lib/filed-pill";
import { registerUndo } from "~/lib/snack";
import { installKeyboard } from "~/lib/keyboard";
import { openedByKey } from "~/lib/input-way";
import { installCategoryTips } from "~/lib/category-tips";
import { installSnippetsTip } from "~/lib/snippets-tip";
import { installShortcutNudges } from "~/lib/shortcut-nudge";
import { shownSurface, useApp } from "~/state/app";
import { Unopened, useDrawnAhead } from "~/state/drawn-ahead";
import { CalendarSurface } from "~/calendar/surface";
import { CategoryPicker } from "./components/category-picker";
import { showCategorySnackbar } from "./components/category-snackbar";
import { CommandPalette } from "./components/command-palette";
import { DragGhost } from "./components/drag-ghost";
import { NewMessage } from "./components/new-message";
import { HeldNewMessage } from "./components/held-message";
import { PinnedDraft } from "./components/pinned-draft";
import { bottomInset, usePinned, usePinnedInset } from "~/lib/pinned-draft-state";
import { PinnedAsk } from "./components/pinned-ask";
import { usePinnedAsk } from "~/lib/pinned-ask-state";
import { askOffered } from "~/lib/ai";
import { installComposeFollowsSelection } from "~/lib/compose";
import { installNetworkEvents } from "~/lib/network";
import { Reader } from "./components/reader";
import { RemindDialog } from "./components/remind-dialog";
import { TodayLaterDialog } from "./components/today-later-dialog";
import { PersonLaterDialog } from "./components/people/person-later-dialog";
import DigestPage from "./components/digest-page";
import { digestBeside as digestBesideOf, useToday } from "./state/today";
import { SelectionBar } from "./components/selection-bar";
import { SnackDock } from "./components/snack-dock";
import { Sidebar } from "./components/sidebar";
import { PaneHandle } from "./components/pane-handle";
import { showColumn } from "~/lib/panes";
import { skipToList, ThreadList } from "./components/thread-list";
import { People } from "./components/people/people-list";
import { WhatMattersFeed } from "./components/what-matters/feed";
import { EngineStopped } from "./components/diag/engine-stopped";
import { unsavedDraftWork } from "./lib/drafts";
import { startMailbox, useGateBlocks, useMailbox } from "./lib/mailbox";
import { startUpdates } from "./lib/updates";
import { useRequiredCover } from "./lib/required-cover";
import { PaneBoundary, RecoveryBoundary } from "./components/diag/error-boundary";
import { ReportPreview } from "./components/diag/report-preview";
import { RecoveryWorkspace } from "./components/diag/recovery-workspace";
import { FiltersDialog } from "./components/filters-dialog";
import { SettingsDialog } from "./components/settings-dialog";
import { AddAccountDialog } from "./components/add-account-dialog";
import { ShortcutsDialog } from "./components/shortcuts-dialog";
import { ShortcutNudge } from "./components/shortcut-nudge";
import { FirstRun } from "./components/first-run";
import { useSetup } from "./lib/first-run";
import { FirstScreenAsk, FirstScreenDialog } from "./components/first-screen-dialog";
import { ProWelcome } from "./components/pro-welcome";
import { ProOfferDialog } from "./components/pro-offer-dialog";
import { PrintSheet } from "./components/print-sheet";
import MailboxCover from "./components/mailbox-cover";
import { WebGate } from "~/lib/web-parts";
import { windowsChrome } from "~/lib/window-controls";



/**
 * The setup shows on a fresh install (no mailboxes, no owner, not a demo) until it's finished; once up it stays up to
 * its end (plan 297), and a local build's Help → Show Setup Again… brings it back as a preview.
 */
function useShowsSetup(fresh: boolean): boolean {
  // plan 298: the purchase's confirmation comes after the first account, so it resumes on a mailbox that isn't fresh
  return useSetup((s) => s.open || s.preview || (s.place !== "done" && (fresh || s.place === "confirm")));
}

// plan 95 (desktop): what covers the window while the mailbox can't be used, or an update is required

function Covers() {
  const blocks = useGateBlocks();
  const required = useRequiredCover();
  const gate = useMailbox((s) => s.gate.kind);
  // the gate and the update state, before the mail engine connects: a mailbox that can't open never gets that far,
  // and its Update Terno needs the updater's state (Codex review R4)
  useEffect(() => {
    startMailbox();
    startUpdates();
  }, []);
  // a mailbox that can't be used never hides a draft that isn't saved: its review comes first (Codex review R7)
  useEffect(() => {
    if (blocks && gate !== "upgrading" && unsavedDraftWork()) reviewDrafts("error");
  }, [blocks, gate]);
  if (!blocks && !required) return null;
  return (
    <MailboxCover required={required} />
  );
}

function Fatal({ message }: { message: string }) {
  return (
    <div className="flex h-screen items-center justify-center bg-background p-10 text-center">
      <div>
        <p className="font-semibold">{t("app.fatal.title")}</p>
        <p className="mt-1 text-sm text-muted-foreground">{message}</p>
      </div>
    </div>
  );
}

/**
 * List's page (plan 24): the conversation or a new message, over the list,
 * which stays mounted underneath (inert, unpainted) so Back finds it exactly
 * as it was. Keyed by nothing: moving between conversations never remounts it.
 * A conversation is there at once however it's opened (plan 580); only a new
 * message coming over the list fades in, and only by a click (plan 460).
 */
/** List's compose page: the new message, or (plan 182) the one just sent from it, through its Undo window */
function ComposePage() {
  const composing = useApp((s) => s.compose !== null);
  return composing ? <NewMessage /> : <HeldNewMessage />;
}

function PageLayer({ page, ahead }: { page: "thread" | "compose"; /** plan 580: drawn unseen, for this conversation (null: the page is open) */ ahead: number | null }) {
  const selectedId = useApp((s) => s.selectedId);
  const threadId = ahead ?? selectedId;
  // a new message keeps its foot (the format bar) clear of the dock
  const snackInset = useSnack((s) => (page === "compose" ? s.inset : 0));
  // plan 115: and of the pinned draft over it (plan 165: and the pinned answer)
  const pinnedInset = usePinnedInset(page === "compose");
  const inset = bottomInset(snackInset, pinnedInset);
  const [enters] = useState(() => page === "compose" && !openedByKey());
  return (
    <div data-testid={ahead === null ? "list-page" : "list-page-ahead"} data-page={page} data-unopened={ahead !== null || undefined} inert={ahead !== null} className={cn("pane-card-clip absolute inset-0 z-[5] flex flex-col bg-(--pane-reader-fill)", enters && "animate-in fade-in-0 slide-in-from-right-1 duration-base")} style={inset ? { paddingBottom: inset } : undefined}>
      <PaneBoundary area="reader" resetKey={page === "compose" ? page : threadId} readerThreadId={page === "thread" ? threadId : null}>
        {page === "compose" ? <ComposePage /> : <Unopened value={ahead !== null}><Reader ahead={ahead} /></Unopened>}
      </PaneBoundary>
    </div>
  );
}

/**
 * Plan 580: List's page, or, on the list, the page of the conversation about to be opened, drawn unseen (hidden, at idle
 * priority, no effect run) so that opening it only shows it: the same tree, turned visible.
 */
function ListPage({ page }: { page: Page }) {
  const ahead = useDrawnAhead((s) => (page === "list" ? s.id : null));
  if (page === "list" && ahead === null) return null;
  return (
    <Activity mode={page === "list" ? "hidden" : "visible"}>
      <PageLayer page={page === "list" ? "thread" : page} ahead={ahead} />
    </Activity>
  );
}

export function App() {
  const ready = useApp((s) => s.ready);
  const fatal = useApp((s) => s.fatal);
  const dialog = useApp((s) => s.dialog);
  const fresh = useApp((s) => s.ready && s.accounts.length === 0 && !s.owner && !s.demo);
  const setup = useShowsSetup(fresh) && ready;
  // plan 541: on an install whose setup was never begun, no empty app shows before its opening
  const unopened = useSetup((s) => s.opening) && !ready;
  const many = useApp((s) => s.scope !== null || s.checked.size >= 2);
  const composing = useApp((s) => s.compose !== null);
  // plan 182: a new message just sent, in its pane through its Undo window
  const heldView = useApp((s) => s.heldView !== null);
  const selectedId = useApp((s) => s.selectedId);
  const list = useAppearance((s) => s.layout) === "list";
  const windows = windowsChrome();
  // plan 444: interface sounds, while their setting is on
  useUiSounds();
  // plan 519: unclear scheduling mail read as it arrives, while Calendar and its AI are on
  useSchedulingArrivals();
  // keyed by draft: another pinned draft never inherits the last one's form state (revealed rows, recipient undo)
  const pinned = usePinned((s) => s.key);
  // Split: a new message keeps its foot (the format bar) clear of the pinned draft, and of the dock (plan 158: it's over this pane)
  const composeInset = bottomInset(useSnack((s) => (!list && composing ? s.inset : 0)), usePinnedInset(!list && composing));
  // plan 165: the pinned answer, in the pinned draft's pane, always to its left (reaching over the list where it must)
  // (gone while Ask is off: it comes back if it's turned on again in this window)
  const askShown = useApp(askOffered);
  const pinnedAsk = usePinnedAsk((s) => s.pinned !== null) && askShown;
  const page = usePage();
  const covered = page !== "list";
  // plan 475: the window's surface (Calendar only while it's on)
  const calendarShown = useApp(shownSurface) === "calendar";
  // plan 210: What matters is a feed (the owner made it the only view). In Split, with nothing open beside it, it takes
  // the reader's room too, and a conversation opened from it comes in on the right as the reader always does
  const feed = useApp((s) => s.today);
  // plan 281: People's list is the list pane's (its person's page the reader's, in Split)
  const people = useApp((s) => s.people);
  const feedWide = feed && !list && selectedId === null && !many && !composing && !heldView && !pinned && !pinnedAsk;
  // plan 251: a newsletter the digest opened has the digest's list beside it, over the feed (kept laid out under it)
  const digestBeside = useToday((s) => digestBesideOf(selectedId, s.fromDigest, feed, list ? "list" : "split"));
  // plan 236: the feed beside the reader keeps a width of its own, apart from the mail list's (set before the paint)
  useLayoutEffect(() => showColumn(feed ? "feed" : "list"), [feed]);
  useEffect(() => installKeyboard(), []);
  // plan 188: the list's news where focus isn't (a mailbox opened from the sidebar, the selection's size)
  useEffect(() => installListSpeech(), []);
  useEffect(() => installComposeFollowsSelection(), []);
  useEffect(() => installNetworkEvents(), []);
  // every way of filing threads offers the snackbar, except its own bulk adds
  useEffect(
    () =>
      onFiled((filed, source) => {
        // z / ⌘Z, the snackbar's Deshacer and its z: one undo, run once (z still takes it back after the snackbar is gone)
        const undo = registerUndo(() => {
          withdrawFiledPills(filed);
          return undoFiled(filed);
        });
        if (source !== "snackbar") showCategorySnackbar(filed, undo, source);
      }),
    [],
  );
  // plan 310: and a filing's rows that stay on screen say its category for a moment
  useEffect(() => installFiledPills(), []);
  // plan 333: the category tips' moments, wherever the move was made
  useEffect(() => installCategoryTips(), []);
  useEffect(() => installSnippetsTip(), []);
  useEffect(() => installShortcutNudges(), []);

  const recovering = useDraftRecovery((s) => s.open);
  if (recovering) return <RecoveryBoundary><RecoveryWorkspace /></RecoveryBoundary>;

  const gate = WebGate && <WebGate />;
  if (fatal)
    return (
      gate ?? (
        <>
          <Fatal message={fatal} />
          <EngineStopped />
          <Covers />
        </>
      )
    );
  return (
    <TooltipProvider delay={500}>
      {gate}
      {/* plan 24: Split is three panes; List is the sidebar and one content pane (the list, or a page over it). The tree keeps its
          shape across a switch, so the list (and its scroll) survives it. */}
      {/* plan 475: under Calendar, Mail stays laid out (its place, scroll and drafts as they were) but isn't painted or reachable;
          transparent too, since a part that sets its own visibility (the sidebar's folds when open) would show through a
          translucent window (macOS's) */}
      <div className={cn("relative grid h-screen overflow-hidden app-panes-carded", list ? "app-panes-list" : "app-panes", (calendarShown || unopened) && "invisible opacity-0")} data-ready={ready || undefined} inert={calendarShown} data-covered-by-calendar={calendarShown || undefined}>
        {/* plan 158: the first Tab stop, seen only then: past the sidebar, straight to the mail (while the list is what shows) */}
        {!covered && <button type="button" data-testid="skip-to-list" onClick={skipToList} className="absolute top-2 left-2 z-50 rounded-md bg-popover px-3 py-1.5 text-sm text-popover-foreground opacity-0 shadow-menu outline-none pointer-events-none focus-reveal:pointer-events-auto focus-reveal:opacity-100 focus-visible:ring-2 focus-visible:ring-ring">
          {t("list.skipTo")}
        </button>}
        {/* plan 250: the strip above the cards drags the window, as the title bands do */}
        <div aria-hidden className="shell-drag" />
        <Sidebar />
        {/* plan 188: the one polite voice for what changes where focus isn't */}
        <Announcer />
        {/* plan 366: the rightmost card (this one in List, and when nothing is beside it) keeps room for Windows' window buttons */}
        <section id="app-list" role={list || feedWide ? "main" : undefined} aria-label={list || feedWide ? undefined : t(people ? "people.title" : "list.label")} className={cn("pane-card relative min-h-0", !covered && "pane-card-list", feedWide && "col-span-2")} data-window-controls={(windows && (list || feedWide)) || undefined}>
          {/* under a page the list stays laid out (scroll, measured rows, mounted rows) but isn't painted or reachable */}
          <div
            // test builds only: the perf gate's injected regression (a list remounted by every page change) must fail it
            key={import.meta.env.VITE_RENDER_PROBE && regressions.remountList ? page : undefined}
            data-list-section
            // plan 250: the list clips itself to the card's corners; what floats over it (a pinned Ask in List) doesn't
            className="pane-card-clip relative h-full min-h-0 data-covered:[content-visibility:hidden]"
            inert={covered}
            data-covered={covered || undefined}
          >
            {/* plan 251: under the digest's list the feed keeps its scroll and place, out of sight and reach */}
            {feed ? (
              <div className={cn("contents", digestBeside && "invisible")} inert={digestBeside}>
                <WhatMattersFeed />
              </div>
            ) : people ? (
              <People />
            ) : (
              <ThreadList />
            )}
            {digestBeside && (
              <div className="absolute inset-0">
                <DigestPage place="column" />
              </div>
            )}
          </div>
          {list && <ListPage page={page} />}
          {/* plan 115: the pinned draft, over the list or its page, kept while other mail is read */}
          {list && pinnedAsk && <PinnedAsk />}
          {list && pinned && <PinnedDraft key={pinned} overList={page === "list"} beside={pinnedAsk} />}
          {/* plan 158: toasts sit over the pane that isn't being worked in: List's one pane keeps room under its rows for it */}
          {list && !calendarShown && <SnackDock over={page === "list" ? "list" : "reader"} />}
          {/* the feed alone (plan 204's experiment): the toasts sit over it, there being no reader */}
          {feedWide && !calendarShown && <SnackDock over="list" />}
        </section>
        {!list && !feedWide && (
          <main className="pane-card relative min-h-0" data-window-controls={windows || undefined} style={composeInset ? { paddingBottom: composeInset } : undefined}>
            {/* the reader pane: a bulk selection, else a new message being written, else the conversation; one that fails to render is that pane only */}
            {/* plan 250: the reader clips to the card's corners; what floats over it (a pinned Ask may reach over the list) doesn't */}
            <div className="pane-card-clip h-full min-h-0">
              <PaneBoundary area="reader" resetKey={selectedId} readerThreadId={!many && !composing && !heldView ? selectedId : null}>
                {many ? <SelectionBar /> : composing ? <NewMessage /> : heldView ? <HeldNewMessage /> : <Reader />}
              </PaneBoundary>
            </div>
            {pinnedAsk && <PinnedAsk />}
            {pinned && <PinnedDraft key={pinned} overList={false} beside={pinnedAsk} />}
            {/* Split: over the reader's foot, never over the rows being triaged (the reader's end scrolls clear of it) */}
            {!calendarShown && <SnackDock over="reader" />}
          </main>
        )}
        {/* plan 21: the panes' edges, over the hairlines; List has no list|reader edge (its width is Split's, kept for it).
            Plan 158: last in the page, so Tab goes sidebar, list, reader and only then to them; in a landmark of their own, as
            all content is (a box-less one: they're still placed on the grid) */}
        <div role="region" aria-label={t("panes.sizes")} className="contents">
          <PaneHandle pane="sidebar" />
          {!list && !feedWide && <PaneHandle pane="list" column={feed ? "feed" : "list"} />}
        </div>
      </div>
      {calendarShown && (
        <div className="fixed inset-0">
          <PaneBoundary area="calendar" resetKey={0}>
            <CalendarSurface />
          </PaneBoundary>
        </div>
      )}
      <CommandPalette />
      <CategoryPicker />
      {/* plan 333: a key's hint after the mouse (nothing rendered unless one is up) */}
      <ShortcutNudge />
      {dialog === "filters" && <FiltersDialog />}
      {dialog === "settings" && <SettingsDialog />}
      {dialog === "addAccount" && <AddAccountDialog />}
      {dialog === "shortcuts" && <ShortcutsDialog />}
      {dialog === "print" && <PrintSheet />}
      {dialog === "remind" && <RemindDialog />}
      {dialog === "todayLater" && <TodayLaterDialog />}
      {dialog === "personLater" && <PersonLaterDialog />}
      {/* plan 344: the welcome after buying Pro, over Settings, after the setup */}
      <ProWelcome held={setup} />
      {/* plan 207: asked once, when What matters is first offered */}
      <FirstScreenAsk />
      {dialog === "firstScreen" && <FirstScreenDialog />}
      {/* plan 348: Pro's offer from the sidebar's box (and Dev Stuff) */}
      {dialog === "proOffer" && <ProOfferDialog />}
      {setup && dialog === null && <FirstRun />}
      {/* inside the settings sheet it opens over the sheet (a nested dialog) */}
      {dialog !== "settings" && <ReportPreview />}
      <EngineStopped />
      <Covers />
      <DragGhost />
    </TooltipProvider>
  );
}
