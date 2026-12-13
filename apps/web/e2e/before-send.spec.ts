/**
 * Plan 433: before you send. One quiet line above Send when something is almost certainly wrong with a reply: someone
 * replied since, the quote reaches someone new, a file is mentioned and missing. Mail comes in through a real sync pass.
 */
import type { Page } from "@playwright/test";
import type { IncomingMessage } from "@terno/store";
import { E2E_NOW } from "./constants";
import { axeBothModes, expect, freshNoDrafts, hits24, scenario, test, type DevServerFixture } from "./fixtures";

test.use({ backendOptions: { network: true } });

const dev = { clientId: "setup", origin: "dev" as const };
const ana = { name: "Ana Ruiz", email: "ana@studio.example" };
const ben = { name: "Ben Ito", email: "ben@studio.example" };
const SUBJECT = "The launch plan";

const composer = (page: Page) => page.getByTestId("reader").getByTestId("composer");
const line = (page: Page) => composer(page).getByTestId("before-send");

function incoming(accountId: number, me: string, n: number, from: typeof ana, over: Partial<IncomingMessage> = {}): IncomingMessage {
  return {
    accountId, providerMsgId: `before-send-${n}`, providerThreadId: null, rfcMessageId: `<before-send-${n}@studio.example>`,
    inReplyTo: n ? "<before-send-0@studio.example>" : null, references: n ? ["<before-send-0@studio.example>"] : [],
    from, to: [{ name: "Me", email: me }], cc: n ? [ana] : [], bcc: [],
    subject: n ? `Re: ${SUBJECT}` : SUBJECT, date: E2E_NOW - 30 * 60_000, snippet: "Here's the plan for Thursday.", bodyText: "Here's the plan for Thursday.\n\nAna", bodyHtml: null, bodyState: "full", listId: null,
    isRead: false, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 500, gmailLabels: ["INBOX", "UNREAD"],
    ...over,
  };
}

async function deliver(server: DevServerFixture, m: IncomingMessage) {
  server.net.incoming.push(m);
  await server.backend.syncAccount(m.accountId);
}

async function openConversation(page: Page) {
  await page.getByTestId("thread-row").filter({ hasText: SUBJECT }).first().dispatchEvent("mousedown");
  await expect(page.getByTestId("reader-subject")).toHaveText(SUBJECT);
}

