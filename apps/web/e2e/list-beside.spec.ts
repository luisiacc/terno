/** Plan 590: what opens beside List's list: where the keys, the checks and the history are, at any width (the Codex code review). */
import type { Page } from "@playwright/test";
import { sqlDb } from "../../backend-dev/src/server";
import { E2E_NOW } from "./constants";
import { expect, ingestConversation, rows, scenario, search, test } from "./fixtures";

test.use({ layout: "list" });

const listPage = (page: Page) => page.getByTestId("list-page");
async function openRow(page: Page, n: number): Promise<string> {
  const id = (await rows(page).nth(n).getAttribute("data-thread-id"))!;
  await rows(page).nth(n).click();
  await expect(page.getByTestId("reader-subject")).toBeVisible();
  return id;
}
/** The list as narrow (Home) or as wide (End) as its edge lets it be. */
async function edge(page: Page, key: "Home" | "End") {
  await page.getByTestId("pane-handle-list").focus();
  await page.keyboard.press(key);
}

test("beside the list: its rows stay as they were; Esc ends the checks before a draft; Forward after Unread; the bar fits the narrowest list", async ({ app: page }) => {
  await scenario("every row is one line where it was, the header too, as one opens and closes (the owner, 2026-12-31)", async () => {
    // the learned banner (a line of its own over the rows) may come and go
    const look = () => page.evaluate(() => ({
      header: document.querySelector("[data-testid=list-header]")!.getBoundingClientRect().height,
      rows: [...document.querySelectorAll<HTMLElement>("[data-testid=thread-row]")].slice(0, 12).map((r) => { const b = r.getBoundingClientRect(); return [r.dataset.threadId, r.dataset.wide, b.top, b.height]; }),
    }));
    const was = await look();
    // (Lumen's search is behind its button either way)
    const field = await page.getByTestId("search-input").isVisible();
    await openRow(page, 4);
    await expect(page.getByTestId("search-input")).toBeHidden();
    expect(await look()).toEqual(was);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("search-input")).toBeVisible({ visible: field });
    expect(await look()).toEqual(was);
  });
  await scenario("in a narrow list the subject has the preview's room; nothing runs into the date", async () => {
    await openRow(page, 4);
    await edge(page, "Home");
    await expect.poll(async () => (await page.locator("#app-list").boundingBox())!.width).toBeLessThan(310);
    await expect(rows(page).first().getByTestId("row-snippet")).toBeHidden();
    for (const r of await rows(page).all()) {
      const [subject, date] = [(await r.getByTestId("row-subject").boundingBox())!, (await r.getByTestId("row-date").boundingBox())!];
      expect(subject.width).toBeGreaterThan(28);
      expect(subject.x + subject.width).toBeLessThanOrEqual(date.x);
    }
    await page.getByTestId("pane-handle-list").focus();
    await page.keyboard.press("Enter");
    await page.locator("[data-testid=thread-list] [role=listbox]").focus();
    await page.keyboard.press("Escape");
    await expect(listPage(page)).toHaveCount(0);
  });
  await scenario("a row checked beside a new message: Esc in the list ends the check, the next one leaves the message", async () => {
    await page.keyboard.press("c");
    await expect(page.getByTestId("compose-title")).toBeVisible();
    await page.getByTestId("compose-subject").fill("Kept");
    await rows(page).nth(3).click({ modifiers: ["ControlOrMeta"] });
    await page.locator("[data-testid=thread-list] [role=listbox]").focus();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("selection-dock")).toHaveCount(0);
    await expect(page.getByTestId("compose-subject")).toHaveValue("Kept");
    await page.keyboard.press("Escape");
    await expect(listPage(page)).toHaveCount(0);
  });
  await scenario("Unread chosen with one open, closed, then Forward: it opens again", async () => {
    const id = await openRow(page, 2);
    await page.keyboard.press("Shift+U");
    await page.keyboard.press("Escape");
    await expect(listPage(page)).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+BracketRight");
    await expect(listPage(page)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`#/thread/${id}$`));
    await page.keyboard.press("Shift+A");
    await page.keyboard.press("Escape");
  });
  await scenario("the list at its narrowest: every part of the selection's bar is inside it, what has no room behind its menu", async () => {
    await openRow(page, 1);
    await edge(page, "Home");
    await expect.poll(async () => (await page.locator("#app-list").boundingBox())!.width).toBeLessThan(310);
    await rows(page).nth(2).click({ modifiers: ["ControlOrMeta"] });
    const bar = page.getByTestId("selection-dock");
    await expect(bar).toBeVisible();
    const box = (await bar.boundingBox())!;
    for (const b of await bar.locator("button").all()) {
      const r = (await b.boundingBox())!;
      expect(r.x).toBeGreaterThanOrEqual(box.x);
      expect(r.x + r.width).toBeLessThanOrEqual(box.x + box.width);
    }
    expect(await bar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await expect(page.getByTestId("bar-archive")).toBeVisible();
    await page.getByTestId("bar-more").click();
    await expect(page.getByTestId("selection-more-menu").getByTestId("bar-move")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByTestId("bar-clear").click();
    await expect(bar).toHaveCount(0);
  });
});

