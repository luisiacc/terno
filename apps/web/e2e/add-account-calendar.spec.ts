/**
 * Plan 533: Add account asks what to bring in, Email or Email + Calendar, as two cards over the ways in; what's picked is
 * where the next one starts, and with the calendar one sign-in brings both and turns Calendar on.
 */
import { axeBothModes, expect, test } from "./fixtures";

// calendars are offered in Dev mode until their providers are checked (plan 475 §3)
test.use({ backendOptions: { devAi: { anthropic: "invented-anthropic-key" }, network: true } });

test("Email or Email + Calendar: picked by mouse or keys, kept for next time, one sign-in for both (plan 533)", async ({ app: page, server }, info) => {
  const add = page.getByTestId("sidebar").getByRole("button", { name: "Add account", exact: true });
  const dialog = page.getByTestId("add-account-dialog");
  const mail = dialog.getByRole("radio", { name: "Email", exact: true });
  const both = dialog.getByRole("radio", { name: "Email + Calendar", exact: true });
  await server.backend.server.invoke("settings.update", { calendarEnabled: false }, { clientId: "setup", origin: "dev" as const });
  await page.reload();
  await page.locator("[data-ready]").waitFor();
  await add.click();
  await expect(dialog.getByRole("radiogroup", { name: "What to bring in" })).toBeVisible();
  await expect(mail).toBeChecked();
  // in one column with what's under it, the pair equal
  const [a, b, google] = await Promise.all([mail, both, dialog.getByTestId("connect-gmail")].map(async (x) => (await x.boundingBox())!));
  expect([a!.width, a!.height]).toEqual([b!.width, b!.height]);
  expect(a!.x).toBeCloseTo(google!.x, 0);
  expect(b!.x + b!.width).toBeCloseTo(google!.x + google!.width, 0);

  await both.click();
  await expect(both).toBeChecked();
  await axeBothModes(page, "[data-testid=add-account-dialog]");
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expect(page.locator("html")).toHaveClass(scheme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/);
    await dialog.screenshot({ path: info.outputPath(`bring-${scheme}.png`), animations: "disabled" });
  }
  await page.emulateMedia({ colorScheme: "light" });

  // closed and opened again, it starts where it was left; the arrow keys choose too
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await add.click();
  await expect(both).toBeChecked();
  await both.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(mail).toBeChecked();
  await page.keyboard.press("ArrowRight");
  await expect(both).toBeChecked();

  // the fake Google signs in without saying which permissions it gave: the account is in, its calendar isn't
  await dialog.getByTestId("connect-gmail").click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("snack-message")).toHaveText("someone@gmail.com connected, but not its calendar. Add it in Settings → Calendar.");
  await expect(page.getByTestId("surface-switch")).toBeVisible();
});
