import type { MessageDetail } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import type { DesignDefinition } from "@terno/ui/designs/index";
import { rowHeight } from "@terno/ui/designs/rows";
import { Sparkles } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { taskOf } from "~/lib/dated";
import { countsLate } from "~/lib/followups";
import { messageDate } from "~/lib/format";
import { LIST_TITLE } from "~/lib/list-title";
import { PANE_TITLE, PANE_TITLE_AFTER, READ_MEASURE, READING_COLUMN } from "~/lib/pane-lines";
import { todaySentence, todayWhen } from "~/lib/today-sentence";
import { AiCopyButton, AiProvenance } from "./ai-provenance";
import { AnswerTextView } from "./ask-page";
import type { ProFeature } from "./first-run-pro";
import type { ProSample } from "./first-run-pro-sample";
import { OpenHead } from "./message-head";
import { Heading as PeopleHeading, PersonRow } from "./people/people-list";
import { SourceButtonView } from "./pinned-ask";
import { ReplyReadyView } from "./reply-ready";
import { FollowupCardView } from "./thread-followups";
import { debtorOf, owedOf, ThreadRowView } from "./thread-row";
import { SummaryCardView } from "./thread-summary";
import { COLUMN, drawn, faceOf, Heading as FeedHeading, hasFaces, Item, itemWho, sectionTitle } from "./what-matters/feed";
import { TodayLineView } from "./what-matters/today-line";

/**
 * Plan 297: each of Pro's six drawn by the component that draws it in the app, from the sample's props alone, inside the
 * wrappers the app puts around it (its column, its padding), so the example is a pane of the app. What has no props-only
 * view (a pane's title, an open message) mirrors its markup, as plan 98's preview does: a change there is made here too.
 */
export type ProExample = (props: { sample: ProSample; design: DesignDefinition }) => React.ReactNode;

/** A list pane's title, in the design's title type (thread-list.tsx's and People's header). */
function PaneTitle({ design, children }: { design: DesignDefinition; children: React.ReactNode }) {
  return <h1 className={cn("min-w-0 flex-1 truncate", LIST_TITLE[design.variants.listHeader === "title" ? "title" : "display"])}>{children}</h1>;
}

/** What matters' feed (what-matters/feed.tsx): its header, then each heading and item on the feed's column. */
const WhatMatters: ProExample = ({ sample, design }) => {
  const { now, feed } = sample;
  const faces = hasFaces(design);
  const title = sectionTitle(design);
  return (
    <section className="flex flex-col pb-4">
      <header className="shrink-0 pb-2">
        <div className={cn(COLUMN, "pl-9")}>
          <div className="flex h-(--pane-bar) items-center">
            <PaneTitle design={design}>{t("today.title")}</PaneTitle>
          </div>
          <div className="-mt-1.5">
            <TodayLineView counts={feed.counts} />
          </div>
        </div>
      </header>
      {drawn(feed.rows, 0, false).map((d) => (
        <div key={d.key} className={cn(COLUMN, "@container py-px")}>
          {d.type === "heading" ? (
            <FeedHeading kind={d.kind} count={d.count} part={d.part} title={title} />
          ) : d.type === "item" && d.row.entry ? (
            (() => {
              const { row } = d;
              const entry = row.entry!;
              const thread = feed.threads.get(row.threadId) ?? entry.thread;
              const task = taskOf(entry.why, now, thread) ?? undefined;
              const when = todayWhen(entry, now, row.group);
              // no sender icons: nothing is asked of the network
              return <Item row={row} sentence={todaySentence(entry)} meta={itemWho(thread, task, entry)} when={when.text} tone={when.tone} task={undefined} open={false} later={false} face={{ ...faceOf(thread, task, entry), icon: false }} faces={faces} />;
            })()
          ) : null}
        </div>
      ))}
    </section>
  );
};

/** People (people/people-list.tsx): its header, then Open and Everyone, each person's row. */
const People: ProExample = ({ sample, design }) => {
  const { rows, open, everyone } = sample.people;
  return (
    <section className="flex flex-col pb-3">
      <header className="shrink-0 pr-4 pb-2 pl-2">
        <div className="flex h-(--pane-bar) items-center pr-1.5 pl-3">
          <PaneTitle design={design}>{t("people.title")}</PaneTitle>
        </div>
        <p className="type-list-subtitle -mt-1.5 flex min-h-[1lh] items-center gap-1 pb-2 pl-3 text-muted-foreground tabular">
          <Button variant="link-secondary" size="xs" className="h-auto px-0 text-[length:inherit] font-normal">{t("people.openLine", { count: open })}</Button>
          <span aria-hidden>·</span>
          <Button variant="link-secondary" size="xs" className="h-auto px-0 text-[length:inherit] font-normal">{t("people.everyoneLine", { count: everyone })}</Button>
        </p>
      </header>
      <div className="px-2">
        <ul className="w-full">
          {rows.map((row) => (
            <li key={`${row.kind}:${row.id}`}>{row.kind === "heading" ? <PeopleHeading row={row} /> : <PersonRow row={row} selected={false} tabbable={false} query="" lastEmail={row.open === null ? row.last : undefined} />}</li>
          ))}
        </ul>
      </div>
    </section>
  );
};

/**
 * An open message, as the reader draws one (reader.tsx's Message, open): who wrote it, to whom and when, then its text.
 * Mirrored: the reader's own reads the window's settings and the search's marks.
 */
