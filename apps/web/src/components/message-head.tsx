import type { Address } from "@terno/core";
import { t } from "@terno/i18n";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { cn } from "@terno/ui/lib/utils";
import type { ReactNode } from "react";
import { SenderAvatar } from "./sender-avatar";

const named = (a: Address) => Boolean(a.name) && a.name !== a.email;

/**
 * Who a message went to: To, then Cc, on one quiet line. One person by name has their address beside it, as the sender
 * has; several have everyone's, name and address, on hover (those the cut line hides too).
 */
export function Recipients({ m, className }: { m: { to: readonly Address[]; cc: readonly Address[]; /** plan 392: the sender's own view (a held send) */ bcc?: readonly Address[] }; className?: string }) {
  const people = (list: readonly Address[]) => list.map((a) => a.name || a.email).join(", ");
  // plan 392: a Bcc-only message has nobody in To: the line starts with whoever it goes to
  const parts = [[t("reader.to"), m.to] as const, [t("reader.cc"), m.cc] as const, [t("reader.bcc"), m.bcc ?? []] as const].filter(([, list], i) => i === 0 ? list.length > 0 || (!m.cc.length && !m.bcc?.length) : list.length > 0);
  const everyone = parts.flatMap(([, list]) => list);
  const sole = everyone.length === 1 && named(everyone[0]!) ? everyone[0]! : null;
  const text = parts.map(([label, list]) => `${label} ${people(list)}`).join(" · ");
  const line = cn("block truncate text-xs text-muted-foreground", className);
  if (sole) {
    return (
      // the address keeps its place beside a long name (each cut on its own)
      <span data-testid="recipients" className={cn(line, "flex gap-2")}>
        <span className="min-w-0 truncate">{text}</span>
        <span data-testid="recipient-address" className="max-w-[60%] min-w-0 shrink-0 truncate">{sole.email}</span>
      </span>
    );
  }
  if (everyone.length < 2) return <span data-testid="recipients" className={line}>{text}</span>;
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
 * An open message's header: the avatar, who wrote it (the address beside a name), to whom. One family for a message and
 * for one still in its Undo window (plan 182): `trailing` is the date (and the chevron), or the window's status.
 */
export function OpenHead({ from, to, cc, bcc, icon, person, trailing, recipientsClass }: { from: Address; to: readonly Address[]; cc: readonly Address[]; bcc?: readonly Address[]; icon: boolean; person: boolean; trailing: ReactNode; recipientsClass?: string }) {
  const name = from.name || from.email;
  return (
    <>
      <SenderAvatar name={name} email={from.email} icon={icon} person={person} className="mt-px size-(--avatar-message) text-2xs" />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="type-sender-name min-w-0 truncate">{name}</span>
          {from.name && <span className="min-w-0 flex-1 basis-0 truncate text-xs text-muted-foreground">{from.email}</span>}
          {trailing}
        </span>
        <Recipients m={{ to, cc, bcc }} className={cn("mt-px", recipientsClass ?? "pr-8")} />
      </span>
    </>
  );
}
