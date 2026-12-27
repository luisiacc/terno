/**
 * Plan 576: List's Inbox pills (Important, Newsletters, Promotions, Everything), the phone's (plan 419) on the desktop:
 * on the plain Inbox in List alone, each pill its own list with its unread, its select-all, Back between them, Not a
 * newsletter with Undo, and nothing in Split. On the demo mailbox plus newsletters and promotions each test adds to
 * Personal (newest of all, so the virtualized list draws them).
 */
import type { Page } from "@playwright/test";
import { msg } from "@terno/store/conformance";
import { sqlDb, type DevServer } from "../../backend-dev/src/server";
import { E2E_NOW } from "./constants";
import { axeBothModes, expect, rows, scenario, test } from "./fixtures";

test.use({ layout: "list" });

const accountOf = (server: DevServer, name: string) => sqlDb(server.backend.store).get<{ id: number }>("SELECT id FROM accounts WHERE display_name = ?", name)!.id;
const threadOf = (server: DevServer, providerMsgId: string) => sqlDb(server.backend.store).get<{ thread_id: number }>("SELECT thread_id FROM messages WHERE provider_msg_id = ?", providerMsgId)!.thread_id;
const rowIds = (page: Page) => rows(page).evaluateAll((els) => els.map((el) => Number(el.getAttribute("data-thread-id"))));
const pill = (page: Page, p: string) => page.getByTestId(`inbox-pill-${p}`);
const shots = process.env.PILL_SHOTS;

/** RPC calls the page sends, with their input */
function rpcSent(page: Page): { m: string; p: Record<string, unknown> }[] {
  const sent: { m: string; p: Record<string, unknown> }[] = [];
  page.on("websocket", (ws) => ws.on("framesent", (f) => {
    try {
      const m = JSON.parse(String(f.payload)) as { m?: string; p?: Record<string, unknown> };
      if (m.m) sent.push({ m: m.m, p: m.p ?? {} });
    } catch { /* not a call */ }
  }));
  return sent;
}

/** Two issues of one newsletter, one of another, and two promotions, in Personal, newer than the demo's mail. */
async function seed(page: Page, server: DevServer) {
  const accountId = accountOf(server, "Personal");
  const mail = (id: string, from: string, minutes: number, extra: { listId?: string; gmailLabels?: string[] }) =>
    msg({ accountId, providerMsgId: id, rfcMessageId: `${id}@pills.test`, from: { name: from.split("@")[0]!, email: from }, subject: `${id} subject`, date: E2E_NOW + minutes * 60_000, gmailLabels: ["INBOX", "UNREAD"], ...extra });
  await server.backend.store.sync.ingest(
    [
      mail("weekly-1", "digest@weekly.example", 1, { listId: "weekly.example" }),
      mail("weekly-2", "digest@weekly.example", 2, { listId: "weekly.example" }),
      mail("letter-1", "hello@letter.example", 3, { listId: "letter.example" }),
      mail("promo-1", "deals@shop.example", 4, { gmailLabels: ["INBOX", "UNREAD", "CATEGORY_PROMOTIONS"] }),
      mail("promo-2", "sale@outlet.example", 5, { gmailLabels: ["INBOX", "UNREAD", "CATEGORY_PROMOTIONS"] }),
    ],
    { applyFilters: false, now: E2E_NOW, classifier: null },
  );
  await page.reload();
  await expect(rows(page).first()).toBeVisible();
  return { weekly: [threadOf(server, "weekly-1"), threadOf(server, "weekly-2")], letter: threadOf(server, "letter-1"), promos: [threadOf(server, "promo-1"), threadOf(server, "promo-2")] };
}

