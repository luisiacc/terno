// Plan 511: what a conversation arranges, for the reader's line. Read when one shows, by its messages' own words
// (`@terno/core`'s scheduling), beside the events already made from it. Plan 514: one its words leave unclear is read by the
// user's AI (`SchedulingAi`) when the reader asks, and says the same as the rules would in its place.

import {
  addressOnly,
  automatedLevel,
  baseSubject,
  bookedFor,
  dealtWith,
  FORWARD_LINE,
  isCalendarPart,
  meetingLink,
  placeIn,
  readConversation,
  regionClock,
  scheduledWords,
  settle,
  unclear,
  unreadAnswer,
  withEvents,
  wroteSpanish,
  type CalendarEventView,
  type ScheduledEvent,
  type ScheduledMessage,
  type SchedulingRead,
  type SchedulingReading,
  type Settled,
} from "@terno/core";
import { htmlToText } from "@terno/mail/portable";
import { summaryBlocked, type MailStore, type SummarySources } from "@terno/store";
import { instantOf } from "./calendar/times";
import type { SchedulingAi } from "./scheduling-ai";

/** the newest messages read, and how much of each: an ask sits near the top, and a long history arranges nothing any more */
const MESSAGES = 12;
const CHARS = 8_000;
/** past this its HTML isn't parsed: it's a newsletter's, and those arrange nothing */
const HTML_CHARS = 120_000;
/** plan 519: a longer conversation isn't read early (each message is looked at for an invitation): opening it reads it */
const EARLY_MESSAGES = 50;
/** more than this many events from one conversation is beyond a line, and beyond what the AI is told */
const EVENTS_TOLD = 5;
const URLS = /https:\/\/[^\s<>()"']+/g;

export interface SchedulingHost {
  store: Pick<MailStore, "accounts" | "aiSummaries" | "calendar" | "folderExport" | "attachments">;
  now(): number;
  /** Calendar is on */
  enabled(): Promise<boolean>;
  event(id: number): Promise<CalendarEventView | null>;
  /** the accounts its calendars belong to (null: none), by calendar */
  calendarAccounts(): Promise<ReadonlyMap<number, number | null>>;
  yieldTurn(): Promise<void>;
  ai: Pick<SchedulingAi, "allowed" | "reading" | "gaveUp" | "read">;
}
const NOTHING: SchedulingRead = { accountId: null, view: null, unclear: false };

export class Scheduling {
  constructor(private readonly host: SchedulingHost) {}

  /**
   * `ai`: an unclear one is read by the user's AI too (`clientId`: the window that asks); without it, only a reading already
   * made is taken. `unclear`: one would say more than the rules do, where AI may run. `early` (plan 519): mail just arrived,
   * read by the AI in the background, and only someone's new message in the Inbox the window shows; what it says is for
   * opening it, not for a line.
   */
  async read(p: { threadId: number; zone: string; weekStartsOn?: 0 | 1; accountIds?: readonly number[]; ai?: boolean; early?: true }, clientId: string | null): Promise<SchedulingRead> {
    const { store } = this.host;
    if (!(await this.host.enabled())) return NOTHING;
    const sources = await store.aiSummaries.sources(p.threadId);
    // nothing in Spam or Trash speaks, and Promotions and Social arrange nothing with anyone
    if (!sources || summaryBlocked(sources) || sources.tab !== 0) return NOTHING;
    if (p.early && !(clientId !== null && (await this.news(sources, p.accountIds)))) return NOTHING;
    const messages = sources.messages.filter((m) => !m.trash && !m.spam && m.code === null);
    if (!messages.length) return NOTHING;
    const recent = messages.slice(-MESSAGES);
    const [texts, { events, accounts }] = await Promise.all([store.aiSummaries.text(recent.map((m) => ({ messageId: m.id, limit: CHARS }))), this.events(messages.map((m) => m.id), p.accountIds)]);
    await this.host.yieldTurn();
    const own = new Set(sources.ownEmails.map((e) => e.toLowerCase()));
    const mine = (a: { email: string }) => own.has(a.email.toLowerCase());
    const words = new Map<number, string>();
    /** with what it forwards: what the rules can't settle may be there */
    const whole = new Map<number, string>();
    /** for the AI, what it quotes too when nothing else here holds it */
    const told = new Map<number, string>();
    /** plan 520: what each one forwards, by its own date */
    const forwards = new Map<number, ScheduledMessage["forwarded"]>();
    const links: string[] = [];
    for (const m of recent) {
      const own = await this.lines(m.id, texts.get(m.id) ?? "");
      const read = scheduledWords(own.text, { sentAt: m.date, zone: p.zone });
      words.set(m.id, read.words);
      whole.set(m.id, read.whole);
      if (read.forwarded) forwards.set(m.id, read.forwarded);
      // the AI is told the forward as it came, its header's date its clock
      told.set(m.id, messages.length === 1 || FORWARD_LINE.test(own.text) ? own.text : words.get(m.id)!);
      links.push(words.get(m.id)!, ...own.links);
    }
    const spoken = recent.map((m): ScheduledMessage => ({
      id: m.id,
      from: m.fromEmail.toLowerCase(),
      mine: m.own,
      others: new Set([...m.to, ...m.cc].filter((a) => !mine(a) && a.email.toLowerCase() !== m.fromEmail.toLowerCase()).map((a) => a.email.toLowerCase())).size - (m.own ? 1 : 0),
      sentAt: m.date,
      copied: !m.to.some(mine) && m.cc.some(mine),
      list: m.list,
      automated: !m.own && (m.person === false || automatedLevel(addressOnly(m.fromEmail)) >= 1),
      text: words.get(m.id)!,
      ...(forwards.has(m.id) && { forwarded: forwards.get(m.id) }),
    }));
    const rules = readConversation(spoken, { ...p, events });
    const asked = spoken.map((m) => ({ ...m, text: whole.get(m.id)! }));
    const tell = spoken.map((m) => ({ ...m, text: told.get(m.id)! }));
    let { said, doubt }: Settled = { said: rules.said, doubt: null };
    let reading: SchedulingReading | null = null;
    let taken = false;
    // a list's mail is no one's to tell the AI of, and the subject of a reply to one is still the list's (Astra's review)
    let left = clientId !== null && !messages.some((m) => m.list) && events.length <= EVENTS_TOLD && regionClock(p.zone) !== null && unclear(asked, rules, { zone: p.zone, events }) && (await this.mayAsk([sources.accountId, ...accounts]));
    if (left) {
      // the events it's told of too, as it's told of them: a window of another space has others (Astra's review), and one
      // put back by Undo is the one it was read with (plan 522)
      const key = JSON.stringify([sources.accountId, p.zone, sources.subject, tell.map((m) => [m.id, fingerprint(m.text)]), events.map((e) => [e.id, e.title, e.startMs, e.endMs, e.allDay])]);
      if (p.ai || p.early)
        await this.host.ai.read(
          {
            accountId: sources.accountId,
            accounts,
            key,
            input: { subject: baseSubject(sources.subject), zone: p.zone, events, messages: recent.map((m, i) => ({ ...tell[i]!, from: m.fromName || m.fromEmail })) },
          },
          clientId!,
          p.early === true,
        );
      const found = this.host.ai.reading(key);
      if (found) {
        taken = true;
        ({ reading } = found);
        ({ said, doubt } = settle(rules.said, reading, { zone: p.zone, mine: (id) => spoken.some((m) => m.id === id && m.mine), written: (id) => words.get(id) ?? "", sentAt: (id) => spoken.find((m) => m.id === id)?.sentAt ?? 0, events }));
      }
      left = !found && !this.host.ai.gaveUp(key);
    }
    // what it read is kept for opening it; the line is that read's to say
    if (p.early) return NOTHING;
    // plan 515: an answer to what's offered that nothing read (no AI, or it couldn't): their words, for the user to check the time by
    const answer = taken ? null : unreadAnswer(asked, rules, { events });
    if (answer) {
      doubt = squeezeWords(words.get(answer.id) ?? "");
      // none of their words here (a body still coming, a picture alone): nothing to check a time by, so none is offered
      // as sure; it comes back once there are (Astra's review)
      if (doubt === null) said = null;
    }
    const read = { accountId: sources.accountId, unclear: left };
    const order = new Map(messages.map((m, i) => [m.id, i]));
    // set from the newest message, in words the rules made nothing of: what an older one said isn't offered again (plan 522)
    const done = dealtWith(spoken, events);
    const old = done && said && (order.get(said.messageId) ?? 0) < (order.get(done.messageId) ?? 0);
    const line = withEvents(old ? null : said, old ? [done] : events, (id) => order.get(id) ?? -1, (id) => messages.find((m) => m.id === id)?.date ?? 0);
    const at = line && messages.find((m) => m.id === line.messageId);
    if (!line || !at) return { ...read, view: null };
    // the user's names, as their accounts and this message have them: a booking under one tells nothing apart (plan 523)
    const names = [...sources.ownEmails.map((e) => e.split("@")[0]!), ...(await store.accounts.list()).flatMap((a) => [a.displayName, a.senderName ?? ""]), ...[...at.to, ...at.cc].filter(mine).map((a) => a.name ?? "")];
    // who'd get the answer: the sender, or for the user's own message the one it went to
    const person = at.own ? [...at.to, ...at.cc].find((a) => !mine(a)) : { name: at.fromName, email: at.fromEmail };
    return {
      ...read,
      view: {
        threadId: sources.threadId,
        accountId: sources.accountId,
        ...line,
        doubt: line.kind === "saved" || line.kind === "cancelled" ? null : doubt,
        sourceMessageId: (messages.findLast((m) => !m.own && (order.get(m.id) ?? 0) <= order.get(at.id)!) ?? at).id,
        language: wroteSpanish(words.get(at.id) ?? "") ? "es" : "en",
        title: reading?.title ?? baseSubject(sources.subject),
        meetingUrl: link(links),
        place: reading?.place ?? recent.reduceRight<string | null>((place, m) => place ?? placeIn(words.get(m.id)!), null),
        name: bookedFor(words.get(at.id) ?? "", names),
        person: person && automatedLevel(addressOnly(person.email)) < 2 ? { name: person.name ?? "", email: person.email } : null,
      },
    };
  }

  /**
   * Plan 519: what an early read may read: the newest message someone sent, unread, to the Inbox of an account the window
   * shows; never a conversation with an invitation, whose card says it better (the reader reads those for no line either).
   * `arrived` names every conversation a live slice touched, its flags' changes too (Astra's review).
   */
  private async news({ accountId, inInbox, messages }: SummarySources, accountIds?: readonly number[]): Promise<boolean> {
    // the newest of them all: one with a code, or in Trash, says nothing to be read, and an older one isn't news (Astra's review)
    const newest = messages.at(-1);
    if (!inInbox || !newest || newest.own || newest.read || newest.trash || newest.spam || newest.code !== null) return false;
    if ((accountIds && !accountIds.includes(accountId)) || messages.length > EARLY_MESSAGES || !(await this.host.ai.allowed(accountId))) return false;
    for (const m of messages) if ((await this.host.store.attachments.current(accountId, { id: m.id })).some(isCalendarPart)) return false;
    return true;
  }

  /** The account whose mail it is, and those of the events its AI would be told of: each one's own switch. */
  private async mayAsk(accounts: readonly number[]): Promise<boolean> {
    for (const id of new Set(accounts)) if (!(await this.host.ai.allowed(id))) return false;
    return true;
  }

  /**
   * A message's text in lines. Mail sent as HTML alone is kept as one long line, where what it answers can't be told from
   * what it says: its HTML says which is which, and where its links go.
   */
  private async lines(messageId: number, text: string): Promise<{ text: string; links: string[] }> {
    if (text.includes("\n") || text.length < 2) return { text, links: [] };
    const part = this.host.store.folderExport;
    let html = "";
    for (let at: number | null = 0; at !== null; ) {
      const next: { text: string; next: number | null } | null = await part.body(messageId, "html", at, HTML_CHARS);
      if (!next) break;
      html += next.text;
      at = next.next;
      if (html.length > HTML_CHARS) return { text: "", links: [] };
    }
    if (!html) return { text, links: [] };
    const shown = await htmlToText(html, { lines: true });
    await this.host.yieldTurn();
    // only what's left of it once its history is gone: an old link isn't this meeting's
    const history = html.search(/<blockquote|class="?[^">]*gmail_quote|id="?(?:divRplyFwdMsg|appendonsend)/i);
    const links = [...(history < 0 ? html : html.slice(0, history)).matchAll(/href\s*=\s*["'](https:[^"']+)["']/gi)].map((m) => m[1]!.replace(/&amp;/g, "&"));
    return { text: shown.slice(0, CHARS), links };
  }

  /** The events made from this conversation that still lie ahead, in the calendars of these accounts. */
  private async events(messageIds: number[], accountIds?: readonly number[]): Promise<{ events: ScheduledEvent[]; accounts: number[] }> {
    const out: ScheduledEvent[] = [];
    const of = new Set<number>();
    const rows = await this.host.store.calendar.eventsOfMessages(messageIds);
    const accounts = rows.length ? await this.host.calendarAccounts() : null;
    for (const row of rows) {
      const e = await this.host.event(row.id);
      const startMs = e && instantOf(e.start);
      const endMs = e && instantOf(e.end);
      if (!e || startMs === null || endMs === null || e.status === "cancelled" || endMs <= this.host.now()) continue;
      const account = accounts?.get(e.calendarId) ?? null;
      if (accountIds && account !== null && !accountIds.includes(account)) continue;
      if (account !== null) of.add(account);
      out.push({
        id: e.id, calendarId: e.calendarId, title: e.title, startMs: startMs!, endMs: endMs!, allDay: e.allDay, messageId: row.sourceMessageId!, updatedMs: row.updatedAt,
        plain: e.writable && !e.rrule && !e.seriesId && !e.attendees.length && !e.organizerRevision,
      });
    }
    return { events: out, accounts: [...of] };
  }
}

/** what the AI would be told of a message, in a few characters: another text is another reading (FNV-1a) */
function fingerprint(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return `${text.length}:${(h >>> 0).toString(36)}`;
}
/** a message's words as the line quotes them: one line, and not past what a line can hold */
const squeezeWords = (text: string): string | null => text.replace(/\s+/g, " ").trim().slice(0, 200) || null;

/** The newest link to a meeting service among their words (a plain link isn't where they'd meet). */
function link(texts: readonly string[]): string | null {
  for (const text of [...texts].reverse())
    for (const [url] of text.matchAll(URLS)) {
      const found = meetingLink(behind(url.replace(/[.,;:!?]+$/, "")));
      if (found?.provider) return found.href;
    }
  return null;
}

/** What a link Outlook or Google wrapped for checking really opens. */
function behind(url: string): string {
  if (!/^https:\/\/(?:[\w-]+\.safelinks\.protection\.outlook\.com|www\.google\.com\/url)/i.test(url)) return url;
  try {
    const at = new URL(url).searchParams;
    return at.get("url") ?? at.get("q") ?? url;
  } catch {
    return url;
  }
}
