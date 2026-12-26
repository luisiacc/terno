/**
 * Plan 115: a draft pinned at the reading area's bottom right stays there
 * while other conversations are read; the reader's end scrolls clear of it;
 * unpinning puts it back where it lives (inline on its conversation, or saved
 * away with a snack to open it).
 */
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, focusList, openRow, rows, selectedRow, selectThread, test, fresh, scenario } from "./fixtures";
import { sqlDb } from "../../backend-dev/src/server";

const card = (page: Page) => page.getByTestId("pinned-draft");
const cardBody = (page: Page) => card(page).getByTestId("compose-body");
const toast = (page: Page, text: string) => page.locator("[data-testid=snack]").filter({ hasText: text });

/** Opens a reply on row `index`, types `text`, pins it. */
async function pinReply(page: Page, index: number, text: string): Promise<string> {
  const id = await openRow(page, index);
  await focusList(page);
  await page.keyboard.press("r");
  const body = page.getByTestId("reader").getByTestId("compose-body");
  await expect(body).toBeFocused();
  await page.keyboard.type(text);
  await page.getByTestId("reader").getByTestId("compose-pin").click();
  await expect(card(page)).toBeVisible();
  await expect(cardBody(page)).toBeFocused();
  return id;
}

/** The reader scrolled to its end: the conversation's foot (the reply bar) is above the card. */
async function footClearsCard(page: Page): Promise<void> {
  await page.locator("[data-reader-scroller]").evaluate((el) => (el.scrollTop = el.scrollHeight));
  const slot = await page.getByTestId("reader").getByTestId("draft-slot").boundingBox();
  const pinned = await card(page).boundingBox();
  expect(slot && pinned).toBeTruthy();
  expect(slot!.y + slot!.height).toBeLessThanOrEqual(pinned!.y);
}

/** Plan 130: a tall pinned card over the foot of a short window: the new message's own foot stays reachable, above it. */
async function newMessageUnderTallPin(page: Page, opener: () => Promise<unknown>): Promise<void> {
  await page.setViewportSize({ width: 980, height: 600 });
  await rows(page).nth(1).click();
  await focusList(page);
  await page.keyboard.press("r");
  await expect(page.getByTestId("reader").getByTestId("compose-body")).toBeFocused();
  await page.getByTestId("reader").getByTestId("compose-pin").click();
  await expect(cardBody(page)).toBeFocused();
  await page.keyboard.type(Array.from({ length: 30 }, (_, i) => `línea ${i}`).join("\n"));
  await page.keyboard.press("Escape");
  await opener();
  await focusList(page);
  await page.keyboard.press("c");
  const composer = page.locator("[data-testid=composer][data-mode=new]");
  await expect(composer.getByTestId("compose-to")).toBeFocused();
  const send = composer.getByTestId("compose-send"), discard = composer.getByTestId("compose-discard");
  await discard.scrollIntoViewIfNeeded();
  const pinned = (await card(page).boundingBox())!;
  for (const control of [send, discard]) {
    const b = (await control.boundingBox())!;
    expect(b.y + b.height).toBeLessThanOrEqual(pinned.y);
  }
  await page.keyboard.press("Escape");
  await expect(composer).toHaveCount(0);
  await expect(card(page)).toBeVisible();
}

