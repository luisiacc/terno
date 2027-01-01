import type { Page } from "@playwright/test";
import type { IncomingMessage } from "@terno/store";
import { E2E_NOW } from "./constants";
import { menuPath, axeBothModes, expect, scenario, search, stabilize, test, type DevServerFixture } from "./fixtures";

async function ingestCode(server: DevServerFixture, o: { id: string; subject: string; ageMs: number; code?: string; text?: string }): Promise<number> {
  const [account] = await server.backend.store.accounts.list();
  // the page's clock is frozen at E2E_NOW
  const now = E2E_NOW;
  const text = o.text ?? `Use this code to finish signing in: ${o.code ?? "048291"}\n\nIt expires in 10 minutes. If you didn’t ask for it, ignore this email.`;
  const incoming: IncomingMessage = {
    accountId: account!.id, providerMsgId: o.id, providerThreadId: null, rfcMessageId: `${o.id}@acme.test`, inReplyTo: null, references: [],
    from: { name: "Acme", email: "no-reply@acme.test" }, replyTo: [], to: [{ name: "Me", email: account!.email }], cc: [], bcc: [],
    subject: o.subject, date: now - o.ageMs, snippet: text.replace(/\s+/g, " "), bodyText: text, bodyHtml: null, bodyState: "full", listId: null,
    isRead: false, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 1000,
  };
  const { touched } = await server.backend.store.sync.ingest([incoming], { applyFilters: false, now, classifier: null });
  return touched[0]!;
}

const rowOf = (page: Page, id: number) => page.locator(`[data-testid=thread-row][data-thread-id="${id}"]`);

test("a fresh verification code copies from its row", { tag: "@variant" }, async ({ app: page, server, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const id = await ingestCode(server, { id: "code", subject: "Your Acme sign-in code", ageMs: 5 * 60_000 });
  // a second one, open: a chip on a plain row and on the selected one
  const other = await ingestCode(server, { id: "code-open", subject: "Your Acme backup code", ageMs: 20 * 60_000, code: "731406" });
  // plan 261: the code far past what the row's preview holds, under a subject that names none
  const deep = await ingestCode(server, { id: "code-deep", subject: "Action required: Verify your email address", ageMs: 30 * 60_000, text: `Acme\n\nWe need to verify your email address.\n\n${"You are receiving this email because you are signing up for the program. ".repeat(4)}\n\nPlease verify your email address by entering this code: 391372\n\nYour code will expire after 10 minutes.` });
  await page.reload();
  await page.locator("[data-ready]").waitFor();
  await search(page, "Acme code");
  const row = rowOf(page, id);
  await rowOf(page, other).click();
  await expect(rowOf(page, other)).toHaveAttribute("data-cursor", "true");
  const chip = row.getByTestId("row-code");
  await expect(chip).toHaveAttribute("data-code", "048291");
  // the outlined label underneath and the accent's over it
  await expect(chip).toHaveText("048291048291");
  await expect(rowOf(page, other).getByTestId("row-code")).toHaveAttribute("data-code", "731406");
  await expect(rowOf(page, deep).getByTestId("row-code")).toHaveAttribute("data-code", "391372");
  // screen readers hear it in the row
  await expect(row).toContainText("Verification code 048291");
  await stabilize(page);
  await axeBothModes(page, "[data-testid=thread-list]");
  // the open one's, in its header on the account's line: a named button, outlined from the start
  const header = page.getByTestId("reader-code");
  await expect(header).toHaveAccessibleName("Copy verification code 731406");
  await expect(header).toHaveText("731406");
  await expect(header.locator(".code-chip-fill")).toHaveCount(0);
  const [mark, button] = [(await page.getByTestId("reader-account").boundingBox())!, (await header.boundingBox())!];
  expect(button.x).toBeGreaterThan(mark.x + mark.width);
  expect(Math.abs(button.y + button.height / 2 - (mark.y + mark.height / 2))).toBeLessThanOrEqual(1);
  await axeBothModes(page, "[data-testid=thread-chips]");

  await expect(row).toHaveAttribute("data-unread", "true");
  await chip.click();
  await page.mouse.move(0, 0);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("048291");
  await expect(chip).toHaveAttribute("data-copied", "true");
  // a copied code has been read
  await expect(row).not.toHaveAttribute("data-unread", "true");
  // copying doesn't open the thread
  await expect(rowOf(page, other)).toHaveAttribute("data-cursor", "true");
  await expect(row).not.toHaveAttribute("data-cursor", "true");

  // five seconds later: the copy icon is back and the chip is outlined (on the page's clock; at once, or a slower timer would pass in real time)
  await page.clock.fastForward(4_500);
  await expect(chip).toHaveAttribute("data-copied", "true");
  await page.clock.fastForward(500);
  await expect(chip).not.toHaveAttribute("data-copied", "true", { timeout: 600 });
  await expect(chip).toHaveAttribute("data-used", "true");
  // the accent has shrunk away: the outline is all that shows
  expect(await chip.evaluate((el) => getComputedStyle(el).backgroundColor)).toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
  await expect(chip.locator(".code-chip-fill")).toBeHidden();
  await axeBothModes(page, "[data-testid=thread-list]");
});

test("a code: from the menu, under a drag, too old", async ({ app: page, server, context }) => {
  await scenario("the thread menu copies the code too (the keyboard's way)", async () => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const id = await ingestCode(server, { id: "code-menu", subject: "Your Acme menu code", ageMs: 60_000 });
    // another one open, so the reader's dwell can't be what reads it
    const open = await ingestCode(server, { id: "code-menu-open", subject: "Your Acme menu login code", ageMs: 2 * 60_000, code: "731406" });
    await search(page, "Acme menu");
    const row = rowOf(page, id);
    await rowOf(page, open).click();
    await expect(rowOf(page, open)).toHaveAttribute("data-cursor", "true");
    await row.click({ button: "right" });
    await menuPath(page, "menu-more");
    await expect(page.getByTestId("menu-copy-code")).toHaveText("Copy verification code 048291");
    await expect(row).toHaveAttribute("data-unread", "true");
    await page.getByTestId("menu-copy-code").click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("048291");
    await expect(row.getByTestId("row-code")).toHaveAttribute("data-copied", "true");
    await expect(row).not.toHaveAttribute("data-unread", "true");
  });
  await scenario("the open conversation's header copies it with the keyboard, and the row shows the same check", async () => {
    const row = rowOf(page, await ingestCode(server, { id: "code-header", subject: "Your Acme header code", ageMs: 60_000, code: "604417" }));
    await search(page, '"Acme header code"');
    await row.click();
    const button = page.getByTestId("reader-code");
    await button.focus();
    await page.keyboard.press("Enter");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("604417");
    await expect(button).toHaveAccessibleName("Copied 604417");
    await expect(row.getByTestId("row-code")).toHaveAttribute("data-copied", "true");
  });
  await scenario("dragging from the chip doesn't drag the row", async () => {
    const id = await ingestCode(server, { id: "code-drag", subject: "Your Acme drag code", ageMs: 60_000 });
    await search(page, '"Acme drag code"');
    const box = (await rowOf(page, id).getByTestId("row-code").boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x - 200, box.y + 40, { steps: 8 });
    await expect(page.getByTestId("drag-ghost")).toBeHidden();
    await page.mouse.up();
  });
  await scenario("a code older than two hours is not offered", async () => {
    const id = await ingestCode(server, { id: "code-old", subject: "Your old Acme code", ageMs: 3 * 3_600_000 });
    await search(page, '"old Acme code"');
    await expect(rowOf(page, id)).toBeVisible();
    await expect(rowOf(page, id).getByTestId("row-code")).toHaveCount(0);
    await rowOf(page, id).click();
    await expect(page.getByTestId("reader-subject")).toHaveText("Your old Acme code");
    await expect(page.getByTestId("reader-code")).toHaveCount(0);
  });
});

