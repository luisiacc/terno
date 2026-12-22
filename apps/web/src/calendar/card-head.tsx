// Plan 531: the event card's head, which stays put while its lines scroll: the title, the calendar, ⋯ and ×.
import { calendarColor } from "@terno/client/calendar/format";
import type { CalendarEventDraft } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { CloseButton } from "@terno/ui/components/close-button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@terno/ui/components/dropdown-menu";
import { IconButton } from "@terno/ui/components/icon-button";
import { Input } from "@terno/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@terno/ui/components/popover";
import { Select, SelectTrigger, SelectValue } from "@terno/ui/components/select";
import { Ellipsis, Lock, Mail, Repeat, Trash2 } from "@terno/ui/icons";
import { useEffect, useRef, type ReactNode, type Ref, type RefObject } from "react";
import { setApp, useApp } from "~/state/app";
import { CalendarDot } from "./calendar-colors";
import type { DisplayCalendar } from "./calendar-groups";
import { CalendarOptions } from "./calendar-options";
import type { useSuggestion } from "./suggested";
import type { useEventDestinations } from "./use-event-destinations";
import { deleteEditing, dismissCalendarQuestion, escapeEditor, saveEditing, useEditing, useEventForm, type Editing } from "./state";

export function CardHead({ children, calendar, menu }: { children: ReactNode; calendar: ReactNode; menu?: ReactNode }) {
  const scopeAsk = useEditing((s) => s.scopeAsk);
  const atPress = useRef<typeof scopeAsk>(null);
  return <div className="flex shrink-0 flex-col px-2 pt-2 pb-1">
    <div className="flex items-start gap-1">
      <div className="min-w-0 flex-1">{children}</div>
      <div className="flex h-8 shrink-0 items-center gap-1 pr-1">
        {menu}
        <CloseButton size="sm" label={t("common.close")} data-testid="calendar-inspector-close"
          onPointerDown={() => { atPress.current = scopeAsk; }}
          onClick={(e) => {
            // A picker closing on this press can ask which occurrences to save before the click arrives.
            if (!scopeAsk) escapeEditor();
            else if (e.detail === 0 || atPress.current === scopeAsk) dismissCalendarQuestion();
          }} />
      </div>
    </div>
    {calendar}
  </div>;
}

const TITLE = "text-base font-semibold";

export function PlainTitle({ id, title }: { id: string; title: string }) {
  return <h2 id={id} className={`${TITLE} flex min-h-8 items-center px-2 py-1 wrap-anywhere`} title={title} data-testid="calendar-detail-title">
    <span className="line-clamp-3 min-w-0">{title || t("calendar.untitled")}</span>
  </h2>;
}

/** The title, read until it's clicked. A new event's is the field from the start. */
export function CardTitle({ id, editing, writable, blocked, suggestion, inputRef, editRef, set, finish }: {
  id: string; editing: Editing; writable: boolean;
  /** what's typed elsewhere can't be saved yet: Return adds a new event no sooner than Add event would */
  blocked: boolean; suggestion: ReturnType<typeof useSuggestion>;
  inputRef: Ref<HTMLInputElement>; editRef: RefObject<HTMLButtonElement | null>;
  set: (patch: Partial<CalendarEventDraft>, commit?: boolean) => void; finish: () => void;
}) {
  const open = useEventForm((s) => s.title);
  const asking = useEditing((s) => s.scopeAsk !== null);
  const { draft, event, session } = editing;
  const here = () => useEditing.getState().editing?.session === session;
  if (event && !open) return <h2 data-testid="calendar-detail-title">
    <Button ref={editRef} variant="ghost" className={`${TITLE} h-auto min-h-8 w-full justify-start px-2 py-1 text-left whitespace-normal wrap-anywhere`}
      aria-label={t("calendar.editTitle", { title: draft.title || t("calendar.untitled") })} title={t("common.edit")} data-testid="calendar-edit"
      onKeyDown={(e) => {
        if (!writable || asking || e.repeat || e.metaKey || e.altKey || e.ctrlKey || e.shiftKey || (e.key !== "Backspace" && e.key !== "Delete")) return;
        e.preventDefault();
        void deleteEditing();
      }}
      onClick={() => useEventForm.setState({ title: true })}>
      <span id={id} className="line-clamp-3 min-w-0">{draft.title || t("calendar.untitled")}</span>
    </Button>
  </h2>;
  return <Input ref={inputRef} id={id} autoFocus aria-label={t("calendar.field.title")} readOnly={!writable}
    placeholder={t(event ? "calendar.field.titlePlaceholder" : "calendar.field.createTitle")} data-testid="calendar-title"
    value={draft.title} onChange={(e) => set({ title: e.target.value }, false)}
    onFocus={(e) => { if (event) e.currentTarget.select(); }}
    onBlur={(e) => { if (event || !(e.relatedTarget instanceof Element && e.relatedTarget.closest("[data-testid=calendar-inspector]"))) finish(); }}
    onKeyDown={(e) => {
      if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
      e.preventDefault();
      if (!event && blocked) return;
      const taken = !e.shiftKey && suggestion;
      if (taken && here()) set(taken, false);
      const input = e.currentTarget;
      const value = taken ? taken.title : input.value;
      void saveEditing(undefined, true).then((saved) => {
        if (!saved || document.activeElement !== input || input.value !== value || !here()) return;
        useEventForm.setState({ title: false });
        requestAnimationFrame(() => {
          if (document.activeElement === document.body && here()) editRef.current?.focus({ preventScroll: true });
        });
      });
    }}
    className={`${TITLE} h-8 border-transparent bg-transparent px-2 shadow-none md:text-base`} />;
}

