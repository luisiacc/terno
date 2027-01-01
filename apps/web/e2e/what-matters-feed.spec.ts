/**
 * Plan 210: What matters as a feed with its history (plan 324: a calm list, Earlier behind its pill, closed at first). The
 * open part on top, the automated row, the pills, then "Earlier": each
 * conversation's newest closing, newest first, paged in as the feed is scrolled; Done moves a line from the open part to
 * the history and Undo moves it back; a new item arrives while the feed is on screen; virtualized; axe in light and dark.
 */
import type { Page } from "@playwright/test";
import { sqlDb } from "../../backend-dev/src/server";
import { E2E_NOW } from "./constants";
import { axeBothModes, expect, fresh, scenario, test, type DevServerFixture } from "./fixtures";
import { item, message } from "./helpers/today";

test.use({ backendOptions: { network: true }, today: true });

const dev = { clientId: "setup", origin: "dev" as const };
const HOUR = 3_600_000;
/** more than the first page (40) holds, so the history pages */
const CLOSED = 60;

/** plan 210 (iteration 1): one conversation with several of the reader's items today: a kind, its words, its hour (or none) */
async function items(server: DevServerFixture, key: string, rows: { kind: "pay" | "event" | "delivery"; text: string; hour: number | null }[]) {
  const store = server.backend.store;
  const db = sqlDb(store);
  const text = rows.map((r) => `${r.text}.`).join(" ");
  await store.sync.ingest([message(server, key, { name: "Lumen", email: `${key}@lumen.test` }, `About ${key}`, text, E2E_NOW, { isRead: false, inInbox: true })], { applyFilters: false, now: E2E_NOW, classifier: null });
  const m = db.get<{ id: number; thread_id: number }>("SELECT id, thread_id FROM messages WHERE provider_msg_id = ?", key)!;
  await store.dated.marks.queueScan([m.id], E2E_NOW);
  const day0 = new Date(E2E_NOW);
  const day = `${day0.getFullYear()}-${String(day0.getMonth() + 1).padStart(2, "0")}-${String(day0.getDate()).padStart(2, "0")}`;
  const moment = (hour: number | null) => {
    const d = new Date(E2E_NOW);
    d.setHours(hour ?? 23, hour === null ? 59 : 0, 0, 0);
    return d.getTime();
  };
  await store.dated.finish({ messageId: m.id, threadId: m.thread_id, fromScan: true, rows: rows.map((r, i) => ({ kind: r.kind, item: i, text: r.text, quote: `${r.text}.`, dueDay: day, dueAt: moment(r.hour), timed: r.hour !== null, dated: true, actAt: E2E_NOW - 86_400_000 })), settled: [], now: E2E_NOW, model: "demo", provider: "fake", promptVersion: 1, clearGeneration: store.dated.clearGeneration() });
  return m.thread_id;
}

const feed = (page: Page) => page.getByTestId("wm-feed");
const line = (page: Page, text: string) => feed(page).locator("[data-thread-id]").filter({ hasText: text });
const scroller = (page: Page) => feed(page).locator('[data-keep-scroll="list"]');
/** an open item (never its history line) */
const openLine = (page: Page, text: string) => feed(page).locator("[data-thread-id]:not([data-history])").filter({ hasText: text });

/** Down from the top until a line is drawn (the feed draws only what's near the view), pages coming in on the way. */
async function reach(page: Page, text: string): Promise<void> {
  await scroller(page).evaluate((el) => (el.scrollTop = 0));
  await page.waitForTimeout(100);
  for (let i = 0; i < 120 && !(await line(page, text).count()); i++) {
    await scroller(page).evaluate((el) => (el.scrollTop += el.clientHeight * 0.7));
    await page.waitForTimeout(80);
  }
  await expect(line(page, text)).toBeVisible();
}

/** Plan 324: down to the pills (the feed draws only what's near the view), from wherever it is. */
async function toPills(page: Page): Promise<void> {
  for (let i = 0; i < 60 && !(await feed(page).getByTestId("wm-pills").count()); i++) {
    await scroller(page).evaluate((el) => (el.scrollTop += el.clientHeight * 0.7));
    await page.waitForTimeout(60);
  }
  await feed(page).getByTestId("wm-pills").scrollIntoViewIfNeeded();
}

/** Every row of the feed in order, scrolling from its top to its end; and the most rows ever drawn at once. */
async function walk(page: Page): Promise<{ rows: { kind: string; text: string; tone: string | null; id: string | null }[]; mostDrawn: number }> {
  const seen = new Map<number, { kind: string; text: string; tone: string | null; id: string | null }>();
  let mostDrawn = 0;
  let still = 0;
  await scroller(page).evaluate((el) => (el.scrollTop = 0));
  for (let i = 0; i < 300 && still < 3; i++) {
    const rows = await feed(page).locator("[data-index]").evaluateAll((els) =>
      els.map((e) => {
        // plan 324: no headings; the pills between the open part and what they open
        const it = e.querySelector('[data-testid="wm-item"], [data-testid="wm-pills"], [data-testid="wm-clear"]');
        const id = it?.getAttribute("data-testid");
        const kind = !it ? "?" : id === "wm-pills" ? "pills" : id === "wm-clear" ? "clear" : it.hasAttribute("data-history") ? "history" : it.hasAttribute("data-ahead") ? "coming" : it.hasAttribute("data-thread-id") ? "open" : "auto";
        return { index: Number(e.getAttribute("data-index")), kind, text: it?.querySelector('[data-testid="wm-sentence"]')?.textContent ?? "", tone: it?.getAttribute("data-tone") ?? null, id: it?.getAttribute("data-row-id") ?? null };
      }),
    );
    for (const r of rows) seen.set(r.index, { kind: r.kind, text: r.text, tone: r.tone, id: r.id });
    mostDrawn = Math.max(mostDrawn, await feed(page).locator("[data-thread-id]").count());
    const end = await scroller(page).evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 2);
    still = end ? still + 1 : 0;
    await scroller(page).evaluate((el) => (el.scrollTop += el.clientHeight * 0.7));
    await page.waitForTimeout(end ? 300 : 60);
  }
  return { rows: [...seen.entries()].sort((a, b) => a[0] - b[0]).map(([, r]) => r), mostDrawn };
}

