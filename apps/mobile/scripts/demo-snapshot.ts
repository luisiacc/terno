/**
 * Plan 375 §2: the phone's demo data, from the real engine. An in-process Backend on a temp directory (never a real profile)
 * seeds the written demo corpus (plan 292), "What matters" is filled straight into the store the way the e2e helpers do
 * (never through a model), and the answers of `today.list`, `threads.list` and `threads.get` are written to
 * src/demo/snapshot.json, the phone's demo server's data until the engine runs on the phone. No network, no AI provider, no keys.
 *
 * `pnpm --filter @terno/mobile demo:snapshot`. Regenerate when the corpus or the result shapes change.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Backend, plaintextCipher, seedDemo } from "@terno/backend";
import { DATED_KINDS, datedTiming, dayKeyOf, todayKey, type DatedKind, type DigestItem, type ThreadDetail, type TodayList } from "@terno/core";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { sqlDb } from "@terno/db";
import { demoRegistry } from "@terno/mail";
import { demoCorpusDataset } from "@terno/mock-data";
import { readCorpusSources } from "@terno/mock-data/corpus-node";

/** the corpus's people live in London: its days are London's (the package script sets it too, before anything reads the zone) */
process.env.TZ = "Europe/London";

const CORPUS = resolve(__dirname, "../../../packages/mock-data/demo-corpus");
const OUT = resolve(__dirname, "../src/demo/snapshot.json");
/** Friday 23 October 2026, 08:40 in London: the morning after the corpus's newest mail (15:30 UTC on the 22nd, plan 292 §10) */
const NOW = new Date(2026, 9, 23, 8, 40).getTime();
/** bytes: past this, bodies are trimmed (see `trim`), then the indent goes */
const SIZE_BUDGET = 800_000;
const BODY_TEXT_MAX = 4_000;

/** a local wall-clock moment, `days` from NOW's day */
const at = (days: number, h: number, m = 0) => {
  const d = new Date(NOW);
  d.setDate(d.getDate() + days);
  d.setHours(h, m, 0, 0);
  return d.getTime();
};
const day = (days: number) => dayKeyOf(at(days, 12));

/** A dated item: the conversation (by subject, its newest of that subject), and what the reader would have written. */
interface DatedSpec {
  subject: string;
  kind: DatedKind;
  text: string;
  quote: string;
  /** its day, days from today (null: none, an ask's); `time` "HH:MM" */
  due: number | null;
  time?: string;
  /** a person's request shown from its arrival (`DatedRow.early`) */
  early?: boolean;
  /** put off with Later until this moment (Coming up) */
  later?: number;
  /** closed: Earlier's done, dismissed or over (dismissed when it passed) */
  closed?: { outcome: "done" | "dismissed" | "over"; at: number };
  /** read as if it came now: the Halyard renewal's mail is a year old, past the reader's one-year window for a day */
  arrivedNow?: boolean;
}

/**
 * Each on a real conversation that fits it. Missed: due before today and still open; today; days ahead; Coming up (eight or
 * more days out, or put off); asks with no day; and the closed ones Earlier shows.
 */
