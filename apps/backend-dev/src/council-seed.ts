/**
 * Plans 433–435: the council rating set's mailbox (`pnpm ui:rate --screens council`). The desktop's demo mailbox as its
 * first launch seeds it (the demo edition, AI off), plus four conversations on the Acme Studio account, up to the rating's
 * instant (harness AI_NOW: the backend's clock starts there, TERNO_TEST_NOW, and the window reads it):
 *   - "Moving the launch review": Ana asks, Ben answers three minutes before the instant (433's replied line, once the
 *     conversation is marked unread by hand and Ana's message answered: the demo mailbox gets no mail while it runs);
 *   - "Venue for the offsite": a plain ask, for 433's quoted-history and attachment lines;
 *   - "Q1 retainer proposal": the user sent Ana Proposal_v3.pdf on Oct 15, and she now asks for it again, Bob in Cc
 *     (434's file offer, beside plan 353's "Add Bob to Cc");
 *   - "Signed contract for the Lisbon project": the user asked Hugo and heard nothing (435's Send later switch).
 *   pnpm --filter @terno/backend-dev exec tsx src/council-seed.ts --out /tmp/terno-scratch/rating/council-seed
 */
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { openDatabase, SqlMailStore } from "@terno/db";
import { seedDemo } from "@terno/backend";

type IncomingMessage = Parameters<SqlMailStore["sync"]["ingest"]>[0][number];
type Person = { name: string; email: string };

const i = process.argv.indexOf("--out");
const out = i < 0 ? "" : (process.argv[i + 1] ?? "");
if (!out) throw new Error("usage: council-seed.ts --out <dir>");

/** the rating's instant (scripts/ui-rating/harness.mjs AI_NOW) */
const NOW = Date.UTC(2026, 9, 22, 16, 0);
const HOUR = 3_600_000;
const MINUTE = 60_000;

mkdirSync(out, { recursive: true });
const dbPath = join(out, "terno.db");
for (const suffix of ["", "-wal", "-shm", ".search", ".contacts"]) rmSync(dbPath + suffix, { force: true });
const db = openDatabase(dbPath);
const store = new SqlMailStore(db);

// as the desktop's demo launch (backend-entry.ts): the demo edition, and AI off as on a real install
await seedDemo(store, { threads: 3000, accounts: 4, edition: "demo" });
await store.settings.set("app", { ai: { provider: "none" } });

const accounts = await store.accounts.list();
const work = accounts.find((a) => a.email === "luis@acme.studio") ?? accounts[0]!;
const me: Person = { name: "Luis Cordero", email: work.email };
const ana: Person = { name: "Ana Ruiz", email: "ana.ruiz@northwind.example" };
const ben: Person = { name: "Ben Ito", email: "ben.ito@northwind.example" };
const bob: Person = { name: "Bob Lee", email: "bob.lee@northwind.example" };
const dana: Person = { name: "Dana Whitfield", email: "dana@brightside.example" };
const hugo: Person = { name: "Hugo Martins", email: "hugo@lumefilms.example" };

type Line = { from: Person; to: Person[]; cc?: Person[]; at: number; body: string; read?: boolean; files?: { filename: string; mime: string; bytes: Uint8Array }[] };

