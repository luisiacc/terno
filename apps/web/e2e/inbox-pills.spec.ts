/**
 * Plans 576, 578: the Inbox's pills (Important, Newsletters, Promotions, All), the phone's (plan 419) on the desktop, in
 * List and in Split: each pill its own list with its unread, its select-all, Back between them, Not a newsletter with
 * Undo, and one All (the header's filters lose theirs). On the demo mailbox plus newsletters and promotions each test adds to
 * Personal (newest of all, so the virtualized list draws them).
 */
import type { Page } from "@playwright/test";
import { msg } from "@terno/store/conformance";
import { sqlDb, type DevServer } from "../../backend-dev/src/server";
import { E2E_NOW } from "./constants";
import { axeBothModes, choosePill, expect, focusList, navTo, pickFilter, rows, scenario, selectedRow, showingFilter, test } from "./fixtures";

const accountOf = (server: DevServer, name: string) => sqlDb(server.backend.store).get<{ id: number }>("SELECT id FROM accounts WHERE display_name = ?", name)!.id;
const threadOf = (server: DevServer, providerMsgId: string) => sqlDb(server.backend.store).get<{ thread_id: number }>("SELECT thread_id FROM messages WHERE provider_msg_id = ?", providerMsgId)!.thread_id;
const rowIds = (page: Page) => rows(page).evaluateAll((els) => els.map((el) => Number(el.getAttribute("data-thread-id"))));
const pill = (page: Page, p: string) => page.getByTestId(`inbox-pill-${p}`);
const shots = process.env.PILL_SHOTS;
const setLayout = async (page: Page, layout: "split" | "list") => {
  await page.evaluate((layout) => (window as unknown as { __terno: { updateAppearance(p: object): Promise<unknown> } }).__terno.updateAppearance({ layout }), layout);
  await expect(page.locator("html")).toHaveAttribute("data-layout", layout);
};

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

