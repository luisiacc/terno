import type { Address } from "@terno/core";
import { t } from "@terno/i18n";
import { cn } from "@terno/ui/lib/utils";
import type { ReactNode } from "react";
import { SenderAvatar } from "./sender-avatar";

/** Who a message went to: To, then Cc, on one quiet line. */
export function Recipients({ m, className }: { m: { to: readonly Address[]; cc: readonly Address[]; /** plan 392: the sender's own view (a held send) */ bcc?: readonly Address[] }; className?: string }) {
  const people = (list: readonly Address[]) => list.map((a) => a.name || a.email).join(", ");
  // plan 392: a Bcc-only message has nobody in To: the line starts with whoever it goes to
  const parts = [[t("reader.to"), m.to] as const, [t("reader.cc"), m.cc] as const, [t("reader.bcc"), m.bcc ?? []] as const].filter(([, list], i) => i === 0 ? list.length > 0 || (!m.cc.length && !m.bcc?.length) : list.length > 0);
  return (
    <span data-testid="recipients" className={cn("block truncate text-xs text-muted-foreground", className)}>
      {parts.map(([label, list]) => `${label} ${people(list)}`).join(" · ")}
    </span>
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