test("plan 433: a reply that came in, quoted history reaching someone new and a missing file each say so in one line, and each fix keeps the draft", async ({ app: page, server }) => {
  const { accounts } = (await server.backend.server.invoke("app.bootstrap", {}, dev)) as { accounts: { id: number; email: string }[] };
  const account = accounts[0]!;
  await freshNoDrafts(page, server);
  await deliver(server, incoming(account.id, account.email, 0, ana));
  await expect(page.getByTestId("thread-row").filter({ hasText: SUBJECT }).first()).toBeVisible();
  await openConversation(page);
  await page.getByTestId("quick-reply").click();
  const body = page.getByTestId("compose-body");
  await expect(body).toBeFocused();
  await page.keyboard.type("Sounds good, Thursday works.");

  await scenario("nothing is wrong: no line", async () => {
    await expect(composer(page).getByTestId("draft-status")).toHaveText("Saved");
    await expect(line(page)).toHaveCount(0);
  });

  await scenario("Ben replies while it's being written: the line names him and when; Read it shows his message and keeps the draft", async () => {
    await deliver(server, incoming(account.id, account.email, 1, ben, { date: E2E_NOW - 3 * 60_000, bodyText: "Thursday is out for me, can we do Friday?", snippet: "Thursday is out for me" }));
    await expect(line(page)).toHaveAttribute("data-kind", "replied");
    await expect(line(page).getByTestId("before-send-text")).toHaveText("Ben replied 3 minutes ago");
    await expect(page.getByTestId("before-send-said")).toHaveText("Ben replied 3 minutes ago");
    // above Send; the kind's glyph on "Show quoted text"'s chevron column and the words on the toggle's words (the
    // owner's pick A1): one column
    await expect(line(page).locator("[data-kind-icon]")).toHaveAttribute("data-kind-icon", "replied");
    const [text, icon, chevron, send] = [await line(page).getByTestId("before-send-text").boundingBox(), await line(page).locator("[data-kind-icon]").boundingBox(), await composer(page).getByTestId("compose-quote").locator("svg").boundingBox(), await composer(page).getByTestId("compose-send").boundingBox()];
    expect(Math.abs(icon!.x + icon!.width / 2 - (chevron!.x + chevron!.width / 2))).toBeLessThan(1);
    expect(Math.abs(text!.x - (chevron!.x + chevron!.width + 4))).toBeLessThan(1);
    expect(text!.y).toBeLessThan(send!.y);
    await axeBothModes(page, "[data-testid=composer]");
    // its minutes move on; what was said for screen readers doesn't say it again
    await page.clock.setFixedTime(new Date(E2E_NOW + 2 * 60_000));
    await page.clock.fastForward(60_000);
    await expect(line(page).getByTestId("before-send-text")).toHaveText("Ben replied 5 minutes ago");
    await expect(page.getByTestId("before-send-said")).toHaveText("Ben replied 3 minutes ago");
    await page.clock.setFixedTime(new Date(E2E_NOW));
    await line(page).getByTestId("before-send-fix").click();
    await expect(line(page)).toHaveCount(0);
    await expect(page.locator("[data-reader-scroller] article[data-message-id]").last()).toBeInViewport();
    await expect(page.locator("[data-reader-scroller] article[data-message-id]").last()).toContainText("Friday");
    await expect(body).toBeFocused();
    await expect(body).toHaveText("Sounds good, Thursday works.");
  });

  await scenario("someone new in Cc while the quote stays: the line says they'll see it; Remove quoted text is the quote row's own; ⌘Z, or Add it back, brings both back", async () => {
    await page.getByTestId("compose-show-cc").click();
    // still being typed: nobody yet, saved or not
    await page.getByTestId("compose-cc").fill("Cy Park <cy@outside.example>");
    await expect(composer(page).getByTestId("draft-status")).toHaveText("Saved");
    await expect(line(page)).toHaveCount(0);
    await page.getByTestId("compose-cc").press("Enter");
    await expect(line(page)).toHaveAttribute("data-kind", "quote");
    await expect(line(page).locator("[data-kind-icon]")).toHaveAttribute("data-kind-icon", "quote");
    await expect(line(page).getByTestId("before-send-text")).toHaveText("Cy will see the earlier messages quoted in this reply");
    await line(page).getByTestId("before-send-fix").click();
    await expect(line(page)).toHaveCount(0);
    await expect(body).toBeFocused();
    await expect(composer(page)).toContainText("Quoted text removed");
    // the last thing done is what ⌘Z takes back: the quote, not the typing before it (the UI rating)
    await page.keyboard.press("ControlOrMeta+z");
    await expect(composer(page).getByTestId("compose-quote")).toBeVisible();
    await expect(line(page)).toHaveAttribute("data-kind", "quote");
    await expect(body).toHaveText("Sounds good, Thursday works.");
    await expect(body).toBeFocused();
    await line(page).getByTestId("before-send-fix").click();
    await expect(composer(page)).toContainText("Quoted text removed");
    await composer(page).getByRole("button", { name: "Add it back" }).click();
    await expect(line(page)).toHaveAttribute("data-kind", "quote");
    // the quote's own Remove: the caret back in the text, so ⌘Z reaches it there too (Codex's code review)
    await composer(page).getByTestId("compose-quote").click();
    await composer(page).getByTestId("compose-quote-remove").click();
    await expect(body).toBeFocused();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(composer(page).getByTestId("compose-quote")).toBeVisible();
    await expect(body).toHaveText("Sounds good, Thursday works.");
    // the format bar's Undo is ⌘Z's: the quote first, the typing kept
    await line(page).getByTestId("before-send-fix").click();
    await page.getByTestId("format-toggle").click();
    await page.getByTestId("format-undo").click();
    await expect(composer(page).getByTestId("compose-quote")).toBeVisible();
    await expect(body).toHaveText("Sounds good, Thursday works.");
    await page.getByTestId("format-toggle").click();
    await expect(page.getByTestId("format-bar")).toHaveCount(0);
    await expect(line(page)).toHaveAttribute("data-kind", "quote");
  });

  await scenario("× says what it does, named and as a tooltip; it and Read it hit 24 px tall; it dismisses the line for this draft, kept through a reload", async () => {
    const x = line(page).getByTestId("before-send-dismiss");
    await expect(x).toHaveAccessibleName("Don’t show this again for this draft");
    await x.hover();
    await expect(page.locator("[data-slot=tooltip-content]")).toHaveText("Don’t show this again for this draft");
    // (with the tooltip gone, as it sits over the ×'s top)
    await page.mouse.move(0, 0);
    await expect(page.locator("[data-slot=tooltip-content]")).toHaveCount(0);
    for (const [name, target] of [["×", x], ["Read it", line(page).getByTestId("before-send-fix")]] as const) expect(await hits24(target), name).toBe(true);
    await x.click();
    await expect(line(page)).toHaveCount(0);
    await expect(body).toBeFocused();
    await expect(composer(page).getByTestId("draft-status")).toHaveText("Saved");
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await openConversation(page);
    await expect(composer(page)).toBeVisible();
    await expect(page.getByTestId("compose-cc-field").getByTestId("recipient-chip")).toHaveCount(1);
    await expect(composer(page).getByTestId("compose-quote")).toBeVisible();
    await expect(line(page)).toHaveCount(0);
  });

  await scenario("a file mentioned and none attached: Attach a file opens the composer's picker, and a file ends it", async () => {
    await body.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" I’ve attached the deck.");
    await expect(line(page)).toHaveAttribute("data-kind", "attachment");
    await expect(line(page).locator("[data-kind-icon]")).toHaveAttribute("data-kind-icon", "attachment");
    await expect(line(page).getByTestId("before-send-text")).toHaveText("You mention an attachment, but nothing is attached");
    // a file arrives some other way while the line's × has focus: the line goes and focus goes back to the text
    await line(page).getByTestId("before-send-dismiss").focus();
    await composer(page).getByTestId("attachment-input").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("notes") });
    await expect(line(page)).toHaveCount(0);
    await expect(body).toBeFocused();
    await composer(page).getByTestId("draft-attachment").getByRole("button").click();
    await expect(line(page)).toHaveAttribute("data-kind", "attachment");
    const chooser = page.waitForEvent("filechooser");
    await line(page).getByTestId("before-send-fix").click();
    await (await chooser).setFiles({ name: "deck.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 deck") });
    await expect(composer(page).getByTestId("draft-attachment")).toHaveCount(1);
    await expect(line(page)).toHaveCount(0);
    await expect(body).toBeFocused();
    await expect(body).toContainText("I’ve attached the deck.");
  });
});
