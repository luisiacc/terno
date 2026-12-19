// @vitest-environment jsdom
/**
 * Plan 297: the props-only views the setup step draws its examples with. Each renders from its props alone, the stores
 * left empty, and asks the backend nothing.
 */
import type { AskSourceRef, FollowupRow, MessageDetail, ThreadSummary } from "@terno/core";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
const call = vi.fn(async () => ({}));
vi.mock("~/rpc/connection", () => ({ client: { call, on: () => () => {}, connectionVersion: 1 } }));

const { Item } = await import("./what-matters/feed");
const { Heading: PeopleHeading, PersonRow } = await import("./people/people-list");
const { SummaryCardView } = await import("./thread-summary");
const { ReplyReadyView } = await import("./reply-ready");
const { FollowupCardView } = await import("./thread-followups");
const { ThreadRowView } = await import("./thread-row");
const { AnswerTextView } = await import("./ask-page");
const { SourceButtonView } = await import("./pinned-ask");

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  call.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  expect(call).not.toHaveBeenCalled();
});

async function draw(node: ReactNode) {
  await act(async () => root.render(node));
}
const text = () => host.textContent ?? "";
const HOUR = 3_600_000;
const message = (id: number, name: string, email: string, date: number): MessageDetail =>
  ({ id, threadId: -3, accountId: 1, from: { name, email }, replyTo: [], to: [], cc: [], subject: "Halden renewal", date, snippet: "", bodyText: null, bodyHtml: null, bodyState: "full", isRead: true, isStarred: false, isSent: false, hasAttachments: false, rfcMessageId: null, references: [], listId: null, attachments: [] }) as MessageDetail;

describe("What matters' Item", () => {
  it("draws its tile, its sentence and what follows it, and no Done or Later without a task (plan 324's calm list: no headings)", async () => {
    await draw(
      <Item
        row={{ id: "-1" as never, threadId: -1, group: "today" }}
        sentence="Reply to Maya about Friday's dinner"
        also="Bring the wine"
        meta="Maya Lind"
        when="Today"
        tone="today"
        task={undefined}
        open={false}
        later={false}
        face={{ name: "Maya Lind", email: "maya@example.com", icon: false, person: true }}
      />,
    );
    expect(host.querySelector("[data-testid=wm-sentence]")!.textContent).toBe("Reply to Maya about Friday's dinner Bring the wine");
    expect(host.querySelector("[data-testid=wm-meta]")!.textContent).toBe("Maya Lind");
    expect(host.querySelector("[data-testid=wm-when]")!.textContent).toBe("Today");
    expect(host.querySelector("[data-testid=wm-tile]")!.childElementCount).toBe(1);
    expect(host.querySelector("[data-testid=wm-controls]")).toBeNull();
  });
});

describe("People's PersonRow and Heading", () => {
  it("draw a section heading and a person with their address", async () => {
    await draw(
      <>
        <PeopleHeading row={{ kind: "heading", id: "open", count: 1 }} />
        <PersonRow row={{ kind: "person", id: "sara", key: "sara", email: "sara@example.com", name: "Sara Holm", last: 0, open: null, openCount: 0, site: false }} selected={false} tabbable={false} query="" lastEmail={undefined} />
      </>,
    );
    // plan 388: the heading is its words alone (the rows say how many)
    expect(host.querySelector("[data-testid=people-heading]")!.textContent).toBe("Open");
    expect(host.querySelector("[data-testid=person-row]")!.textContent).toContain("Sara Holm");
    expect(text()).toContain("sara@example.com");
  });
});