test("List's Inbox pills: each its own list and unread, Back between them, select-all, Not a newsletter with Undo; none in Split", async ({ app: page, server }) => {
  // (listening before the seed's reload opens the socket the calls go through)
  const sent = rpcSent(page);
  const t = await seed(page, server);
  const lists = () => sent.filter((c) => c.m === "threads.list").map((c) => c.p);

  await scenario("the pills on the title's line, Important chosen, each with its unread; the newsletters and promotions out of Important", async () => {
    await expect(page.getByTestId("inbox-pills")).toBeVisible();
    for (const p of ["main", "newsletters", "promotions", "all"]) await expect(pill(page, p)).toBeVisible();
    await expect(pill(page, "main")).toHaveAttribute("aria-pressed", "true");
    await expect(pill(page, "newsletters")).toHaveAccessibleName(/^Newsletters \d+ unread$/);
    const ids = await rowIds(page);
    for (const id of [...t.weekly, t.letter, ...t.promos]) expect(ids).not.toContain(id);
    if (shots) {
      await page.screenshot({ path: `${shots}/pills-light.png` });
      await page.emulateMedia({ colorScheme: "dark" });
      await page.screenshot({ path: `${shots}/pills-dark.png` });
      await page.emulateMedia({ colorScheme: "light" });
    }
  });

  await scenario("Newsletters lists them, Promotions across the accounts, Everything all of it; ⌘[ goes back a pill", async () => {
    await pill(page, "newsletters").click();
    await expect(pill(page, "newsletters")).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => lists().at(-1)).toMatchObject({ view: "inbox", part: "newsletters" });
    await expect.poll(async () => (await rowIds(page)).slice(0, 3)).toEqual([t.letter, t.weekly[1], t.weekly[0]]);
    if (shots) await page.screenshot({ path: `${shots}/pills-newsletters.png` });
    await pill(page, "promotions").click();
    await expect.poll(() => lists().at(-1)).toMatchObject({ tab: "promotions", part: "main" });
    expect(lists().at(-1)!.accountId).toBeUndefined();
    await expect.poll(async () => (await rowIds(page)).slice(0, 2)).toEqual([t.promos[1], t.promos[0]]);
    await pill(page, "all").click();
    await expect.poll(() => lists().at(-1)).toMatchObject({ part: "all" });
    await expect.poll(async () => (await rowIds(page)).slice(0, 5)).toEqual([t.promos[1], t.promos[0], t.letter, t.weekly[1], t.weekly[0]]);
    await page.keyboard.press("ControlOrMeta+BracketLeft");
    await expect(pill(page, "promotions")).toHaveAttribute("aria-pressed", "true");
  });

  await scenario("Important keeps its place while another pill is looked at", async () => {
    await pill(page, "main").click();
    const listbox = page.locator("[data-testid=thread-list] [role=listbox]");
    await listbox.evaluate((el) => (el.scrollTop = 600));
    await expect.poll(() => listbox.evaluate((el) => el.scrollTop)).toBeGreaterThan(500);
    await pill(page, "newsletters").click();
    await expect.poll(() => lists().at(-1)).toMatchObject({ part: "newsletters" });
    await pill(page, "main").click();
    await expect.poll(() => listbox.evaluate((el) => el.scrollTop)).toBeGreaterThan(500);
  });

  await scenario("select all in Newsletters acts on Newsletters' scope", async () => {
    await pill(page, "newsletters").click();
    await expect.poll(async () => (await rowIds(page))[0]).toBe(t.letter);
    await page.locator("[data-testid=thread-list] [role=listbox]").focus();
    await page.keyboard.press("ControlOrMeta+a");
    await expect.poll(() => sent.filter((c) => c.m === "threads.scopeCount").at(-1)?.p.scope).toMatchObject({ kind: "view", view: "inbox", part: "newsletters" });
    await page.keyboard.press("Escape");
  });

  await scenario("Not a newsletter: the sender's issues go back to Important at once, Undo brings them back", async () => {
    await expect.poll(async () => (await rowIds(page)).slice(0, 3)).toEqual([t.letter, t.weekly[1], t.weekly[0]]);
    await page.locator(`[data-testid=thread-row][data-thread-id="${t.weekly[1]}"]`).click({ button: "right" });
    await page.getByTestId("menu-not-newsletter").click();
    await expect.poll(async () => (await rowIds(page)).slice(0, 2)).not.toContain(t.weekly[0]);
    const ids = await rowIds(page);
    expect(ids).not.toContain(t.weekly[1]);
    expect(ids[0]).toBe(t.letter);
    await expect(page.getByTestId("snack-message")).toContainText("is no longer in Newsletters");
    await page.getByRole("button", { name: /Undo/ }).first().click();
    await expect.poll(async () => (await rowIds(page)).slice(0, 3)).toEqual([t.letter, t.weekly[1], t.weekly[0]]);
  });

  await scenario("an emptied Promotions says what gathers there, not Inbox zero; Undo brings them back", async () => {
    await pill(page, "promotions").click();
    await expect.poll(async () => (await rowIds(page)).slice(0, 2)).toEqual([t.promos[1], t.promos[0]]);
    await page.locator("[data-testid=thread-list] [role=listbox]").focus();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("e");
    await expect(page.getByTestId("list-empty")).toContainText("No promotions");
    await page.getByRole("button", { name: /Undo/ }).first().click();
    await expect.poll(async () => (await rowIds(page)).slice(0, 2)).toEqual([t.promos[1], t.promos[0]]);
  });

  await scenario("the header reads clean in light and dark", async () => {
    await axeBothModes(page, "[data-testid=list-header]");
  });

  await scenario("narrow: what doesn't fit goes behind More, which holds the list's keys; never over the controls beside it", async () => {
    await pill(page, "main").click();
    const app = () => page.evaluate(() => (window as unknown as { __terno: { getApp(): { menuOpen: boolean; selectedId: number | null } } }).__terno.getApp());
    try {
      // 1000: Important and More; 940: one menu named by the chosen pill
      for (const [width, face] of [[1000, "More"], [940, "Important"]] as const) {
        await page.setViewportSize({ width, height: 800 });
        const more = page.getByTestId("inbox-pill-more");
        await expect(more).toHaveText(face);
        // Codex's review, 11: the strip ends before the next control starts
        await expect.poll(async () => {
          const strip = (await page.getByTestId("inbox-pills").boundingBox())!;
          const last = (await more.boundingBox())!;
          return last.x + last.width <= strip.x + strip.width + 1;
        }).toBe(true);
      }
      const selected = (await app()).selectedId;
      const before = (await rowIds(page)).length;
      await page.getByTestId("inbox-pill-more").click();
      await expect.poll(async () => (await app()).menuOpen).toBe(true);
      // Codex's review, 4: ⌘⌫ in the open menu trashes nothing behind it
      await page.keyboard.press("ControlOrMeta+Backspace");
      expect((await rowIds(page)).length).toBe(before);
      expect((await app()).selectedId).toBe(selected);
      await page.keyboard.press("Escape");
      await expect.poll(async () => (await app()).menuOpen).toBe(false);
    } finally {
      await page.setViewportSize({ width: 1440, height: 900 });
    }
  });

  await scenario("no counts are asked while a page covers the list; once, when it's back (Codex's review, 12)", async () => {
    await rows(page).first().click();
    await expect(page.locator("[data-list-section][data-covered]")).toHaveCount(1);
    const reads = () => sent.filter((c) => c.m === "counts.inboxParts").length;
    const before = reads();
    await server.backend.store.sync.ingest([msg({ accountId: accountOf(server, "Personal"), providerMsgId: "late-1", rfcMessageId: "late-1@pills.test", from: { name: "late", email: "late@x.example" }, subject: "late", date: E2E_NOW - 40 * 86_400_000, gmailLabels: ["INBOX", "UNREAD"] })], { applyFilters: false, now: E2E_NOW, classifier: null });
    await page.waitForTimeout(1500);
    expect(reads()).toBe(before);
    await page.getByTestId("reader-back").click();
    await expect(page.locator("[data-list-section][data-covered]")).toHaveCount(0);
    await expect.poll(reads).toBeGreaterThan(before);
  });

  await scenario("the reader offers Not a newsletter for one of Newsletters' own, not for mail opened over it (Codex's review, 7)", async () => {
    await pill(page, "main").click();
    await expect.poll(() => lists().at(-1)).toMatchObject({ part: "main" });
    const other = (await rowIds(page))[0]!;
    await pill(page, "newsletters").click();
    await expect.poll(async () => (await rowIds(page))[0]).toBe(t.letter);
    await rows(page).first().click();
    await page.getByTestId("action-more").click();
    await expect(page.getByTestId("action-not-newsletter")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("reader-more-menu")).toHaveCount(0);
    await page.evaluate((id) => (window as unknown as { __terno: { openFromNotice(id: number): void } }).__terno.openFromNotice(id), other);
    await expect(page).toHaveURL(new RegExp(`#/thread/${other}$`));
    await page.getByTestId("action-more").click();
    await expect(page.getByTestId("action-unread")).toBeVisible();
    await expect(page.getByTestId("action-not-newsletter")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("reader-more-menu")).toHaveCount(0);
    await page.getByTestId("reader-back").click();
  });

  await scenario("Split has no pills: the switch reloads its Inbox as today's plain one", async () => {
    await pill(page, "main").click();
    const before = lists().length;
    await page.evaluate(() => (window as unknown as { __terno: { updateAppearance(p: object): Promise<unknown> } }).__terno.updateAppearance({ layout: "split" }));
    await expect(page.locator("html")).toHaveAttribute("data-layout", "split");
    await expect(page.getByTestId("inbox-pills")).toHaveCount(0);
    await expect.poll(() => lists().length).toBeGreaterThan(before);
    expect(lists().at(-1)!.part).toBeUndefined();
    // the newsletters are in Split's Inbox, as before the pills
    await expect.poll(async () => (await rowIds(page)).slice(0, 3)).toEqual([t.letter, t.weekly[1], t.weekly[0]]);
  });
});
