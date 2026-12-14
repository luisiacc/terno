import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { afterEach, describe, expect, it } from "vitest";
import { ARRIVAL_WINDOW_MS, badgeText, codeArrival, codeNotice, importance, noticeText, redact, reminderNotice, stillNew, summarize, type ArrivalRow } from "./attention";
import { CODE_MAX_AGE } from "./codes";
import { followupNotice, FOLLOWUPS_NOTICE_THREAD } from "./attention";

const NOW = Date.UTC(2026, 9, 26, 12);

function row(o: Partial<ArrivalRow> = {}): ArrivalRow {
  return {
    id: 1,
    threadId: 10,
    accountId: 1,
    date: NOW - 60_000,
    fromName: "Ana Pérez",
    fromEmail: "ana@example.com",
    subject: "Presupuesto",
    snippet: "Te mando el presupuesto final.",
    isRead: false,
    isSent: false,
    isDraft: false,
    inInbox: true,
    isTrash: false,
    isSpam: false,
    listId: null,
    isBulk: false,
    gmailLabels: null,
    own: false,
    written: false,
    yourConversation: false,
    bodyPending: false,
    code: null,
    ...o,
  };
}

describe("badgeText", () => {
  it("clears at 0, shows the number up to 9,999, then 9999+", () => {
    expect(badgeText(0)).toBe("");
    expect(badgeText(-3)).toBe("");
    expect(badgeText(Number.NaN)).toBe("");
    expect(badgeText(1)).toBe("1");
    expect(badgeText(9999)).toBe("9999");
    expect(badgeText(10_000)).toBe("9999+");
    expect(badgeText(250_000)).toBe("9999+");
  });
});

describe("stillNew (the arrival filter at the time it's looked at)", () => {
  it("unread, someone else's, in the Inbox and recent: news", () => {
    expect(stillNew(row(), NOW)).toBe(true);
    expect(stillNew(row({ date: NOW - ARRIVAL_WINDOW_MS + 1000 }), NOW)).toBe(true);
  });
  it.each<[string, Partial<ArrivalRow>]>([
    ["older than a day (backfill, old mail moved in)", { date: NOW - ARRIVAL_WINDOW_MS - 1 }],
    ["read on another device before it synced", { isRead: true }],
    ["sent by you", { isSent: true }],
    ["from one of your addresses", { own: true }],
    ["a draft", { isDraft: true }],
    ["archived (a filter, or another device)", { inInbox: false }],
    ["in the trash", { isTrash: true }],
    ["in spam", { isSpam: true }],
  ])("%s: not news", (_name, o) => {
    expect(stillNew(row(o), NOW)).toBe(false);
  });
});

describe("importance", () => {
  it.each<[string, Partial<ArrivalRow>, ReturnType<typeof importance>]>([
    ["someone you have written to", { written: true }, "written"],
    ["a role address you have written to (a shop's support)", { fromEmail: "support@shop.example", written: true }, "written"],
    ["a reply from a person in a conversation you took part in", { yourConversation: true }, "reply"],
    ["a stranger's first mail (a cold sender)", {}, null],
    ["a role address you never wrote to", { fromEmail: "billing@shop.example" }, null],
    ["a no-reply address, even one you wrote to", { fromEmail: "no-reply@bank.example", written: true }, null],
    ["list mail from someone you wrote to", { written: true, listId: "team.example.com" }, null],
    ["bulk mail from someone you wrote to", { written: true, isBulk: true }, null],
    ["a role address replying in your conversation (not a person)", { fromEmail: "notifications@github.com", yourConversation: true }, null],
    ["Gmail Important from a stranger", { gmailLabels: '["INBOX","IMPORTANT","UNREAD"]' }, "gmail"],
    ["Gmail Important, Auto-Submitted security code (bulk headers don't count against it)", { fromEmail: "no-reply@accounts.example", isBulk: true, gmailLabels: '["INBOX","IMPORTANT"]' }, "gmail"],
    ["Gmail Important newsletter (List-Id)", { listId: "news.example.com", gmailLabels: '["INBOX","IMPORTANT"]' }, null],
    ["Gmail Important in Promotions", { gmailLabels: '["INBOX","IMPORTANT","CATEGORY_PROMOTIONS"]' }, null],
    ["Gmail Important in Social", { gmailLabels: '["INBOX","IMPORTANT","CATEGORY_SOCIAL"]' }, null],
    ["a user label that merely contains the word", { gmailLabels: '["INBOX","Label_IMPORTANT_stuff"]' }, null],
    ["spam, even from someone you wrote to", { written: true, isSpam: true }, null],
  ])("%s", (_name, o, want) => {
    expect(importance(row(o))).toBe(want);
  });
});