describe("the summary card", () => {
  it("draws the summary, open, with its items and who asks", async () => {
    const messages = [message(-31, "Tom Berg", "tom@halden.example", Date.now() - 30 * HOUR), message(-32, "Ana Ruiz", "ana@example.com", Date.now() - 2 * HOUR)];
    const summary = {
      threadId: -3,
      summary: "Halden agreed to the 12% renewal; legal still has the liability clause.",
      items: [{ kind: "question" as const, text: "Can you sign by Friday?", messageId: -31 }],
      provider: "anthropic" as const,
      model: "claude-sonnet-5-5",
      generatedAt: Date.now() - HOUR,
    };
    await draw(<SummaryCardView summary={summary} messages={messages} open mine={["ana@example.com"]} />);
    expect(host.querySelector("[data-testid=summary-block]")!.className).toContain("ai-card");
    expect(host.querySelector("[data-testid=summary-text]")!.textContent).toBe(summary.summary);
    // plan 476: no visible kind; the kind is said, and the source link names whose message it is
    expect(host.querySelector("[data-testid=summary-item-kind]")!.textContent).toBe("Question: ");
    expect(host.querySelector("[data-testid=summary-item-kind]")!.className).toContain("sr-only");
    expect(host.querySelector("[data-testid=summary-item-open]")!.getAttribute("aria-label")).toMatch(/^Tom/);
    expect(text()).toContain("Can you sign by Friday?");
    // one row: no marker, its Reply on the row
    expect(host.querySelector("[data-testid=summary-items]")!.hasAttribute("data-listed")).toBe(false);
    expect(host.querySelectorAll("[data-testid=summary-item-reply]").length).toBe(1);
    expect(host.querySelector("[data-testid=summary-reply]")).toBeNull();
  });

  // plan 476: rows that say each thing once, one Reply per card
  const day = (offset: number) => {
    const d = new Date(Date.now() + offset * 24 * HOUR);
    return { key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`, words: new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }).format(d) };
  };
  const card = (items: { kind: "action" | "question" | "date" | "waiting"; text: string; due?: string }[]) => ({
    threadId: -3,
    summary: "Halden agreed to the 12% renewal.",
    items: items.map((i) => ({ ...i, messageId: -32 })),
    provider: "anthropic" as const,
    model: "claude-sonnet-5-5",
    generatedAt: Date.now() - HOUR,
  });
  const one = [message(-32, "Ana Ruiz", "ana@example.com", Date.now() - 2 * HOUR)];

  it("two answerable rows: markers, one Reply after the list, asks in medium and the rest regular", async () => {
    await draw(<SummaryCardView summary={card([{ kind: "question", text: "Can you sign by Friday?" }, { kind: "action", text: "Send the signed contract" }, { kind: "waiting", text: "Tom: the redline" }])} messages={one} open mine={[]} />);
    expect(host.querySelector("[data-testid=summary-items]")!.hasAttribute("data-listed")).toBe(true);
    expect(host.querySelectorAll("[data-testid=summary-item-reply]").length).toBe(0);
    expect(host.querySelectorAll("[data-testid=summary-reply]").length).toBe(1);
    const words = [...host.querySelectorAll("[data-testid=summary-item-text] > span:nth-child(2)")].map((e) => e.className.includes("font-medium"));
    expect(words).toEqual([true, true, false]);
    // "Waiting on" stays, the one lead-in a reader sees
    expect(host.querySelectorAll("[data-testid=summary-item-kind]")[2]!.textContent).toBe("Waiting on ");
  });

  it("plan 478: a digest's lines are drawn as the rows are, a marker each on one edge; one sentence stays a paragraph", async () => {
    const digest = { ...card([]), summary: "The ferry adds a 7:10 crossing.\nThe library reopens.\nThe market moves." };
    await draw(<SummaryCardView summary={digest} messages={one} open mine={[]} />);
    const text = host.querySelector("[data-testid=summary-text]")!;
    expect(text.tagName).toBe("UL");
    expect(text.className).toMatch(/list-disc/);
    expect([...text.querySelectorAll("li")].map((l) => l.textContent)).toEqual(["The ferry adds a 7:10 crossing.", "The library reopens.", "The market moves."]);
    await draw(<SummaryCardView summary={card([])} messages={one} open mine={[]} />);
    expect(host.querySelector("[data-testid=summary-text]")!.tagName).toBe("P");
  });

  it("plan 478 (Codex's code review 2): a dated to-do is hidden only by a line of its own day; another day's line leaves it", async () => {
    const d = day(5), other = day(9);
    const summary = card([{ kind: "action", text: "Send Jess the script", due: d.key }]);
    await draw(<SummaryCardView summary={summary} messages={one} said={[{ text: "Send Jess the script", shown: `Due ${other.words} · Send Jess the script`, day: other.key }]} open mine={[]} />);
    expect(host.querySelectorAll("[data-testid=summary-item]").length).toBe(1);
    await draw(<SummaryCardView summary={summary} messages={one} said={[{ text: "Send Jess the script", shown: `Due ${d.words} · Send Jess the script`, day: d.key }]} open mine={[]} />);
    expect(host.querySelector("[data-testid=summary-items]")).toBeNull();
  });

  it("a date row the line above already shows is hidden, and comes back when the line isn't shown", async () => {
    const d = day(20);
    const summary = card([{ kind: "date", text: "Discovery meeting with Tristin Spruill", due: d.key }]);
    const said = [{ text: "Invited: Reddit Discovery Meeting", shown: `${d.words} 3:00 PM · Invited: Reddit Discovery Meeting`, day: d.key }];
    await draw(<SummaryCardView summary={summary} messages={one} said={said} open mine={[]} />);
    expect(host.querySelector("[data-testid=summary-items]")).toBeNull();
    await draw(<SummaryCardView summary={summary} messages={one} said={[]} open mine={[]} />);
    expect(host.querySelectorAll("[data-testid=summary-item]").length).toBe(1);
  });

  it("the one Reply keeps focus as it moves from after the list onto the row left (Codex's critique 11)", async () => {
    const summary = card([{ kind: "question", text: "Can you sign by Friday?" }, { kind: "action", text: "Send Jess the script" }]);
    await draw(<SummaryCardView summary={summary} messages={one} said={[]} open mine={[]} />);
    act(() => host.querySelector<HTMLElement>("[data-testid=summary-reply]")!.focus());
    // the reader's line now says the to-do: one answerable row left
    await draw(<SummaryCardView summary={summary} messages={one} said={[{ text: "Send Jess the script", shown: "Due Friday · Send Jess the script", day: day(3).key }]} open mine={[]} />);
    expect(host.querySelector("[data-testid=summary-reply]")).toBeNull();
    expect(document.activeElement).toBe(host.querySelector("[data-testid=summary-item-reply]"));
  });

  it("a focused row hidden as the reader's line arrives leaves focus on the card, not the page (code review 10)", async () => {
    const d = day(20);
    const two = [message(-31, "Tom Berg", "tom@halden.example", Date.now() - 30 * HOUR), message(-32, "Ana Ruiz", "ana@example.com", Date.now() - 2 * HOUR)];
    const summary = { ...card([{ kind: "date", text: "Discovery meeting with Tristin", due: d.key }]), items: [{ kind: "date" as const, text: "Discovery meeting with Tristin", due: d.key, messageId: -31 }] };
    await draw(<SummaryCardView summary={summary} messages={two} said={[]} open mine={[]} />);
    act(() => host.querySelector<HTMLElement>("[data-testid=summary-item-open]")!.focus());
    await draw(<SummaryCardView summary={summary} messages={two} said={[{ text: "Discovery meeting", shown: `${d.words} · Discovery meeting`, day: d.key }]} open mine={[]} />);
    expect(host.querySelector("[data-testid=summary-item]")).toBeNull();
    expect(document.activeElement).toBe(host.querySelector("[data-testid=summary-toggle]"));
  });
});

describe("the Reply ready card", () => {
  it("draws the draft, who it goes to, and Reply | Reply all", async () => {
    const row = { rowId: "-4", threadId: -4, body: "Hi Sara,\nHere are the receipts.", answers: [], to: [{ name: "Sara Holm", email: "sara@example.com" }], used: { learning: false, levels: ["person"], examples: 2 }, model: "claude-sonnet-5-5", generatedAt: Date.now() } as never;
    await draw(<ReplyReadyView shown={{ threadId: -4, phase: "ready", text: "Hi Sara,\nHere are the receipts.", row }} everyone="To Sara Holm, cc Leo Park" toAll={false} />);
    expect(host.querySelector("[data-testid=reply-ready]")!.className).toContain("ai-card");
    expect(host.querySelector("[data-testid=reply-ready-title]")!.textContent).toBe("Reply ready");
    expect(host.querySelector("[data-testid=reply-ready-text]")!.textContent).toBe("Hi Sara,\nHere are the receipts.");
    expect(host.querySelector("[data-testid=reply-ready-to]")!.textContent).toBe("To Sara Holm");
    expect(host.querySelector("[data-testid=reply-ready-mode]")).not.toBeNull();
  });
});

describe("the follow-up card and a row's owed line", () => {
  const DAY = 24 * HOUR;
  const row = {
    id: -5, threadId: -5, messageId: -51, rfcMessageId: null, item: 0, kind: "theirs", text: "send the signed quote", quote: null, personName: "Jonas Weber", personEmail: "jonas@example.com",
    sentAt: Date.now() - 6 * DAY, dueAt: Date.now() - 2 * DAY, dated: false, deferredUntil: null, state: "due", inboxState: "none", closedReason: null, closedAt: null, notifiedAt: null, fromScan: false, revision: 1,
    model: "claude-haiku-5-5", provider: "anthropic", createdAt: Date.now() - 6 * DAY,
  } as unknown as FollowupRow;

  it("draws the card from its row: what's owed, the reminder it offers, Later and Not a promise", async () => {
    await draw(<FollowupCardView row={row} messages={[message(-51, "Jonas Weber", "jonas@example.com", Date.now() - 6 * DAY)]} mine={["ana@example.com"]} canNudge drafted={false} nudging={null} />);
    expect(host.querySelector("[data-testid=followup-line]")!.className).toContain("ai-card");
    expect(host.querySelector("[data-testid=followup-text]")!.textContent).toContain("Jonas Weber");
    expect(text()).toContain("send the signed quote");
    expect(host.querySelector("[data-testid=followup-done]")).not.toBeNull();
    expect(host.querySelector("[data-testid=followup-nudge]")).not.toBeNull();
    expect(host.querySelector("[data-testid=followup-dismiss]")!.textContent).toBe("Not a promise");
  });

  it("a row says who owes it and what, in place of the sender and the preview", async () => {
    const thread: ThreadSummary = { id: -6, accountId: 1, subject: "Quote for the kitchen", snippet: "Thanks, see you then", lastDate: Date.now() - 6 * DAY, fromName: "Ana Ruiz", fromEmail: "ana@example.com", messageCount: 2, unread: false, starred: false, hasAttachments: false, categoryIds: [] };
    await draw(
      <ThreadRowView
        thread={thread} top={0} height={72} compact={false} wide={false} icons={false} layout="avatar" review={null} reminderTop={false} selected={false} checked={false} inSelection={false}
        account={undefined} categories={[]} hasDraft={false} code={null} reminder={undefined} remindersList={false} interactive={false}
        owed={{ line: "Jonas promised to send the signed quote", dueAt: null, dayOnly: true, noDay: true, quietLine: false, said: null }} debtor={{ name: "Jonas Weber", email: "jonas@example.com" }}
      />,
    );
    expect(host.querySelector("[data-testid=row-from]")!.textContent).toBe("Jonas Weber");
    expect(host.querySelector("[data-testid=row-snippet]")!.textContent).toBe("Jonas promised to send the signed quote");
    expect(host.querySelector("[data-testid=row-date]")!.textContent).toBe("");
  });
});

describe("Ask's answer and its sources", () => {
  const source = (messageId: number, subject: string): AskSourceRef => ({ messageId, threadId: messageId, accountId: 1, fromName: "Lumio Energy", fromEmail: "bills@lumio.example", subject, date: Date.now() - 60 * 24 * HOUR });
  const sources = [source(-71, "Your December statement"), source(-72, "Your January statement")];

  it("draws the answer with its citations, a read one said so, and a source row", async () => {
    await draw(
      <>
        <AnswerTextView text="€419.90 over the winter: €198.10 in December [1] and €221.80 in January [2]." sources={sources} queries={[]} views={{}} visited={new Set([-72])} />
        <SourceButtonView source={sources[0]!} n={1} view="ok" visited={false} />
      </>,
    );
    expect(host.querySelector("[data-testid=ask-answer]")!.textContent).toContain("€198.10 in December");
    const cites = [...host.querySelectorAll<HTMLElement>("[data-testid=ask-citation]")];
    expect(cites.map((c) => c.textContent)).toEqual(["1", "2"]);
    expect(cites.map((c) => c.dataset.visited)).toEqual([undefined, "true"]);
    expect(host.querySelector("[data-testid=pinned-ask-source]")!.textContent).toContain("Your December statement");
  });

  it("a web link found in the mail opens outside; one no source holds, or in an answer never checked, is words (plan 499)", async () => {
    const opened = vi.spyOn(window, "open").mockReturnValue(null);
    const text = "Pay at https://lumio.example/pay [1]. Or at https://evil.example/pay [1].";
    const answer = (links?: readonly string[]) => <AnswerTextView text={text} sources={sources} queries={[]} views={{}} visited={new Set()} links={links} />;
    const links = () => [...host.querySelectorAll<HTMLAnchorElement>("[data-testid=ask-link]")];
    await draw(answer(["https://lumio.example/pay"]));
    expect(links().map((a) => a.textContent)).toEqual(["https://lumio.example/pay"]);
    links()[0]!.click();
    expect(opened).toHaveBeenCalledWith("https://lumio.example/pay", "_blank", "noopener,noreferrer");
    opened.mockRestore();
    await draw(answer());
    expect(links()).toEqual([]);
    expect(host.textContent).toContain("https://lumio.example/pay");
  });

  it("a gone source's citation is its number alone", async () => {
    await draw(<AnswerTextView text="It was €198.10 [1]." sources={sources} queries={[]} views={{ [-71]: { state: "gone" } }} visited={new Set()} />);
    expect(host.querySelector("[data-testid=ask-citation]")).toBeNull();
    expect(text()).toContain("[1]");
  });
});
