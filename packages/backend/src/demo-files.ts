/**
 * Plan 366: `--demo-files` adds one conversation whose attachments are real files (`demoFiles`), stored as a sync stores
 * a message's parts, so opening, saving and the agents' file copy run their whole path in a demo launch. Once per
 * profile; a demo launch without the flag never adds it.
 */
import { demoFiles } from "@terno/mock-data";
import type { MailStore } from "@terno/store";

/** set once the conversation is in: a later launch with the flag adds nothing */
export const DEMO_FILES_KEY = "demo.files";
export const DEMO_FILES_SUBJECT = "Files to try";

/** the demo mailbox's first account: never a real one, which a profile used without `--demo` may also hold (Codex review) */
async function demoAccount(store: MailStore) {
  for (const account of await store.accounts.list()) {
    const saved = await store.accounts.config<{ demo?: boolean }>(account.id).catch(() => null);
    if (saved?.config.demo === true) return account;
  }
  return null;
}

/** a real turn between the photo's rows, so making it never holds the backend past the slicer's budget (Codex review) */
const turn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Adds the conversation to the demo mailbox's first account's inbox, dated `now`; false when this profile already has
 * it, or has no demo account (nothing is added to a real one).
 */
export async function seedDemoFiles(store: MailStore, now: number): Promise<boolean> {
  if ((await store.settings.get<number | null>(DEMO_FILES_KEY, null)) !== null) return false;
  const account = await demoAccount(store);
  if (!account) return false;
  const files = await demoFiles(turn);
  const text = `Hi,\n\nHere are a few files to try opening and saving: a PDF, a photo, a spreadsheet, two text files and a JSON file.\n\nNothing in them is real.`;
  await store.sync.ingest(
    [
      {
        accountId: account.id,
        providerMsgId: "demo-files",
        providerThreadId: "demo-files",
        rfcMessageId: "<demo-files@demo.example.test>",
        inReplyTo: null,
        references: [],
        from: { name: "Maya Lindqvist", email: "maya@demo.example.test" },
        replyTo: [],
        to: [{ name: "", email: account.email }],
        cc: [],
        bcc: [],
        subject: DEMO_FILES_SUBJECT,
        date: now,
        snippet: text.replace(/\s+/g, " ").trim().slice(0, 140),
        bodyText: text,
        bodyHtml: null,
        bodyState: "full",
        listId: null,
        isRead: false,
        isStarred: false,
        inInbox: true,
        isSent: false,
        isDraft: false,
        isTrash: false,
        isSpam: false,
        hasAttachments: true,
        attachments: files.map((f) => ({ filename: f.filename, mime: f.mime, size: f.bytes.length, contentId: null, bytes: f.bytes })),
        size: text.length + files.reduce((n, f) => n + f.bytes.length, 0),
      },
    ],
    { applyFilters: false, now, classifier: null },
  );
  await store.settings.set(DEMO_FILES_KEY, now);
  return true;
}
