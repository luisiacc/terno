/**
 * Plan 542: Calendar told once, to the accounts that were here before it: a card in Pro's place, one press to Calendar with
 * its accounts to connect, and never again, whatever happens to Calendar after.
 */
import { axeBothModes, expect, test } from "./fixtures";

// calendars are offered in Dev mode until their providers are checked (plan 475 §3)
test.use({ tips: true, backendOptions: { devAi: { anthropic: "invented-anthropic-key" }, ownerClaims: true, pro: true } });

const SHOTS = process.env.CALENDAR_SHOTS;

test("one card, one press: Calendar on with its accounts to connect, and Pro's card back after", async ({ app: page, server }) => {
  const set = (patch: object) => server.backend.server.invoke("settings.update", patch, { clientId: "setup", origin: "dev" as const });
  const card = page.getByTestId("calendar-offer");
  const pro = page.getByTestId("pro-offer");
  const surface = page.getByTestId("calendar-surface");
  const list = page.getByTestId("calendar-add-dialog");
  const other = await page.context().newPage();
  await other.goto(page.url());
  await other.locator("[data-ready]").waitFor();
  await page.bringToFront();

  await expect(card).toContainText("Your calendar, in Terno");
  await expect(pro).toHaveCount(0);
  await axeBothModes(page, "[data-testid=calendar-offer]");
  if (SHOTS) {
    for (const language of ["en", "es"] as const) {
      await set({ language });
      await page.reload();
      await expect(card.getByTestId("calendar-offer-set-up")).toHaveText(language === "en" ? "Set up Calendar" : "Configurar Calendario");
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.getByTestId("sidebar").screenshot({ path: `${SHOTS}/offer-${language}-${scheme}.png`, animations: "disabled" });
      }
    }
    await page.emulateMedia({ colorScheme: "light" });
    await set({ language: "en" });
    await page.reload();
  }

  await card.getByTestId("calendar-offer-set-up").click();
  await expect(surface).toBeVisible();
  await expect(list.getByRole("button", { name: "Add", exact: true }).first()).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/offer-pressed.png`, animations: "disabled" });
  // the other window has the switch now, and stays in Mail with no card
  await expect(other.getByTestId("surface-switch")).toBeVisible();
  await expect(other.getByTestId("calendar-surface")).toHaveCount(0);
  await expect(other.getByTestId("calendar-offer")).toHaveCount(0);

  // closed without adding: Calendar stays on, and the list doesn't open again by itself
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+1");
  await expect(surface).toHaveCount(0);
  await expect(card).toHaveCount(0);
  await expect(pro).toBeVisible();
  if (SHOTS) await page.getByTestId("sidebar").screenshot({ path: `${SHOTS}/offer-pro.png`, animations: "disabled" });
  await page.keyboard.press("ControlOrMeta+2");
  await expect(surface).toBeVisible();
  await expect(list).toHaveCount(0);

  // turned off again, and in a new launch: it was told once
  await set({ calendarEnabled: false });
  await expect(surface).toHaveCount(0);
  await page.reload();
  await page.locator("[data-ready]").waitFor();
  await expect(pro).toBeVisible();
  await expect(card).toHaveCount(0);
});
