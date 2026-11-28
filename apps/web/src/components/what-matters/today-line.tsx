import { t } from "@terno/i18n";
import type { TodayCounts } from "@terno/core";
import { useToday } from "~/state/today";

/**
 * Plan 324: What matters' numbers said as its lead, two sentences at most, run on as one line (the owner: "lets make it one
 * line"). What's due ("1 missed and 3 to do today."), in the rows' calmer ink (`feed-ink`, the owner); who is waiting
 * ("5 waiting on you, 1 overdue."), quieter after it, or in that ink on its own; both in medium weight, as the rows' sentences. The same disjoint parts as plan 210's line (iteration 3: missed, to do today, waiting; iteration 5:
 * the broken promises needed ahead beside waiting, never added again), so the sidebar's badge still reads as their sum; a
 * part that's nothing isn't said.
 */
export function todayLead(c: TodayCounts): { due: string | null; waiting: string | null } {
  const missed = c.missed > 0 ? t("today.line.missed", { count: c.missed }) : null;
  const today = c.today > 0 ? t("today.line.today", { count: c.today }) : null;
  const due = missed && today ? t("today.lead.and", { a: missed, b: today }) : (missed ?? today);
  const waiting = c.waiting > 0 ? t("today.lead.waiting", { count: c.waiting }) : null;
  const said = waiting !== null && c.overdue > 0 ? t("today.line.overdue", { count: c.overdue, waiting }) : waiting;
  return { due: due && t("today.lead.sentence", { text: due }), waiting: said && t("today.lead.sentence", { text: said }) };
}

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
