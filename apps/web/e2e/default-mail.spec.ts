/**
 * Plan 313: Terno as the default email app, driven by a stand-in for main (render-probe builds): Settings → General's row
 * and the once-per-install question, in light and dark, with axe; and an email link from another app as main hands it
 * over, opening a new message with what it says. The real LaunchServices and the packaged ways in are apps/desktop's
 * links.smoke.ts.
 */
import type { Page } from "@playwright/test";
import { axeBothModes, expect, fresh, scenario, stabilize, stripItem, test } from "./fixtures";

type State = { can: boolean; isDefault: boolean; current: string | null };

/** Installs the stand-in: `state` answers, `make` makes Terno the default (or, with `refuse`, LaunchServices says no). */
async function fakeMain(page: Page, initial: State, o: { refuse?: boolean } = {}) {
  await page.evaluate(
    ({ initial, refuse }) => {
      const w = window as unknown as { __dm: { state: unknown; makes: number }; __terno: { defaultMailBridge(b: unknown): void } };
      const dm = (w.__dm = { state: initial, makes: 0 });
      w.__terno.defaultMailBridge({
        state: async () => dm.state,
        make: async () => {
          dm.makes++;
          if (refuse) return { ok: false, state: dm.state };
          dm.state = { ...(dm.state as object), isDefault: true, current: "Terno" };
          return { ok: true, state: dm.state };
        },
      });
    },
    { initial, refuse: o.refuse ?? false },
  );
}
const makes = (page: Page) => page.evaluate(() => (window as unknown as { __dm: { makes: number } }).__dm.makes);
const draft = (page: Page) => page.evaluate(() => (window as unknown as { __terno: { draft(): { toText: string; ccText: string; bccText: string; subject: string; mode: string } | undefined } }).__terno.draft() ?? null);
const MAIL: State = { can: true, isDefault: false, current: "Mail" };

