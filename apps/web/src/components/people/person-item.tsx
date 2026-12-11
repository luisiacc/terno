import { personItemId, personItemThread, type PersonItem } from "@terno/core";
import { t } from "@terno/i18n";
import { DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut } from "@terno/ui/components/dropdown-menu";
import { CalendarClock, Clock, ListChecks, MessageSquareReply } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import type { ComponentType } from "react";
import { shortcutFor } from "@terno/core";
import { laterChoices, laterPresets, taskOf } from "~/lib/dated";
import { actOnCardItem, actOnPersonItem, openFromPerson, pickPersonLater } from "~/lib/people";
import { withoutName } from "~/lib/people-text";
import { TASK_GIVES_WAY, TASK_SLOT, TaskBody, TaskControls, TaskDone, TaskMenu, TaskRow, TaskTick, TaskTickSpace } from "../task-row";
import { presetLabel, presetWhen } from "~/lib/reminders";

/** What matters' own key for Done, shown in the Done button's tooltip (plan 281) */
const DONE_KEY = shortcutFor("today.done") ?? "d";

/** Plan 281: what an item is, in a glyph: your promise, their conversation waiting on you, a reply they owe you, their request. */
export function itemGlyph(item: PersonItem): ComponentType<{ className?: string }> {
  if (item.kind === "awaiting") return Clock;
  const kind = item.item.why.kind;
  return kind === "promise" ? ListChecks : kind === "waiting" ? MessageSquareReply : CalendarClock;
}

/**
 * The glyph's ink (owner, after the QA panel): the two kinds a row's words alone wouldn't set apart are tinted, your
 * promise in the unread's ink, a reply owed to you in the success ink (both 3:1 on every surface they're drawn on,
 * `CONTRAST_PAIRS`); the rest stay muted.
 */
export function itemTone(item: PersonItem): string {
  if (item.kind === "awaiting") return "text-success-ink";
  return item.item.why.kind === "promise" ? "text-unread" : "text-muted-foreground";
}

import { itemParts, itemWhen } from "@terno/client/people";
export { itemParts, itemWhen, waited } from "@terno/client/people";

/** Plan 388: an item's words under its person, their name taken out of the AI's (`withoutName`): the list's and the page's. */
export function itemSaid(item: PersonItem, name: string): { label: string; text: string } {
  const parts = itemParts(item);
  return { label: parts.label, text: parts.task ? withoutName(parts.text, name) : parts.text };
}

/**
 * One thing open between you, on a person's page (plan 388): the shared task row (`TaskRow`), as the reader's items are, on
 * the page itself: a round tick, the words ("Asked you · Answer them about…") as one button opening its conversation, when
 * at the end (Missed's ink when late), and on hover Done and ⋯ (Later ▸, Remove). The tick and Done are one act; an item
 * with no act of What matters' (`actable`) shows no tick and no controls. `data-morph` names it for the act's morph (plan
 * 251): it leaves, and the lines under it glide up. One put off with Later reads quieter, with when it's back.
 */
export function PersonItemLine({ item, morphName, name }: { item: PersonItem; morphName: string; /** whose page: their name comes out of the words */ name: string }) {
  const thread = personItemThread(item);
  const { label, text } = itemSaid(item, name);
  const when = itemWhen(item);
  const now = Date.now();
  const task = item.kind === "today" ? taskOf(item.item.why, now, item.item.thread) : null;
  const actable = item.kind === "awaiting" || task !== null;
  const said = `${label} · ${text}`;
  return (
    <TaskRow
      label={said}
      done={(via) => actOnPersonItem(item, "done", undefined, via)}
      data-morph={morphName}
      data-testid="person-item"
      data-item={personItemId(item)}
      data-later={when.later || undefined}
      className="rounded-lg px-3 hover:bg-row-hover"
      lineClassName="py-1.5 text-base"
    >
      {actable ? <TaskTick testId="person-item-tick" /> : <TaskTickSpace />}
      <TaskBody className="@min-[480px]/items:items-baseline">
        <button
          type="button"
          data-testid="person-item-open"
          data-place={`item:${personItemId(item)}`}
          onClick={() => openFromPerson(thread.id)}
          className={cn("min-w-0 flex-1 rounded-sm py-1 text-left text-pretty wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-ring", when.later ? "text-foreground-soft" : "text-foreground")}
        >
          <span className="font-medium">{label}</span>
          <span className="text-muted-foreground"> · </span>
          {text}
        </button>
        {/* the when at the column's edge; Done and ⋯ over it on hover and focus (faded, never out of the tab order) */}
        {(when.text || actable) && (
          <span className={TASK_SLOT}>
            {when.text && (
              <span data-testid="person-item-when" className={cn("text-sm tabular", actable && TASK_GIVES_WAY, when.late ? "font-medium text-destructive-ink" : "text-muted-foreground")}>
                {when.text}
              </span>
            )}
            {actable && (
              <TaskControls data-testid="person-item-actions" rest="over">
                <TaskDone testId="person-item-done" shortcut={DONE_KEY} />
                <TaskMenu
                  testPrefix="person-item"
                  span={{ before: null, limit: null }}
                  presets={personLaterPresets(item, now)}
                  pickLater={() => pickPersonLater(item)}
                  words={{ remove: t("people.menu.remove"), removeNote: t("people.menu.removeNote"), laterNote: t("people.menu.laterNote") }}
                  acts={{ later: (at) => void actOnPersonItem(item, "later", at), hand: null, remove: () => void actOnPersonItem(item, "dismiss") }}
                />
              </TaskControls>
            )}
          </span>
        )}
      </TaskBody>
    </TaskRow>
  );
}

/** An item's Later moments now: a reply owed to you, anywhere ahead; one of What matters', in its window. */
export function personLaterPresets(item: PersonItem, now: number) {
  if (item.kind === "awaiting") return laterPresets({ before: null, limit: null }, now);
  const task = taskOf(item.item.why, now, item.item.thread);
  return task ? laterChoices(task, now) : [];
}

/**
 * Later's presets in its window, then a moment of your own (What matters' own picker, `PersonLaterDialog`): the page's menu
 * and the card's submenu.
 */
export function LaterChoices({ item, presets, now, via = "page", testPrefix = "person-item-later" }: { item: PersonItem; presets: ReturnType<typeof personLaterPresets>; now: number; via?: "page" | "card"; testPrefix?: string }) {
  const later = (at: number) => void (via === "card" ? actOnCardItem(item, "later", at) : actOnPersonItem(item, "later", at));
  return (
    <>
      {presets.map((p) => (
        <DropdownMenuItem key={p.id} data-testid={`${testPrefix}-${p.id}`} onClick={() => later(p.at)}>
          <span className="min-w-0 flex-1 truncate">{presetLabel(p.id)}</span>
          <DropdownMenuShortcut className="tracking-normal tabular-nums">{presetWhen(p, now)}</DropdownMenuShortcut>
        </DropdownMenuItem>
      ))}
      {presets.length > 0 && <DropdownMenuSeparator />}
      <DropdownMenuItem data-testid={`${testPrefix}-pick`} onClick={() => pickPersonLater(item, via)}>
        <CalendarClock />
        <span className="min-w-0 flex-1 truncate">{t("dated.pickDate")}</span>
      </DropdownMenuItem>
    </>
  );
}
