/**
 * Visual regression of the key screens (light + dark). Baselines live in
 * e2e/__screenshots__; regenerate with `pnpm test:e2e --update-snapshots`.
 */
import { expect, focusList, forgetOffer, imapForm, openRow, search, stabilize, test, freshStart, scenario, openRules, choosePill } from "./fixtures";
import { startOllamaStub } from "./ollama-stub";
import type { Page } from "@playwright/test";
import { sqlDb } from "../../backend-dev/src/server";

// baselines are at twice the pixels; everything else draws at one (plan 139)
test.use({ deviceScaleFactor: 2 });

/** AI tab on a local Ollama (stub) with its models listed and a successful connection test. */
async function aiTabWithOllama(page: Page, ollamaUrl: string) {
  await page.getByTestId("open-settings").click();
  await page.getByTestId("tab-ai").click();
  await page.getByTestId("ai-provider").click();
  await page.getByTestId("ai-choice-ollama").click();
  await page.getByTestId("ai-endpoint").fill(`${ollamaUrl}/v1`);
  // the stub's list, not a real Ollama's on this machine, answering the default endpoint for a moment before the new one is saved
  await expect(page.getByTestId("ai-model-option").first()).toContainText("qwen3:8b");
  await page.getByTestId("ai-model-option").first().click();
  await expect(page.getByTestId("ai-model-option").first()).toContainText("40k ctx");
  await page.getByTestId("ai-test").click();
  await expect(page.getByTestId("ai-test-result")).toBeVisible();
  await stabilize(page);
}

/** The snackbar with its counts loaded, nothing hovered or focused. Screenshots finish animations: the countdown ring is drawn run out (the snack itself expires by its timer, not by that). */
async function snackbarReady(page: Page) {
  await page.getByTestId("snackbar-similar").click();
  await expect(page.getByTestId("snackbar-sender-count")).toBeVisible();
  await expect(page.getByTestId("snackbar-count-loading")).toHaveCount(0);
  await expect(page.getByTestId("snackbar-topic-count")).toHaveText(/^\d/);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.mouse.move(0, 0);
}

async function ready(page: Page, { banner = true } = {}) {
  await page.evaluate(() => document.fonts.ready);
  if (banner) await expect(page.getByTestId("learned-banner")).toBeVisible();
  await expect(page.getByTestId("message").first()).toBeVisible();
  await stabilize(page);
}

test.describe("chrome", () => {
  test("chrome: toolbar hairlines, the quiet learned-filter action and compose", async ({ app: page }) => {
    await scenario("toolbar hairlines appear only once content scrolls under them", async () => {
      const header = page.getByTestId("list-header");
      await expect(header).not.toHaveAttribute("data-scrolled");
      await page.getByRole("listbox").evaluate((el) => el.scrollTo(0, 400));
      await expect(header).toHaveAttribute("data-scrolled", "");
      await page.getByRole("listbox").evaluate((el) => el.scrollTo(0, 0));
      await expect(header).not.toHaveAttribute("data-scrolled");
    });
    await scenario("the learned-filter suggestion is quiet: its action isn't a solid primary button", async () => {
      // (it shows once: a page that forgot it's been seen, plan 159)
      await freshStart(page);
      const accept = page.getByTestId("learned-accept");
      await expect(accept).toBeVisible();
      const [bg, primary] = await accept.evaluate((el) => {
        const probe = document.createElement("span");
        probe.style.backgroundColor = "var(--primary)";
        document.body.append(probe);
        const p = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return [getComputedStyle(el).backgroundColor, p];
      });
      expect(bg).not.toBe(primary);
    });
    await scenario("compose says what it is in the list header, a raised button and not the primary's fill", async () => {
      await forgetOffer(page);
      const button = page.getByTestId("thread-list").getByRole("button", { name: "New message" });
      await expect(button).toHaveText("New message");
      await expect(page.getByTestId("sidebar").getByRole("button", { name: /New message/ })).toHaveCount(0);
    });
  });

});