test.describe("a pinned draft", () => {
  test("pinned reply: stays while reading, unpinned here or elsewhere, discarded with undo, a new one's own form, axe", async ({ app: page, server }) => {
    await scenario("stays while other conversations are read; its own shows it pinned; r there goes to the card", async () => {
      const first = await pinReply(page, 1, "Pinned while I look something up");
      // its conversation keeps a quiet line in its place, no second editor
      await expect(page.getByTestId("reader").getByTestId("draft-pinned")).toBeVisible();
      await expect(page.getByTestId("reader").getByTestId("composer")).toHaveCount(0);
      // Esc leaves the card, which stays; j reads on
      await page.keyboard.press("Escape");
      await expect(cardBody(page)).not.toBeFocused();
      await page.keyboard.press("j");
      await expect(page.locator("[data-testid=thread-row][data-cursor]")).not.toHaveAttribute("data-thread-id", first);
      await expect(card(page)).toBeVisible();
      await expect(cardBody(page)).toContainText("Pinned while I look something up");
      // a long conversation: its end scrolls clear of the card
      await openRow(page, 0);
      await expect(card(page)).toBeVisible();
      await footClearsCard(page);
      // the drafts row counts it too (plan 175), and choosing it there goes to the card
      const pinnedItem = page.locator(`[data-testid=strip-item][data-key="${await card(page).getAttribute("data-draft-key")}"]`);
      await expect(pinnedItem).toHaveCount(1);
      await pinnedItem.click();
      await expect(cardBody(page)).toBeFocused();
      // back on its conversation, r goes to the card instead of opening another reply
      await openRow(page, 1);
      await focusList(page);
      await page.keyboard.press("r");
      await expect(cardBody(page)).toBeFocused();
      await expect(page.getByTestId("reader").getByTestId("composer")).toHaveCount(0);
    });
    await scenario("unpinned on its conversation, it drops back inline, open, focused, with its text", async () => {
      await fresh(page);
      await pinReply(page, 1, "Back where it was");
      // pinned reads without a hover: its pin is pressed (plan 158)
      await expect(card(page).getByTestId("compose-unpin")).toHaveAttribute("aria-pressed", "true");
      await card(page).getByTestId("compose-unpin").click();
      await expect(card(page)).toHaveCount(0);
      const inline = page.getByTestId("reader").getByTestId("compose-body");
      await expect(inline).toBeFocused();
      await expect(inline).toContainText("Back where it was");
    });
    await scenario("unpinned elsewhere, written work is saved into its conversation and the snack opens it", async () => {
      await fresh(page);
      const id = await pinReply(page, 1, "Saved away");
      await openRow(page, 2);
      await card(page).getByTestId("compose-unpin").click();
      await expect(card(page)).toHaveCount(0);
      await expect(toast(page, "Draft saved")).toBeVisible();
      await toast(page, "Draft saved").getByRole("button", { name: "Open saved draft" }).click();
      await expect(page.locator("[data-testid=thread-row][data-cursor]")).toHaveAttribute("data-thread-id", id);
      const inline = page.getByTestId("reader").getByTestId("compose-body");
      await expect(inline).toContainText("Saved away");
    });
    await scenario("discard from the card; undo pins it back", async () => {
      await fresh(page);
      await pinReply(page, 1, "Not lost");
      await card(page).getByTestId("compose-discard").click();
      await expect(card(page)).toHaveCount(0);
      await toast(page, "Draft discarded").getByRole("button", { name: "Undo discard draft" }).click();
      await expect(card(page)).toBeVisible();
      await expect(cardBody(page)).toContainText("Not lost");
    });
    await scenario("another draft pinned starts with its own form, not the last one's (Codex code review 1)", async () => {
      await fresh(page);
      await pinReply(page, 1, "First");
      // the first draft's Cc row, revealed in the card
      await card(page).getByTestId("compose-show-cc").click();
      await expect(card(page).getByTestId("compose-cc")).toBeVisible();
      await pinReply(page, 2, "Second");
      await expect(cardBody(page)).toContainText("Second");
      await expect(card(page).getByTestId("compose-cc")).toHaveCount(0);
      await expect(card(page).getByTestId("compose-show-cc")).toBeVisible();
    });
    await scenario("the card is axe-clean in light and dark", async () => {
      await fresh(page);
      await pinReply(page, 1, "Accessible");
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        const results = await new AxeBuilder({ page }).setLegacyMode().include("[data-testid=pinned-draft]").analyze();
        expect(results.violations).toEqual([]);
      }
    });
    await scenario("plan 353: the pinned reply offers to Cc the people it leaves out, over another conversation too; Undo takes them out", async () => {
      await fresh(page);
      const row = sqlDb(server.backend.store).get<{ thread_id: number; subject: string }>(
        `SELECT m.thread_id, t.subject FROM messages m JOIN threads t ON t.id = m.thread_id
         WHERE t.in_inbox = 1 AND m.is_sent = 0 AND json_array_length(m.to_json) >= 3
           AND m.id = (SELECT id FROM messages WHERE thread_id = m.thread_id AND is_sent = 0 ORDER BY date DESC, id DESC LIMIT 1)
         ORDER BY t.last_date DESC LIMIT 1`,
      )!;
      await selectThread(page, row.thread_id, `in:inbox subject:"${row.subject}"`);
      await page.keyboard.press("r");
      await page.getByTestId("reader").getByTestId("compose-body").focus();
      await page.keyboard.type("Pinned");
      await page.getByTestId("reader").getByTestId("compose-pin").click();
      const offer = card(page).getByTestId("compose-cc-others");
      await expect(offer).toHaveText(/^Add .+ to Cc$/);
      // the card stays over another conversation, and so does its offer
      const other = sqlDb(server.backend.store).get<{ id: number; subject: string }>(`SELECT id, subject FROM threads WHERE in_inbox = 1 AND id != ? ORDER BY last_date DESC LIMIT 1`, row.thread_id)!;
      await selectThread(page, other.id, `in:inbox subject:"${other.subject}"`);
      await expect(offer).toBeVisible();
      await offer.click();
      await expect(card(page).getByTestId("composer")).toHaveAttribute("data-mode", "reply");
      await expect(cardBody(page)).toBeFocused();
      await expect(cardBody(page)).toContainText("Pinned");
      await expect(card(page).getByTestId("compose-cc-field").getByTestId("recipient-chip").first()).toBeVisible();
      await expect(offer).toHaveCount(0);
      await toast(page, "Added to Cc").getByTestId("snack-action").click();
      await expect(offer).toBeVisible();
      await expect(card(page).getByTestId("compose-cc-field")).toHaveCount(0);
    });
  });

  test("plan 130: a new message's foot clears a tall pinned card, in a short window", async ({ app: page }) => {
    await newMessageUnderTallPin(page, async () => {});
  });

  test("a new message pinned and from the palette; a tall card in a short window", async ({ app: page }) => {
    await scenario("a new message pinned stays while conversations are opened, and sends from the card", async () => {
      await focusList(page);
      await page.keyboard.press("c");
      await expect(page.getByTestId("composer")).toHaveAttribute("data-mode", "new");
      await page.getByTestId("compose-to").fill("ana@example.com");
      await page.getByTestId("compose-to").press("Enter");
      await page.getByTestId("compose-pin").click();
      await expect(card(page)).toBeVisible();
      await openRow(page, 0);
      await openRow(page, 2);
      await expect(card(page)).toBeVisible();
      await cardBody(page).click();
      await page.keyboard.type("Sent from the corner");
      await page.keyboard.press("Meta+Enter");
      await expect(card(page)).toHaveCount(0);
      await expect(toast(page, "Message sent")).toBeVisible();
    });
    await scenario("Pin draft and Unpin draft from the palette", async () => {
      await fresh(page);
      await openRow(page, 1);
      await focusList(page);
      await page.keyboard.press("r");
      await expect(page.getByTestId("reader").getByTestId("compose-body")).toBeFocused();
      await page.keyboard.type("Via the palette");
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByTestId("palette-draft-pin").click();
      await expect(card(page)).toBeVisible();
      await expect(cardBody(page)).toBeFocused();
      await page.keyboard.press("ControlOrMeta+k");
      await expect(page.getByTestId("palette-draft-pin")).toHaveCount(0);
      await page.getByTestId("palette-draft-unpin").click();
      await expect(card(page)).toHaveCount(0);
      await expect(page.getByTestId("reader").getByTestId("compose-body")).toContainText("Via the palette");
    });
  });

});

