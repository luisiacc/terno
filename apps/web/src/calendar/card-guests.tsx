// Plan 531 (moved from the inspector): the guests of the event card, whom it adds, and the words its line says.
import { formatAddressList, isValidEmail, parseAddressList, type CalendarEventDraft, type CalendarEventView, type CalendarGuest } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Checkbox } from "@terno/ui/components/checkbox";
import { CloseButton } from "@terno/ui/components/close-button";
import { Popover, PopoverContent, PopoverTrigger } from "@terno/ui/components/popover";
import { cn } from "@terno/ui/lib/utils";
import { useEffect, useLayoutEffect, useState } from "react";
import { RecipientInput } from "~/components/recipient-input";
import { firstInvalid } from "~/lib/recipient-field";
import { LineSwap, LineText } from "./card-line";
import { SenderGuest } from "./event-actions";
import { saveEditing, useEventForm } from "./state";

type Answer = CalendarEventView["attendees"][number]["answer"];
const answered = (answer: Answer) => (answer === "unknown" ? "needsAction" : answer);
export const answerText = (answer: Answer) => t(`calendar.invites.answer.${answered(answer)}`);

/** "1 going, 1 maybe" */
export const answerCounts = (attendees: CalendarEventView["attendees"]) => (["accepted", "tentative", "declined", "needsAction"] as const).map((answer) => {
  const count = attendees.filter((g) => answered(g.answer) === answer).length;
  return count > 0 && t(`calendar.guests.${answer}`, { count });
}).filter(Boolean).join(", ");

/** "2 guests  1 going, 1 maybe"; one guest by name; without any, what `empty` offers. Open, only a title: they're listed under it. */
export function GuestsText({ open, ...text }: { open?: boolean } & Parameters<typeof GuestsSummary>[0]) {
  return <LineSwap open={open} title={t("calendar.field.guests")}><GuestsSummary {...text} /></LineSwap>;
}

function GuestsSummary({ guests, attendees, organizer, empty = t("calendar.field.addGuests") }: { guests: readonly Pick<CalendarGuest, "name" | "email">[]; attendees?: CalendarEventView["attendees"] | null; organizer?: string | null; empty?: string }) {
  const names = guests.map((g) => g.name || g.email);
  const answers = attendees?.length ? answerCounts(attendees) : null;
  if (!names.length) return organizer ? <LineText title={organizer}>{t("calendar.details.organizer")} · {organizer}</LineText> : <LineText empty>{empty}</LineText>;
  return <LineText title={names.join(", ")} more={<span data-testid="calendar-guest-summary">{answers || (names.length > 1 && names.join(", "))}</span>}>
    {names.length === 1 ? names[0] : t("calendar.guests.count", { count: names.length })}
  </LineText>;
}

/** The answers, to be read: an event whose guests can't be changed here. */
export function GuestAnswers({ attendees, organizer }: { attendees: CalendarEventView["attendees"]; organizer?: string | null }) {
  return <>
    {attendees.length > 0 && <ul aria-label={t("calendar.invites.answers")} className="flex flex-col" data-testid="calendar-guest-answers">
      {attendees.map((g) => <li key={g.email} className="flex min-h-7 items-center justify-between gap-2">
        <span className="min-w-0 wrap-anywhere" title={g.email}>{g.name || g.email}{g.optional && <span className="text-muted-foreground"> · {t("calendar.field.optional")}</span>}</span>
        <span className="shrink-0 text-muted-foreground">{answerText(g.answer)}</span>
      </li>)}
    </ul>}
    {organizer && <p className="py-1 text-xs text-muted-foreground wrap-anywhere">{t("calendar.details.organizer")} · {organizer}</p>}
  </>;
}

/** a guest list as the backend keeps it: addresses in lower case, a name or none */
const guestsOf = (text: string): CalendarGuest[] =>
  parseAddressList(text)
    .filter((a) => isValidEmail(a.email))
    .map((a) => ({ email: a.email.trim().toLowerCase(), name: a.name.trim() || null }));

/**
 * Stage 6: an event's guests. Before they're told, the composer's recipient field holds them all; once invitations went,
 * each one told is a line with their answer (and a × to take them off), and the field under them holds who's added since.
 * Saving tells nobody: Send invitations (or Send update, after a change they'd see), in the inspector's foot, does.
 */
