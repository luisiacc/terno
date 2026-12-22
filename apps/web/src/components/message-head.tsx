import type { Address } from "@terno/core";
import { t } from "@terno/i18n";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { cn } from "@terno/ui/lib/utils";
import type { ReactNode } from "react";
import { SenderAvatar } from "./sender-avatar";

const named = (a: Address) => Boolean(a.name) && a.name !== a.email;

/**
 * Who a message went to: To, then Cc, on one quiet line of names (owner: addresses only on hover). Hovering it shows
 * everyone's name and address, those the cut line hides too.
 */
export function Recipients({ m, className }: { m: { to: readonly Address[]; cc: readonly Address[]; /** plan 392: the sender's own view (a held send) */ bcc?: readonly Address[] }; className?: string }) {
  const people = (list: readonly Address[]) => list.map((a) => a.name || a.email).join(", ");
  // plan 392: a Bcc-only message has nobody in To: the line starts with whoever it goes to
  const parts = [[t("reader.to"), m.to] as const, [t("reader.cc"), m.cc] as const, [t("reader.bcc"), m.bcc ?? []] as const].filter(([, list], i) => i === 0 ? list.length > 0 || (!m.cc.length && !m.bcc?.length) : list.length > 0);
  const everyone = parts.flatMap(([, list]) => list);
  const text = parts.map(([label, list]) => `${label} ${people(list)}`).join(" · ");
  const line = cn("block truncate text-xs text-muted-foreground", className);
  // one address alone says it all on the line
  if (everyone.length < 2 && !everyone.some(named)) return <span data-testid="recipients" className={line}>{text}</span>;
  return (
    <Tooltip>
      {/* as wide as its words: the hover is on the names, not the empty end of the line */}
      <TooltipTrigger render={<span data-testid="recipients" className={cn(line, "w-fit max-w-full")} />}>{text}</TooltipTrigger>
      {/* one person a line, To and Cc in a column of their own; a long list scrolls. A click in it stays in it: the
          popup is the header button's child in React, and would fold the message */}
      <TooltipContent
        side="bottom"
        align="start"
        onClick={(e) => e.stopPropagation()}
        className="grid max-h-[min(20rem,var(--available-height))] max-w-96 grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 overflow-y-auto text-left font-normal select-text"
        data-testid="recipients-addresses"
      >
        {parts.flatMap(([label, list]) => list.map((a, i) => [
          <span key={`${label}${i}l`}>{i === 0 ? label : ""}</span>,
          <span key={`${label}${i}`} className="break-words">{named(a) ? `${a.name} <${a.email}>` : a.email}</span>,
        ]))}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * Plan 539: what a header says (who, when) stays; an address and a rare control show where the pointer or the keyboard
 * is. Faded, never removed: its place is kept (nothing shifts) and a screen reader still reads it. Inside a `group/mh`.
 * A touch screen has no hover: there it's always shown (task-row's rule).
 */
export const REVEAL = "opacity-0 transition-opacity duration-fast group-hover/mh:opacity-100 group-has-[:focus-visible]/mh:opacity-100 pointer-coarse:opacity-100";

/**
 * The address beside a named sender: on the header's hover or keyboard focus (plan 539), or `shown` where it's the thing
 * to check (a send in its Undo window: which account it goes from). A sender without a name shows the address as the name.
 */
export function SenderAddress({ from, shown = false }: { from: Address; shown?: boolean }) {
  if (!named(from)) return null;
  return <span data-testid="sender-address" className={cn("min-w-0 flex-1 basis-0 truncate text-xs has-[+[data-scheduling-wait]]:@max-[420px]:hidden text-muted-foreground", !shown && REVEAL)}>{from.email}</span>;
}

/**
 * An open message's header: the avatar, who wrote it (the address beside a name, on hover), to whom. One family for a
 * message and for one still in its Undo window (plan 182): `trailing` is the date (and the chevron), or the window's status.
 */
export function OpenHead({ from, to, cc, bcc, icon, person, trailing, recipientsClass, address }: { from: Address; to: readonly Address[]; cc: readonly Address[]; bcc?: readonly Address[]; icon: boolean; person: boolean; trailing: ReactNode; recipientsClass?: string; /** plan 539: always, not on hover */ address?: "shown" }) {
  const name = from.name || from.email;
  return (
    <>
      <SenderAvatar name={name} email={from.email} icon={icon} person={person} className="mt-px size-(--avatar-message) text-2xs" />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="type-sender-name min-w-0 truncate">{name}</span>
          <SenderAddress from={from} shown={address === "shown"} />
          {trailing}
        </span>
        <Recipients m={{ to, cc, bcc }} className={cn("mt-px", recipientsClass ?? "pr-8")} />
      </span>
    </>
  );
}
