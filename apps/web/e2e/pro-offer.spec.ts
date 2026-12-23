/** Plans 297 and 298: where Pro is offered after setup: the sidebar box above the footer, and Settings → My Account; plan 432: Ask's row. */
import { E2E_CHECKOUT, E2E_NOW } from "./constants";
import { axeBothModes, expect, fresh, focusList, test } from "./fixtures";

test.describe("Pro's offer", () => {
  test.use({ backendOptions: { pro: true, ownerClaims: true } });

  test("offers Pro above the footer and in My Account, opens the checkout, and once dismissed stays gone", async ({ app: page, server }) => {
    const box = page.getByTestId("pro-offer");
    await expect(page.getByTestId("sidebar")).toBeVisible();

    // the box sits last in the stack, right above the footer (plan 432: Ask, Rules' place)
    // plan 334: the messages share one cell, the ones not shown invisible
    // the sample mailbox has 100 unread in its Inbox: the user's own count leads (from 20 unread)
    await expect(page.getByTestId("pro-offer-message")).toHaveAttribute("data-message", "unread");
    await expect(box.getByText("100 unread.")).toBeVisible();
    // the others are there, invisible, holding the card's height (Codex: toBeHidden alone passes with none)
    await expect(box.getByText("Only see what matters.")).toHaveCount(1);
    await expect(box.getByText("Only see what matters.")).toBeHidden();
    const [boxBottom, askTop] = await Promise.all([box.boundingBox().then((b) => b!.y + b!.height), page.getByTestId("open-ask").boundingBox().then((b) => b!.y)]);
    expect(askTop).toBeGreaterThanOrEqual(boxBottom);
    // before Get Pro, My Account offers it too (plan 308: Terno's plans read as it opens, with no credential; nothing else asked)
    await page.getByTestId("open-settings").click();
    // plan 334: Settings covers the card, so its hour of being seen stops counting (useCovered)
    await expect.poll(() => box.evaluate((el) => el.closest("[inert], [aria-hidden=true]") !== null)).toBe(true);
    await page.getByTestId("tab-account").click();
    await expect(page.getByTestId("plan-offer")).toContainText("Pro adds Terno AI");
    await expect(page.getByTestId("plan-group")).toContainText("No trial, and a 14-day money-back guarantee. Checkout opens in your browser. Cancel anytime.");
    await page.keyboard.press("Escape");
    expect(server.cloud!.calls.map((c) => [c.path, c.auth])).toEqual([["/v1/plans", null]]);
    // plan 348: the box's Get Pro (the owner, 2026-12-01: just "Get Pro") opens Pro's offer in its own dialog, not Settings:
    // the setup's title and line, the six by name, no Free note, the chosen one drawn beside them without its notes
    await expect(page.getByTestId("pro-offer-get")).toHaveText("Get Pro");
    await page.getByTestId("pro-offer-get").click();
    const dialog = page.getByTestId("pro-offer-dialog");
    await expect(dialog.getByRole("heading", { name: "Terno is at its best with Pro" })).toBeVisible();
    await expect(dialog).toContainText("The email app is free. Pro adds Terno’s AI.");
    await expect(dialog.getByTestId("first-run-pro-features").locator("[data-name]")).toHaveText(["What matters", "People", "Summaries", "Reply ready", "Follow-ups", "Ask your mail"]);
    // the benefits are there for screen readers only (the preview's headline says it)
    expect((await dialog.getByText("Who’s waiting on you, longest first").boundingBox())!.width).toBeLessThanOrEqual(1);
    await expect(dialog.getByTestId("first-run-pro-free")).toHaveCount(0);
    const preview = dialog.getByTestId("first-run-pro-preview");
    await expect(preview).toHaveAttribute("data-feature", "whatMatters");
    await expect(preview.getByTestId("first-run-pro-notes")).toHaveCount(0);
    await expect(preview).toContainText("Sample mail. With Pro, your inbox works this way.");
    await dialog.getByTestId("first-run-pro-ask").click();
    await expect(preview).toHaveAttribute("data-feature", "ask");
    await expect(preview).toContainText("€612.40");
    // each terms line whole on one line, in its column
    // each terms phrase whole on its line and inside the column (a narrow one breaks a line between two, never inside one)
    const phrases = await dialog.locator("[data-phrase]").evaluateAll((els) =>
      els.map((el) => {
        const box = el.getBoundingClientRect();
        const line = el.parentElement!.getBoundingClientRect();
        return { text: el.textContent, lines: Math.round(box.height / parseFloat(getComputedStyle(el).lineHeight)), inside: box.left >= line.left - 0.5 && box.right <= line.right + 0.5 };
      }),
    );
    expect(phrases.map((p) => p.text)).toEqual(["Full refund on request within 14 days ·", "Cancel anytime", "Your mailbox is kept on your Mac ·", "AI gets only what it needs"]);
    for (const p of phrases) expect(p, p.text ?? "").toMatchObject({ lines: 1, inside: true });
    // compact, each still has its description (the preview that says it is hidden from assistive tech)
    await expect(dialog.getByTestId("first-run-pro-people")).toHaveAccessibleName("People");
    await expect(dialog.getByTestId("first-run-pro-people")).toHaveAccessibleDescription("Who’s waiting on you, longest first");
    await axeBothModes(page, "[data-testid=pro-offer-dialog]");
    expect(server.opened).toEqual([]);
    // Esc closes it, back on the box's Get Pro
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("pro-offer-get")).toBeFocused();
    // plan 307: monthly first, yearly chosen in it; Get Pro opens that checkout and the dialog closes
    await page.getByTestId("pro-offer-get").click();
    await expect(dialog.getByTestId("first-run-get-pro")).toHaveText("Get Pro · $11.99 a month");
    await dialog.getByTestId("pro-interval-year").click();
    await expect(dialog.getByTestId("first-run-get-pro")).toHaveText("Get Pro · $94.99 a year");
    await expect(dialog.getByTestId("first-run-pro-per-month")).toHaveText("$7.92 a month, billed yearly");
    await dialog.getByTestId("first-run-get-pro").click();
    await expect.poll(() => server.opened).toEqual([E2E_CHECKOUT]);
    expect(server.cloud!.calls.find((c) => c.path === "/v1/checkout")?.body).toEqual({ interval: "year", tier: "pro", revision: 1 });
    await expect(dialog).toHaveCount(0);
    // with a checkout open, the box's Get Pro goes to My Account, which carries the purchase on (the Codex critique #1)
    await page.getByTestId("pro-offer-get").click();
    await expect(page.getByTestId("settings-dialog")).toBeVisible();
    await expect(dialog).toHaveCount(0);

    // plan 298: the checkout is open: My Account says so and opens the same one again, rather than offering Pro twice
    await expect(page.getByTestId("plan-pending")).toContainText("Your checkout is open in your browser");
    await expect(page.getByTestId("plan-offer")).toHaveCount(0);
    await page.getByTestId("plan-reopen").click();
    await expect.poll(() => server.opened).toEqual([E2E_CHECKOUT, E2E_CHECKOUT]);
    expect(server.cloud!.calls.filter((c) => c.path === "/v1/checkout")).toHaveLength(1);
    // plan 307 (Codex review #5): the other plan can still be chosen, on request
    await page.getByTestId("plan-switch").click();
    await expect(page.getByTestId("plan-offer")).toBeVisible();
    // (yearly was chosen in the dialog; My Account starts on monthly, as it always opens) and the other picked
    await expect(page.getByTestId("plan-get-pro")).toHaveText("Get Pro · $11.99 a month");
    await page.getByTestId("pro-interval-year").click();
    await expect(page.getByTestId("plan-get-pro")).toHaveText("Get Pro · $94.99 a year");
    await expect(page.getByTestId("plan-per-month")).toHaveText("$7.92 a month, billed yearly");
    await page.keyboard.press("Escape");

    await page.getByTestId("pro-offer-dismiss").click();
    await expect(box).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("sidebar")).toBeVisible();
    await expect(box).toHaveCount(0);
  });

  // plan 432, the owner's pick (Claude 3): Ask's row, its key beside it; with no AI, Pro's offer for Ask grows from it
  test("Ask's row opens Ask; with no AI, row and ⇧⌘K grow Pro's offer for Ask from it, whose Get Pro opens the checkout; then My Account", async ({ app: page, server }) => {
    const row = page.getByTestId("open-ask");
    const offer = page.getByTestId("ask-offer");
    await expect(row).toHaveAccessibleName("Ask your mail");
    // its key as this platform writes it, and named for a screen reader (the Codex code review)
    const mac = process.platform === "darwin";
    await expect(row).toContainText(mac ? "⇧⌘K" : "Ctrl+Shift+K");
    await expect(row).toHaveAttribute("aria-keyshortcuts", mac ? "Meta+Shift+K" : "Control+Shift+K");
    await row.click();
    await expect(page.getByTestId("palette-input")).toBeFocused();
    await page.keyboard.press("Escape");
    // (a dev-origin change isn't pushed to this window: it reads it on a reload)
    await server.backend.server.invoke("settings.update", { ai: { provider: "none" } }, { clientId: "e2e", origin: "dev" });
    await fresh(page);
    await row.click();
    await expect(offer.getByRole("heading", { name: "Ask your mail with Pro" })).toBeVisible();
    await expect(offer).toContainText("Ask anything about your email and get the answer, with the messages it came from.");
    // the worked answer, shown and not used: no copy row, nothing to tab to
    await expect(offer.getByTestId("ask-offer-sample")).toContainText("Lumio Energy");
    await expect(offer.getByTestId("ask-offer-sample")).toHaveAttribute("inert", "");
    await expect(offer.getByTestId("first-run-get-pro")).toHaveText("Get Pro · $11.99 a month");
    await expect(row).toHaveAttribute("aria-expanded", "true");
    // nothing behind it dims or goes inert: it grows above the row, inside the window
    const [o, r] = await Promise.all([offer.boundingBox(), row.boundingBox()]);
    expect(o!.y + o!.height).toBeLessThanOrEqual(r!.y);
    expect(o!.y).toBeGreaterThanOrEqual(0);
    // the row's keycap too, on its open (aria-expanded) fill, in both modes (the Codex code review: 4.40:1 in dark)
    await axeBothModes(page, "[data-testid=ask-offer]", "[data-testid=open-ask]");
    // Esc closes it, back on the row; the row's second press closes it, and a click elsewhere
    await page.keyboard.press("Escape");
    await expect(offer).toHaveCount(0);
    await expect(row).toBeFocused();
    await row.click();
    await expect(offer).toBeVisible();
    await row.click();
    await expect(offer).toHaveCount(0);
    await focusList(page);
    await page.keyboard.press("ControlOrMeta+Shift+k");
    await expect(offer).toBeVisible();
    // opened by its key, the row's press still closes it, not the focus leaving it and the click opening it again (the Codex code review)
    await row.click();
    await expect(offer).toHaveCount(0);
    // a mailbox key in it is the offer's, not the list's: Delete trashes nothing (the Codex code review: it trashed the open one)
    const first = page.getByTestId("thread-row").first();
    const id = await first.getAttribute("data-thread-id");
    await first.click();
    await page.keyboard.press("ControlOrMeta+Shift+k");
    await expect(offer).toBeVisible();
    await page.keyboard.press("Delete");
    await page.keyboard.press("#");
    await expect(offer).toBeVisible();
    await expect(page.locator(`[data-testid=thread-row][data-thread-id="${id}"]`)).toHaveCount(1);
    await expect(page.getByTestId("snack")).toHaveCount(0);
    // on its way out it fades with its content, never as an empty box (the Codex code review)
    await offer.evaluate((el) => {
      const w = window as { emptyExit?: boolean };
      w.emptyExit = false;
      new MutationObserver(() => void (el.hasAttribute("data-closed") && !el.textContent?.trim() && (w.emptyExit = true))).observe(el, { attributes: true, childList: true, subtree: true });
    });
    await page.keyboard.press("Escape");
    await expect(offer).toHaveCount(0);
    expect(await page.evaluate(() => (window as { emptyExit?: boolean }).emptyExit)).toBe(false);
    await page.keyboard.press("ControlOrMeta+Shift+k");
    await expect(offer).toBeVisible();
    // a short window: it stays inside it and scrolls (the Codex code review)
    await page.setViewportSize({ width: 900, height: 420 });
    const small = await offer.boundingBox();
    expect(small!.y).toBeGreaterThanOrEqual(0);
    expect(small!.y + small!.height).toBeLessThanOrEqual(420);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByTestId("sidebar").getByRole("button", { name: /^Inbox/ }).click();
    await expect(offer).toHaveCount(0);
    // Get Pro opens that checkout and it closes
    await row.click();
    await offer.getByTestId("pro-interval-year").click();
    await offer.getByTestId("first-run-get-pro").click();
    await expect.poll(() => server.opened).toEqual([E2E_CHECKOUT]);
    expect(server.cloud!.calls.find((c) => c.path === "/v1/checkout")?.body).toEqual({ interval: "year", tier: "pro", revision: 1 });
    await expect(offer).toHaveCount(0);
    // a purchase under way: the row goes to My Account, which carries it on (the Codex critique #1)
    await row.click();
    await expect(page.getByTestId("plan-pending")).toBeVisible();
    await expect(offer).toHaveCount(0);
  });

  // plan 308: Pro+ switched on from the admin, no app update: chosen where Pro is bought; a subscriber's way up
  test("Pro+ beside Pro: chosen in My Account; a Pro subscriber is prompted, sees the upgrade and its charge, and moves up", async ({ app: page, server }) => {
    const cloud = server.cloud!;
    const PRO = { id: "pro", rank: 10, lang: "", name: "Pro", tagline: "", benefits: [], month: { cents: 1500, currency: "USD" }, year: { cents: 14_400, currency: "USD" } };
    const PLUS = { id: "pro_plus", rank: 20, lang: "en", name: "Pro+", tagline: "For heavy use", benefits: ["Four times the AI each month"], month: { cents: 3000, currency: "USD" }, year: null };
    cloud.plans = () => ({ revision: 2, tiers: [PRO, PLUS], known: [{ id: "pro", rank: 10, name: "Pro" }, { id: "pro_plus", rank: 20, name: "Pro+" }] });
    await expect(page.getByTestId("sidebar")).toBeVisible();
    await page.getByTestId("open-settings").click();
    await page.getByTestId("tab-account").click();
    const offer = page.getByTestId("plan-offer");
    await expect(page.getByTestId("pro-tier")).toBeVisible();
    await expect(page.getByTestId("plan-get-pro")).toHaveText("Get Pro · $15 a month");
    await page.getByTestId("pro-tier-pro_plus").click();
    await expect(offer).toContainText("For heavy use");
    await expect(page.getByTestId("plan-benefits")).toHaveText("Four times the AI each month");
    // sold monthly only: no interval to choose
    await expect(page.getByTestId("pro-interval")).toHaveCount(0);
    await expect(page.getByTestId("plan-get-pro")).toHaveText("Get Pro+ · $30 a month");
    // back to Pro, bought monthly
    await page.getByTestId("pro-tier-pro").click();
    await expect(page.getByTestId("plan-benefits")).toContainText("What matters");
    await page.getByTestId("plan-get-pro").click();
    await expect.poll(() => cloud.calls.find((c) => c.path === "/v1/checkout")?.body).toEqual({ interval: "month", tier: "pro", revision: 2 });
    cloud.pay();
    // the owner: the first account connected. Plan 344: paid, Pro starts by itself, with no code
    const as = { clientId: "e2e", origin: "dev" as const };
    await server.backend.server.invoke("accounts.addImap", { email: "luis@fastmail.com", displayName: "Luis", imap: { host: "imap.fastmail.com", port: 993, secure: true, user: "luis@fastmail.com" }, smtp: { host: "smtp.fastmail.com", port: 465, secure: true, user: "luis@fastmail.com" }, password: "app-password" }, as);
    await expect(page.getByTestId("plan-current")).toHaveAttribute("data-tier", "pro");
    // its welcome, over Settings, where it was bought
    await expect(page.getByTestId("pro-welcome")).toBeVisible();
    await page.getByTestId("pro-welcome-start").click();
    await expect(page.getByTestId("pro-welcome")).toHaveCount(0);

    // the way up: what it adds, its price, and that the difference is charged now, said before the click
    const up = page.getByTestId("plan-upgrade");
    await expect(up).toContainText("Get more with Pro+");
    await expect(page.getByTestId("plan-upgrade-charge")).toHaveText("Upgrading charges the difference for the rest of this month now, then $30 a month.");
    await page.keyboard.press("Escape");

    // the relay's hint: the prompt above Rules, in the offer's place, opening My Account
    server.backend.pro.noteHint();
    const prompt = page.getByTestId("pro-upgrade-prompt");
    await expect(prompt).toContainText("Pro+ gives you more.");
    await page.getByTestId("pro-upgrade-prompt-see").click();
    await page.getByTestId("plan-upgrade-button").click();
    await expect(page.getByTestId("plan-current")).toContainText("Pro+");
    await expect(up).toHaveCount(0);
    expect(cloud.calls.find((c) => c.path === "/v1/subscription/change")?.body).toEqual({ tier: "pro_plus", revision: 2, interval: "month" });
    await page.keyboard.press("Escape");
    // on the plan up, there's nothing more to suggest
    await expect(prompt).toHaveCount(0);
  });

  test("plan 334: after an hour seen the message changes in view, fading and rising within the motion cap; Settings over it stops the count; no motion when it's off", async ({ app: page }) => {
    // the suite runs with reduced motion (playwright.config.ts): this test needs motion first
    await page.emulateMedia({ reducedMotion: "no-preference" });
    // the suite's October: in December the Christmas card (plan 465) would hold the box back
    await page.clock.install({ time: E2E_NOW });
    await page.reload();
    const msg = page.getByTestId("pro-offer-message");
    const shown = msg.locator(":scope > div:not(.invisible)");
    const animation = () =>
      shown.evaluate((el) => {
        const s = getComputedStyle(el);
        return { name: s.animationName, duration: s.animationDuration, opacity: s.getPropertyValue("--tw-enter-opacity").trim(), rise: s.getPropertyValue("--tw-enter-translate-y").trim() };
      });
    await expect(msg).toHaveAttribute("data-message", "unread");
    expect((await animation()).name).toBe("none");
    await page.clock.fastForward("59:00");
    await expect(msg).toHaveAttribute("data-message", "unread");
    await page.clock.fastForward("01:01");
    await expect(msg).toHaveAttribute("data-message", "whatMatters");
    // it fades in from nothing and rises from below, in 75 ms
    const turned = await animation();
    expect([turned.name, turned.duration, turned.opacity]).toEqual(["enter", "0.075s", "0"]);
    // one spacing unit up (slide-in-from-bottom-1)
    expect(turned.rise.replace(/\s/g, "")).toMatch(/^calc\(1\*0?\.25rem\)$/);

    // Settings over the card: two hours pass and it doesn't count, then the hour runs once it's closed
    await page.getByTestId("open-settings").click();
    await page.clock.fastForward("02:00:00");
    await expect(msg).toHaveAttribute("data-message", "whatMatters");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("open-settings")).toBeVisible();
    await page.clock.fastForward("59:00");
    await expect(msg).toHaveAttribute("data-message", "whatMatters");
    await page.clock.fastForward("01:01");
    await expect(msg).toHaveAttribute("data-message", "waiting");

    // the system's reduced motion, then Terno's Motion off: it just changes
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.clock.fastForward("01:00:01");
    await expect(msg).toHaveAttribute("data-message", "replies");
    expect((await animation()).name).toBe("none");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    // the app hears of that change by an event, and writes "on" itself: only then can "off" stay
    await expect(page.locator("html")).toHaveAttribute("data-motion", "on");
    await page.evaluate(() => (document.documentElement.dataset.motion = "off"));
    await page.clock.fastForward("01:00:01");
    await expect(msg).toHaveAttribute("data-message", "followups");
    expect((await animation()).name).toBe("none");
  });
});
