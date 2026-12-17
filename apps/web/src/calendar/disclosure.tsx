import { Collapsible } from "@terno/ui/components/collapsible";
import { cn } from "@terno/ui/lib/utils";
import { useState, type ComponentProps } from "react";

// The button can be clicked with the keyboard even in a pointer-opened event.
export function CalendarDisclosure({ className, onOpenChange, ...props }: ComponentProps<typeof Collapsible>) {
  const [still, setStill] = useState(true);
  return (
    <Collapsible {...props}
      className={cn(className, still && "[&_[data-slot=collapsible-panel]]:transition-none [&_[data-slot=collapsible-chevron]]:transition-none")}
      onOpenChange={(open, details) => {
        setStill(!(details.event instanceof MouseEvent && details.event.detail > 0));
        onOpenChange?.(open, details);
      }}
    />
  );
}