test("the open part, the automated section, the pills and the history under Earlier, paged as it's scrolled; Done to the history and Undo back; a new item live; virtualized; axe", async ({ app: page, server }) => {
  await server.backend.server.invoke("settings.update", { ai: { provider: "fake", model: "demo" }, dated: { enabled: true } }, dev);
  await item(server, "payroll", "Wire payroll", null);
  // the history: closings an hour apart, the newest an hour ago (Bill 59), the oldest 60 hours ago (Bill 0)
  // every other one still in the Inbox: the Inbox's rows and the history's are the same conversations
  for (let i = 0; i < CLOSED; i++) await item(server, `bill-${i}`, `Pay bill ${i}`, E2E_NOW - (CLOSED - i) * HOUR, i % 2 === 0);
  // automated mail: the section between the open part and the history
  await server.backend.store.sync.ingest([message(server, "news-1", { name: "Weekly News", email: "news@weekly.test" }, "Weekly issue", "This week's issue.", E2E_NOW - HOUR, { isRead: false, inInbox: true, listId: "weekly-1" })], { applyFilters: false, now: E2E_NOW, classifier: null });
  sqlDb(server.backend.store).run("UPDATE threads SET person = 0 WHERE subject = 'Weekly issue'");
  await fresh(page);
  await page.getByTestId("nav-today").click();
  await expect(feed(page)).toBeVisible();
  await expect(page.getByTestId("list-title")).toHaveText("What matters");

  await scenario("plan 324: Earlier starts closed: the open part, the automated row, the pills, and no history until it's opened", async () => {
    await expect(line(page, "Wire payroll")).toBeVisible({ timeout: 15_000 });
    const { rows } = await walk(page);
    const kinds = rows.map((r) => r.kind);
    expect(kinds[0]).toBe("open");
    expect(kinds.at(-1)).toBe("pills");
    expect(kinds).not.toContain("history");
    await toPills(page);
    await expect(feed(page).getByTestId("wm-earlier")).toHaveAttribute("aria-expanded", "false");
    await expect(feed(page).getByTestId("wm-earlier")).toHaveAccessibleName("Earlier");
    // by the keys (Codex code review, 5 and 6): the pill keeps the focus as Earlier's rows arrive, and they come into view
    await feed(page).getByTestId("wm-earlier").focus();
    await page.keyboard.press("Enter");
    await expect(feed(page).getByTestId("wm-earlier")).toHaveAttribute("aria-expanded", "true");
    await expect(feed(page).locator("[data-history]").first()).toBeVisible({ timeout: 15_000 });
    await expect(feed(page).locator("[data-history]").first()).toBeInViewport();
    await expect(feed(page).getByTestId("wm-earlier")).toBeFocused();
  });

  await scenario("the open part first, then the automated row, then the pills and Earlier, newest first, every line once, paged in as it's scrolled; only what's near the view is drawn", async () => {
    await reach(page, "Wire payroll");
    await expect(line(page, "Wire payroll")).not.toHaveAttribute("data-history");
    await axeBothModes(page, '[data-testid="wm-feed"]');
    const { rows, mostDrawn } = await walk(page);
    const kinds = rows.map((r) => r.kind);
    expect(kinds[0]).toBe("open");
    expect(kinds.lastIndexOf("open")).toBeLessThan(kinds.indexOf("auto"));
    expect(kinds.indexOf("auto")).toBeLessThan(kinds.indexOf("pills"));
    // the pills once, right above the history
    expect(kinds.filter((k) => k === "pills")).toHaveLength(1);
    expect(kinds[kinds.indexOf("pills") + 1]).toBe("history");
    const history = rows.filter((r) => r.kind === "history").map((r) => Number(/bill (\d+)/.exec(r.text)?.[1]));
    // all sixty, the second page's too, newest first, none twice
    expect(history).toEqual(Array.from({ length: CLOSED }, (_, i) => CLOSED - 1 - i));
    // virtualized: of the 40-odd open lines and 60 history lines, only those near the view were ever in the page
    expect(mostDrawn).toBeLessThan(40);
    await reach(page, "Pay bill 59");
    const newest = line(page, "Pay bill 59");
    await expect(newest).toHaveAttribute("data-history", "true");
    await expect(newest.getByTestId("wm-when")).toHaveText("Done today");
    // plan 324: done, its tile a check and its words struck through
    await expect(newest.getByTestId("wm-done-mark")).toBeVisible();
    await expect(newest.getByTestId("wm-sentence")).toHaveCSS("text-decoration-line", "line-through");
    // nothing to act on in a history line
    await expect(newest.getByTestId("wm-done")).toHaveCount(0);
    // plan 244 (the owner): finished, it reads faded: its words and who at reduced opacity, the focus ring whole (its face
    // grey: the avatars scenario, macOS has none); an open line's aren't. Axe below reads it for everything but contrast
    const button = newest.getByTestId("wm-item-open");
    await expect(button).toHaveAttribute("data-faded", "true");
    expect(await button.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
    for (const id of ["wm-sentence", "wm-meta"]) expect(await newest.getByTestId(id).evaluate((el) => Number(getComputedStyle(el.closest("[data-testid=wm-item-open] > *")!).opacity)), id).toBeLessThan(0.7);
    await axeBothModes(page, '[data-testid="wm-feed"]');
    // open (Codex's critique): in full, as any open row; put away, faded again
    await button.click();
    await expect(newest).toHaveAttribute("data-open", "true");
    await expect(button).not.toHaveAttribute("data-faded");
    expect(await newest.getByTestId("wm-sentence").evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
    await page.keyboard.press("Escape");
    await expect(newest).not.toHaveAttribute("data-open");
    await expect(button).toHaveAttribute("data-faded", "true");
  });

  await scenario("Codex code review: back from the Inbox to a deep line, the history comes back whole, the Inbox's conversations too", async () => {
    await reach(page, "Pay bill 2.");
    await line(page, "Pay bill 2.").getByTestId("wm-item-open").click();
    await expect(page.getByTestId("reader")).toBeVisible();
    await page.getByTestId("nav-inbox").click();
    await expect(page.getByTestId("thread-list")).toBeVisible();
    await page.getByTestId("nav-today").click();
    await expect(line(page, "Pay bill 2.")).toHaveAttribute("data-open", "true", { timeout: 15_000 });
    const history = (await walk(page)).rows.filter((r) => r.kind === "history").map((r) => Number(/bill (\d+)/.exec(r.text)?.[1]));
    expect(history).toEqual(Array.from({ length: CLOSED }, (_, i) => CLOSED - 1 - i));
    await page.keyboard.press("Escape");
  });

  await scenario("Codex code review, round 2: scrolled deep with nothing open, the Inbox and back, the feed is where it was", async () => {
    await reach(page, "Pay bill 3.");
    // the line at the top of the view, past the history's first page
    await line(page, "Pay bill 3.").evaluate((el) => {
      const sc = el.closest('[data-keep-scroll="list"]')!;
      sc.scrollTop += el.getBoundingClientRect().top - sc.getBoundingClientRect().top;
    });
    await page.waitForTimeout(300);
    await page.getByTestId("nav-inbox").click();
    await expect(page.getByTestId("thread-list")).toBeVisible();
    await page.getByTestId("nav-today").click();
    await expect(line(page, "Pay bill 3.")).toBeInViewport({ timeout: 15_000 });
  });

  await scenario("Done moves a line to the top of the history, quiet and saying so; Undo puts it back in the open part", async () => {
    await reach(page, "Wire payroll");
    await line(page, "Wire payroll").getByTestId("wm-item-open").click();
    await page.keyboard.press("d");
    await expect(page.getByTestId("snack")).toContainText("Done: Wire payroll");
    await page.keyboard.press("Escape");
    await reach(page, "Wire payroll");
    const done = line(page, "Wire payroll");
    await expect(done).toHaveAttribute("data-history", "true");
    await expect(done.getByTestId("wm-when")).toHaveText("Done today");
    // at the history's top: the row before it is the pills (plan 324: no headings)
    const above = await done.evaluate((el) => {
      const row = el.closest("[data-index]")!;
      const prev = [...row.parentElement!.children].find((c) => Number(c.getAttribute("data-index")) === Number(row.getAttribute("data-index")) - 1);
      return prev?.querySelector("[data-testid]")?.getAttribute("data-testid") ?? null;
    });
    expect(above).toBe("wm-pills");
    await page.keyboard.press("z");
    await reach(page, "Wire payroll");
    await expect(line(page, "Wire payroll")).not.toHaveAttribute("data-history");
    await expect(feed(page).locator("[data-history]").filter({ hasText: "Wire payroll" })).toHaveCount(0);
  });

  await scenario("Codex code review: the skip link brings the keys back to the item put away, scrolled out of view meanwhile", async () => {
    await reach(page, "Wire payroll");
    await openLine(page, "Wire payroll").getByTestId("wm-item-open").click();
    await page.keyboard.press("Escape");
    await reach(page, "Pay bill 0.");
    await expect(openLine(page, "Wire payroll")).toHaveCount(0);
    await page.getByTestId("skip-to-list").focus();
    await page.keyboard.press("Enter");
    const back = openLine(page, "Wire payroll").getByTestId("wm-item-open");
    await expect(back).toBeFocused();
    await expect(back).toBeInViewport();
  });

  await scenario("a new item arrives while the feed is on screen", async () => {
    await scroller(page).evaluate((el) => (el.scrollTop = 0));
    await item(server, "rent", "Pay the rent", null);
    server.backend.today.changed();
    await expect(line(page, "Pay the rent")).toBeVisible({ timeout: 15_000 });
    await expect(line(page, "Pay the rent")).not.toHaveAttribute("data-history");
  });
});

test("an item: one sentence led by its tile, when at its end, who read with it; its conversation beside the feed, put away by Esc, the reader's Close or a second click; D and z; axe in light and dark", async ({ app: page, server }) => {
  await server.backend.server.invoke("settings.update", { ai: { provider: "fake", model: "demo" }, dated: { enabled: true } }, dev);
  await item(server, "payroll", "Wire payroll", null);
  await item(server, "rent", "Pay the rent", null);
  await fresh(page);
  await page.getByTestId("nav-today").click();
  const it = line(page, "Wire payroll");
  const open = it.getByTestId("wm-item-open");

  await scenario("one plain sentence, its when at its end; nothing opens by itself, so the feed has the reader's room", async () => {
    await expect(it).toContainText("Wire payroll.", { timeout: 15_000 });
    // after the UI panel: when in a column of its own, the list's words, the ink for today; never the email's date
    await expect(it.getByTestId("wm-when")).toHaveText(/^1:00\sPM$/);
    await expect(it).toHaveAttribute("data-tone", "today");
    // plan 324: who isn't drawn (the tile shows them) but read with the sentence
    await expect(it.getByTestId("wm-meta")).toHaveText("Billing");
    await expect(open).toHaveAccessibleName(/^Wire payroll\. ?, Billing/);
    // on one line: when beside the sentence, at the line's end
    const [sentence, when] = [(await it.getByTestId("wm-sentence").boundingBox())!, (await it.getByTestId("wm-when").boundingBox())!];
    expect(when.x).toBeGreaterThan(sentence.x + sentence.width - 1);
    expect(Math.abs(when.y + when.height / 2 - (sentence.y + sentence.height / 2))).toBeLessThanOrEqual(3);
    // Done and Later in words (the owner), out of sight until the item is hovered or focused
    const controls = it.getByTestId("wm-controls");
    // unseen, they take no pointer (Codex code review, 2: a tap never lands on an unseen Done)
    await expect(controls).toHaveCSS("opacity", "0");
    await expect(controls).toHaveCSS("pointer-events", "none");
    await it.hover();
    await expect(controls).toHaveCSS("opacity", "1");
    await expect(controls).toHaveCSS("pointer-events", "auto");
    // in place of when (the row's title still says it); the face stays
    await expect(it.getByTestId("wm-when").locator("..")).toHaveCSS("opacity", "0");
    await expect(it.getByTestId("wm-tile")).toHaveCSS("opacity", "1");
    await expect(it.getByTestId("wm-done")).toHaveText("Done");
    await expect(it.getByTestId("wm-later")).toHaveText("Later");
    await expect(it.getByTestId("wm-done")).toHaveAccessibleName("Done");
    await expect(it.getByTestId("wm-done")).toHaveAccessibleDescription("Wire payroll.");
    await expect(it.getByTestId("wm-later")).toHaveAccessibleName("Later");
    // nothing moves under the pointer: the sentence and when stay where they were
    expect((await it.getByTestId("wm-sentence").boundingBox())!).toEqual(sentence);
    expect((await it.getByTestId("wm-when").boundingBox())!).toEqual(when);
    await page.mouse.move(0, 0);
    await expect(controls).toHaveCSS("opacity", "0");
    await expect(feed(page).getByTestId("wm-heading")).toHaveCount(0);
    // plan 324 (the owner): no hairline, and rows stand apart, so two fills never touch
    const rows = feed(page).locator("[data-testid=wm-item]");
    const [a, b] = [(await rows.nth(0).boundingBox())!, (await rows.nth(1).boundingBox())!];
    expect(b.y - (a.y + a.height)).toBeGreaterThanOrEqual(1);
    await expect(page.getByTestId("reader")).toHaveCount(0);
    await axeBothModes(page, '[data-testid="wm-feed"]');
  });

  await scenario("its conversation opens beside the feed, and Esc puts it away, the keys back on the item", async () => {
    await open.click();
    await expect(page.getByTestId("reader")).toBeVisible();
    await expect(page.locator("#reader-subject")).toHaveText("Wire payroll (payroll)");
    await expect(it).toHaveAttribute("data-open");
    await expect(feed(page)).toBeVisible();
    // under the pointer, Done and Later; at rest, none (plan 214, after the second rating: the reader beside it has them;
    // the open button's aria-expanded isn't Later's)
    await it.hover();
    await expect(it.getByTestId("wm-controls")).toHaveCSS("opacity", "1");
    await page.mouse.move(0, 0);
    await expect(it.getByTestId("wm-controls")).toHaveCSS("opacity", "0");
    // plan 324: beside the reader the feed is narrow, and when goes under the sentence
    const [sentence, when] = [(await it.getByTestId("wm-sentence").boundingBox())!, (await it.getByTestId("wm-when").boundingBox())!];
    expect(when.y).toBeGreaterThanOrEqual(sentence.y + sentence.height - 1);
    // and the face is centred on the words, the sentence's lines and the when under them (the owner)
    const centred = await feed(page).locator("[data-testid=wm-item]").evaluateAll((items) =>
      items.flatMap((el) => {
        const tile = el.querySelector("[data-testid=wm-tile]")!.getBoundingClientRect();
        const parts = [el.querySelector("[data-testid=wm-sentence]"), el.querySelector("[data-testid=wm-when]")].flatMap((p) => (p ? [p.getBoundingClientRect()] : []));
        const [top, bottom] = [Math.min(...parts.map((r) => r.top)), Math.max(...parts.map((r) => r.bottom))];
        return parts.length > 1 ? [Math.abs(tile.top + tile.height / 2 - (top + bottom) / 2)] : [];
      }),
    );
    expect(centred.length).toBeGreaterThan(0);
    for (const off of centred) expect(off).toBeLessThanOrEqual(1.5);
    expect(Math.abs(when.x - sentence.x)).toBeLessThanOrEqual(1);
    // the row beside the open one, hovered: two fills, apart (the owner: never one block)
    const other = line(page, "Pay the rent");
    await other.hover();
    const [o, i] = [(await other.boundingBox())!, (await it.boundingBox())!];
    expect(o.y >= i.y + i.height + 1 || i.y >= o.y + o.height + 1).toBe(true);
    await page.mouse.move(0, 0);
    await expect(page.getByTestId("thread-dated-done")).toBeVisible();
    await expect(open).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("reader")).toHaveCount(0);
    await expect(it).not.toHaveAttribute("data-open");
    await expect(open).toHaveAttribute("aria-expanded", "false");
    await expect(open).toBeFocused();
  });

  await scenario("the reader's Close (after Forward) and a click on the open item put it away too; only beside the feed", async () => {
    await open.click();
    const close = page.getByTestId("reader-close");
    await expect(close).toHaveAccessibleName("Close email");
    await axeBothModes(page, "[data-reader-toolbar]");
    // the toolbar's last control, after Reply and Forward, on their line
    const box = async (id: string) => (await page.getByTestId(id).boundingBox())!;
    const [forward, x] = [await box("action-forward"), await close.boundingBox()];
    expect(x!.x).toBeGreaterThan(forward.x + forward.width);
    expect(Math.abs(x!.y + x!.height / 2 - (forward.y + forward.height / 2))).toBeLessThanOrEqual(1);
    await close.click();
    await expect(page.getByTestId("reader")).toHaveCount(0);
    await expect(open).toBeFocused();
    await expect(open).toHaveAttribute("aria-expanded", "false");
    // the place is kept: j/k go on from the item it was opened from
    await expect(it).toHaveAttribute("data-cursor");
    const at = await feed(page).locator("[data-thread-id]").evaluateAll((els, id) => els.findIndex((e) => e.getAttribute("data-thread-id") === id), await it.getAttribute("data-thread-id"));
    await page.keyboard.press(at > 0 ? "k" : "j");
    await expect(page.getByTestId("reader")).toBeVisible();
    await expect(feed(page).locator("[data-thread-id]").nth(at > 0 ? at - 1 : at + 1)).toHaveAttribute("data-open");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("reader")).toHaveCount(0);
    // the same item again: open, then closed by a second click
    await open.click();
    await expect(page.getByTestId("reader")).toBeVisible();
    await open.click();
    await expect(page.getByTestId("reader")).toHaveCount(0);
    await expect(it).not.toHaveAttribute("data-open");
    // the Inbox's reader has no Close
    await page.getByTestId("nav-inbox").click();
    await page.getByTestId("thread-row").first().click();
    await expect(page.getByTestId("reader")).toBeVisible();
    await expect(page.getByTestId("reader-close")).toHaveCount(0);
    await page.getByTestId("nav-today").click();
    await expect(feed(page)).toBeVisible();
  });

  await scenario("plan 236: the feed beside the reader keeps a width of its own, apart from the Inbox's list, named for it; both after a reload", async () => {
    const width = async () => Math.round((await page.locator("#app-list").boundingBox())!.width);
    const handle = page.getByTestId("pane-handle-list");
    const inboxOpen = async () => {
      await page.getByTestId("nav-inbox").click();
      await page.getByTestId("thread-row").first().click();
      await expect(page.getByTestId("reader")).toBeVisible();
    };
    // the feed's conversation put away before leaving it: coming back, nothing is open and a click opens it
    const feedOpen = async () => {
      await page.getByTestId("nav-today").click();
      await open.click();
      await expect(page.getByTestId("reader")).toBeVisible();
    };
    const feedClose = async () => {
      await page.getByTestId("reader-close").click();
      await expect(page.getByTestId("reader")).toHaveCount(0);
    };
    await inboxOpen();
    const inbox = await width();
    await expect(handle).toHaveAccessibleName("Resize message list");
    // never resized, the feed starts at the design's width, the list's
    await feedOpen();
    expect(await width()).toBe(inbox);
    await expect(handle).toHaveAccessibleName("Resize “What matters”");
    await handle.focus();
    await page.keyboard.press("Shift+ArrowRight");
    await expect.poll(width).toBe(inbox + 64);
    await expect(handle).toHaveAttribute("aria-valuenow", String(inbox + 64));
    await feedClose();
    // the Inbox's list didn't follow; narrowed, the feed doesn't follow it
    await inboxOpen();
    expect(await width()).toBe(inbox);
    await expect(handle).toHaveAttribute("aria-valuenow", String(inbox));
    await handle.focus();
    await page.keyboard.press("Shift+ArrowLeft");
    await expect.poll(width).toBe(inbox - 64);
    await feedOpen();
    expect(await width()).toBe(inbox + 64);
    expect(JSON.parse((await page.evaluate(() => localStorage.getItem("terno:panes")))!)).toMatchObject({ list: inbox - 64, feed: inbox + 64 });
    // each after a reload: the view it comes back on, at its own width, then the other
    await page.reload();
    await expect(page.getByTestId("reader")).toBeVisible();
    const onFeed = await feed(page).isVisible();
    expect(await width()).toBe(onFeed ? inbox + 64 : inbox - 64);
    if (onFeed) await feedClose();
    await feedOpen();
    expect(await width()).toBe(inbox + 64);
    await feedClose();
    await inboxOpen();
    expect(await width()).toBe(inbox - 64);
    // Enter resets the one showing: the Inbox's, then the feed's
    await handle.focus();
    await page.keyboard.press("Enter");
    await expect.poll(width).toBe(inbox);
    await feedOpen();
    expect(await width()).toBe(inbox + 64);
    await handle.focus();
    await page.keyboard.press("Enter");
    await expect.poll(width).toBe(inbox);
    expect(await page.evaluate(() => localStorage.getItem("terno:panes"))).toBeNull();
    await feedClose();
  });

  await scenario("D on the open item is its Done, and z brings it back", async () => {
    if (await page.getByTestId("reader").count()) await page.keyboard.press("Escape");
    await open.click();
    await expect(it).toHaveAttribute("data-open");
    await page.keyboard.press("d");
    await expect(page.getByTestId("snack")).toContainText("Done: Wire payroll");
    await expect(feed(page).locator("[data-thread-id]:not([data-history])").filter({ hasText: "Wire payroll" })).toHaveCount(0);
    await page.keyboard.press("z");
    await expect(feed(page).locator("[data-thread-id]:not([data-history])").filter({ hasText: "Wire payroll" })).toBeVisible();
    await expect(page.locator("[data-testid=snack-dock][data-undoing]")).toHaveCount(0);
  });

  await scenario("Codex code review: the wide feed is the page's main landmark; D finishes the item the keyboard is on; j takes the keys with the item it opens", async () => {
    if (await page.getByTestId("reader").count()) await page.keyboard.press("Escape");
    await expect(page.getByTestId("reader")).toHaveCount(0);
    // the feed alone: its pane is the page's main content (as List's one pane is)
    await expect(page.getByRole("main")).toHaveCount(1);
    await expect(page.getByRole("main").getByTestId("wm-feed")).toHaveCount(1);
    await openLine(page, "Wire payroll").getByTestId("wm-item-open").click();
    // the reader beside it is the main content then, alone
    await expect(page.getByRole("main")).toHaveCount(1);
    await expect(page.getByRole("main").getByTestId("wm-feed")).toHaveCount(0);
    // the keyboard on the other item: D is that one's, the open one stays
    await openLine(page, "Pay the rent").getByTestId("wm-item-open").focus();
    await page.keyboard.press("d");
    await expect(page.getByTestId("snack")).toContainText("Done: Pay the rent");
    await expect(openLine(page, "Wire payroll")).toHaveAttribute("data-open", "true");
    // round 2: the keys go on to another item, never nowhere (a second D would have been the open one's)
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toBe("wm-item-open");
    await page.keyboard.press("z");
    await expect(openLine(page, "Pay the rent")).toBeVisible();
    // the Undo landed whole (the row back is only its first part; what it puts back follows), before the next keys
    await expect(page.locator("[data-testid=snack-dock][data-undoing]")).toHaveCount(0);
    // j opens the next item and the keys go with it: Enter and D are that one's
    await page.keyboard.press("Escape");
    await openLine(page, "Wire payroll").getByTestId("wm-item-open").focus();
    await page.keyboard.press("k");
    await page.keyboard.press("j");
    // (the focused element's item is the open one)
    await expect.poll(() => page.evaluate(() => { const item = document.activeElement?.closest("[data-testid=wm-item]"); return !!item?.hasAttribute("data-open") && document.activeElement?.getAttribute("data-testid"); })).toBe("wm-item-open");
    await page.keyboard.press("Escape");
  });

  await scenario("Codex code review: Tab to an item, Enter opens it, Esc puts it away: back on the item with no ring (plan 54)", async () => {
    const button = openLine(page, "Wire payroll").getByTestId("wm-item-open");
    await button.focus();
    // the ring on, as a Tab leaves it (focus-ring.spec's way)
    await button.focus();
    await page.evaluate(() => document.documentElement.toggleAttribute("data-focus-ring", true));
    await expect(button).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.hasAttribute("data-focus-ring"))).toBe(true);
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("reader")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("reader")).toHaveCount(0);
    await expect(button).toBeFocused();
    await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute("data-focus-ring"))).toBe(false);
  });

  await scenario("Codex code review: / from What matters searches, in the list's field, everywhere", async () => {
    await openLine(page, "Wire payroll").getByTestId("wm-item-open").focus();
    await page.keyboard.press("/");
    await expect(page.getByTestId("search-input")).toBeFocused();
    await page.keyboard.type("Wire payroll");
    await expect(page.getByTestId("thread-row").filter({ hasText: "Wire payroll" }).first()).toBeVisible({ timeout: 15_000 });
  });
});

