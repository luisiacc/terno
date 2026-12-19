import type { ThemeMode } from "@terno/core";
import { LIST_FILTERS, shortcutsFor } from "@terno/core";
import type { AppSettings } from "@terno/core/rpc";
import type { DesignDefinition } from "@terno/ui/designs/index";
import { rowHeight, type RowLines } from "@terno/ui/designs/rows";
import type { Theme } from "@terno/ui/themes/registry";
import { Button } from "@terno/ui/components/button";
import { ButtonGroup, ButtonGroupItem } from "@terno/ui/components/button-group";
import { AccountMark, CategoryDot } from "@terno/ui/components/category-dot";
import { SearchField } from "@terno/ui/components/search-field";
import { Shortcut } from "@terno/ui/components/shortcut";
import { ToggleGroup, ToggleGroupItem } from "@terno/ui/components/toggle-group";
import { cn } from "@terno/ui/lib/utils";
import { AiMark, AlarmClock, Archive, Ellipsis, Inbox, ListFilter, OctagonAlert, PinTop, Search, Send, Settings2, SquarePen, Star, Trash2 } from "@terno/ui/icons";
import { t } from "@terno/i18n";
import { useRef } from "react";
import type { SampleMailbox } from "@terno/client/first-run-sample";
import { messageDate, viewLabel } from "~/lib/format";
import { variant } from "~/lib/design";
import { LIST_TITLE } from "~/lib/list-title";
import { PANE_TITLE, PANE_TITLE_AFTER, PANE_TITLE_GAP, READ_MEASURE, READING_COLUMN } from "~/lib/pane-lines";
import { isMac } from "~/lib/select";
import { OpenHead, Recipients } from "./message-head";
import { PreviewSurface } from "./preview-surface";
import { ForwardFace, forwardItem, ReplyFace, replyGroup, replyItem, tool, ToolbarDivider, useToolbarWords } from "./reader-toolbar-parts";
import { DRAFT_SURFACE, REPLY_BAR_EDGE, ReplyBar } from "./reply-bar";
import { ThreadAccount } from "./reader";
import { SenderAvatar } from "./sender-avatar";
import { ADD_ACCOUNT_ROW, AddAccountFace, ComposeOutline, ComposePill, ComposeRow, MORE_ROW, MoreFace, NavItem, SectionTitle } from "./sidebar";
import { ChipStrip } from "./thread-list";
import { ThreadRowView } from "./thread-row";

/**
 * The app the preview draws: a laptop window's width, its height following the
 * panel's shape (within a window's range) so the picture fills the panel;
 * scaled down to fit (sizes, type and spacing stay the real ones).
 */
const CANVAS_W = 1280;
const CANVAS_H = { min: 680, max: 980 };

interface Props {
  design: DesignDefinition;
  /** the palette shown, and the [data-theme] it builds on (a custom theme's base) */
  theme: Theme;
  base: string;
  mode: ThemeMode;
  layout: AppSettings["layout"];
  density: AppSettings["density"];
  /** plan 187 */
  previewLines: AppSettings["previewLines"];
  sample: SampleMailbox;
  /** Ask has its row in the sidebar's foot here (a build with AI, or one that sells Pro) */
  ask: boolean;
  /** plan 306: the element setup's moves are scoped to (lib/setup-motion.ts) */
  scope?: React.Ref<HTMLDivElement>;
}

/**
 * Plan 98: the whole app in a choice, with sample mail. Its own appearance
 * subtree ([data-design], [data-theme], its own light or dark), so it can show
 * a mode the window isn't in; inert and hidden from assistive tech (it's a
 * picture of the app, not the app). Plan 500: it's drawn with the app's own pieces (the sidebar's rows, the list's chips,
 * the reader's toolbar, message header and reply bar, the base controls), so what it shows is what they get; only the order
 * of things is written here, and e2e holds that to the real window's. A new person's app: one account, no Pro (no What
 * matters or People, no Summarize). Sample mail only: no backend, no sender icons.
 */