test.describe("the full-width list", () => {
  test.use({ layout: "list" });
  test("the code starts the preview, after the subject; the sender reads whole, beside an open one too", async ({ app: page, server }) => {
    const id = await ingestCode(server, { id: "code-wide", subject: "Your Acme wide code", ageMs: 60_000 });
    await search(page, '"Acme wide code"');
    const row = rowOf(page, id);
    const at = async (part: string) => (await row.getByTestId(part).boundingBox())!;
    const inOrder = async () => {
      const [from, subject, chip] = [await at("row-from"), await at("row-subject"), await at("row-code")];
      expect(from.x + from.width).toBeLessThan(subject.x);
      expect(subject.x + subject.width).toBeLessThan(chip.x);
      expect(await row.getByTestId("row-from").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      return chip;
    };
    const chip = await inOrder();
    expect(chip.x + chip.width).toBeLessThan((await at("row-snippet")).x);
    await row.getByTestId("row-subject").click();
    await expect(page.getByTestId("list-page")).toBeVisible();
    await expect(row.getByTestId("row-code").locator("[data-code-digits]").first()).toBeVisible();
    await expect(page.getByTestId("reader-code")).toHaveText("048291");
    const beside = await inOrder();
    expect(beside.x + beside.width).toBeLessThan((await at("row-snippet")).x);
    // the narrowest: its copy button alone, clear of the date
    await page.getByTestId("pane-handle-list").focus();
    await page.keyboard.press("Home");
    await expect.poll(async () => (await at("row-code")).width).toBeLessThan(30);
    const narrow = await inOrder();
    expect((await at("row-subject")).width).toBeGreaterThan(25);
    expect(narrow.x + narrow.width).toBeLessThanOrEqual((await at("row-date")).x);
  });
});
