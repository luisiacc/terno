/**
 * Plan 446 in the page, on the offline fake model: a sentence in Ask becomes a filled draft, a question back when code
 * can't decide alone, or a reminder with Undo. Nothing here reaches a real provider.
 */
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import type { IncomingMessage } from "@terno/store";
import { E2E_NOW } from "./constants";
import { expect, fresh, focusList, test, type DevServerFixture } from "./fixtures";

const dev = { clientId: "setup", origin: "dev" as const };
const SHOTS = process.env.ASK_TASK_SHOTS;
const snackWith = (page: Page, text: string | RegExp) => page.locator("[data-testid=snack]").filter({ hasText: text });

let unique = 0;
function message(accountId: number, o: { from: { name: string; email: string }; to: { name: string; email: string }; subject: string; body: string; at: number; mine?: boolean; replyTo?: { name: string; email: string }[] }): IncomingMessage {
  const key = `ask-task-${++unique}`;
  return {
    accountId, providerMsgId: key, providerThreadId: `thread-${key}`, rfcMessageId: `<${key}@ask-task.test>`, inReplyTo: null, references: [],
    from: o.from, to: [o.to], cc: [], bcc: [], subject: o.subject, date: o.at, snippet: o.body.slice(0, 80), bodyText: o.body, bodyHtml: null, bodyState: "full", listId: null,
    isRead: true, isStarred: false, inInbox: !o.mine, isSent: !!o.mine, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 800,
    ...(o.replyTo ? { replyTo: o.replyTo } : {}),
  };
}

/** Sam Esterin at two addresses (the owner's typo case), Ana with a contract, all on the first account. */
async function seed(page: Page, server: DevServerFixture) {
  const { accounts } = (await server.backend.server.invoke("app.bootstrap", {}, dev)) as { accounts: { id: number; email: string }[] };
  const a = accounts[0]!;
  const me = { name: "Luis Cordero", email: a.email };
  await server.backend.store.sync.ingest(
    [
      message(a.id, { from: me, to: { name: "Sam Esterin", email: "sam@northbridge.example" }, subject: "Kickoff", body: "Good to meet you today.", at: E2E_NOW - 5 * 86_400_000, mine: true }),
      message(a.id, { from: me, to: { name: "Sam Esterin", email: "sam.esterin@home.example" }, subject: "Weekend", body: "See you Saturday.", at: E2E_NOW - 4 * 86_400_000, mine: true }),
      message(a.id, { from: { name: "Ana Ruiz", email: "ana@ruiz.example" }, to: me, subject: "Lease contract", body: "Here is the lease contract for you to sign.", at: E2E_NOW - 3_600_000 }),
      message(a.id, { from: { name: "Carla Vega", email: "carla@venue.example" }, to: me, subject: "Venue quote", body: "Our venue quote for the offsite.", at: E2E_NOW - 7_200_000, replyTo: [{ name: "Bookings", email: "bookings@venue.example" }, { name: "Billing", email: "billing@venue.example" }] }),
    ],
    { applyFilters: false, now: E2E_NOW, classifier: null },
  );
  await server.backend.server.invoke("settings.update", { ai: { provider: "fake", model: "demo" } }, dev);
  await fresh(page);
}

async function ask(page: Page, text: string) {
  await focusList(page);
  await page.keyboard.press("ControlOrMeta+Shift+k");
  await expect(page.getByTestId("palette-input")).toBeFocused();
  await page.getByTestId("palette-input").fill(text);
  await page.keyboard.press("Enter");
}