test.describe("light", () => {
  test("light, what leaves nothing behind: inbox, settings, add account, a newsletter, search", async ({ app: page }) => {
    await scenario("inbox with the reader", async () => {
      await ready(page);
      await expect(page).toHaveScreenshot("inbox-light.png");
    });
    await scenario("settings: agents", async () => {
      await forgetOffer(page);
      await ready(page);
      await page.getByTestId("open-settings").click();
      await page.getByTestId("tab-agents").click();
      await expect(page.getByTestId("mcp-claude")).toBeVisible();
      await stabilize(page);
      await expect(page).toHaveScreenshot("settings-agents.png");
    });
    await scenario("settings: general", async () => {
      await forgetOffer(page);
      await ready(page);
      await page.getByTestId("open-settings").click();
      await expect(page.getByTestId("general-tab")).toBeVisible();
      await stabilize(page);
      await expect(page).toHaveScreenshot("settings-general.png");
    });
    await scenario("add account", async () => {
      await forgetOffer(page);
      await ready(page);
      await page.getByTestId("sidebar").getByText("Add account").click();
      await stabilize(page);
      await expect(page).toHaveScreenshot("add-account.png");
      // plan 276: the IMAP form, a step of its own
      await imapForm(page);
      await page.getByTestId("imap-email").fill("ana@icloud.com");
      await stabilize(page);
      await expect(page).toHaveScreenshot("add-account-imap.png");
    });
    await scenario("AI filter builder with live preview", async () => {
      await forgetOffer(page);
      await ready(page);
      await openRules(page);
      await page.getByTestId("ai-prompt").fill("archiva los correos de uber.com y ponlos en Facturas");
      await page.getByTestId("ai-generate").click();
      await expect(page.getByTestId("preview-count")).toHaveText(/^\d+$/);
      await expect(page.getByTestId("filter-save-apply")).toHaveText(/Save and apply to \d+ conversations?/);
      await stabilize(page);
      await expect(page).toHaveScreenshot("filters-ai.png");
    });
    await scenario("HTML newsletter with remote content blocked", async () => {
      await forgetOffer(page);
      // (All holds the newsletters, plan 578)
      await choosePill(page, "all");
      await openRow(page, 2);
      await expect(page.getByTestId("remote-blocked")).toBeVisible();
      await expect(page.frameLocator("iframe[title^='Message']").locator("h1")).toBeVisible();
      await ready(page);
      await expect(page).toHaveScreenshot("reader-html.png");
    });
    await scenario("search results", async () => {
      await forgetOffer(page);
      await search(page, "in:all factura");
      await ready(page, { banner: false });
      await expect(page).toHaveScreenshot("search.png", { mask: [page.getByTestId("search-stats")] });
    });
  });

  test("inline reply", async ({ app: page }) => {
    await ready(page);
    await focusList(page);
    await page.keyboard.press("r");
    await expect(page.getByTestId("compose-body")).toBeFocused();
    await page.keyboard.type("Hola Isabella, sí lo reviso hoy.");
    await expect(page.getByTestId("draft-status")).toHaveText("Saved");
    await expect(page).toHaveScreenshot("reply-inline.png");
  });

  test("new message in the reader pane", async ({ app: page }) => {
    await ready(page);
    await focusList(page);
    await page.keyboard.press("c");
    await page.getByTestId("compose-to").fill("Ana Torres <ana@example.com>");
    await page.getByTestId("compose-subject").fill("Propuesta de colaboración");
    await page.getByTestId("compose-body").fill("Hola Ana,\n\nTe comparto la propuesta que platicamos. Si te parece bien, la revisamos el jueves.\n\nSaludos,\nLuis");
    await expect(page.getByTestId("draft-status")).toHaveText("Saved");
    await expect(page).toHaveScreenshot("compose-new-inline.png");
  });

  test("light: a local model, then the category picker and its snackbar", async ({ app: page, server }) => {
    await scenario("settings: AI on a local model", async () => {
      await ready(page);
      const ollama = await startOllamaStub();
      try {
        await aiTabWithOllama(page, ollama.url);
        await expect(page).toHaveScreenshot("settings-ai-local.png", { mask: [page.getByTestId("ai-endpoint"), page.getByTestId("ai-test-latency")] });
      } finally {
        await ollama.close();
      }
    });
    await scenario("category picker and the snackbar after filing", async () => {
      await forgetOffer(page);
      const facturas = sqlDb(server.backend.store).get<{ id: number }>("SELECT id FROM categories WHERE name = 'Facturas'")!.id;
      await search(page, "in:inbox from:uber.receipts@uber.com");
      const target = sqlDb(server.backend.store).get<{ id: number }>(
        `SELECT t.id FROM threads t WHERE t.in_inbox = 1 AND t.last_from_email = 'uber.receipts@uber.com'
         AND NOT EXISTS (SELECT 1 FROM thread_categories WHERE thread_id = t.id AND category_id = ?) ORDER BY t.last_date DESC LIMIT 1`,
        facturas,
      )!.id;
      await page.locator(`[data-thread-id="${target}"]`).dispatchEvent("mousedown");
      await focusList(page);
      await page.keyboard.press("l");
      await expect(page.getByTestId("category-picker").getByRole("combobox")).toBeFocused();
      await stabilize(page);
      await expect(page).toHaveScreenshot("category-picker.png", { mask: [page.getByTestId("search-stats")] });
      await page.getByTestId(`pick-category-${facturas}`).click();
      await snackbarReady(page);
      await expect(page.getByTestId("snack")).toHaveScreenshot("category-snackbar.png");
    });
  });

});