test("plan 313: Default email app in Settings, the one question, and an email link opening a new message", async ({ app: page }, info) => {
  await scenario("Settings → General: which app opens email links, Make default, then Terno with no button; light and dark, axe", async () => {
    await page.evaluate(() => localStorage.setItem("terno:default-mail-offered", "1"));
    await fakeMain(page, MAIL);
    await page.keyboard.press("Meta+Comma");
    const row = page.getByTestId("default-mail-row");
    await expect(row).toContainText("Default email app");
    await expect(row).toContainText("Email links in other apps open in Mail.");
    const make = page.getByTestId("default-mail-make");
    await expect(make).toHaveAccessibleName("Make default");
    await stabilize(page);
    await row.screenshot({ path: info.outputPath("row-light.png") });
    await page.emulateMedia({ colorScheme: "dark" });
    await row.screenshot({ path: info.outputPath("row-dark.png") });
    await page.emulateMedia({ colorScheme: "light" });
    await page.getByTestId("general-tab").screenshot({ path: info.outputPath("general-light.png") });
    await axeBothModes(page, "[data-testid=default-mail-row]");
    await make.click();
    expect(await makes(page)).toBe(1);
    await expect(page.getByTestId("default-mail-value")).toHaveText("Terno");
    await expect(make).toHaveCount(0);
    await expect(row).toContainText("Email links in other apps start a new message in Terno.");
    await expect(page.getByTestId("snack-message")).toContainText("Terno is now your default email app");
    await page.emulateMedia({ colorScheme: "dark" });
    await row.screenshot({ path: info.outputPath("row-default-dark.png") });
    await page.emulateMedia({ colorScheme: "light" });
    await axeBothModes(page, "[data-testid=default-mail-row]");
    await page.keyboard.press("Escape");
  });

  await scenario("LaunchServices refuses: it says so and where else to choose Terno", async () => {
    await fresh(page);
    await fakeMain(page, MAIL, { refuse: true });
    await page.keyboard.press("Meta+Comma");
    await page.getByTestId("default-mail-make").click();
    await expect(page.getByTestId("snack-message")).toContainText("Couldn’t make Terno your default email app");
    await expect(page.getByTestId("snack-message")).toContainText("Mail → Settings → General → Default email reader");
    await expect(page.getByTestId("default-mail-make")).toBeVisible();
    await page.keyboard.press("Escape");
  });

  await scenario("the question, once, with mail showing: Make default makes it; it doesn't come back", async () => {
    await page.evaluate(() => localStorage.removeItem("terno:default-mail-offered"));
    await fresh(page);
    await fakeMain(page, MAIL);
    const snack = page.getByTestId("snack-message");
    await expect(snack).toContainText("Open email links in Terno?");
    await expect(snack).toContainText("Email addresses you click in Safari and other apps will start a new message here.");
    // held while it's read: focus in the dock pauses its countdown, as for anyone on the keyboard
    const make = page.getByTestId("snack-action");
    await expect(make).toHaveAccessibleName("Make default");
    await make.focus();
    await axeBothModes(page, "[data-testid=snack-dock]");
    // (no stabilize: it hides the dock this is about)
    await page.screenshot({ path: info.outputPath("offer-light.png") });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.screenshot({ path: info.outputPath("offer-dark.png") });
    await page.emulateMedia({ colorScheme: "light" });
    await make.click();
    expect(await makes(page)).toBe(1);
    await expect(snack).toContainText("Terno is now your default email app");
    await fresh(page);
    await fakeMain(page, MAIL);
    await page.waitForTimeout(2500);
    await expect(page.getByText("Open email links in Terno?")).toHaveCount(0);
  });

  await scenario("an email link from another app: a new message with To, Cc, subject and body, Settings closed for it, typing in the body", async () => {
    await fresh(page);
    await page.keyboard.press("Meta+Comma");
    await expect(page.getByTestId("general-tab")).toBeVisible();
    await page.evaluate(() =>
      (window as unknown as { __terno: { openMailto(d: unknown): void } }).__terno.openMailto({ to: "ana@x.test, bo@x.test", cc: "cy@x.test", bcc: "", subject: "Lunch on Friday", body: "Are you free?" }),
    );
    await expect(page.getByTestId("general-tab")).toHaveCount(0);
    await expect.poll(() => draft(page)).toMatchObject({ mode: "new", toText: "ana@x.test, bo@x.test", ccText: "cy@x.test", subject: "Lunch on Friday" });
    await expect(page.getByTestId("compose-cc")).toBeVisible();
    await expect(page.getByTestId("compose-subject")).toHaveValue("Lunch on Friday");
    await expect(page.getByTestId("compose-body")).toContainText("Are you free?");
    await expect(page.getByTestId("compose-body")).toBeFocused();
    await stabilize(page);
    await page.screenshot({ path: info.outputPath("mailto-draft-light.png") });
    await page.keyboard.type(" Hi.");
    await expect(page.getByTestId("compose-body")).toContainText("Hi.");
  });

  await scenario("links one after another leave one draft: an untouched one goes, a written one stays among the drafts", async () => {
    await fresh(page);
    const open = (d: object) => page.evaluate((d) => (window as unknown as { __terno: { openMailto(d: unknown): void } }).__terno.openMailto(d), { to: "", cc: "", bcc: "", body: "", ...d });
    await open({ to: "first@x.test", subject: "Untouched link" });
    await expect.poll(() => draft(page)).toMatchObject({ subject: "Untouched link" });
    await open({ to: "second@x.test", subject: "Written link" });
    await expect.poll(() => draft(page)).toMatchObject({ subject: "Written link" });
    await page.keyboard.type("Some words");
    await expect(page.getByTestId("compose-body")).toContainText("Some words");
    await open({ to: "third@x.test", subject: "Third link" });
    await expect.poll(() => draft(page)).toMatchObject({ subject: "Third link" });
    await expect(await stripItem(page, "second@x.test")).toHaveCount(1);
    await expect(page.getByTestId("strip-item").filter({ hasText: "first@x.test" })).toHaveCount(0);
  });
});