const DATED: DatedSpec[] = [
  // missed
  { subject: "Tuesday's bill", kind: "pay", text: "Pay Hamish £22.42 for your share of the Kervan dinner", quote: "Your share comes to £22.42.", due: -1 },
  { subject: "Link for the November open evening", kind: "respond", text: "Answer Margaret Okafor about the open evening card text", quote: "the text for the little cards goes to the printer tomorrow morning, so I need an answer today if at all possible.", due: -1 },
  { subject: "Due tomorrow: Holloway relaunch / Launch checklist: design QA on staging", kind: "respond", text: "Finish design QA on staging for the Holloway launch checklist", quote: "An issue assigned to you is due tomorrow.", due: -2 },
  // today
  { subject: "Margins: what we need from you, and when", kind: "respond", text: "Send Yasmin your title, bio and photo for the Margins programme", quote: "I can take them up to the end of Friday (23 October), then the printer needs the programme.", due: 0, early: true },
  { subject: "Friday workshop / boards", kind: "respond", text: "Tell Natasha how many A3 sheets you need, plain or gridded", quote: "The stationery order goes TOMORROW AT 12, so I need the count before then.", due: 0, time: "12:00", early: true },
  { subject: "Your Paperback Lane parcel has been dispatched", kind: "delivery", text: "Long Straw Summer by Nessa Doyle", quote: "Standard UK delivery normally takes two to four working days.", due: 0 },
  { subject: "New sign-in to your Pin & Latch account", kind: "alert", text: "Check the new sign-in to your Pin & Latch account from Guadalajara", quote: "If it wasn't, change your master password now", due: 0 },
  // tomorrow, and later this week and next
  { subject: "Autumn Handicap moved to Saturday 24 October", kind: "event", text: "Autumn Handicap at Millfields (numbers from 8:30)", quote: "the Autumn Handicap moves to Saturday 24 October. Same place, same time: 9am start", due: 1, time: "09:00" },
  { subject: "Norfolk vote by the 25th", kind: "respond", text: "Vote for the Norfolk weekend, the 4th or the 11th", quote: "So it's down to you, Luis! Vote by Sunday please.", due: 2, early: true },
  { subject: "Can you take the door for the breakfast?", kind: "respond", text: "Tell Nesta if you can take the door at the Bankstone breakfast (7 Nov)", quote: "If you can, just say yes by Wednesday 28 October and I'll put you on the sheet.", due: 5, early: true },
  { subject: "Medical history form for 10 November", kind: "respond", text: "Fill in the Whitlock Cut Dental medical history form", quote: "Please complete your medical history form online by Friday 30 October", due: 7 },
  { subject: "Your beans expire soon", kind: "expire", text: "Use your 111 Copper Kettle beans before they expire", quote: "You have 111 beans that expire at the end of October.", due: 8 },
  // Coming up
  { subject: "tech run at the Eel", kind: "event", text: "Tech run upstairs at the Eel (Tom brings the PA)", quote: "ive booked upstairs for noon sunday 8th, ill bring the pa", due: 16, time: "12:00" },
  { subject: "Your October Corvid Card statement", kind: "pay", text: "Pay the Corvid Card statement balance (£818.32)", quote: "Statement balance: £818.32", due: 31 },
  { subject: "Hale Navarino at ten: supper on 26 November", kind: "event", text: "Supper at Hale Navarino for their tenth year (you and Niamh)", quote: "Thank you, I have put you down for two, one vegetarian, no coriander.", due: 34 },
  { subject: "Your Halyard contents insurance documents", kind: "renew", text: "Renew your Halyard contents insurance before cover ends on 30 November", quote: "Your cover continues from 1 December 2025 to 30 November 2026.", due: 38, arrivedNow: true },
  // asks, with no day: one open, one put off until Tuesday
  { subject: "offsite demo: Tandem or Pennywort?", kind: "ask", text: "Tell Gabriel if he can show the Tandem dock retry at the offsite", quote: "Does a room full of Acme count as internal for this?", due: null },
  { subject: "Small Screens podcast: would you come on?", kind: "ask", text: "Answer Theo about coming on the Small Screens podcast", quote: "Would you come on?", due: null, later: at(4, 9) },
  // Earlier
  { subject: "Fieldwork Forum ticket (early bird ends Tuesday)", kind: "respond", text: "Tell Freya if she can book the Fieldwork Forum early-bird ticket", quote: "Could I use training budget for a ticket", due: -3, closed: { outcome: "done", at: at(-4, 11, 37) } },
  { subject: "Your Crate Finch parcel is arriving today", kind: "delivery", text: "Parcel arriving within 74 minutes", quote: "Delivery date: 20 October 2026", due: -3, closed: { outcome: "done", at: at(-3, 14, 5) } },
  { subject: "Your Rovenet bill for October is ready", kind: "pay", text: "Rovenet mobile bill (£18.00) by Direct Debit", quote: "Direct Debit date: 17 October", due: -6, closed: { outcome: "dismissed", at: at(-14, 8, 12) } },
  { subject: "Albion Road: settlement call before adjudication", kind: "event", text: "Settlement call with Olivia Marsh about Albion Road", quote: "Wednesday at 2 works for me", due: -2, time: "14:00", closed: { outcome: "over", at: at(-2, 15) } },
];