export function FirstRunPreview({ design, theme, base, mode, layout, density, previewLines, sample, ask, scope }: Props) {
  const split = layout === "split";
  // Split opens the first conversation, so it's been read, as the app does
  const open = split ? sample.open.thread.id : null;
  const threads = sample.threads.map((x) => (x.id === open ? { ...x, unread: false } : x));
  const shown = { ...sample, threads };
  return (
    <PreviewSurface width={CANVAS_W} height={CANVAS_H} design={design} theme={theme} base={base} mode={mode} className="overflow-hidden rounded-2xl bg-background shadow-modal [container:shell/size]" data={{ "data-testid": "first-run-preview", "data-layout": layout }}>
      <div ref={scope} data-setup-scope className={cn("app-panes-carded grid h-full", split ? "app-panes" : "app-panes-list")}>
        <Sidebar design={design} sample={shown} ask={ask} />
        <List design={design} sample={shown} wide={!split} compact={density === "compact"} lines={previewLines} selected={open} />
        {split && <Reader design={design} sample={sample} />}
      </div>
    </PreviewSurface>
  );
}

const nothing = () => {};

function Sidebar({ design, sample, ask }: { design: DesignDefinition; sample: SampleMailbox; ask: boolean }) {
  const icon = "size-(--icon-nav)";
  const askKeys = shortcutsFor("ask.open", undefined, isMac)[0];
  return (
    <aside className="sidebar-ground flex h-full min-h-0 flex-col text-sidebar-foreground select-none">
      <div className="h-(--pane-bar) shrink-0" />
      {variant(design.variants.compose, { "list-header": null, "sidebar-outline": <ComposeOutline />, "sidebar-pill": <ComposePill />, "sidebar-row": <ComposeRow /> })}
      <nav className="min-h-0 flex-1 px-(--sidebar-pad) pb-3">
        <NavItem active onClick={nothing} icon={<Inbox className={icon} />} label={viewLabel("inbox")} count={sample.threads.filter((x) => x.unread).length || undefined} countTone={design.surfaces.inboxCount} />
        <NavItem active={false} onClick={nothing} icon={<Star className={icon} />} label={viewLabel("starred")} />
        <NavItem active={false} onClick={nothing} icon={<Send className={icon} />} label={viewLabel("sent")} />
        <div className={MORE_ROW}><MoreFace open={false} /></div>
        <SectionTitle>{t("sidebar.categories")}</SectionTitle>
        {sample.categories.map((c) => <NavItem key={c.id} active={false} onClick={nothing} icon={<CategoryDot color={c.color} />} label={c.name} count={sample.threads.filter((x) => x.unread && x.categoryIds.includes(c.id)).length || undefined} />)}
        <SectionTitle>{t("sidebar.accounts")}</SectionTitle>
        <NavItem active={false} onClick={nothing} icon={<AccountMark color={sample.account.color} />} label={sample.account.displayName} />
        <div className={ADD_ACCOUNT_ROW}><AddAccountFace /></div>
      </nav>
      <div data-testid="preview-foot" className="flex shrink-0 items-center gap-1 py-2 pr-(--sidebar-pad) pl-2">
        {ask ? (
          <Button variant="ghost" surface="sidebar" size="sm" className="min-w-0 flex-1 justify-start gap-2 text-sidebar-foreground">
            <AiMark className="text-sidebar-glyph" />
            <span className="min-w-0 flex-1 truncate text-left">{t("sidebar.ask")}</span>
            {askKeys && <Shortcut keys={askKeys} tone="sidebar" />}
          </Button>
        ) : (
          <span className="flex-1" />
        )}
        <Button variant="ghost" surface="sidebar" size="icon-sm"><Settings2 /></Button>
      </div>
    </aside>
  );
}

