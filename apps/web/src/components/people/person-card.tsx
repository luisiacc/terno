import { personItemId, personItemThread, type PersonItem, type PersonPage } from "@terno/core";
import { t } from "@terno/i18n";
import { DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from "@terno/ui/components/dropdown-menu";
import { Check, Clock, Mail } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { actOnCardItem, openInPeople } from "~/lib/people";
import { useState } from "react";
import { listDate } from "~/lib/format";
import { openThread } from "~/lib/page";
import { noteOpen } from "~/lib/reminders";
import { formatNumber } from "@terno/i18n";
import { Badge } from "@terno/ui/components/badge";
import { personKey } from "@terno/core";
import { itemGlyph, itemParts, itemTone, itemWhen, LaterChoices, personLaterPresets } from "./person-item";

/** the card's open items, at most (their page has the rest: r05, a third pushed the menu's own commands out of a small window) */
const SHOWN = 2;

/**
 * A card item's Done and Later: the page's words and glyphs (the owner, after round 7), shown while the item is hovered
 * or has the keyboard (one of its rows highlighted), or Later's submenu is open. They float over the end of the item's
 * status line, out of the layout: in it, hidden, they kept their width and a long item wrapped at half the card (owner).
 */
const ACTION_ITEM = "h-6 w-auto gap-1 px-1.5 text-xs text-foreground-soft data-highlighted:text-foreground";
// the keyboard on a row is its focus (the menu moves focus with its highlight): never `:has([data-highlighted])`, a
// selector every highlight in every menu re-matches (2,000 drafts' ArrowDown went from under 33 ms to 85, perf.spec)
const ON_HOVER = "opacity-0 transition-opacity duration-fast ease-motion group-hover/card-row:opacity-100 group-focus-within/card-row:opacity-100 has-[[data-popup-open]]:opacity-100";
// the whole row, Done and Later with it, is one highlight (owner): a lighter wash than a menu row's, the action under
// the pointer or keyboard keeps the full highlight on it; the item itself paints nothing of its own
const ROW = "group/card-row relative flex rounded-md hover:bg-accent/60 focus-within:bg-accent/60 has-[[data-popup-open]]:bg-accent/60";
// over the status line's end, on the row's own wash made opaque (the popover beneath it), so a long status fades out under
// them rather than through them; 2 px in, Later's chevron sits on the menu's chevron column
const ACTIONS = "absolute end-0.5 bottom-0.5 isolate flex items-center gap-0.5 rounded-e-md bg-popover ps-4 ltr:mask-l-from-[calc(100%-1rem)] rtl:mask-r-from-[calc(100%-1rem)] before:absolute before:inset-0 before:-z-10 before:rounded-e-md before:bg-accent/60";

/**
 * Plan 281 (proposal A): the person card, in the head of a chip's menu: what's open between you (each item opens its
 * conversation; its Done and Later beside it, owner after the QA panel: finished without leaving the conversation) and
 * the last time you wrote each other (another conversation than this one: its subject, its day, and its
 * stored summary's first sentence when there is one). Drawn only with what was read before the menu opened.
 */
export function PersonCardHead({ page, threadId }: { page: PersonPage; threadId: number }) {
  // what Done took off while the card is open: it leaves in place, the card stays (r05: one open per item was slow)
  const [gone, setGone] = useState<ReadonlySet<string>>(() => new Set());
  const now = page.items.filter((i) => !itemWhen(i).later && !gone.has(personItemId(i)));
  const items = now.slice(0, SHOWN);
  const done = (item: PersonItem) => {
    const id = personItemId(item);
    setGone((g) => new Set([...g, id]));
    void actOnCardItem(item, "done");
    // the keyboard on the next item, else the menu's first command (never nowhere)
    requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-testid=person-menu] [data-testid=person-card-item], [data-testid=person-menu] [data-testid=person-new-message]")?.focus());
  };
  // the last time you wrote each other (the backend's choice: never a group email they were only on)
  const last = page.conversations.find((c) => c.id === page.lastBetween && c.id !== threadId);
  // the summary the backend read is of the newest other conversation: said only for that one
  const summary = last && last.id === page.lastSummaryOf ? page.lastSummary : undefined;
  if (!items.length && !last) return null;
  const go = (id: number) => {
    noteOpen(id);
    openThread(id);
  };
  return (
    <>
      {items.length > 0 && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup data-testid="person-card-open">
            <DropdownMenuLabel className="flex items-center gap-2">
              {t("people.between")}
              <Badge variant="neutral" className="tabular">
                {formatNumber(now.length)}
              </Badge>
            </DropdownMenuLabel>
            {items.map((item) => {
              const Glyph = itemGlyph(item);
              const when = itemWhen(item);
              const parts = itemParts(item);
              const stamp = Date.now();
              return (
                <div key={personItemId(item)} data-testid="person-card-row" className={ROW}>
                  <DropdownMenuItem data-testid="person-card-item" onClick={() => go(personItemThread(item).id)} className="h-auto min-w-0 flex-1 items-start py-1.5 focus:bg-transparent">
                    <Glyph className={cn("mt-0.5", itemTone(item))} />
                    {/* what it is, on two lines at most, then its kind and its when, as the page says them */}
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 whitespace-normal">{parts.text}</span>
                      <span className="mt-0.5 block truncate text-xs text-muted-foreground" data-testid="person-card-item-status">
                        {parts.label}
                        {when.text && (
                          <>
                            {" · "}
                            <span className={when.late ? "text-destructive-ink tabular-nums" : "tabular-nums"}>{when.text}</span>
                          </>
                        )}
                      </span>
                    </span>
                  </DropdownMenuItem>
                  <div data-testid="person-card-actions" className={cn(ACTIONS, ON_HOVER)}>
                    <DropdownMenuItem data-testid="person-card-done" aria-label={t("people.card.done", { text: parts.text })} closeOnClick={false} onClick={() => done(item)} className={ACTION_ITEM}>
                      <Check />
                      {t("dated.done")}
                    </DropdownMenuItem>
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger data-testid="person-card-later" aria-label={t("people.card.later", { text: parts.text })} className={ACTION_ITEM}>
                        <Clock />
                        {t("dated.later")}
                      </DropdownMenuSubTrigger>
                      <DropdownMenuSubContent className="w-max min-w-56" data-testid="person-card-later-menu">
                        <LaterChoices item={item} presets={personLaterPresets(item, stamp)} now={stamp} via="card" testPrefix="person-card-later" />
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                  </div>
                </div>
              );
            })}
            {now.length > SHOWN && (
              <DropdownMenuItem data-testid="person-card-more" onClick={() => openInPeople(page.email)} className="text-muted-foreground">
                <span className="ps-[calc(1.15em+0.5rem)]">{t("people.moreInPeople", { count: now.length - SHOWN })}</span>
              </DropdownMenuItem>
            )}
          </DropdownMenuGroup>
        </>
      )}
      {last && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup data-testid="person-card-last">
            <DropdownMenuLabel>{t("people.lastConversation")}</DropdownMenuLabel>
            <DropdownMenuItem data-testid="person-card-last-item" onClick={() => go(last.id)} className="h-auto items-start py-1.5">
              {/* (on the items' line: a glyph of its own) */}
              <Mail className="mt-0.5" />
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-baseline gap-3">
                  <span className="min-w-0 flex-1 truncate font-medium">{last.subject || t("common.noSubject")}</span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{listDate(last.lastDate)}</span>
                </span>
                {/* who wrote its last message: you, them, or whoever else is on it */}
                <span className="mt-0.5 block truncate text-xs text-muted-foreground" data-testid="person-card-last-by">
                  {page.lastFromMe ? t("people.youWroteLast") : t("people.theyWroteLast", { name: personKey(last.fromEmail) === page.key ? last.fromName || page.name || page.email : last.fromName || last.fromEmail })}
                </span>
                {summary && <span className="mt-0.5 line-clamp-2 text-xs whitespace-normal text-muted-foreground">{summary}</span>}
              </span>
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </>
      )}
    </>
  );
}
