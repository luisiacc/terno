import { t } from "@terno/i18n";
import { cn } from "@terno/ui/lib/utils";
import { parseAddressList } from "@terno/core";
import type { ScheduledElsewhere, ScheduledInfo } from "@terno/core/rpc";
import { PopoverTrigger } from "@terno/ui/components/popover";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@terno/ui/components/dropdown-menu";
import { ChevronDown, Clock, PenLine } from "@terno/ui/icons";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useAttachmentUploads } from "~/lib/attachments";
import { composeIntent, focusDraftOnScreen, openStoredDraft } from "~/lib/compose";
import { pinnedKey } from "~/lib/pinned-draft-state";
import { getApp, getSelectionWriteRevision } from "~/state/app";
import { authored, useDrafts, type LocalDraft } from "~/lib/drafts";
import { shownInvalid, useRecipientTyping } from "~/lib/recipient-typing";
import { scheduledLabel, scheduledWhenShort, useScheduled } from "~/lib/scheduled";
import { ElsewherePopover, ScheduledPopover } from "./scheduled-popover";

/** What a draft's line shows, and nothing else: typing in its body renders no line. */
interface DraftLine {
  subject: string;
  mode: string;
  toText: string;
  invalid: string | null;
}

function useDraftLine(key: string): DraftLine | null {
  // only typing in this draft's recipient fields renders it again (plan 209)
  const typing = useRecipientTyping((s) => s[key]);
  return useDrafts(
    useShallow((s) => {
      const d = s.drafts[key];
      if (!d) return null;
      // put away with an address that can't be one, it still says so: it won't send like that (plan 158); the entry
      // still being typed isn't named (plan 209)
      return { subject: d.subject, mode: d.mode, toText: d.toText, invalid: shownInvalid(d, typing) };
    }),
  );
}