for (const scheme of ["light", "dark"] as const) {
  // plan 297: My Account (the plan, then the Terno account) and the sidebar's Pro box, once the account exists
  test.describe(`My Account and Pro's box (${scheme})`, () => {
    test.use({ backendOptions: { ownerClaims: true, pro: true }, colorScheme: scheme });

    test("settings: My Account; the sidebar's Pro box; plan 344's welcome and Pro", async ({ app: page, server }) => {
      const suffix = scheme === "dark" ? "-dark" : "";
      await ready(page);
      await page.getByTestId("sidebar").getByText("Add account").click();
      await imapForm(page);
      await page.getByTestId("imap-email").fill("luis@fastmail.com");
      await page.getByTestId("imap-password").fill("app-password");
      await page.getByTestId("imap-submit").click();
      await expect(page.getByTestId("pro-offer")).toBeVisible();
      await stabilize(page);
      await expect(page.getByTestId("sidebar")).toHaveScreenshot(`sidebar-pro-offer${suffix}.png`);
      // plan 348: the box's Get Pro opens Pro's offer in its own dialog
      await page.getByTestId("pro-offer-get").click();
      await expect(page.getByTestId("pro-offer-dialog").getByTestId("first-run-pro-preview")).toHaveAttribute("data-feature", "whatMatters");
      await stabilize(page);
      await expect(page).toHaveScreenshot(`pro-offer-dialog${suffix}.png`);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("pro-offer-dialog")).toHaveCount(0);
      await page.getByTestId("open-settings").click();
      await page.getByTestId("tab-account").click();
      await expect(page.getByTestId("owner-email")).toHaveText("luis@fastmail.com");
      await stabilize(page);
      await expect(page.getByTestId("settings-dialog")).toHaveScreenshot(`settings-my-account${suffix}.png`);
      // plan 344: paid in the browser, Pro starts by itself with Terno AI on, and its welcome opens over Settings
      const as = { clientId: "visual", origin: "dev" as const };
      const cloud = server.cloud!;
      await server.backend.server.invoke("plan.checkout", {}, as);
      cloud.pay();
      // My Account asks about a purchase waiting in the browser as it shows it
      const welcome = page.getByTestId("pro-welcome");
      await expect(welcome).toBeVisible();
      await stabilize(page);
      await expect(welcome).toHaveScreenshot(`pro-welcome${suffix}.png`);
      await page.getByTestId("pro-welcome-start").click();
      await expect(welcome).toHaveCount(0);
      await expect(page.getByTestId("plan-current")).toHaveAttribute("data-tier", "pro");
      await stabilize(page);
      await expect(page.getByTestId("settings-dialog")).toHaveScreenshot(`settings-my-account-pro${suffix}.png`);
    });
  });
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`first run (${scheme})`, () => {
    // plan 98: a new install's own look (Atelier in its own colors, plan 358)
    test.use({ backendOptions: { empty: true, ownerClaims: true }, design: null, colorScheme: scheme });

    test("setup: what Terno is, the look, the account", async ({ app: page }) => {
      const dialog = page.getByTestId("first-run");
      const suffix = scheme === "dark" ? "-dark" : "";
      for (const step of ["welcome", "look", "account"]) {
        await expect(dialog).toHaveAttribute("data-step", step);
        await page.evaluate(() => document.fonts.ready);
        await stabilize(page);
        await expect(page).toHaveScreenshot(`first-run-${step}${suffix}.png`);
        if (step !== "account") await page.getByTestId("first-run-continue").click();
      }
      // plan 276: the account step's IMAP form
      await imapForm(dialog);
      await stabilize(page);
      await expect(page).toHaveScreenshot(`first-run-account-imap${suffix}.png`);
    });
  });
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`first run, Pro's offer (${scheme})`, () => {
    // plan 297: after the look and before the account, where the build sells Pro
    test.use({ backendOptions: { empty: true, ownerClaims: true, pro: true }, design: null, colorScheme: scheme });

    test("setup: “What matters”, then Pro's offer with What matters and Ask", async ({ app: page }) => {
      const dialog = page.getByTestId("first-run");
      const suffix = scheme === "dark" ? "-dark" : "";
      await page.getByTestId("first-run-continue").click();
      await expect(dialog).toHaveAttribute("data-step", "matters");
      await page.evaluate(() => document.fonts.ready);
      await stabilize(page);
      await expect(page).toHaveScreenshot(`first-run-matters${suffix}.png`);
      await page.getByTestId("first-run-continue").click();
      await page.getByTestId("first-run-continue").click();
      await expect(dialog).toHaveAttribute("data-step", "pro");
      for (const feature of ["whatMatters", "ask"] as const) {
        await page.getByTestId(`first-run-pro-${feature}`).click();
        await expect(page.getByTestId("first-run-pro-preview")).toHaveAttribute("data-feature", feature);
        await page.evaluate(() => document.fonts.ready);
        await stabilize(page);
        await expect(page).toHaveScreenshot(`first-run-pro-${feature}${suffix}.png`);
      }
      // the owner's review (2026-11-28): how the mail is handled, opened from the footer
      await page.getByTestId("first-run-pro-data").click();
      await expect(page.getByTestId("first-run-pro-data-popover")).toBeVisible();
      await stabilize(page);
      await expect(page).toHaveScreenshot(`first-run-pro-data${suffix}.png`);
    });
  });
}