function List({ design, sample, wide, compact, lines, selected }: { design: DesignDefinition; sample: SampleMailbox; wide: boolean; compact: boolean; lines: RowLines; selected: number | null }) {
  const v = design.variants;
  const quick = v.quickFilters;
  const kind = v.listHeader;
  const behindButton = v.search === "button";
  const unread = sample.threads.filter((x) => x.unread).length;
  const height = rowHeight(design, { compact, wide, results: false, lines });
  const filters = quick === "menu" && (
    <div className="flex shrink-0 items-center gap-1">
      <ToggleGroup variant="segmented" value={["all"]}>
        <ToggleGroupItem value="all" className="h-6 px-2.5 text-xs">{t("list.filter.all")}</ToggleGroupItem>
        <ToggleGroupItem value="unread" className="h-6 px-2.5 text-xs">{t("list.filter.unread")}</ToggleGroupItem>
      </ToggleGroup>
      <Button variant="ghost" size="icon-sm" className="text-muted-foreground"><ListFilter /></Button>
    </div>
  );
  // as thread-list.tsx's Header: the filter control, then the header's actions
  const actions = (
    <>
      {behindButton && <Button variant="ghost" size="icon-sm" className="shrink-0 rounded-full text-muted-foreground"><Search /></Button>}
      {v.compose === "list-header" && (
        <Button variant="outline" size="sm" className="shrink-0 @max-[25rem]:aspect-square @max-[25rem]:px-0">
          <SquarePen />
          <span className="@max-[25rem]:hidden">{t("compose.newMessage")}</span>
        </Button>
      )}
    </>
  );
  const field = !behindButton && <SearchField value="" onValueChange={nothing} placeholder={t("list.search.placeholder")} hint={<Shortcut keys="/" />} fieldClassName="h-[30px] bg-tint text-sm dark:bg-tint" />;
  // as thread-list.tsx's Subtitle: what's unread; the greeting's adds what waits for a reply
  const subtitle = (
    <p className="type-list-subtitle flex min-w-0 items-center gap-1 text-muted-foreground tabular">
      <span className="min-w-0 truncate">
        <span>{t("list.unreadCount", { count: unread })}</span>
        {kind === "greeting" && <><span> · </span><span>{t("list.waitingCount", { count: sample.threads.filter((x) => x.person).length })}</span></>}
      </span>
    </p>
  );
  const title = (grow: string) => <h1 className={cn("min-w-0 truncate", grow, LIST_TITLE[kind])}>{viewLabel("inbox")}</h1>;
  // List's full-width list keeps its chrome on one line (thread-list.tsx's Header)
  const oneRow = wide;
  return (
    <section data-setup-morph="list" className="pane-card relative min-h-0">
      <div className="pane-card-clip relative flex h-full min-h-0 flex-col bg-pane">
        <div data-testid="preview-list-header" className="@container shrink-0 pr-4 pb-1.5 pl-2">
          {oneRow ? (
            // the title, then what the row leaves empty: the controls keep the right edge
            <div className="flex h-(--pane-bar) min-w-0 items-center gap-3 pr-1.5 pl-3">
              {title("max-w-[40cqw]")}
              {kind !== "title" && subtitle}
              <div className="min-w-0 flex-1" />
              {filters}
              {field && <div className="w-[clamp(14.5rem,24cqw,20rem)] shrink-0">{field}</div>}
              <div className="flex shrink-0 items-center gap-2 empty:hidden">{actions}</div>
            </div>
          ) : kind === "title" ? (
            <div className="flex h-(--pane-bar) items-center gap-2 pr-1.5 pl-3">
              {title("flex-1")}
              {filters}
              {actions}
            </div>
          ) : (
            <>
              <div className="flex h-(--pane-bar) items-center gap-2 pr-1.5 pl-3">
                {title("flex-1")}
                {filters}
                <div className="flex shrink-0 items-center gap-0.5 empty:hidden">{actions}</div>
              </div>
              <div className="-mt-1.5 pb-2 pl-3 [@container_shell_(max-height:760px)]:hidden">{subtitle}</div>
            </>
          )}
          {!oneRow && field}
          {quick === "chips" && (
            <div data-testid="first-run-preview-chips" className="mt-1 flex min-w-0 items-center pl-3">
              <ChipStrip filter={undefined} offered={LIST_FILTERS} archived={NO_ARCHIVED} />
            </div>
          )}
        </div>
        <div data-setup-morph="rows" className="@container/rows relative min-h-0 flex-1 overflow-hidden">
          {sample.threads.map((thread, i) => (
            <ThreadRowView
              key={thread.id}
              thread={thread}
              top={i * height}
              height={height}
              compact={compact}
              wide={wide}
              lines={lines}
              icons={false}
              layout={v.row}
              review={null}
              reminderTop={false}
              selected={thread.id === selected}
              checked={false}
              inSelection={thread.id === selected}
              account={undefined}
              categories={sample.categories}
              hasDraft={false}
              code={null}
              reminder={undefined}
              remindersList={false}
              interactive={false}
              pick={wide}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
const NO_ARCHIVED = { offered: false, on: false };

/** The toolbar's controls in the reader's order, its groups apart (what Pro adds isn't here) */
const TOOLS = [[Archive, Trash2, OctagonAlert], [Star, PinTop, AlarmClock], [Ellipsis]] as const;

const CHIPS = "flex items-center text-xs text-muted-foreground";

function Reader({ design, sample }: { design: DesignDefinition; sample: SampleMailbox }) {
  const { thread, body } = sample.open;
  const from = { name: thread.fromName, email: thread.fromEmail };
  const to = [{ name: sample.open.to, email: "" }];
  const pill = design.variants.replyAction === "pill";
  const card = design.variants.readerHeader === "sender-card";
  const over = design.variants.readerHeader === "chips-display";
  const toolbar = useRef<HTMLDivElement>(null);
  useToolbarWords(toolbar, design.id);
  const date = <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular">{messageDate(thread.lastDate)}</span>;
  return (
    <section data-setup-morph="reader" className="pane-card relative min-h-0">
      <div className="pane-card-clip @container relative flex h-full min-h-0 flex-col bg-background">
        <div className="shrink-0 overflow-hidden [scrollbar-gutter:stable]">
          <div ref={toolbar} data-testid="preview-toolbar" className={cn(READING_COLUMN, "group/tb relative flex h-(--pane-bar) items-center gap-2 @max-[420px]:gap-1 [&>*]:shrink-0 [&>:first-child]:-ml-2 @max-[560px]:[&>:first-child]:-ml-1.5")}>
            {TOOLS.flatMap((group, i) => [
              i > 0 && <ToolbarDivider key={`d${i}`} />,
              <div key={i} className="flex items-center gap-0.5">
                {group.map((Glyph, n) => <Button key={n} variant="ghost" size="icon-sm" className={tool}><Glyph /></Button>)}
              </div>,
            ])}
            <ButtonGroup className={replyGroup({ pill })}>
              <ButtonGroupItem className={replyItem({ pill, choice: false })}><ReplyFace pill={pill} keyShown choice={false} /></ButtonGroupItem>
              <ButtonGroupItem className={forwardItem({ pill })}><ForwardFace /></ButtonGroupItem>
            </ButtonGroup>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-hidden [scrollbar-gutter:stable]">
          <div data-testid="preview-conversation" className={cn(READING_COLUMN, PANE_TITLE_GAP)}>
            <div className={PANE_TITLE_AFTER}>
              {/* the account's line, over the subject or under it (reader.tsx's ReaderHeader) */}
              {over && <div className={cn(CHIPS, "mb-1 min-h-5")}><ThreadAccount account={sample.account} /></div>}
              <h2 className={PANE_TITLE}>{thread.subject}</h2>
              {!over && <div className={cn(CHIPS, "mt-1.5")}><ThreadAccount account={sample.account} /></div>}
              {card && (
                <div className="mt-1.5 flex items-start gap-2.5">
                  <SenderAvatar name={from.name} email={from.email} className="size-(--avatar-sender) text-xs" />
                  <div className="flex min-h-(--avatar-sender) min-w-0 flex-1 flex-col justify-center">
                    <span className="flex items-baseline gap-2">
                      <span className="type-sender-name min-w-0 truncate">{from.name}</span>
                      <span className="min-w-0 flex-1 basis-0 truncate text-xs text-muted-foreground">{from.email}</span>
                      {date}
                    </span>
                    <Recipients m={{ to, cc: [] }} className="mt-px pr-8" />
                  </div>
                </div>
              )}
            </div>
            <article className="relative hairline-b">
              {!card && (
                <div className="flex items-start gap-2.5 pt-3 pb-1.5">
                  <OpenHead from={from} to={to} cc={[]} icon={false} person trailing={date} />
                </div>
              )}
              <div className={cn("pb-4", card ? "pt-3" : "pt-2")}>
                <div className={cn("type-body whitespace-pre-wrap text-foreground", READ_MEASURE)}>{body}</div>
              </div>
            </article>
            <div className={cn("mt-4", DRAFT_SURFACE, REPLY_BAR_EDGE)}>
              <ReplyBar replyTo={from.name.split(/\s+/)[0]!} from={null} keyShown onReply={nothing} onReplyAll={null} onForward={nothing} />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
