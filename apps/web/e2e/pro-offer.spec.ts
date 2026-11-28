/** Plan 297: where Pro is offered after setup: the sidebar box above Rules, and Settings → My Account. */
import { E2E_CHECKOUT } from "./constants";
import { expect, imapForm, test } from "./fixtures";

test.describe("Pro's offer", () => {
  test.use({ backendOptions: { pro: true, ownerClaims: true } });

  test("waits for the Terno account, opens the checkout, and once dismissed stays gone", async ({ app: page, server }) => {
    const box = page.getByTestId("pro-offer");
    // no Terno account yet: nothing to bill, so nothing offered; My Account says what comes first
    await expect(page.getByTestId("sidebar")).toBeVisible();
    await expect(box).toHaveCount(0);
    await page.getByTestId("open-settings").click();
    await page.getByTestId("tab-account").click();
    await expect(page.getByTestId("plan-current")).toHaveAttribute("data-tier", "free");
    await expect(page.getByTestId("plan-needs-owner")).toBeVisible();
    await expect(page.getByTestId("plan-get-pro")).toHaveCount(0);
    await page.keyboard.press("Escape");

    await page.getByTestId("sidebar").getByText("Add account").click();
    await imapForm(page);
    await page.getByTestId("imap-email").fill("ana@icloud.com");
    await page.getByTestId("imap-password").fill("app-password");
    await page.getByTestId("imap-submit").click();
    await expect(page.getByTestId("add-account-dialog")).toHaveCount(0);

    // the box sits last in the stack, right above Rules
    await expect(box).toContainText("Who’s still waiting on you?");
    const [boxBottom, rulesTop] = await Promise.all([box.boundingBox().then((b) => b!.y + b!.height), page.getByTestId("open-filters").boundingBox().then((b) => b!.y)]);
    expect(rulesTop).toBeGreaterThanOrEqual(boxBottom);
    await page.getByTestId("pro-offer-get").click();
    await expect.poll(() => server.opened).toEqual([E2E_CHECKOUT]);

    await page.getByTestId("open-settings").click();
    await page.getByTestId("tab-account").click();
    await expect(page.getByTestId("plan-offer")).toContainText("Pro adds Terno AI");
    await expect(page.getByTestId("plan-group")).toContainText("Cancel anytime.");
    await page.getByTestId("plan-get-pro").click();
    await expect.poll(() => server.opened).toHaveLength(2);
    await page.keyboard.press("Escape");

    await page.getByTestId("pro-offer-dismiss").click();
    await expect(box).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("sidebar")).toBeVisible();
    await expect(box).toHaveCount(0);
  });
});
