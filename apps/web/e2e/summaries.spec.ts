/**
 * Plan 132 in the page, on the offline fake model or a stub on this machine: nothing here reaches a real provider.
 * New mail comes through a real sync pass; old mail is summarized by hand.
 */
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import type { SettingsPatch } from "@terno/core/rpc";
import type { IncomingMessage } from "@terno/store";
import { E2E_NOW } from "./constants";
import { expect, ingestConversation, navTo, openRow, rows, test, type DevServerFixture, fresh, scenario } from "./fixtures";
import { englishLeaks } from "./i18n-leaks";
import { answerFor } from "../../../scripts/ui-rating/model-stub.mjs";
import { startOllamaStub } from "./ollama-stub";

/** plan 181 (Codex review): what the AI card's fill computes to here, in this mode: the same mix, painted on a probe */
const aiFill = (page: Page, mode: "light" | "dark") =>
  page.evaluate((m) => {
    const probe = document.createElement("div");
    probe.style.backgroundColor = m === "light" ? "color-mix(in oklab, var(--tint) 65%, transparent)" : "color-mix(in oklab, var(--primary) 5%, transparent)";
    document.body.append(probe);
    const fill = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return fill;
  }, mode);


test.use({ backendOptions: { network: true } });

const dev = { clientId: "setup", origin: "dev" as const };
const LONG =
  "Ana can't make the 12th and proposes the 19th instead. She needs the signed contract before then, because the bank closes the file that week. " +
  "Please send the signed contract by Friday, so that legal has time to read it again and the notary can keep the morning free. " +
  "Can you confirm the 19 March works for you? The rest of the team has already said yes, and nothing else in the plan moves with this change.";

function incoming(accountId: number, subject: string, over: Partial<IncomingMessage> = {}): IncomingMessage {
  const key = subject.replace(/\W/g, "");
  return {
    accountId, providerMsgId: `summary-${key}`, providerThreadId: null, rfcMessageId: `${key}@summary.test`, inReplyTo: null, references: [],
    from: { name: "Ana Pérez", email: "ana@studio.example" }, to: [{ name: "Me", email: "me@example.com" }], cc: [], bcc: [],
    subject, date: E2E_NOW - 60_000, snippet: LONG.slice(0, 80), bodyText: LONG, bodyHtml: null, bodyState: "full", listId: null,
    isRead: false, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 500, gmailLabels: ["INBOX", "UNREAD"],
    ...over,
  };
}

async function firstAccount(server: DevServerFixture): Promise<number> {
  const { accounts } = (await server.backend.server.invoke("app.bootstrap", {}, dev)) as { accounts: { id: number }[] };
  return accounts[0]!.id;
}

/** The app again, with what the setup just saved. */
async function settingUp(page: Page, server: DevServerFixture, patch: SettingsPatch) {
  await server.backend.server.invoke("settings.update", patch, dev);
  await page.reload();
  await page.locator("[data-ready]").waitFor();
  await rows(page).first().waitFor();
}

/** New mail, through a real sync pass of the demo provider. */
async function deliver(page: Page, server: DevServerFixture, m: IncomingMessage) {
  server.net.incoming.push(m);
  await server.backend.syncAccount(m.accountId);
  await expect(page.getByTestId("thread-row").filter({ hasText: m.subject }).first()).toBeVisible();
}

async function openSubject(page: Page, subject: string) {
  await page.getByTestId("thread-row").filter({ hasText: subject }).first().dispatchEvent("mousedown");
  await expect(page.getByTestId("reader-subject")).toHaveText(subject);
}