test("the owner's inbox-zero setting: the gear on What matters' title row shows the finished items and hides them again, the Earlier pill the same switch; Settings has it too, and More settings opens it", async ({ app: page, server }) => {
  await server.backend.server.invoke("settings.update", { ai: { provider: "fake", model: "demo" }, dated: { enabled: true } }, dev);
  await item(server, "payroll", "Wire payroll", null);
  await item(server, "closed-1", "Pay the old bill", E2E_NOW - HOUR);
  await fresh(page);
  await page.getByTestId("nav-today").click();
  await expect(line(page, "Wire payroll")).toBeVisible({ timeout: 15_000 });
  const earlier = feed(page).locator("[data-history]");
  const pill = feed(page).getByTestId("wm-earlier");
  const gear = page.getByTestId("wm-options");
  const toggle = page.getByTestId("wm-options-finished");

  await scenario("the gear: on the title's row, named; finished items start hidden (plan 324); its switch shows the history at once, the pill saying so, and hides it again", async () => {
    await expect(gear).toHaveAccessibleName("“What matters” options");
    const mid = async (id: string) => page.getByTestId(id).evaluate((el) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; });
    expect(Math.abs((await mid("wm-options")) - (await mid("list-title")))).toBeLessThanOrEqual(2);
    await expect(earlier).toHaveCount(0);
    await toPills(page);
    await expect(pill).toHaveAttribute("aria-expanded", "false");
    await gear.click();
    await expect(page.getByTestId("wm-options-panel")).toBeVisible();
    await expect(toggle).toHaveAccessibleName("Show finished items");
    // plan 210 (iteration 1): who reads the mail for it, where its options are
    await expect(page.getByTestId("wm-options-privacy")).toHaveText(/^To find bills, trips and requests, Terno reads each new message with .+ on this Mac; nothing leaves your Mac for them\.$/);
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await axeBothModes(page, '[data-testid="wm-options-panel"]');
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
    await reach(page, "Pay the old bill");
    await expect(line(page, "Pay the old bill")).toHaveAttribute("data-history", "true");
    await toPills(page);
    await expect(pill).toHaveAttribute("aria-expanded", "true");
    await expect.poll(async () => ((await server.backend.server.invoke("app.bootstrap", {}, dev)) as { settings: { today: { finished?: boolean } } }).settings.today.finished).toBe(true);
    await gear.click();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect(earlier).toHaveCount(0);
    await toPills(page);
    await expect(pill).toHaveAttribute("aria-expanded", "false");
    await expect.poll(async () => ((await server.backend.server.invoke("app.bootstrap", {}, dev)) as { settings: { today: { finished?: boolean } } }).settings.today.finished).toBe(false);
    // Done still takes a line off the top, with its Undo
    await page.keyboard.press("Escape");
    await reach(page, "Wire payroll");
    await line(page, "Wire payroll").getByTestId("wm-item-open").click();
    await page.keyboard.press("d");
    await expect(line(page, "Wire payroll")).toHaveCount(0);
    await expect(page.getByTestId("snack")).toContainText("Done: Wire payroll");
    await page.keyboard.press("z");
    await expect(line(page, "Wire payroll")).toBeVisible();
    await page.keyboard.press("Escape");
    // shown again by the pill: the history comes back, and the gear's switch says so (one switch)
    await page.keyboard.press("Escape");
    await toPills(page);
    await pill.click();
    await expect(pill).toHaveAttribute("aria-expanded", "true");
    await reach(page, "Pay the old bill");
    await expect(line(page, "Pay the old bill")).toHaveAttribute("data-history", "true");
    await gear.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
  });

  await scenario("Codex code review: with the options open, the mail's keys don't reach the mail behind them", async () => {
    await reach(page, "Wire payroll");
    await line(page, "Wire payroll").getByTestId("wm-item-open").click();
    await expect(line(page, "Wire payroll")).toHaveAttribute("data-open");
    await gear.click();
    await toggle.focus();
    for (const key of ["d", "j", "k", "e"]) await page.keyboard.press(key);
    await expect(line(page, "Wire payroll")).toHaveAttribute("data-open");
    await expect(page.getByTestId("snack")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("wm-options-panel")).toHaveCount(0);
    await expect(line(page, "Wire payroll")).toHaveAttribute("data-open");
    await page.keyboard.press("Escape");
  });

  await scenario("More settings opens Settings at the same switch, which changes it too", async () => {
    await gear.click();
    await page.getByTestId("wm-options-more").click();
    const row = page.getByTestId("today-finished");
    await expect(row).toBeVisible();
    await expect(page.getByTestId("today-privacy")).toContainText("To find bills, trips and requests, Terno reads each new message with");
    await expect(row).toBeInViewport();
    await expect(row).toHaveAttribute("aria-checked", "true");
    await row.click();
    await expect(row).toHaveAttribute("aria-checked", "false");
    await page.keyboard.press("Escape");
    await expect(earlier).toHaveCount(0);
    await toPills(page);
    await expect(pill).toHaveAttribute("aria-expanded", "false");
    await gear.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
  });
});


test("plan 210 (iteration 1): inside a day, tasks before plans; iteration 2: a conversation with both is two rows; the item's keys in its tooltips", async ({ app: page, server }) => {
  await server.backend.server.invoke("settings.update", { ai: { provider: "fake", model: "demo" }, dated: { enabled: true } }, dev);
  // a breakfast at 9:00 and a parcel today, then the payroll at 1:00 PM; one conversation with a dinner at 8:00 and a deposit
  await items(server, "breakfast", [{ kind: "event", text: "Team breakfast", hour: 9 }]);
  await items(server, "parcel", [{ kind: "delivery", text: "Your parcel arrives", hour: null }]);
  await item(server, "payroll", "Wire payroll", null);
  await items(server, "mixed", [
    { kind: "event", text: "Dinner at Lumen", hour: 8 },
    { kind: "pay", text: "Pay the deposit", hour: null },
  ]);
  // written behind the reader's back: What matters reads its items again
  server.backend.today.changed();
  await fresh(page);
  await page.getByTestId("nav-today").click();
  await expect(line(page, "Wire payroll")).toBeVisible({ timeout: 15_000 });

  await scenario("what you do first, by its time (the payroll) then the untimed (the deposit); then what happens, by its time (the dinner, the breakfast) then the untimed (the parcel); the deposit's conversation is two rows, its dinner its own", async () => {
    const order = (await walk(page)).rows.filter((r) => r.kind === "open").map((r) => r.text);
    const today = order.filter((t) => /payroll|deposit|breakfast|parcel|Dinner/.test(t));
    // (iteration 5, revision 7: one key, what you do before what happens to you, each by its time and then the untimed)
    expect(today).toEqual(["Wire payroll.", "Pay the deposit.", "Dinner at Lumen.", "Team breakfast.", "Your parcel arrives."]);
    await reach(page, "Pay the deposit");
    const deposit = openLine(page, "Pay the deposit");
    await expect(deposit.getByTestId("wm-meta")).not.toContainText("Dinner at Lumen");
    await expect(deposit).toHaveAttribute("data-tone", "today");
    const conversation = (await deposit.getAttribute("data-thread-id"))!;
    await reach(page, "Dinner at Lumen");
    await expect(openLine(page, "Dinner at Lumen")).toHaveAttribute("data-thread-id", conversation);
    await reach(page, "Team breakfast");
    await expect(openLine(page, "Team breakfast")).toHaveAttribute("data-tone", "later");
    await reach(page, "Pay the deposit");
    // D on it is the deposit's
    await deposit.getByTestId("wm-item-open").focus();
    await page.keyboard.press("d");
    await expect(page.getByTestId("snack")).toContainText("Done: Pay the deposit");
    await page.keyboard.press("z");
    await expect(openLine(page, "Pay the deposit")).toBeVisible();
  });

  await scenario("plan 324: Done and Later in words at the row's end, on its first line, over the row's fill, nothing moving under the pointer: wide, beside the open email, in Spanish", async () => {
    const clear = async (beside: boolean) => {
      const deposit = openLine(page, "Pay the deposit");
      const [row, done, later, sentence] = [(await deposit.boundingBox())!, (await deposit.getByTestId("wm-done").boundingBox())!, (await deposit.getByTestId("wm-later").boundingBox())!, (await deposit.getByTestId("wm-sentence").boundingBox())!];
      const line = await deposit.getByTestId("wm-sentence").evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
      // Done, then Later, inside the row, at its end
      expect(done.x + done.width).toBeLessThanOrEqual(later.x);
      expect(later.x + later.width).toBeLessThanOrEqual(row.x + row.width);
      expect(done.x).toBeGreaterThan(row.x + row.width / (beside ? 3 : 2));
      // centred on the sentence's first line
      for (const b of [done, later]) expect(Math.abs(b.y + b.height / 2 - (sentence.y + line / 2))).toBeLessThanOrEqual(2);
      // whole: nothing between them and the row that masks or clips is smaller than they are (the owner: the backdrop's fade
      // mask, a line high, cut off the top of Done's outline, 24 px)
      for (const id of ["wm-done", "wm-later"]) {
        const cut = await deposit.getByTestId(id).evaluate((el) => {
          const box = el.getBoundingClientRect();
          for (let a = el.parentElement; a && a.dataset.testid !== "wm-item"; a = a.parentElement) {
            const style = getComputedStyle(a);
            if (style.maskImage === "none" && style.clipPath === "none" && style.overflow === "visible") continue;
            const r = a.getBoundingClientRect();
            if (box.top < r.top || box.bottom > r.bottom || box.left < r.left || box.right > r.right) return a.dataset.testid ?? a.className;
          }
          return null;
        });
        expect(cut, id).toBeNull();
      }
      // over the row's own fill, faded in over the words before them
      expect(await deposit.getByTestId("wm-controls-fill").evaluate((el) => getComputedStyle(el).backgroundImage)).toContain("linear-gradient");
    };
    for (const language of ["en", "es"] as const) {
      await server.backend.server.invoke("settings.update", { language }, dev);
      await fresh(page);
      await page.getByTestId("nav-today").click();
      await expect(page.getByTestId("list-title")).toHaveText(language === "en" ? "What matters" : "Lo importante");
      await reach(page, "Pay the deposit");
      const before = (await openLine(page, "Pay the deposit").getByTestId("wm-sentence").boundingBox())!;
      await openLine(page, "Pay the deposit").hover();
      await clear(false);
      expect((await openLine(page, "Pay the deposit").getByTestId("wm-sentence").boundingBox())!).toEqual(before);
      // (Codex code review) its Later menu open, the pointer on it: still clear, and its controls still shown
      await openLine(page, "Pay the deposit").getByTestId("wm-later").click();
      await page.getByTestId("wm-later-menu").hover();
      await expect(openLine(page, "Pay the deposit").getByTestId("wm-controls")).toHaveCSS("opacity", "1");
      await clear(false);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("wm-later-menu")).toHaveCount(0);
      await openLine(page, "Pay the deposit").getByTestId("wm-item-open").click();
      await expect(page.getByTestId("reader")).toBeVisible();
      // the open row shows them under the pointer only (plan 214)
      await openLine(page, "Pay the deposit").hover();
      await clear(true);
      await page.keyboard.press("Escape");
      await page.mouse.move(0, 0);
    }
    // the owner: in a palette whose hover is a translucent wash (Terno Dark), the backdrop painted the wash again over the row's
    // own, a lighter box with a smear before Done. On a short sentence, the row is one fill from the words' end up to Done
    await server.backend.server.invoke("settings.update", { language: "en", theme: "dark", darkTheme: "terno-dark" }, dev);
    await fresh(page);
    await page.getByTestId("nav-today").click();
    await reach(page, "Pay the deposit");
    const deposit = openLine(page, "Pay the deposit");
    await deposit.hover();
    await expect(deposit.getByTestId("wm-controls")).toHaveCSS("opacity", "1");
    const [words, done, controls] = [(await deposit.getByTestId("wm-sentence").boundingBox())!, (await deposit.getByTestId("wm-done").boundingBox())!, (await deposit.getByTestId("wm-controls").boundingBox())!];
    const wordsEnd = words.x + (await deposit.getByTestId("wm-sentence").evaluate((el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect().width; }));
    expect(controls.x).toBeGreaterThan(wordsEnd + 8);
    const strip = await page.screenshot({ clip: { x: wordsEnd + 4, y: controls.y + controls.height / 2, width: done.x - 2 - (wordsEnd + 4), height: 1 }, animations: "disabled" });
    const spread = await page.evaluate(async (b64) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      const { data, width } = ctx.getImageData(0, 0, bitmap.width, 1);
      let most = 0;
      for (let x = 1; x < width; x++) most = Math.max(most, Math.abs(data[x * 4]! - data[0]!) + Math.abs(data[x * 4 + 1]! - data[1]!) + Math.abs(data[x * 4 + 2]! - data[2]!));
      return most;
    }, strip.toString("base64"));
    expect(spread).toBeLessThanOrEqual(3);
    await page.mouse.move(0, 0);
    await server.backend.server.invoke("settings.update", { language: "en", theme: "system", darkTheme: "design" }, dev);
    await fresh(page);
    await page.getByTestId("nav-today").click();
    await expect(page.getByTestId("list-title")).toHaveText("What matters");
  });

  await scenario("plan 324: who wrote, their face in the row's tile in every design, on the first line; the words on the title's line", async () => {
    // the project's design, put back after (the e2e project's is macOS)
    const was = (test.info().project.use as { design?: "lumen" | "atelier" | "luma" | "graphite" | "relief" | "prism" }).design ?? "macos";
    const design = async (d: typeof was | "lumen" | "macos") => {
      await server.backend.server.invoke("settings.update", { design: d, lightTheme: "design", darkTheme: "design" }, dev);
      await fresh(page);
      await page.getByTestId("nav-today").click();
      await expect(page.getByTestId("list-title")).toHaveText("What matters");
    };
    const box = (el: ReturnType<typeof page.locator>) => el.evaluate((e) => e.getBoundingClientRect().toJSON() as DOMRect);
    // macOS's list rows are Mail's classic ones, with no avatars; What matters shows its faces there too (the owner), on the
    // title's edge
    await design("macos");
    await expect(feed(page).getByTestId("wm-item").first()).toBeVisible();
    await expect(feed(page).getByTestId("wm-tile").getByTestId("sender-avatar").first()).toBeVisible();
    expect(Math.abs((await box(feed(page).getByTestId("wm-tile").first())).left - (await box(page.getByTestId("list-title"))).left)).toBeLessThanOrEqual(1);
    await design("lumen");
    await reach(page, "Pay the deposit");
    const row = openLine(page, "Pay the deposit");
    const avatar = row.getByTestId("wm-tile").getByTestId("sender-avatar");
    await expect(avatar).toBeVisible();
    // never the row's words: who is read from its own hidden span; the row's title has it too, with when (Codex code review, 7)
    const title = (await row.getByTestId("wm-item-open").getAttribute("title"))!;
    const [who, when] = [await row.getByTestId("wm-meta").innerText(), await row.getByTestId("wm-when").innerText()];
    expect(title.split("\n")[1]).toBe(`${who} · ${when}`);
    const [face, words, heading] = [await box(avatar), await box(row.getByTestId("wm-sentence")), await box(page.getByTestId("list-title"))];
    const line = await row.getByTestId("wm-sentence").evaluate((e) => parseFloat(getComputedStyle(e).lineHeight));
    // before the words, no taller than their line and centred on them (the owner: on a sentence of two lines too); the faces,
    // the title, the lead and the pills on one edge (the owner: "not aligned" while the title stood on the words' line)
    // the owner's "heavier lighter design": medium words in What matters' own ink, a step lighter than feed-ink
    await expect(row.getByTestId("wm-sentence")).toHaveCSS("font-weight", "500");
    expect(await row.getByTestId("wm-sentence").evaluate((e) => { const p = document.createElement("span"); p.style.color = "var(--feed-sentence)"; e.parentElement!.append(p); const c = getComputedStyle(p).color; p.remove(); return getComputedStyle(e).color === c; })).toBe(true);
    expect(face.right).toBeLessThanOrEqual(words.left);
    expect(face.height).toBeLessThanOrEqual(line);
    expect(Math.abs(face.top + face.height / 2 - (words.top + words.height / 2))).toBeLessThanOrEqual(1.5);
    expect(Math.abs(face.left - heading.left)).toBeLessThanOrEqual(1);
    const lead = page.getByTestId("today-line");
    if (await lead.count()) {
      expect(Math.abs((await box(lead)).left - face.left)).toBeLessThanOrEqual(1);
      await expect(lead).toHaveCSS("font-weight", "500");
      // one line (the owner): what's due and who is waiting run on, not stacked
      expect(await lead.evaluate((e) => Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)))).toBe(1);
    }
    await toPills(page);
    expect(Math.abs((await box(feed(page).getByTestId("wm-earlier"))).left - face.left)).toBeLessThanOrEqual(1);
    await reach(page, "Pay the deposit");
    // every row's tile on one edge
    const lefts = await feed(page).getByTestId("wm-tile").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)));
    expect(new Set(lefts).size).toBe(1);
    // plan 244 (Codex code review): in colour while it's to do; removed, under Earlier, faded with the rest of its row and grey
    expect(await avatar.evaluate((e) => getComputedStyle(e).filter)).toBe("none");
    await row.click({ button: "right" });
    await page.getByTestId("menu-dated-dismiss").click();
    await expect(openLine(page, "Pay the deposit")).toHaveCount(0);
    const pill = feed(page).getByTestId("wm-earlier");
    for (let i = 0; i < 60 && !(await pill.count()); i++) {
      await scroller(page).evaluate((el) => (el.scrollTop += el.clientHeight * 0.7));
      await page.waitForTimeout(60);
    }
    if ((await pill.getAttribute("aria-expanded")) !== "true") await pill.click();
    const finished = feed(page).locator("[data-history]").filter({ has: page.locator('[data-testid="wm-sentence"]', { hasText: "Pay the deposit" }) });
    for (let i = 0; i < 60 && !(await finished.count()); i++) {
      await scroller(page).evaluate((el) => (el.scrollTop += el.clientHeight * 0.7));
      await page.waitForTimeout(60);
    }
    await expect(finished.getByTestId("sender-avatar")).toHaveCSS("filter", "grayscale(1)");
    await expect(finished.getByTestId("wm-sentence")).toHaveCSS("opacity", "0.45");
    // removed, not done: no check, no line through
    await expect(finished.getByTestId("wm-done-mark")).toHaveCount(0);
    await expect(finished.getByTestId("wm-sentence")).not.toHaveCSS("text-decoration-line", "line-through");
    await page.getByTestId("snack").getByRole("button", { name: "Undo" }).click();
    await reach(page, "Pay the deposit");
    await expect(openLine(page, "Pay the deposit")).toBeVisible();
    await server.backend.server.invoke("settings.update", { today: { finished: false } }, dev);
    await design(was);
  });

  await scenario("Codex code review: the palette's Later opens the item's Later menu, which stays open once the palette has gone", async () => {
    await reach(page, "Wire payroll");
    await openLine(page, "Wire payroll").getByTestId("wm-item-open").click();
    await expect(page.getByTestId("reader")).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByTestId("palette-dated-later").click();
    const menu = page.getByTestId("wm-later-menu");
    await expect(menu).toBeVisible();
    await page.waitForTimeout(400);
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(openLine(page, "Wire payroll")).toBeVisible();
    await page.keyboard.press("Escape");
  });

  await scenario("Done's and Later's tooltips say their keys", async () => {
    await reach(page, "Wire payroll");
    const it = openLine(page, "Wire payroll");
    await it.hover();
    await expect(it.getByTestId("wm-done")).toHaveAttribute("aria-keyshortcuts", "d");
    await expect(it.getByTestId("wm-later")).toHaveAttribute("aria-keyshortcuts", "b");
    await it.getByTestId("wm-later").hover();
    await expect(page.locator("[data-slot=tooltip-content]")).toContainText("Later");
    await expect(page.locator("[data-slot=tooltip-content]")).toContainText("B");
    await page.mouse.move(0, 0);
  });
});

