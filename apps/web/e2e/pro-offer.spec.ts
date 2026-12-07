/** Plans 297 and 298: where Pro is offered after setup: the sidebar box above Rules, and Settings → My Account. */
import { E2E_CHECKOUT } from "./constants";
import { expect, test } from "./fixtures";

test.describe("Pro's offer", () => {
  test.use({ backendOptions: { pro: true, ownerClaims: true } });

  test("offers Pro above Rules and in My Account, opens the checkout, and once dismissed stays gone", async ({ app: page, server }) => {
    const box = page.getByTestId("pro-offer");
    await expect(page.getByTestId("sidebar")).toBeVisible();

    // the box sits last in the stack, right above Rules
    // plan 334: the messages share one cell, the ones not shown invisible
    // the sample mailbox has 100 unread in its Inbox: the user's own count leads (from 20 unread)
    await expect(page.getByTestId("pro-offer-message")).toHaveAttribute("data-message", "unread");
    await expect(box.getByText("100 unread.")).toBeVisible();
    // the others are there, invisible, holding the card's height (Codex: toBeHidden alone passes with none)
    await expect(box.getByText("Only see what matters.")).toHaveCount(1);
    await expect(box.getByText("Only see what matters.")).toBeHidden();
    const [boxBottom, rulesTop] = await Promise.all([box.boundingBox().then((b) => b!.y + b!.height), page.getByTestId("open-filters").boundingBox().then((b) => b!.y)]);
    expect(rulesTop).toBeGreaterThanOrEqual(boxBottom);
    // before Get Pro, My Account offers it too (plan 308: Terno's plans read as it opens, with no credential; nothing else asked)
    await page.getByTestId("open-settings").click();
    // plan 334: Settings covers the card, so its hour of being seen stops counting (useCovered)
    await expect.poll(() => box.evaluate((el) => el.closest("[inert], [aria-hidden=true]") !== null)).toBe(true);
    await page.getByTestId("tab-account").click();
    await expect(page.getByTestId("plan-offer")).toContainText("Pro adds Terno AI");
    await expect(page.getByTestId("plan-group")).toContainText("No trial, and a 14-day money-back guarantee. Checkout opens in your browser. Cancel anytime.");
    await page.keyboard.press("Escape");
    expect(server.cloud!.calls.map((c) => [c.path, c.auth])).toEqual([["/v1/plans", null]]);
    // plan 307: with a yearly price, the box says the lowest a month and opens My Account, where the two are chosen
    // the owner (2026-12-01): the box's button is just "Get Pro"; My Account says the prices
    await expect(page.getByTestId("pro-offer-get")).toHaveText("Get Pro");
    await page.getByTestId("pro-offer-get").click();
    await expect(page.getByTestId("plan-offer")).toBeVisible();
    expect(server.opened).toEqual([]);
    await expect(page.getByTestId("plan-get-pro")).toHaveText("Get Pro · $15 a month");
    await page.getByTestId("pro-interval-year").click();
    await expect(page.getByTestId("plan-get-pro")).toHaveText("Get Pro · $144 a year");
    await expect(page.getByTestId("plan-per-month")).toHaveText("$12 a month, billed yearly");
    await page.getByTestId("plan-get-pro").click();
    await expect.poll(() => server.opened).toEqual([E2E_CHECKOUT]);
    expect(server.cloud!.calls.find((c) => c.path === "/v1/checkout")?.body).toEqual({ interval: "year", tier: "pro", revision: 1 });

    // plan 298: the checkout is open: My Account says so and opens the same one again, rather than offering Pro twice
    await expect(page.getByTestId("plan-pending")).toContainText("Your checkout is open in your browser");
    await expect(page.getByTestId("plan-offer")).toHaveCount(0);
    await page.getByTestId("plan-reopen").click();
    await expect.poll(() => server.opened).toEqual([E2E_CHECKOUT, E2E_CHECKOUT]);
    expect(server.cloud!.calls.filter((c) => c.path === "/v1/checkout")).toHaveLength(1);
    // plan 307 (Codex review #5): the other plan can still be chosen, on request
    await page.getByTestId("plan-switch").click();
    await expect(page.getByTestId("plan-offer")).toBeVisible();
    // (the choice made before is kept) and the other picked
    await expect(page.getByTestId("plan-get-pro")).toHaveText("Get Pro · $144 a year");
    await page.getByTestId("pro-interval-month").click();
    await expect(page.getByTestId("plan-get-pro")).toHaveText("Get Pro · $15 a month");
    await page.keyboard.press("Escape");

    await page.getByTestId("pro-offer-dismiss").click();
    await expect(box).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("sidebar")).toBeVisible();
    await expect(box).toHaveCount(0);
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
    await page.clock.install();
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
    await page.evaluate(() => (document.documentElement.dataset.motion = "off"));
    await page.clock.fastForward("01:00:01");
    await expect(msg).toHaveAttribute("data-message", "followups");
    expect((await animation()).name).toBe("none");
  });
});
