// Plan 531: a line of the event card. One icon, one text, at most one action; it opens in place, or is only read.
import { CollapsiblePanel, CollapsibleTrigger } from "@terno/ui/components/collapsible";
import type { MapPin } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import type { ReactNode, Ref } from "react";
import { CalendarDisclosure } from "./disclosure";

export const CARD_LINE = "flex min-h-8 min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 py-1 text-left text-sm";
/** the text's own column, for what goes under a line */
export const UNDER_LINE = "pr-2 pl-8.5";

export function LineIcon({ icon: Icon }: { icon: typeof MapPin }) {
  return <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />;
}

/** `more` is said quietly after the text; `empty` is what could be added; `whole` wraps what can't be opened to be read. */
export function LineText({ children, more, empty, whole, title }: { children: ReactNode; more?: ReactNode; empty?: boolean; whole?: boolean; title?: string }) {
  return <span className={cn("min-w-0 flex-1", whole ? "wrap-anywhere" : "truncate", empty && "text-muted-foreground")} title={title}>
    {children}{more && <> <span className="ml-0.5 text-muted-foreground tabular-nums">{more}</span></>}
  </span>;
}

export function CardLine({ icon, text, action, children, testId, open, disabled, keepMounted, onOpenChange, ref }: {
  icon: ReactNode; text: ReactNode; action?: ReactNode; children?: ReactNode; testId: string; open?: boolean; disabled?: boolean;
  /** what's typed in it outlives its closing */
  keepMounted?: boolean;
  /** absent: the line is only read */
  onOpenChange?: (open: boolean) => void; ref?: Ref<HTMLButtonElement>;
}) {
  if (!onOpenChange) return <div className="flex shrink-0 items-center" data-testid={testId}><div className={CARD_LINE}>{icon}{text}</div>{action}</div>;
  return (
    <CalendarDisclosure open={open} onOpenChange={onOpenChange} className="shrink-0">
      <div className="flex items-center">
        <CollapsibleTrigger ref={ref} disabled={disabled} chevron={open} data-testid={testId} className={cn(CARD_LINE, "w-auto hover:bg-muted")}>{icon}{text}</CollapsibleTrigger>
        {action}
      </div>
      <CollapsiblePanel keepMounted={keepMounted}><div className={cn("pt-0.5 pb-2 text-sm", UNDER_LINE)}>{children}</div></CollapsiblePanel>
    </CalendarDisclosure>
  );
}
