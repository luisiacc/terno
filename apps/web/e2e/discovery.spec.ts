/**
 * Plan 331: finding what you can't see. The quiet places that name Ask and the palette (the empty reader, search's last
 * row, ⌘⇧K's answer, the shortcuts sheet), the key after the mouse, and the tips at their moments under one set of rules.
 * DISCOVERY_SHOTS=<dir> also saves each place in light and dark.
 */
import type { Locator, Page } from "@playwright/test";
import type { SettingsPatch } from "@terno/core/rpc";
import { expect, fresh, focusList, openRow, rows, scenario, searchBox, test, type DevServerFixture } from "./fixtures";
import { sqlDb } from "../../backend-dev/src/server";

test.use({ backendOptions: { network: true } });

const dev = { clientId: "setup", origin: "dev" as const };
const SHOTS = process.env.DISCOVERY_SHOTS;

async function settingUp(page: Page, server: DevServerFixture, patch: SettingsPatch) {
  await server.backend.server.invoke("settings.update", patch, dev);
  await fresh(page);
}

/** Light and dark of what's on screen (or of one part of it), when asked for. */
async function shots(page: Page, name: string, part?: Locator) {
  if (!SHOTS) return;
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expect(page.locator("html")).toHaveClass(scheme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/);
    // (no motion to wait out: Playwright's screenshots wait for animations)
    await (part ?? page).screenshot({ path: `${SHOTS}/${name}-${scheme}.png`, animations: "disabled" });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

/**
 * Nothing open: the reader's empty state, as a new mailbox, an empty view or Inbox Zero shows it (a list with rows opens
 * its first): an empty category's view.
 */
async function noneOpen(page: Page, server: DevServerFixture) {
  const name = "Nada aún";
  const id = sqlDb(server.backend.store).get<{ id: number }>("SELECT id FROM categories WHERE name = ?", name)?.id ?? (await server.backend.server.invoke("categories.create", { name, showInInbox: false }, dev)).id;
  await page.getByTestId(`nav-category-${id}`).click();
  await expect(page.getByTestId("reader-empty")).toBeVisible();
}

const categoryId = (server: DevServerFixture, name: string): number => sqlDb(server.backend.store).get<{ id: number }>("SELECT id FROM categories WHERE name = ?", name)!.id;
/** a new day for the tips (one a day): what the next scenario shows isn't held back by the last one's */
const newDay = (page: Page) => page.evaluate(() => localStorage.removeItem("terno:tips-last"));

test.describe("the quiet places (plan 331)", () => {
  test("the empty reader, search's Ask row, ⌘⇧K's answer and the shortcuts sheet name what has no button", async ({ app: page, server }) => {
    await scenario("without AI: the empty reader's six keys, no Ask anywhere; ⌘⇧K says what Ask needs and leads to Settings → AI", async () => {
      await settingUp(page, server, { ai: { provider: "none" } });
      await noneOpen(page, server);
      await expect(page.getByTestId("reader-empty-key-commands")).toContainText("Commands");
      await expect(page.getByTestId("reader-empty-key-ask")).toHaveCount(0);
      await (await searchBox(page)).focus();
      await expect(page.getByTestId("search-help-panel")).toBeVisible();
      await expect(page.getByTestId("search-help-ask")).toHaveCount(0);
      await focusList(page);
      await page.keyboard.press("ControlOrMeta+Shift+k");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByTestId("snack-message")).toHaveText("Ask needs an AI. Choose one in Settings → AI.");
      await shots(page, "ask-unavailable-snack");
      // pressed again: the same snack, not two
      await page.keyboard.press("ControlOrMeta+Shift+k");
      await expect(page.getByTestId("snack-message")).toHaveCount(1);
      await expect(page.getByTestId("snack-action")).toHaveText("Open Settings");
      await page.getByTestId("snack-action").click();
      await expect(page.getByTestId("ai-tab")).toBeVisible();
      await page.keyboard.press("Escape");
    });

    await scenario("with AI: the empty reader names Ask and snippets", async () => {
      await settingUp(page, server, { ai: { provider: "fake", model: "demo" } });
      await noneOpen(page, server);
      await expect(page.getByTestId("reader-empty-key-ask")).toContainText("Ask your mail");
      await expect(page.getByTestId("reader-empty-key-snippets")).toContainText("Snippets");
      await shots(page, "empty-reader", page.getByTestId("reader-empty"));
    });

    await scenario("search's empty panel ends with Ask (and the three new operators); it opens Ask as ⌘⇧K does", async () => {
      await page.getByTestId("nav-inbox").click();
      const box = await searchBox(page);
      await box.focus();
      const panel = page.getByTestId("search-help-panel");
      await expect(panel).toBeVisible();
      for (const text of ["to:ana", "category:receipts", "-word"]) await expect(panel).toContainText(text);
      await expect(page.getByTestId("search-help-ask")).toContainText("Ask a question about your mail");
      await shots(page, "search-panel");
      // the arrows reach it, last; Enter opens Ask, and Esc gives the keys back to the field (Codex code review #4)
      await page.keyboard.press("Tab");
      await page.keyboard.press("End");
      await expect(page.getByTestId("search-help-ask")).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("dialog", { name: "Ask your mail" })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByTestId("search-input")).toBeFocused();
    });

    await scenario("a search that found nothing hands its words to Ask, waiting for Enter: nothing is asked by opening it", async () => {
      // every request the page makes (a fresh page: its socket is new), to see that opening Ask asks nothing (Codex code review #15)
      const sent: string[] = [];
      page.on("websocket", (ws) => ws.on("framesent", (f) => void sent.push(String(f.payload))));
      await fresh(page);
      const box = await searchBox(page);
      await box.fill("zzqx unheardof");
      await expect(page.getByTestId("list-empty")).toBeVisible();
      const row = page.getByTestId("list-empty").getByTestId("search-help-ask");
      await expect(row).toHaveText(/Ask your mail: “zzqx unheardof”/);
      await shots(page, "search-nothing-found", page.getByTestId("list-empty"));
      await row.click();
      await expect(page.getByTestId("palette-input")).toHaveValue("zzqx unheardof");
      await expect(page.getByTestId("ask-turn")).toHaveCount(0);
      await shots(page, "ask-prefilled");
      // (Esc steps back: the words first, then Ask)
      for (let i = 0; i < 3 && (await page.getByRole("dialog").count()) > 0; i++) await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      expect(sqlDb(server.backend.store).get<{ n: number }>("SELECT count(*) AS n FROM ai_conversations")?.n ?? 0).toBe(0);
      expect(sent.filter((f) => f.includes('"ai.ask"'))).toEqual([]);
      // (the socket was heard: the search's own requests went through it)
      expect(sent.some((f) => f.includes('"t":"req"'))).toBe(true);
      // words longer than a question Ask takes aren't offered to it (Codex code review #12)
      await box.fill(`zzqx ${"palabra ".repeat(130)}`);
      await expect(page.getByTestId("list-empty")).toBeVisible();
      await expect(page.getByTestId("list-empty").getByTestId("search-help-ask")).toHaveCount(0);
      await box.fill("");
    });

    await scenario("the shortcuts sheet lists y / n on a suggestion and ⌘⇧Enter", async () => {
      await focusList(page);
      await page.keyboard.press("?");
      const sheet = page.getByTestId("shortcuts-dialog");
      await expect(sheet.getByTestId("shortcut-suggestion.accept")).toContainText("Accept a category suggestion");
      await expect(sheet.getByTestId("shortcut-suggestion.reject")).toContainText("Turn down a category suggestion");
      await expect(sheet.getByTestId("shortcut-keys-shortcuts.sendLater")).toContainText("Send later");
      await sheet.getByTestId("shortcut-suggestion.accept").scrollIntoViewIfNeeded();
      await shots(page, "shortcuts-sheet", sheet);
      await page.keyboard.press("Escape");
    });
  });
});