describe("summarize and noticeText", () => {
  it("one message: its sender, subject and opening words; a click opens it", () => {
    const n = summarize([row()], "n1")!;
    expect(n).toMatchObject({ id: "n1", count: 1, threadId: 10, senders: ["Ana Pérez"], senderCount: 1, subject: "Presupuesto" });
    expect(noticeText(n)).toEqual({ title: "Ana Pérez", subtitle: "Presupuesto", body: "Te mando el presupuesto final." });
  });

  it("several from one sender: how many and the newest subject; a click opens their conversation, or the Inbox when they're in several (Astra's review of plan 381, 13)", () => {
    const n = summarize([row({ id: 1, date: NOW - 3000, threadId: 11, subject: "Old" }), row({ id: 2, date: NOW - 1000, threadId: 12, subject: "Newest", fromEmail: "Ana@Example.com" })], "n2")!;
    expect(n).toMatchObject({ count: 2, threadId: null, senderCount: 1, snippet: "" });
    expect(noticeText(n)).toEqual({ title: "Ana Pérez", subtitle: "2 new messages", body: "Newest" });
    const one = summarize([row({ id: 1, date: NOW - 3000, threadId: 11, subject: "Old" }), row({ id: 2, date: NOW - 1000, threadId: 11, subject: "Newest" })], "n2b")!;
    expect(one).toMatchObject({ count: 2, threadId: 11, senderCount: 1 });
  });

  it("several senders: how many, from whom; a click opens the Inbox, or their one conversation (a group's replies)", () => {
    const rows = [
      row({ id: 1, date: NOW - 1000, threadId: 1, fromName: "Ana", fromEmail: "ana@x.test" }),
      row({ id: 2, date: NOW - 2000, threadId: 2, fromName: "", fromEmail: "bob@x.test" }),
      row({ id: 3, date: NOW - 3000, threadId: 3, fromName: "Carla", fromEmail: "carla@x.test" }),
      row({ id: 4, date: NOW - 4000, threadId: 4, fromName: "Dani", fromEmail: "dani@x.test" }),
      row({ id: 5, date: NOW - 5000, threadId: 5, fromName: "Ana", fromEmail: "ana@x.test" }),
    ];
    const n = summarize(rows, "n3")!;
    expect(n).toMatchObject({ count: 5, threadId: null, senders: ["Ana", "bob@x.test", "Carla"], senderCount: 4 });
    expect(summarize(rows.map((r) => ({ ...r, threadId: 9 })), "n3b")).toMatchObject({ count: 5, threadId: 9, senderCount: 4 });
    expect(noticeText(n)).toEqual({ title: "5 new messages", subtitle: "", body: "From Ana, bob@x.test and 2 others" });
    expect(noticeText(summarize(rows.slice(0, 2), "n4")!).body).toBe("From Ana and bob@x.test");
    // plan 238: all in one account, it says which (a click on an account out of the all-accounts Inbox opens its own)
    expect(n.accountId).toBe(rows[0]!.accountId);
    expect(summarize([...rows, row({ id: 6, accountId: rows[0]!.accountId + 1 })], "n4b")!.accountId).toBeUndefined();
  });

  it("an empty subject reads as (no subject); a long snippet is clipped on one line", () => {
    const n = summarize([row({ subject: "", snippet: `line one\n\n${"x".repeat(400)}` })], "n5")!;
    expect(noticeText(n).subtitle).toBe("(no subject)");
    expect(n.snippet.length).toBeLessThanOrEqual(140);
    expect(n.snippet).not.toContain("\n");
  });

  it("nothing important: no notice", () => {
    expect(summarize([], "n6")).toBeNull();
  });

  it("redacted: no sender, subject or snippet in the payload, and the text says only how many", () => {
    const one = redact(summarize([row()], "n7")!);
    expect(one).toMatchObject({ senders: [], subject: "", snippet: "", count: 1 });
    expect(JSON.stringify(one)).not.toMatch(/Ana|Presupuesto|presupuesto/);
    expect(noticeText(one)).toEqual({ title: "New mail", subtitle: "", body: "" });
    expect(noticeText(redact(summarize([row({ id: 1 }), row({ id: 2 })], "n8")!)).title).toBe("2 new messages");
  });
});