test.describe("List", () => {
test.use({ layout: "list" });

test("each pill its own list and unread, Back between them, select-all, Not a newsletter with Undo; the switch to Split keeps the pill", async ({ app: page, server }) => {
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

  await scenario("Newsletters lists them, Promotions across the accounts, All all of it; ⌘[ goes back a pill", async () => {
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
    await choosePill(page, "main");
    const listbox = page.locator("[data-testid=thread-list] [role=listbox]");
    await listbox.evaluate((el) => (el.scrollTop = 600));
    await expect.poll(() => listbox.evaluate((el) => el.scrollTop)).toBeGreaterThan(500);
    await choosePill(page, "newsletters");
    expect(await listbox.evaluate((el) => el.scrollTop)).toBe(0);
    await choosePill(page, "main");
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

  await scenario("plan 590: counts follow new mail with one open beside the list, whose pills still show", async () => {
    await rows(page).first().click();
    await expect(page.getByTestId("list-page")).toBeVisible();
    const reads = () => sent.filter((c) => c.m === "counts.inboxParts").length;
    const before = reads();
    await server.backend.store.sync.ingest([msg({ accountId: accountOf(server, "Personal"), providerMsgId: "late-1", rfcMessageId: "late-1@pills.test", from: { name: "late", email: "late@x.example" }, subject: "late", date: E2E_NOW - 40 * 86_400_000, gmailLabels: ["INBOX", "UNREAD"] })], { applyFilters: false, now: E2E_NOW, classifier: null });
    await expect.poll(reads).toBeGreaterThan(before);
    await page.getByTestId("reader-close").click();
    await expect(page.getByTestId("list-page")).toHaveCount(0);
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
    await page.getByTestId("reader-close").click();
  });

  await scenario("to Split and back: the pill and its list stay, nothing asked again; a cursor the list doesn't hold lands on a row of it", async () => {
    await pill(page, "newsletters").click();
    await expect.poll(async () => (await rowIds(page)).slice(0, 3)).toEqual([t.letter, t.weekly[1], t.weekly[0]]);
    const before = lists().length;
    await setLayout(page, "split");
    await expect(pill(page, "newsletters")).toHaveAttribute("aria-pressed", "true");
    expect((await rowIds(page)).slice(0, 3)).toEqual([t.letter, t.weekly[1], t.weekly[0]]);
    await setLayout(page, "list");
    await expect(pill(page, "newsletters")).toHaveAttribute("aria-pressed", "true");
    expect(lists().length).toBe(before);
    // Split shows a notice's conversation over the list; List has no cursor on what isn't in it
    await setLayout(page, "split");
    await page.evaluate((id) => (window as unknown as { __terno: { openFromNotice(id: number): void } }).__terno.openFromNotice(id), t.promos[0]!);
    await expect(page.getByTestId("reader-subject")).toHaveText("promo-1 subject");
    await setLayout(page, "list");
    const selected = await page.evaluate(() => (window as unknown as { __terno: { getApp(): { selectedId: number | null } } }).__terno.getApp().selectedId);
    expect(await rowIds(page)).toContain(selected);
  });
});
});

test.describe("Split", () => {
  test("the pills under the search field, a pill opens nothing, one All in the header, Unread a switch, More in a narrow column", async ({ app: page, server }) => {
    const t = await seed(page, server);

    await scenario("Important first, without the newsletters and promotions; a pill shows its list and opens nothing (so marks nothing read); j or a click does", async () => {
      await expect(pill(page, "main")).toHaveAttribute("aria-pressed", "true");
      const ids = await rowIds(page);
      for (const id of [...t.weekly, t.letter, ...t.promos]) expect(ids).not.toContain(id);
      const unreadOf = (id: number) => sqlDb(server.backend.store).get<{ u: number }>("SELECT unread_count AS u FROM threads WHERE id = ?", id)!.u;
      const before = unreadOf(t.letter);
      expect(before).toBeGreaterThan(0);
      await choosePill(page, "newsletters");
      await expect(rows(page).first()).toHaveAttribute("data-thread-id", String(t.letter));
      await expect(selectedRow(page)).toHaveCount(0);
      await expect(page.getByTestId("reader-subject")).toHaveCount(0);
      if (shots) await page.screenshot({ path: `${shots}/split-newsletters.png` });
      // past the 450 ms a conversation shown is read after
      await page.waitForTimeout(700);
      expect(unreadOf(t.letter)).toBe(before);
      await page.keyboard.press("j");
      await expect(selectedRow(page)).toHaveAttribute("data-thread-id", String(t.letter));
      await expect(page.getByTestId("reader-subject")).toHaveText("letter-1 subject");
      await choosePill(page, "promotions");
      await expect(selectedRow(page)).toHaveCount(0);
      await rows(page).first().click();
      await expect(selectedRow(page)).toHaveAttribute("data-thread-id", String(t.promos[1]));
      // Back: the pill before, as it was left
      await page.keyboard.press("ControlOrMeta+BracketLeft");
      await expect(selectedRow(page)).toHaveAttribute("data-thread-id", String(t.letter));
      await choosePill(page, "all");
      await expect.poll(async () => (await rowIds(page)).slice(0, 5)).toEqual([t.promos[1], t.promos[0], t.letter, t.weekly[1], t.weekly[0]]);
    });

    await scenario("one All: Unread is on or off, and All turns any filter off", async () => {
      const unread = page.getByTestId("filter-segment-unread");
      await expect(page.getByTestId("filter-segment-all")).toHaveCount(0);
      // by its name alone: its unread would read as all there is (the owner)
      await expect(page.getByRole("button", { name: "All", exact: true })).toHaveCount(1);
      await unread.click();
      await expect(unread).toHaveAttribute("aria-pressed", "true");
      await showingFilter(page, "unread");
      // the filter goes with the pills, then All ends it
      await choosePill(page, "newsletters");
      await showingFilter(page, "unread");
      await choosePill(page, "all");
      await showingFilter(page, null);
      await expect(unread).toHaveAttribute("aria-pressed", "false");
      // from All itself, pressed again: the conversation being read stays
      await pickFilter(page, "starred");
      await showingFilter(page, "starred");
      await rows(page).first().click();
      const reading = (await selectedRow(page).getAttribute("data-thread-id"))!;
      await choosePill(page, "all");
      await showingFilter(page, null);
      await expect(selectedRow(page)).toHaveAttribute("data-thread-id", reading);
      // and Clear filter in the filters' menu, there only while one is on
      await pickFilter(page, "starred");
      await showingFilter(page, "starred");
      await pickFilter(page, "all");
      await showingFilter(page, null);
      await page.getByTestId("filter-menu").click();
      await expect(page.getByTestId("filter-option-starred")).toBeVisible();
      await expect(page.getByTestId("filter-option-clear")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await axeBothModes(page, "[data-testid=list-header]");
    });

    await scenario("elsewhere there are no pills: All | Unread as before", async () => {
      await page.keyboard.press("Escape");
      await focusList(page);
      await page.keyboard.press("g");
      await page.keyboard.press("a");
      await expect(page.getByTestId("list-title")).toHaveText("Archive");
      await expect(page.getByTestId("inbox-pills")).toHaveCount(0);
      await expect(page.getByTestId("filter-segment-all")).toHaveAttribute("aria-pressed", "true");
      await page.getByTestId("nav-inbox").click();
    });

    await scenario("a narrow column keeps the chosen pill and puts the rest behind More, on the title's line", async () => {
      await choosePill(page, "newsletters");
      await page.setViewportSize({ width: 900, height: 800 });
      await expect(pill(page, "newsletters")).toBeVisible();
      const strip = page.getByTestId("inbox-pills"), more = page.getByTestId("inbox-pill-more");
      await expect.poll(async () => {
        const s = (await strip.boundingBox())!, last = (await strip.locator("button:visible").last().boundingBox())!;
        return last.x + last.width <= s.x + s.width + 1;
      }).toBe(true);
      // every pill is somewhere, and one behind More is chosen from there: its list, and its place on the strip
      await expect(more).toBeVisible();
      await expect(pill(page, "all")).toHaveCount(0);
      await choosePill(page, "all");
      await expect(pill(page, "all")).toHaveAttribute("aria-pressed", "true");
      // widened with More open until all fit: the menu goes, and its hold on the keys with it (Codex's re-check)
      await more.click();
      await expect(page.getByRole("menu")).toBeVisible();
      await page.setViewportSize({ width: 1440, height: 900 });
      await expect(more).toHaveCount(0);
      await focusList(page);
      await expect(selectedRow(page)).toHaveCount(0);
      await page.keyboard.press("j");
      await expect(selectedRow(page)).toHaveCount(1);
      await choosePill(page, "main");
      const text = (id: string) => page.getByTestId(id).evaluate((el) => { const r = document.createRange(); r.selectNodeContents(el.firstChild!); return r.getBoundingClientRect().x; });
      expect(Math.abs((await text("list-title")) - (await text("inbox-pill-main")))).toBeLessThanOrEqual(1);
    });
  });

  test("each Inbox comes back on the pill it was left on, also after a reload and after Back (plan 579)", async ({ app: page, server }) => {
    const personal = page.getByTestId(`nav-account-${accountOf(server, "Personal")}`), inbox = page.getByTestId("nav-inbox");
    const on = (p: string) => expect(pill(page, p)).toHaveAttribute("aria-pressed", "true");
    await choosePill(page, "newsletters");
    await personal.click();
    await on("main");
    await choosePill(page, "all");
    await inbox.click();
    await on("newsletters");
    await page.getByTestId("nav-sent").click();
    await inbox.click();
    await on("newsletters");
    // a launch on Newsletters reads none of them
    await page.reload();
    await on("newsletters");
    await expect(rows(page).first()).toBeVisible();
    await expect(selectedRow(page)).toHaveCount(0);
    await personal.click();
    await on("all");
    await inbox.click();
    await choosePill(page, "main");
    await page.goBack();
    await on("newsletters");
    await page.getByTestId("nav-sent").click();
    await inbox.click();
    await on("newsletters");
  });

  test.describe("Lumen", () => {
    test.use({ design: "lumen" });
    test("one bar: From people is a pill, and there are no chips (plan 591)", async ({ app: page }) => {
      await expect(page.getByTestId("inbox-pills")).toBeVisible();
      await expect(page.getByTestId("quick-filters")).toHaveCount(0);
      const people = page.getByTestId("inbox-pill-people");
      // it shows even in the narrow column, and says whose mail it keeps on hover
      await expect(people).toBeVisible();
      await people.hover();
      await expect(page.getByTestId("inbox-pill-people-tip")).toHaveText("Only mail from people: no newsletters, notifications or automated mail");
      await page.mouse.move(0, 0);
      await choosePill(page, "people");
      await showingFilter(page, "people");
      await expect(people).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId("list-title-filter")).toHaveCount(0);
      await expect(selectedRow(page)).toHaveCount(0);
      // Unread has no button here: on by its key, in All, and the title says so; All clears it
      await focusList(page);
      await page.keyboard.press("Shift+U");
      await showingFilter(page, "unread");
      await expect(page.getByTestId("list-title")).toHaveText("Inbox· Unread");
      await choosePill(page, "all");
      await showingFilter(page, null);
      await page.goBack();
      await showingFilter(page, "people");
      // elsewhere there are no pills: the chips are the one bar
      await navTo(page, "archive");
      await expect(page.getByTestId("quick-filters")).toBeVisible();
      await expect(page.getByTestId("inbox-pills")).toHaveCount(0);
    });
  });
});
