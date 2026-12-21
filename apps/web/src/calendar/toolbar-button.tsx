import { Button } from "@terno/ui/components/button";
import { cn } from "@terno/ui/lib/utils";
import type { ComponentProps, ReactNode } from "react";

/** A toolbar action: its icon and its name, or the icon alone (named for a hover and a screen reader) where the bar is short. */
export function ToolbarButton({ label, icon, className, ...props }: Omit<ComponentProps<typeof Button>, "children" | "className"> & { label: string; icon: ReactNode; className?: string }) {
  return (
    <Button size="sm" variant="ghost" aria-label={label} title={label} {...props}
      className={cn("gap-1.5 [&_svg]:size-[1.15em] max-[1359px]:size-8 max-[1359px]:p-0 max-[1359px]:[&_svg]:size-4", className)}>
      {icon}<span className="max-[1359px]:hidden">{label}</span>
    </Button>
  );
}
