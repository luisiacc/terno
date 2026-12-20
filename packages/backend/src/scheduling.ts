// Plan 511: what a conversation arranges, for the reader's line. Read when one shows, kept nowhere, with no model and no
// network: its messages' own words (`@terno/core`'s scheduling), beside the events already made from it.

import {
  addressOnly,
  automatedLevel,
  baseSubject,
  conversationScheduling,
  meetingLink,
  placeIn,
  withEvents,
  wroteSpanish,
  writtenText,
  type CalendarEventView,
  type ScheduledEvent,
  type ScheduledMessage,
  type SchedulingView,
} from "@terno/core";
import { htmlToText } from "@terno/mail/portable";
import { summaryBlocked, type MailStore } from "@terno/store";
import { instantOf } from "./calendar/times";

/** the newest messages read, and how much of each: an ask sits near the top, and a long history arranges nothing any more */
const MESSAGES = 12;
const CHARS = 8_000;
/** past this its HTML isn't parsed: it's a newsletter's, and those arrange nothing */
const HTML_CHARS = 120_000;
const URLS = /https:\/\/[^\s<>()"']+/g;

export interface SchedulingHost {
  store: Pick<MailStore, "aiSummaries" | "calendar" | "folderExport">;
  now(): number;
  /** Calendar is on */
  enabled(): Promise<boolean>;
  event(id: number): Promise<CalendarEventView | null>;
  /** the accounts its calendars belong to (null: none), by calendar */
  calendarAccounts(): Promise<ReadonlyMap<number, number | null>>;
  yieldTurn(): Promise<void>;
}

export class Scheduling {
  constructor(private readonly host: SchedulingHost) {}

  async read(p: { threadId: number; zone: string; weekStartsOn?: 0 | 1; accountIds?: readonly number[] }): Promise<SchedulingView | null> {
    const { store } = this.host;
    if (!(await this.host.enabled())) return null;
    const sources = await store.aiSummaries.sources(p.threadId);
    // nothing in Spam or Trash speaks, and Promotions and Social arrange nothing with anyone
    if (!sources || summaryBlocked(sources) || sources.tab !== 0) return null;
    const messages = sources.messages.filter((m) => !m.trash && !m.spam && m.code === null);
    if (!messages.length) return null;
    const recent = messages.slice(-MESSAGES);
    const [texts, events] = await Promise.all([store.aiSummaries.text(recent.map((m) => ({ messageId: m.id, limit: CHARS }))), this.events(messages.map((m) => m.id), p.accountIds)]);
    await this.host.yieldTurn();
    const own = new Set(sources.ownEmails.map((e) => e.toLowerCase()));
    const mine = (a: { email: string }) => own.has(a.email.toLowerCase());
    const words = new Map<number, string>();
    const links: string[] = [];
    for (const m of recent) {
      const own = await this.lines(m.id, texts.get(m.id) ?? "");
      words.set(m.id, writtenText(own.text));
      links.push(words.get(m.id)!, ...own.links);
    }
    const said = conversationScheduling(
      recent.map((m): ScheduledMessage => ({
        id: m.id,
        from: m.fromEmail.toLowerCase(),
        mine: m.own,
        others: new Set([...m.to, ...m.cc].filter((a) => !mine(a) && a.email.toLowerCase() !== m.fromEmail.toLowerCase()).map((a) => a.email.toLowerCase())).size - (m.own ? 1 : 0),
        sentAt: m.date,
        copied: !m.to.some(mine) && m.cc.some(mine),
        list: m.list,
        text: words.get(m.id)!,
      })),
      { ...p, events },
    );
    const order = new Map(messages.map((m, i) => [m.id, i]));
    const line = withEvents(said, events, (id) => order.get(id) ?? -1);
    const at = line && messages.find((m) => m.id === line.messageId);
    if (!line || !at) return null;
    // who'd get the answer: the sender, or for the user's own message the one it went to
    const person = at.own ? [...at.to, ...at.cc].find((a) => !mine(a)) : { name: at.fromName, email: at.fromEmail };
    return {
      threadId: sources.threadId,
      accountId: sources.accountId,
      ...line,
      sourceMessageId: (messages.findLast((m) => !m.own && (order.get(m.id) ?? 0) <= order.get(at.id)!) ?? at).id,
      language: wroteSpanish(words.get(at.id) ?? "") ? "es" : "en",
      title: baseSubject(sources.subject),
      meetingUrl: link(links),
      place: recent.reduceRight<string | null>((place, m) => place ?? placeIn(words.get(m.id)!), null),
      person: person && automatedLevel(addressOnly(person.email)) < 2 ? { name: person.name ?? "", email: person.email } : null,
    };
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
  private async events(messageIds: number[], accountIds?: readonly number[]): Promise<ScheduledEvent[]> {
    const out: ScheduledEvent[] = [];
    const rows = await this.host.store.calendar.eventsOfMessages(messageIds);
    const accounts = rows.length && accountIds ? await this.host.calendarAccounts() : null;
    for (const row of rows) {
      const e = await this.host.event(row.id);
      const startMs = e && instantOf(e.start);
      const endMs = e && instantOf(e.end);
      if (!e || startMs === null || endMs === null || e.status === "cancelled" || endMs <= this.host.now()) continue;
      const account = accounts?.get(e.calendarId) ?? null;
      if (accountIds && account !== null && !accountIds.includes(account)) continue;
      out.push({
        id: e.id, calendarId: e.calendarId, title: e.title, startMs: startMs!, endMs: endMs!, allDay: e.allDay, messageId: row.sourceMessageId!, updatedMs: row.updatedAt,
        plain: e.writable && !e.rrule && !e.seriesId && !e.attendees.length && !e.organizerRevision,
      });
    }
    return out;
  }
}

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
