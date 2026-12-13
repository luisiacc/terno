/**
 * Plan 139: axe per structure, light and dark, once per surface: macOS here, then the designs holding a variant macOS lacks
 * (@variant: Lumen, Atelier), and Relief, whose depth redraws every control's surface (plan 208). Names and roles change only
 * with a variant, and Luma adds none. Colors don't need it:
 * contrast.test.ts holds every pair in every palette. Each surface a flow checks in macOS is reached here too, in a sweep rather
 * than a flow per design. A failure names the surface and the mode, and the rest still run. A new surface: a line here.
 *
 * Names, roles and structure can't change between light and dark; only contrast does. So each surface, once reached, is read
 * whole in light, then the OS turns dark (the app follows it live, as it does for a user on System) for `color-contrast` alone.
 */
import AxeBuilder from "@axe-core/playwright";
import type { MailboxGate } from "@terno/core/mailbox";
import type { Page } from "@playwright/test";
import { msg } from "@terno/store/conformance";
import { sqlDb } from "../../backend-dev/src/server";
import { E2E_NOW } from "./constants";
import { addRecipients, expect, focusList, imapForm, navTo, openRow, rows, search, selectedRow, test, type DevServerFixture, openReview, openRules } from "./fixtures";
import { base, failed, fakeMain, gate, release, upd } from "./helpers/fake-main";
import { digestRow } from "./helpers/today";

// the format bar's controls are what this drives (plan 158: closed by default)
test.use({ formatBar: true });

const ctx = { clientId: "setup", origin: "dev" as const };
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

