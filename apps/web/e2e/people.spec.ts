/**
 * Plan 17: the People filter, everywhere the quick filters are (the "Filtered by" menu of macOS and Atelier, the palette), and
 * the Inbox's From people pill in Lumen (plan 591).
 * The People flow goes through the quick filters' variant (@variant).
 */
import type { Page } from "@playwright/test";
import { waitingCutoff, type DesignId, type ListFilter } from "@terno/core";
import type { DevServer } from "../../backend-dev/src/server";
import { sqlDb } from "../../backend-dev/src/server";
import { E2E_NOW } from "./constants";
import { expect, focusList, selectedRow, test, scenario, pickFilter, expectFilter, showingFilter, choosePill } from "./fixtures";

const ctx = { clientId: "setup", origin: "dev" as const };
const db = (server: DevServer) => sqlDb(server.backend.store);
const ids = (server: DevServer, where: string, ...params: number[]) => db(server).all<{ id: number }>(`SELECT id FROM threads WHERE ${where}`, ...params).map((r) => r.id);
const loadedIds = (page: Page) => page.evaluate(() => (window as unknown as { __terno: { loadedIds(): number[] } }).__terno.loadedIds());
const showing = showingFilter;
const cutoff = waitingCutoff(E2E_NOW);

/** A quick filter through the design's own control: Lumen's chips, the others' "Filtered by" menu. */
async function chooseFilter(page: Page, design: DesignId | null, filter: ListFilter): Promise<void> {
  // (plan 591: in Lumen's Inbox it's a pill)
  if ((design === "lumen" || design === null) && filter === "people") return choosePill(page, "people");
  await pickFilter(page, filter);
}

test.describe("the People filter", () => {
  test("keeps the conversations whose newest inbound mail is from a person; the open one stays until the selection moves", { tag: "@variant" }, async ({ app: page, server, design }) => {
    await chooseFilter(page, design, "people");
    await showing(page, "people");
    const people = new Set(ids(server, "person = 1"));
    const shown = await loadedIds(page);
    expect(shown.length).toBeGreaterThan(5);
    expect(shown.every((id) => people.has(id))).toBe(true);
    // newsletters and notifications are left out, people's conversations are in
    const newsletters = ids(server, "in_inbox = 1 AND id IN (SELECT thread_id FROM messages WHERE list_id IS NOT NULL)");
    expect(newsletters.length).toBeGreaterThan(0);
    expect(shown.some((id) => newsletters.includes(id))).toBe(false);
    // the open thread stays put while it is open: a no-reply notice lands in it (its newest inbound mail is a machine's now)
    const first = page.locator("[data-testid=thread-row]").first();
    const id = Number(await first.getAttribute("data-thread-id"));
    await first.dispatchEvent("mousedown");
    await expect(selectedRow(page)).toHaveAttribute("data-thread-id", String(id));
    const last = db(server).get<{ account_id: number; rfc_message_id: string }>(`SELECT account_id, rfc_message_id FROM messages WHERE thread_id = ${id} ORDER BY date DESC, id DESC LIMIT 1`)!;
    await server.backend.store.sync.ingest(
      [
        {
          accountId: last.account_id,
          providerMsgId: "e2e-noreply",
          providerThreadId: db(server).get<{ p: string | null }>(`SELECT provider_thread_id AS p FROM threads WHERE id = ${id}`)!.p,
          rfcMessageId: "e2e-noreply@shop.test",
          inReplyTo: last.rfc_message_id,
          references: [last.rfc_message_id],
          from: { name: "Shop", email: "noreply@shop.test" },
          to: [{ name: "", email: "someone@example.com" }],
          cc: [],
          bcc: [],
          subject: "Re: your order",
          date: E2E_NOW - 60_000,
          snippet: "",
          bodyText: "Your order shipped.",
          bodyHtml: null,
          bodyState: "full",
          listId: null,
          isRead: true,
          isStarred: false,
          inInbox: true,
          isSent: false,
          isDraft: false,
          isTrash: false,
          isSpam: false,
          hasAttachments: false,
          size: 100,
        },
      ],
      { applyFilters: false, now: E2E_NOW, classifier: null },
    );
    server.backend.notifyChanged([id]);
    await expect.poll(() => db(server).get<{ p: number }>(`SELECT person AS p FROM threads WHERE id = ${id}`)!.p).toBe(0);
    await expect(page.locator(`[data-thread-id="${id}"]`)).toBeVisible();
    // once the selection moves on, the row goes
    await focusList(page);
    await page.keyboard.press("j");
    await expect(page.locator(`[data-thread-id="${id}"]`)).toHaveCount(0);
    if (design === "lumen" || design === null) await expect(page.getByTestId("inbox-pill-people")).toHaveAttribute("aria-pressed", "true");
    else await expectFilter(page, "people", "From people");
  });

  test("macOS: the palette offers People and Waiting; the filter menu", async ({ app: page, server }) => {
    const fresh = async () => {
      await page.evaluate(() => localStorage.removeItem("terno:list-filter"));
      await page.reload();
      await page.locator("[data-ready]").waitFor();
      await page.getByTestId("thread-row").first().waitFor();
    };
    await scenario("the palette offers People and Waiting, and Show all turns them off", async () => {
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByTestId("palette-filter-people").click();
      await showing(page, "people");
      await page.keyboard.press("ControlOrMeta+k");
      await expect(page.getByTestId("palette-filter-people")).toHaveCount(0);
      await page.getByTestId("palette-filter-waiting").click();
      await showing(page, "waiting");
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByTestId("palette-filter-all").click();
      await showing(page, null);
    });
    await scenario("Filter → People, then To reply to; the empty Waiting list says what it would hold", async () => {
      await fresh();
      await chooseFilter(page, "macos", "people");
      await showing(page, "people");
      await expectFilter(page, "people", "From people");
      await chooseFilter(page, "macos", "waiting");
      await showing(page, "waiting");
      await expectFilter(page, "waiting", "To reply to");
      const waiting = new Set(ids(server, "waiting_since >= ?", cutoff));
      expect((await loadedIds(page)).every((id) => waiting.has(id))).toBe(true);
      // a new, empty category: the empty state says what the filter would hold
      const c = (await server.backend.server.invoke("categories.create", { name: "Pendientes", color: "violet" }, ctx)) as { id: number };
      await page.locator(`[data-drop-target="${c.id}"]`).click();
      await chooseFilter(page, "macos", "waiting");
      await expect(page.getByTestId("unread-empty")).toHaveAttribute("data-filter", "waiting");
      await expect(page.getByTestId("unread-empty")).toContainText("Nothing to reply to");
    });
  });
});