test.describe("hints at their moments (plan 331)", () => {
  // these hints are seen already (or Tips off) in every other spec (fixtures)
  test.use({ tips: true });

  test("the key after the mouse: on the third click, once, never to someone who uses the key; Tips off says nothing", async ({ app: page }) => {
    const nudge = page.getByTestId("shortcut-nudge");
    await scenario("three clicks on Star name S under it; a key closes it; it doesn't come again", async () => {
      await openRow(page, 0);
      const star = page.getByTestId("action-star");
      await star.click();
      await star.click();
      await expect(nudge).toHaveCount(0);
      await star.click();
      await expect(nudge).toBeVisible();
      await expect(nudge).toContainText("Next time, press");
      await expect(nudge.locator("[data-slot=kbd]")).toHaveText("S");
      // under the button, never focused
      const b = (await star.boundingBox())!;
      const n = (await nudge.boundingBox())!;
      expect(n.y).toBeGreaterThan(b.y + b.height - 1);
      expect(await nudge.evaluate((el) => el.contains(document.activeElement))).toBe(false);
      await page.mouse.move(0, 0);
      await shots(page, "nudge", page.getByTestId("reader"));
      await page.keyboard.press("Shift");
      await expect(nudge).toHaveCount(0);
      await newDay(page);
      for (let i = 0; i < 3; i++) await star.click();
      await expect(nudge).toHaveCount(0);
    });

    await scenario("someone who pressed e never hears about Archive's key", async () => {
      await newDay(page);
      await openRow(page, 0);
      await focusList(page);
      await page.keyboard.press("e");
      await openRow(page, 0);
      for (let i = 0; i < 3; i++) await page.getByTestId("action-pin").click();
      // (Pin's key is p, not e: the day goes to it)
      await expect(nudge.locator("[data-slot=kbd]")).toHaveText("P");
      await page.keyboard.press("Shift");
      await newDay(page);
      for (let i = 0; i < 3; i++) {
        await openRow(page, 0);
        await page.getByTestId("action-archive").click();
      }
      await expect(nudge).toHaveCount(0);
    });

    await scenario("with Tips off in Settings, nothing", async () => {
      await page.evaluate(() => localStorage.clear());
      await fresh(page);
      await page.getByTestId("open-settings").click();
      await page.getByTestId("tips-row").scrollIntoViewIfNeeded();
      await shots(page, "settings-tips", page.getByRole("dialog"));
      await page.getByTestId("tips-switch").click();
      await expect(page.getByTestId("tips-switch")).toHaveAttribute("aria-checked", "false");
      await page.keyboard.press("Escape");
      await openRow(page, 0);
      for (let i = 0; i < 3; i++) await page.getByTestId("action-star").click();
      await expect(nudge).toHaveCount(0);
    });
  });

  test("the category tips: drag after a third Move to…, the AI's note after mail leaves a category twice; one a day; Show tips again", async ({ app: page, server }) => {
    const viajes = categoryId(server, "Viajes");
    const lecturas = categoryId(server, "Lecturas");
    const facturas = categoryId(server, "Facturas");
    const drag = page.getByTestId("tip-category-drag");
    const note = page.getByTestId("tip-category-ai-note");
    // a row not moved there yet each time (Move to… doesn't offer where it already is alone)
    let next = 0;
    const moveTo = async (category: number) => {
      await openRow(page, next++);
      await focusList(page);
      await page.keyboard.press("v");
      await expect(page.getByTestId("category-picker")).toHaveAttribute("data-mode", "move");
      await page.getByTestId(`pick-category-${category}`).click();
      await expect(page.getByTestId("snackbar-title")).toHaveText(/^Moved /);
    };

    await scenario("Move to… a third time: the tip beside the category, with the drag pictured", async () => {
      await moveTo(viajes);
      await moveTo(viajes);
      await expect(drag).toHaveCount(0);
      await moveTo(viajes);
      await expect(drag).toBeVisible();
      await expect(drag.getByRole("heading")).toHaveText("Drag mail onto Viajes");
      await expect(drag).toContainText("drag conversations from the list onto Viajes");
      const row = (await page.getByTestId(`nav-category-${viajes}`).boundingBox())!;
      const box = (await drag.boundingBox())!;
      expect(box.x).toBeGreaterThan(row.x + row.width);
      await shots(page, "tip-drag");
      await page.getByTestId("tip-done").click();
      await expect(drag).toHaveCount(0);
    });

    await scenario("mail out of a category twice, with the AI filing: its note, beside that category; not the same day as another", async () => {
      await settingUp(page, server, { ai: { provider: "fake", model: "demo" }, autoCategorize: "auto", aiCategorize: true });
      const out = async () => {
        const id = Number(await page.locator(`[data-testid=thread-row]`).first().getAttribute("data-thread-id"));
        await server.backend.server.invoke("categories.addThreads", { categoryId: lecturas, threadIds: [id], source: "picker" }, dev);
        await openRow(page, 0);
        await expect(rows(page).first().locator("[data-cat-dot]")).not.toHaveCount(0);
        await focusList(page);
        await page.keyboard.press("l");
        await expect(page.getByTestId("category-picker")).toHaveAttribute("data-mode", "toggle");
        await page.getByTestId(`pick-category-${lecturas}`).click();
        await expect.poll(() => sqlDb(server.backend.store).get<{ n: number }>("SELECT count(*) AS n FROM thread_categories WHERE thread_id = ? AND category_id = ?", id, lecturas)!.n).toBe(0);
        await expect(page.getByTestId("category-picker")).toBeHidden();
      };
      await out();
      await out();
      // the drag tip had today
      await expect(note).toHaveCount(0);
      await newDay(page);
      await out();
      await expect(note).toBeVisible();
      await expect(note.getByRole("heading")).toHaveText("Help the AI with Lecturas");
      await expect(note).toContainText("choose Tell AI what goes here… and say in one line what belongs there");
      await shots(page, "tip-ai-note");
      // a right-click on its row closes it and opens the real menu, with the item it named
      await page.getByTestId(`nav-category-${lecturas}`).click({ button: "right" });
      await expect(note).toHaveCount(0);
      await expect(page.getByTestId("category-menu-ai-note")).toBeVisible();
      await page.keyboard.press("Escape");
    });

    await scenario("Show tips again (the palette, as Help's menu item) brings them back", async () => {
      await focusList(page);
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByTestId("palette-input").fill("show tips again");
      await page.getByTestId("palette-tips-reset").click();
      await expect(page.getByTestId("snack-message")).toHaveText("Tips you've seen will show again.");
      for (let i = 0; i < 3; i++) await moveTo(facturas);
      await expect(drag).toBeVisible();
    });
  });

  test("snippets: a line in a new draft once enough mail has gone, with ⌘;; it moves nothing and goes for good", async ({ app: page }) => {
    // four sends counted already (the count is lib/snippets-tip's): the fifth is the moment
    await page.evaluate(() => localStorage.setItem("terno:tips-moments", JSON.stringify({ snippets: 4 })));
    await focusList(page);
    await page.keyboard.press("c");
    await page.getByTestId("compose-to").fill("ana@example.com");
    await page.getByTestId("compose-subject").fill("Hola");
    await page.getByTestId("compose-body").click();
    await page.keyboard.type("Gracias");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(page.getByTestId("composer-card")).toHaveCount(0);
    await focusList(page);
    await page.keyboard.press("c");
    const tip = page.getByTestId("inline-tip-snippets");
    await expect(tip).toBeVisible();
    await expect(tip).toContainText("Typing the same thing often? Save it as a snippet, then insert it with");
    await shots(page, "tip-snippets", page.getByTestId("composer-card"));
    const send = (await page.getByTestId("compose-send").boundingBox())!;
    await page.getByTestId("compose-body").click();
    await page.keyboard.type("Hello there");
    expect((await page.getByTestId("compose-send").boundingBox())!.y).toBe(send.y);
    // read once as it opened, where the writing is (Codex code review #14)
    await expect(page.locator("[aria-live=polite]").filter({ hasText: "Tip: typing the same thing often?" })).toHaveCount(1);
    await page.getByTestId("inline-tip-close").click();
    await expect(tip).toHaveCount(0);
  });

  test("snippets: the line goes as soon as ⌘; is used (Codex code review #10)", async ({ app: page }) => {
    await page.evaluate(() => localStorage.setItem("terno:tips-moments", JSON.stringify({ snippets: 4 })));
    await focusList(page);
    await page.keyboard.press("c");
    await page.getByTestId("compose-to").fill("ana@example.com");
    await page.getByTestId("compose-subject").fill("Hola");
    await page.getByTestId("compose-body").click();
    await page.keyboard.type("Gracias");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(page.getByTestId("composer-card")).toHaveCount(0);
    await focusList(page);
    await page.keyboard.press("c");
    const tip = page.getByTestId("inline-tip-snippets");
    await expect(tip).toBeVisible();
    await page.getByTestId("compose-body").click();
    await page.keyboard.press("ControlOrMeta+;");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(tip).toHaveCount(0);
  });
});