function OpenMessage({ m }: { m: MessageDetail }) {
  return (
    <article className="relative hairline-b">
      <div className="relative -mx-2 flex w-[calc(100%+1rem)] items-start gap-2.5 rounded-lg px-2 pt-3 pb-1.5 text-left">
        <OpenHead from={m.from} to={m.to} cc={m.cc} icon={false} person trailing={<span className="ml-auto shrink-0 text-xs text-muted-foreground tabular">{messageDate(m.date)}</span>} />
      </div>
      <div className="pt-2 pb-4">
        <div className={cn("type-body whitespace-pre-wrap", READ_MEASURE, "text-foreground [overflow-wrap:anywhere]")}>{m.bodyText}</div>
      </div>
    </article>
  );
}

/** The reader's column (reader.tsx): the subject as its title, then what the conversation shows. */
function ReaderColumn({ subject, children }: { subject: string; children: React.ReactNode }) {
  return (
    <div className="@container pt-6 pb-6">
      <div className={READING_COLUMN}>
        <div className={PANE_TITLE_AFTER}>
          <h2 className={cn("relative min-w-0", PANE_TITLE)}>{subject}</h2>
        </div>
        {children}
      </div>
    </div>
  );
}

/** The Halden renewal in the reader: its summary above the conversation, then the newest message. */
const Summary: ProExample = ({ sample }) => {
  const { thread, summary, messages, last } = sample.summary;
  return (
    <ReaderColumn subject={thread.subject}>
      <section aria-label={t("summary.label")} data-summary-card>
        <SummaryCardView summary={summary} messages={messages} open mine={sample.mine} />
      </section>
      <OpenMessage m={last} />
    </ReaderColumn>
  );
};

/** Maya's dinner in the reader: her message, and under it the reply waiting. */
const Reply: ProExample = ({ sample }) => {
  const { thread, message, shown } = sample.reply;
  return (
    <ReaderColumn subject={thread.subject}>
      <OpenMessage m={message} />
      <ReplyReadyView shown={shown} everyone={null} toAll={false} />
    </ReaderColumn>
  );
};

/** Follow-ups' list (its rows, each saying what's owed and by whom), then Jonas's late promise as its conversation shows it. */
const Followups: ProExample = ({ sample, design }) => {
  const height = rowHeight(design, { compact: false, wide: false, results: false, lines: 1 });
  const { rows, card } = sample.followups;
  return (
    <section className="flex flex-col">
      <header className="shrink-0 pr-4 pb-2 pl-2">
        <div className="flex h-(--pane-bar) items-center gap-2 pr-1.5 pl-3">
          <PaneTitle design={design}>{t("followups.title")}</PaneTitle>
        </div>
      </header>
      <div className="relative shrink-0" style={{ height: rows.length * height }}>
        {rows.map(({ thread, owed }, i) => (
          <ThreadRowView
            key={thread.id}
            thread={thread}
            top={i * height}
            height={height}
            compact={false}
            wide={false}
            lines={1}
            icons={false}
            layout={design.variants.row}
            review={null}
            reminderTop={false}
            selected={false}
            checked={false}
            inSelection={false}
            account={undefined}
            categories={[]}
            hasDraft={false}
            code={null}
            reminder={undefined}
            remindersList={false}
            late={owed.some(countsLate)}
            owed={owedOf(owed, { list: true, offered: true })}
            debtor={debtorOf(owed, { list: true })}
            interactive={false}
          />
        ))}
      </div>
      <div className="@container hairline-t mt-2 pt-5 pb-5">
        <div className={READING_COLUMN}>
          <FollowupCardView row={card.row} messages={card.messages} mine={sample.mine} canNudge drafted={false} nudging={null} />
        </div>
      </div>
    </section>
  );
};

/** Ask your mail (ask-page.tsx): the question in its header, the answer with its citations, and the sources under it. */
const Ask: ProExample = ({ sample }) => {
  const { question, answer, sources, model, at } = sample.ask;
  return (
    <section className="flex flex-col bg-popover text-popover-foreground">
      {/* the header's question field, as text: cmdk's input lives only inside a command root */}
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border/60 ps-3 pe-2.5 text-sm">
        <Sparkles className="size-[1.15em] shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{question}</span>
      </div>
      <div className="space-y-4 px-[18px] py-3">
        <section className="space-y-1.5">
          <h3 className="sr-only">{question}</h3>
          <AnswerTextView text={answer} sources={sources} queries={[]} views={{}} visited={new Set()} />
          <div className="flex items-center gap-1 pt-0.5 text-xs text-muted-foreground">
            <AiCopyButton className="-ms-2" text={() => answer} failed={t("ask.copyFailed")} testId="first-run-ask-copy" />
            <AiProvenance model={model} at={at} testId="first-run-ask-provenance" className="ml-auto" />
          </div>
        </section>
      </div>
      <div className="border-t border-border/60 px-1.5 pb-1.5">
        <p className="px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground">{t("ask.sourcesCount", { count: sources.length })}</p>
        <ul className="flex flex-col gap-0.5">
          {sources.map((source, i) => (
            <li key={source.messageId}>
              <SourceButtonView source={source} n={i + 1} view="ok" visited={false} />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
};

export const PRO_EXAMPLES: Record<ProFeature, ProExample> = {
  whatMatters: WhatMatters,
  people: People,
  summary: Summary,
  reply: Reply,
  followups: Followups,
  ask: Ask,
};
