// Plan 531: a line of the event card. One icon, one text, at most one action; it opens in place, or is only read.
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@terno/ui/components/collapsible";
import type { MapPin } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import type { ReactNode, Ref } from "react";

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

const SWAP = "flex min-w-0 transition-[opacity,translate,filter,visibility] duration-fast ease-motion";
// the one coming in waits for the other to go, and ends with the panel
const COMING = "delay-[calc(var(--motion-base)-var(--motion-fast))]";
const GONE = "invisible opacity-0 blur-[2px]";

/** What a line says closed, and the title it has open, when the panel under it says the rest: the words sink towards the
 * panel and the title takes their place. */
export function LineSwap({ open, title, children }: { open?: boolean; title: string; children: ReactNode }) {
  return <span className="grid min-w-0 flex-1 *:col-start-1 *:row-start-1">
    <span data-slot="line-motion" className={cn(SWAP, open ? [GONE, "translate-y-1.5"] : COMING)}>{children}</span>
    <span data-slot="line-motion" className={cn(SWAP, open ? COMING : GONE)}><LineText>{title}</LineText></span>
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
    <Collapsible open={open} onOpenChange={onOpenChange} className="shrink-0">
      <div className="flex items-center">
        <CollapsibleTrigger ref={ref} disabled={disabled} chevron={open} data-testid={testId} className={cn(CARD_LINE, "w-auto hover:bg-muted")}>{icon}{text}</CollapsibleTrigger>
        {action}
      </div>
      {/* what's in it slides out from under its line */}
      <CollapsiblePanel keepMounted={keepMounted} className="group/line"><div data-slot="line-motion" className={cn("pt-0.5 pb-2 text-sm transition-[opacity,translate] duration-base ease-motion group-data-ending-style/line:-translate-y-2 group-data-ending-style/line:opacity-0 group-data-starting-style/line:-translate-y-2 group-data-starting-style/line:opacity-0", UNDER_LINE)}>{children}</div></CollapsiblePanel>
    </Collapsible>
  );
}