test.describe("dark", () => {
  test.use({ colorScheme: "dark" });

  test("dark: inbox, the AI filter builder, a local model, the snackbar", async ({ app: page, server }) => {
    await scenario("inbox with the reader", async () => {
      await ready(page);
      await expect(page.locator("html")).toHaveClass(/dark/);
      await expect(page).toHaveScreenshot("inbox-dark.png");
    });
    await scenario("AI filter builder", async () => {
      await forgetOffer(page);
      await ready(page);
      await openRules(page);
      await page.getByTestId("ai-prompt").fill("archiva los correos de uber.com y ponlos en Facturas");
      await page.getByTestId("ai-generate").click();
      await expect(page.getByTestId("preview-count")).toHaveText(/^\d+$/);
      await expect(page.getByTestId("filter-save-apply")).toHaveText(/Save and apply to \d+ conversations?/);
      await stabilize(page);
      await expect(page).toHaveScreenshot("filters-ai-dark.png");
    });
    await scenario("settings: AI on a local model", async () => {
      await forgetOffer(page);
      await ready(page);
      const ollama = await startOllamaStub();
      try {
        await aiTabWithOllama(page, ollama.url);
        await expect(page).toHaveScreenshot("settings-ai-local-dark.png", { mask: [page.getByTestId("ai-endpoint"), page.getByTestId("ai-test-latency")] });
      } finally {
        await ollama.close();
      }
    });
    await scenario("snackbar after filing", async () => {
      await forgetOffer(page);
      const facturas = sqlDb(server.backend.store).get<{ id: number }>("SELECT id FROM categories WHERE name = 'Facturas'")!.id;
      const target = sqlDb(server.backend.store).get<{ id: number }>(
        `SELECT t.id FROM threads t WHERE t.in_inbox = 1 AND t.last_from_email = 'uber.receipts@uber.com'
         AND NOT EXISTS (SELECT 1 FROM thread_categories WHERE thread_id = t.id AND category_id = ?) ORDER BY t.last_date DESC LIMIT 1`,
        facturas,
      )!.id;
      await search(page, "in:inbox from:uber.receipts@uber.com");
      await page.locator(`[data-thread-id="${target}"]`).dispatchEvent("mousedown");
      await focusList(page);
      await page.keyboard.press("l");
      await page.getByTestId(`pick-category-${facturas}`).click();
      await snackbarReady(page);
      await expect(page.getByTestId("snack")).toHaveScreenshot("category-snackbar-dark.png");
    });
  });

});