/** A promise of yours: your sent message (by subject and a phrase of it), whom it's to, its day (null: none). */
interface PromiseSpec {
  subject: string;
  says: string;
  text: string;
  to: { name: string; email: string };
  due: { days: number; h: number; timed: boolean } | null;
  /** the day it named first and missed (a broken promise) */
  brokenDays?: number;
}

const PROMISES: PromiseSpec[] = [
  { subject: "Railway Arch / the other receipt", says: "itemised receipt by noon tomorrow", text: "send Philippa the itemised receipt from Railway Arch", to: { name: "Philippa Dunn", email: "philippa@acme.example" }, due: { days: 0, h: 12, timed: true } },
  { subject: "Where to bring the test dock now", says: "goods lift", text: "check whether the goods lift is back on before giving Dan a day", to: { name: "Dan Whelan", email: "dan.whelan@tandemcity.example" }, due: null },
  { subject: "The unlock fallback when motion is off", says: "marked-up PDF", text: "send Gabriel the marked-up PDF with the waiting and retry wording", to: { name: "Gabriel Santos", email: "gabriel@acme.example" }, due: { days: 3, h: 12, timed: true } },
  { subject: "Collection copy: the first 210 entries", says: "staging link with all 210 entries", text: "send Margaret the staging link with all 210 entries", to: { name: "Margaret Okafor", email: "m.okafor@hollowaymuseum.example" }, due: { days: 4, h: 9, timed: false }, brokenDays: -2 },
];

/** conversations waiting on you; the rest of the corpus's waiting dates are cleared, so the morning stays a real one's size */
const WAITING = ["What time is my check-up?", "Lisbon in March instead?", "Design lead / two days in Bristol"];
/** waiting on you, put off with Later until Tuesday (Coming up) */
const WAITING_LATER = "Step clinic window card";
/** waiting on you, and marked Done yesterday (Earlier) */
const WAITING_DONE = "2018 MA follow-up survey";

/** the newsletters digest: the Inbox's own issues, each with its line */
const DIGEST: { subject: string; line: string }[] = [
  { subject: "From London: Porto £48 return, plus a day in Ghent", line: "Porto from £48 return out of London, and a day in Ghent on the way." },
  { subject: "Compile Weekly: Tallow 4 drops its config file", line: "Tallow 4 drops its config file; the rest of the week's front-end news." },
  { subject: "Research Room: diary studies that people finish", line: "How to run diary studies that people actually finish." },
  { subject: "Grid & Gutter: the index page comes back", line: "Why the humble index page is coming back on editorial sites." },
  { subject: "Second Reel · 19 October 2026: Night buses and a Sunday matinee", line: "This week's screenings: night buses on film and a Sunday matinee." },
  { subject: "Plain Sight: disclosure buttons that say what they do", line: "Disclosure buttons should say exactly what they open." },
];