/** plan 210 (iteration 3): any dated item on a conversation of its own, by its day from today and its kind */
async function dated(server: DevServerFixture, key: string, from: string, row: { kind: "pay" | "respond" | "ask" | "event" | "expire"; text: string; days: number; hour?: number; early?: boolean }) {
  const store = server.backend.store;
  const db = sqlDb(store);
  const arrived = E2E_NOW - HOUR;
  await store.sync.ingest([message(server, key, { name: from, email: `${key}@people.test` }, `About ${key}`, `${row.text}.`, arrived, { isRead: false, inInbox: true })], { applyFilters: false, now: E2E_NOW, classifier: null });
  const m = db.get<{ id: number; thread_id: number }>("SELECT id, thread_id FROM messages WHERE provider_msg_id = ?", key)!;
  await store.dated.marks.queueScan([m.id], E2E_NOW);
  const at = new Date(E2E_NOW);
  at.setDate(at.getDate() + row.days);
  at.setHours(row.hour ?? 9, 0, 0, 0);
  const day = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
  const ask = row.kind === "ask";
  const act = row.days > 7 ? at.getTime() - 7 * 86_400_000 : arrived;
  await store.dated.finish({ messageId: m.id, threadId: m.thread_id, fromScan: true, rows: [{ kind: row.kind, item: 0, text: row.text, quote: `${row.text}.`, dueDay: day, dueAt: ask ? arrived : at.getTime(), timed: row.hour !== undefined, dated: !ask, actAt: act, ...(row.early ? { early: true } : {}) }], settled: [], now: E2E_NOW, model: "demo", provider: "fake", promptVersion: 1, clearGeneration: store.dated.clearGeneration() });
}

test("plan 537: one mail's two questions are one row, said whole in the palette; Done takes both, Undo brings both back", async ({ app: page, server }) => {
  await server.backend.server.invoke("settings.update", { ai: { provider: "fake", model: "demo" }, dated: { enabled: true } }, dev);
  const store = server.backend.store;
  const arrived = E2E_NOW - HOUR;
  await store.sync.ingest([message(server, "bruno", { name: "Bruno Prado", email: "bruno@people.test" }, "Friday", "Meet today at 5? Which number do I call?", arrived, { isRead: false, inInbox: true })], { applyFilters: false, now: E2E_NOW, classifier: null });
  const m = sqlDb(store).get<{ id: number; thread_id: number }>("SELECT id, thread_id FROM messages WHERE provider_msg_id = 'bruno'")!;
  await store.dated.marks.queueScan([m.id], E2E_NOW);
  const end = new Date(E2E_NOW);
  end.setHours(23, 59, 0, 0);
  const day = `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, "0")}-${String(end.getDate()).padStart(2, "0")}`;
  const row = (item: number, kind: "respond" | "ask", text: string, quote: string) => ({ kind, item, text, quote, dueDay: day, dueAt: kind === "ask" ? arrived : end.getTime(), timed: false, dated: kind !== "ask", actAt: arrived });
  const rows = [row(0, "respond", "Answer Bruno about meeting today at 5:00 PM", "Meet today at 5?"), row(1, "ask", "Answer Bruno about which number to call", "Which number do I call?")];
  await store.dated.finish({ messageId: m.id, threadId: m.thread_id, fromScan: true, rows, settled: [], now: E2E_NOW, model: "m", provider: "p", promptVersion: 1, clearGeneration: store.dated.clearGeneration() });
  server.backend.today.changed();
  await fresh(page);
  await page.getByTestId("nav-today").click();
  const both = "Answer Bruno about meeting today at 5:00 PM. Also: Answer Bruno about which number to call";
  const bruno = openLine(page, "Answer Bruno");
  await expect(bruno).toHaveCount(1, { timeout: 15_000 });
  await expect(bruno).toContainText(both);
  await bruno.click();
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByTestId("palette-item")).toHaveText(both);
  await page.keyboard.press("Escape");
  await bruno.click({ button: "right" });
  await page.getByTestId("menu-dated-done").click();
  await expect(bruno).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(bruno).toContainText(both);
});

test("plan 210 (iteration 3), as plan 324's list: the lead says missed, today and waiting; Waiting on you after Today's own; Coming up is a pill, its rows under it", async ({ app: page, server }) => {
  await server.backend.server.invoke("settings.update", { ai: { provider: "fake", model: "demo" }, dated: { enabled: true } }, dev);
  await dated(server, "water", "City Water", { kind: "pay", text: "Pay the water bill", days: -2 });
  await item(server, "payroll", "Wire payroll", null);
  await dated(server, "rfp", "Owen Hale", { kind: "respond", text: "Send Owen the RFP response", days: 3, hour: 17, early: true });
  await dated(server, "bio", "Inés Ruiz", { kind: "respond", text: "Send Inés your bio", days: 1, hour: 12, early: true });
  await dated(server, "quote", "Mariana Paz", { kind: "ask", text: "Answer Mariana about the rebranding quote", days: 0 });
  await dated(server, "keynote", "Shipfast", { kind: "event", text: "Shipfast Summit keynote", days: 5, hour: 19 });
  await dated(server, "dues", "Rowing Club", { kind: "pay", text: "Pay the club dues", days: 10 });
  await dated(server, "passport", "Passport Office", { kind: "pay", text: "Pay the passport renewal fee", days: 40 });
  await dated(server, "insurance", "Lakeshore Mutual", { kind: "pay", text: "Pay the home insurance premium", days: 75 });
  server.backend.today.changed();
  await fresh(page);
  await page.evaluate(() => localStorage.removeItem("terno.today.comingUp"));
  await fresh(page);
  await page.getByTestId("nav-today").click();
  await expect(line(page, "Wire payroll")).toBeVisible({ timeout: 15_000 });

  await scenario("the lead's three numbers, disjoint; the badge their sum", async () => {
    // (the demo mailbox's own conversations waiting on you are among the waiting)
    await expect(page.getByTestId("today-due")).toHaveText("1 missed and 1 for today.");
    await expect(page.getByTestId("today-waiting")).toHaveText(/^\d+ waiting on you\.$/);
    const waiting = Number(/(\d+) waiting/.exec(await page.getByTestId("today-waiting").innerText())![1]);
    expect(waiting).toBeGreaterThanOrEqual(3);
    await expect(page.locator("#today-count-help")).toContainText(`${2 + waiting} need`);
  });

  await scenario("Waiting on you after Today's own: the dated by their day, soonest first, keeping their time; then the asks; then the days ahead", async () => {
    const { rows } = await walk(page);
    // these rows in order, with how pressing each is (the demo's own waiting conversations aside: they came before Mariana's ask, newest first)
    const ours = /^(Pay the water bill|Wire payroll|Send Inés your bio|Send Owen the RFP response|Answer Mariana about the rebranding quote|Shipfast Summit keynote)\.$/;
    const order = rows.filter((r) => r.kind === "open" && ours.test(r.text)).map((r) => `${r.text} ${r.tone}`);
    expect(order).toEqual(["Pay the water bill. missed", "Wire payroll. today", "Send Inés your bio. none", "Send Owen the RFP response. none", "Answer Mariana about the rebranding quote. none", "Shipfast Summit keynote. later"]);
    // plan 324: no headings at all, the pills after the open part
    await expect(feed(page).getByTestId("wm-heading")).toHaveCount(0);
    expect(rows.map((r) => r.kind).at(-1)).toBe("pills");
    await reach(page, "Send Owen the RFP response");
    await expect(openLine(page, "Send Owen the RFP response").getByTestId("wm-when")).toHaveText(/^by \w{3} 5:00\sPM$/);
    await expect(openLine(page, "Send Inés your bio").getByTestId("wm-when")).toHaveText(/^by tomorrow 12:00\sPM$/);
    await expect(openLine(page, "Send Owen the RFP response")).toHaveAttribute("data-tone", "none");
    // the keynote five days out is under its day (the seven days whole); Coming up holds the rest, closed
    await reach(page, "Shipfast Summit keynote");
    await expect(line(page, "Pay the club dues")).toHaveCount(0);
  });

  await scenario("Coming up is a pill under the open part: its rows open under it, after every day of the open part, soonest first, each saying its day; the same words open or shut", async () => {
    // (iteration 4, revision 9) never in the lead, which says what's due and who's waiting
    await expect(page.getByTestId("today-due")).toBeVisible();
    await expect(page.getByTestId("today-line")).not.toContainText(/coming up/i);
    const toggle = page.getByTestId("wm-coming-up");
    await scroller(page).evaluate((el) => (el.scrollTop = el.scrollHeight));
    await expect(toggle).toHaveAccessibleName("3 coming up");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(toggle).toHaveAccessibleName("3 coming up");
    const { rows } = await walk(page);
    const kinds = rows.map((r) => r.kind);
    // after every row of the open part and the pills: Coming up's rows (the demo's own Coming up, if any, among them too)
    const ours = /^Pay the (club dues|passport renewal fee|home insurance premium)\.$/;
    const pills = kinds.indexOf("pills");
    expect(pills).toBeGreaterThan(rows.findIndex((r) => r.text === "Shipfast Summit keynote."));
    expect(kinds.slice(0, pills)).not.toContain("coming");
    expect(rows.slice(pills + 1).filter((r) => ours.test(r.text)).map((r) => `${r.text} ${r.kind}`)).toEqual(["Pay the club dues. coming", "Pay the passport renewal fee. coming", "Pay the home insurance premium. coming"]);
    // each says its own day, quietly
    await reach(page, "Pay the home insurance premium");
    await expect(line(page, "Pay the home insurance premium").getByTestId("wm-when")).toHaveText(/\w{3} \d{1,2}/);
    await axeBothModes(page, '[data-testid="wm-feed"]');
  });

  const shots = process.env.WM_IT3_SHOTS;
  if (shots) {
    for (const mode of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: mode });
      await scroller(page).evaluate((el) => (el.scrollTop = 0));
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${shots}/${test.info().project.name}-top-${mode}.png` });
      await reach(page, "Shipfast Summit keynote");
      // the keynote's day at the top: Coming up's days and weeks under it
      await line(page, "Shipfast Summit keynote").evaluate((el) => el.scrollIntoView({ block: "start" }));
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${shots}/${test.info().project.name}-coming-up-${mode}.png` });
    }
    await page.emulateMedia({ colorScheme: "light" });
  }
});

