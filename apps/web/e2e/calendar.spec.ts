/**
 * Plan 475: Calendar. Off by default (no switch, its keys do nothing); on in Settings → Calendar, the sidebar's switch,
 * ⌘2 / ⌘1 and g c / g m go between Mail and Calendar, and Mail is where it was. An event made with c, named and saved,
 * shows in Day, Week, Month and List; Delete removes it and ⌘Z puts it back exactly. In a reply, the palette's Insert free
 * times… puts a free stretch of this week at the caret, as text.
 */
import type { Page } from "@playwright/test";
import { axeBothModes, expect, focusList, openRow, scenario, selectedId, test } from "./fixtures";

const SHOTS = process.env.CALENDAR_SHOTS;

const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.screenshot({ path: `${SHOTS}/${name}-light.png` });
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await page.screenshot({ path: `${SHOTS}/${name}-dark.png` });
  await page.emulateMedia({ colorScheme: "light" });
};

test.describe("calendar", () => {
  test("off by default; on in Settings; Mail or Calendar keeps Mail's place; an event made, shown in every view, deleted and undone", async ({ app: page }) => {
    const surface = page.getByTestId("calendar-surface");
    const events = page.getByTestId("calendar-event");

    await scenario("off by default: no switch, and ⌘2 stays in Mail", async () => {
      await expect(page.getByTestId("surface-switch")).toHaveCount(0);
      await page.keyboard.press("Meta+2");
      await expect(surface).toHaveCount(0);
    });

    const opened = await openRow(page, 1);

    await scenario("turned on in Settings → Calendar", async () => {
      await page.getByTestId("open-settings").click();
      await page.getByTestId("tab-calendar").click();
      await expect(page.getByTestId("calendar-use")).not.toBeChecked();
      await expect(page.getByTestId("calendar-list")).toHaveCount(0);
      await page.getByTestId("calendar-use").click();
      // the Terno calendar made for it
      await expect(page.getByTestId("calendar-list").locator("[data-testid^=calendar-item-]").first()).toBeVisible();
      await shot(page, "settings");
      await axeBothModes(page, "[data-testid=settings-dialog]");
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("surface-switch")).toBeVisible();
    });

    await scenario("the switch shows Calendar over Mail; ⌘1 and g c / g m switch; Mail is as it was", async () => {
      await page.getByTestId("surface-calendar").click();
      await expect(surface).toBeVisible();
      await expect(page.getByTestId("calendar-time-grid")).toBeVisible();
      await expect(page.getByTestId("calendar-range")).not.toBeEmpty();
      await page.keyboard.press("Meta+1");
      await expect(surface).toHaveCount(0);
      expect(await selectedId(page)).toBe(opened);
      await page.keyboard.press("g");
      await page.keyboard.press("c");
      await expect(surface).toBeVisible();
      await page.keyboard.press("g");
      await page.keyboard.press("m");
      await expect(surface).toHaveCount(0);
      expect(await selectedId(page)).toBe(opened);
      await page.keyboard.press("Meta+2");
      await expect(surface).toBeVisible();
    });

    await scenario("c makes an event: named, saved with Enter, shown in the week", async () => {
      await page.keyboard.press("c");
      const title = page.getByTestId("calendar-title");
      await expect(title).toBeFocused();
      await title.fill("Design review");
      await title.press("Enter");
      await expect(page.getByTestId("snack-message")).toHaveText("Added “Design review”");
      await expect(events.filter({ hasText: "Design review" })).toHaveCount(1);
      await shot(page, "week-inspector");
      await axeBothModes(page, "[data-testid=calendar-surface]");
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("calendar-inspector")).toHaveCount(0);
    });

    await scenario("Day, Month and List show it too", async () => {
      for (const [key, testId] of [["d", "calendar-time-grid"], ["m", "calendar-month"], ["l", "calendar-agenda"]] as const) {
        await page.keyboard.press(key);
        await expect(page.getByTestId(testId)).toBeVisible();
        await expect(events.filter({ hasText: "Design review" })).toHaveCount(1);
        if (key !== "d") await shot(page, key === "m" ? "month" : "list");
      }
      await page.keyboard.press("w");
      await shot(page, "week");
    });

    await scenario("Delete removes it; ⌘Z puts it back", async () => {
      await events.filter({ hasText: "Design review" }).click();
      await expect(page.getByTestId("calendar-inspector")).toBeVisible();
      await page.getByTestId("calendar-delete").click();
      await expect(events.filter({ hasText: "Design review" })).toHaveCount(0);
      await page.keyboard.press("Meta+z");
      await expect(events.filter({ hasText: "Design review" })).toHaveCount(1);
    });

    await scenario("in a reply, Insert free times… puts a free stretch at the caret (plan 475 §6.3)", async () => {
      await page.keyboard.press("Meta+1");
      await expect(surface).toHaveCount(0);
      await focusList(page);
      await page.keyboard.press("r");
      const body = page.getByTestId("compose-body");
      await expect(body).toBeFocused();
      await page.keyboard.type("Could we meet ");
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByTestId("palette-input").fill("free times");
      await expect(page.getByRole("option", { selected: true })).toHaveAttribute("data-testid", "palette-draft-free-times");
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("palette-page")).toContainText("Free in the next 7 days");
      const first = page.getByTestId("palette-free-0");
      await expect(first).toBeVisible();
      const text = (await first.innerText()).trim();
      await shot(page, "free-times");
      await axeBothModes(page, "[role=dialog]");
      // a search narrows the rows: "All of these" goes, and Enter puts in only the one found (Astra's review #3)
      await expect(page.getByTestId("palette-free-all")).toBeVisible();
      const second = (await page.getByTestId("palette-free-1").innerText()).trim();
      await page.getByTestId("palette-input").fill(text);
      await expect(page.getByTestId("palette-free-all")).toHaveCount(0);
      await expect(page.getByRole("option", { selected: true })).toHaveText(text);
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("palette-input")).toHaveCount(0);
      await expect(body).toContainText(`Could we meet ${text}`);
      await expect(body).not.toContainText(second);
      await expect(body).toBeFocused();
      await page.keyboard.press("Escape");
      await openRow(page, 1);
    });

    await scenario("turned off: Calendar goes, Mail shows where it was", async () => {
      await page.keyboard.press("Meta+,");
      await page.getByTestId("tab-calendar").click();
      await page.getByTestId("calendar-use").click();
      await page.keyboard.press("Escape");
      await expect(surface).toHaveCount(0);
      await expect(page.getByTestId("surface-switch")).toHaveCount(0);
      expect(await selectedId(page)).toBe(opened);
    });
  });
});
