import { sqlDb } from "../../backend-dev/src/server";
import { existsSync, readFileSync } from "node:fs";
import { connect } from "node:net";
import { expect, imapForm, navTo, test, fresh, scenario } from "./fixtures";

test.describe("accounts, settings and command palette", () => {
  test("accounts, tabs and the palette: IMAP, the vertical tabs, every tab, ⌘K, g i and ?", async ({ app: page }) => {
    await scenario("IMAP presets autofill servers; the account is added and appears in the sidebar", async () => {
      await page.getByTestId("sidebar").getByText("Add account").click();
      const dialog = page.getByTestId("add-account-dialog");
      await imapForm(dialog);
      await page.getByTestId("imap-email").fill("ana@icloud.com");
      await expect(page.getByTestId("imap-host")).toHaveValue("imap.mail.me.com");
      await expect(page.getByTestId("smtp-host")).toHaveValue("smtp.mail.me.com");
      // required password: the form is not submitted
      await page.getByTestId("imap-submit").click();
      await expect(dialog).toBeVisible();
      await page.getByTestId("imap-password").fill("app-password");
      await page.getByTestId("imap-submit").click();
      await expect(dialog).toHaveCount(0);
      await expect(page.locator("[data-testid^=nav-account-]").filter({ hasText: "ana@icloud.com" })).toBeVisible();
    });
    await scenario("the settings tab list is vertical: ↓/↑ move between tabs, Esc returns focus to the gear", async () => {
      await fresh(page);
      await page.getByTestId("open-settings").click();
      const general = page.getByTestId("tab-general");
      await expect(page.getByRole("tablist")).toHaveAttribute("aria-orientation", "vertical");
      await general.focus();
      // plan 294: Accounts is the second section
      await page.keyboard.press("ArrowDown");
      await expect(page.getByTestId("tab-accounts")).toBeFocused();
      await expect(page.getByTestId("tab-accounts")).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("ArrowUp");
      await expect(general).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("settings-dialog")).toHaveCount(0);
      await expect(page.getByTestId("open-settings")).toBeFocused();
    });
    await scenario("every settings tab opens from the palette; ⌘, opens settings, also from the search field", async () => {
      await fresh(page);
      // (the others: settings-pass.spec.ts, "every tab is reachable")
      for (const [tab, label] of [["storage", "Storage"]] as const) {
        await page.keyboard.press("Meta+k");
        await page.getByTestId("palette-input").fill(`settings ${label}`);
        await expect(page.getByRole("option", { selected: true })).toHaveAttribute("data-testid", `palette-settings-${tab}`);
        await page.keyboard.press("Enter");
        await expect(page.getByTestId("palette-input")).toHaveCount(0);
        await expect(page.getByTestId(`tab-${tab}`)).toHaveAttribute("aria-selected", "true");
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("settings-dialog")).toHaveCount(0);
      }
      await page.getByTestId("search-input").focus();
      await page.keyboard.press("Meta+Comma");
      // plan 246: where Settings was left (Storage, from the palette)
      await expect(page.getByTestId("tab-storage")).toHaveAttribute("aria-selected", "true");
    });
    await scenario("plan 246: the gear and ⌘, come back to the section, scroll and open rows Settings was left at; a link starts at the top; a reload forgets", async () => {
      await fresh(page);
      const dialog = page.getByTestId("settings-dialog");
      const scroller = page.getByTestId("settings-scroller");
      const top = () => scroller.evaluate((el) => el.scrollTop);
      // the pane's scroll is written as it scrolls (a frame after the wheel)
      const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const close = async () => {
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
      };
      await page.getByTestId("open-settings").click();
      await page.getByTestId("tab-ai").click();
      await scroller.hover();
      await page.mouse.wheel(0, 500);
      await expect.poll(top).toBeGreaterThan(300);
      await settle();
      const at = await top();
      await close();
      await page.getByTestId("open-settings").click();
      await expect(page.getByTestId("tab-ai")).toHaveAttribute("aria-selected", "true");
      expect(Math.abs((await top()) - at)).toBeLessThanOrEqual(1);
      await close();
      await page.keyboard.press("Meta+Comma");
      await expect(page.getByTestId("tab-ai")).toHaveAttribute("aria-selected", "true");
      expect(Math.abs((await top()) - at)).toBeLessThanOrEqual(1);
      await close();
      // a link names its section: from the top, and it's then the place
      await page.keyboard.press("Meta+k");
      await page.getByTestId("palette-input").fill("settings Storage");
      await expect(page.getByRole("option", { selected: true })).toHaveAttribute("data-testid", "palette-settings-storage");
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("tab-storage")).toHaveAttribute("aria-selected", "true");
      expect(await top()).toBe(0);
      // An account has its own page, with a scroll position of its own.
      await page.getByTestId("tab-accounts").click();
      const account = page.getByTestId("settings-account").first();
      const id = await account.getAttribute("data-account-id");
      await account.getByTestId("account-toggle").click();
      await expect(page.getByTestId("accounts-back")).toBeFocused();
      await scroller.evaluate((el) => { el.scrollTop = 375; });
      await settle();
      await close();
      // the palette's plain Settings is the gear's
      await page.keyboard.press("Meta+k");
      await page.getByTestId("palette-input").fill("settings");
      await expect(page.getByRole("option", { selected: true })).toHaveAttribute("data-testid", "palette-settings");
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("tab-accounts")).toHaveAttribute("aria-selected", "true");
      await expect(account).toHaveAttribute("data-account-id", id!);
      await expect(account.getByTestId("account-editor")).toBeVisible();
      await expect.poll(top).toBe(375);
      await close();
      // a new window (here, a reload) starts again at General
      await fresh(page);
      await page.getByTestId("open-settings").click();
      await expect(page.getByTestId("tab-general")).toHaveAttribute("aria-selected", "true");
      expect(await top()).toBe(0);
      await close();
    });
    await scenario("⌘K jumps to a category and runs a search", async () => {
      await fresh(page);
      await page.keyboard.press("Meta+k");
      await page.getByTestId("palette-input").fill("Viajes");
      await expect(page.getByRole("option", { selected: true })).toContainText("Viajes");
      await expect(page.getByRole("option", { selected: true })).not.toContainText("Search");
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("list-title")).toHaveText("Viajes");
      await page.keyboard.press("Meta+k");
      await page.getByTestId("palette-input").fill("presupuesto");
      await page.getByRole("option", { name: /Search mail for “presupuesto”/ }).click();
      await expect(page.getByTestId("search-input")).toHaveValue("presupuesto");
      await expect(page.getByTestId("search-stats")).toBeVisible();
    });
    await scenario("g then i returns to the inbox from anywhere; ? shows the shortcuts", async () => {
      await fresh(page);
      await navTo(page, "archive");
      await expect(page.getByTestId("list-title")).toHaveText("Archive");
      await page.keyboard.press("g");
      await page.keyboard.press("i");
      await expect(page.getByTestId("list-title")).toHaveText("Inbox");
      await page.keyboard.press("?");
      await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
    });
    await scenario("theme switches to dark; Agents shows the MCP setup", async () => {
      await fresh(page);
      await page.getByTestId("open-settings").click();
      await page.getByTestId("tab-appearance").click();
      await page.getByTestId("mode-dark").click();
      await expect(page.locator("html")).toHaveClass(/dark/);
      await page.getByTestId("tab-agents").click();
      await expect(page.getByTestId("mcp-claude")).toContainText("claude mcp add --scope user terno -- '/Applications/Terno.app/Contents/Resources/bin/terno-mcp'");
      await page.reload();
      await expect(page.locator("html")).toHaveClass(/dark/); // persisted before React mounts
    });
  });

  test("Settings → Filters: Created for you, and turn off, edit, delete", async ({ app: page, server }) => {
    await scenario("plan 90: Terno's filters sit under “Created for you”; editing one makes it the user's; Turn all off has an Undo", async () => {
      const ctx = { clientId: "t", origin: "dev" as const };
      const facturas = sqlDb(server.backend.store).get<{ id: number }>("SELECT id FROM categories WHERE name = 'Facturas'")!.id;
      await server.backend.server.invoke("categorize.apply", { categoryId: facturas, scope: { kind: "sender", email: "uber.receipts@uber.com" }, always: true, filterName: "Uber → Facturas" }, ctx);
      await server.backend.server.invoke("categorize.apply", { categoryId: facturas, scope: { kind: "sender", email: "recibos@rappi.com" }, always: true, filterName: "Rappi → Facturas" }, ctx);
      const mine = await server.backend.server.invoke("filters.save", { name: "Boletines", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "fromDomain", op: "equals", value: "news.example" }], actions: [{ type: "archive" }] } }, ctx);
      await page.keyboard.press("Meta+k");
      await page.getByTestId("palette-input").fill("settings filters");
      await page.keyboard.press("Enter");
      const yours = page.getByTestId("settings-filters-yours");
      const auto = page.getByTestId("settings-filters-auto");
      await expect(yours.locator(`[data-filter-id="${mine.id}"]`)).toBeVisible();
      // plan 219: folded under their count, what they are said under it; opened, their rows
      const toggle = auto.getByTestId("settings-filters-auto-toggle");
      await expect(toggle).toHaveText("2 rules created for you");
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(auto).toContainText("Terno made these when you sorted mail. Edit one and it becomes yours.");
      await expect(auto.getByTestId("settings-filter")).toHaveCount(0);
      await toggle.click();
      await expect(auto.getByTestId("settings-filter")).toHaveCount(2);
      // the panel that clips while it moves is the card itself, so its ring and depth are never cut (Codex review)
      expect(await auto.locator("[data-slot=collapsible-panel]").evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe("none");

      // Turn all off, then Undo: both back on
      await auto.getByTestId("settings-filters-auto-off").click();
      await expect.poll(async () => (await server.backend.server.invoke("filters.list", {}, ctx)).filter((f) => f.auto && f.enabled).length).toBe(0);
      await expect(page.locator("[data-testid=snack]").filter({ hasText: "Turned off 2 rules" })).toBeVisible();
      await auto.getByRole("button", { name: "Undo turning them off" }).click();
      await expect.poll(async () => (await server.backend.server.invoke("filters.list", {}, ctx)).filter((f) => f.auto && f.enabled).length).toBe(2);

      // saved in the builder without a change: still Terno's (rules compare as rules, not as text)
      await auto.getByRole("button", { name: "Edit “Uber → Facturas”" }).click();
      // plan 219: opened on one of Terno's, their group starts open, under its count
      const group = page.getByTestId("filters-auto-heading");
      await expect(group).toHaveText("2 rules created for you");
      await expect(group).toHaveAttribute("aria-expanded", "true");
      await page.getByTestId("filter-save").click();
      // saved, the builder starts a new rule and says what it saved (a snack would sit under the dialog)
      await expect(page.getByTestId("filter-saved")).toHaveText("Saved “Uber → Facturas”.");
      await expect(page.getByTestId("filter-name")).toHaveValue("");
      expect((await server.backend.server.invoke("filters.list", {}, ctx)).find((f) => f.name === "Uber → Facturas")?.auto).toBe(true);
      // edited in the builder: the user's now
      await page.getByTestId("filter-item").filter({ hasText: "Uber → Facturas" }).getByRole("button").first().click();
      await expect(page.getByTestId("filter-saved")).toBeEmpty();
      await page.getByTestId("filter-name").fill("Uber receipts");
      await page.getByTestId("filter-save").click();
      await expect.poll(async () => (await server.backend.server.invoke("filters.list", {}, ctx)).find((f) => f.name === "Uber receipts")?.auto).toBe(false);
      await expect(group).toHaveText("1 rule created for you");
      await page.keyboard.press("Escape");
      await expect(yours).toContainText("Uber receipts");
      // back from the builder, still open as it was left, its count as it is now
      await expect(toggle).toHaveText("1 rule created for you");
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(auto.getByTestId("settings-filter")).toHaveCount(1);
      // a new rule from here: Terno's are folded away until asked for
      await page.getByTestId("settings-filter-new").click();
      await expect(group).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByTestId("filter-item").filter({ hasText: "Rappi → Facturas" })).toHaveCount(0);
      await group.click();
      await expect(page.getByTestId("filter-item").filter({ hasText: "Rappi → Facturas" })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("tab-filters")).toHaveAttribute("aria-selected", "true");
    });
    await scenario("Settings → Filters: turn off, edit in the builder (closing comes back), delete after confirming", async () => {
      await fresh(page);
      const ctx = { clientId: "t", origin: "dev" as const };
      const f = await server.backend.server.invoke("filters.save", { name: "Boletines", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "fromDomain", op: "equals", value: "news.example" }], actions: [{ type: "archive" }] } }, ctx);
      await page.keyboard.press("Meta+k");
      await page.getByTestId("palette-input").fill("settings filters");
      await page.keyboard.press("Enter");
      const row = page.locator(`[data-filter-id="${f.id}"]`);
      await expect(row).toContainText("Domain is “news.example”");
      await row.getByRole("switch", { name: "Turn on “Boletines”" }).click();
      await expect.poll(async () => (await server.backend.server.invoke("filters.list", {}, ctx)).find((x) => x.id === f.id)!.enabled).toBe(false);
      await row.getByRole("button", { name: "Edit “Boletines”" }).click();
      await expect(page.getByTestId("filter-name")).toHaveValue("Boletines");
      await page.getByTestId("filter-name").fill("Boletines semanales");
      await page.getByTestId("filter-save").click();
      await expect.poll(async () => (await server.backend.server.invoke("filters.list", {}, ctx)).filter((x) => x.id === f.id).map((x) => [x.name, x.enabled])).toEqual([["Boletines semanales", false]]);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("tab-filters")).toHaveAttribute("aria-selected", "true");
      await row.getByRole("button", { name: "Delete “Boletines semanales”" }).click();
      await page.getByTestId("settings-filter-delete-dialog-confirm").click();
      await expect(row).toHaveCount(0);
      expect((await server.backend.server.invoke("filters.list", {}, ctx)).some((x) => x.id === f.id)).toBe(false);
    });
  });

});

