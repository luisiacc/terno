/**
 * Plan 395: where a link in a mail goes, as a quiet line at the reader's foot while it's hovered or reached with Tab, in
 * HTML and plain text mail; a link whose words name another site says so; the line goes on mouse-out, blur and a scroll,
 * and never moves the reader. What it says, piece by piece, is `link-peek.test.ts`'s.
 */
import type { Page } from "@playwright/test";
import { E2E_NOW } from "./constants";
import { expect, scenario, selectThread, test } from "./fixtures";
import type { DevServer } from "../../backend-dev/src/server";

async function ingest(server: DevServer, key: string, subject: string, body: { html: string } | { text: string }): Promise<number> {
  const [account] = await server.backend.store.accounts.list();
  const { touched } = await server.backend.store.sync.ingest([{
    accountId: account!.id, providerMsgId: key, providerThreadId: null, rfcMessageId: `${key}@x.test`, inReplyTo: null, references: [],
    from: { name: "Esof Team", email: "esof@sender.test" }, replyTo: [], to: [], cc: [], bcc: [], subject, date: E2E_NOW, snippet: "",
    bodyText: "text" in body ? body.text : null, bodyHtml: "html" in body ? body.html : null, bodyState: "full", listId: null,
    isRead: true, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 100,
  }], { applyFilters: false, now: E2E_NOW, classifier: null });
  return touched[0]!;
}

const line = (page: Page) => page.getByTestId("reader").getByTestId("link-peek");
const shown = (page: Page) => expect(line(page)).toHaveAttribute("data-shown", "");
const hidden = (page: Page) => expect(line(page)).not.toHaveAttribute("data-shown");
const columnBox = (page: Page) => page.getByTestId("reader").locator("[data-reader-column]").evaluate((el) => JSON.stringify(el.getBoundingClientRect()));

test("a link's destination: hover and Tab, a mismatch, mouse-out, a scroll, plain text; the reader never moves", async ({ app: page, server }) => {
  const long = "<p>" + "Words of the mail, one line after another. ".repeat(10) + "</p>";
  const html = `<p>Read <a id="guide" href="https://support.test/guide/start?step=2">the guide</a> or <a id="home" href="https://support.test/">home</a>.</p>`
    + `<p>Pay at <a id="pay" href="https://evil.test/login">https://bank.test/login</a>.</p>${long.repeat(8)}`;
  const id = await ingest(server, "link-peek", "Your account steps", { html });
  await selectThread(page, id, 'subject:"Your account steps"');
  const mail = page.getByTestId("reader").frameLocator("iframe[data-mail]");
  await expect(mail.locator("#guide")).toBeVisible();

  await scenario("hovering a link says where it goes, the host and the rest; mouse-out takes it away; the reader doesn't move", async () => {
    await hidden(page);
    const before = await columnBox(page);
    await mail.locator("#guide").hover();
    await shown(page);
    await expect(line(page).getByTestId("link-peek-host")).toHaveText("support.test");
    await expect(line(page).getByTestId("link-peek-rest")).toHaveText("/guide/start?step=2");
    await expect(line(page)).toHaveAttribute("aria-hidden", "true");
    expect(await columnBox(page)).toBe(before);
    // straight on to the next link: its words, no gap
    await mail.locator("#home").hover();
    await expect(line(page).getByTestId("link-peek-host")).toHaveText("support.test");
    await expect(line(page).getByTestId("link-peek-rest")).toHaveCount(0);
    await page.mouse.move(5, 5);
    await hidden(page);
  });

  await scenario("words naming another site say so, and the link's description says it to a screen reader", async () => {
    await mail.locator("#pay").hover();
    await expect(line(page).getByTestId("link-peek-host")).toHaveText("evil.test");
    await expect(line(page).getByTestId("link-peek-not")).toHaveText("not bank.test");
    await expect(mail.locator("#pay")).toHaveAttribute("aria-description", "Goes to evil.test, not bank.test");
    await expect(mail.locator("#guide")).toHaveAttribute("aria-description", "Goes to support.test");
    await page.mouse.move(5, 5);
    await hidden(page);
  });

  await scenario("Tab to a link says it, blur takes it away; a scroll takes a hovered link's line away", async () => {
    await mail.locator("#guide").focus();
    await page.keyboard.press("Tab");
    await expect(mail.locator("#home")).toBeFocused();
    await shown(page);
    await expect(line(page).getByTestId("link-peek-rest")).toHaveCount(0);
    await page.keyboard.press("Tab");
    await expect(line(page).getByTestId("link-peek-host")).toHaveText("evil.test");
    await page.getByTestId("reader").locator("[data-reader-scroller]").evaluate((el) => (el as HTMLElement).focus());
    await hidden(page);
    await mail.locator("#guide").hover();
    await shown(page);
    await page.mouse.wheel(0, 300);
    await hidden(page);
  });

  await scenario("a plain text mail's links say it too", async () => {
    const text = await ingest(server, "link-peek-text", "Plain steps", { text: "See https://docs.test/how/to for the steps.\n\nThanks" });
    await selectThread(page, text, 'subject:"Plain steps"');
    const a = page.getByTestId("message-text").getByRole("link", { name: "https://docs.test/how/to" });
    await a.hover();
    await shown(page);
    await expect(line(page).getByTestId("link-peek-host")).toHaveText("docs.test");
    await expect(line(page).getByTestId("link-peek-rest")).toHaveText("/how/to");
    await expect(a).not.toHaveAttribute("aria-description");
    await page.mouse.move(5, 5);
    await hidden(page);
  });
});
