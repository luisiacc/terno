/**
 * Plan 484: Settings → Accounts' "Also reaches you at", pictured in light and dark for the plan's record and axe-checked in
 * both (ROUTES_SHOTS=<dir>). Its behaviour is the unit test's (account-routes.test.tsx); this is the row among its neighbours.
 */
import { join } from "node:path";
import { sqlDb } from "../../backend-dev/src/server";
import { axeBothModes, expect, freshStart, test } from "./fixtures";

test("plan 484: an account's learned addresses, pictured", async ({ app: page, server }) => {
  const shots = process.env.ROUTES_SHOTS;
  test.skip(!shots, "pictures only when asked for");
  const db = sqlDb(server.backend.store);
  const account = db.get<{ id: number }>("SELECT id FROM accounts ORDER BY position, id LIMIT 1")!.id;
  db.run("INSERT INTO routes (account_id, address, learned_at) VALUES (?, 'support@example.com', 2), (?, 'sales@example.com', 1)", account, account);
  await freshStart(page);
  await page.keyboard.press("ControlOrMeta+Comma");
  await page.getByTestId("tab-accounts").click();
  const item = page.locator(`[data-testid=settings-account][data-account-id="${account}"]`);
  await item.getByTestId("account-toggle").click();
  const row = item.getByTestId("account-routes");
  await expect(row.getByTestId("account-route")).toHaveText(["support@example.com", "sales@example.com"]);
  await row.scrollIntoViewIfNeeded();
  await axeBothModes(page, '[data-testid="account-part-mailbox"]');
  for (const mode of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: mode });
    await page.screenshot({ path: join(shots!, `routes-${mode}.png`) });
  }
});
