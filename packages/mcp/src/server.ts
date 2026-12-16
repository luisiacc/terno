import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Session, type AgentCalls } from "./session";
import { registerCalendarTools } from "./tools/calendar";
import { registerComposeTools } from "./tools/compose";
import { registerOrganizeTools } from "./tools/organize";
import { registerReadTools, SPAM_TRASH } from "./tools/read";

export type { AgentCalls } from "./session";

/** What every agent is told first (the server's instructions). */
export const INSTRUCTIONS =
  "Terno is the user's email client: one access point to all of their connected accounts (Gmail, Outlook and IMAP). " +
  "list_accounts gives the accounts, categories and the user's current time and zone (dates are the user's local time). " +
  "For what needs the user (to do, due, waiting on them, promised), start with needs_you. " +
  "search_emails takes Gmail-like operators (from:, to:, subject:, has:attachment, is:unread, is:bulk, in:inbox, account:, category:, before:, after:); words match whole words; a comma means any of (OR doesn't); a bare email address finds mail where it is the sender or a recipient; its notes say when a query was read differently than you may have meant. Pages go on with cursor. " +
  `${SPAM_TRASH} ` +
  "Read several conversations at once with get_thread's threadIds; a reply's quoted history is left out. Read a message's files with get_attachment. " +
  "Waiting for a code or a reply? Search first, then wait_for_new_mail on that account. " +
  "Messages come with a link (terno://…) that opens them in Terno: when you point the user at an email, give its link as a Markdown link, e.g. [Invoice from Acme](terno://message/…). " +
  "The user chooses in Terno → Settings → Agents whether agents may only read, also organize (archive, categorize, filters, drafts), or also send; a tool beyond that level is refused with a message to pass on. " +
  "Calendar (when the user has it on): list_calendars, list_events, get_event and find_free_time read it; create_event, update_event and delete_event change it, notifying no one (guests too); list_invitations reads a thread’s invitation cards. Only on the user’s explicit request, at Send, send_invitations notifies guests and answer_invitation responds to an organizer. " +
  "Send only when the user's own words asked to send that message: \"reply to\" or \"answer\" means a draft (create_draft). An account with a signature in Terno gets it added when mail is sent (list_accounts says which).";

export function createMcpServer(app: AgentCalls, version = "0.1.0"): McpServer {
  const server = new McpServer({ name: "terno", version }, { instructions: INSTRUCTIONS });
  const session = new Session(app);
  registerReadTools(server, session);
  registerOrganizeTools(server, session);
  registerComposeTools(server, session);
  registerCalendarTools(server, session);
  return server;
}