/** Spanish runs longer than English: the densest screens, to catch overflow and truncation. */
async function spanish(page: Page) {
  await page.getByTestId("open-settings").click();
  await page.getByTestId("language-select").click();
  await page.getByTestId("language-es").click();
  await expect(page.locator("html")).toHaveAttribute("lang", "es-MX");
}

test.describe("Spanish", () => {
  test("Spanish: inbox, settings, the print sheet", async ({ app: page }) => {
    await scenario("inbox with the reader", async () => {
      await spanish(page);
      await page.keyboard.press("Escape");
      await ready(page);
      await expect(page).toHaveScreenshot("es-inbox-light.png");
    });
    await scenario("settings: general", async () => {
      await forgetOffer(page);
      await spanish(page);
      await ready(page);
      await expect(page).toHaveScreenshot("es-settings-general.png");
    });
    await scenario("settings: appearance", async () => {
      await forgetOffer(page);
      await spanish(page);
      await page.getByTestId("tab-appearance").click();
      await ready(page);
      await expect(page).toHaveScreenshot("es-settings-appearance.png");
    });
    await scenario("print sheet", async () => {
      await forgetOffer(page);
      await spanish(page);
      await page.keyboard.press("Escape");
      await openRow(page, 0);
      await focusList(page);
      await page.keyboard.press("Meta+p");
      await expect(page.getByTestId("print-sheet")).toBeVisible();
      await expect(page.getByTestId("print-preview")).toHaveAttribute("data-ready", "true");
      await ready(page);
      await expect(page).toHaveScreenshot("es-print-sheet.png");
    });
  });

  test.describe("dark", () => {
    test.use({ colorScheme: "dark" });
    test("inbox with the reader", async ({ app: page }) => {
      await spanish(page);
      await page.keyboard.press("Escape");
      await ready(page);
      await expect(page).toHaveScreenshot("es-inbox-dark.png");
    });
  });
});
