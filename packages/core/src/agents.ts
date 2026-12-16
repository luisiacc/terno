import type { MethodName } from "./rpc/contract";

/** Plan 183: what a connected agent may do, lowest first. Each level includes the ones before it. */
export const AGENT_ACCESS = ["read", "organize", "send"] as const;
export type AgentAccess = (typeof AGENT_ACCESS)[number];

/** Whether agents can connect at all (the connector exists only while on), and at which level. */
export interface AgentsSetting {
  enabled: boolean;
  access: AgentAccess;
}

/** On by default (owner, 2026-11-24), at read only: agents work out of the box, and nothing they do changes mail. */
export const DEFAULT_AGENTS: AgentsSetting = { enabled: true, access: "read" };

export function accessAllows(access: AgentAccess, needed: AgentAccess): boolean {
  return AGENT_ACCESS.indexOf(access) >= AGENT_ACCESS.indexOf(needed);
}

/** Sending, and filing into a category that forwards: only while agents are on, at the top level. */
export function agentsMaySend(agents: AgentsSetting): boolean {
  return agents.enabled && agents.access === "send";
}

/**
 * Every method an agent may call, with the lowest level that may call it.
 * A method not here is refused at every level (settings, accounts, secrets…).
 */
export const AGENT_METHODS: Partial<Record<MethodName, AgentAccess>> = {
  "app.bootstrap": "read",
  "threads.list": "read",
  "threads.search": "read",
  "threads.get": "read",
  "threads.bodyPart": "read",
  // plan 201: the ids of links to emails (opening one is the user's click, never an agent's)
  "links.of": "read",
  // plan 185: a conversation's files (the sidecar reads a located asset by its chunks)
  "attachments.agentLocate": "read",
  "attachments.agentFile": "read",
  "attachments.info": "read",
  "attachments.read": "read",
  "counts.get": "read",
  // plan 191: wait for new mail on one account (a check of it every 5 s meanwhile, as a focus makes)
  "sync.agentWait": "read",
  // plan 299: what needs the user (What matters' rows and the follow-ups, as they show them): a read, nothing acted on
  "agents.needsYou": "read",
  "filters.list": "read",
  "filters.preview": "read",
  "drafts.list": "read",
  // plan 299: a reply draft's account and conversation (its original's), and a conversation's unsubscribe offer (stored
  // headers only: no network; unsubscribing stays the user's click, plan 96)
  "drafts.sourceContext": "read",
  "unsubscribe.find": "read",
  // what the engine thinks, and what a filing would take: questions, not changes
  "categorize.predict": "read",
  "categorize.suggestions": "read",
  "categorize.count": "read",
  "categorize.preview": "read",
  "threads.act": "organize",
  "categories.addThreads": "organize",
  "categories.removeThreads": "organize",
  "categories.create": "organize",
  // as agents: half weight
  "categorize.apply": "organize",
  "filters.save": "organize",
  "drafts.save": "organize",
  // plan 299: the MCP lets an agent delete only a draft it made in that session, unchanged since; undo only what it was
  // handed (an update's undoId, a filing's batch); apply only the filter it just saved
  "drafts.delete": "organize",
  "threads.undo": "organize",
  "categorize.undo": "organize",
  "filters.apply": "organize",
  // plan 475 stage 4: the calendar, read and changed as the user's windows do (no change notifies anyone yet: an
  // organizer's invitation, stage 6, needs send); importing files and the calendars' own settings stay the user's
  "calendar.state": "read",
  "calendar.range": "read",
  "calendar.event": "read",
  "calendar.save": "organize",
  "calendar.delete": "organize",
  "calendar.undo": "organize",
  // stage 6: telling guests reaches other people, as sending mail does
  "calendar.tellGuests": "send",
  "invitations.read": "read",
  "invitations.answer": "send",
  "compose.send": "send",
};

/**
 * Plan 191: a new message an agent waited for, as it is: its own sender, subject and lines (never its conversation's
 * summary, which a message in Spam elsewhere in the conversation could have written).
 */
export interface AgentArrival {
  threadId: number;
  messageId: number;
  fromName: string;
  fromEmail: string;
  subject: string;
  snippet: string;
  date: number;
}

/** The level's name as Settings → Agents shows it, for messages to agents (English: agents read it, not the UI). */
export const AGENT_ACCESS_LABEL: Record<AgentAccess, string> = {
  // i18n-ignore: for agents, matching the English label in Settings
  read: "Read only",
  // i18n-ignore: as above
  organize: "Read and organize",
  // i18n-ignore: as above
  send: "Read, organize and send",
};

/** Why an agent was refused, for it to tell the user (English: the agent reads it). */
export function agentRefusal(needed: AgentAccess, method?: string): string {
  // plan 475 stage 6: an event's invitations have no draft to fall back on; the user sends them from the event
  // i18n-ignore: for the agent, which tells the user
  if (method === "calendar.tellGuests") return `Not allowed: sending an event's invitations needs '${AGENT_ACCESS_LABEL.send}' access, which the user hasn't given. Ask the user to open the event in Terno's Calendar and press Send invitations, or to change the access in Terno → Settings → Agents.`;
  // i18n-ignore: for the agent, which tells the user
  if (method === "invitations.answer") return `Answering an invitation needs '${AGENT_ACCESS_LABEL.send}' access. Ask the user to answer in Mail or change access in Terno → Settings → Agents.`;
  // i18n-ignore: for the agent, which tells the user
  if (needed === "send") return `Not allowed: sending needs '${AGENT_ACCESS_LABEL.send}' access, which the user hasn't given. Create a draft with create_draft instead and ask the user to review and send it in Terno, or to change the access in Terno → Settings → Agents.`;
  // i18n-ignore: as above
  return `Not allowed: Terno lets agents only read. Archiving, marking, categorizing, filters and drafts need '${AGENT_ACCESS_LABEL[needed]}' access: ask the user to change it in Terno → Settings → Agents.`;
}

/**
 * Plan 299: one thing that needs the user, as `needs_you` gives it to an agent: their promise, a dated item (a bill, a
 * renewal, an ask, an event), a conversation waiting on their reply, their reminder, a reply they're waiting for, or
 * what someone promised them. What What matters and the follow-ups show, never more.
 */
export interface AgentNeed {
  kind: "yourPromise" | "dated" | "needsReply" | "reminder" | "awaitingReply" | "theyOwe";
  /** the item in a few words, as Terno shows it (a dated item's or a promise's text) */
  what: string | null;
  who: { name: string; email: string } | null;
  /** when it's due (ms), if it has a day or a time */
  dueAt: number | null;
  /** its day is over and it wasn't done (or, for what's owed to the user, it's late) */
  late: boolean;
  /** when it started: the message that asked or promised (ms) */
  since: number | null;
  threadId: number;
  accountId: number;
  subject: string;
}

export interface AgentNeeds {
  /** What matters is on (its AI, for at least one account): false means promises and deadlines aren't tracked */
  whatMatters: boolean;
  /** follow-ups (replies you wait for, what others promised) are on */
  followups: boolean;
  items: AgentNeed[];
}
