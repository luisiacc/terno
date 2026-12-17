import { join } from "node:path";
import { axeBothModes, expect, freshStart, scenario, test } from "./fixtures";

const dev = { clientId: "setup", origin: "dev" as const };
const shots = process.env.SIGNATURE_IMPORT_SHOTS;

test("Gmail signature sources stay readable and import from the chosen mailbox", { tag: "@design" }, async ({ app: page, server, design }) => {
  const { backend } = server;
  const { accounts } = backend.store;
  const [personal, work] = (await accounts.list()).filter((a) => a.kind === "gmail");
  const support = { email: "support@example.test", name: "Support", isDefault: false };
  const studio = { ...support, email: "studio@example.test", name: "Studio" };
  await accounts.update(personal!.id, { sendAs: [support, studio] });
  // The menu geometry and contrast vary by design. Fetching and saving a signature run once.
  const checkImport = design === "macos";
  let failImport = false;
  let ready = Promise.resolve();
  const withSlowGmail = async (step: () => Promise<void>) => {
    let resume!: () => void;
    ready = new Promise<void>((resolve) => { resume = resolve; });
    try { await step(); } finally { resume(); }
  };
  if (checkImport) for (const owner of [personal!, work!]) {
    const provider = (await backend.provider(owner.id))!;
    provider.signatures = async () => {
      await ready;
      if (failImport) throw new Error("Gmail unavailable");
      const picture = owner === personal ? '<img src="cid:missing">' : "";
      return [
        { primary: true, email: owner.email, html: "<div>" + owner.displayName + " primary</div>" + picture },
        ...(owner === work ? [{ primary: false, email: support.email, html: "<div>" + owner.displayName + " support</div>" }] : []),
      ];
    };
  }
  await freshStart(page);
  await page.keyboard.press("ControlOrMeta+Comma");
  await page.getByTestId("tab-signatures").click();
  const trigger = page.getByTestId("settings-signature-import");
  const triggerWidth = () => trigger.evaluate((button) => button.getBoundingClientRect().width);
  const items = page.getByTestId("settings-signature-import-account");
  const menu = page.getByRole("menu").filter({ has: items.first() });
  const fits = async () => {
    await expect(menu).toBeVisible();
    // An in-flow marker can add a flex gap only to unfocused rows and shift the text on navigation.
    expect(await menu.evaluate((panel) => {
      const labels = panel.querySelectorAll('[data-slot="dropdown-menu-label"] > :last-child, [role="menuitem"] bdi');
      const starts = Array.from(labels, (label) => label.getClientRects()[0]!.left);
      return Math.max(...starts) - Math.min(...starts);
    })).toBeLessThan(1);
    // Measure the glyphs themselves. A flex row can be inside the popup while its text paints over the next row.
    expect(await items.evaluateAll((rows) => rows.every((row) => {
      const box = row.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(row);
      const text = range.getBoundingClientRect();
      return box.height >= 28 && text.top >= box.top - 1 && text.bottom <= box.bottom + 1 &&
        text.left >= box.left - 1 && text.right <= box.right + 1 && row.scrollWidth <= row.clientWidth + 1;
    }))).toBe(true);
  };
  const capture = async (name: "menu" | "shared" | "busy" | "empty") => {
    if (!shots) return;
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect.poll(() => page.locator("html").evaluate((el) => el.classList.contains("dark"))).toBe(colorScheme === "dark");
      const path = join(shots, name + "-" + colorScheme + ".png");
      if (name === "busy" || name === "empty") {
        await page.getByTestId("signatures-tab").screenshot({ path, animations: "disabled" });
        continue;
      }
      const bounds = (await menu.boundingBox())!;
      const top = (await trigger.boundingBox())!.y - 8;
      await page.screenshot({ path, animations: "disabled", scale: "device",
        clip: { x: bounds.x - 20, y: top, width: bounds.width + 40, height: bounds.y + bounds.height + 20 - top } });
    }
    await page.emulateMedia({ colorScheme: "light" });
  };

  await scenario("four sources, keyboard navigation and Escape", async () => {
    const triggerFill = () => trigger.evaluate((button) => getComputedStyle(button).backgroundColor);
    const idle = await triggerFill();
    await trigger.click();
    await expect(items).toHaveCount(4);
    await expect(menu).toBeFocused();
    expect(await trigger.evaluate((button) => button.getBoundingClientRect().height)).toBeGreaterThanOrEqual(32);
    await capture("menu");
    await fits();
    await axeBothModes(page, '[data-slot="dropdown-menu-content"]');
    await page.mouse.move(0, 0);
    await page.keyboard.press("s");
    await expect(items.nth(1)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    // Typeahead clears the Tab ring. A quiet fill still shows where the next key goes.
    await expect.poll(triggerFill).not.toBe(idle);
  });

  if (checkImport) await scenario("the busy trigger keeps focus when the chosen address has no signature", async () => {
    const width = await triggerWidth();
    await withSlowGmail(async () => {
      await trigger.press("ArrowDown");
      await expect(items.first()).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowDown");
      await expect(items.nth(2)).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(trigger).toHaveAttribute("aria-busy", "true");
      await expect(trigger).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(menu).toHaveCount(0);
      await page.keyboard.press("ArrowDown");
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
      expect(Math.abs(await triggerWidth() - width)).toBeLessThan(1);
      await capture("busy");
    });
    await expect(page.getByTestId("settings-signature-import-said")).toContainText(studio.email);
    await expect(trigger).toBeFocused();
  });

  await scenario("a shared alias and a long address in a smaller window", async () => {
    await page.setViewportSize({ width: 1100, height: 700 });
    const long = "production-and-client-services@international.example.test";
    await accounts.update(work!.id, { sendAs: [support, { ...studio, email: long }] });
    await backend.emitAccounts();
    await trigger.press("ArrowDown");
    await expect(items).toHaveCount(6);
    await expect(items.first()).toBeFocused();
    for (const [item, owner] of [[items.first(), personal!], [items.nth(3), work!]] as const) {
      await expect(item).toHaveAccessibleName("Import from " + owner.email + " Primary");
    }
    await page.keyboard.press("End");
    await expect(items.last()).toBeFocused();
    await expect(items.last()).toContainText(long);
    await capture("shared");
    await fits();
    for (const [item, owner] of [[items.nth(1), personal!], [items.nth(4), work!]] as const) {
      await expect(item).toContainText("via " + owner.email);
      await expect(item).toHaveAccessibleName("Import from " + support.email + " via " + owner.email);
    }
    await page.keyboard.press("ArrowUp");
    await expect(items.nth(4)).toBeFocused();
    await axeBothModes(page, '[data-slot="dropdown-menu-content"]');
    if (!checkImport) return;
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("signature-body")).toContainText(work!.displayName + " support");
    await expect(page.getByTestId("signature-name")).toBeFocused();
    const [saved] = await backend.server.invoke("signatures.list", {}, dev);
    expect(saved!.name).toBe(support.email + " · " + work!.email);
    expect((await accounts.get(work!.id))!.aliasSignatures).toEqual(expect.arrayContaining([
      { email: support.email, mode: "new", id: saved!.id },
      { email: support.email, mode: "reply", id: saved!.id },
    ]));
    expect((await accounts.get(personal!.id))!.aliasSignatures ?? []).toEqual([]);
    // Returning to the tab should keep focus in the tab list, even with an import notice on screen.
    const signaturesTab = page.getByTestId("tab-signatures");
    await page.getByTestId("tab-general").click();
    await signaturesTab.click();
    await expect(page.getByTestId("signature-said")).toBeVisible();
    await expect(signaturesTab).toBeFocused();
    await page.getByTestId("signature-done").click();
  });

  if (checkImport) await scenario("an empty shared source names the chosen mailbox", async () => {
    // Both actions create new entries, even with one existing signature in the list.
    await expect(page.getByTestId("settings-signature")).toHaveCount(1);
    await expect(page.getByTestId("signatures-tab").locator(".card-group button").filter({ hasText: /New signature|Import from Gmail/ })).toHaveCount(0);
    await withSlowGmail(async () => {
      await trigger.click();
      await items.nth(1).click();
      await page.getByTestId("settings-signature-edit").click();
      await page.getByTestId("signature-done").click();
      await expect(trigger).toHaveAttribute("aria-busy", "true");
    });
    await expect(page.getByTestId("settings-signature-import-said")).toContainText(support.email + " in " + personal!.email);
    await capture("empty");
  });

  if (checkImport) await scenario("a failed import is reported after leaving the editor", async () => {
    failImport = true;
    try {
      await withSlowGmail(async () => {
        await trigger.click();
        await items.first().click();
        await page.getByTestId("settings-signature-edit").click();
        await page.getByTestId("signature-done").click();
      });
      await expect(page.getByTestId("settings-signature-import-said")).toHaveAttribute("role", "alert");
    } finally {
      failImport = false;
    }
  });

  if (checkImport) await scenario("typing in Settings search during import stays in search", async () => {
    const search = page.getByTestId("settings-find");
    await withSlowGmail(async () => {
      await trigger.click();
      await items.nth(3).click();
      await expect(trigger).toHaveAttribute("aria-busy", "true");
      await search.click();
      await expect(search).toBeFocused();
    });
    await expect(page.getByTestId("signature-said")).toBeVisible();
    await expect(search).toBeFocused();
    await page.keyboard.type("general");
    await expect(search).toHaveValue("general");
    await page.keyboard.press("Escape");
    await page.getByTestId("signature-done").click();
  });

  if (checkImport) await scenario("a slow import leaves a different signature in progress alone", async () => {
    await withSlowGmail(async () => {
      await trigger.click();
      await items.first().click();
      await expect(trigger).toHaveAttribute("aria-busy", "true");
      await page.getByTestId("settings-signature-new").click();
      await page.getByTestId("signature-name").fill("My draft");
    });
    await expect.poll(async () => (await backend.server.invoke("signatures.list", {}, dev)).map((s) => s.name))
      .toEqual(expect.arrayContaining(["My draft", personal!.email]));
    await expect(page.getByTestId("signature-name")).toHaveValue("My draft");
    await expect(page.getByTestId("signature-name")).toBeFocused();
    await page.getByTestId("signature-done").click();
    await expect(page.getByTestId("settings-signature-import-said")).toContainText("1 picture");
  });

  await scenario("the last row scrolls into view and a single source still imports directly", async () => {
    await backend.server.invoke("settings.update", { language: "es" }, dev);
    const many = Array.from({ length: 36 }, (_, i) => ({ ...studio, email: "mail" + i + "@example.test" }));
    await accounts.update(personal!.id, { sendAs: [support, ...many] });
    // Even one unbroken domain label can exceed the menu's entire width.
    const wide = "international-partnerships@" + "w".repeat(60) + ".test";
    await accounts.update(work!.id, { sendAs: [support, { ...studio, email: wide }] });
    await freshStart(page);
    await page.keyboard.press("ControlOrMeta+Comma");
    await page.getByTestId("tab-signatures").click();
    await expect(trigger).toHaveAccessibleName("Importar de Gmail");
    await trigger.press("ArrowDown");
    await expect(items).toHaveCount(41);
    await expect(items.first()).toContainText("Principal");
    await expect(items.first()).toBeFocused();
    await page.keyboard.press("End");
    await expect(items.last()).toBeFocused();
    await expect(items.last()).toBeInViewport({ ratio: 0.98 });
    await expect(items.last()).toHaveText(wide);
    await fits();
    await page.keyboard.press("Escape");
    if (!checkImport) return;
    await trigger.click();
    await items.nth(1).click();
    await expect(page.getByTestId("settings-signature-import-said")).toContainText(support.email + " en " + personal!.email);
    await backend.server.invoke("accounts.remove", { id: work!.id }, dev);
    await accounts.update(personal!.id, { sendAs: [] });
    await backend.emitAccounts();
    await expect(trigger).not.toHaveAttribute("aria-haspopup");
    await trigger.click();
    await expect(page.getByTestId("signature-body")).toContainText(personal!.displayName + " primary");
  });
});
