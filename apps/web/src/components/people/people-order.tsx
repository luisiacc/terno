import { PEOPLE_OPEN_ORDERS, type PeopleOpenOrder } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@terno/ui/components/dropdown-menu";
import { ChevronDown } from "@terno/ui/icons";
import { useEffect, useRef } from "react";
import { setPeopleOrder } from "~/lib/people";
import { setApp } from "~/state/app";
import { usePeople } from "~/state/people";

/** An order's words, as Open's heading says it. */
export const openOrderLabel = (order: PeopleOpenOrder): string => t(order === "recent" ? "people.openOrder.recent" : "people.openOrder");

/**
 * Plan 354: Open's order at the end of its heading, the words it always said now a quiet menu: longest waiting first, or most
 * recent first. Its hover shape sits outside the rows' content line, so the words and chevron end where the rows' dates do.
 */
export function OpenOrderMenu() {
  const order = usePeople((s) => s.order);
  const label = openOrderLabel(order);
  // the mail's shortcuts wait while it's open (a letter on an item never archives the conversation beside it), and never
  // stay blocked behind it: the heading is a virtualized row, and may go while it's open
  const open = useRef(false);
  useEffect(
    () => () => {
      if (open.current) setApp({ menuOpen: false });
    },
    [],
  );
  return (
    <DropdownMenu
      onOpenChange={(next) => {
        open.current = next;
        setApp({ menuOpen: next });
      }}
    >
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="xs"
            data-testid="people-order"
            data-order={order}
            aria-label={t("people.openOrder.button", { order: label })}
            className="-my-1 -me-1.5 ms-auto min-w-0 shrink self-center font-normal text-muted-foreground hover:text-foreground aria-expanded:text-foreground [&_svg]:size-[1.15em]"
          />
        }
      >
        <span className="min-w-0 truncate">{label}</span>
        <ChevronDown data-icon="inline-end" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" data-testid="people-order-menu" className="w-auto min-w-48">
        <DropdownMenuRadioGroup value={order} onValueChange={(v) => setPeopleOrder(v as PeopleOpenOrder)}>
          {PEOPLE_OPEN_ORDERS.map((o) => (
            <DropdownMenuRadioItem key={o} value={o} closeOnClick data-testid={`people-order-${o}`}>
              {openOrderLabel(o)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
