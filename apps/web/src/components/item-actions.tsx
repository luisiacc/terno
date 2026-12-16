import type { Command, RemindPreset } from "@terno/core";
import { t } from "@terno/i18n";
import { Ban, CalendarClock, CalendarDays, CircleCheck, Clock, Forward } from "@terno/ui/icons";
import { useId, type ComponentType, type ReactNode } from "react";
import { presetLabel, presetWhen } from "~/lib/reminders";

type ItemProps = { "data-testid"?: string; "data-wide"?: boolean; "aria-describedby"?: string; onClick?: () => void; children: ReactNode };

/** A menu's own parts: What matters' right-click menu (context) and a reader row's ⋯ (dropdown) draw the same entries. */
export interface ItemMenuParts {
  Item: ComponentType<ItemProps>;
  Sub: ComponentType<{ children: ReactNode }>;
  SubTrigger: ComponentType<{ "data-testid"?: string; "aria-describedby"?: string; children: ReactNode }>;
  SubContent: ComponentType<{ className?: string; "data-testid"?: string; children: ReactNode }>;
  Separator: ComponentType;
  Shortcut: ComponentType<{ className?: string; children: ReactNode }>;
}

/** What an item's menu does: each act its place's own (a feed row's, a reader item's); a null one isn't offered. */
export interface ItemActs {
  /** Done, when the menu offers it (the reader's row has Done beside its ⋯) */
  done?: () => void;
  /** Later's presets in the item's window, as of `now` */
  presets: readonly RemindPreset[];
  later: (at: number) => void;
  /** Later's "Pick a date…": a moment of your own */
  pickLater: () => void;
  /** Hand to…: a conversation waiting on you is no item to hand on */
  hand: (() => void) | null;
  /** plan 475 §6.2: a new event from the item, on its day (Calendar on, the item dated); absent or null: not offered */
  addToCalendar?: (() => void) | null;
  remove: () => void;
}

/** Plan 388: a place's own words for Remove and the notes, where What matters' don't fit (a person's page) */
export interface ItemMenuWords {
  remove: string;
  removeNote: string;
  laterNote: string;
}

/**
 * Plan 355: an item's acts as menu entries, one list for every place that offers them, so they never drift: Done, Later ▸
 * (presets, Pick a date…), Hand to…, Remove from "What matters", each with what it does under it (plan 210's iteration 5).
 * Plan 357: Later is the one way to move an item (Change… went). `hint`, a command's key where the keys act on this item.
 */
export function ItemActionItems({ parts, acts, now, testPrefix, hint, words }: { parts: ItemMenuParts; acts: ItemActs; now: number; testPrefix: string; hint?: (command: Command) => ReactNode; words?: ItemMenuWords }) {
  const { Item, Sub, SubTrigger, SubContent, Separator, Shortcut } = parts;
  const laterId = useId();
  const handId = useId();
  const keepsId = useId();
  const calendarId = useId();
  return (
    <>
      {acts.done && (
        <Item data-testid={`${testPrefix}-done`} onClick={acts.done}>
          <CircleCheck />
          <span className="min-w-0 flex-1 truncate">{t("dated.done")}</span>
          {hint?.("today.done")}
        </Item>
      )}
      <Sub>
        <SubTrigger data-testid={`${testPrefix}-later`} aria-describedby={laterId}>
          <Clock />
          <span className="min-w-0 flex-1 truncate">{t("dated.later")}</span>
          {/* plan 210 (iteration 1): b opens Later's own picker on the item */}
          {hint?.("today.later")}
        </SubTrigger>
        <SubContent className="w-max min-w-60" data-testid={`${testPrefix}-later-list`}>
          {acts.presets.map((p) => (
            <Item key={p.id} data-testid={`${testPrefix}-later-${p.id}`} onClick={() => acts.later(p.at)}>
              <span className="min-w-0 flex-1 truncate">{presetLabel(p.id)}</span>
              <Shortcut className="tracking-normal tabular-nums">{presetWhen(p, now)}</Shortcut>
            </Item>
          ))}
          {acts.presets.length > 0 && <Separator />}
          <Item data-testid={`${testPrefix}-later-pick`} onClick={acts.pickLater}>
            <CalendarClock />
            <span className="min-w-0 flex-1 truncate">{t("dated.pickDate")}</span>
          </Item>
        </SubContent>
      </Sub>
      <MenuNote id={laterId} testId={`${testPrefix}-later-note`} text={words?.laterNote ?? t("whatMatters.menu.laterHides")} />
      {acts.addToCalendar && (
        <>
          <Item data-testid={`${testPrefix}-calendar`} data-wide aria-describedby={calendarId} onClick={acts.addToCalendar}>
            <CalendarDays />
            <span className="min-w-0 flex-1 truncate">{t("calendar.fromItem.add")}</span>
          </Item>
          <MenuNote id={calendarId} testId={`${testPrefix}-calendar-note`} text={t("calendar.fromItem.note")} />
        </>
      )}
      {/* plan 210 (iteration 4): Hand to…, an inline forward asking someone to take care of it; iteration 5: ⇧F and its note */}
      {acts.hand && (
        <>
          <Item data-testid={`${testPrefix}-hand`} data-wide aria-describedby={handId} onClick={acts.hand}>
            <Forward />
            <span className="min-w-0 flex-1 truncate">{t("whatMatters.handTo.action")}</span>
            {hint?.("today.handTo")}
          </Item>
          <MenuNote id={handId} testId={`${testPrefix}-hand-note`} text={t("whatMatters.menu.handForwards")} />
        </>
      )}
      {/* plan 210 (iteration 3): Remove says what it removes from, with what it leaves under it */}
      <Item data-testid={`${testPrefix}-dismiss`} data-wide aria-describedby={keepsId} onClick={acts.remove}>
        <Ban />
        <span className="min-w-0 flex-1 truncate">{words?.remove ?? t("whatMatters.menu.remove")}</span>
        {hint?.("today.remove")}
      </Item>
      <MenuNote id={keepsId} testId={`${testPrefix}-keeps`} text={words?.removeNote ?? t("whatMatters.menu.removeKeeps")} />
    </>
  );
}

/** What an act does, under its label at its edge, quietly (its item's `aria-describedby`). */
export function MenuNote({ id, testId, text }: { id: string; testId: string; text: string }) {
  return (
    <p id={id} className="ps-[calc(1rem+1.15em)] pb-1 text-sm" data-testid={testId}>
      <span className="text-xs text-muted-foreground">{text}</span>
    </p>
  );
}
