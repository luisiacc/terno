/**
 * Plan 475 §6.2: a dated What matters item becomes an event. "Add to calendar" under the reader line's ⋯ shows Calendar on
 * the item's day with a new event in the inspector: the item's words as its title, at its time, kept with Enter, and
 * linked to the email it came from (which opens the conversation in Mail again).
 */
import type { IncomingMessage } from "@terno/store";
import { sqlDb } from "../../backend-dev/src/server";
import { E2E_NOW } from "./constants";
import { axeBothModes, expect, fresh, scenario, test, type DevServerFixture } from "./fixtures";

test.use({ backendOptions: { network: true }, today: true });

const dev = { clientId: "setup", origin: "dev" as const };
const DAY = 86_400_000;

/** The school's mail and its item: sign the form, two hours from now */
async function seed(server: DevServerFixture): Promise<void> {
  const store = server.backend.store;
  const db = sqlDb(store);
  const acct = db.get<{ id: number; email: string }>("SELECT id, email FROM accounts ORDER BY id LIMIT 1")!;
  const m = { accountId: acct.id, providerMsgId: "trip", providerThreadId: "trip", rfcMessageId: "<trip@e2e.test>", inReplyTo: null, references: [], from: { name: "Maple School", email: "office@maple.test" }, to: [{ name: "", email: acct.email }], cc: [], bcc: [], subject: "Field trip form", date: E2E_NOW - 3_600_000, snippet: "Please sign the field trip form.", bodyText: "Please sign the field trip form by Sunday.", bodyHtml: null, bodyState: "full", listId: null, isRead: false, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, attachments: [], size: 900 } as unknown as IncomingMessage;
  await store.sync.ingest([m], { applyFilters: false, now: E2E_NOW, classifier: null });
  const row = db.get<{ id: number; thread_id: number }>("SELECT id, thread_id FROM messages WHERE provider_msg_id = 'trip'")!;
  await store.dated.marks.queueScan([row.id], E2E_NOW);
  const due = new Date(E2E_NOW + 2 * 3_600_000);
  const day = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, "0")}-${String(due.getDate()).padStart(2, "0")}`;
  await store.dated.finish({ messageId: row.id, threadId: row.thread_id, fromScan: true, rows: [{ kind: "respond", item: 0, text: "Sign the field trip form", quote: "sign the field trip form by Sunday", dueDay: day, dueAt: due.getTime(), timed: true, dated: true, actAt: E2E_NOW - DAY }], settled: [], now: E2E_NOW, model: "demo", provider: "fake", promptVersion: 1, clearGeneration: store.dated.clearGeneration() });
}

const FEED = '[data-testid="wm-feed"]';

test("Add to calendar on a dated item: Calendar on its day, a new event with its words and time, linked to its email", async ({ app: page, server }) => {
  await server.backend.server.invoke("settings.update", { ai: { provider: "fake", model: "demo" }, dated: { enabled: true }, followups: { enabled: true }, today: { finished: true }, calendarEnabled: true }, dev);
  await seed(server);
  // written past the backend: What matters reads it again (Calendar turned on above has read it once already)
  server.backend.today.changed();
  await fresh(page);
  await page.getByTestId("nav-today").click();
  const item = page.locator(`${FEED} [data-testid=wm-item]:not([data-history])`).filter({ hasText: "Sign the field trip form" });
  await expect(item).toBeVisible({ timeout: 15_000 });
  await item.getByTestId("wm-item-open").click();

  await scenario("under the reader line's ⋯", async () => {
    await page.getByTestId("thread-dated-more").click();
    const add = page.getByTestId("thread-dated-menu-calendar");
    await expect(add).toHaveText("Add to calendar");
    if (process.env.CALENDAR_SHOTS) {
      for (const mode of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: mode });
        await page.screenshot({ path: `${process.env.CALENDAR_SHOTS}/item-menu-${mode}.png` });
      }
      await page.emulateMedia({ colorScheme: "light" });
    }
    await axeBothModes(page, "[data-testid=thread-dated-menu]");
    await add.click();
  });

  await scenario("Calendar holds the new event: the item's words, at its time; Enter keeps it", async () => {
    await expect(page.getByTestId("calendar-surface")).toBeVisible();
    const title = page.getByTestId("calendar-title");
    await expect(title).toHaveValue("Sign the field trip form");
    await title.focus();
    await title.press("Enter");
    await expect(page.getByTestId("snack-message")).toHaveText("Added “Sign the field trip form”");
    const saved = (await server.backend.store.calendar.range(E2E_NOW, E2E_NOW + DAY)).filter((h) => h.title === "Sign the field trip form");
    expect(saved).toHaveLength(1);
    expect(saved[0]!.startMs).toBe(E2E_NOW + 2 * 3_600_000);
    expect(saved[0]!.endMs).toBe(E2E_NOW + 3 * 3_600_000);
  });

  await scenario("its email opens the conversation in Mail", async () => {
    await page.getByTestId("calendar-source").click();
    await expect(page.getByTestId("calendar-surface")).toHaveCount(0);
    await expect(page.getByTestId("reader")).toContainText("Field trip form");
  });
});