test.describe("a pinned draft in the List layout", () => {
  test.use({ layout: "list" });

  test("plan 130: a new message's foot clears a tall pinned card, in a short window", async ({ app: page }) => {
    await newMessageUnderTallPin(page, () => page.getByTestId("reader").getByRole("button", { name: /back/i }).first().click());
  });

  test("stays over the list and the conversations opened from it; their end scrolls clear of it", async ({ app: page }) => {
    await rows(page).nth(1).click();
    await focusList(page);
    await page.keyboard.press("r");
    await page.keyboard.type("From the list layout");
    await page.getByTestId("reader").getByTestId("compose-pin").click();
    await expect(card(page)).toBeVisible();
    await page.keyboard.press("Escape");
    // back to the list: the card stays
    await page.getByTestId("reader").getByRole("button", { name: /back/i }).first().click();
    await expect(card(page)).toBeVisible();
    await rows(page).nth(0).click();
    await expect(page.getByTestId("reader-subject")).toBeVisible();
    await footClearsCard(page);
    await expect(cardBody(page)).toContainText("From the list layout");
  });

  test("plan 158: a conversation opened under the card moves the dock onto its column: a snack there stands clear of the card", async ({ app: page }) => {
    await rows(page).nth(1).click();
    await focusList(page);
    await page.keyboard.press("r");
    await page.keyboard.type("Beside the dock");
    await page.getByTestId("reader").getByTestId("compose-pin").click();
    await page.keyboard.press("Escape");
    await page.getByTestId("reader").getByRole("button", { name: /back/i }).first().click();
    await expect(card(page)).toBeVisible();
    await rows(page).nth(0).click();
    await expect(page.getByTestId("reader-subject")).toBeVisible();
    await focusList(page);
    await page.keyboard.press("l");
    await page.locator("[data-testid^=pick-category-]").first().click();
    const snack = page.getByTestId("snack");
    await expect(snack).toBeVisible();
    await page.mouse.move(0, 0);
    await expect.poll(async () => {
      const [a, b] = [(await snack.boundingBox())!, (await card(page).boundingBox())!];
      const apart = a.x + a.width <= b.x || b.y + b.height <= a.y;
      return apart;
    }).toBe(true);
  });

  test("plan 573: List's selection bar under the card: the card stands on it, and on a toast that stands on the bar; it comes back down after", async ({ app: page }) => {
    await rows(page).nth(0).click();
    await focusList(page);
    await page.keyboard.press("r");
    await page.keyboard.type("Va");
    await page.getByTestId("reader").getByTestId("compose-pin").click();
    await expect(card(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByTestId("reader").getByRole("button", { name: /back/i }).first().click();
    await expect(page.getByTestId("list-page")).toHaveCount(0);
    const box = async (id: string) => (await page.getByTestId(id).boundingBox())!;
    const rest = await box("pinned-draft");
    // the cursor on the row just over the card: checking another by the pointer scrolls nothing, though the card then rises
    // onto the bar and over it (Codex code review #4)
    const list = page.locator("[data-testid=thread-list] [role=listbox]");
    await focusList(page);
    const under = await rows(page).evaluateAll((els, top) => els.filter((e) => e.getBoundingClientRect().bottom <= top).length, rest.y);
    const last = await rows(page).nth(under - 1).getAttribute("aria-posinset");
    while ((await selectedRow(page).getAttribute("aria-posinset")) !== last) await page.keyboard.press("j");
    await list.evaluate((el) => (el.scrollTop = 0));
    await rows(page).nth(1).click({ modifiers: ["ControlOrMeta"] });
    await expect(page.getByTestId("selection-dock")).toBeVisible();
    await expect.poll(async () => (await box("pinned-draft")).y).toBeLessThan(rest.y);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    expect(await list.evaluate((el) => el.scrollTop)).toBe(0);
    // later, with the bar still up, a card that grows over the cursor's row does bring it back into view
    await page.waitForTimeout(700);
    await card(page).evaluate((el) => (el.style.minHeight = `${el.getBoundingClientRect().height + 40}px`));
    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await card(page).evaluate((el) => (el.style.minHeight = ""));
    await list.evaluate((el) => (el.scrollTop = 0));
    const clear = async () => { const [draft, bar] = [await box("pinned-draft"), await box("selection-dock")]; return bar.y - (draft.y + draft.height); };
    await expect.poll(clear).toBeCloseTo(12, 0);
    // in a narrower window a toast meets the card too: bar, toast, card, none over another
    await page.setViewportSize({ width: 1000, height: 800 });
    await page.keyboard.press("e");
    const toastCard = page.locator("[data-snack-card][data-state=open]");
    await expect(toastCard).toBeVisible();
    await rows(page).nth(1).click({ modifiers: ["ControlOrMeta"] });
    await expect(page.getByTestId("selection-dock")).toBeVisible();
    await expect.poll(async () => {
      const [draft, over, bar] = [await box("pinned-draft"), (await toastCard.boundingBox())!, await box("selection-dock")];
      return draft.y + draft.height < over.y && over.y + over.height < bar.y;
    }).toBe(true);
    await page.getByTestId("snack-close").click();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.keyboard.press("Escape");
    await expect.poll(async () => (await box("pinned-draft")).y).toBe(rest.y);
  });

  test("plan 158: in a narrow window the card stands on the dock and on the drafts strip under it (Codex review)", async ({ app: page }) => {
    await page.setViewportSize({ width: 1100, height: 760 });
    // a draft parked in the strip
    await focusList(page);
    await page.keyboard.press("c");
    await page.getByTestId("compose-subject").fill("Parked in the strip");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("drafts-strip")).toBeVisible();
    await page.getByTestId("reader").getByRole("button", { name: /back/i }).first().click().catch(() => {});
    // a reply pinned, back on the list
    await rows(page).nth(1).click();
    await focusList(page);
    await page.keyboard.press("r");
    await page.keyboard.type("Pinned over the strip");
    await page.getByTestId("reader").getByTestId("compose-pin").click();
    await page.keyboard.press("Escape");
    await page.getByTestId("reader").getByRole("button", { name: /back/i }).first().click();
    await expect(page.getByTestId("drafts-strip")).toBeVisible();
    // a snack over the list
    await rows(page).nth(3).dispatchEvent("mousedown");
    await focusList(page);
    await page.keyboard.press("e");
    const snack = page.getByTestId("snack");
    await expect(snack).toContainText("Archived");
    await page.mouse.move(0, 0);
    await expect.poll(async () => {
      const [a, b] = [(await snack.boundingBox())!, (await card(page).boundingBox())!];
      return a.x + a.width <= b.x || b.y + b.height <= a.y;
    }).toBe(true);
  });

  test("Esc in the card over a new message goes to that message, not the hidden list (Codex code review 3)", async ({ app: page }) => {
    await rows(page).nth(1).click();
    await focusList(page);
    await page.keyboard.press("r");
    await page.keyboard.type("Pinned first");
    await page.getByTestId("reader").getByTestId("compose-pin").click();
    await page.keyboard.press("Escape");
    await page.getByTestId("reader").getByRole("button", { name: /back/i }).first().click();
    await focusList(page);
    await page.keyboard.press("c");
    await expect(page.getByTestId("list-page")).toHaveAttribute("data-page", "compose");
    await cardBody(page).click();
    await page.keyboard.press("Escape");
    await expect(cardBody(page)).not.toBeFocused();
    await expect(page.getByTestId("list-page").getByTestId("compose-to")).toBeFocused();
  });
});

test("plan 158: another draft pinned, a long reply keeps Send and the line being typed above the card", async ({ app: page }) => {
  await openRow(page, 0);
  await focusList(page);
  await page.keyboard.press("r");
  await page.getByTestId("compose-body").pressSequentially("Fijado");
  await page.getByTestId("compose-pin").click();
  await openRow(page, 1);
  await focusList(page);
  await page.keyboard.press("r");
  const body = page.getByTestId("reader").getByTestId("compose-body");
  await expect(body).toBeFocused();
  for (let i = 0; i < 40; i++) { await page.keyboard.type(`línea ${i}`); await page.keyboard.press("Enter"); }
  const card = (await page.getByTestId("pinned-draft").boundingBox())!;
  const foot = (await page.getByTestId("reader").locator("[data-draft-foot]").boundingBox())!;
  const caret = await page.evaluate(() => { const node = getSelection()!.anchorNode!; return (node.nodeType === 1 ? node as Element : node.parentElement!).getBoundingClientRect().bottom; });
  expect(foot.y + foot.height).toBeLessThanOrEqual(card.y);
  expect(caret).toBeLessThanOrEqual(foot.y);
});