test.describe("summaries (plan 132)", () => {
  test("on with AI, new mail gets a summary between the header and the conversation; old mail has none; axe-clean in both modes", { tag: "@variant" }, async ({ app: page, server }) => {
    const accountId = await firstAccount(server);
    await settingUp(page, server, { ai: { provider: "fake" } });

    await page.getByTestId("open-settings").click();
    await page.getByTestId("tab-ai").click();
    const group = page.getByTestId("ai-summaries");
    await group.scrollIntoViewIfNeeded();
    await expect(group).toContainText("Summarize new mail");
    await expect(group).toContainText("Sends the text of each new conversation to Offline demo as it arrives.");
    // plan 157: on with AI, with no click
    await expect(page.getByTestId("ai-summaries-switch")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("ai-drafting-sent-mail")).toHaveAttribute("aria-checked", "true");
    expect((await new AxeBuilder({ page }).setLegacyMode().include("[data-testid=ai-summaries]").include("[data-testid=ai-use]").analyze()).violations).toEqual([]);
    await page.keyboard.press("Escape");

    // what was here before it went on has no summary and sends nothing
    const old = (await rows(page).first().getAttribute("data-thread-id"))!;
    await openRow(page, 0);
    await page.waitForTimeout(100);
    await expect(page.getByTestId("summary-block")).toHaveCount(0);
    expect(await server.backend.store.aiSummaries.get(Number(old))).toBeNull();
    // with no card, the divider ends the header
    expect(await page.getByTestId("conversation").evaluate((el) => getComputedStyle(el).borderTopWidth)).not.toBe("0px");

    await deliver(page, server, incoming(accountId, "The contract, new date"));
    await openSubject(page, "The contract, new date");
    const block = page.getByTestId("summary-block");
    await expect(block).toBeVisible();
    await expect(block).toHaveAttribute("data-state", "ready");
    await expect(page.getByTestId("summary-text")).toContainText("Ana can't make the 12th and proposes the 19th instead.");
    // plan 162 (after ai162-r02): the summary reads at the mail's measure (it ran 100 to 110 characters a line), in a card that keeps the pane's width
    const measure = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--read-max").trim());
    expect(measure).not.toBe("");
    expect(await page.getByTestId("summary-text").evaluate((e) => getComputedStyle(e).maxWidth)).not.toBe("none");
    // plan 476: no kind shown before the words; it's still said ("To do: …"), to a screen reader only
    await expect(page.getByTestId("summary-item-kind").first()).toHaveText("To do: ");
    await expect(page.getByTestId("summary-item-kind").first()).toHaveClass(/sr-only/);
    await expect(page.getByTestId("summary-item").first()).toContainText("Please send the signed contract by Friday");
    // plan 161, pass 2: a conversation of one message is that message, on screen: the item is its words, with nowhere to go
    await expect(page.getByTestId("summary-item-open")).toHaveCount(0);
    expect(await page.getByTestId("summary-item").first().evaluate((el) => el.tagName)).toBe("LI");
    // pass 3: an Action is answered with the ordinary reply, said so: Reply, which opens it as R does. Plan 476: the
    // to-do and the question are both answered by it, so it's said once, after the list, at the words' edge
    await expect(page.getByTestId("summary-items")).toHaveAttribute("data-listed", "true");
    await expect(page.getByTestId("summary-item").first().locator("button")).toHaveCount(0);
    await expect(page.getByTestId("summary-reply")).toHaveCount(1);
    await expect(page.getByTestId("summary-reply")).toHaveAccessibleName("Reply");
    // (code review 12) as drawn: a disc beside each row, hung outside the words' edge, which is the paragraph's; Reply's glyph
    // on that edge
    expect(await page.getByTestId("summary-items").evaluate((el) => getComputedStyle(el).listStyleType)).toBe("disc");
    const edgeX = (await page.getByTestId("summary-text").boundingBox())!.x;
    for (const words of await page.getByTestId("summary-item-text").all()) expect(Math.abs((await words.boundingBox())!.x - edgeX)).toBeLessThanOrEqual(1);
    expect(Math.abs((await page.getByTestId("summary-reply").locator("svg").boundingBox())!.x - edgeX)).toBeLessThanOrEqual(1);

    // it stands above the conversation
    const blockBox = (await block.boundingBox())!;
    const messageBox = (await page.getByTestId("message").first().boundingBox())!;
    expect(blockBox.y + blockBox.height).toBeLessThanOrEqual(messageBox.y + 1);

    // the owner (2026-12-13): no "Written with AI" on the card
    await expect(block).not.toContainText("Written with AI");
    // and Copy, the one Copy every AI surface has, 28 px: Copied in place, then Copy again
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    expect((await page.getByTestId("summary-copy").boundingBox())!.height).toBeGreaterThanOrEqual(28);
    await page.getByTestId("summary-copy").click();
    await expect(page.getByTestId("summary-copy")).toHaveAttribute("data-copied", "true");
    await expect(page.getByTestId("summary-copy-status")).toHaveText("Copied");
    await expect(page.getByTestId("summary-copy")).not.toHaveAttribute("data-copied", "true");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/Ana can't make the 12th[\s\S]*\nTo do: Please send the signed contract by Friday/);

    expect((await new AxeBuilder({ page }).setLegacyMode().include("[data-testid=summary-block]").analyze()).violations).toEqual([]);
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    expect((await new AxeBuilder({ page }).setLegacyMode().include("[data-testid=summary-block]").analyze()).violations).toEqual([]);
    await page.emulateMedia({ colorScheme: "light" });

    // the disclosure: closed stays closed, across a reload, and opens again
    await page.getByTestId("summary-toggle").click();
    await expect(page.getByTestId("summary-text")).toHaveCount(0);
    await page.mouse.move(0, 0);
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await openSubject(page, "The contract, new date");
    await expect(page.getByTestId("summary-toggle")).toHaveAttribute("aria-expanded", "false");
    await page.getByTestId("summary-toggle").click();
    await expect(page.getByTestId("summary-text")).toBeVisible();

    // plan 478 (Codex's code review 12): a digest's lines, drawn, keep the edge the rows' words keep, a disc hung outside it
    const threadId = Number(await page.getByTestId("thread-row").filter({ hasText: "The contract, new date" }).first().getAttribute("data-thread-id"));
    const { store } = server.backend;
    const sources = (await store.aiSummaries.sources(threadId))!;
    const messageId = sources.messages.at(-1)!.id;
    await store.aiSummaries.clear();
    const digest = { summary: "The ferry adds a crossing.\nThe library reopens.\nThe market moves.", items: [{ kind: "action", text: "Send the signed contract", messageId }, { kind: "question", text: "Can you confirm the 19th?", messageId }] };
    await store.aiSummaries.finish({ threadId, stamp: sources.stamp, expectThrough: null, now: Date.now(), clearGeneration: store.aiSummaries.clearGeneration(), contentHash: "digest", promptVersion: 12, language: "en", model: "demo", provider: "fake", endpoint: null, bodyJson: JSON.stringify(digest) });
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await openSubject(page, "The contract, new date");
    const lines = page.getByTestId("summary-text").locator("li");
    await expect(lines).toHaveCount(3);
    expect(await page.getByTestId("summary-text").evaluate((el) => getComputedStyle(el).listStyleType)).toBe("disc");
    // where the words start, not their boxes: a padding or a marker moved inside shifts the words and not the box (re-check 8)
    const wordsX = (el: Element) => { const range = document.createRange(); range.selectNodeContents(el); return range.getClientRects()[0]!.x; };
    const rowX = await page.getByTestId("summary-item-text").first().locator("> span").nth(1).evaluate(wordsX);
    for (const line of await lines.all()) expect(Math.abs((await line.evaluate(wordsX)) - rowX)).toBeLessThanOrEqual(1);

    // plan 161, pass 3: three AI marks, three names, each with its key where it has one
    await expect(page.getByTestId("action-summarize")).toHaveAccessibleName("Summarize this conversation");
    await expect(page.getByTestId("quick-ai")).toHaveAccessibleName("Reply with AI");
    // plan 162 (after ai162-r03): the item's Reply is the ordinary reply, as R is: nothing in ⌘J (on real models a question
    // item is their question, and Write drafted a reply with no stance from it)
    await page.getByTestId("summary-reply").click();
    await expect(page.getByTestId("composer")).toHaveAttribute("data-mode", "reply");
    await expect(page.getByTestId("compose-body")).toBeFocused();
    await expect(page.getByTestId("ai-row")).toHaveCount(0);
    // plan 163: over an empty reply, the AI mark is named for what ⌘J does there
    await expect(page.getByTestId("compose-ai")).toHaveAccessibleName("Draft a reply with AI");
    await page.getByTestId("compose-ai").hover();
    await expect(page.locator("[data-slot=tooltip-content][data-open]")).toContainText("with AI");
    await expect(page.locator("[data-slot=tooltip-content][data-open]")).toContainText(/⌘\s*J/);
  });

  test("plan 279: what's new since you read opens first, swaps in place with the whole conversation, and asks by hand from what the showing drew unread", { tag: "@design" }, async ({ app: page, server }, testInfo) => {
    const accountId = await firstAccount(server);
    await settingUp(page, server, { ai: { provider: "fake" } });
    // a conversation already here (no automatic summary): read, then a reply that moves the date, unread
    const thread = { providerThreadId: "since-thread" };
    await server.backend.store.sync.ingest(
      [
        incoming(accountId, "The signing", { ...thread, providerMsgId: "since-1", rfcMessageId: "since-1@summary.test", isRead: true, gmailLabels: ["INBOX"], date: E2E_NOW - 3 * 86_400_000, bodyText: "Can we sign the contract on the 12th at the notary? Please bring the deposit and both IDs." }),
        incoming(accountId, "Re: The signing", { ...thread, providerMsgId: "since-2", rfcMessageId: "since-2@summary.test", inReplyTo: "<since-1@summary.test>", references: ["<since-1@summary.test>"], date: E2E_NOW - 60_000, bodyText: "The 12th doesn't work after all. We sign on the 19th instead, same place and time." }),
      ],
      { applyFilters: false, now: E2E_NOW, classifier: null },
    );
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await openSubject(page, "The signing");
    // the dwell reads what's shown (plan 225) before anyone asks: the request still starts at what was drawn unread
    // (the backend's word, not a dot: an unread message drawn open shows none: Codex code review 10)
    await expect.poll(async () => (await server.backend.store.debug.snapshot()).messages.find((m) => m.providerMsgId === "since-2")?.isRead).toBe(true);
    await page.getByTestId("action-summarize").click();
    const block = page.getByTestId("summary-block");
    await expect(block).toHaveAttribute("data-state", "ready");

    const text = page.getByTestId("summary-text");
    const view = page.getByTestId("summary-view");
    await expect(text).toHaveAttribute("data-view", "since");
    await expect(text).toHaveText("New: The 12th doesn't work after all.");
    await expect(page.getByTestId("summary-view-since")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("summary-view-since")).toHaveText(/^Since /);
    await expect(view).toHaveAccessibleName("Summary of");

    // on the paragraph's edge, inside the card; the card keeps its edges whichever view
    const card = (await block.boundingBox())!;
    expect((await view.boundingBox())!.x).toBe((await text.boundingBox())!.x);
    const rowsBefore = await page.getByTestId("summary-item").allTextContents();
    await page.getByTestId("summary-view-whole").click();
    await expect(text).toHaveAttribute("data-view", "whole");
    await expect(text).not.toHaveText("New: The 12th doesn't work after all.");
    const after = (await block.boundingBox())!;
    expect([after.x, after.width]).toEqual([card.x, card.width]);
    // the rows are the whole conversation's in both views, and don't move
    expect(await page.getByTestId("summary-item").allTextContents()).toEqual(rowsBefore);
    // by keyboard too
    await page.getByTestId("summary-view-whole").focus();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Space");
    await expect(text).toHaveAttribute("data-view", "since");

    for (const mode of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: mode });
      await page.waitForFunction((dark) => document.documentElement.classList.contains("dark") === dark, mode === "dark");
      expect((await new AxeBuilder({ page }).setLegacyMode().include("[data-summary-card]").analyze()).violations, mode).toEqual([]);
      await block.screenshot({ path: testInfo.outputPath(`since-${mode}.png`) });
    }
    await page.emulateMedia({ colorScheme: "light" });

    // the minimum window: the control stays inside the card
    await page.setViewportSize({ width: 980, height: 600 });
    const narrow = (await block.boundingBox())!;
    const control = (await view.boundingBox())!;
    expect(control.x + control.width).toBeLessThanOrEqual(narrow.x + narrow.width);
    await block.screenshot({ path: testInfo.outputPath("since-narrow.png") });
  });

  test("plan 148: a card in every design, its edges on the column and its text inset; nothing spills out of it", { tag: "@design" }, async ({ app: page, server }) => {
    const accountId = await firstAccount(server);
    await settingUp(page, server, { ai: { provider: "fake" } });
    const unbroken = `https://example.test/${"alongpath".repeat(40)}`;
    await deliver(page, server, incoming(accountId, "A card", { bodyText: `The file moved to ${unbroken} last night. It still opens. Please read ${unbroken} today.` }));
    await openSubject(page, "A card");
    await page.getByTestId("action-summarize").click();
    const block = page.getByTestId("summary-block");
    await expect(block).toHaveAttribute("data-state", "ready");
    await expect(page.getByTestId("summary-text")).toContainText("alongpath");

    // plan 181 (the owner's "Whisper"): never just more of the mail's own page, and no ring: a breath of fill, Settings' tint
    // at 65% in light, the accent's 5% wash in dark (their floors are contrast.test.ts's), in every design
    for (const mode of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: mode });
      await page.waitForFunction((dark) => document.documentElement.classList.contains("dark") === dark, mode === "dark");
      const surface = await block.evaluate((el) => { const s = getComputedStyle(el); return { fill: s.backgroundColor, ring: s.boxShadow, border: s.borderTopWidth }; });
      expect(surface.fill, mode).toBe(await aiFill(page, mode));
      expect(surface.fill, mode).toMatch(mode === "light" ? /\/ 0\.65\)$/ : /\/ 0\.05\)$/);
      expect(surface.ring, mode).toBe("none");
      expect(surface.border, mode).toBe("0px");
    }
    await page.emulateMedia({ colorScheme: "light" });

    // on the column: the subject's line and the conversation's ends. The label's icon and the text share the inset
    const box = (await block.boundingBox())!;
    const message = (await page.getByTestId("message").first().boundingBox())!;
    expect(box.x).toBe((await page.getByTestId("reader-subject").boundingBox())!.x);
    expect(box.x).toBe(message.x);
    expect(box.width).toBe(message.width);
    // the owner: no divider between the card and the first message, the card's edge already ends what's above
    expect(await page.getByTestId("conversation").evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("0px");
    const inset = (await page.getByTestId("summary-text").boundingBox())!.x - box.x;
    expect(inset).toBeGreaterThanOrEqual(12);
    // plan 181 (the owner, 2026-11-11): no mark: the title starts the card, on the text's inset, with only its chevron after it
    const title = page.getByTestId("summary-toggle").getByText("Summary", { exact: true });
    expect((await title.boundingBox())!.x - box.x).toBe(inset);
    expect(await page.getByTestId("summary-toggle").evaluate((el) => el.firstElementChild?.textContent)).toBe("Summary");
    expect(await page.getByTestId("summary-toggle").locator("svg").count()).toBe(1);

    // the minimum window: a long link wraps, inside the card
    await page.setViewportSize({ width: 980, height: 600 });
    for (const text of [page.getByTestId("summary-text"), page.getByTestId("summary-item-text").first()]) {
      const fits = await text.evaluate((el) => el.scrollWidth <= el.clientWidth);
      expect(fits).toBe(true);
      const right = (await text.boundingBox())!;
      const card = (await block.boundingBox())!;
      expect(right.x + right.width).toBeLessThanOrEqual(card.x + card.width);
    }

    // plan 162 (after ai162-r01): one left edge in the card: the item starts where the paragraph does
    for (const width of [1100, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const item = page.getByTestId("summary-item-text").first();
      if (!(await item.count())) break;
      expect(Math.abs((await item.boundingBox())!.x - (await page.getByTestId("summary-text").boundingBox())!.x)).toBeLessThanOrEqual(1);
    }
    // plan 162 (after ai162-r05): an item's controls end its own line when they fit (a line of their own under every item
    // took half the reader at 1100), and wrap under its words, at their edge, when they don't; Reply leads them in the ink
    for (const width of [980, 1100, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const controls = page.getByTestId("summary-item-controls").first();
      if (!(await controls.count())) break;
      const words = (await page.getByTestId("summary-item-text").first().boundingBox())!;
      const row = (await controls.boundingBox())!;
      const inline = row.y < words.y + words.height - 1;
      if (inline) expect(row.x).toBeGreaterThanOrEqual(words.x + words.width);
      else {
        expect(row.y).toBeGreaterThanOrEqual(words.y + words.height - 1);
        expect(Math.abs(row.x - words.x)).toBeLessThanOrEqual(1);
        // its glyph on the words' edge, its shape reaching past it
        const reply = page.getByTestId("summary-item-reply").first();
        if (await reply.count()) expect(Math.abs((await reply.boundingBox())!.x + 8 - words.x)).toBeLessThanOrEqual(1);
      }
    }
    // a short item at a wide window: its controls on its own line's end, not under it
    await page.setViewportSize({ width: 1440, height: 900 });
    const short = page.getByTestId("summary-item-text").first();
    if (await short.count()) {
      await short.evaluate((el) => { el.querySelector("span.font-medium")!.textContent = "Short?"; });
      const words = (await short.boundingBox())!;
      const row = (await page.getByTestId("summary-item-controls").first().boundingBox())!;
      expect(Math.abs(row.y + row.height / 2 - (words.y + words.height / 2))).toBeLessThanOrEqual(4);
    }
    // every button keeps a 1 px border; a quiet one's is clear
    const edge = (testId: string) => page.getByTestId(testId).first().evaluate((el) => getComputedStyle(el).borderTopColor);
    // plan 162 (after ai162-r04): Reply is quiet too, told apart by its ink (two bordered Replies outweighed the summary)
    for (const reply of ["summary-item-reply", "summary-reply"]) {
      if (!(await page.getByTestId(reply).count())) continue;
      expect(await edge(reply)).toBe("rgba(0, 0, 0, 0)");
      const color = (testId: string) => page.getByTestId(testId).first().evaluate((el) => getComputedStyle(el).color);
      expect(await color(reply)).not.toBe(await color("summary-copy"));
    }
    expect(await edge("summary-copy")).toBe("rgba(0, 0, 0, 0)");
    await page.setViewportSize({ width: 980, height: 600 });

    // plan 181: Copy (its glyph alone, named) ends the header's row, open or closed: no footer row of its own
    const onHeader = async () => {
      const toggle = (await page.getByTestId("summary-toggle").boundingBox())!;
      for (const id of ["summary-copy"]) {
        const b = (await page.getByTestId(id).boundingBox())!;
        expect(Math.abs(b.y + b.height / 2 - (toggle.y + toggle.height / 2)), id).toBeLessThanOrEqual(1);
        expect(b.x, id).toBeGreaterThan(toggle.x + toggle.width);
      }
    };
    await onHeader();
    await expect(page.getByTestId("summary-copy")).toHaveAccessibleName("Copy");
    await expect(page.getByTestId("summary-copy")).toHaveText("");
    // by keyboard: the name, then Copy; Copy copies and leaves the card as it was
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.getByTestId("summary-toggle").focus();
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("summary-copy")).toBeFocused();
    await expect(page.locator("[data-slot=tooltip-content][data-open]")).toHaveText("Copy");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("summary-copy")).toHaveAttribute("data-copied", "true");
    // done, its glyph turns to a check and its name says so (the tooltip closes on a press, as every tooltip does)
    await expect(page.getByTestId("summary-copy")).toHaveAccessibleName("Copied");
    await expect(page.getByTestId("summary-toggle")).toHaveAttribute("aria-expanded", "true");
    // the minimum window: the one row holds the name and both tools inside the card, in every design
    await page.setViewportSize({ width: 980, height: 600 });
    await onHeader();
    const card = (await block.boundingBox())!;
    const copy = (await page.getByTestId("summary-copy").boundingBox())!;
    expect(copy.x + copy.width).toBeLessThanOrEqual(card.x + card.width);
    expect(await page.getByTestId("summary-tools").evaluate((el) => el.parentElement!.scrollWidth <= el.parentElement!.clientWidth)).toBe(true);
    await page.setViewportSize({ width: 1440, height: 900 });

    // its glyph alone, so its name is in a tooltip too, on hover and on focus
    await expect(page.getByTestId("summary-copy")).not.toHaveAttribute("data-copied", "true");
    await page.getByTestId("summary-copy").hover();
    await expect(page.locator("[data-slot=tooltip-content][data-open]")).toHaveText("Copy");
    await page.mouse.move(0, 0);
    await expect(page.locator("[data-slot=tooltip-content][data-open]")).toHaveCount(0);

    // closed, the card is its one row, and Copy still copies the whole summary, leaving it closed
    await page.getByTestId("summary-toggle").click();
    await expect(page.getByTestId("summary-text")).toHaveCount(0);
    expect((await block.boundingBox())!.height).toBe((await page.getByTestId("summary-toggle").boundingBox())!.height);
    await onHeader();
    await page.evaluate(() => navigator.clipboard.writeText(""));
    await expect(page.getByTestId("summary-copy")).not.toHaveAttribute("data-copied", "true");
    await page.getByTestId("summary-copy").click();
    await expect(page.getByTestId("summary-copy")).toHaveAttribute("data-copied", "true");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("alongpath");
    await expect(page.getByTestId("summary-toggle")).toHaveAttribute("aria-expanded", "false");
  });

  test("by hand on an old conversation: appears at once, can be stopped, and its arrow goes to the message", async ({ app: page, server }) => {
    // the model answers when the steps that need it thinking are done, however long they take here
    let answer!: () => void;
    const stub = await startOllamaStub({ chatHeld: new Promise((r) => (answer = r)) });
    try {
      await settingUp(page, server, { ai: { provider: "ollama", baseURL: `${stub.url}/v1`, model: "qwen3:8b" } });
      // not live mail: old as far as summaries go, whatever its date
      const threadId = await ingestConversation(server, { subject: "A long conversation", count: 8, html: 8, unread: 1, now: E2E_NOW + 3_600_000 });
      await page.reload();
      await page.locator("[data-ready]").waitFor();
      const select = `[data-thread-id="${threadId}"]`;
      await page.locator(select).waitFor();
      await page.locator(select).dispatchEvent("mousedown");
      await expect(page.getByTestId("reader-subject")).toHaveText("A long conversation");
      await expect(page.getByTestId("summary-block")).toHaveCount(0);

      // stopped: nothing written, the block gone
      const summarize = page.getByTestId("action-summarize");
      await expect(summarize).toHaveAttribute("aria-label", "Summarize this conversation");
      await summarize.click();
      const block = page.getByTestId("summary-block");
      await expect(block).toHaveAttribute("data-state", "running");
      await expect(block).toContainText("Summarizing…");
      // plan 181 (Codex review): no mark; its words start on the card's inset, where the summary's title will, the spinner after them
      const words = (await block.getByText("Summarizing…").boundingBox())!.x - (await block.boundingBox())!.x;
      expect(words).toBeCloseTo(parseFloat(await block.evaluate((el) => getComputedStyle(el).paddingLeft)), 0);
      // plan 148: at the minimum window a short status keeps its action on the row, the height of the card's header
      await page.setViewportSize({ width: 980, height: 600 });
      expect((await block.boundingBox())!.height).toBe(44);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.getByTestId("summary-stop").click();
      await expect(block).toHaveCount(0);
      expect(await server.backend.store.aiSummaries.get(threadId)).toBeNull();
      // Stop took the whole block with it: focus goes to the button that started it, never the page
      await expect(summarize).toBeFocused();

      // from the palette, then leaving the thread doesn't lose it
      await page.keyboard.press("Meta+k");
      await page.getByRole("combobox").fill("summarize");
      await page.getByTestId("palette-summarize").click();
      await expect(block).toHaveAttribute("data-state", "running");
      const running = (await block.boundingBox())!;
      await openRow(page, 1);
      await expect(block).toHaveCount(0);
      answer();
      await expect.poll(async () => (await server.backend.store.aiSummaries.get(threadId))?.state).toBe("ready");
      await page.locator(select).dispatchEvent("mousedown");
      await expect(block).toHaveAttribute("data-state", "ready");
      // the stub's own answer to what was sent (plan 161: one source with the rating's stand-in)
      const written = JSON.parse(answerFor(stub.last.thread_summary)!.content) as { summary: string; items: { message: string }[] };
      await expect(page.getByTestId("summary-text")).toHaveText(written.summary);
      // plan 148: the answer takes the running card's place: same box, same header line
      const ready = (await block.boundingBox())!;
      expect({ x: ready.x, y: ready.y, width: ready.width }).toEqual({ x: running.x, y: running.y, width: running.width });
      expect((await page.getByTestId("summary-toggle").boundingBox())!.height).toBe(running.height);

      // plan 161, pass 3: the source is named for where it goes, whose message and when; its name is what it shows
      // plan 476: no "Yuki asks" before the question: the source says whose message it was, whole
      await expect(page.getByTestId("summary-item-kind")).toHaveText("Question: ");
      await expect(page.getByTestId("summary-item-open")).toContainText("Yuki");
      await expect(page.getByTestId("summary-item-open")).toHaveAccessibleName(/^Yuki’s message, /);
      // it unfolds and goes to the message it names, and the toolbar's button stays where it is
      await page.getByTestId("summary-item-open").click();
      // its item cites the question in Yuki's last message, m7 of 8: the one before the user's reply
      expect(written.items[0]!.message).toBe("m7");
      const target = page.locator(`[data-reader-scroller] article[data-message-id]`).nth(-2);
      await expect(target).toHaveAttribute("data-expanded", "true");
      await expect.poll(async () => (await target.boundingBox())!.y).toBeLessThan(200);

      // focus stayed with what the user is doing, and no ring after a click
      expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");

      // plan 478's rating: a row whose only control is its source ("Waiting on", no Reply) shows the source's words whole
      // with room beside them (it hangs into the row's edge, and a cap of its box cut "3:22 PM" to "3:22 …")
      const { store } = server.backend;
      const sources = (await store.aiSummaries.sources(threadId))!;
      await store.aiSummaries.clear();
      const waiting = { summary: written.summary, items: [{ kind: "waiting", text: "Yuki: the revised figures", messageId: sources.messages.at(-2)!.id }] };
      await store.aiSummaries.finish({ threadId, stamp: sources.stamp, expectThrough: null, now: Date.now(), clearGeneration: store.aiSummaries.clearGeneration(), contentHash: "waiting", promptVersion: 12, language: "en", model: "demo", provider: "ollama", endpoint: null, bodyJson: JSON.stringify(waiting) });
      await page.reload();
      await page.locator("[data-ready]").waitFor();
      await page.locator(select).dispatchEvent("mousedown");
      await expect(page.getByTestId("summary-item-kind")).toHaveText("Waiting on ");
      await expect(page.getByTestId("summary-item-reply")).toHaveCount(0);
      expect(await page.getByTestId("summary-item-open").locator("span").first().evaluate((s) => s.scrollWidth - s.clientWidth)).toBe(0);
    } finally {
      await stub.close();
    }
  });

  test("a result arriving while the user reads further down doesn't move what they're reading", async ({ app: page, server }) => {
    const stub = await startOllamaStub({ chatDelayMs: 400 });
    try {
      await settingUp(page, server, { ai: { provider: "ollama", baseURL: `${stub.url}/v1`, model: "qwen3:8b" } });
      const threadId = await ingestConversation(server, { subject: "A thread to read", count: 8, html: 8, unread: 8, now: E2E_NOW + 3_600_000 });
      await page.reload();
      await page.locator("[data-ready]").waitFor();
      await rows(page).first().waitFor();
      await page.locator(`[data-thread-id="${threadId}"]`).dispatchEvent("mousedown");
      await expect(page.getByTestId("reader-subject")).toHaveText("A thread to read");
      const scroller = page.locator("[data-reader-scroller]");
      await scroller.evaluate((el) => { el.scrollTop = 600; });
      const last = page.getByTestId("message").nth(3);
      const before = (await last.boundingBox())!.y;
      await page.getByTestId("action-summarize").click();
      await expect(page.getByTestId("summary-block")).toHaveAttribute("data-state", "ready");
      await expect.poll(async () => Math.abs((await last.boundingBox())!.y - before)).toBeLessThan(2);
    } finally {
      await stub.close();
    }
  });

  test("never in spam or trash; a new message hides it; Clear AI data; every word in en and es", async ({ app: page, server }) => {
    await scenario("never offered in spam or trash, nor with one spam message in the thread", async () => {
      const accountId = await firstAccount(server);
      // by hand only: new mail waits for a click here
      await settingUp(page, server, { ai: { provider: "fake" }, summaries: { enabled: false } });
      await deliver(page, server, incoming(accountId, "Clean, then spam"));
      await openSubject(page, "Clean, then spam");
      await expect(page.getByTestId("action-summarize")).toBeVisible();

      const spamReply = incoming(accountId, "Clean, then spam", { providerMsgId: "summary-spam-reply", rfcMessageId: "spamreply@summary.test", inReplyTo: "Cleanthenspam@summary.test", references: ["Cleanthenspam@summary.test"], isSpam: true, inInbox: false, date: E2E_NOW - 30_000 });
      server.net.incoming.push(spamReply);
      await server.backend.syncAccount(accountId);
      await expect(page.getByTestId("action-summarize")).toHaveCount(0);
      await page.keyboard.press("Meta+k");
      await page.getByRole("combobox").fill("summarize");
      await expect(page.getByTestId("palette-summarize")).toHaveCount(0);
      await page.keyboard.press("Escape");

      await deliver(page, server, incoming(accountId, "For the trash"));
      await openSubject(page, "For the trash");
      await expect(page.getByTestId("action-summarize")).toBeVisible();
      await page.getByTestId("action-trash").click();
      await navTo(page, "trash");
      await openSubject(page, "For the trash");
      await expect(page.getByTestId("action-summarize")).toHaveCount(0);
    });
    await scenario("a new message hides it; with the setting off the button reads Update summary", async () => {
      await fresh(page);
      const accountId = await firstAccount(server);
      await settingUp(page, server, { ai: { provider: "fake" } });
      const first = incoming(accountId, "Changing thread");
      await deliver(page, server, first);
      await openSubject(page, "Changing thread");
      await page.getByTestId("action-summarize").click();
      await expect(page.getByTestId("summary-block")).toHaveAttribute("data-state", "ready");

      // the user clicked away from the card before it went: focus stays where they left it, not on the toolbar
      await page.getByTestId("summary-toggle").focus();
      await page.getByTestId("reader-subject").click();
      await expect(page.getByTestId("summary-toggle")).not.toBeFocused();

      server.net.incoming.push(incoming(accountId, "Changing thread", { providerMsgId: "summary-next", rfcMessageId: "next@summary.test", inReplyTo: first.rfcMessageId, references: [first.rfcMessageId!], date: E2E_NOW - 20_000, bodyText: `${LONG} One more thing.` }));
      await server.backend.syncAccount(accountId);
      await expect(page.getByTestId("message")).toHaveCount(2);
      await expect(page.getByTestId("summary-block")).toHaveCount(0);
      const button = page.getByTestId("action-summarize");
      await expect(button).not.toBeFocused();
      await expect(button).toHaveAttribute("aria-label", "Update summary");
      await button.click();
      await expect(page.getByTestId("summary-block")).toHaveAttribute("data-state", "ready");
      await expect(button).toHaveAttribute("aria-label", "Summarize this conversation");
    });
    await scenario("Settings → Storage: Clear AI data", async () => {
      await fresh(page);
      const accountId = await firstAccount(server);
      await settingUp(page, server, { ai: { provider: "fake" } });
      await deliver(page, server, incoming(accountId, "To be cleared"));
      await openSubject(page, "To be cleared");
      await page.getByTestId("action-summarize").click();
      await expect(page.getByTestId("summary-block")).toHaveAttribute("data-state", "ready");
      await page.getByTestId("open-settings").click();
      await page.getByTestId("tab-storage").click();
      await page.getByTestId("storage-clear-ai").click();
      await expect(page.getByTestId("snack-message")).toHaveText("AI data cleared");
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("summary-block")).toHaveCount(0);
      await expect.poll(async () => (await server.backend.server.invoke("ai.summaries.status", {}, dev)) as { pending: number }).toMatchObject({ pending: 0 });
    });
    await scenario("en and es: every word of it in the app's language", async () => {
      await fresh(page);
      const accountId = await firstAccount(server);
      await settingUp(page, server, { ai: { provider: "fake" }, language: "es" });
      await deliver(page, server, incoming(accountId, "Una fecha nueva", { bodyText: `${LONG} Necesito el contrato por favor.` }));
      await openSubject(page, "Una fecha nueva");
      await page.getByTestId("action-summarize").click();
      const block = page.getByTestId("summary-block");
      await expect(block).toHaveAttribute("data-state", "ready");
      await expect(page.getByTestId("summary-toggle")).toContainText("Resumen");
      await expect(page.getByTestId("summary-item-kind").first()).toHaveText("Por hacer: ");
      await expect(page.getByTestId("action-summarize")).toHaveAttribute("aria-label", "Resumir esta conversación");
      await page.getByTestId("open-settings").click();
      await page.getByTestId("tab-ai").click();
      await page.getByTestId("ai-summaries").scrollIntoViewIfNeeded();
      await expect(page.getByTestId("ai-summaries")).toContainText("Resumir el correo nuevo");
      await expect(page.getByTestId("ai-use")).toContainText("Límite mensual");
      expect(await englishLeaks(page)).toEqual([]);
    });
  });

  test("a cloud request goes at once; no provider points to Settings; errors say what to do", async ({ app: page, server }) => {
    const accountId = await firstAccount(server);
    let failing: number | null = null;
    const stub = await startOllamaStub({ summaryFails: () => failing });
    try {
      // plan 147: nothing set up: nothing offered, in the toolbar or the palette; Settings → AI is the way in
      await settingUp(page, server, { ai: { provider: "none" }, summaries: { enabled: false } });
      await deliver(page, server, incoming(accountId, "No provider yet"));
      await openSubject(page, "No provider yet");
      await expect(page.getByTestId("action-summarize")).toHaveCount(0);
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByTestId("palette-input").fill("summarize");
      await expect(page.getByTestId("palette-summarize")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await page.getByTestId("open-settings").click();
      await page.getByTestId("tab-ai").click();
      await expect(page.getByTestId("ai-tab")).toBeVisible();
      // plan 168: the provider group above is the way in; nothing here chooses where summaries run
      await expect(page.getByTestId("ai-summaries")).toHaveCount(0);
      // plan 157: they do nothing without AI, so they aren't here
      await expect(page.getByTestId("ai-summaries-switch")).toHaveCount(0);
      await expect(page.getByTestId("ai-drafting-sent-mail")).toHaveCount(0);

      // a Claude key alone: they're Claude's (Terno picks the model), said in the switch's hint, with nothing to choose
      await server.backend.server.invoke("settings.update", { ai: { provider: "anthropic", baseURL: `${stub.url}` } }, dev);
      await server.backend.server.invoke("ai.setKey", { provider: "anthropic", value: "sk-ant-e2e-not-a-real-key" }, dev);
      await page.reload();
      await page.locator("[data-ready]").waitFor();
      await page.getByTestId("open-settings").click();
      await page.getByTestId("tab-ai").click();
      await page.getByTestId("ai-summaries").scrollIntoViewIfNeeded();
      await expect(page.getByTestId("ai-summaries")).toContainText("Sends the text of each new conversation to Claude (Anthropic)");
      await expect(page.getByTestId("ai-tab").locator('[data-testid$="-target"], [data-testid="ai-model"]')).toHaveCount(0);
      await page.keyboard.press("Escape");
      expect(stub.summaries).toEqual([]);

      // an OpenAI key too (on the stub, never the real one): summaries move to it, at once, with nothing to agree to
      // (plan 131: no per-use consent; plan 168: both keys is Pro's routing)
      await server.backend.server.invoke("settings.update", { ai: { provider: "openai", baseURL: `${stub.url}/v1` } }, dev);
      await server.backend.server.invoke("ai.setKey", { provider: "openai", value: "sk-openai-e2e-not-a-real-key" }, dev);
      await page.reload();
      await page.locator("[data-ready]").waitFor();
      await openSubject(page, "No provider yet");
      await page.getByTestId("action-summarize").click();
      await expect(page.getByTestId("summary-block")).toHaveAttribute("data-state", "ready");
      expect(stub.summaries).toHaveLength(1);

      // when it fails, the block says so and can try again
      await deliver(page, server, incoming(accountId, "Next one"));
      await openSubject(page, "Next one");
      failing = 401;
      await page.getByTestId("action-summarize").click();
      await expect(page.getByTestId("summary-block")).toHaveAttribute("data-state", "error");
      await expect(page.getByTestId("summary-error")).toContainText("Check the API key");
      failing = null;
      await page.getByTestId("summary-retry").click();
      await expect(page.getByTestId("summary-block")).toHaveAttribute("data-state", "ready");
      expect(stub.summaries.length).toBeGreaterThanOrEqual(2);

      // the provider went behind this window's back (another window's Settings): the block points to the row
      await deliver(page, server, incoming(accountId, "Provider went"));
      await openSubject(page, "Provider went");
      await server.backend.server.invoke("settings.update", { ai: { provider: "none" } }, dev);
      await server.backend.server.invoke("ai.setKey", { provider: "openai", value: "" }, dev);
      await page.getByTestId("action-summarize").click();
      await expect(page.getByTestId("summary-block")).toHaveAttribute("data-state", "no-provider");
      await page.getByTestId("summary-settings").click();
      await expect(page.getByTestId("ai-tab")).toBeVisible();
    } finally {
      await stub.close();
    }
  });

  test("plan 161, pass 2: one AI error, in plain words and never an address, on the summary and ⌘J", async ({ app: page, server }) => {
    const accountId = await firstAccount(server);
    const stub = await startOllamaStub();
    await settingUp(page, server, { ai: { provider: "ollama", baseURL: `${stub.url}/v1`, model: "qwen3:8b" } });
    const host = new URL(stub.url).host;
    // Ollama goes away: the provider's own message names its address
    await stub.close();
    await deliver(page, server, incoming(accountId, "Nobody home"));
    await openSubject(page, "Nobody home");
    await page.getByTestId("action-summarize").click();
    await expect(page.getByTestId("summary-block")).toHaveAttribute("data-state", "error");
    const error = page.getByTestId("summary-error");
    await expect(error).toContainText("Couldn’t reach Ollama");
    await expect(error).toContainText("Open Ollama, then try again.");
    for (const text of [await page.getByTestId("summary-block").innerText()]) {
      expect(text).not.toContain(host);
      expect(text).not.toMatch(/127\.0\.0\.1|localhost|:\d{4,5}\b/);
    }
    await expect(page.getByTestId("summary-retry")).toBeVisible();
    await expect(page.getByTestId("summary-error-settings")).toHaveText("AI settings");
    expect((await new AxeBuilder({ page }).setLegacyMode().include("[data-testid=summary-block]").analyze()).violations).toEqual([]);
    // ⌘J says it the same way
    // plan 163: the reply opened for AI, the instruction typed in its body, ⌘J
    await page.keyboard.press("ControlOrMeta+j");
    await expect(page.getByTestId("compose-body").first()).toBeFocused();
    await page.keyboard.type("tell them thanks");
    await page.keyboard.press("ControlOrMeta+j");
    const row = page.getByTestId("ai-error");
    await expect(row).toBeVisible();
    await expect(page.getByTestId("ai-error-text")).toContainText("Couldn’t reach Ollama");
    expect(await row.innerText()).not.toContain(host);
    await expect(page.getByTestId("ai-error-retry")).toBeVisible();
    await expect(page.getByTestId("ai-error-settings")).toBeVisible();
    // plan 162: and Ask too, in the same notice (it was a red sentence of the provider's, with its address)
    await page.getByTestId("ai-error-close").click();
    await page.keyboard.press("Escape");
    await page.getByTestId("reader-subject").click();
    await page.keyboard.press("ControlOrMeta+Shift+k");
    await page.getByTestId("palette-input").fill("who wrote about the payment?");
    await page.keyboard.press("Enter");
    const asked = page.getByTestId("ask-error");
    await expect(page.getByTestId("ask-error-text")).toContainText("Couldn’t reach Ollama");
    await expect(page.getByTestId("ask-error-text")).toContainText("Open Ollama, then try again.");
    expect(await asked.innerText()).not.toContain(host);
    await expect(page.getByTestId("ask-retry")).toBeVisible();
    await expect(page.getByTestId("ask-error-settings")).toHaveText("AI settings");
  });

  test("Settings → AI: use this month and the monthly limit; a bad key is findable there", async ({ app: page, server }) => {
    const accountId = await firstAccount(server);
    const stub = await startOllamaStub({ summaryFails: () => 401 });
    try {
      await settingUp(page, server, { ai: { provider: "ollama", baseURL: `${stub.url}/v1`, model: "qwen3:8b" }, summaries: { enabled: true } });
      await deliver(page, server, incoming(accountId, "Key goes bad"));
      await expect.poll(() => stub.summaries.length).toBeGreaterThan(0);
      await page.getByTestId("open-settings").click();
      await page.getByTestId("tab-ai").click();
      const status = page.getByTestId("ai-summaries-status");
      await status.scrollIntoViewIfNeeded();
      await expect(status).toContainText("Check the API key");
      await expect(page.getByTestId("ai-usage-value")).toContainText(/1 request|\d requests/);
      // plan 168: a local server's model is chosen once, in the provider group; Summaries has no model row of its own
      await expect(page.getByTestId("ai-model")).toHaveValue("qwen3:8b");
      await expect(page.getByTestId("ai-summaries-model")).toHaveCount(0);
      const limit = page.getByTestId("ai-limit-input");
      await expect(limit).toHaveValue("$10");
      await limit.fill("25");
      await limit.press("Enter");
      await expect.poll(async () => ((await server.backend.server.invoke("app.bootstrap", {}, dev)) as { settings: { ai: { monthlyLimitUsd: number } } }).settings.ai.monthlyLimitUsd).toBe(25);
      // the change in settings looked again
      await expect(page.getByTestId("ai-limit-input")).toHaveValue("$25");
    } finally {
      await stub.close();
    }
  });

});
