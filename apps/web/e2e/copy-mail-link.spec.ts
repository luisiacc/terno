/**
 * Plan 458: a link to an email (terno://message/<Message-ID>) on the clipboard, from every way in: a message's ⋯ and its
 * right-click (that message), the reader off a message, its toolbar's ⋯, the list's More ▸ and the palette (the
 * conversation: its newest message). Plain text is the link; rich text a link titled with the subject. What the forms say
 * and the failures are `copy-mail-link.test.ts`; opening a link is plan 201's packaged smoke.
 */
import type { Page } from "@playwright/test";
import type { IncomingMessage } from "@terno/core";
import { E2E_NOW } from "./constants";
import { expect, menuPath, scenario, search, selectThread, test } from "./fixtures";
import type { DevServer } from "../../backend-dev/src/server";

const blank = (page: Page) => page.evaluate(() => navigator.clipboard.writeText(""));
/** both forms, once the write has landed */
async function copied(page: Page): Promise<{ text: string; html: string }> {
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).not.toBe("");
  return page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    return { text: await (await item!.getType("text/plain")).text(), html: await (await item!.getType("text/html")).text() };
  });
}

async function ingest(server: DevServer): Promise<{ thread: number; other: number }> {
  const [account] = await server.backend.store.accounts.list();
  const m = (id: string, o: Partial<IncomingMessage>): IncomingMessage => ({
    accountId: account!.id, providerMsgId: id, providerThreadId: "plan", rfcMessageId: `<${id}@Link.Test>`, inReplyTo: null, references: [],
    from: { name: "Ana Ruiz", email: "ana@link.test" }, replyTo: [], to: [{ name: "", email: account!.email }], cc: [], bcc: [], subject: "Q3 plan & budget", date: E2E_NOW - 7_200_000, snippet: "", bodyText: `Body of ${id}`, bodyHtml: null, bodyState: "full", listId: null,
    isRead: true, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 100, ...o,
  }) as IncomingMessage;
  const { touched } = await server.backend.store.sync.ingest([
    m("first", {}),
    // the newest mail: what the conversation's link names
    m("second", { date: E2E_NOW - 3_600_000, subject: "Re: Q3 plan & budget", inReplyTo: "<first@link.test>", references: ["<first@link.test>"] }),
    // no Message-ID: nothing can link to it
    m("bare", { date: E2E_NOW - 5_400_000, rfcMessageId: null, subject: "Re: Q3 plan & budget", bodyText: "No id here" }),
    m("elsewhere", { providerThreadId: "other", subject: "Delivery window", date: E2E_NOW - 900_000 }),
  ], { applyFilters: false, now: E2E_NOW, classifier: null });
  return { thread: touched[0]!, other: touched.at(-1)! };
}

