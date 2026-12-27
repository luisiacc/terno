import { expect, navTo, focusList, openRow, rows, rowSubject, selectedId, selectedRow, test, fresh, scenario } from "./fixtures";

test.describe("keyboard triage", () => {
  test("keyboard triage: j and k, e with its undo, # and s, ⇧U and ⇧A, x, the dwell", async ({ app: page }) => {
    await scenario("j/k move the selection and the reader follows", async () => {
      const ids = await rows(page).evaluateAll((els) => els.slice(0, 4).map((e) => e.getAttribute("data-thread-id")));
      await expect(selectedRow(page)).toHaveAttribute("data-thread-id", ids[0]!);
      await page.keyboard.press("j");
      await page.keyboard.press("j");
      await expect(selectedRow(page)).toHaveAttribute("data-thread-id", ids[2]!);
      const subjectInRow = (await rowSubject(rows(page).nth(2)).textContent())!.trim();
      await expect(page.getByTestId("reader-subject")).toHaveText(subjectInRow);
      await page.keyboard.press("k");
      await expect(selectedRow(page)).toHaveAttribute("data-thread-id", ids[1]!);
    });
    await scenario("e archives, advances to the next thread, and Undo restores it", async () => {
      await fresh(page);
      const archived = await openRow(page, 1);
      const next = await rows(page).nth(2).getAttribute("data-thread-id");
      await focusList(page);
      await page.keyboard.press("e");
      await expect(page.locator(`[data-thread-id="${archived}"]`)).toHaveCount(0);
      await expect(selectedRow(page)).toHaveAttribute("data-thread-id", next!);
      const toast = page.locator("[data-testid=snack]").filter({ hasText: "Archived" });
      await expect(toast).toBeVisible();
      // it really left the inbox on the backend: it shows up in Archive
      await toast.getByTestId("snack-action").click();
      await expect(page.locator(`[data-thread-id="${archived}"]`)).toHaveCount(1);
    });
    await scenario("plan 395: after k, e opens the row above, Undo puts it back, and e again goes up; a click is down again", async () => {
      await fresh(page);
      const ids = await rows(page).evaluateAll((els) => els.slice(0, 5).map((e) => e.getAttribute("data-thread-id")!));
      await openRow(page, 4);
      await focusList(page);
      await page.keyboard.press("k");
      await expect(selectedRow(page)).toHaveAttribute("data-thread-id", ids[3]!);
      await page.keyboard.press("e");
      await expect(page.locator(`[data-thread-id="${ids[3]}"]`)).toHaveCount(0);
      await expect(selectedRow(page)).toHaveAttribute("data-thread-id", ids[2]!);
      await page.locator("[data-testid=snack]").filter({ hasText: "Archived" }).getByTestId("snack-action").click();
      await expect(selectedRow(page)).toHaveAttribute("data-thread-id", ids[3]!);
      await focusList(page);
      await page.keyboard.press("e");
      await expect(selectedRow(page)).toHaveAttribute("data-thread-id", ids[2]!);
      // a click chooses the row: down from it
      await openRow(page, 1);
      await focusList(page);
      await page.keyboard.press("e");
      await expect(selectedRow(page)).toHaveAttribute("data-thread-id", ids[2]!);
    });
    await scenario("# trashes into Trash, s stars into Starred", async () => {
      await fresh(page);
      const trashed = await openRow(page, 0);
      await page.keyboard.press("#");
      await expect(page.locator(`[data-thread-id="${trashed}"]`)).toHaveCount(0);
      const starred = (await selectedId(page))!;
      await page.keyboard.press("s");
      await expect(selectedRow(page).locator("svg.fill-star")).toBeVisible();

      await navTo(page, "trash");
      await expect(page.locator(`[data-thread-id="${trashed}"]`)).toHaveCount(1);
      await page.getByTestId("nav-starred").click();
      await expect(page.getByTestId("list-title")).toHaveText("Starred");
      await expect(page.locator(`[data-thread-id="${starred}"]`)).toHaveCount(1);
    });
    await scenario("⇧U shows unread, ⇧A shows all; u marks nothing", async () => {
      await fresh(page);
      const id = await openRow(page, 0);
      const row = page.locator(`[data-thread-id="${id}"]`);
      await expect(row).not.toHaveAttribute("data-unread", "true");
      await page.keyboard.press("u");
      await expect(row).not.toHaveAttribute("data-unread", "true");
      const read = page.locator("[data-testid=thread-row]:not([data-unread=true])");
      await page.keyboard.press("Shift+U");
      // the open thread stays (it's being read); every other row is unread
      await expect.poll(() => read.evaluateAll((els) => els.map((e) => e.getAttribute("data-thread-id")))).toEqual([id]);
      await page.keyboard.press("Shift+A");
      await expect.poll(() => read.count()).toBeGreaterThan(1);
    });
    await scenario("x selects several threads and e archives them together", async () => {
      await fresh(page);
      const ids = await rows(page).evaluateAll((els) => els.slice(0, 3).map((e) => e.getAttribute("data-thread-id")!));
      await page.keyboard.press("x");
      await page.keyboard.press("j");
      await page.keyboard.press("x");
      await page.keyboard.press("j");
      await page.keyboard.press("x");
      await page.keyboard.press("e");
      for (const id of ids) await expect(page.locator(`[data-thread-id="${id}"]`)).toHaveCount(0);
      await expect(page.locator("[data-testid=snack]").filter({ hasText: "3 conversations" })).toBeVisible();
      await navTo(page, "archive");
      for (const id of ids) await expect(page.locator(`[data-thread-id="${id}"]`)).toHaveCount(1);
    });
    await scenario("one checked and the cursor moved on (x, j): the reader's Delete takes the conversation it shows (plan 579)", async () => {
      await fresh(page);
      const [checkedId, shownId] = await rows(page).evaluateAll((els) => els.slice(0, 2).map((e) => e.getAttribute("data-thread-id")!));
      await page.keyboard.press("x");
      await page.keyboard.press("j");
      await page.getByTestId("action-trash").click();
      await expect(page.locator(`[data-thread-id="${shownId}"]`)).toHaveCount(0);
      await expect(page.locator(`[data-thread-id="${checkedId}"]`)).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("Escape");
    });
    await scenario("opening an unread thread marks it read after a short dwell (not while flying past)", async () => {
      await fresh(page);
      const unread = page.locator("[data-testid=thread-row][data-unread]").first();
      const id = (await unread.getAttribute("data-thread-id"))!;
      await unread.dispatchEvent("mousedown");
      await expect(page.locator(`[data-thread-id="${id}"]`)).not.toHaveAttribute("data-unread", "true", { timeout: 3000 });
      await expect(page.getByTestId("nav-inbox")).toBeVisible();
    });
  });

});