/** one conversation, its messages threaded by their Message-IDs, in the Inbox while anyone but me wrote in it */
function conversation(key: string, subject: string, lines: Line[]): IncomingMessage[] {
  const refs: string[] = [];
  return lines.map((line, n) => {
    const mine = line.from.email === me.email;
    const rfc = `<council-${key}-${n}@rating.test>`;
    const files = line.files ?? [];
    const m: IncomingMessage = {
      accountId: work.id,
      providerMsgId: `council-${key}-${n}`,
      providerThreadId: `council-${key}`,
      rfcMessageId: rfc,
      inReplyTo: refs.at(-1) ?? null,
      references: [...refs],
      from: line.from,
      replyTo: [],
      to: line.to,
      cc: line.cc ?? [],
      bcc: [],
      subject: n ? `Re: ${subject}` : subject,
      date: line.at,
      snippet: line.body.replace(/\s+/g, " ").trim().slice(0, 140),
      bodyText: line.body,
      bodyHtml: null,
      bodyState: "full",
      listId: null,
      isRead: mine || (line.read ?? false),
      isStarred: false,
      inInbox: !mine,
      isSent: mine,
      isDraft: false,
      isTrash: false,
      isSpam: false,
      hasAttachments: files.length > 0,
      ...(files.length ? { attachments: files.map((f) => ({ filename: f.filename, mime: f.mime, size: f.bytes.length, contentId: null, bytes: f.bytes })) } : {}),
      size: line.body.length + files.reduce((s, f) => s + f.bytes.length, 0),
    };
    refs.push(rfc);
    return m;
  });
}

/** a small real PDF, so opening the offered file opens something */
const pdf = new TextEncoder().encode(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
);

const mail: IncomingMessage[] = [
  ...conversation("review", "Moving the launch review", [
    { from: ana, to: [me], cc: [ben], at: NOW - 2 * HOUR, read: true, body: "Hi Luis,\n\nCan we move the launch review to Thursday at 10? I'd like to have the numbers from finance first.\n\nThanks,\nAna" },
    { from: ben, to: [me, ana], at: NOW - 3 * MINUTE, body: "Thursday is out for me, I'm at the client's all morning. Could we do Friday at 10 instead?\n\nBen" },
  ]),
  ...conversation("venue", "Venue for the offsite", [
    { from: dana, to: [me], at: NOW - 50 * MINUTE, body: "Hi Luis,\n\nI've shortlisted two venues for the offsite in March: the old mill in Sintra and the rooftop space downtown. Could you tell me which one you prefer by Friday? I'll book it next week.\n\nDana" },
  ]),
  ...conversation("retainer", "Q1 retainer proposal", [
    { from: me, to: [ana], at: Date.UTC(2026, 9, 15, 14, 20), body: "Hi Ana,\n\nHere's the proposal for the Q1 retainer, with the scope we talked about and two options for the monthly hours.\n\nBest,\nLuis", files: [{ filename: "Proposal_v3.pdf", mime: "application/pdf", bytes: pdf }] },
    { from: ana, to: [me], at: Date.UTC(2026, 9, 16, 9, 5), read: true, body: "Thanks Luis, I'll go through it with the team this week.\n\nAna" },
    { from: ana, to: [me], cc: [bob], at: NOW - 70 * MINUTE, body: "Hi Luis,\n\nSorry, I can't find the file anymore. Could you send me the proposal again? I'd like Bob to look at the hours before Monday.\n\nThanks,\nAna" },
  ]),
  ...conversation("contract", "Signed contract for the Lisbon project", [
    { from: hugo, to: [me], at: NOW - 40 * MINUTE, read: true, body: "Hi Luis,\n\nThe contract for the Lisbon project is ready on our side. I'll get it signed today and send it back.\n\nHugo" },
    { from: me, to: [hugo], at: NOW - 30 * MINUTE, body: "Great, thanks Hugo. Could you send it back signed by tonight? We need it before we can book the crew tomorrow.\n\nLuis" },
  ]),
];
await store.sync.ingest(mail, { applyFilters: false, now: NOW, classifier: null });

const snapshot = await store.debug.snapshot();
const ours = snapshot.messages.filter((m) => m.providerMsgId?.startsWith("council-"));
if (ours.length !== mail.length) throw new Error(`expected ${mail.length} messages, found ${ours.length}`);
if (new Set(ours.map((m) => m.threadId)).size !== 4) throw new Error("expected the seed's messages in 4 conversations");
db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
await store.close();
console.log(`[council-seed] 4 conversations on ${work.email}, in ${out}`);