test("copying a link to an email: a message's, and a conversation's from the reader, the list and the palette", async ({ app: page, server, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { thread, other } = await ingest(server);
  await selectThread(page, thread, 'subject:"Q3 plan"');
  const messages = page.getByTestId("reader").getByTestId("message");
  await expect(messages).toHaveCount(3);
  const conversationLink = "terno://message/second%40link.test";

  await scenario("a message's ⋯: its own link, plain and titled", async () => {
    await messages.last().hover();
    await messages.last().getByTestId("message-more").click();
    const menu = page.getByTestId("message-actions-menu");
    await expect(menu.getByTestId("message-menu-copy-link")).toHaveText("Copy link to this message");
    await blank(page);
    await menu.getByTestId("message-menu-copy-link").click();
    const clip = await copied(page);
    expect(clip.text).toBe(conversationLink);
    // Chromium keeps the custom scheme through its sanitizer: the anchor a rich paste (Notes) gets
    expect(clip.html).toContain(`<a href="${conversationLink}">Re: Q3 plan &amp; budget</a>`);
    await expect(page.getByTestId("snack-message")).toHaveText("Copied link");
  });

  await scenario("a right-click on a message: beside Copy conversation as text; none on a message without a Message-ID", async () => {
    await messages.first().getByTestId("message-toggle").click({ button: "right" });
    const menu = page.getByTestId("message-menu");
    await expect(menu.getByRole("menuitem")).toContainText(["Copy conversation as text", "Copy link to this message"]);
    await blank(page);
    await menu.getByTestId("message-menu-copy-link").click();
    expect((await copied(page)).text).toBe("terno://message/first%40link.test");
    await messages.nth(1).getByTestId("message-toggle").click({ button: "right" });
    await expect(menu.getByTestId("message-menu-copy-text")).toBeVisible();
    await expect(menu.getByTestId("message-menu-copy-link")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
  });

  await scenario("off a message, the toolbar's ⋯ and the palette: the conversation's, its newest mail", async () => {
    const box = (await page.locator("[data-reader-scroller]").boundingBox())!;
    await page.mouse.click(box.x + 12, box.y + box.height - 12, { button: "right" });
    await expect(page.getByTestId("message-menu").getByRole("menuitem")).toHaveText(["Copy conversation as text", "Copy link to conversation"]);
    await blank(page);
    await page.getByTestId("message-menu-copy-thread-link").click();
    const clip = await copied(page);
    expect(clip.text).toBe(conversationLink);
    // titled with the conversation's subject
    expect(clip.html).toContain(">Q3 plan &amp; budget</a>");

    await page.getByTestId("action-more").click();
    await blank(page);
    await page.getByTestId("action-copy-link").click();
    expect((await copied(page)).text).toBe(conversationLink);

    await blank(page);
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("backlink");
    await page.getByTestId("palette-copy-link").click();
    expect((await copied(page)).text).toBe(conversationLink);
  });

  await scenario("the list's More ▸: the right-clicked row's, not the open one's; none for several", async () => {
    await page.getByTestId("search-input").fill("");
    await selectThread(page, thread, "link.test");
    const row = page.locator(`[role=listbox] [data-thread-id="${other}"]`);
    await row.click({ button: "right" });
    await menuPath(page, "menu-more");
    await blank(page);
    await page.getByTestId("menu-copy-link").click();
    const clip = await copied(page);
    expect(clip.text).toBe("terno://message/elsewhere%40link.test");
    expect(clip.html).toContain(">Delivery window</a>");
    await expect(page.getByTestId("reader-subject")).toHaveText("Q3 plan & budget");

    await page.locator(`[role=listbox] [data-thread-id="${thread}"]`).click({ modifiers: ["ControlOrMeta"] });
    await row.click({ modifiers: ["ControlOrMeta"] });
    await row.click({ button: "right" });
    await menuPath(page, "menu-more");
    await expect(page.getByTestId("menu-copy-text")).toHaveCount(0);
    await expect(page.getByTestId("menu-copy-link")).toHaveCount(0);
    await page.keyboard.press("Escape");
  });
});

test.describe("in List (Codex code review)", () => {
  test.use({ layout: "list" });
  test("the palette copies the conversation on its page, and offers nothing once back on the list", async ({ app: page, server, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const { thread } = await ingest(server);
    await search(page, 'subject:"Q3 plan"');
    await page.locator(`[data-testid=thread-row][data-thread-id="${thread}"]`).click();
    await expect(page.getByTestId("reader-back")).toBeVisible();
    await blank(page);
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("backlink");
    await page.getByTestId("palette-copy-link").click();
    expect((await copied(page)).text).toBe("terno://message/second%40link.test");

    // back on the list the row stays selected, but no conversation is on screen to copy
    await page.getByTestId("reader-back").click();
    await expect(page.getByTestId("reader-back")).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("backlink");
    await expect(page.getByRole("option").first()).toBeVisible();
    await expect(page.getByTestId("palette-copy-link")).toHaveCount(0);
  });
});
