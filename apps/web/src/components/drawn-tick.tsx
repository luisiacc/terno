import { cn } from "@terno/ui/lib/utils";
import "./drawn-tick.css";

/** Draws itself in as it mounts (drawn-tick.css). Decoration: the words beside it say what's done. */
export function DrawnTick({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" strokeLinecap="round" strokeLinejoin="round" className={cn("icon drawn-tick", className)}>
      {/* Hugeicons Tick02, inlined: the draw-in needs pathLength on the path */}
      <path d="M5 14L8.5 17.5L19 6.5" stroke="currentColor" pathLength={1} />
    </svg>
  );
}