describe("reminder notices (plan 87)", () => {
  const r = (threadId: number, dueAt: number, fromName: string, subject: string) => ({ threadId, dueAt, fromName, fromEmail: `${fromName.toLowerCase()}@x.com`, subject });
  it("one says Reminder, who and what; a click opens it", () => {
    const n = reminderNotice([r(7, 2, "Ana", "Budget for Q4")], "r1")!;
    expect(n).toMatchObject({ kind: "reminder", count: 1, threadId: 7 });
    expect(noticeText(n)).toEqual({ title: "Reminder", subtitle: "Ana", body: "Budget for Q4" });
  });
  it("several: how many and from whom (the latest due leads), the Inbox on a click; redacted, only how many", () => {
    const n = reminderNotice([r(7, 1, "Ana", "a"), r(8, 3, "Bo", "b"), r(9, 2, "Cy", "c")], "r2")!;
    expect(n).toMatchObject({ count: 3, threadId: null, senders: ["Bo", "Cy", "Ana"], subject: "b" });
    expect(noticeText(n)).toEqual({ title: "3 reminders", subtitle: "", body: "From Bo, Cy and 1 other" });
    expect(noticeText(redact(n))).toEqual({ title: "3 reminders", subtitle: "", body: "" });
    expect(reminderNotice([], "r3")).toBeNull();
  });
});

describe("follow-ups (plan 142)", () => {
  const rows = [{ threadId: 1, text: "send the contract", personName: "Tom", subject: "The contract" }];
  it("one says who and what; redacted, only that one is due; several count rows, two on one thread each counted", () => {
    const one = followupNotice(rows, "x")!;
    expect(one).toMatchObject({ kind: "followup", count: 1, threadId: 1 });
    expect(noticeText(one).title).toBe("You told Tom you’d send the contract");
    expect(noticeText(one).subtitle).toBe("The contract");
    expect(noticeText(redact(one)).title).toBe("A promise is due");
    const two = followupNotice([rows[0]!, { ...rows[0]!, text: "call" }], "y")!;
    expect(two.count).toBe(2);
    expect(two.threadId).toBe(1);
    expect(noticeText(two).title).toBe("2 promises are due");
    expect(followupNotice([], "z")).toBeNull();
    // plan 350: several conversations open Follow-ups (they're never on the Inbox's top)
    expect(followupNotice([rows[0]!, { ...rows[0]!, threadId: 2 }], "w")!.threadId).toBe(FOLLOWUPS_NOTICE_THREAD);
  });
});

describe("verification codes (plan 335)", () => {
  afterEach(() => setLocale("en", en));

  it("a code still offered on mail still news is said; stale, read, put away, spam, trash, yours or none is not", () => {
    const code = (o: Partial<ArrivalRow> = {}) => row({ code: "482913", fromEmail: "noreply@github.com", ...o });
    expect(codeArrival(code(), NOW)).toBe(true);
    // no importance asked: a no-reply sender, list mail and bulk headers all count
    expect(codeArrival(code({ listId: "x", isBulk: true }), NOW)).toBe(true);
    for (const o of [{ code: null }, { date: NOW - CODE_MAX_AGE - 1 }, { isRead: true }, { inInbox: false }, { isSpam: true }, { isTrash: true }, { own: true }, { isSent: true }, { isDraft: true }])
      expect(codeArrival(code(o), NOW)).toBe(false);
  });

  it("its notice: its message, thread, account and expiry; the digits lead, then who sent them; redacted, no digits and no sender", () => {
    const m = row({ id: 7, threadId: 70, accountId: 2, code: "482913", fromName: "GitHub" }) as ArrivalRow & { code: string };
    const n = codeNotice(m);
    expect(n).toMatchObject({ id: "code-7", kind: "code", count: 1, threadId: 70, accountId: 2, messageId: 7, expiresAt: m.date + CODE_MAX_AGE, code: "482913", senders: ["GitHub"], subject: "", snippet: "" });
    expect(noticeText(n)).toEqual({ title: "482 913", subtitle: "GitHub verification code", body: "" });
    // plan 452: four together, eight 4+4
    expect(noticeText({ ...n, code: "4829" }).title).toBe("4829");
    expect(noticeText({ ...n, code: "48291307" }).title).toBe("4829 1307");
    expect(noticeText({ ...n, senders: [""] }).subtitle).toBe("Verification code");
    const hidden = redact(n);
    expect(hidden).not.toHaveProperty("code");
    expect(hidden.senders).toEqual([]);
    expect(noticeText(hidden)).toEqual({ title: "Verification code", subtitle: "", body: "" });
    setLocale("es", es);
    expect(noticeText(n).subtitle).toBe("Código de verificación de GitHub");
  });
});