/** plan 210 (iteration 4): a promise of yours to `who`, on a conversation of its own, its day `days` from today; broken: the day it had first, missed */
async function promised(server: DevServerFixture, key: string, who: { name: string; email: string }, text: string, o: { days: number; brokenDays?: number }) {
  const store = server.backend.store;
  const db = sqlDb(store);
  const acct = db.get<{ id: number; email: string }>("SELECT id, email FROM accounts ORDER BY id LIMIT 1")!;
  // (since follow-ups went on: an older send is never read without a yes)
  const sentAt = E2E_NOW - 60_000;
  await store.sync.ingest([message(server, key, { name: "Me", email: acct.email }, `About ${key}`, `I'll ${text}.`, sentAt, { isSent: true, to: [who] })], { applyFilters: false, now: E2E_NOW, classifier: null, liveSent: { wanted: true } });
  const m = db.get<{ id: number; thread_id: number }>("SELECT id, thread_id FROM messages WHERE provider_msg_id = ?", key)!;
  const day = (n: number) => {
    const d = new Date(E2E_NOW);
    d.setDate(d.getDate() + n);
    d.setHours(9, 0, 0, 0);
    return d.getTime();
  };
  await store.followups.finish({ messageId: m.id, threadId: m.thread_id, fromScan: false, rows: [{ kind: "promise", item: 0, text, quote: `I'll ${text}`, personName: who.name, personEmail: who.email, dueAt: day(o.days), dated: true }], kept: [], now: E2E_NOW, model: "demo", provider: "fake", promptVersion: 1, clearGeneration: store.followups.clearGeneration() });
  if (o.brokenDays !== undefined) db.run("UPDATE followups SET broken_due_at = ? WHERE thread_id = ?", day(o.brokenDays), m.thread_id);
  return m.thread_id;
}

const LONG = "Send Megan Cole the revised logo files with the ligature version and both mockups (the coaster and the shop window), the color guide for the printer, and the signage drafts for both branches";

test("plan 210 (iteration 4): 'for today'; a broken promise first in Waiting on you; Coming up's pill, its rows out of j/k while closed; the sentence keeps its width beside the reader; the palette with nothing selected; the menu's More", async ({ app: page, server }) => {
  await server.backend.server.invoke("settings.update", { ai: { provider: "fake", model: "demo" }, dated: { enabled: true }, followups: { enabled: true } }, dev);
  await dated(server, "water", "City Water", { kind: "pay", text: "Pay the water bill", days: -2 });
  await item(server, "payroll", "Wire payroll", null);
  await dated(server, "rfp", "Owen Hale", { kind: "respond", text: "Send Owen the RFP response", days: 3, hour: 17, early: true });
  await dated(server, "yearend", "Gary Lee", { kind: "respond", text: "Send Gary the year-end numbers", days: 20, early: true });
  await dated(server, "quote", "Mariana Paz", { kind: "ask", text: "Answer Mariana about the rebranding quote", days: 0 });
  await dated(server, "keynote", "Shipfast", { kind: "event", text: "Shipfast Summit keynote", days: 5, hour: 19 });
  await dated(server, "dues", "Rowing Club", { kind: "pay", text: "Pay the club dues", days: 10 });
  await dated(server, "passport", "Passport Office", { kind: "pay", text: "Pay the passport renewal fee", days: 40 });
  await promised(server, "script", { name: "Jess Okafor", email: "jess@railyard.test" }, "send Jess the full Railyard integration script for brand and legal review", { days: 3, brokenDays: -2 });
  // the claims ledger's second batch: a request long enough for three lines beside the reader (Diego's Megan)
  await dated(server, "megan", "Megan Cole", { kind: "respond", text: LONG, days: 6, early: true });
  server.backend.today.changed();
  await page.evaluate(() => localStorage.removeItem("terno.today.comingUp"));
  await fresh(page);
  await page.getByTestId("nav-today").click();
  await expect(line(page, "Wire payroll")).toBeVisible({ timeout: 15_000 });
  const script = "You said you'd send Jess the full Railyard integration script for brand and legal review.";

  await scenario("the lead says what it counts: for today, apart from what's waiting; the badge their sum", async () => {
    // (iteration 5, revision 6: the broken promise needed ahead is one of those waiting, said so, never added again)
    await expect(page.getByTestId("today-due")).toHaveText("1 missed and 1 for today.");
    await expect(page.getByTestId("today-waiting")).toHaveText(/^\d+ waiting on you, 1 overdue\.$/);
    const waiting = Number(/(\d+) waiting/.exec(await page.getByTestId("today-waiting").innerText())![1]);
    await expect(page.locator("#today-count-help")).toContainText(`${2 + waiting} need`);
  });

  await scenario("Waiting on you: the broken promise first, in Missed's weight; then this week's requests; the asks; a request due later is Ahead's (iteration 5)", async () => {
    const { rows } = await walk(page);
    const open = rows.filter((r) => r.kind === "open");
    // (no headings, plan 324): Waiting on you starts after Today's own, the missed and the due today; the broken promise
    // first, in Missed's weight
    const todays = open.map((r) => r.tone).lastIndexOf("today");
    expect(open.findIndex((r) => r.tone === "today")).toBeGreaterThan(open.findIndex((r) => r.text === "Pay the water bill."));
    expect(open[todays + 1]?.text).toBe(script);
    const ours = open.map((r) => r.text).filter((t) => /^(You said you'd send Jess|Send Owen the RFP response|Answer Mariana|Send Gary the year-end numbers)/.test(t));
    // a request due later is Ahead's, after Waiting on you's (iteration 5)
    expect(ours).toEqual([script, "Send Owen the RFP response.", "Answer Mariana about the rebranding quote.", "Send Gary the year-end numbers."]);
    expect(rows.findIndex((r) => r.text === "Send Gary the year-end numbers.")).toBeLessThan(rows.findIndex((r) => r.kind === "pills"));
    await reach(page, "send Jess the full");
    const row = openLine(page, "send Jess the full");
    await expect(row).toHaveAttribute("data-tone", "missed");
    await expect(row.getByTestId("wm-when")).toHaveText(/^You said \w{3} \d{1,2} \(missed\)\u00a0·\u00a0needed \w{3}$/);
  });

  await scenario("plan 324: wide, the sentence then when at the line's end; beside the reader, the sentence has the row's whole width and when goes under it", async () => {
    await reach(page, "send Jess the full");
    const row = openLine(page, "send Jess the full");
    const box = async (id: string) => row.getByTestId(id).evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect);
    // the row less its padding, the tile and the gap (the words' room)
    const whole = async () => row.getByTestId("wm-item-open").evaluate((el) => { const cs = getComputedStyle(el); return el.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 24 - parseFloat(cs.columnGap); });
    const [sentence, when] = [await box("wm-sentence"), await box("wm-when")];
    expect(when.left).toBeGreaterThanOrEqual(sentence.right - 1);
    expect(when.top).toBeLessThan(sentence.top + 12);
    // Done and Later appear without moving anything: the row's height (what the virtualizer measured) holds
    // under the pointer and under keyboard focus (Codex's critique of plan 214, point 1)
    const height = () => row.evaluate((el) => el.getBoundingClientRect().height);
    await page.mouse.move(0, 0);
    const resting = await height();
    await row.hover();
    await expect(row.getByTestId("wm-done")).toBeVisible();
    expect(await height()).toBe(resting);
    await page.mouse.move(0, 0);
    await row.getByTestId("wm-item-open").focus();
    expect(await height()).toBe(resting);
    await row.getByTestId("wm-item-open").click();
    await expect(page.getByTestId("reader")).toBeVisible();
    await expect(row).toHaveAttribute("data-open", "true");
    // narrow: the sentence the row's whole room, when under it
    await page.mouse.move(0, 0);
    await expect.poll(async () => (await box("wm-sentence")).width >= (await whole()) - 2).toBe(true);
    expect((await box("wm-when")).top).toBeGreaterThanOrEqual((await box("wm-sentence")).bottom - 1);
    await expect(row.getByTestId("wm-sentence")).toContainText("You said you'd send Jess the full");
  });

  await scenario("the claims ledger's second batch: a long sentence is two lines at most (plan 324), whole in its title; the open one whole", async () => {
    // (the reader still open beside the feed: the narrowest the sentence gets)
    await expect(page.getByTestId("reader")).toBeVisible();
    await reach(page, "Send Megan Cole");
    const megan = openLine(page, "Send Megan Cole");
    const sentence = megan.getByTestId("wm-sentence");
    const clamp = () => sentence.evaluate((el) => ({ lines: getComputedStyle(el).webkitLineClamp, cut: el.scrollHeight > el.clientHeight + 1, height: el.clientHeight, line: parseFloat(getComputedStyle(el).lineHeight) }));
    const closed = await clamp();
    expect(closed.lines).toBe("2");
    // long enough to be cut here: two lines shown, the rest in the title and to a screen reader (the text is whole)
    expect(closed.cut).toBe(true);
    expect(Math.round(closed.height / closed.line)).toBe(2);
    await expect(megan.getByTestId("wm-item-open")).toHaveAttribute("title", new RegExp(`^${LONG.replace(/[()]/g, "\\$&")}\\.\n`));
    await expect(sentence).toHaveText(`${LONG}.`);
    const shoot = async (name: string) => {
      if (!process.env.WM_CLAMP_SHOTS) return;
      for (const mode of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: mode });
        await page.screenshot({ path: `${process.env.WM_CLAMP_SHOTS}/${name}-${mode}.png` });
      }
      await page.emulateMedia({ colorScheme: "light" });
    };
    await shoot("feed-closed-long");
    // open, it's whole
    await megan.getByTestId("wm-item-open").click();
    await expect(megan).toHaveAttribute("data-open", "true");
    await expect.poll(async () => (await clamp()).cut).toBe(false);
    expect((await clamp()).lines).toBe("none");
    await shoot("feed-open-long");
    // put it away again (the scenarios after start with the reader closed by their own clicks)
    await megan.getByTestId("wm-item-open").click();
    await reach(page, "send Jess the full");
    await openLine(page, "send Jess the full").getByTestId("wm-item-open").click();
    await expect(openLine(page, "send Jess the full")).toHaveAttribute("data-open", "true");
  });

  await scenario("the menu: What matters' own and Reply; the mail's under More", async () => {
    await openLine(page, "send Jess the full").click({ button: "right" });
    await expect(page.getByTestId("menu-dated-done")).toBeVisible();
    await expect(page.getByTestId("menu-reply")).toBeVisible();
    await expect(page.getByTestId("menu-archive")).toHaveCount(0);
    await expect(page.getByTestId("menu-trash")).toHaveCount(0);
    await page.getByTestId("menu-more").hover();
    await expect(page.getByTestId("menu-more-list").getByTestId("menu-trash")).toBeVisible();
    await expect(page.getByTestId("menu-more-list").getByTestId("menu-archive")).toBeVisible();
    await page.keyboard.press("Escape");
    if (await page.getByTestId("menu-dated-done").isVisible()) await page.keyboard.press("Escape");
  });

  await scenario("with nothing selected, the palette lists Done, Later and Remove, unavailable, and says why", async () => {
    // a second click puts the conversation away: nothing selected
    if (await page.getByTestId("reader").count()) await feed(page).locator("[data-open] [data-testid=wm-item-open]").first().click();
    await expect(page.getByTestId("reader")).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+k");
    for (const id of ["palette-dated-done", "palette-dated-later", "palette-dated-dismiss"]) {
      const it = page.getByTestId(id);
      await expect(it).toBeVisible();
      await expect(it).toHaveAttribute("aria-disabled", "true");
      await expect(it).toContainText("Select an item first");
    }
    await page.keyboard.press("Escape");
  });

  await scenario("Coming up is a pill; open, j walks its rows; closed on one of them, the feed is on the row above it and j never reaches them", async () => {
    await expect(page.getByTestId("today-due")).toBeVisible();
    await expect(page.getByTestId("today-line")).not.toContainText(/coming up/i);
    const toggle = page.getByTestId("wm-coming-up");
    await scroller(page).evaluate((el) => (el.scrollTop = el.scrollHeight));
    await expect(toggle).toHaveAccessibleName("2 coming up");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await reach(page, "Pay the club dues");
    await openLine(page, "Pay the club dues").getByTestId("wm-item-open").click();
    await expect(openLine(page, "Pay the club dues")).toHaveAttribute("data-open", "true");
    await page.keyboard.press("j");
    await expect(openLine(page, "Pay the passport renewal fee")).toHaveAttribute("data-open", "true");
    // closed on it: the reader put away, the feed on the last row above Coming up
    await scroller(page).evaluate((el) => (el.scrollTop = el.scrollHeight));
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByTestId("reader")).toHaveCount(0);
    await expect(line(page, "Pay the passport renewal fee")).toHaveCount(0);
    const cursor = feed(page).locator("[data-testid=wm-item][data-cursor]");
    await expect.poll(async () => (await scroller(page).evaluate((el) => (el.scrollTop = el.scrollHeight)), await cursor.count())).toBe(1);
    await expect(cursor).not.toHaveAttribute("data-ahead", "true");
    // j from the keynote never opens one of Coming up's rows
    await reach(page, "Shipfast Summit keynote");
    await openLine(page, "Shipfast Summit keynote").getByTestId("wm-item-open").click();
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press("j");
      await expect(feed(page).locator("[data-testid=wm-item][data-open][data-ahead]")).toHaveCount(0);
    }
    await page.keyboard.press("Escape");
  });

  const shots = process.env.WM_IT4_SHOTS;
  if (shots) {
    for (const language of ["en", "es"] as const) {
      await server.backend.server.invoke("settings.update", { language }, dev);
      await fresh(page);
      await page.getByTestId("nav-today").click();
      await expect(line(page, "Wire payroll")).toBeVisible({ timeout: 15_000 });
      for (const width of [1440, 1100]) {
        await page.setViewportSize({ width, height: 900 });
        for (const mode of ["light", "dark"] as const) {
          await page.emulateMedia({ colorScheme: mode });
          const name = (what: string) => `${shots}/${what}-${language}-${width}-${mode}.png`;
          if (await page.getByTestId("reader").count()) await feed(page).locator("[data-open] [data-testid=wm-item-open]").first().click();
          await expect(page.getByTestId("reader")).toHaveCount(0);
          const toggle = page.getByTestId("wm-coming-up");
          // (the feed draws what's near its view: down to its end until the disclosure is drawn)
          const toEnd = async () => {
            for (let i = 0; i < 30 && !(await toggle.isVisible()); i++) {
              await scroller(page).evaluate((el) => (el.scrollTop = el.scrollHeight));
              await page.waitForTimeout(100);
            }
          };
          await toEnd();
          if ((await toggle.getAttribute("aria-expanded")) === "true") await toggle.click();
          await scroller(page).evaluate((el) => (el.scrollTop = 0));
          await page.waitForTimeout(300);
          await page.screenshot({ path: name("feed-top") });
          await toEnd();
          await page.waitForTimeout(300);
          await page.screenshot({ path: name("coming-up-closed") });
          await toggle.click();
          await page.waitForTimeout(300);
          await scroller(page).evaluate((el) => (el.scrollTop = el.scrollHeight));
          await page.waitForTimeout(300);
          await page.screenshot({ path: name("coming-up-open") });
          await toEnd();
          await toggle.click();
          await reach(page, "Railyard");
          await openLine(page, "Railyard").getByTestId("wm-item-open").click();
          await page.waitForTimeout(400);
          await page.screenshot({ path: name("reader-long-row") });
          await openLine(page, "Railyard").click({ button: "right" });
          await page.waitForTimeout(200);
          await page.screenshot({ path: name("menu") });
          await page.getByTestId("menu-more").hover();
          await page.waitForTimeout(300);
          await page.screenshot({ path: name("menu-more") });
          await page.keyboard.press("Escape");
          if (await page.getByTestId("menu-dated-done").isVisible()) await page.keyboard.press("Escape");
        }
      }
    }
    await server.backend.server.invoke("settings.update", { language: "en" }, dev);
    await page.emulateMedia({ colorScheme: "light" });
    await page.setViewportSize({ width: 1440, height: 900 });
  }
});

