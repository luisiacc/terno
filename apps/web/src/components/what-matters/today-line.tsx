import type { TodayCounts } from "@terno/core";
import { todayLead } from "@terno/client/feed";
import { useToday } from "~/state/today";

/** The lead under What matters' title (plan 324), in place of plan 210's "1 missed · 3 to do today · 5 waiting". */
export function TodayLine() {
  return <TodayLineView counts={useToday((s) => s.counts)} />;
}

/** The lead from its numbers alone (plan 297: the setup step's sample feed). */
export function TodayLineView({ counts }: { counts: TodayCounts }) {
  const { due, waiting } = todayLead(counts);
  if (!due && !waiting) return null;
  return (
    <p data-testid="today-line" className="text-lg font-medium leading-snug tracking-tight text-pretty tabular">
      {due && (
        <span data-testid="today-due" className="text-feed-ink">
          {due}
        </span>
      )}
      {due && waiting && " "}
      {waiting && (
        <span data-testid="today-waiting" className={due ? "text-muted-foreground" : "text-feed-ink"}>
          {waiting}
        </span>
      )}
    </p>
  );
}
