/** Plans 297 and 298: where Pro is offered after setup: the sidebar box above Rules, and Settings → My Account. */
import { E2E_CHECKOUT } from "./constants";
import { expect, test } from "./fixtures";

test.describe("Pro's offer", () => {
  test.use({ backendOptions: { pro: true, ownerClaims: true } });

  test("offers Pro above Rules and in My Account, opens the checkout, and once dismissed stays gone", async ({ app: page, server }) => {
    const box = page.getByTestId("pro-offer");
    await expect(page.getByTestId("sidebar")).toBeVisible();

    // the box sits last in the stack, right above Rules
    await expect(box).toContainText("Who’s still waiting on you?");
    const [boxBottom, rulesTop] = await Promise.all([box.boundingBox().then((b) => b!.y + b!.height), page.getByTestId("open-filters").boundingBox().then((b) => b!.y)]);
    expect(rulesTop).toBeGreaterThanOrEqual(boxBottom);
    // before Get Pro, My Account offers it too (nothing asked of Terno's server yet)
    await page.getByTestId("open-settings").click();
    await page.getByTestId("tab-account").click();
    await expect(page.getByTestId("plan-offer")).toContainText("Pro adds Terno AI");
    await expect(page.getByTestId("plan-group")).toContainText("Cancel anytime.");
    await page.keyboard.press("Escape");
    expect(server.cloud!.calls).toEqual([]);
    await page.getByTestId("pro-offer-get").click();
    await expect.poll(() => server.opened).toEqual([E2E_CHECKOUT]);

    await page.getByTestId("open-settings").click();
    await page.getByTestId("tab-account").click();
    // plan 298: the checkout is open: My Account says so and opens the same one again, rather than offering Pro twice
    await expect(page.getByTestId("plan-pending")).toContainText("Your checkout is open in your browser");
    await expect(page.getByTestId("plan-offer")).toHaveCount(0);
    await page.getByTestId("plan-reopen").click();
    await expect.poll(() => server.opened).toEqual([E2E_CHECKOUT, E2E_CHECKOUT]);
    expect(server.cloud!.calls.filter((c) => c.path === "/v1/checkout")).toHaveLength(1);
    await page.keyboard.press("Escape");

    await page.getByTestId("pro-offer-dismiss").click();
    await expect(box).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("sidebar")).toBeVisible();
    await expect(box).toHaveCount(0);
  });
});
