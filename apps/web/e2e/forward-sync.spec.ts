/**
 * Plan 321 §8 in the page: forwarding where categories and filters sync. A Mac paired with another needs the share
 * object, which the e2e stand-in hasn't, so the backend's forwarding state is scripted here (its answers and its
 * `forwardSync` events); the take-over itself is the backend's (forward-takeover.int.test.ts, two Macs) and the real
 * Worker's (apps/cloud/test/share-homes.test.ts).
 */
import type { ForwardHomeState, ForwardSyncState } from "@terno/core";
import { axeBothModes, expect, test } from "./fixtures";
import { sqlDb } from "../../backend-dev/src/server";

const SETUP = { clientId: "setup", origin: "dev" as const };
const ANA = { name: "Ana", email: "ana@books.test" };
const SINCE = Date.UTC(2026, 10, 3, 16);

test.describe("forwarding where categories and filters sync (plan 321)", () => {
  test("a forward turned on from the other Mac asks here; the dialog says where forwards go from and moves them; a home away is offered; Filters lists what isn't active here; axe-clean light and dark", async ({ app: page, server }) => {
    const backend = server.backend;
    const cat = sqlDb(backend.store).get<{ id: number }>("SELECT id FROM categories WHERE name = 'Facturas'")!.id;
    await backend.server.invoke("categories.setForward", { categoryId: cat, forward: { addresses: [ANA], enabled: true } }, SETUP);
    const accountId = (await backend.store.accounts.list())[0]!.id;
    const home = (o: Partial<ForwardHomeState> = {}): ForwardHomeState => ({ accountId, home: { self: true, device: null }, holding: false, away: null, unsure: null, devices: [{ installId: "inst_laptop01", name: "Laptop" }], ...o });
    let state: ForwardSyncState = { accounts: [home()], rules: [{ kind: "category", id: cat, name: "Facturas", to: [ANA], unapproved: [accountId], turnedOnFrom: "Laptop", tooLarge: false }], localOnly: false };
    backend.forwardSyncState = async () => state;
    const say = (next: ForwardSyncState) => {
      state = next;
      backend.server.emit("forwardSync", next);
    };
    say(state);

    // above the list: turned on from the laptop, asked here
    const prompt = page.getByTestId("forward-turn-on");
    await expect(prompt).toContainText("Forward new mail from Facturas to Ana was turned on from Laptop. Turn it on here?");
    await axeBothModes(page, "[data-testid=forward-turn-on]");
    let approved: unknown = null;
    backend.categorySync.approve = async (rule) => {
      approved = rule;
      state = { ...state, rules: [{ ...state.rules[0]!, unapproved: [], turnedOnFrom: "Laptop" }] };
      return true;
    };
    await prompt.getByTestId("forward-turn-on-button").click();
    await expect(page.getByTestId("snack").filter({ hasText: "Forwarding is on for this Mac too" })).toBeVisible();
    await expect(prompt).toHaveCount(0);
    expect(approved).toEqual({ kind: "category", id: cat });

    // the forward's dialog: sent from this Mac, with the laptop to move them to
    await page.getByTestId(`nav-category-${cat}`).click({ button: "right" });
    await page.getByTestId("category-menu-forward").click();
    const dialog = page.getByTestId("category-forward-dialog");
    await expect(dialog.getByTestId("forward-home-line")).toHaveText("Forwards are sent from this Mac. Choose the device that’s on most.");
    await expect(dialog.getByTestId("forward-home-picker")).toHaveText(/This Mac/);
    await axeBothModes(page, "[data-testid=category-forward-dialog]");
    let moved: unknown = null;
    backend.forwardHomes.move = async (account, to) => {
      moved = [account, to];
      say({ ...state, accounts: [home({ home: { self: false, device: "Laptop" }, devices: [] })] });
      return { ok: true as const };
    };
    await dialog.getByTestId("forward-home-picker").click();
    await page.getByRole("option", { name: "Laptop" }).click();
    await expect(page.getByTestId("snack").filter({ hasText: "Forwards are sent from Laptop now" })).toBeVisible();
    expect(moved).toEqual([accountId, "inst_laptop01"]);
    await expect(dialog.getByTestId("forward-home-line")).toHaveText("Forwards are sent from Laptop. Choose the device that’s on most. Change this on Laptop.");
    await axeBothModes(page, "[data-testid=category-forward-dialog]");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // the laptop away a day: offered above the list, and what a take-over left is put to the person
    say({ ...state, accounts: [home({ home: { self: false, device: "Laptop" }, away: { device: "Laptop", since: SINCE, forwards: [{ name: "Facturas", to: [ANA] }] }, devices: [] })] });
    const away = page.getByTestId("forward-takeover");
    await expect(away).toContainText("Forwards from Laptop haven’t gone out since");
    // plan 426: what taking it over forwards from here, by address, before the person takes it
    await expect(away).toContainText("This Mac would forward new mail from Facturas to ana@books.test");
    await expect(away.getByTestId("forward-takeover-take")).toHaveText("Send them from this Mac");
    await axeBothModes(page, "[data-testid=forward-takeover]");
    say({ ...state, accounts: [home({ unsure: { device: "Laptop", count: 3, from: SINCE, to: SINCE + 3_600_000 }, devices: [] })] });
    const unsure = page.getByTestId("forward-unsure");
    await expect(unsure).toContainText("Up to 3 messages from");
    await expect(unsure).toContainText("may not have been forwarded from Laptop.");
    await axeBothModes(page, "[data-testid=forward-unsure]");
    say({ ...state, accounts: [home({ devices: [] })] });
    await expect(unsure).toHaveCount(0);

    // Settings → Filters: a synced filter that isn't active here, and why
    backend.categorySync.inactive = async () => [{ syncId: "s-1", name: "Receipts to Archive", reason: "filters.inactive.account" }];
    await page.getByTestId("open-settings").click();
    await page.getByTestId("tab-filters").click();
    const inactive = page.getByTestId("settings-filters-inactive");
    await expect(inactive).toContainText("Not active on this Mac");
    await expect(inactive.getByTestId("settings-filter-inactive")).toContainText("Receipts to Archive");
    await expect(inactive.getByTestId("settings-filter-inactive")).toContainText("This filter is for an account that isn't on this device.");
    await axeBothModes(page, "[data-testid=settings-filters-inactive]");
  });
});