test.describe("Ask does tasks (plan 446)", () => {
  test("a choice's box narrows its rows, a typed address is a row, the row chosen survives closing, other words ask only as a row of their own (ask446-r03)", async ({ app: page, server }) => {
    await seed(page, server);
    await ask(page, "write a draft for an email for sam estrein saying we will give him an update this week");
    const options = page.getByTestId("ask-choice-option");
    await expect(options).toHaveCount(2);
    const box = page.getByTestId("ask-follow-up");
    await expect(box).toBeFocused();
    const selected = page.locator("[cmdk-item][data-selected=true]");
    // the box narrows: the first row left is the one Return takes
    await box.pressSequentially("home");
    await expect(options).toHaveCount(1);
    await expect(selected).toContainText("sam.esterin@home.example");
    await expect(page.getByTestId("ask-hints")).toContainText("Choose");
    // words that fit no row: no rows, and asking something else is a row of its own, said as such
    await box.fill("");
    await box.pressSequentially("lunch plans");
    await expect(options).toHaveCount(0);
    await expect(page.getByTestId("ask-choice-none")).toContainText("Type their full address");
    await expect(selected).toHaveAttribute("data-testid", "ask-choice-ask");
    // the row the arrows chose is the one back when Ask opens again
    await box.fill("");
    await expect(options).toHaveCount(2);
    await expect(selected).toContainText("sam.esterin@home.example");
    await page.keyboard.press("ArrowDown");
    await expect(selected).toContainText("sam@northbridge.example");
    // and the words typed, with the row they left chosen (Codex review: a request with no conversation lost them)
    await box.pressSequentially("sam");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // the sidebar says what waits in Ask, in a few words in its row's place; its name starts with them (Codex review)
    await expect(page.getByTestId("ask-waiting-dot")).toBeVisible();
    await expect(page.getByTestId("open-ask-label")).toHaveText("Needs your choice");
    await expect(page.getByTestId("open-ask")).toHaveAccessibleName("Needs your choice, in Ask your mail");
    await page.keyboard.press("ControlOrMeta+Shift+k");
    await expect(box).toBeFocused();
    await expect(box).toHaveValue("sam");
    await expect(selected).toContainText("sam@northbridge.example");
    await box.fill("");
    await expect(selected).toContainText("sam@northbridge.example");
    // Codex review: words that leave out the row chosen choose the first left (Return did nothing), and the box names
    // the row chosen as its active one, on opening and after the words
    await expect(box).toHaveAttribute("aria-activedescendant", (await selected.getAttribute("id"))!);
    await box.pressSequentially("home");
    await expect(options).toHaveCount(1);
    await expect(selected).toContainText("sam.esterin@home.example");
    await expect(box).toHaveAttribute("aria-activedescendant", (await selected.getAttribute("id"))!);
    await box.fill("");
    // a full address is its own row, first, and Return writes to it
    await box.pressSequentially("sam@elsewhere.example");
    await expect(selected).toHaveAttribute("data-testid", "ask-choice-address");
    await expect(page.getByTestId("ask-hints")).toContainText("Use address");
    await page.keyboard.press("Enter");
    // whom it's for stays above the next question: which account, the row Return takes chosen
    await expect(page.getByTestId("ask-choice")).toHaveAttribute("data-kind", "from");
    await expect(page.getByTestId("ask-picked")).toHaveText(["To sam@elsewhere.example"]);
    await expect(box).toHaveValue("");
    await expect(selected).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect.poll(async () => JSON.stringify(await server.backend.store.drafts.list())).toContain("sam@elsewhere.example");
    // r04: what Ask settled is said as the draft opens: the address, and the account
    await expect(snackWith(page, /^Draft to sam@elsewhere\.example, from /)).toBeVisible();
    await page.getByTestId("compose-discard").first().click();

    // r04: nobody found: the box takes their address, as a row Return takes (it asked it as a new question)
    await ask(page, "write to Sam Esterin and Ana Ruiz saying the flat is booked");
    await expect(page.getByTestId("ask-choice-lead")).toContainText("Type their address below");
    await expect(box).toHaveAttribute("placeholder", "Type a name or an address…");
    await expect(page.getByTestId("ask-hints")).not.toContainText("Choose");
    await box.pressSequentially("both@flat.example");
    await expect(selected).toHaveAttribute("data-testid", "ask-choice-address");
  });


  test("a typo asks which Sam, the pick opens a filled draft; a reminder is set with Undo; a reply opens on the email found", async ({ app: page, server }) => {
    await seed(page, server);

    // the owner's sentence, typo and all: both of Sam Esterin's addresses are offered, never picked
    await ask(page, "write a draft for an email for sam estrein saying we will give him an update this week");
    const choice = page.getByTestId("ask-choice");
    await expect(choice).toBeVisible();
    await expect(choice).toHaveAttribute("data-kind", "person");
    await expect(page.getByTestId("ask-choice-lead")).toHaveText("I couldn’t find sam estrein. Did you mean:");
    const options = page.getByTestId("ask-choice-option");
    await expect(options).toHaveCount(2);
    await expect(options.filter({ hasText: "sam@northbridge.example" })).toHaveCount(1);
    await expect(options.filter({ hasText: "sam.esterin@home.example" })).toHaveCount(1);
    const axe = await new AxeBuilder({ page }).include("[role=dialog]").analyze();
    expect(axe.violations).toEqual([]);
    if (SHOTS) {
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.getByRole("dialog").screenshot({ path: `${SHOTS}/choice-${scheme}.png` });
      }
      await page.emulateMedia({ colorScheme: "light" });
    }
    await options.filter({ hasText: "sam@northbridge.example" }).click();
    // Ask closes, and a new message to that address opens, written from the user's words
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect.poll(async () => JSON.stringify(await server.backend.store.drafts.list())).toContain("sam@northbridge.example");
    await expect(page.getByTestId("compose-body").first()).toContainText("we will give him an update this week");
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/draft-light.png` });
    await page.getByTestId("compose-discard").first().click();
    await expect.poll(async () => (await server.backend.store.drafts.list()).length).toBe(0);

    // a clear time on one clear email: set at once, the usual snack and Undo
    await ask(page, "remind me tomorrow at 10 about the lease contract");
    // the snack says which email, as nothing else on screen does
    await expect(snackWith(page, "I'll remind you about “Lease contract” from Ana Ruiz tomorrow at 10:00 AM")).toBeVisible();
    await expect.poll(async () => (await server.backend.store.reminders.list()).length).toBe(1);
    await page.getByTestId("snack-action").click();
    await expect.poll(async () => (await server.backend.store.reminders.list()).length).toBe(0);

    // a reply: the email the search found from the person named, answered in its own conversation
    await ask(page, "reply to Ana's email about the lease contract saying I'll sign it Monday");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect.poll(async () => (await server.backend.store.drafts.list()).length).toBe(1);
    await expect.poll(async () => JSON.stringify(await server.backend.store.drafts.list())).toContain("ana@ruiz.example");
    await expect(page.getByTestId("compose-body").first()).toContainText("I'll sign it Monday");
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/reply-light.png` });
    await page.getByTestId("compose-discard").first().click();
    await expect.poll(async () => (await server.backend.store.drafts.list()).length).toBe(0);

    // a reply that would go elsewhere (Reply-To) opens for the user to look at, and nothing is written in it
    await ask(page, "reply to Carla's email about the venue quote saying we accept");
    await expect(snackWith(page, "Replies to this email go to")).toBeVisible();
    await expect(page.getByTestId("recipient-chip")).toHaveText(["Bookings", "Billing"]);
    await expect(page.getByTestId("compose-body").first()).not.toContainText("we accept");
  });
});