test("a window too narrow for both: no command takes rows under what's open, and / is the search's, not the mail's", async ({ app: page, server }) => {
  const inbox = () => sqlDb(server.backend.store).get<{ n: number }>("SELECT count(*) AS n FROM threads WHERE in_inbox = 1")!.n;
  await page.setViewportSize({ width: 800, height: 700 });
  const before = inbox();
  await openRow(page, 1);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("/");
  await expect(listPage(page)).toHaveCount(0);
  await expect(page.getByTestId("search-input")).toBeFocused();
  await page.keyboard.type("e");
  await expect(page.getByTestId("search-input")).toHaveValue("e");
  expect(inbox()).toBe(before);
});

/** The list `width` px wide, by its edge's keys (16 px a step, 64 with Shift, from its least). */
async function listWidth(page: Page, width: number) {
  await edge(page, "Home");
  for (let w = 300; w < width; w += w + 64 <= width ? 64 : 16) await page.keyboard.press(w + 64 <= width ? "Shift+ArrowRight" : "ArrowRight");
  await expect.poll(async () => Math.round((await page.locator("#app-list").boundingBox())!.width)).toBe(width);
}

/** The header's controls that run past it or over one another. */
const crowded = (page: Page) => page.getByTestId("list-header").evaluate((header) => {
  const edge = header.getBoundingClientRect();
  const shown = [...header.querySelectorAll<HTMLElement>("button, input, [data-testid=list-title]")]
    .filter((el) => !el.closest("[inert]") && el.getBoundingClientRect().width > 2)
    // (the field's own clear button is inside it)
    .filter((el) => el.tagName !== "BUTTON" || !el.parentElement?.querySelector("input"))
    .map((el) => ({ name: el.dataset.testid ?? el.textContent, r: el.getBoundingClientRect() }));
  const out = shown.filter(({ r }) => r.left < edge.left - 1 || r.right > edge.right + 1).map(({ name }) => `${name} is cut`);
  for (const [i, a] of shown.entries()) for (const b of shown.slice(i + 1)) if (a.r.left < b.r.right - 1 && b.r.left < a.r.right - 1 && a.r.top < b.r.bottom - 1 && b.r.top < a.r.bottom - 1) out.push(`${a.name} over ${b.name}`);
  return out;
});

for (const lang of ["en", "es"] as const)
  test(`the header's controls fit one line at every width, with its search open too (${lang})`, async ({ app: page, server }) => {
    await server.backend.server.invoke("settings.update", { language: lang }, { clientId: "setup", origin: "dev" });
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await expect(page.getByTestId("list-title")).toHaveText(lang === "es" ? "Entrada" : "Inbox");
    const widths = [300, 364, 380, 428, 492, 556, 604];
    await openRow(page, 1);
    for (const w of widths) {
      await listWidth(page, w);
      expect.soft(await crowded(page), `${w} px`).toEqual([]);
    }
    await page.locator("[data-testid=thread-list] [role=listbox]").focus();
    await page.keyboard.press("Escape");
    await search(page, "design");
    await openRow(page, 1);
    for (const w of widths) {
      await listWidth(page, w);
      expect.soft(await crowded(page), `${w} px, searching`).toEqual([]);
      expect((await page.getByTestId("search-input").boundingBox())!.width, `${w} px`).toBeGreaterThan(70);
    }
  });

test("a search beside what it found: emptied, the field keeps the keys; the words found in a message's text still show", async ({ app: page, server }) => {
  await ingestConversation(server, { subject: "An order with a subject long enough to take the whole of its line", count: 1, says: "The zanahoria is ready to go out today", now: E2E_NOW });
  await search(page, "zanahoria");
  await expect(rows(page)).toHaveCount(1);
  await openRow(page, 0);
  await listWidth(page, 492);
  await expect(rows(page).first().locator("mark")).toBeVisible();
  await expect(page.getByTestId("search-input")).toBeVisible();
  await page.getByTestId("search-input").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await expect(page.getByTestId("search-input")).toBeFocused();
  await page.keyboard.type("c");
  await expect(page.getByTestId("search-input")).toHaveValue("c");
  await expect(page.getByTestId("compose-title")).toHaveCount(0);
});

test("no category column beside what's open (the owner, 2027-01-01), back as it closes; a date of another year stays on its line", async ({ app: page }) => {
  await page.clock.setFixedTime(new Date(E2E_NOW + 120 * 86_400_000));
  await page.reload();
  await page.locator("[data-ready]").waitFor();
  const filed = page.getByTestId("row-category").locator("visible=true");
  const dates = () => rows(page).evaluateAll((els) => els.slice(0, 12).map((r) => {
    const d = r.querySelector("[data-testid=row-date]")!, b = d.getBoundingClientRect();
    const marks = r.querySelector("[data-testid=row-marks]")!.getBoundingClientRect();
    return { dated: /20\d\d/.test(d.textContent!), oneLine: b.height < 24, clear: marks.right <= b.left, inside: b.right <= r.getBoundingClientRect().right };
  }));
  const good = Array.from({ length: 12 }, () => ({ dated: true, oneLine: true, clear: true, inside: true }));
  await expect(filed.first()).toBeVisible();
  expect(await dates()).toEqual(good);
  await openRow(page, 2);
  await expect(filed).toHaveCount(0);
  await expect(rows(page).locator("[data-cat-dot]").locator("visible=true")).toHaveCount(0);
  expect(await dates()).toEqual(good);
  await page.locator("[data-testid=thread-list] [role=listbox]").focus();
  await page.keyboard.press("Escape");
  await expect(filed.first()).toBeVisible();
});
