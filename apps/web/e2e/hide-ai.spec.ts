/** Plan 505: Settings → AI → Hide AI and Pro offers: off at first; on, the app has neither anywhere, and off again it's as it was. */
import type { Page } from "@playwright/test";
import { axeBothModes, expect, focusList, openRow, scenario, test } from "./fixtures";

test.use({ backendOptions: { pro: true, ownerClaims: true }, today: true });

const SHOTS = process.env.HIDE_AI_SHOTS;
const toggle = (page: Page) => page.getByTestId("ai-hide-switch");
/** the sidebar's ways into AI and its offer */
const ENTRIES = ["nav-today", "nav-people", "open-ask", "pro-offer"];

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${SHOTS}/${name}-${colorScheme}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

async function openAiTab(page: Page) {
  await page.getByTestId("open-settings").click();
  await page.getByTestId("tab-ai").click();
}

test("one switch in Settings hides AI and Pro's offers everywhere, and brings them back", async ({ app: page }) => {
  await scenario("off at first: AI and the offer are there", async () => {
    for (const id of ENTRIES) await expect(page.getByTestId(id), id).toBeVisible();
    await shoot(page, "app-shown");
    await openAiTab(page);
    await expect(toggle(page)).not.toBeChecked();
    await expect(page.getByTestId("ai-provider")).toBeVisible();
    await shoot(page, "ai-shown");
  });

  await scenario("on: the switch keeps its place and focus, alone in AI; the rest of Settings has nothing of AI's", async () => {
    const before = await toggle(page).boundingBox();
    await toggle(page).click();
    await expect(toggle(page)).toBeChecked();
    await expect(page.getByTestId("ai-provider")).toHaveCount(0);
    await expect(page.getByTestId("settings-dialog").getByRole("tabpanel", { name: "AI", exact: true }).getByRole("switch")).toHaveCount(1);
    expect(await toggle(page).boundingBox()).toEqual(before);
    await expect(toggle(page)).toBeFocused();
    await axeBothModes(page, "[data-testid=settings-dialog]");
    await shoot(page, "ai-hidden");
    await expect(page.getByTestId("tab-whatMatters")).toHaveCount(0);
    await page.getByTestId("tab-account").click();
    await expect(page.getByTestId("plan-group")).toContainText("The whole email client, forever.");
    await expect(page.getByTestId("plan-offer")).toHaveCount(0);
    await shoot(page, "account-hidden");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("settings-dialog")).toHaveCount(0);
  });

  await scenario("the app: no way into AI, by the mouse, the keys or the palette", async () => {
    const gone = async () => {
      await expect(page.getByTestId("sidebar")).toBeVisible();
      for (const id of ENTRIES) await expect(page.getByTestId(id), id).toHaveCount(0);
    };
    await gone();
    await shoot(page, "app-hidden");
    await openRow(page, 0);
    await focusList(page);
    await page.keyboard.press("ControlOrMeta+Shift+k");
    await expect(page.getByTestId("ask-offer")).toHaveCount(0);
    await expect(page.getByTestId("palette-input")).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+k");
    for (const query of ["ask", "what matters", "summar", "get pro", "settings AI"]) {
      await page.getByTestId("palette-input").fill(query);
      // (the row that searches mail for what was typed says it back)
      await expect(page.locator("[role=option]:not([data-testid=palette-search-row])").filter({ hasText: /\bAI\b|Ask your mail|What matters|Summar|Get Pro|Terno Pro/ }), query).toHaveCount(0);
    }
    await page.keyboard.press("Escape");
    // Calendar's Ask reads nothing with AI (plan 475): it stays, without AI's mark
    await page.getByTestId("open-settings").click();
    await page.getByTestId("tab-calendar").click();
    await page.getByTestId("calendar-use").click();
    await page.keyboard.press("Escape");
    await page.keyboard.press("ControlOrMeta+2");
    await expect(page.getByTestId("calendar-open-ask")).toBeVisible();
    await expect(page.locator("[data-part=quarter-start]")).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+1");
    // kept across a start
    await page.reload();
    await gone();
  });

  await scenario("off again: all of it is back as it was", async () => {
    await openAiTab(page);
    await toggle(page).click();
    await expect(page.getByTestId("ai-provider")).toBeVisible();
    await page.keyboard.press("Escape");
    for (const id of ENTRIES) await expect(page.getByTestId(id), id).toBeVisible();
  });
});