/** What's on screen now, or one part of it. The list is a listbox driven by the window's keys (j/k, aria-activedescendant), so its scroller isn't a tab stop. */
async function clean(page: Page, surface: string, scope?: string | string[], outside?: string) {
  // a popover still fading in would be read at partial opacity (a loop never ends, and doesn't change what it paints)
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running" && a.effect?.getTiming().iterations !== Infinity && a.id !== "pill-countdown").length), { message: `${surface}: settled` }).toBe(0);
  const scopes = [scope ?? []].flat();
  for (const s of scopes) await expect(page.locator(s).first(), `${surface} is on screen`).toBeAttached();
  // legacy: every scope leaves frames out, and the default mode opens a blank page per call to merge what frames found
  const read = async (axe: AxeBuilder, mode: string) => {
    for (const s of scopes) axe = axe.include(s);
    const { violations } = await axe.exclude(outside ?? "iframe").setLegacyMode().analyze();
    expect.soft(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 160)).join(", ")}`), `${surface}, ${mode}`).toEqual([]);
  };
  await read(new AxeBuilder({ page }).withTags(TAGS).disableRules(["scrollable-region-focusable"]), "light");
  await osMode(page, "dark");
  await read(new AxeBuilder({ page }).withRules(["color-contrast"]), "dark");
  await osMode(page, "light");
}

/** The OS's appearance: the app is on System (`start`) and repaints from its change event. */
async function osMode(page: Page, mode: "light" | "dark") {
  await page.emulateMedia({ colorScheme: mode });
  await page.waitForFunction((dark) => document.documentElement.classList.contains("dark") === dark, mode === "dark");
}

async function start(page: Page, server: DevServerFixture, patch: object = {}) {
  await server.backend.server.invoke("settings.update", { theme: "system", ...patch }, ctx);
  await page.reload();
  await page.locator("[data-ready]").waitFor();
  await rows(page).first().waitFor();
}

const id = (server: DevServerFixture, table: "categories" | "accounts", column: "name" | "display_name", value: string) => sqlDb(server.backend.store).get<{ id: number }>(`SELECT id FROM ${table} WHERE ${column} = ?`, value)!.id;
const closeAll = async (page: Page) => {
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
};

test.describe("axe", { tag: ["@variant", "@variant-relief"] }, () => {
  test.setTimeout(120_000);
  // the sweep's rare surfaces: a provider behind a network it can switch off, an offline model, a tip
  test.use({ backendOptions: { network: true }, actionTimeout: 30_000, tips: true });

  test("the list and the reader, and what opens from them", async ({ app: page, server }) => {
    const [account] = await server.backend.store.accounts.list();
    const ingest = (place: "inbox" | "archive" | "spam" | "trash") => msg({ accountId: account!.id, providerMsgId: `sweep-${place}`, subject: "Pepinillo quarter", date: E2E_NOW - 3_600_000, from: { name: `Sender ${place}`, email: `hello@${place}.test` }, inInbox: place === "inbox", isSpam: place === "spam", isTrash: place === "trash", isRead: true, bodyText: "Numbers.", hasAttachments: place === "inbox", attachments: place === "inbox" ? [{ filename: "report.pdf", mime: "application/pdf", size: 1024 }] : [] });
    await server.backend.store.sync.ingest((["inbox", "archive", "spam", "trash"] as const).map(ingest), { applyFilters: false, now: E2E_NOW, classifier: null });
    await server.backend.store.sync.ingest([msg({ accountId: account!.id, providerMsgId: "sweep-match", subject: "With a match", date: E2E_NOW - 3_600_000, bodyText: "It says zzhallazgoaxe here." })], { applyFilters: false, now: E2E_NOW, classifier: null });
    // plan 161: what a sentence's preview finds (a month and more old)
    await server.backend.store.sync.ingest([msg({ accountId: account!.id, providerMsgId: "sweep-shipping", subject: "Your shipping notice 4411", date: E2E_NOW - 60 * 86_400_000, bodyText: "Delivery tracking." })], { applyFilters: false, now: E2E_NOW, classifier: null });
    const db = sqlDb(server.backend.store);
    const facturas = id(server, "categories", "name", "Facturas");
    const threads = db.all<{ id: number }>("SELECT t.id FROM threads t WHERE t.in_inbox = 1 AND NOT EXISTS (SELECT 1 FROM thread_categories WHERE thread_id = t.id) ORDER BY t.last_date DESC LIMIT 2");
    for (const t of threads) db.run("INSERT OR REPLACE INTO cls_decisions (thread_id, category_id, kind, p, explain_json, at) VALUES (?, ?, 'suggest', 0.91, '[]', ?)", t.id, facturas, E2E_NOW);
    await start(page, server, { ai: { provider: "fake" } });

    await openRow(page, 2);
    await expect(page.getByTestId("message").first()).toBeVisible();
    await clean(page, "the window, a conversation open");

    await page.getByTestId("action-summarize").click();
    await expect(page.getByTestId("summary-block")).toHaveAttribute("data-state", "ready");
    await clean(page, "a summary", "[data-testid=summary-block]");
    // plan 161, pass 3: who wrote it, the provenance every AI surface ends its row with
    await page.getByTestId("summary-provenance").click();
    await expect(page.getByTestId("summary-provenance-popover")).toBeVisible();
    await clean(page, "who wrote the summary", "[data-testid=summary-provenance-popover]");
    await page.keyboard.press("Escape");

    await page.getByTestId("action-remind").click();
    await page.getByTestId("remind-pick").click();
    await clean(page, "the reminder's picker", "[data-testid=remind-popover]");
    await closeAll(page);
    await selectedRow(page).click({ button: "right" });
    await clean(page, "a row's menu", "[data-testid=thread-menu]");
    await page.getByTestId("menu-remind-always").hover();
    await expect(page.getByTestId("menu-remind-always-list")).toBeVisible();
    await clean(page, "its submenu", "[data-testid=menu-remind-always-list]");
    await closeAll(page);

    await page.keyboard.press("ControlOrMeta+p");
    await page.getByTestId("print-sheet").waitFor();
    await expect(page.getByTestId("print-preview")).toHaveAttribute("data-ready", "true");
    await clean(page, "the print sheet", "[data-testid=print-sheet]", "[data-testid=print-preview]");
    await page.keyboard.press("Escape");

    await focusList(page);
    await page.keyboard.press("ControlOrMeta+k");
    await clean(page, "the palette", "[role=dialog]");
    await page.keyboard.press("Escape");
    await focusList(page);
    await page.keyboard.press("?");
    await clean(page, "the shortcuts", "[data-testid=shortcuts-dialog]");
    await page.keyboard.press("Escape");

    // plan 161: a sentence's preview, its rule in the reader
    await focusList(page);
    await page.keyboard.press("ControlOrMeta+Shift+k");
    await page.getByTestId("palette-input").fill("Archive shipping notices older than a month");
    await page.getByTestId("ask-submit").waitFor();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("action-apply")).toBeEnabled();
    await clean(page, "a sentence's preview and its rule", ["[data-testid=action-preview]", "[data-testid=action-rule]"]);
    await page.getByTestId("action-cancel").click();
    await expect(page.getByTestId("action-preview")).toHaveCount(0);
    // plan 161, pass 3: a Trash preview (the destructive Apply in the rule, and what it'll do); Ask's answer, and a source
    // shown inside Ask
    await focusList(page);
    await page.keyboard.press("ControlOrMeta+Shift+k");
    await page.getByTestId("palette-input").fill("Delete shipping notices older than a month");
    await page.getByTestId("ask-submit").waitFor();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("action-consequence")).toBeVisible();
    await clean(page, "a Trash preview, its Apply and what it'll do", ["[data-testid=action-preview]", "[data-testid=action-rule]"]);
    await page.getByTestId("action-cancel").click();
    await expect(page.getByTestId("action-preview")).toHaveCount(0);
    await focusList(page);
    await page.keyboard.press("ControlOrMeta+Shift+k");
    await page.getByTestId("palette-input").fill("¿qué pasó con el pago?");
    await page.getByTestId("ask-submit").waitFor();
    await page.keyboard.press("Enter");
    await page.getByTestId("ask-source").first().waitFor();
    await clean(page, "Ask's answer", "[role=dialog]");
    await page.getByTestId("ask-citation").first().click();
    await expect(page.getByTestId("ask-peek")).toHaveAttribute("data-state", "ready");
    await clean(page, "a source shown in Ask", "[role=dialog]");
    // plan 165: the answer pinned to the reading pane's corner, a source of it read
    await page.keyboard.press("Escape");
    await page.getByTestId("ask-pin").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByTestId("pinned-ask-source").first().click();
    await expect(page.getByTestId("pinned-ask-source").first()).toHaveAttribute("data-visited", "true");
    await clean(page, "the pinned answer", "[data-testid=pinned-ask]");
    await page.getByTestId("pinned-ask-close").click();

    await page.getByTestId("open-settings").click();
    for (const tab of ["general", "accounts", "appearance", "categories", "filters", "ai", "agents", "storage", "about"]) {
      await page.getByTestId(`tab-${tab}`).click();
      await page.getByTestId(`${tab}-tab`).waitFor();
      await clean(page, `Settings, ${tab}`, "[data-testid=settings-dialog]");
    }
    // plan 131: on a cloud provider the group's footer names where mail goes (no per-use consent)
    const provider = async (choice: string) => {
      await page.getByTestId("ai-provider").click();
      await page.getByTestId(`ai-choice-${choice}`).click();
    };
    await page.getByTestId("tab-ai").click();
    // plan 168: Claude or OpenAI, two key rows and the routing line, no model
    await provider("keys");
    await expect(page.getByTestId("ai-privacy")).toContainText("Claude (Anthropic) and OpenAI receive a conversation’s text");
    await expect(page.getByTestId("ai-key-row-openai")).toBeVisible();
    await clean(page, "Settings, AI on a cloud provider", "[data-testid=settings-dialog]");
    await provider("fake");
    await page.keyboard.press("Escape");
    await page.getByTestId("sidebar").getByRole("button", { name: "Add account", exact: true }).click();
    await clean(page, "add account", "[data-testid=add-account-dialog]");
    // plan 276: its IMAP form, a step of its own
    await imapForm(page.getByTestId("add-account-dialog"));
    await clean(page, "add account, IMAP", "[data-testid=add-account-dialog]");
    await page.keyboard.press("Escape");

    // the snack: plain, then an error
    await openRow(page, 3);
    await focusList(page);
    await page.keyboard.press("e");
    await expect(page.getByTestId("snack")).toContainText("Archived");
    await clean(page, "a snack", "[data-testid=snack-dock]");
    const handlers = (server.backend.server as unknown as { handlers: Record<string, (...a: unknown[]) => unknown> }).handlers;
    const act = handlers["threads.act"]!;
    handlers["threads.act"] = async () => {
      throw new Error("no connection");
    };
    await openRow(page, 3);
    await focusList(page);
    await page.keyboard.press("e");
    await expect(page.getByTestId("snack")).toHaveAttribute("data-tone", "error");
    await clean(page, "a snack with an error", "[data-testid=snack-dock]");
    handlers["threads.act"] = act;
    // the categorization snack, with its offers
    await page.locator(`[data-testid=thread-row]:not(:has([data-cat-dot="${facturas}"]))`).first().dispatchEvent("mousedown");
    await focusList(page);
    await page.keyboard.press("l");
    await page.getByTestId(`pick-category-${facturas}`).click();
    await expect(page.getByTestId("category-snackbar")).toBeVisible();
    await page.getByTestId("snackbar-similar").click();
    await expect(page.getByTestId("snackbar-offers")).toBeVisible();
    await clean(page, "the categorization snack", "[data-testid=snack-dock]");
    await page.keyboard.press("Escape");

    // plan 158: what search understands, before there's a search
    await focusList(page);
    await page.keyboard.press("/");
    await expect(page.getByTestId("search-help-panel")).toBeVisible();
    await clean(page, "what search understands", "[data-testid=search-help-panel]");
    await page.keyboard.press("Escape");
    // a search with each place's tag, then one with nothing
    await search(page, "pepinillo");
    await expect(rows(page)).toHaveCount(4);
    await clean(page, "search results", "[data-testid=thread-list]");
    expect.soft(await page.locator("[data-testid=thread-row] [data-testid=row-place]").count(), "a row's place shows").toBeGreaterThan(0);
    await rows(page).filter({ hasText: "Sender inbox" }).dispatchEvent("mousedown");
    await page.getByTestId("attachment").first().waitFor();
    await clean(page, "a message's attachment", "[data-testid=attachment]");
    // plan 158: a result open at its match, its steps; and the reader with nothing to show
    await search(page, "zzhallazgoaxe");
    await rows(page).first().click();
    await expect(page.getByTestId("reader-matches")).toBeVisible();
    await clean(page, "a result's matches", "[data-testid=reader]");
    // plan 317: the find bar, with matches and with none
    await page.keyboard.press("ControlOrMeta+f");
    await page.keyboard.type("zzhallazgoaxe");
    await expect(page.getByTestId("reader-find-count")).toHaveText(/ of /);
    await clean(page, "the find bar", "[data-testid=reader]");
    await page.getByTestId("reader-find-field").fill("zzqxjv");
    await expect(page.getByTestId("reader-find-count")).toHaveText("No matches");
    await clean(page, "the find bar, nothing found", "[data-testid=reader-find]");
    await page.keyboard.press("Escape");
    await search(page, "zzz-nothing-here");
    await clean(page, "the reader with no results", "[data-testid=reader-search-empty]");
    await clean(page, "an empty list", "[data-testid=thread-list]");
    await page.getByTestId("search-input").fill("");

    // a category's Review, with a row's answers open
    await openReview(page, facturas);
    await rows(page).first().waitFor();
    await rows(page).first().hover();
    await page.locator(`[data-testid=row-review-always][data-thread-id="${await rows(page).first().getAttribute("data-thread-id")}"]`).click();
    await expect(page.getByTestId("review-always-subject-count")).toBeVisible();
    await clean(page, "Review, a row's answers", ["[data-testid=review-always-menu]", "[data-testid=thread-list]"]);
    await page.keyboard.press("Escape");
    // plan 159: its header's switcher, open, and the sidebar's row for it
    await page.getByTestId("review-category").click();
    await expect(page.getByTestId(`review-category-${facturas}`)).toBeVisible();
    await clean(page, "Review's category switcher", ["[data-testid=list-header]", "[role=listbox]:not([data-keep-scroll])"]);
    await page.keyboard.press("Escape");
    await clean(page, "the sidebar's Sort into categories", "#app-sidebar");
  });

  test("the sidebar: its places, menus and fields", async ({ app: page, server }) => {
    await start(page, server);
    const more = page.getByTestId("nav-more");
    await more.click();
    await expect(page.getByTestId("nav-trash")).toBeVisible();
    await clean(page, "the sidebar, More open", "[data-testid=sidebar]");
    await more.click();
    await navTo(page, "inbox");

    const acme = id(server, "accounts", "display_name", "Acme Studio");
    const freelance = id(server, "accounts", "display_name", "Freelance");
    await page.getByTestId(`nav-account-${freelance}`).dblclick();
    await page.getByTestId(`nav-own-${freelance}-Facturación/2026`).click();
    await page.getByTestId(`nav-own-${freelance}-Clientes antiguos`).hover();
    await clean(page, "an account open, its folders", "#app-sidebar");
    await page.getByTestId(`nav-folder-${freelance}-sent`).hover();
    await clean(page, "an account's Sent, under the pointer", "#app-sidebar");

    await page.getByTestId(`nav-account-${acme}`).dblclick();
    await page.getByTestId(`nav-own-${acme}-Label_21`).click({ button: "right" });
    await page.getByTestId("folder-menu-favorite").click();
    await page.getByTestId(`nav-own-${acme}-Label_21`).click({ button: "right" });
    await clean(page, "a folder's menu", `[data-testid=folder-menu-${acme}-Label_21]`);
    await page.keyboard.press("Escape");
    await page.getByTestId(`nav-own-${acme}-Label_21`).hover();
    await page.getByTestId(`folder-add-${acme}-Label_21`).click();
    await page.getByTestId(`folder-new-${acme}`).fill("Rediseño web");
    await page.getByTestId(`folder-new-${acme}`).press("Enter");
    await expect(page.getByTestId(`folder-new-${acme}-error`)).toBeVisible();
    await clean(page, "a folder's name, refused, and a favorite", "#app-sidebar");
    await page.keyboard.press("Escape");

    await page.getByTestId(`nav-account-${acme}`).click({ button: "right" });
    await page.getByTestId("account-menu-color").hover();
    await expect(page.getByTestId(`account-menu-colors-${acme}`)).toBeVisible();
    await clean(page, "an account's menu and its colors", `[data-testid=account-menu-${acme}]`);
    await closeAll(page);
    await page.getByTestId(`nav-account-${acme}`).click({ button: "right" });
    await page.getByTestId("account-menu-rename").click();
    await expect(page.getByTestId(`account-rename-input-${acme}`)).toBeFocused();
    await clean(page, "an account's name, in place", "#app-sidebar");
    await page.keyboard.press("Escape");
    await page.getByTestId(`nav-account-${acme}`).click({ button: "right" });
    await page.getByTestId("account-menu-focus").click();
    await expect(page.getByTestId("solo-back")).toBeVisible();
    await page.getByTestId("solo-title").hover();
    await clean(page, "focused on one account", "#app-sidebar");
    await page.getByTestId("solo-back").click();

    // a category: its menu, forwarding set up, its mark and the line in the reader
    const facturas = id(server, "categories", "name", "Facturas");
    await server.backend.server.invoke("filters.save", { name: "Facturas", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "subject", op: "contains", value: "Factura" }], actions: [{ type: "addCategory", categoryId: facturas }] } }, ctx);
    await page.getByTestId(`nav-category-${facturas}`).click({ button: "right" });
    await page.getByTestId("category-menu-delete").hover();
    await clean(page, "a category's menu", `[data-testid=category-menu-${facturas}]`);
    await page.getByTestId("category-menu-forward").click();
    const dialog = page.getByTestId("category-forward-dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("category-forward-to").pressSequentially("Ana <ana@books.test>, luis@books.test, ");
    await clean(page, "forwarding a category", "[data-testid=category-forward-dialog]");
    await dialog.getByTestId("category-forward-save").click();
    await expect(dialog).toBeHidden();
    const [account] = await server.backend.store.accounts.list();
    server.net.incoming.push(msg({ accountId: account!.id, providerMsgId: "sweep-factura", subject: "Factura 0099", from: { name: "Tienda", email: "facturas@shop.test" }, date: E2E_NOW - 60_000, bodyText: "Total: 10" }));
    await server.backend.syncAccount(account!.id);
    await page.getByTestId(`nav-category-${facturas}`).click();
    await rows(page).filter({ hasText: "Factura 0099" }).click();
    await expect(page.getByTestId("forward-line-item")).toHaveAttribute("data-status", "waiting");
    await clean(page, "a forward waiting: its line and the sidebar's mark", ["[data-testid=forward-line]", `[data-testid=nav-category-${facturas}]`]);
  });

  test("the composer, and what opens from it", async ({ app: page, server }) => {
    const [account] = await server.backend.store.accounts.list();
    await server.backend.ingestSliced([msg({ accountId: account!.id, from: { name: "Zuleika Ñúñez", email: "zuleika.nunez@acme.studio" }, to: [{ name: "Luis Cordero", email: account!.email }], date: E2E_NOW - 7 * 86_400_000, isRead: true })]);
    await start(page, server, { ai: { provider: "fake" } });

    await openRow(page, 0);
    await focusList(page);
    await page.keyboard.press("r");
    const body = page.getByTestId("compose-body").first();
    await expect(body).toBeFocused();
    await page.keyboard.type("Thanks for the update.");
    await clean(page, "a reply");
    await page.keyboard.press("ControlOrMeta+a");
    await page.getByTestId("format-toggle").click();
    await clean(page, "selected text formatting", "[data-testid=selection-toolbar]");
    await page.getByTestId("format-size").click();
    await clean(page, "selected text sizes", "[data-testid=format-size-menu]");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("format-size-menu")).toHaveCount(0);
    await page.getByTestId("format-toggle").click();
    await page.getByTestId("format-bold").click();
    await page.getByTestId("format-color").click();
    await expect(page.getByTestId("format-color-popover")).toBeVisible();
    await clean(page, "its bar, the color popover");
    await page.getByTestId("format-color").click();
    await expect(page.getByTestId("format-color-popover")).toHaveCount(0);
    await body.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("ControlOrMeta+l");
    await expect(page.getByTestId("link-popover")).toBeVisible();
    await clean(page, "the link popover");
    await page.keyboard.press("Escape");

    await page.getByTestId("attachment-input").first().setInputFiles({ name: "notes.bin", mimeType: "application/octet-stream", buffer: Buffer.from([1, 2, 3]) });
    await expect(page.getByTestId("composer").first().getByText("notes.bin")).toBeVisible();
    await clean(page, "a draft with a file", "[data-testid=composer]");
    await page.getByTestId("compose-send-later").first().click();
    await expect(page.getByTestId("send-later-popover")).toBeVisible();
    await clean(page, "Send later", "[data-testid=send-later-popover]");
    await page.keyboard.press("Escape");
    await page.getByTestId("reader").getByTestId("compose-pin").click();
    await expect(page.getByTestId("pinned-draft")).toBeVisible();
    await clean(page, "a pinned draft", "[data-testid=pinned-draft]");
    await page.getByTestId("pinned-draft").getByTestId("compose-unpin").click();
    await expect(page.getByTestId("pinned-draft")).toHaveCount(0);

    // ⌘J (plan 163): the draft opened for AI, an instruction typed in its body, then the model writing in its place
    await openRow(page, 1);
    await page.keyboard.press("ControlOrMeta+j");
    await expect(page.getByTestId("compose-body").first()).toBeFocused();
    await page.keyboard.type("say that this works, and tell them thanks");
    await clean(page, "⌘J: an instruction typed in the body", "[data-testid=composer]");
    // plan 164: Send on a note for AI asks first, at the action row
    await page.getByTestId("compose-send").first().click();
    await expect(page.getByTestId("compose-empty-ask")).toBeVisible();
    await clean(page, "Send asking about a note for AI", "[data-testid=composer]");
    await page.keyboard.press("Escape");
    await page.getByTestId("compose-body").first().focus();
    await page.keyboard.press("ControlOrMeta+j");
    await expect(page.getByTestId("ai-strip")).toBeVisible();
    await clean(page, "what the model wrote, and its strip", "[data-testid=composer]");
    // plan 164: a change typed in the strip's field
    await page.getByTestId("ai-change-input").fill("shorter, more casual");
    await clean(page, "a change typed in the strip's field", "[data-testid=composer]");
    await page.getByTestId("ai-change-input").fill("");
    // plan 161, pass 2: what the AI used (the status's popover), and the strip asking before it replaces an edit
    await page.getByTestId("ai-strip-voice").click();
    await expect(page.getByTestId("ai-voice-popover")).toBeVisible();
    await clean(page, "what the AI used", "[data-testid=ai-voice-popover]");
    await page.keyboard.press("Escape");
    await page.getByTestId("compose-body").first().click();
    await page.keyboard.type(" Mine.");
    await page.getByTestId("ai-strip-rewrite").click();
    await clean(page, "draft rewrite menu", "[data-testid=ai-rewrite-options]");
    await page.getByTestId("ai-rewrite-regenerate").click();
    await expect(page.getByTestId("ai-confirm")).toBeVisible();
    await clean(page, "the strip asking before it replaces an edit", "[data-testid=composer]");
    await page.getByTestId("ai-confirm-keep").click();
    // plan 163: the user's own email with gaps, filled in place and tinted for review, and what went in each
    await page.getByTestId("compose-body").first().fill("");
    await page.getByTestId("compose-body").first().focus();
    await page.keyboard.type("Hi,\nsee you on [day we agreed] at {{place}}");
    await page.keyboard.press("ControlOrMeta+j");
    await expect(page.getByTestId("compose-fill").first()).toBeVisible();
    await clean(page, "gaps filled, under review", "[data-testid=composer]");
    await page.getByTestId("ai-strip-voice").click();
    await expect(page.getByTestId("ai-fills")).toBeVisible();
    await clean(page, "what went in each gap", "[data-testid=ai-voice-popover]");
    await page.keyboard.press("Escape");

    // a new message: chips (an invalid one, a selected one), the list of suggestions, many collapsed
    await focusList(page);
    await page.keyboard.press("c");
    await expect(page.getByTestId("compose-to")).toBeFocused();
    await page.keyboard.type("zul");
    await expect(page.locator("[data-testid=recipient-suggestions]:not([hidden])").getByTestId("recipient-suggestion").first()).toBeVisible();
    await clean(page, "a new message, suggestions open");
    await page.getByTestId("compose-to").fill("");
    await addRecipients(page, "compose-to", "Björn Peña <bjorn.pena@acme.studio>, no-reply@shop.com, bjorn@acme");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await clean(page, "chips: an invalid one, a selected one");
    await page.getByTestId("compose-to").focus();
    await addRecipients(page, "compose-to", Array.from({ length: 12 }, (_, i) => `Persona ${i} <p${i}@example.com>`).join(", "));
    await page.getByTestId("compose-subject").fill("Sweep");
    await expect(page.getByTestId("recipient-more")).toBeVisible();
    await clean(page, "chips, collapsed");

    // a message scheduled: the strip's popover
    await focusList(page);
    await page.keyboard.press("c");
    await addRecipients(page, "compose-to", "ana@example.com");
    // (something written: a message with none asks first, plan 158)
    await page.getByTestId("compose-body").fill("Mañana.");
    await page.getByTestId("compose-send-later").click();
    await page.getByTestId("send-later-popover").getByTestId("send-later-tomorrow").click();
    // plan 175: with the draft above, the drafts row is a count; its dropdown holds both
    await page.getByTestId("strip-summary").click();
    await expect(page.getByTestId("strip-menu")).toBeVisible();
    await clean(page, "the drafts row's dropdown", "[data-testid=strip-menu]");
    await page.getByTestId("strip-scheduled").click();
    await expect(page.getByTestId("scheduled-popover")).toBeVisible();
    await clean(page, "a scheduled message", "[data-testid=scheduled-popover]");
    await page.keyboard.press("Escape");
  });

  test.describe("Today and the AI settings", () => {
    test.use({ today: true, tips: false });
    // plan 161, pass 2: Today and its digest (before and after Archive), Rules with a rule AI built, and Writing style
    test("Today, the digest, an AI rule and Writing style", async ({ app: page, server }) => {
      await start(page, server, { ai: { provider: "fake", model: "demo" }, today: { digest: true, prepareAt: "00:00" } });
      await page.getByTestId("nav-today").click();
      // plan 204 (after the panel): the digest's item is the feed's last open one
      await (await digestRow(page)).scrollIntoViewIfNeeded();
      // plan 204: the dates offer in its header, while dates aren't read
      await clean(page, "Today", "[data-testid=wm-feed]");
      await (await digestRow(page)).click();
      await page.getByTestId("digest-page").waitFor();
      await clean(page, "the digest", "[data-testid=digest-page]");
      // plan 166: a row's Not a newsletter, shown on its hover; the sender it leaves out is listed in Settings below
      await page.getByTestId("digest-item").first().hover();
      await clean(page, "the digest, a row's Not a newsletter", "[data-testid=digest-page]");
      await page.getByTestId("digest-not-newsletter").first().click();
      // plan 145, owner's decisions (2): a newsletter opened from it and archived in the reader: back here; plan 312: its
      // row has left the page (clear skies when it was the last one, plan 286) (the last: the page's own Archive below
      // unticks the first)
      const opened = page.getByTestId("digest-open").last();
      const openedId = await opened.getAttribute("data-digest-open");
      await opened.click();
      // plan 251: its list beside it, in the list column
      await page.locator("[data-testid=digest-page][data-place=column]").waitFor();
      await clean(page, "the digest beside a newsletter", "#app-list");
      await page.getByTestId("action-archive").click();
      await page.locator("[data-testid=digest-page]:not([data-place=column])").waitFor();
      await expect(page.locator(`[data-digest-open="${openedId}"]`)).toHaveCount(0);
      await clean(page, "the digest, a newsletter archived from the reader", "[data-testid=digest-page]");
      if ((await page.getByTestId("digest-archive").count()) > 0 && (await page.getByTestId("digest-archive").isEnabled())) {
        await page.getByTestId("digest-tick").first().click();
        await page.getByTestId("digest-archive").click();
        await page.getByTestId("digest-done").waitFor();
        await clean(page, "the digest, archived", "[data-testid=digest-page]");
      }
      await openRules(page);
      await page.getByTestId("ai-prompt").fill("archiva los correos de uber.com y ponlos en Facturas");
      await page.getByTestId("ai-generate").click();
      await page.locator("[data-testid=filter-preview][data-ready]").waitFor();
      await clean(page, "Rules, a rule AI built", "[data-testid=filters-dialog]");
      await page.keyboard.press("Escape");
      await page.getByTestId("open-settings").click();
      // plan 247: What matters' own section, then AI's
      await page.getByTestId("tab-whatMatters").click();
      await page.getByTestId("ai-digest-excluded").waitFor();
      await clean(page, "Settings → What matters", "[data-testid=what-matters-tab]");
      await page.getByTestId("tab-ai").click();
      await page.getByTestId("ai-drafting-style-open").click();
      await expect(page.getByTestId("style-status")).toContainText(/Learned from/, { timeout: 20_000 });
      await clean(page, "Writing style", "[data-testid=writing-style]");
      await page.getByTestId("style-domains-toggle").click();
      await page.getByTestId("style-domains").getByTestId("style-profile-toggle").first().click();
      await clean(page, "Writing style, a company open", "[data-testid=writing-style]");
    });
  });

  test("what covers or sits over the window: pills, a tip, the mailbox's screens", async ({ app: page, server }) => {
    await start(page, server);
    // (before going offline: a sync's own accounts event would take this card away)
    const [account, second, third] = await server.backend.store.accounts.list();
    const views = await server.backend.accountViews(await server.backend.store.accounts.list());
    const progress: Record<number, object> = { [account!.id]: { status: "syncing", lastSyncAt: null, progress: { done: 1200, total: 5521, unit: "messages" } }, [second!.id]: { status: "syncing", lastSyncAt: null, progress: { done: 4, total: 7, unit: "folders" } }, [third!.id]: {} };
    server.backend.server.emit("accounts", views.map((a) => ({ ...a, syncState: { ...a.syncState, ...progress[a.id] } })));
    await expect(page.getByTestId("first-sync-pill")).toBeVisible();
    await clean(page, "a first sync", "[data-testid=first-sync-pill]");
    server.backend.server.emit("accounts", views);
    await expect(page.getByTestId("first-sync-pill")).toHaveCount(0);


    server.net.down = true;
    server.backend.networkChanged(false, "offline");
    const connection = page.getByTestId("connection-pill");
    await expect(connection).toBeVisible();
    await clean(page, "offline", "[data-testid=connection-pill]");
    let back!: () => void;
    server.net.hold = new Promise((r) => (back = r));
    await page.getByTestId("connection-retry").click();
    await expect(connection).toHaveAttribute("data-state", "reconnecting");
    await clean(page, "reconnecting", "[data-testid=connection-pill]");
    server.net.down = false;
    server.net.hold = null;
    back();
    server.backend.networkChanged(true, "online");
    await expect(connection).toHaveCount(0);

    await fakeMain(page);
    await upd(page, { status: "available", available: release, mode: "manual" });
    const pill = page.getByTestId("update-pill");
    await expect(pill).toBeVisible();
    await clean(page, "an update offered", "[data-testid=update-pill]");
    await upd(page, { status: "downloading", available: release, percent: 64 });
    await clean(page, "an update downloading", "[data-testid=update-pill]");
    await upd(page, { status: "available", available: release, error: { stage: "download", kind: "offline", canRetry: true } });
    await clean(page, "an update that failed", "[data-testid=update-pill]");
    await upd(page, { status: "ready", available: release, ready: release, percent: 100 });
    await clean(page, "an update ready", "[data-testid=update-pill]");
    await pill.click();
    await expect(page.getByTestId("update-popover")).toBeVisible();
    await clean(page, "the update's popover", "[data-testid=update-popover]");
    await page.keyboard.press("Escape");
    await upd(page, base);

    for (const [name, g] of [["upgrading", { kind: "upgrading", from: 37, to: 38 }], ["no-room", { kind: "no-room", needBytes: 3 * 2 ** 30, freeBytes: 2 * 2 ** 30 }], ["migration", failed("migration")], ["unwritable", failed("unwritable")], ["corrupt", failed("corrupt")], ["newer", { kind: "newer", schema: 40, supported: 38 }]] as const) {
      await gate(page, g as MailboxGate);
      await expect(page.getByTestId("mailbox-gate")).toHaveAttribute("data-kind", name);
      await clean(page, `the mailbox gate, ${name}`, "[data-testid=mailbox-gate]");
    }
    await gate(page, { kind: "open" });
    await upd(page, { required: "0.2.0", status: "available", available: release });
    await expect(page.getByTestId("required-update")).toBeVisible();
    await clean(page, "a required update", "[data-testid=required-update]");
    await upd(page, base);
    await expect(page.getByTestId("required-update")).toHaveCount(0);

    await page.getByTestId("new-category").click();
    await page.getByTestId("new-category-input").fill("LinkedIn");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("sidebar").getByText("LinkedIn", { exact: true })).toBeVisible();
    await expect(page.getByTestId("tip-category-inbox")).toBeVisible();
    await clean(page, "the first new category's tip", "[data-testid=tip-category-inbox]");
  });
});