async function main(): Promise<void> {
  if (new Date(NOW).getHours() !== 8) throw new Error("the zone isn't London's: run it through `pnpm --filter @terno/mobile demo:snapshot`");
  const dir = mkdtempSync(join(tmpdir(), "terno-demo-snapshot-"));
  const backend = new Backend({ dbPath: join(dir, "d.db"), version: "demo-snapshot", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, demoAi: true, now: () => NOW, iconTransport: null, instantSearch: false });
  try {
    await backend.store.ready;
    const { sources, manifest, revision } = readCorpusSources(CORPUS);
    if (!manifest) throw new Error(`${CORPUS} has no demo.json: the corpus isn't complete`);
    await seedDemo(backend.store, { now: NOW, mailbox: () => ({ dataset: demoCorpusDataset(sources), rule: manifest.rule, learningSender: manifest.learningSender, revision }) });
    const [c, s] = createMemoryTransportPair();
    backend.connect(s, { clientId: "snapshot", origin: "renderer" });
    const client = new RpcClient(c);
    // the AI features on (the fake provider: nothing reaches a model, and no worker is started), the feed's Earlier shown
    await client.call("settings.update", { ai: { provider: "fake", model: "demo" }, autoCategorize: "off", replies: { enabled: false } });
    await client.call("settings.update", { dated: { enabled: true }, followups: { enabled: true }, today: { show: true, digest: true, finished: true } });

    await fill(backend);

    const today = await client.call("today.list", { held: [], history: { through: null } });
    const inbox = await client.call("threads.list", { view: "inbox", limit: 100 });
    const ids = new Set<number>(inbox.items.map((t) => t.id));
    for (const section of today.sections) for (const item of section.items) ids.add(item.thread.id);
    for (const item of today.history?.items ?? []) ids.add(item.thread.id);
    for (const item of today.digest?.items ?? []) ids.add(item.threadId);
    const threads: Record<string, ThreadDetail> = {};
    for (const id of [...ids].sort((a, b) => a - b)) threads[id] = await client.call("threads.get", { threadId: id });

    check(today, threads);
    // over the budget: bodies as plain text only, and only their first 4,000 characters (the phone's reader shows text until
    // Stage 2); still over, without the indent
    const snapshot = { version: 1, now: NOW, today, inbox, threads };
    const trimmed = { ...snapshot, threads: trim(threads) };
    const json = [write(snapshot, 1), write(trimmed, 1), write(trimmed, 0)].find((j) => Buffer.byteLength(j) <= SIZE_BUDGET) ?? write(trimmed, 0);
    writeFileSync(OUT, json);
    const open = today.sections.reduce((n, x) => n + x.items.length, 0);
    const kinds = new Set(today.sections.flatMap((x) => x.items.flatMap((i) => (i.why.item ? [i.why.item.kind] : []))));
    console.log(`demo snapshot: ${open} open rows (${today.counts.missed} missed, ${today.counts.today} today, ${today.counts.waiting} waiting), ${kinds.size} dated kinds, digest ${today.digest?.items.length ?? 0}, earlier ${today.history?.items.length ?? 0}, inbox ${inbox.items.length}, ${Object.keys(threads).length} conversations, ${(Buffer.byteLength(json) / 1000).toFixed(0)} KB`);
  } finally {
    await backend.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}

/** "What matters" into the store, as the e2e helpers write it (apps/web/e2e/helpers/today.ts) */
async function fill(backend: Backend): Promise<void> {
  const store = backend.store;
  const db = sqlDb(store);
  const own = new Set(db.all<{ email: string }>("SELECT lower(email) AS email FROM accounts").map((a) => a.email));
  const threadOf = (subject: string): number => {
    const row = db.get<{ id: number }>("SELECT id FROM threads WHERE subject = ? OR subject = ? ORDER BY last_date DESC LIMIT 1", subject, `Re: ${subject}`);
    if (!row) throw new Error(`no conversation "${subject}" in the corpus: has it changed?`);
    return row.id;
  };
  /** the newest message in it from someone else: what the reader read */
  const theirs = (thread: number): { id: number; date: number } => {
    const rows = db.all<{ id: number; date: number; from_email: string }>("SELECT id, date, from_email FROM messages WHERE thread_id = ? AND is_sent = 0 AND is_draft = 0 ORDER BY date DESC", thread);
    const m = rows.find((r) => !own.has(r.from_email.toLowerCase()));
    if (!m) throw new Error(`conversation ${thread} has no message from someone else`);
    return m;
  };
  const meta = { model: "demo", provider: "fake", promptVersion: 1 } as const;

  // waiting on you: only these, of the dates the seed found
  const kept = [...WAITING, WAITING_LATER, WAITING_DONE];
  const keep = kept.map(threadOf);
  db.run(`UPDATE threads SET waiting_since = NULL WHERE waiting_since IS NOT NULL AND id NOT IN (${keep.map(() => "?").join(",")})`, ...keep);
  for (const [i, id] of keep.entries()) if (!db.get<{ w: number | null }>("SELECT waiting_since AS w FROM threads WHERE id = ?", id)?.w) throw new Error(`"${kept[i]}" isn't waiting on you in the corpus`);

  for (const spec of DATED) {
    const thread = threadOf(spec.subject);
    const m = theirs(thread);
    const timing = datedTiming({ kind: spec.kind, due: spec.due === null ? null : day(spec.due), time: spec.time ?? null, arrivedAt: spec.arrivedNow ? NOW : m.date });
    if (!timing) throw new Error(`"${spec.subject}": no timing for its day (before its mail, or a year past it)`);
    await store.dated.marks.queueScan([m.id], NOW);
    const written = await store.dated.finish({ messageId: m.id, threadId: thread, fromScan: true, rows: [{ kind: spec.kind, item: 0, text: spec.text, quote: spec.quote, ...timing, ...(spec.early && { early: true }) }], settled: [], now: NOW, ...meta, clearGeneration: store.dated.clearGeneration() });
    if (written !== "written") throw new Error(`"${spec.subject}": the store didn't write its item (${String(written)})`);
    const [row] = await store.dated.ofThread(thread);
    if (!row) throw new Error(`"${spec.subject}": its item isn't there`);
    if (spec.later) await store.dated.update(row.id, row.revision, { deferredUntil: spec.later });
    if (spec.closed) {
      const { outcome, at: closedAt } = spec.closed;
      await store.dated.update(row.id, row.revision, outcome === "done" ? { state: "done", closedReason: "user", closedAt } : { state: "dismissed", closedReason: outcome === "over" ? "expired" : "user", closedAt });
    }
  }

  for (const p of PROMISES) {
    const thread = threadOf(p.subject);
    const m = db.get<{ id: number }>("SELECT m.id FROM messages m JOIN message_bodies b ON b.message_id = m.id WHERE m.thread_id = ? AND m.is_sent = 1 AND b.body_text LIKE ? ORDER BY m.date DESC LIMIT 1", thread, `%${p.says}%`);
    if (!m) throw new Error(`"${p.subject}": no sent message saying "${p.says}"`);
    await store.followups.marks.queueScan([m.id], NOW);
    const dueAt = p.due ? at(p.due.days, p.due.h) : NOW;
    await store.followups.finish({ messageId: m.id, threadId: thread, fromScan: false, rows: [{ kind: "promise", item: 0, text: p.text, quote: p.says, personName: p.to.name, personEmail: p.to.email, dueAt, dated: p.due !== null, ...(p.due?.timed && { timed: true }) }], kept: [], now: NOW, ...meta, clearGeneration: store.followups.clearGeneration() });
    if (p.brokenDays !== undefined) db.run("UPDATE followups SET broken_due_at = ? WHERE thread_id = ?", at(p.brokenDays, 9), thread);
  }

  // waiting on you: one put off until Tuesday, one marked Done yesterday
  for (const [subject, act] of [[WAITING_LATER, { state: "later", until: at(4, 9) }], [WAITING_DONE, { state: "done", until: null }]] as const) {
    const thread = threadOf(subject);
    const since = db.get<{ w: number }>("SELECT waiting_since AS w FROM threads WHERE id = ?", thread)!.w;
    const row = (await store.today.waiting.rows([{ threadId: thread, since }], NOW, { messages: true })).get(thread);
    const message = row?.message ?? theirs(thread).id;
    const done = await store.today.waiting.act({ threadId: thread, since, message, rev: row?.rev ?? 0, state: act.state, until: act.until, now: act.state === "done" ? at(-1, 18, 20) : NOW });
    if (!done) throw new Error(`"${subject}": its waiting act wasn't written`);
  }

  // the newsletters digest, ready, with its lines
  const items: DigestItem[] = DIGEST.map((d) => {
    const thread = threadOf(d.subject);
    const t = db.get<{ last_date: number; n: number }>("SELECT last_date, (SELECT count(*) FROM messages WHERE thread_id = threads.id) AS n FROM threads WHERE id = ?", thread)!;
    const m = db.get<{ id: number; from_name: string; from_email: string }>("SELECT id, from_name, from_email FROM messages WHERE thread_id = ? ORDER BY date DESC LIMIT 1", thread)!;
    return { threadId: thread, messageId: m.id, lastDate: t.last_date, messageCount: t.n, from: m.from_name, fromEmail: m.from_email, subject: d.subject, line: d.line };
  });
  const digest = store.today.digest;
  const generation = digest.clearGeneration();
  const watermark = { at: Math.max(...items.map((i) => i.lastDate)), id: Math.max(...items.map((i) => i.messageId)) };
  const key = todayKey(NOW);
  if (!(await digest.begin(key, watermark, items.map((i) => ({ ...i, line: null })), generation))) throw new Error("the digest wasn't begun");
  const row = await digest.get(key);
  if (!row || !(await digest.write({ ...row, pending: [], items, state: "ready", attempts: 1, errorKind: null, ...meta, generatedAt: at(0, 8) }, generation))) throw new Error("the digest wasn't written");
  backend.today.changed();
}

/** what the phone has to be able to show, before anything is written */
function check(today: TodayList, threads: Record<string, ThreadDetail>): void {
  const items = today.sections.flatMap((x) => x.items.map((i) => ({ section: x, item: i })));
  const kinds = new Set(items.flatMap(({ item }) => (item.why.item ? [item.why.item.kind] : [])));
  const fail = (what: string) => {
    throw new Error(`the snapshot has no ${what}: the fill or the corpus changed`);
  };
  const missing = DATED_KINDS.filter((k) => !kinds.has(k));
  if (missing.length) fail(`open item of kind ${missing.join(", ")}`);
  if (!items.some(({ item }) => item.why.kind === "promise" && item.why.promise?.dated !== false)) fail("promise with a day");
  if (!items.some(({ item }) => item.why.kind === "promise" && item.why.promise?.dated === false)) fail("promise with no day");
  if (!items.some(({ item }) => item.why.kind === "promise" && item.why.promise?.said) || !today.counts.overdue) fail("broken promise");
  if (items.filter(({ item }) => item.why.kind === "waiting").length < 2) fail("two conversations waiting on you");
  if (!items.some(({ section }) => section.kind === "missed")) fail("missed item");
  if (!items.some(({ section }) => section.kind === "comingUp")) fail("Coming up");
  if (!items.some(({ section }) => section.kind === "day")) fail("day ahead");
  if (today.digest?.state !== "ready" || today.digest.items.length < 4 || today.digest.items.some((i) => !i.line)) fail("ready digest with four lines");
  const outcomes = new Set(today.history?.items.map((i) => i.outcome));
  for (const o of ["done", "dismissed", "over"] as const) if (!outcomes.has(o)) fail(`Earlier line ${o}`);
  if (!today.history?.items.some((i) => i.kind === "waiting")) fail("waiting conversation marked Done in Earlier");
  const named = [...items.map(({ item }) => item.thread.id), ...(today.history?.items.map((i) => i.thread.id) ?? []), ...(today.digest?.items.map((i) => i.threadId) ?? [])];
  const absent = named.filter((id) => !threads[id]);
  if (absent.length) throw new Error(`conversations named but not fetched: ${absent.join(", ")}`);
}

/** the bodies as plain text, each its first 4,000 characters */
function trim(threads: Record<string, ThreadDetail>): Record<string, ThreadDetail> {
  return Object.fromEntries(Object.entries(threads).map(([id, t]) => [id, { ...t, messages: t.messages.map((m) => ({ ...m, bodyHtml: null, bodyText: m.bodyText === null ? null : m.bodyText.slice(0, BODY_TEXT_MAX) })) }]));
}

/** keys sorted at every level, so a regeneration diffs cleanly */
function write(value: unknown, indent: 0 | 1): string {
  const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])])) : v);
  return `${JSON.stringify(sorted(value), null, indent || undefined)}\n`;
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