test("plan 210 (iteration 5): Today's own by one key, a broken promise needed today first; '1 overdue'; Ahead after the seven days, Coming up last; the palette with an item selected; the reader's line; ⇧B and ⇧F", async ({ app: page, server }) => {
  await server.backend.server.invoke("settings.update", { ai: { provider: "fake", model: "demo" }, dated: { enabled: true }, followups: { enabled: true } }, dev);
  // Today: a pay with a time, a pay with none, a delivery at 9:00 and a dinner at 7:00 PM, and María's slip, promised Monday,
  // needed today
  await item(server, "payroll", "Wire payroll", null);
  await items(server, "party", [
    { kind: "delivery", text: "Your parcel arrives", hour: 9 },
    { kind: "pay", text: "Pay the deposit", hour: null },
    { kind: "event", text: "Team dinner", hour: 19 },
  ]);
  await promised(server, "slip", { name: "Ms. Ruiz", email: "ruiz@school.test" }, "send Ms. Ruiz the signed slip", { days: 0, brokenDays: -3 });
  // Waiting on you: Jess's script, promised two days ago, needed in three
  await promised(server, "script", { name: "Jess Okafor", email: "jess@railyard.test" }, "send Jess the Railyard script", { days: 3, brokenDays: -2 });
  await dated(server, "keynote", "Shipfast", { kind: "event", text: "Shipfast Summit keynote", days: 5, hour: 19 });
  // Ahead: shown early past the seven days, by their own days; Coming up: not shown yet
  await dated(server, "yearend", "Gary Lee", { kind: "respond", text: "Send Gary the year-end numbers", days: 20, early: true });
  await dated(server, "visa", "Consulate", { kind: "expire", text: "Renew the work visa", days: 12 });
  await dated(server, "dues", "Rowing Club", { kind: "pay", text: "Pay the club dues", days: 10 });
  await dated(server, "passport", "Passport Office", { kind: "pay", text: "Pay the passport renewal fee", days: 40 });
  server.backend.today.changed();
  await page.evaluate(() => localStorage.removeItem("terno.today.comingUp"));
  await fresh(page);
  await page.getByTestId("nav-today").click();
  await expect(line(page, "Wire payroll")).toBeVisible({ timeout: 15_000 });
  const slip = "You said you'd send Ms. Ruiz the signed slip.";

  await scenario("the lead: the slip is for today; the script is one of those waiting, overdue; the badge their sum", async () => {
    await expect(page.getByTestId("today-due")).toHaveText("3 for today.");
    await expect(page.getByTestId("today-waiting")).toHaveText(/^\d+ waiting on you, 1 overdue\.$/);
    const waiting = Number(/(\d+) waiting/.exec(await page.getByTestId("today-waiting").innerText())![1]);
    await expect(page.locator("#today-count-help")).toContainText(`${3 + waiting} need`);
  });

  await scenario("Today: the broken promise needed today first; what you do, by its time then the untimed; then what happens, by its time", async () => {
    const { rows } = await walk(page);
    const ours = /^(You said you'd send Ms\. Ruiz|Wire payroll|Pay the deposit|Your parcel arrives|Team dinner)/;
    // (no headings, plan 324: Today's are the first open rows, in this order)
    expect(rows.filter((r) => r.kind === "open" && ours.test(r.text)).map((r) => r.text)).toEqual([slip, "Wire payroll.", "Pay the deposit.", "Your parcel arrives.", "Team dinner."]);
    // and before the script, the first of Waiting on you
    expect(rows.findIndex((r) => r.text === "Team dinner.")).toBeLessThan(rows.findIndex((r) => r.text === "You said you'd send Jess the Railyard script."));
    await reach(page, "send Ms. Ruiz");
    await expect(openLine(page, "send Ms. Ruiz")).toHaveAttribute("data-tone", "missed");
    await expect(openLine(page, "send Ms. Ruiz").getByTestId("wm-when")).toContainText("needed today");
  });

  await scenario("Ahead after the seven days, by its rows' own days, each its date at its end; Coming up's pill after it, closed, then its rows open under it", async () => {
    const toggle = page.getByTestId("wm-coming-up");
    const { rows } = await walk(page);
    const ours = /^(Shipfast Summit keynote|Renew the work visa|Send Gary the year-end numbers|Pay the club dues|Pay the passport renewal fee)\.$/;
    const order = rows.filter((r) => r.kind === "pills" || r.kind === "coming" || (r.kind === "open" && ours.test(r.text))).map((r) => (r.kind === "pills" ? "pills" : r.text));
    expect(order).toEqual(["Shipfast Summit keynote.", "Renew the work visa.", "Send Gary the year-end numbers.", "pills"]);
    for (const text of ["Renew the work visa", "Send Gary the year-end numbers"]) {
      await reach(page, text);
      await expect(openLine(page, text).getByTestId("wm-when")).toHaveText(/^[A-Z][a-z]{2} \d{1,2}$/);
      await expect(openLine(page, text)).toHaveAttribute("data-tone", "later");
    }
    await scroller(page).evaluate((el) => (el.scrollTop = el.scrollHeight));
    await expect(toggle).toHaveAccessibleName("2 coming up");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const open = await walk(page);
    const after = open.rows.filter((r) => r.kind === "pills" || ((r.kind === "open" || r.kind === "coming") && ours.test(r.text))).map((r) => (r.kind === "pills" ? "pills" : `${r.text} ${r.kind}`));
    expect(after).toEqual(["Shipfast Summit keynote. open", "Renew the work visa. open", "Send Gary the year-end numbers. open", "pills", "Pay the club dues. coming", "Pay the passport renewal fee. coming"]);
    // closed on one of its rows with the reader open: the feed on Ahead's last row
    await reach(page, "Pay the club dues");
    await openLine(page, "Pay the club dues").getByTestId("wm-item-open").click();
    await expect(page.getByTestId("reader")).toBeVisible();
    await scroller(page).evaluate((el) => (el.scrollTop = el.scrollHeight));
    await toggle.click();
    await expect(page.getByTestId("reader")).toHaveCount(0);
    await expect.poll(async () => (await reach(page, "Send Gary the year-end numbers"), await openLine(page, "Send Gary the year-end numbers").getAttribute("data-cursor"))).toBe("true");
  });

  await scenario("the reader's line (plan 355): its tick on the card's edge, the words beside it, ⋯ at the end", async () => {
    await reach(page, "send Ms. Ruiz");
    await openLine(page, "send Ms. Ruiz").getByTestId("wm-item-open").click();
    const text = page.getByTestId("thread-dated-text");
    await expect(text).toContainText("send the signed slip");
    const box = async (id: string) => page.getByTestId(id).first().evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect);
    const [t, done, card] = [await box("thread-dated-text"), await box("thread-dated-done"), await box("thread-dated")];
    expect(done.right).toBeLessThanOrEqual(t.left);
    expect(done.left).toBeGreaterThanOrEqual(card.left);
    await axeBothModes(page, '[data-testid="thread-dated"]');
  });

  await scenario("the palette with an item selected: its acts lead under its words; Remind me is the email's, answers \"later\" no more, and offers nothing past the item's moment", async () => {
    await reach(page, "Team dinner");
    await openLine(page, "Team dinner").getByTestId("wm-item-open").click();
    await expect(openLine(page, "Team dinner")).toHaveAttribute("data-open", "true");
    await page.keyboard.press("ControlOrMeta+k");
    const groups = page.locator("[data-group]");
    await expect(groups.first()).toHaveAttribute("data-group", "item");
    await expect(page.getByTestId("palette-item")).toHaveText("Team dinner.");
    await expect(groups.first().locator("[data-command]")).toHaveCount(4);
    expect(await groups.first().locator("[data-command]").evaluateAll((els) => els.map((e) => e.getAttribute("data-command")))).toEqual(["dated.done", "dated.later", "dated.handTo", "dated.dismiss"]);
    // Remind me with the email's actions, never among the item's
    await expect(page.locator('[data-group="item"]').getByTestId("palette-remind")).toHaveCount(0);
    await page.getByTestId("palette-input").fill("later");
    await expect(page.locator("[data-group]").first()).toHaveAttribute("data-group", "item");
    await expect(page.locator('[aria-selected="true"]')).toHaveAttribute("data-command", "dated.later");
    await expect(page.getByTestId("palette-remind").getByTestId("palette-alias")).toHaveCount(0);
    // round 15's second morning: nor a Remind me preset ("Remind me: Later today") beside it; "remind" still finds them
    const presets = page.locator("[data-command^='remind:']");
    await expect(presets).toHaveCount(0);
    await page.getByTestId("palette-input").fill("remind");
    await expect(page.getByTestId("palette-remind")).toBeVisible();
    await expect(presets.first()).toBeVisible();
    // Remind me's page: a moment before the dinner's 7:00 PM only
    await page.getByTestId("palette-input").fill("");
    await page.getByTestId("palette-remind").click();
    await expect(page.getByTestId("palette-remind-always-laterToday")).toBeVisible();
    await expect(page.getByTestId("palette-remind-always-tomorrow")).toHaveCount(0);
    await expect(page.getByTestId("palette-remind-noReply-in1d")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("palette-input")).toHaveCount(0);
  });

  await scenario("the menu says what Later and Hand to… do; plan 357: no Change…, and ⇧B opens nothing", async () => {
    await openLine(page, "Team dinner").click({ button: "right" });
    await expect(page.getByTestId("menu-dated-later-note")).toHaveText("Hides it until then");
    await expect(page.getByTestId("menu-dated-hand-note")).toHaveText("Forwards it to someone");
    await expect(page.getByTestId("menu-dated-hand")).toHaveAttribute("aria-describedby", /.+/);
    await expect(page.getByTestId("menu-dated-change")).toHaveCount(0);
    await page.keyboard.press("Escape");
    if (await page.getByTestId("menu-dated-done").isVisible()) await page.keyboard.press("Escape");
    await expect(page.getByTestId("menu-dated-done")).toHaveCount(0);
    // (on the row open, or the one a conversation was put away from: the feed's place)
    const focused = () => page.evaluate(() => document.activeElement?.outerHTML.slice(0, 200) ?? null);
    const before = await focused();
    await page.keyboard.press("Shift+B");
    await expect(page.locator("[role=dialog]")).toHaveCount(0);
    expect(await focused()).toBe(before);
  });

  const shots = process.env.WM_IT5_SHOTS;
  if (shots) {
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const language of ["en", "es"] as const) {
      await server.backend.server.invoke("settings.update", { language }, dev);
      await fresh(page);
      await page.getByTestId("nav-today").click();
      await expect(line(page, "Wire payroll")).toBeVisible({ timeout: 15_000 });
      for (const mode of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: mode });
        const name = (what: string) => `${shots}/${what}-${language}-${mode}.png`;
        if (await page.getByTestId("reader").count()) await feed(page).locator("[data-open] [data-testid=wm-item-open]").first().click();
        await expect(page.getByTestId("reader")).toHaveCount(0);
        await scroller(page).evaluate((el) => (el.scrollTop = 0));
        await page.waitForTimeout(300);
        await page.screenshot({ path: name("feed-top") });
        // Ahead and Coming up open, Ahead's heading at the top
        const toggle = page.getByTestId("wm-coming-up");
        for (let i = 0; i < 30 && !(await toggle.isVisible()); i++) {
          await scroller(page).evaluate((el) => (el.scrollTop = el.scrollHeight));
          await page.waitForTimeout(100);
        }
        if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
        await page.waitForTimeout(300);
        await line(page, "Renew the work visa").evaluate((el) => el.scrollIntoView({ block: "start" }));
        await page.waitForTimeout(300);
        await page.screenshot({ path: name("ahead-coming-up") });
        await toggle.click();
        await reach(page, "Ruiz");
        await openLine(page, "Ruiz").getByTestId("wm-item-open").click();
        await page.waitForTimeout(400);
        await page.screenshot({ path: name("reader-line") });
        await reach(page, "Team dinner");
        await openLine(page, "Team dinner").getByTestId("wm-item-open").click();
        await page.waitForTimeout(300);
        await page.keyboard.press("ControlOrMeta+k");
        await page.waitForTimeout(300);
        await page.screenshot({ path: name("palette") });
        await page.keyboard.press("Escape");
        await openLine(page, "Team dinner").click({ button: "right" });
        await page.waitForTimeout(300);
        await page.screenshot({ path: name("menu") });
        await page.keyboard.press("Escape");
        if (await page.getByTestId("menu-dated-done").isVisible()) await page.keyboard.press("Escape");
      }
    }
    await server.backend.server.invoke("settings.update", { language: "en" }, dev);
    await page.emulateMedia({ colorScheme: "light" });
  }
});

test("plan 211: an account's switches in Settings → Accounts: out of What matters, nothing of it shows; AI off, only what the AI made goes, and what depends on its AI leaves Settings", async ({ app: page, server }) => {
  await server.backend.server.invoke("settings.update", { ai: { provider: "fake", model: "demo" }, dated: { enabled: true } }, dev);
  await item(server, "power", "Pay the power bill", null);
  // a conversation waiting on you: Needs you's own, local rule
  const store = server.backend.store;
  await store.sync.ingest([message(server, "waiting", { name: "Ana Ruiz", email: "ana@people.test" }, "Can we meet Thursday?", "Can we meet Thursday?", E2E_NOW - HOUR, { isRead: false, inInbox: true })], { applyFilters: false, now: E2E_NOW, classifier: null });
  const db = sqlDb(store);
  const waiting = db.get<{ thread_id: number }>("SELECT thread_id FROM messages WHERE provider_msg_id = 'waiting'")!.thread_id;
  db.run("UPDATE threads SET waiting_since = ?, has_sent = 1 WHERE id = ?", E2E_NOW - HOUR, waiting);
  await fresh(page);
  const settings = async () => {
    await page.getByTestId("open-settings").click();
    await page.getByTestId("tab-accounts").click();
    const editor = page.getByTestId("account-editor").first();
    if (!(await editor.isVisible())) await page.getByTestId("account-toggle").first().click();
    await expect(page.getByTestId("account-ai")).toBeVisible();
  };
  const feedShows = async (bill: boolean, ana: boolean) => {
    await page.keyboard.press("Escape");
    await page.getByTestId("nav-today").click();
    await expect(feed(page)).toBeVisible();
    await expect(openLine(page, "Pay the power bill")).toHaveCount(bill ? 1 : 0);
    await expect(feed(page).locator(`[data-thread-id="${waiting}"]`)).toHaveCount(ana ? 1 : 0);
  };
  await page.getByTestId("nav-today").click();
  await expect(openLine(page, "Pay the power bill")).toBeVisible({ timeout: 15_000 });
  await expect(feed(page).locator(`[data-thread-id="${waiting}"]`)).toHaveCount(1);

  await scenario("Show in What matters off: neither the bill nor the conversation waiting on you; on, both are back", async () => {
    await settings();
    await expect(page.getByTestId("account-feed")).toHaveAccessibleName("Show in “What matters”");
    await page.getByTestId("account-feed").click();
    await expect(page.getByTestId("account-feed")).toHaveAttribute("aria-checked", "false");
    // its other AI is untouched: what depends on it stays
    await expect(page.getByTestId("account-followups")).toBeVisible();
    await feedShows(false, false);
    await settings();
    await page.getByTestId("account-feed").click();
    await expect(page.getByTestId("account-feed")).toHaveAttribute("aria-checked", "true");
    await feedShows(true, true);
  });

  await scenario("Use AI off: the bill goes, the waiting conversation stays, and what depends on the account's AI leaves Settings; on, it's all back", async () => {
    await settings();
    await expect(page.getByTestId("account-ai")).toHaveAccessibleName("Use AI with this account");
    await page.getByTestId("account-ai").click();
    await expect(page.getByTestId("account-ai")).toHaveAttribute("aria-checked", "false");
    await expect(page.getByTestId("account-followups")).toHaveCount(0);
    await expect(page.getByTestId("account-prepare-replies")).toHaveCount(0);
    await expect(page.getByTestId("account-feed")).toBeVisible();
    await feedShows(false, true);
    await settings();
    await page.getByTestId("account-ai").click();
    await expect(page.getByTestId("account-followups")).toBeVisible();
    await feedShows(true, true);
  });

  await scenario("plan 247: Settings → What matters lists the accounts with the same switch, in step with Accounts'; axe on the section; without AI, no section and no palette command", async () => {
    await page.getByTestId("open-settings").click();
    await page.getByTestId("tab-whatMatters").click();
    const group = page.getByTestId("wm-settings-accounts");
    const first = group.getByTestId("wm-account-feed").first();
    const name = await group.getByTestId("wm-account").first().locator("p").first().innerText();
    await expect(first).toHaveAccessibleName(name);
    await expect(first).toHaveAttribute("aria-checked", "true");
    await first.click();
    await expect(first).toHaveAttribute("aria-checked", "false");
    await feedShows(false, false);
    await settings();
    await expect(page.getByTestId("account-feed")).toHaveAttribute("aria-checked", "false");
    await page.getByTestId("account-feed").click();
    await page.getByTestId("tab-whatMatters").click();
    await expect(first).toHaveAttribute("aria-checked", "true");
    await axeBothModes(page, '[data-testid="what-matters-tab"]');
    // no provider: no What matters, so no section, and none in the palette
    await page.getByTestId("tab-ai").click();
    await page.getByTestId("ai-provider").click();
    await page.getByTestId("ai-choice-none").click();
    await expect(page.getByTestId("tab-whatMatters")).toHaveCount(0);
    await expect(page.getByTestId("tab-ai")).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("settings-dialog")).toHaveCount(0);
    await page.keyboard.press("Meta+k");
    await page.getByTestId("palette-input").fill("settings what matters");
    await expect(page.getByTestId("palette-settings-whatMatters")).toHaveCount(0);
    await page.keyboard.press("Escape");
  });
});