/** Who a draft goes to, for its one line. */
function recipientsLine(toText: string): string {
  const first = toText.split(",")[0]?.trim();
  if (!first) return t("compose.strip.none");
  const name = first.replace(/<.*$/, "").replace(/"/g, "").trim() || first.replace(/[<>]/g, "");
  const more = toText.split(",").length - 1;
  return t("compose.strip.to", { recipients: more > 0 ? t("compose.strip.andMore", { name, count: more }) : name });
}

/** Plan 94's "To …" line, from a scheduled send's addresses. */
function scheduledTo(s: Pick<ScheduledInfo, "to">): string {
  const first = s.to[0];
  if (!first) return "";
  const name = first.name || first.email;
  return s.to.length > 1 ? t("compose.strip.andMore", { name, count: s.to.length - 1 }) : name;
}

const draftSubject = (d: DraftLine) => d.subject || t(d.mode === "new" ? "compose.untitled" : "common.noSubject");
const scheduledSubject = (s: ScheduledInfo) => s.subject || t(s.mode === "new" ? "compose.untitled" : "common.noSubject");

type Uploads = { keys: Set<string>; waiting: Set<string> };
/**
 * Plan 175: every draft with the user's words in it, wherever it is (on a row, open, pinned, put away). A file on its
 * way counts as written: closing kept the draft, so Esc has its item to land on. A send in flight stays until it's
 * sent: it can be opened again (never sent twice, plan 158).
 */
const counted = (d: LocalDraft, uploads: Uploads) => authored(d) || uploads.keys.has(d.key) || uploads.waiting.has(d.key);

/** How many, and which when there's one: all the closed row needs, so typing in a draft (its body, its order) renders nothing here. */
function useDraftCount(): string | number {
  const uploads = useAttachmentUploads((s) => s);
  return useDrafts((s) => {
    let n = 0, only = "";
    for (const d of Object.values(s.drafts)) if (counted(d, uploads)) { n++; only = d.key; }
    return n === 1 ? only : n;
  });
}

/** The open dropdown's drafts, newest first (of two from the same moment, the one begun later): only it follows their order. */
function useDraftKeys(): string[] {
  const uploads = useAttachmentUploads((s) => s);
  return useDrafts(
    useShallow((s) =>
      Object.values(s.drafts)
        .map((d, i) => ({ d, i }))
        .filter(({ d }) => counted(d, uploads))
        .sort((a, b) => b.d.updatedAt - a.d.updatedAt || b.i - a.i)
        .map(({ d }) => d.key),
    ),
  );
}

// more than one line holds: the rest would only be cut off
const PEOPLE_SHOWN = 8;

/** A person on the row of several: who (their address, any case) and how the line names them (the name, else the address). */
interface Person { who: string; label: string }
const person = (name: string, email: string): Person | null => (email || name ? { who: (email || name).toLowerCase(), label: name || email } : null);

// a To field's first recipient, kept by the field's text (a draft's object is new with every edit to any draft's
// state, its To rarely is); bounded, cleared when full
const firstOf = new Map<string, Person | null>();
const firstOfDraft = (d: LocalDraft): Person | null => {
  let p = firstOf.get(d.toText);
  if (p === undefined) {
    if (firstOf.size >= 4096) firstOf.clear();
    const a = parseAddressList(d.toText)[0];
    firstOf.set(d.toText, (p = a ? person(a.name.trim(), a.email.trim()) : null));
  }
  return p;
};

/**
 * Who the several drafts go to, for the row that counts them: each one's first recipient, newest draft first, each
 * person (address) once, named as their newest draft names them. One pass over the drafts and a sort of the people
 * alone, on every change to the drafts; typing renders nothing unless it changes who's first. Flat (who, label, who,
 * label …) so equal lists compare equal.
 */
function useDraftPeople(): string[] {
  const uploads = useAttachmentUploads((s) => s);
  return useDrafts(
    useShallow((s) => {
      // each person's newest draft (of two from the same moment, the one begun later)
      const newest = new Map<string, { label: string; at: number; i: number }>();
      let i = 0;
      for (const d of Object.values(s.drafts)) {
        i++;
        if (d.toText === "" || !counted(d, uploads)) continue;
        const p = firstOfDraft(d);
        const was = p ? newest.get(p.who) : undefined;
        if (p && (!was || d.updatedAt > was.at || (d.updatedAt === was.at && i > was.i))) newest.set(p.who, { label: p.label, at: d.updatedAt, i });
      }
      return [...newest]
        .sort(([, a], [, b]) => b.at - a.at || b.i - a.i)
        .slice(0, PEOPLE_SHOWN)
        .flatMap(([who, { label }]) => [who, label]);
    }),
  );
}

/** The drafts' people, then the scheduled sends' first recipients not already there: the labels the row shows. */
function peopleLine(drafts: readonly string[], scheduled: readonly ScheduledInfo[]): string[] {
  const seen = new Set<string>(), labels: string[] = [];
  const add = (p: Person | null) => { if (p && !seen.has(p.who) && labels.length < PEOPLE_SHOWN) { seen.add(p.who); labels.push(p.label); } };
  for (let i = 0; i < drafts.length; i += 2) add({ who: drafts[i]!, label: drafts[i + 1]! });
  for (const s of scheduled) add(s.to[0] ? person(s.to[0].name.trim(), s.to[0].email.trim()) : null);
  return labels;
}

/**
 * Focus in a part of the row that gives way to another (one draft becomes several, a menu or Send later goes with its
 * row): `handOver` says so, and the row that replaces it takes focus. Read before the part leaves the page.
 */
function useHandsOver(ref: React.RefObject<HTMLElement | null>, handOver: React.RefObject<boolean>) {
  useLayoutEffect(() => () => {
    const active = document.activeElement;
    if (active && (ref.current?.contains(active) || active.closest("[data-testid=strip-menu], [data-testid=scheduled-popover], [data-testid=elsewhere-popover]"))) handOver.current = true;
  }, []);
}

/** A draft from the drafts row: focused where it is if it's open on screen, else opened as stored work. */
const openFromRow = async (key: string): Promise<void> => { if (!focusDraftOnScreen(key)) await openStoredDraft(key); };

// on the rows' lines: the icon where their text starts, the hover shape where theirs is
const ROW = cn("relative flex h-8 min-w-0 flex-1 items-center gap-2 px-5 text-left text-sm", "before:absolute before:inset-x-2 before:inset-y-px before:rounded-md focus-visible:outline-none focus-visible:before:ring-2 focus-visible:before:ring-ring");

/** The one draft: the row is it, said as a row says it, the pen and a Draft tag in the draft ink (plan 158). */
function DraftRow({ draftKey, handOver }: { draftKey: string; handOver: React.RefObject<boolean> }) {
  const ref = useRef<HTMLButtonElement>(null);
  useHandsOver(ref, handOver);
  const d = useDraftLine(draftKey);
  if (!d) return null;
  return (
    <button ref={ref} type="button" data-testid="strip-item" data-key={draftKey} onClick={() => void openFromRow(draftKey)} className={cn(ROW, "hover:before:bg-row-hover")}>
      <PenLine className="relative size-3.5 shrink-0 text-draft-foreground" />
      <span className="relative min-w-0 shrink truncate font-medium">{draftSubject(d)}</span>
      <span aria-hidden data-testid="strip-item-tag" className="relative shrink-0 text-xs leading-none font-medium text-draft-foreground">{t("list.draft")}</span>
      <span className={cn("relative min-w-0 flex-1 truncate", d.invalid !== null ? "text-destructive-ink" : "text-muted-foreground")} data-testid="strip-item-recipients">
        {d.invalid !== null ? t("compose.strip.invalid", { entry: d.invalid }) : recipientsLine(d.toText)}
      </span>
    </button>
  );
}

/**
 * The one scheduled send (plan 94): its clock, what and to whom, and when it goes (in the destructive ink while a
 * try failed). A click opens Send later on it: Send now, a new time, or Edit message.
 */
function ScheduledRow({ s, handOver }: { s: ScheduledInfo; handOver: React.RefObject<boolean> }) {
  const ref = useRef<HTMLButtonElement>(null);
  useHandsOver(ref, handOver);
  const recipients = scheduledTo(s);
  return (
    <ScheduledPopover s={s} align="start">
      {(open) => (
        <PopoverTrigger
          render={
            <button
              ref={ref}
              type="button"
              data-testid="strip-scheduled"
              data-draft-id={s.draftId}
              aria-label={scheduledLabel(s, recipients || t("compose.strip.none"))}
              className={cn(ROW, open ? "before:bg-row-hover" : "hover:before:bg-row-hover")}
            />
          }
        >
          <Clock className="relative size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          {/* the subject and the recipients take only the room left (no basis of their own), the recipients giving way
              first: when it goes, and its condition, read whole (the UI rating), and only a list at its narrowest with a
              long date cuts the time itself (Codex's code review). A share of the shrink would cut it by a sliver */}
          <span className="relative flex min-w-0 flex-1 items-center gap-2">
            <span className="min-w-0 shrink truncate font-medium">{scheduledSubject(s)}</span>
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{recipients ? t("compose.strip.to", { recipients }) : t("compose.strip.none")}</span>
          </span>
          <span className={cn("relative min-w-0 truncate text-xs tabular", s.error ? "text-destructive-ink" : "text-muted-foreground")} data-testid="strip-scheduled-when">
            {scheduledWhenShort(s)}
          </span>
        </PopoverTrigger>
      )}
    </ScheduledPopover>
  );
}

/** Plan 371: the one send, another device's: what and to whom, and when; a click offers Don't send (Cancel only). */
function ElsewhereRow({ e, handOver }: { e: ScheduledElsewhere; handOver: React.RefObject<boolean> }) {
  const ref = useRef<HTMLButtonElement>(null);
  useHandsOver(ref, handOver);
  const recipients = scheduledTo(e);
  return (
    <ElsewherePopover e={e} align="start">
      {(open) => (
        <PopoverTrigger
          render={
            <button
              ref={ref}
              type="button"
              data-testid="strip-elsewhere"
              aria-label={scheduledLabel(e, recipients || t("compose.strip.none"), true)}
              className={cn(ROW, open ? "before:bg-row-hover" : "hover:before:bg-row-hover")}
            />
          }
        >
          <Clock className="relative size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="relative flex min-w-0 flex-1 items-center gap-2">
            <span className="min-w-0 shrink truncate font-medium">{e.subject || t("common.noSubject")}</span>
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{t("sendLater.elsewhere")}</span>
          </span>
          <span className={cn("relative min-w-0 truncate text-xs tabular", e.unsure ? "text-destructive-ink" : "text-muted-foreground")} data-testid="strip-elsewhere-when">{scheduledWhenShort(e)}</span>
        </PopoverTrigger>
      )}
    </ElsewherePopover>
  );
}

// a menu item's second part: the row's own muted ink, at the body's weight
const ITEM_REST = "min-w-0 flex-1 truncate font-normal";

function DraftItem({ draftKey, choose }: { draftKey: string; choose: (key: string) => void }) {
  const d = useDraftLine(draftKey);
  if (!d) return null;
  return (
    <DropdownMenuItem data-testid="strip-item" data-key={draftKey} onClick={() => choose(draftKey)}>
      <PenLine className="text-draft-foreground" aria-hidden />
      <span className="min-w-0 shrink truncate">{draftSubject(d)}</span>
      <span className={cn(ITEM_REST, d.invalid !== null ? "text-destructive-ink" : "text-muted-foreground")} data-testid="strip-item-recipients">
        {d.invalid !== null ? t("compose.strip.invalid", { entry: d.invalid }) : recipientsLine(d.toText)}
      </span>
    </DropdownMenuItem>
  );
}

function ScheduledItem({ s, choose }: { s: ScheduledInfo; choose: (s: ScheduledInfo) => void }) {
  const recipients = scheduledTo(s);
  return (
    // named by what it shows (subject, recipients, when): a label of its own wouldn't match it (axe)
    <DropdownMenuItem data-testid="strip-scheduled" data-draft-id={s.draftId} onClick={() => choose(s)}>
      <Clock aria-hidden />
      {/* as the row: the subject and recipients take the room left, the time read whole (Codex's code review) */}
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span className="min-w-0 shrink truncate">{scheduledSubject(s)}</span>
        <span className={cn(ITEM_REST, "text-muted-foreground")}>{recipients ? t("compose.strip.to", { recipients }) : t("compose.strip.none")}</span>
      </span>
      <span className={cn("min-w-0 truncate text-xs font-normal tabular", s.error ? "text-destructive-ink" : "text-muted-foreground")} data-testid="strip-scheduled-when">
        {scheduledWhenShort(s)}
      </span>
    </DropdownMenuItem>
  );
}

function ElsewhereItem({ e, choose }: { e: ScheduledElsewhere; choose: (e: ScheduledElsewhere) => void }) {
  return (
    <DropdownMenuItem data-testid="strip-elsewhere" onClick={() => choose(e)}>
      <Clock aria-hidden />
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span className="min-w-0 shrink truncate">{e.subject || t("common.noSubject")}</span>
        <span className={cn(ITEM_REST, "text-muted-foreground")}>{t("sendLater.elsewhere")}</span>
      </span>
      <span className={cn("min-w-0 truncate text-xs font-normal tabular", e.unsure ? "text-destructive-ink" : "text-muted-foreground")}>{scheduledWhenShort(e)}</span>
    </DropdownMenuItem>
  );
}

/** Whether `key` opened: shown in its conversation, on the reader pane, or pinned (each takes focus itself, maybe a frame later). */
const draftOpened = (key: string) => getApp().compose?.key === key || getApp().draftShown?.key === key || pinnedKey() === key;

/**
 * Several: one row that says how many, the trigger of a dropdown of them (plan 175). A draft chosen there opens as
 * from its own row and takes focus itself, so the menu hands focus over rather than giving it back to the row (as
 * the thread menu's Reply does); a scheduled send chosen there opens Send later on it, under the row, for as long as
 * it's scheduled.
 */
function Several({ drafts, scheduled, elsewhere, handOver }: { drafts: number; scheduled: readonly ScheduledInfo[]; elsewhere: readonly ScheduledElsewhere[]; handOver: React.RefObject<boolean> }) {
  const rowRef = useRef<HTMLButtonElement>(null);
  useHandsOver(rowRef, handOver);
  const handOff = useRef(false);
  const people = peopleLine(useDraftPeople(), scheduled);
  const [picked, setPicked] = useState<number | null>(null);
  const pickedSend = picked === null ? undefined : scheduled.find((s) => s.draftId === picked);
  // sent, cancelled or moved elsewhere meanwhile: its Send later goes with it, and doesn't come back if it does
  useEffect(() => { if (picked !== null && !pickedSend) setPicked(null); }, [picked, pickedSend]);
  // plan 371: another device's, chosen: its Don't send, under the row, for as long as it's kept here
  const [pickedElsewhere, setPickedElsewhere] = useState<string | null>(null);
  const pickedOther = pickedElsewhere === null ? undefined : elsewhere.find((e) => e.sendId === pickedElsewhere);
  useEffect(() => { if (pickedElsewhere !== null && !pickedOther) setPickedElsewhere(null); }, [pickedElsewhere, pickedOther]);
  const sends = scheduled.length + elsewhere.length;
  const chooseDraft = (key: string) => {
    handOff.current = true;
    const before = composeIntent();
    const opening = openFromRow(key);
    // (read after the open's own first step, which marks the selection)
    const selection = getSelectionWriteRevision();
    void opening.then(() => {
      // one that didn't open (gone, refused) leaves focus nowhere: back to the row, unless anything happened
      // meanwhile (a later open, a key that moved the selection: what that did has the focus)
      if (!draftOpened(key) && composeIntent() <= before + 1 && getSelectionWriteRevision() === selection && document.activeElement === document.body) rowRef.current?.focus({ preventScroll: true });
    });
  };
  const chooseScheduled = (s: ScheduledInfo) => {
    handOff.current = true;
    setPicked(s.draftId);
  };
  const chooseElsewhere = (e: ScheduledElsewhere) => {
    handOff.current = true;
    setPickedElsewhere(e.sendId);
  };
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<button ref={rowRef} type="button" data-testid="strip-summary" className={cn(ROW, "hover:before:bg-row-hover data-popup-open:before:bg-row-hover")} />}
        >
          {drafts > 0 ? <PenLine className="relative size-3.5 shrink-0 text-draft-foreground" aria-hidden /> : <Clock className="relative size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
          {drafts > 0 && <span className="relative shrink-0 font-medium">{t("compose.strip.count", { count: drafts })}</span>}
          {drafts > 0 && sends > 0 && <span aria-hidden className="relative text-muted-foreground">·</span>}
          {sends > 0 && <span className={cn("relative shrink-0", drafts > 0 ? "text-muted-foreground" : "font-medium")}>{t("compose.strip.scheduled", { count: sends })}</span>}
          {people.length > 0 && <span className="relative min-w-0 flex-1 truncate text-muted-foreground" data-testid="strip-summary-people">{t("compose.strip.to", { recipients: people.join(", ") })}</span>}
          <ChevronDown className="relative ms-auto size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          data-testid="strip-menu"
          aria-label={t("compose.strip.label")}
          className="max-h-[min(40vh,var(--available-height))]"
          finalFocus={() => {
            const handedOff = handOff.current;
            handOff.current = false;
            return !handedOff;
          }}
        >
          <MenuItems scheduled={scheduled} elsewhere={elsewhere} chooseDraft={chooseDraft} chooseScheduled={chooseScheduled} chooseElsewhere={chooseElsewhere} />
        </DropdownMenuContent>
      </DropdownMenu>
      {pickedSend && <ScheduledPopover s={pickedSend} align="start" open onOpenChange={(open) => { if (!open) setPicked(null); }} anchor={rowRef} finalFocus={rowRef} />}
      {pickedOther && <ElsewherePopover e={pickedOther} align="start" open onOpenChange={(open) => { if (!open) setPickedElsewhere(null); }} anchor={rowRef} finalFocus={rowRef} />}
    </>
  );
}

/**
 * The dropdown's items, drafts newest first, then scheduled sends, then other devices' (plan 371): mounted, and following
 * the drafts, only while it's open.
 */
function MenuItems({ scheduled, elsewhere, chooseDraft, chooseScheduled, chooseElsewhere }: { scheduled: readonly ScheduledInfo[]; elsewhere: readonly ScheduledElsewhere[]; chooseDraft: (key: string) => void; chooseScheduled: (s: ScheduledInfo) => void; chooseElsewhere: (e: ScheduledElsewhere) => void }) {
  const keys = useDraftKeys();
  return (
    <>
      {keys.map((key) => (
        <DraftItem key={key} draftKey={key} choose={chooseDraft} />
      ))}
      {scheduled.map((s) => (
        <ScheduledItem key={s.draftId} s={s} choose={chooseScheduled} />
      ))}
      {elsewhere.map((e) => (
        <ElsewhereItem key={e.sendId} e={e} choose={chooseElsewhere} />
      ))}
    </>
  );
}

/**
 * Plan 175: the drafts row, at the top of the list whenever anything is written and not sent: every draft wherever
 * it is, and scheduled sends. One is the row itself; several are one row that says how many and opens them as a
 * dropdown. Counting them all keeps it steady: while there's anything, it changes only in what it says, never in
 * height, and never when the reader moves, so `j` never moves a row under it. It comes with the first draft and goes
 * with the last.
 */
export function DraftsStrip() {
  const drafts = useDraftCount();
  const scheduled = useScheduled((s) => s.items);
  // plan 371: other devices' sends kept here count as scheduled sends
  const elsewhere = useScheduled((s) => s.elsewhere);
  const rootRef = useRef<HTMLDivElement>(null);
  const handOver = useRef(false);
  const count = typeof drafts === "string" ? 1 : drafts;
  const total = count + scheduled.length + elsewhere.length;
  const shape = total > 1 ? "several" : typeof drafts === "string" ? `draft:${drafts}` : scheduled.length === 1 ? `scheduled:${scheduled[0]!.draftId}` : elsewhere.length === 1 ? `elsewhere:${elsewhere[0]!.sendId}` : "none";
  useLayoutEffect(() => {
    if (!handOver.current) return;
    handOver.current = false;
    const active = document.activeElement;
    if (!active || active === document.body) rootRef.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  }, [shape]);
  if (total === 0) return null;
  return (
    // close under the header (its own 6 px are the gap), and the header's 6 px again under the line, so the first row's
    // selection never touches it
    <div ref={rootRef} className="hairline-b mb-1.5 flex shrink-0 items-center pb-1" data-testid="drafts-strip" role="group" aria-label={t("compose.strip.label")}>
      {total > 1 ? (
        <Several drafts={count} scheduled={scheduled} elsewhere={elsewhere} handOver={handOver} />
      ) : typeof drafts === "string" ? (
        <DraftRow key={drafts} draftKey={drafts} handOver={handOver} />
      ) : scheduled.length ? (
        <ScheduledRow key={scheduled[0]!.draftId} s={scheduled[0]!} handOver={handOver} />
      ) : (
        <ElsewhereRow key={elsewhere[0]!.sendId} e={elsewhere[0]!} handOver={handOver} />
      )}
    </div>
  );
}
