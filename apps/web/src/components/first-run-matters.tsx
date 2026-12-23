import type { ThreadSummary, TodayCounts } from "@terno/core";
import { drawn, faceOf, itemWho, type FeedRow } from "@terno/client/feed";
import { t } from "@terno/i18n";
import type { DesignDefinition } from "@terno/ui/designs/index";
import { cn } from "@terno/ui/lib/utils";
import { taskOf } from "~/lib/dated";
import { LIST_TITLE } from "~/lib/list-title";
import { todaySentence, todayWhen } from "~/lib/today-sentence";
import { COLUMN, Item, LEFT_EDGE } from "./what-matters/feed";
import { TodayLineView } from "./what-matters/today-line";

interface Props {
  design: DesignDefinition;
  now: number;
  counts: TodayCounts;
  rows: readonly FeedRow[];
  threads: ReadonlyMap<number, ThreadSummary>;
  /** how many automated messages the last line stands for */
  automated: number;
  open?: number | null;
  onOpen?: (threadId: number) => void;
  onRest?: () => void;
}

const nothing = () => {};

/**
 * "What matters" from a sample's data alone, for setup's pictures (Pro's example, plan 297; the tour, plan 501): the feed's
 * own title, lead and lines (what-matters/feed.tsx) on its column, with none of its stores. No pills (they read the stores).
 */
export function MattersPane({ design, now, counts, rows, threads, automated, open = null, onOpen = nothing, onRest = nothing }: Props) {
  return (
    <section className="flex flex-col pb-4" data-testid="sample-matters">
      {/* (what comes in after the three, plan 543) */}
      <header data-setup-gathers="title" className="shrink-0 pb-2">
        <div className={cn(COLUMN, LEFT_EDGE)}>
          <div className="flex h-(--pane-bar) items-center">
            <h1 className={cn("min-w-0 flex-1 truncate", LIST_TITLE[design.variants.listHeader === "title" ? "title" : "display"])}>{t("today.title")}</h1>
          </div>
          <div className="pt-1 pb-3">
            <TodayLineView counts={counts} />
          </div>
        </div>
      </header>
      {drawn(rows, false).map((d) => {
        if (d.type !== "item" || !d.row.entry) return null;
        const { row } = d;
        const entry = d.row.entry;
        const thread = threads.get(row.threadId) ?? entry.thread;
        const task = taskOf(entry.why, now, thread) ?? undefined;
        const when = todayWhen(entry, now, row.group);
        return (
          <div key={d.key} className={cn(COLUMN, "@container py-px")}>
            {/* no sender icons: nothing is asked of the network */}
            <Item row={row} sentence={todaySentence(entry)} also={task?.also} meta={itemWho(thread, task, entry)} when={when.text} tone={when.tone} task={undefined} open={row.threadId === open} later={false} face={{ ...faceOf(thread, task, entry), icon: false }} picture={{ onOpen: () => onOpen(row.threadId) }} />
          </div>
        );
      })}
      <div data-setup-gathers="rest" className={cn(COLUMN, "@container py-px")}>
        <Item row={{ id: "sample:automated", threadId: 0, group: "waiting" }} sentence={t("today.digest.automatedRow", { count: automated })} meta={t("whatMatters.automatedLine")} when={null} tone="none" task={undefined} open={false} later={false} digest picture={{ onOpen: onRest }} />
      </div>
    </section>
  );
}