/** Where the event is kept: a quiet choice, or its name alone when it can't be moved. */
export function CardCalendar({ value, home, destinations, items, locked, writable, onChange }: {
  value: number; home: DisplayCalendar | undefined; destinations: readonly DisplayCalendar[]; items: ReturnType<typeof useEventDestinations>["items"];
  /** its guests were invited from this account */
  locked: boolean; writable: boolean; onChange: (id: number) => void;
}) {
  const accounts = useApp((s) => s.accounts);
  const dot = <CalendarDot color={calendarColor(home, accounts)} />;
  const line = "h-6 max-w-full min-w-0 self-start gap-1.5 px-2 text-xs font-normal text-muted-foreground";
  if (writable && destinations.length > 1) return <Select value={value} onValueChange={(v) => onChange(Number(v))} items={items}>
    <SelectTrigger aria-label={t("calendar.field.calendar")} look="inline" size="sm" title={home?.label} data-testid="calendar-calendar"
      className={`${line} bg-transparent hover:bg-muted data-popup-open:bg-muted data-[size=sm]:h-6 [&_svg:not([class*='size-'])]:size-3.5`}>
      <span className="flex min-w-0 items-center gap-1.5">{dot}<SelectValue className="block min-w-0 truncate" /></span>
    </SelectTrigger>
    <CalendarOptions calendars={destinations} />
  </Select>;
  if (writable && locked) return <Popover>
    <PopoverTrigger render={<Button size="xs" variant="ghost" className={line} data-testid="calendar-locked" />}>
      {dot}<span className="truncate">{home?.label}</span><Lock className="size-3 shrink-0 text-muted-foreground" aria-hidden />
    </PopoverTrigger>
    <PopoverContent className="w-64 text-sm">{t("calendar.refused.invitedMove")}</PopoverContent>
  </Popover>;
  return <span className={`flex items-center ${line}`}>{dot}<span className="truncate" title={home?.label}>{home?.label}</span></span>;
}

/** ⋯: what isn't on a line. Each runs once the menu is gone, on the event as it then is. */
export function CardMenu({ ref, options, email, remove }: {
  ref: RefObject<HTMLButtonElement | null>; options?: () => void; email?: (details: boolean) => void; remove?: () => void;
}) {
  const asking = useEditing((s) => s.scopeAsk !== null);
  const next = useRef<(() => void) | null>(null);
  const chose = useRef(false);
  const open = useRef(false);
  useEffect(() => () => { if (open.current) setApp({ menuOpen: false }); }, []);
  const item = (run: () => void) => () => {
    next.current = run;
    chose.current = true;
  };
  return <DropdownMenu
    onOpenChange={(shown) => {
      open.current = shown;
      if (shown) {
        next.current = null;
        chose.current = false;
      }
      setApp({ menuOpen: shown });
    }}
    onOpenChangeComplete={(shown) => {
      const run = next.current;
      if (shown || !run) return;
      next.current = null;
      // it starts from the card, whose focus then goes where what was chosen takes it: a question, a line, the dates
      ref.current?.focus({ preventScroll: true });
      // a field left for the menu can have asked which occurrences it changes: that's answered first
      if (!useEditing.getState().scopeAsk) run();
    }}>
    <DropdownMenuTrigger render={<IconButton ref={ref} label={t("calendar.moreActions")} data-testid="calendar-more-actions" />}><Ellipsis aria-hidden /></DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-auto" finalFocus={() => !chose.current} data-testid="calendar-card-menu">
      {options && <DropdownMenuItem disabled={asking} onClick={item(options)} data-testid="calendar-menu-options"><Repeat />{t("calendar.repeatAndAvailability")}</DropdownMenuItem>}
      {email && <>
        <DropdownMenuItem disabled={asking} onClick={item(() => email(false))} data-testid="calendar-email-guests"><Mail />{t("calendar.emailGuests")}</DropdownMenuItem>
        <DropdownMenuItem disabled={asking} onClick={item(() => email(true))} data-testid="calendar-email-details"><Mail />{t("calendar.emailGuestsDetails")}</DropdownMenuItem>
      </>}
      {remove && <>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" disabled={asking} onClick={item(remove)} data-testid="calendar-delete"><Trash2 />{t("calendar.delete")}</DropdownMenuItem>
      </>}
    </DropdownMenuContent>
  </DropdownMenu>;
}