test("the list's keys on What matters' rows: e, # and r on the row the keys are on with nothing open; e on the open one moves on; e on a task finishes it (plan 410); z exact", async ({ app: page, server }) => {
  await server.backend.server.invoke("settings.update", { ai: { provider: "fake", model: "demo" }, dated: { enabled: true } }, dev);
  const bill = await item(server, "power", "Pay the power bill", null);
  // two conversations waiting on you, as Needs you's own rule finds them: you wrote, they answered
  const store = server.backend.store;
  const db = sqlDb(store);
  const me = db.get<{ email: string }>("SELECT email FROM accounts ORDER BY id LIMIT 1")!.email;
  const waitingOn = async (key: string, who: { name: string; email: string }, subject: string, at: number) => {
    const mine = message(server, `${key}-mine`, { name: "", email: me }, subject, "Sounds good, what works for you?", at - HOUR, { providerThreadId: key, to: [who], isSent: true });
    const theirs = message(server, key, who, `Re: ${subject}`, subject, at, { providerThreadId: key, isRead: false, inInbox: true, inReplyTo: `<${key}-mine@e2e.test>` });
    await store.sync.ingest([mine, theirs], { applyFilters: false, now: E2E_NOW, classifier: null });
    return db.get<{ thread_id: number }>("SELECT thread_id FROM messages WHERE provider_msg_id = ?", key)!.thread_id;
  };
  const ana = await waitingOn("ana", { name: "Ana Ruiz", email: "ana@people.test" }, "Can we meet Thursday?", E2E_NOW - HOUR);
  await waitingOn("ben", { name: "Ben Ito", email: "ben@people.test" }, "Notes from the offsite", E2E_NOW - 2 * HOUR);
  const where = (id: number) => db.get<{ in_inbox: number; in_trash: number }>("SELECT in_inbox, in_trash FROM threads WHERE id = ?", id)!;
  await fresh(page);
  await page.getByTestId("nav-today").click();
  const anaRow = feed(page).locator(`[data-row-id="waiting:${ana}"]`);
  await expect(anaRow).toBeVisible({ timeout: 15_000 });
  /** the row drawn after Ana's, which the keys and the reader go on to */
  const nextId = () => anaRow.evaluate((el) => el.closest("[data-index]")!.nextElementSibling?.querySelector("[data-row-id]")?.getAttribute("data-row-id") ?? null);
  const row = (id: string) => feed(page).locator(`[data-row-id="${id}"]`);

  await scenario("e with nothing open archives the row the keys are on: it leaves, the keys on the next; z brings it back, the keys on it", async () => {
    const next = (await nextId())!;
    await anaRow.getByTestId("wm-item-open").focus();
    await page.keyboard.press("e");
    await expect(anaRow).toHaveCount(0);
    await expect(page.getByTestId("snack")).toContainText("Archived");
    await expect.poll(() => where(ana).in_inbox).toBe(0);
    await expect(row(next).getByTestId("wm-item-open")).toBeFocused();
    await expect(page.getByTestId("reader")).toHaveCount(0);
    await page.keyboard.press("z");
    await expect.poll(() => where(ana).in_inbox).toBe(1);
    await expect(page.getByTestId("snack")).toContainText("Restored");
    await expect(anaRow.getByTestId("wm-item-open")).toBeFocused();
    await expect(page.getByTestId("reader")).toHaveCount(0);
  });

  await scenario("e on the open row: it leaves and the next row's conversation opens, as the Inbox's next; z opens it again", async () => {
    const next = (await nextId())!;
    await anaRow.getByTestId("wm-item-open").click();
    await expect(page.locator("#reader-subject")).toHaveText(/Can we meet Thursday\?/);
    await page.keyboard.press("e");
    await expect(anaRow).toHaveCount(0);
    await expect(row(next)).toHaveAttribute("data-open");
    await expect(row(next).getByTestId("wm-item-open")).toBeFocused();
    await expect(page.locator("#reader-subject")).not.toHaveText(/Can we meet Thursday\?/);
    await page.keyboard.press("z");
    await expect.poll(() => where(ana).in_inbox).toBe(1);
    await expect(page.getByTestId("snack")).toContainText("Restored");
    await expect(anaRow).toHaveAttribute("data-open");
    await expect(page.locator("#reader-subject")).toHaveText(/Can we meet Thursday\?/);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("reader")).toHaveCount(0);
  });

  await scenario("plan 410 (the owner): e on a task's open row is its Done too: its mail filed, the row leaves; z brings both back", async () => {
    const billRow = openLine(page, "Pay the power bill");
    const open = async () => (await server.backend.store.dated.active()).some((r) => r.text === "Pay the power bill");
    await billRow.getByTestId("wm-item-open").click();
    await page.keyboard.press("e");
    await expect(page.getByTestId("snack")).toContainText("Archived");
    await expect.poll(() => where(bill).in_inbox).toBe(0);
    await expect(billRow).toHaveCount(0);
    await expect.poll(open).toBe(false);
    await page.keyboard.press("z");
    await expect.poll(() => where(bill).in_inbox).toBe(1);
    await expect(page.getByTestId("snack")).toContainText("Restored");
    await expect.poll(open).toBe(true);
    await expect(billRow).toHaveCount(1);
    if (await page.getByTestId("reader").count()) await page.keyboard.press("Escape");
    await expect(page.getByTestId("reader")).toHaveCount(0);
  });

  await scenario("# with nothing open trashes the keys' row; z restores it; r opens its conversation with the reply", async () => {
    await anaRow.getByTestId("wm-item-open").focus();
    const next = (await nextId())!;
    await page.keyboard.press("#");
    await expect(anaRow).toHaveCount(0);
    await expect.poll(() => where(ana).in_trash).toBe(1);
    await expect(row(next).getByTestId("wm-item-open")).toBeFocused();
    await page.keyboard.press("z");
    await expect.poll(() => where(ana).in_trash).toBe(0);
    await expect(page.getByTestId("snack")).toContainText("Restored");
    await expect(anaRow.getByTestId("wm-item-open")).toBeFocused();
    await page.keyboard.press("r");
    await expect(page.locator("#reader-subject")).toHaveText(/Can we meet Thursday\?/);
    await expect(anaRow).toHaveAttribute("data-open");
    await expect(page.getByTestId("composer")).toBeVisible();
  });
});

test("plan 215: Done and Later on Waiting on you's rows: Done leaves with its snack, lands under Earlier, leaves the Inbox's Waiting, Undo brings it back; Later puts it under Coming up, back tomorrow, out of the count; axe", async ({ app: page, server }) => {
  await server.backend.server.invoke("settings.update", { ai: { provider: "fake", model: "demo" }, dated: { enabled: true } }, dev);
  const store = server.backend.store;
  const db = sqlDb(store);
  const me = db.get<{ email: string }>("SELECT email FROM accounts ORDER BY id LIMIT 1")!.email;
  // as Needs you's own rule finds them: you wrote, they answered (never set by hand: Done walks the facts again)
  const waitingOn = async (key: string, who: { name: string; email: string }, subject: string, at: number) => {
    const mine = message(server, `${key}-mine`, { name: "", email: me }, subject, "Sounds good, what works for you?", at - HOUR, { providerThreadId: key, to: [who], isSent: true });
    const theirs = message(server, key, who, `Re: ${subject}`, subject, at, { providerThreadId: key, isRead: false, inInbox: true, inReplyTo: `<${key}-mine@e2e.test>` });
    await store.sync.ingest([mine, theirs], { applyFilters: false, now: E2E_NOW, classifier: null });
    return db.get<{ thread_id: number }>("SELECT thread_id FROM messages WHERE provider_msg_id = ?", key)!.thread_id;
  };
  const tomas = await waitingOn("tomas", { name: "Tomas Santarcieri", email: "tomas@people.test" }, "The Q3 numbers", E2E_NOW - HOUR);
  const ben = await waitingOn("ben", { name: "Ben Ito", email: "ben@people.test" }, "Notes from the offsite", E2E_NOW - 2 * HOUR);
  await fresh(page);
  await page.getByTestId("nav-today").click();
  const row = (id: number) => feed(page).locator(`[data-row-id="waiting:${id}"]`);
  await expect(row(tomas)).toBeVisible({ timeout: 15_000 });
  const waitingCount = async () => Number(/(\d+) waiting/.exec(await page.evaluate(() => document.querySelector("[data-testid=today-waiting]")?.textContent ?? ""))?.[1] ?? 0);
  const before = await waitingCount();
  const shots = process.env.WM_215_SHOTS;
  const shoot = async (name: string, rest = false) => {
    if (!shots) return;
    // at rest: no pointer on a row, no snack over the feed's foot
    if (rest) {
      await page.mouse.move(5, 5);
      if (await page.getByTestId("snack-close").count()) await page.getByTestId("snack-close").first().click();
    }
    for (const mode of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: mode });
      await page.waitForTimeout(150);
      await page.screenshot({ path: `${shots}/${test.info().project.name}-${name}-${mode}.png` });
    }
    await page.emulateMedia({ colorScheme: "light" });
  };

  await scenario("hovered, a waiting row shows Done and Later beside its date, as any task's", async () => {
    await row(tomas).hover();
    await expect(row(tomas).getByTestId("wm-done")).toBeVisible();
    await expect(row(tomas).getByTestId("wm-later")).toBeVisible();
    await expect(row(tomas).getByTestId("wm-when")).toBeVisible();
    await shoot("hover");
  });

  await scenario("Done: the row leaves with its snack, Earlier says it in the row's words, the Inbox's Waiting has it no more; z brings it all back", async () => {
    await row(tomas).getByTestId("wm-done").click();
    await expect(row(tomas)).toHaveCount(0);
    await expect(page.getByTestId("snack")).toContainText("Done: Tomas Santarcieri");
    await expect.poll(waitingCount).toBe(before - 1);
    // plan 324: Earlier starts closed; opened, the row is there
    const line = feed(page).locator("[data-history]").filter({ hasText: "Tomas Santarcieri wrote back about" });
    await expect(line).toHaveCount(0);
    const pill = feed(page).getByTestId("wm-earlier");
    for (let i = 0; i < 40 && !(await pill.count()); i++) await scroller(page).evaluate((el) => (el.scrollTop += el.clientHeight * 0.7));
    await expect(pill).toHaveAttribute("aria-expanded", "false");
    await pill.click();
    await reach(page, "Tomas Santarcieri wrote back about");
    await expect(line).toHaveCount(1);
    await expect(line.getByTestId("wm-when")).toHaveText("Done today");
    await expect(line.getByTestId("wm-done-mark")).toBeVisible();
    await expect(line.getByTestId("wm-done")).toHaveCount(0);
    await expect(line.getByTestId("wm-later")).toHaveCount(0);
    await line.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shoot("earlier", true);
    await page.getByTestId("nav-inbox").click();
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByTestId("palette-filter-waiting").click();
    await expect(page.getByTestId("thread-list")).toHaveAttribute("data-results-for", /,"waiting","~pill:main",""\]$/);
    await expect(page.locator(`[data-testid="thread-row"][data-thread-id="${ben}"]`)).toHaveCount(1);
    await expect(page.locator(`[data-testid="thread-row"][data-thread-id="${tomas}"]`)).toHaveCount(0);
    await page.getByTestId("nav-today").click();
    await expect(feed(page)).toBeVisible();
    await page.keyboard.press("z");
    await expect.poll(() => db.get<{ w: number | null }>("SELECT waiting_since AS w FROM threads WHERE id = ?", tomas)!.w).not.toBeNull();
    await scroller(page).evaluate((el) => (el.scrollTop = 0));
    await expect(row(tomas)).toBeVisible();
    await expect.poll(waitingCount).toBe(before);
    await expect(line).toHaveCount(0);
  });

  await scenario("Later to tomorrow: under Coming up, back tomorrow, out of the header's count; the Inbox keeps it", async () => {
    await row(tomas).hover();
    await row(tomas).getByTestId("wm-later").click();
    await page.getByTestId("wm-later-menu").getByTestId("wm-later-tomorrow").click();
    await expect(page.getByTestId("snack")).toContainText(/^Later: Tomas Santarcieri, back tomorrow/);
    await expect.poll(waitingCount).toBe(before - 1);
    // Coming up's disclosure, where the feed draws it (only what's near the view is drawn)
    const coming = page.getByTestId("wm-coming-up");
    await scroller(page).evaluate((el) => (el.scrollTop = 0));
    for (let i = 0; i < 60 && !(await coming.count()); i++) {
      await scroller(page).evaluate((el) => (el.scrollTop += el.clientHeight * 0.7));
      await page.waitForTimeout(80);
    }
    if ((await coming.getAttribute("aria-expanded")) !== "true") await coming.click();
    await reach(page, "Tomas Santarcieri");
    await expect(row(tomas)).toHaveAttribute("data-ahead", "true");
    await expect(row(tomas).getByTestId("wm-when")).toHaveText(/^back tomorrow/);
    expect(db.get<{ w: number | null }>("SELECT waiting_since AS w FROM threads WHERE id = ?", tomas)!.w).not.toBeNull();
    await row(tomas).evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shoot("later", true);
    await axeBothModes(page, '[data-testid="wm-feed"]');
  });
});

