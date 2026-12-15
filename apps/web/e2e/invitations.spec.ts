/**
 * Plan 464: an invitation answered inside the email. Where email is the answer that counts (an iCloud or other IMAP
 * mailbox), one line above the body says when (the reader's time) and its Accept sends an iTIP REPLY to the organizer at
 * once; a change of mind sends another. In Gmail there is no line: Google Calendar already has the invitation, and the
 * body says the rest (the owner's review).
 */
import { invite } from "@terno/core/ics-fixtures";
import { parseRaw } from "@terno/mail";
import { msg } from "@terno/store/conformance";
import { axeBothModes, expect, scenario, selectThread, test, type CapturedMail } from "./fixtures";

test.use({ backendOptions: { smtpCapture: true } });

const bytes = (ics: string) => new TextEncoder().encode(ics);
const part = (ics: string) => ({ filename: "invite.ics", mime: "text/calendar", size: bytes(ics).length, bytes: bytes(ics) });

async function captured(server: { smtp: CapturedMail[] }, n: number): Promise<CapturedMail> {
  await expect.poll(() => server.smtp.length, { timeout: 15_000 }).toBe(n);
  return server.smtp[n - 1]!;
}

test("an invitation's line: answered by email where that counts, nothing in Gmail", async ({ app: page, server }) => {
  const store = server.backend.store, accounts = await store.accounts.list();
  const icloud = accounts.find((a) => a.email.endsWith("@icloud.com"))!, gmail = accounts.find((a) => a.kind === "gmail")!;
  const deliver = async (accountId: number, email: string, id: string, subject: string, bodyHtml: string | null = null, uid = id, sequence = 0) => {
    const ics = invite({ uid: `${uid}@example.org`, sequence, summary: subject, start: ";TZID=Europe/Madrid:20270301T160000", end: ";TZID=Europe/Madrid:20270301T170000", attendees: [`ATTENDEE;CN=Luis;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${email}`], extra: ["LOCATION:https://meet.example.org/abc"] });
    const { touched } = await store.sync.ingest([msg({ accountId, providerMsgId: id, rfcMessageId: `<${id}@example.org>`, subject: `Invitation: ${subject}`, from: { name: "Ana Ruiz", email: "ana.ruiz@example.org" }, to: [{ name: "Luis", email }], bodyText: "You're invited.", bodyHtml, hasAttachments: true, attachments: [part(ics)] })], { applyFilters: false, now: Date.now(), classifier: null });
    return touched[0]!;
  };
  const iThread = await deliver(icloud.id, icloud.email, "inv-icloud", "Roadmap review");
  const gThread = await deliver(gmail.id, gmail.email, "inv-gmail", "Budget sync");
  // a long designed invitation, read in the full view
  const tall = `<div>${Array.from({ length: 1400 }, (_, i) => `<p style="margin:0;height:20px">Agenda item ${i}</p>`).join("")}</div>`;
  const tThread = await deliver(icloud.id, icloud.email, "inv-tall", "Offsite agenda", tall);
  await page.reload();
  const card = page.getByTestId("invitation-card");

  await scenario("iCloud: when, then Accept sends a REPLY to the organizer and the line keeps the answer", async () => {
    await selectThread(page, iThread, 'subject:"Roadmap review"');
    await expect(card).toHaveCount(1);
    // 16:00 in Madrid is 9:00 in Mexico City (the page's zone): the reader's time, said to be theirs (the body may say 16:00)
    await expect(card.getByTestId("invitation-when")).toHaveText(/^Mon, Mar 1, 2027, 9:00\s–\s10:00\sAM · your time$/);
    // what, where and who are the body's to say
    await expect(card).not.toContainText("Roadmap review");
    await expect(card).not.toContainText("meet.example.org");
    const answers = card.getByRole("group", { name: "Your answer" });
    await expect(answers.getByRole("button")).toHaveText(["Accept", "Maybe", "Decline"]);
    await axeBothModes(page, "[data-testid=invitation-card]");

    await card.getByTestId("invitation-accepted").click();
    await expect(page.getByTestId("snack")).toContainText("Accepted. Sending your answer to Ana Ruiz.");
    const mail = await captured(server, 1);
    expect(mail.rcpt).toEqual(["ana.ruiz@example.org"]);
    const parsed = await parseRaw(mail.raw);
    expect(parsed.subject).toBe("Accepted: Roadmap review");
    expect(mail.raw).toMatch(/Content-Type: text\/calendar; method=REPLY/);
    await expect(card.getByTestId("invitation-accepted")).toHaveAttribute("aria-pressed", "true");
    // the answer went out as a message of the conversation
    await expect(page.getByTestId("message")).toHaveCount(2);
    // the backend's word, not the page's: a reload keeps it (the invitation, read now, folds under the answer)
    await page.reload();
    await selectThread(page, iThread, 'subject:"Roadmap review"');
    await page.getByTestId("message-toggle").first().click();
    await expect(card.getByTestId("invitation-accepted")).toHaveAttribute("aria-pressed", "true");
    await expect(card.getByTestId("invitation-note")).toHaveCount(0);
  });

  await scenario("a change of mind sends another answer; the same one again sends nothing", async () => {
    await card.getByTestId("invitation-declined").click();
    const mail = await captured(server, 2);
    expect((await parseRaw(mail.raw)).subject).toBe("Declined: Roadmap review");
    await expect(card.getByTestId("invitation-declined")).toHaveAttribute("aria-pressed", "true");
    await card.getByTestId("invitation-declined").click();
    await page.waitForTimeout(300);
    expect(server.smtp).toHaveLength(2);
  });

  await scenario("a long invitation's full view keeps its line, answerable from the keyboard (Codex code review #15)", async () => {
    await selectThread(page, tThread, 'subject:"Offsite agenda"');
    await page.getByRole("button", { name: "Show full message", exact: true }).click();
    const full = page.getByTestId("full-message");
    await expect(full.getByTestId("invitation-when")).toBeVisible();
    await full.getByTestId("invitation-tentative").focus();
    await page.keyboard.press("Enter");
    await expect(full.getByTestId("invitation-tentative")).toHaveAttribute("aria-pressed", "true");
    expect((await parseRaw((await captured(server, 3)).raw)).subject).toBe("Tentative: Offsite agenda");
    await page.getByRole("button", { name: "Back to conversation", exact: true }).click();
  });

  await scenario("an invitation updated since says so in place of the answers", async () => {
    // Terno learns of a revision when its conversation is read (parse on open)
    const newer = await deliver(icloud.id, icloud.email, "inv-tall-2", "Offsite agenda", null, "inv-tall", 1);
    await selectThread(page, newer, 'subject:"Offsite agenda"');
    await expect(card.getByRole("group", { name: "Your answer" })).toHaveCount(1);
    await selectThread(page, tThread, 'subject:"Offsite agenda"');
    // answered, the invitation folds under the answer
    await page.getByTestId("message-toggle").first().click();
    await expect(card.getByTestId("invitation-note")).toHaveText("This invitation was updated. Answer the newest one.");
    await expect(card.getByRole("group", { name: "Your answer" })).toHaveCount(0);
  });

  await scenario("Gmail: no line (Google Calendar has it, the body says the rest), and the file is still there to open", async () => {
    await selectThread(page, gThread, 'subject:"Budget sync"');
    await expect(page.getByTestId("message")).toHaveCount(1);
    await expect(card).toHaveCount(0);
    await expect(page.getByTestId("attachment")).toHaveCount(1);
  });
});
