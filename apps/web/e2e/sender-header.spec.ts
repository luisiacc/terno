/**
 * Plan 59: one sender header. In Lumen the card above the subject is the
 * header of a one-message conversation (who wrote it, to whom, when), so the
 * message shows no second one. Longer conversations have a header per message
 * and no card (plan 158: it said one of them twice); the other designs never had one.
 */
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { sqlDb, type DevServer } from "../../backend-dev/src/server";
import { E2E_NOW } from "./constants";
import { expect, ingestConversation, selectThread, test, fresh, scenario } from "./fixtures";

const reader = (page: Page) => page.getByTestId("reader");
const card = (page: Page) => page.getByTestId("sender-card");
const ownerEmail = (server: DevServer) => sqlDb(server.backend.store).get<{ email: string }>("SELECT email FROM accounts ORDER BY id LIMIT 1")!.email;
const YUKI = "yuki.gutierrez@acme.studio";
/** what ingestConversation dates a conversation's only message: 8:30 AM in the tests' Mexico City, the same day */
const ONLY = E2E_NOW - 3_600_000;

test.describe("Lumen's sender card", () => {
  test.use({ design: "lumen" });

  test("Lumen's sender card: one header, a right-click, your own, a reply draft, a longer one, attachments", async ({ app: page, server }) => {
    await scenario("a one-message conversation shows its header once: the card has To and the date, the message only its body", async () => {
      const id = await ingestConversation(server, { subject: "Propuesta de marca", count: 1, html: 1, now: E2E_NOW });
      await selectThread(page, id, 'subject:"Propuesta de marca"');
      await expect(card(page)).toContainText("Yuki Gutiérrez");
      await expect(card(page)).toContainText(YUKI);
      // names on the line; the address on hover
      await expect(card(page).getByTestId("recipients")).toHaveText("To: Luis Cordero");
      await card(page).getByTestId("recipients").hover();
      await expect(page.getByTestId("recipients-addresses")).toHaveText(`To:Luis Cordero <${ownerEmail(server)}>`);
      await page.mouse.move(0, 0);
      const date = card(page).getByTestId("message-date");
      await expect(date).toHaveAttribute("title", /Oct 22, 2026.*8:30\sAM/);
      await expect(date).toHaveAttribute("datetime", new Date(ONLY).toISOString());
      // read out in full; the short form is for the eye
      await expect(date.locator(".sr-only")).toHaveText((await date.getAttribute("title"))!);
      await expect(date.locator("[aria-hidden]")).toHaveText(/^8:30\sAM$/);
      // nothing said twice: one date, one address, no header on the message
      await expect(reader(page).getByTestId("message-date")).toHaveCount(1);
      await expect(reader(page).getByTestId("recipients")).toHaveCount(1);
      await expect(reader(page).getByText(YUKI, { exact: true })).toHaveCount(1);
      await expect(reader(page).getByTestId("message-toggle")).toHaveCount(0);
      await expect(reader(page).getByTestId("message")).toHaveAttribute("data-expanded", "true");
      await expect(reader(page).locator("iframe")).toHaveCount(1);
      expect((await new AxeBuilder({ page }).setLegacyMode().include("[data-testid=sender-card]").analyze()).violations).toEqual([]);
    });
    await scenario("a right-click on the card is a right-click on the message", async () => {
      await fresh(page);
      const id = await ingestConversation(server, { subject: "Cotización", count: 1, now: E2E_NOW });
      await selectThread(page, id, 'subject:"Cotización"');
      await card(page).getByTestId("recipients").click({ button: "right" });
      await expect(page.getByTestId("message-menu-print")).toBeVisible();
      await page.keyboard.press("Escape");
    });
    await scenario("a conversation you started shows you as the sender and who it went to", async () => {
      await fresh(page);
      const id = await ingestConversation(server, { subject: "Seguimiento enviado", count: 1, mineFirst: true, now: E2E_NOW });
      await selectThread(page, id, 'subject:"Seguimiento enviado"');
      await expect(card(page)).toContainText("Luis Cordero");
      await expect(card(page)).toContainText(ownerEmail(server));
      await expect(card(page).getByTestId("recipients")).toHaveText("To: Yuki Gutiérrez");
      await expect(reader(page).getByTestId("message-toggle")).toHaveCount(0);
    });
    await scenario("a reply draft leaves the card alone; a second message brings back a header per message without reloading the first", async () => {
      await fresh(page);
      const id = await ingestConversation(server, { subject: "Fechas del rodaje", count: 1, html: 1, now: E2E_NOW });
      await selectThread(page, id, 'subject:"Fechas del rodaje"');
      await page.keyboard.press("r");
      await expect(page.getByTestId("compose-body")).toBeFocused();
      await expect(card(page).getByTestId("message-date")).toHaveCount(1);
      await expect(reader(page).getByTestId("message-toggle")).toHaveCount(0);
      await page.evaluate(() => ((window as unknown as { __frame: Element | null }).__frame = document.querySelector("[data-testid=reader] [data-testid=message] iframe")));

      await ingestConversation(server, { subject: "Fechas del rodaje", count: 2, html: 1, unread: 1, now: E2E_NOW });
      server.backend.notifyChanged([id]);
      const messages = reader(page).getByTestId("message");
      await expect(messages).toHaveCount(2);
      // the card goes: each message has its own header now
      await expect(card(page)).toHaveCount(0);
      for (const i of [0, 1]) await expect(messages.nth(i).getByTestId("message-toggle")).toHaveAttribute("aria-expanded", "true");
      // the first message's body (and its frame) stayed where it was, and so did the caret
      expect(await page.evaluate(() => (window as unknown as { __frame: Element | null }).__frame?.isConnected)).toBe(true);
      await expect(page.getByTestId("compose-body")).toBeFocused();
    });
    await scenario("in a longer conversation there's no card, and each open message says who wrote it, address too", async () => {
      await fresh(page);
      const id = await ingestConversation(server, { subject: "Plan de medios", count: 3, cc: [{ name: "Ana Torres", email: "ana.torres@acme.studio" }], now: E2E_NOW });
      await selectThread(page, id, 'subject:"Plan de medios"');
      const messages = reader(page).getByTestId("message");
      await messages.nth(1).getByTestId("message-toggle").click();
      for (const i of [0, 1, 2]) await expect(messages.nth(i).getByTestId("message-toggle")).toBeVisible();
      await expect(card(page)).toHaveCount(0);
      await expect(messages.nth(2).getByText(YUKI, { exact: true })).toHaveCount(1);
      await expect(messages.nth(1).getByText(ownerEmail(server), { exact: true })).toHaveCount(1);
      // several people: everyone's address on hover; a click in it leaves the message open
      await messages.nth(1).getByTestId("recipients").hover();
      const addresses = page.getByTestId("recipients-addresses");
      await expect(addresses).toContainText(`Yuki Gutiérrez <${YUKI}>`);
      await expect(addresses).toContainText("Ana Torres <ana.torres@acme.studio>");
      await addresses.click();
      await expect(messages.nth(1).getByTestId("message-toggle")).toHaveAttribute("aria-expanded", "true");
      // the ⋯ says whom it's between, address included, above its words
      await messages.nth(2).hover();
      await messages.nth(2).getByTestId("message-more").click();
      const menu = page.getByTestId("message-actions-menu");
      await expect(menu).toHaveAttribute("aria-label", `Yuki Gutiérrez <${YUKI}>`);
      await expect(menu.getByTestId("person-menu-who")).toContainText("Yuki Gutiérrez");
      await expect(menu.getByTestId("person-menu-address")).toHaveText(YUKI);
      await page.keyboard.press("Escape");
    });
    await scenario("a one-message conversation with attachments keeps them under the body", async () => {
      await fresh(page);
      const row = sqlDb(server.backend.store).get<{ thread_id: number; subject: string }>(
        "SELECT m.thread_id, m.subject FROM messages m JOIN attachments a ON a.message_id = m.id JOIN threads t ON t.id = m.thread_id WHERE t.in_inbox = 1 AND m.subject NOT GLOB '*[^A-Za-z ]*' AND (SELECT count(*) FROM messages x WHERE x.thread_id = m.thread_id) = 1 ORDER BY m.date DESC LIMIT 1",
      )!;
      await selectThread(page, row.thread_id, `subject:"${row.subject}"`);
      await expect(card(page).getByTestId("message-date")).toHaveCount(1);
      await expect(reader(page).getByTestId("message").getByTestId("attachment").first()).toBeVisible();
    });
  });

});

test("a one-message conversation has one header in every design", { tag: "@variant" }, async ({ app: page, server, design }) => {
  const id = await ingestConversation(server, { subject: "Una sola nota", count: 1, now: E2E_NOW });
  await selectThread(page, id, 'subject:"Una sola nota"');
  await expect(reader(page).getByTestId("message-date")).toHaveCount(design === "lumen" ? 1 : 0);
  // the only message opens nothing: a header, not a button (plan 158)
  await expect(reader(page).getByTestId("message-toggle")).toHaveCount(0);
  await expect(reader(page).getByTestId("message-header")).toHaveCount(design === "lumen" ? 0 : 1);
  await expect(reader(page).getByTestId("recipients")).toHaveCount(1);
});