test("plan 216: Remove on Waiting on you's rows (the right-click menu, ⇧D), the Inbox keeping it; the open waiting row's line in the reader with Done, Later and Remove; axe", async ({ app: page, server }) => {
  await server.backend.server.invoke("settings.update", { ai: { provider: "fake", model: "demo" }, dated: { enabled: true } }, dev);
  const store = server.backend.store;
  const db = sqlDb(store);
  const me = db.get<{ email: string }>("SELECT email FROM accounts ORDER BY id LIMIT 1")!.email;
  const waitingOn = async (key: string, who: { name: string; email: string }, subject: string, at: number) => {
    const mine = message(server, `${key}-mine`, { name: "", email: me }, subject, "Sounds good, what works for you?", at - HOUR, { providerThreadId: key, to: [who], isSent: true });
    const theirs = message(server, key, who, `Re: ${subject}`, subject, at, { providerThreadId: key, isRead: false, inInbox: true, inReplyTo: `<${key}-mine@e2e.test>` });
    await store.sync.ingest([mine, theirs], { applyFilters: false, now: E2E_NOW, classifier: null });
    return db.get<{ thread_id: number }>("SELECT thread_id FROM messages WHERE provider_msg_id = ?", key)!.thread_id;
  };
  const lucas = await waitingOn("lucas", { name: "Lucas Fajardo Gutiérrez", email: "lucas@iuspro.test" }, "IusPro - Colombia", E2E_NOW - HOUR);
  const ben = await waitingOn("ben", { name: "Ben Ito", email: "ben@people.test" }, "Notes from the offsite", E2E_NOW - 2 * HOUR);
  await fresh(page);
  await page.getByTestId("nav-today").click();
  const row = (id: number) => feed(page).locator(`[data-row-id="waiting:${id}"]`);
  await expect(row(lucas)).toBeVisible({ timeout: 15_000 });
  const waitingCount = async () => Number(/(\d+) waiting/.exec(await page.evaluate(() => document.querySelector("[data-testid=today-waiting]")?.textContent ?? ""))?.[1] ?? 0);
  const before = await waitingCount();
  const snack = page.getByTestId("snack");
  const card = page.getByTestId("thread-dated");
  const waitingSince = () => db.get<{ w: number | null }>("SELECT waiting_since AS w FROM threads WHERE id = ?", lucas)!.w;
  const shots = process.env.WM_216_SHOTS;
  const shoot = async (name: string) => {
    if (!shots) return;
    for (const mode of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: mode });
      await page.waitForTimeout(150);
      await page.screenshot({ path: `${shots}/216-${name}-${mode}.png` });
    }
    await page.emulateMedia({ colorScheme: "light" });
  };
  /** open it (a second click on the open one would put it away) */
  const openRow = async () => {
    if ((await row(lucas).getAttribute("data-open")) !== "true") await row(lucas).getByTestId("wm-item-open").click();
    await expect(row(lucas)).toHaveAttribute("data-open", "true");
  };
  /** the row's way back: z, and the feed at its top */
  const back = async () => {
    await page.keyboard.press("z");
    await scroller(page).evaluate((el) => (el.scrollTop = 0));
    await expect(row(lucas)).toBeVisible();
    await expect.poll(waitingCount).toBe(before);
  };

  await scenario("the right-click menu's Remove: off What matters with its snack and count, still waiting in the Inbox; z brings it back", async () => {
    await row(lucas).click({ button: "right" });
    await expect(page.getByTestId("menu-dated-dismiss")).toBeVisible();
    await expect(page.getByTestId("menu-dated-hand")).toHaveCount(0);
    await shoot("menu");
    await page.getByTestId("menu-dated-dismiss").click();
    await expect(row(lucas)).toHaveCount(0);
    await expect(snack).toContainText("Removed from “What matters”: Lucas Fajardo Gutiérrez");
    await expect.poll(waitingCount).toBe(before - 1);
    // no Earlier line, and the conversation still waits: the Inbox's Waiting lists it
    await expect(feed(page).locator("[data-history]").filter({ hasText: "Lucas Fajardo" })).toHaveCount(0);
    expect(waitingSince()).not.toBeNull();
    await page.getByTestId("nav-inbox").click();
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByTestId("palette-filter-waiting").click();
    await expect(page.getByTestId("thread-list")).toHaveAttribute("data-results-for", /,"waiting","~pill:main",""\]$/);
    await expect(page.locator(`[data-testid="thread-row"][data-thread-id="${lucas}"]`)).toHaveCount(1);
    await expect(page.locator(`[data-testid="thread-row"][data-thread-id="${ben}"]`)).toHaveCount(1);
    await page.getByTestId("nav-today").click();
    await expect(feed(page)).toBeVisible();
    await back();
  });

  await scenario("open, its line leads the reader's card with its tick and ⋯; the row at rest shows none; axe", async () => {
    await openRow();
    await expect(card.getByTestId("thread-dated-item")).toHaveAttribute("data-source", "waiting");
    await expect(card.getByTestId("thread-dated-text")).toHaveText(/^Lucas Fajardo Gutiérrez is waiting on your reply · since /u);
    await expect(card.getByRole("checkbox", { name: "Done: Lucas Fajardo Gutiérrez" })).toBeVisible();
    await expect(card.getByTestId("thread-dated-more")).toHaveAccessibleName("More: Lucas Fajardo Gutiérrez");
    await page.mouse.move(5, 5);
    await expect(row(lucas).getByTestId("wm-controls")).toHaveCSS("opacity", "0");
    await shoot("reader");
    await axeBothModes(page, '[data-testid="thread-dated"]');
  });

  await scenario("the card's Remove: the row leaves, the keys go on to the feed's row; z brings it back open", async () => {
    await card.getByTestId("thread-dated-more").click();
    await page.getByTestId("thread-dated-menu-dismiss").click();
    await expect(row(lucas)).toHaveCount(0);
    await expect(snack).toContainText("Removed from “What matters”: Lucas Fajardo Gutiérrez");
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest("[data-testid=wm-feed]") !== null)).toBe(true);
    await back();
  });

  await scenario("⇧D on the open waiting row removes it; the card's Later to tomorrow and its Done act on it too, each with its Undo", async () => {
    await openRow();
    await expect(card.getByTestId("thread-dated-item")).toHaveAttribute("data-source", "waiting");
    // the keys came back to it with the Undo (they'd gone on to the next row with the card's Remove)
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest("[data-row-id]")?.getAttribute("data-row-id"))).toBe(`waiting:${lucas}`);
    await page.keyboard.press("Shift+D");
    await expect(row(lucas)).toHaveCount(0);
    await expect(snack).toContainText("Removed from “What matters”: Lucas Fajardo Gutiérrez");
    await back();
    await openRow();
    await card.getByTestId("thread-dated-more").click();
    await page.getByTestId("thread-dated-menu-later").click();
    await page.getByTestId("thread-dated-menu-later-tomorrow").click();
    await expect(snack).toContainText(/^Later: Lucas Fajardo Gutiérrez, back tomorrow/);
    await expect.poll(waitingCount).toBe(before - 1);
    await back();
    await openRow();
    await card.getByTestId("thread-dated-done").click();
    await expect(snack).toContainText("Done: Lucas Fajardo Gutiérrez");
    await expect.poll(waitingSince).toBeNull();
    await page.keyboard.press("z");
    await expect.poll(waitingSince).not.toBeNull();
  });
});

test("plan 222: nothing needs you: the horizon heads the feed and says what you're free until; the clear day counted once a day; on the feed's column; axe in light and dark", async ({ app: page, server }) => {
  await server.backend.server.invoke("settings.update", { ai: { provider: "fake", model: "demo" }, dated: { enabled: true } }, dev);
  // (the demo mailbox's own conversations waiting on you would keep it from ever being clear)
  sqlDb(server.backend.store).run("UPDATE threads SET waiting_since = NULL");
  await item(server, "gas", "Pay the gas bill", E2E_NOW - 2 * HOUR);
  await item(server, "payroll", "Wire payroll", null);
  server.backend.today.changed();
  await fresh(page);
  await page.getByTestId("nav-today").click();
  await expect(openLine(page, "Wire payroll")).toBeVisible({ timeout: 15_000 });
  const clear = feed(page).getByTestId("wm-clear");
  const words = clear.getByTestId("wm-clear-words");

  await scenario("something needs you: no horizon; the last item done, it heads the feed with the pills under it, the first clear day", async () => {
    await expect(clear).toHaveCount(0);
    await openLine(page, "Wire payroll").getByTestId("wm-item-open").click();
    await page.keyboard.press("d");
    await page.keyboard.press("Escape");
    await expect(words).toHaveText("Nothing on the horizon.");
    await expect(clear.getByTestId("wm-clear-day")).toHaveText("Clear day No. 1");
    await expect(feed(page).locator('[data-index="0"] [data-testid=wm-clear]')).toHaveCount(1);
    // plan 324: the pills under it, Earlier closed (it starts so)
    await toPills(page);
    await expect(feed(page).getByTestId("wm-earlier")).toHaveAttribute("aria-expanded", "false");
    await expect(feed(page).locator("[data-history]")).toHaveCount(0);
    // 9:30 on the demo's morning: the sun on its arc, never a night scene
    await expect(clear.getByTestId("wm-horizon")).toHaveAttribute("data-sun", "up");
  });

  await scenario("finished items shown and hidden: the horizon still heads the feed, centred on the feed's column; axe in light and dark", async () => {
    await page.getByTestId("wm-options").click();
    await page.getByTestId("wm-options-finished").click();
    await page.keyboard.press("Escape");
    await expect(feed(page).locator("[data-history]").first()).toBeVisible();
    await expect(feed(page).locator('[data-index="0"] [data-testid=wm-clear]')).toHaveCount(1);
    await expect(words).toHaveText("Nothing on the horizon.");
    await page.getByTestId("wm-options").click();
    await page.getByTestId("wm-options-finished").click();
    await page.keyboard.press("Escape");
    await expect(feed(page).locator("[data-history]")).toHaveCount(0);
    await expect(words).toHaveText("Nothing on the horizon.");
    await expect(clear.getByTestId("wm-clear-day")).toHaveText("Clear day No. 1");
    const centre = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.left + r.width / 2;
    };
    // the header's column, the one the title starts on
    const column = await page.getByTestId("list-title").evaluate((el) => {
      const r = el.closest("header")!.firstElementChild!.getBoundingClientRect();
      return r.left + r.width / 2;
    });
    expect(Math.abs((await clear.evaluate(centre)) - column)).toBeLessThanOrEqual(2);
    // the owner: alone under the horizon, the automated row and the pills are centred with it, never a short line on the left
    const spread = (el: Element) => {
      const rs = [...el.children].map((c) => c.getBoundingClientRect());
      return (Math.min(...rs.map((r) => r.left)) + Math.max(...rs.map((r) => r.right))) / 2;
    };
    await expect(feed(page).locator("[data-digest]")).toHaveCount(1);
    expect(Math.abs((await feed(page).locator("[data-digest]").evaluate(centre)) - column)).toBeLessThanOrEqual(2);
    expect(Math.abs((await feed(page).getByTestId("wm-pills").evaluate(spread)) - column)).toBeLessThanOrEqual(2);
    // the owner (2026-12-10): the horizon, the digest and the pills in the middle of the pane, with rows under them or not;
    // Earlier opened, its rows come below and the pills stay where they were
    const middle = () =>
      page.evaluate(() => {
        const pane = document.getElementById("wm-feed-rows")!;
        const [p, top, bottom] = [pane.getBoundingClientRect(), document.querySelector("[data-testid=wm-clear]")!.getBoundingClientRect().top, document.querySelector("[data-testid=wm-pills]")!.getBoundingClientRect().bottom];
        return { off: (top + bottom) / 2 - (p.top + p.height / 2), pills: bottom };
      });
    const resting = await middle();
    expect(Math.abs(resting.off)).toBeLessThanOrEqual(16);
    await feed(page).getByTestId("wm-earlier").click();
    await expect(feed(page).locator("[data-history]").first()).toBeVisible();
    expect((await middle()).pills).toBeCloseTo(resting.pills, 0);
    await feed(page).getByTestId("wm-earlier").click();
    await expect(feed(page).locator("[data-history]")).toHaveCount(0);
    const shots = process.env.WM_CLEAR_SHOTS;
    if (shots) {
      for (const mode of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: mode });
        await page.screenshot({ path: `${shots}/clear-${mode}.png` });
      }
      await page.emulateMedia({ colorScheme: null });
    }
    await axeBothModes(page, '[data-testid="wm-feed"]');
  });

  await scenario("an item two days ahead: free until its day, said as it arrives", async () => {
    await dated(server, "keynote", "Shipfast", { kind: "event", text: "Shipfast Summit keynote", days: 2, hour: 19 });
    server.backend.today.changed();
    const day = await page.evaluate((now) => {
      const d = new Date(now);
      d.setDate(d.getDate() + 2);
      return new Intl.DateTimeFormat("en-US", { weekday: "long" }).format(d);
    }, E2E_NOW);
    await expect(words).toHaveText(`Nothing needs you until ${day}.`);
    await expect(openLine(page, "Shipfast Summit keynote")).toBeVisible();
  });

  await scenario("a reload the same day: still the first clear day; j, with nothing open, lands on the first item, never on the horizon", async () => {
    await fresh(page);
    await page.getByTestId("nav-today").click();
    await expect(clear.getByTestId("wm-clear-day")).toHaveText("Clear day No. 1");
    await page.keyboard.press("j");
    await expect(feed(page).locator("[data-cursor], [data-open]")).toHaveCount(1);
    await expect(feed(page).locator("[data-cursor], [data-open]")).toContainText("Shipfast Summit keynote");
  });
});

test.describe("in List (plan 590)", () => {
  test.use({ layout: "list" });
  test("an item opens beside the feed, half the room each; its own row, ×, or Back puts it away, and Forward brings it back", async ({ app: page }) => {
    await page.getByTestId("nav-today").click();
    const pane = page.locator("#app-list");
    const item = feed(page).locator("[data-testid=wm-item][data-thread-id] [data-testid=wm-item-open]");
    await expect(item.first()).toBeVisible();
    const width = async () => Math.round((await pane.boundingBox())!.width);
    const wide = await width();
    await expect(page.getByTestId("list-page")).toHaveCount(0);
    for (const how of ["row", "close", "escape", "back"] as const) {
      await item.nth(1).click();
      await expect(page.getByTestId("reader-subject")).toBeVisible();
      await expect(feed(page)).toBeVisible();
      await expect.poll(async () => Math.abs((await width()) - wide / 2)).toBeLessThanOrEqual(4);
      // the feed's items aren't the list's rows to step through: as in Split
      await expect(page.getByTestId("reader-newer")).toHaveCount(0);
      if (how === "row") await item.nth(1).click();
      else if (how === "close") await page.getByTestId("reader-close").click();
      else await page.keyboard.press(how === "escape" ? "Escape" : "ControlOrMeta+BracketLeft");
      await expect(page.getByTestId("list-page")).toHaveCount(0);
      await expect.poll(width).toBe(wide);
    }
    await page.keyboard.press("ControlOrMeta+BracketRight");
    await expect(page.getByTestId("reader-subject")).toBeVisible();
    await expect(feed(page).locator("[data-testid=wm-item][data-open]")).toHaveCount(1);
  });
});
