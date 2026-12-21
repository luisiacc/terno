import { Switch } from "@terno/ui/components/switch";
import { cn } from "@terno/ui/lib/utils";
import type { ComponentProps } from "react";

/** Calendar's switch: in dark its track has an edge, so on and off both read against the card it sits on. */
export function EdgedSwitch({ className, ...props }: ComponentProps<typeof Switch>) {
  return <Switch {...props} className={cn("dark:data-checked:border-foreground dark:data-unchecked:border-muted-foreground", className as string)} />;
}