test.describe("agents", () => {
  test.use({ backendOptions: { agentSocket: true } });

  test("Settings → Agents: on by default at read only, at the level chosen; the token cuts agents off, and so does turning it off (plan 183)", async ({ app: page, server }) => {
    const { socketPath, tokenPath } = server.agents!;
    const handshake = (token: string) => {
      const agent = connect(socketPath);
      const closed = new Promise<void>((r) => agent.once("close", () => r()));
      return new Promise<{ reply: string; closed: Promise<void> }>((r) => agent.once("data", (d) => r({ reply: String(d), closed })).write(`${token}\n`));
    };
    await page.getByTestId("open-settings").click();
    await page.getByTestId("tab-agents").click();
    // on by default (owner, 2026-11-24), at read only
    const allow = page.getByRole("switch", { name: "Allow agents" });
    await expect(allow).toBeChecked();
    await expect(page.getByTestId("agents-token-row")).toContainText("0 agents connected");
    await expect(page.getByTestId("agents-access")).toHaveText("Read only");
    const old = readFileSync(tokenPath, "utf8");
    const first = await handshake(old);
    expect(first.reply).toContain('"ok":true');
    await page.getByTestId("tab-general").click();
    await page.getByTestId("tab-agents").click();
    await expect(page.getByTestId("agents-token-row")).toContainText("1 agent connected");
    await page.getByRole("button", { name: "Change token" }).click();
    await first.closed;
    await expect(page.getByTestId("agents-token-row")).toContainText("0 agents connected");
    expect(readFileSync(tokenPath, "utf8")).not.toBe(old);

    // the level round-trips
    await page.getByTestId("agents-access").click();
    await page.getByTestId("agents-access-organize").click();
    await expect(page.getByText("Also archive, mark, categorize, create filters and drafts, and change your calendar's events. Nothing is sent.")).toBeVisible();
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await page.keyboard.press("Meta+Comma");
    await page.getByTestId("tab-agents").click();
    await expect(page.getByTestId("agents-access")).toHaveText("Read and organize");

    // off cuts a connected agent and leaves nothing behind
    const second = await handshake(readFileSync(tokenPath, "utf8"));
    expect(second.reply).toContain('"ok":true');
    await page.getByRole("switch", { name: "Allow agents" }).click();
    await second.closed;
    // off: no connector, nothing to manage, but the setup is there to copy, for other apps too
    await expect(page.getByRole("switch", { name: "Allow agents" })).not.toBeChecked();
    await expect(page.getByTestId("agents-token-row")).toHaveCount(0);
    await expect(page.getByTestId("agents-access")).toHaveCount(0);
    expect(existsSync(tokenPath)).toBe(false);
    await expect(page.getByTestId("mcp-other")).toContainText('"command": "/Applications/Terno.app/Contents/Resources/bin/terno-mcp"');
  });
});