export function Guests({ id, simulated, draft, event, accountId, onInvalid, onChange }: { onInvalid: (entry: string | null) => void; id: string; simulated?: boolean; draft: CalendarEventDraft; event: CalendarEventView | null; accountId: number; onChange: (guests: CalendarGuest[], commit: boolean) => void }) {
  const messageId = event?.sourceMessageId ?? draft.sourceMessageId;
  const told = new Set(event?.invites?.sentTo);
  const answers = new Map((event?.attendees ?? []).filter((a) => simulated || told.has(a.email.toLowerCase())).map((a) => [a.email.toLowerCase(), a]));
  const all = draft.guests ?? [];
  const listed = all.filter((g) => answers.has(g.email.toLowerCase()));
  const added = all.filter((g) => !answers.has(g.email.toLowerCase()));
  const [text, setText] = useState(() => formatAddressList(added.map((g) => ({ name: g.name ?? "", email: g.email }))));
  // Chips report their own errors. A partially typed address must also block delivery.
  useLayoutEffect(() => {
    const incompleteGuest = firstInvalid(text) !== null;
    if (!!useEventForm.getState().incompleteGuest !== incompleteGuest) useEventForm.setState({ incompleteGuest });
  }, [text]);
  // the guests as saved come back (in lower case, the organizer left out): the field shows them, unless it says the same
  const kept = JSON.stringify(added.map(({ email, name }) => ({ email, name })));
  useEffect(() => {
    setText((was) => (JSON.stringify(guestsOf(was)) === kept ? was : formatAddressList((JSON.parse(kept) as CalendarGuest[]).map((g) => ({ name: g.name ?? "", email: g.email })))));
  }, [kept]);
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5" data-testid="calendar-guests">
      {listed.length > 0 && (
        <ul className="flex max-h-28 flex-col gap-px overflow-y-auto" aria-label={t("calendar.invites.answers")} data-testid="calendar-guest-answers">
          {listed.map((g) => {
            const answer = answers.get(g.email.toLowerCase())!.answer;
            return (
              <li key={g.email} className="group/guest flex min-h-6 min-w-0 shrink-0 items-center gap-1.5 text-sm">
                <span className="min-w-0 flex-1 wrap-anywhere py-0.5" title={g.email}>{g.name || g.email}{g.optional && " · " + t("calendar.field.optional")}</span>
                <span className={cn("shrink-0", answer === "accepted" ? "text-foreground" : "text-muted-foreground")}>{t(`calendar.invites.answer.${answer === "unknown" ? "needsAction" : answer}`)}</span>
                <CloseButton size="sm" className="pointer-fine:opacity-0 pointer-fine:group-hover/guest:opacity-100 pointer-fine:focus-reveal:opacity-100" label={t("calendar.invites.remove", { name: g.name || g.email })} onClick={() => onChange(all.filter((x) => x !== g), true)} />
              </li>
            );
          })}
        </ul>
      )}
      <div
        // the filled field its neighbours are (Input's look), the chips and the caret inside it
        className="flex min-h-8 min-w-0 items-center rounded-lg border border-input bg-background px-2.5 transition-colors hover:border-ring focus-within:border-ring focus-within:ring-1 focus-within:ring-ring"
        // a saved event's guests are saved when the field is left (each chip isn't a save of its own)
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null) && !useEventForm.getState().deferScope && event) void saveEditing();
        }}
      >
        <RecipientInput
          id={id}
          autoFocus={!listed.length}
          testId="calendar-guests-input"
          inputLabel={t(listed.length ? "calendar.field.guestsMore" : "calendar.field.guestsPlaceholder")}
          onInvalid={onInvalid}
          label={t(event?.attendees.length ? "calendar.field.guests" : "calendar.field.addGuests")}
          value={text}
          onChange={(v) => {
            setText(v);
            onChange([...listed, ...guestsOf(v).map((g) => all.some((a) => a.email === g.email && a.optional) ? { ...g, optional: true } : g)], false);
          }}
          accountId={accountId}
          others={listed.map((g) => g.email)}
          placeholder={t(listed.length ? "calendar.field.guestsMore" : "calendar.field.guestsPlaceholder")}
          className="h-7 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-placeholder"
        />
      </div>
      {!all.length && !text.trim() && messageId != null && <SenderGuest messageId={messageId} threadId={event?.sourceThreadId}
        add={(guest) => onChange([guest], true)} />}
    </div>
  );
}

export function GuestRoles({ all, onChange }: { all: CalendarGuest[]; onChange: (guests: CalendarGuest[]) => void }) {
  const optionalCount = all.filter((g) => g.optional).length;
  return (
    <Popover>
      <PopoverTrigger render={<Button size="sm" variant="ghost" className="h-7 text-xs text-muted-foreground" data-testid="calendar-roles" />}
        onKeyDown={(e) => {
          // The trigger can still have focus while the popup is opening.
          if (e.currentTarget.getAttribute("aria-expanded") === "true" && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) e.stopPropagation();
        }}>
        {t("calendar.field.optionalGuests")}{optionalCount > 0 && ` · ${optionalCount}`}
      </PopoverTrigger>
      <PopoverContent align="start" onKeyDown={(e) => { if (e.key !== "Escape") e.stopPropagation(); }} className="flex max-h-72 w-72 flex-col gap-2 overflow-y-auto p-3 text-sm">
        <h3 className="font-medium">{t("calendar.field.optionalGuests")}</h3>
        {all.map((g, i) => <label key={i} className="flex min-w-0 items-center gap-2">
          <Checkbox checked={!!g.optional} aria-label={t("calendar.field.optionalFor", { name: g.name || g.email })}
            onCheckedChange={(optional) => onChange(all.map((a) => a !== g ? a : { email: g.email, name: g.name, ...(optional && { optional: true }) }))} />
          <span className="truncate" title={g.email}>{g.name || g.email}</span>
        </label>)}
      </PopoverContent>
    </Popover>
  );
}
