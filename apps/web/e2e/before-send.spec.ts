/**
 * Plan 433: before you send. One quiet line above Send when something is almost certainly wrong with a reply: someone
 * replied since, the quote reaches someone new, a file is mentioned and missing. Mail comes in through a real sync pass.
 */
import type { Page } from "@playwright/test";
import type { IncomingMessage } from "@terno/store";
import { E2E_NOW } from "./constants";
import { axeBothModes, expect, freshNoDrafts, hits24, scenario, test, type DevServerFixture } from "./fixtures";

test.use({ backendOptions: { network: true } });

const dev = { clientId: "setup", origin: "dev" as const };
const ana = { name: "Ana Ruiz", email: "ana@studio.example" };
const ben = { name: "Ben Ito", email: "ben@studio.example" };
const SUBJECT = "The launch plan";

const composer = (page: Page) => page.getByTestId("reader").getByTestId("composer");
const line = (page: Page) => composer(page).getByTestId("before-send");

function incoming(accountId: number, me: string, n: number, from: typeof ana, over: Partial<IncomingMessage> = {}): IncomingMessage {
  return {
    accountId, providerMsgId: `before-send-${n}`, providerThreadId: null, rfcMessageId: `<before-send-${n}@studio.example>`,
    inReplyTo: n ? "<before-send-0@studio.example>" : null, references: n ? ["<before-send-0@studio.example>"] : [],
    from, to: [{ name: "Me", email: me }], cc: n ? [ana] : [], bcc: [],
    subject: n ? `Re: ${SUBJECT}` : SUBJECT, date: E2E_NOW - 30 * 60_000, snippet: "Here's the plan for Thursday.", bodyText: "Here's the plan for Thursday.\n\nAna", bodyHtml: null, bodyState: "full", listId: null,
    isRead: false, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 500, gmailLabels: ["INBOX", "UNREAD"],
    ...over,
  };
}

async function deliver(server: DevServerFixture, m: IncomingMessage) {
  server.net.incoming.push(m);
  await server.backend.syncAccount(m.accountId);
}

/** The caret at the end of the reply's text (End doesn't move it on macOS). */
async function toEnd(page: Page) {
  await page.getByTestId("compose-body").evaluate((el) => { (el as HTMLElement).focus(); const s = getSelection()!; s.selectAllChildren(el); s.collapseToEnd(); });
}

async function openConversation(page: Page) {
  await page.getByTestId("thread-row").filter({ hasText: SUBJECT }).first().dispatchEvent("mousedown");
  await expect(page.getByTestId("reader-subject")).toHaveText(SUBJECT);
}

test("plan 433: a reply that came in, quoted history reaching someone new and a missing file each say so in one line, and each fix keeps the draft", async ({ app: page, server }) => {
  const { accounts } = (await server.backend.server.invoke("app.bootstrap", {}, dev)) as { accounts: { id: number; email: string }[] };
  const account = accounts[0]!;
  await freshNoDrafts(page, server);
  await deliver(server, incoming(account.id, account.email, 0, ana));
  await expect(page.getByTestId("thread-row").filter({ hasText: SUBJECT }).first()).toBeVisible();
  await openConversation(page);
  await page.getByTestId("quick-reply").click();
  const body = page.getByTestId("compose-body");
  await expect(body).toBeFocused();
  await page.keyboard.type("Sounds good, Thursday works.");

  await scenario("nothing is wrong: no line", async () => {
    await expect(composer(page).getByTestId("draft-status")).toHaveText("Saved");
    await expect(line(page)).toHaveCount(0);
  });

  await scenario("Ben replies while it's being written: the line names him and when; Read it shows his message and keeps the draft", async () => {
    await deliver(server, incoming(account.id, account.email, 1, ben, { date: E2E_NOW - 3 * 60_000, bodyText: "Thursday is out for me, can we do Friday?", snippet: "Thursday is out for me" }));
    await expect(line(page)).toHaveAttribute("data-kind", "replied");
    await expect(line(page).getByTestId("before-send-text")).toHaveText("Ben replied 3 minutes ago");
    await expect(page.getByTestId("before-send-said")).toHaveText("Ben replied 3 minutes ago");
    // above Send; the kind's glyph on "Show quoted text"'s chevron column and the words on the toggle's words (the
    // owner's pick A1): one column
    await expect(line(page).locator("[data-kind-icon]")).toHaveAttribute("data-kind-icon", "replied");
    const [text, icon, chevron, send] = [await line(page).getByTestId("before-send-text").boundingBox(), await line(page).locator("[data-kind-icon]").boundingBox(), await composer(page).getByTestId("compose-quote").locator("svg").boundingBox(), await composer(page).getByTestId("compose-send").boundingBox()];
    expect(Math.abs(icon!.x + icon!.width / 2 - (chevron!.x + chevron!.width / 2))).toBeLessThan(1);
    expect(Math.abs(text!.x - (chevron!.x + chevron!.width + 4))).toBeLessThan(1);
    expect(text!.y).toBeLessThan(send!.y);
    await axeBothModes(page, "[data-testid=composer]");
    // its minutes move on; what was said for screen readers doesn't say it again
    await page.clock.setFixedTime(new Date(E2E_NOW + 2 * 60_000));
    await page.clock.fastForward(60_000);
    await expect(line(page).getByTestId("before-send-text")).toHaveText("Ben replied 5 minutes ago");
    await expect(page.getByTestId("before-send-said")).toHaveText("Ben replied 3 minutes ago");
    await page.clock.setFixedTime(new Date(E2E_NOW));
    await line(page).getByTestId("before-send-fix").click();
    await expect(line(page)).toHaveCount(0);
    await expect(page.locator("[data-reader-scroller] article[data-message-id]").last()).toBeInViewport();
    await expect(page.locator("[data-reader-scroller] article[data-message-id]").last()).toContainText("Friday");
    await expect(body).toBeFocused();
    await expect(body).toHaveText("Sounds good, Thursday works.");
  });

  await scenario("someone new in Cc while the quote stays: the line says they'll see it; Remove quoted text is the quote row's own; ⌘Z, or Add it back, brings both back", async () => {
    await page.getByTestId("compose-show-cc").click();
    // still being typed: nobody yet, saved or not
    await page.getByTestId("compose-cc").fill("Cy Park <cy@outside.example>");
    await expect(composer(page).getByTestId("draft-status")).toHaveText("Saved");
    await expect(line(page)).toHaveCount(0);
    await page.getByTestId("compose-cc").press("Enter");
    await expect(line(page)).toHaveAttribute("data-kind", "quote");
    await expect(line(page).locator("[data-kind-icon]")).toHaveAttribute("data-kind-icon", "quote");
    // a bar beside lines, as a quote is drawn: straight strokes only (rating round 2: the quote marks' curves read "66")
    expect(await line(page).locator("[data-kind-icon] path").evaluateAll((ps) => ps.every((p) => /^[ML\d.\s]+$/.test(p.getAttribute("d") ?? "")))).toBe(true);
    // Ana's message alone is quoted: "the earlier message" (rating round 2)
    await expect(line(page).getByTestId("before-send-text")).toHaveText("Cy will see the earlier message quoted in this reply");
    // one line's end, both lines alike: " · Remove quoted text ×", the × right after the action (rating round 2)
    const [fixBox, xBox] = [(await line(page).getByTestId("before-send-fix").boundingBox())!, (await line(page).getByTestId("before-send-dismiss").boundingBox())!];
    expect(xBox.x - (fixBox.x + fixBox.width)).toBeGreaterThanOrEqual(0);
    expect(xBox.x - (fixBox.x + fixBox.width)).toBeLessThan(4);
    await line(page).getByTestId("before-send-fix").click();
    await expect(line(page)).toHaveCount(0);
    await expect(body).toBeFocused();
    await expect(composer(page)).toContainText("Quoted text removed");
    // the last thing done is what ⌘Z takes back: the quote, not the typing before it (the UI rating)
    await page.keyboard.press("ControlOrMeta+z");
    await expect(composer(page).getByTestId("compose-quote")).toBeVisible();
    await expect(line(page)).toHaveAttribute("data-kind", "quote");
    await expect(body).toHaveText("Sounds good, Thursday works.");
    await expect(body).toBeFocused();
    await line(page).getByTestId("before-send-fix").click();
    await expect(composer(page)).toContainText("Quoted text removed");
    // reached with Tab and pressed with Return: its place passes to the toggle that takes it, never the page (rating round
    // 2), with no ring, as any focus the app moves (plan 54, Codex's code review)
    await composer(page).getByTestId("compose-quote-include").focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(composer(page).getByTestId("compose-quote-include")).toBeFocused();
    await expect(page.locator("html")).toHaveAttribute("data-focus-ring", "");
    await page.keyboard.press("Enter");
    await expect(line(page)).toHaveAttribute("data-kind", "quote");
    await expect(composer(page).getByTestId("compose-quote")).toBeFocused();
    await expect(page.locator("html")).not.toHaveAttribute("data-focus-ring");
    // the quote's own Remove: the caret back in the text, so ⌘Z reaches it there too (Codex's code review)
    await composer(page).getByTestId("compose-quote").click();
    await composer(page).getByTestId("compose-quote-remove").click();
    await expect(body).toBeFocused();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(composer(page).getByTestId("compose-quote")).toBeVisible();
    await expect(body).toHaveText("Sounds good, Thursday works.");
    // the format bar's Undo is ⌘Z's: the quote first, the typing kept
    await line(page).getByTestId("before-send-fix").click();
    await page.getByTestId("format-toggle").click();
    await page.getByTestId("format-undo").click();
    await expect(composer(page).getByTestId("compose-quote")).toBeVisible();
    await expect(body).toHaveText("Sounds good, Thursday works.");
    await page.getByTestId("format-toggle").click();
    await expect(page.getByTestId("format-bar")).toHaveCount(0);
    await expect(line(page)).toHaveAttribute("data-kind", "quote");
  });

  await scenario("at 1100 × 700 with a five-line reply, the line coming keeps the quote's row clear of the Send foot; wrapped, its dot goes with its action", async () => {
    const size = page.viewportSize()!;
    const cy = page.getByTestId("compose-cc-field").getByTestId("recipient-chip");
    await cy.click();
    await cy.locator("[data-chip-remove]").click();
    await expect(line(page)).toHaveCount(0);
    await page.setViewportSize({ width: 1100, height: 700 });
    await toEnd(page);
    for (const l of ["Two more things.", "The room is booked.", "Lunch is at one.", "Bring the deck."]) { await page.keyboard.press("Enter"); await page.keyboard.type(l); }
    await page.getByTestId("compose-cc").fill("Cy Park <cy@outside.example>");
    await page.getByTestId("compose-cc").press("Enter");
    await expect(line(page)).toHaveAttribute("data-kind", "quote");
    const foot = composer(page).locator("[data-draft-foot]");
    await expect.poll(async () => { const [q, f] = [(await composer(page).getByTestId("compose-quote").boundingBox())!, (await foot.boundingBox())!]; return q.y + q.height <= f.y + 0.5; }).toBe(true);
    // narrow enough to wrap: the dot stays on the action's line, never alone at the end of the first
    await page.setViewportSize({ width: 760, height: 700 });
    const [dot, fix] = [(await line(page).locator("[data-offer-end] > span[aria-hidden]").first().boundingBox())!, (await line(page).getByTestId("before-send-fix").boundingBox())!];
    expect(Math.abs(dot.y + dot.height / 2 - (fix.y + fix.height / 2))).toBeLessThan(2);
    await page.setViewportSize(size);
  });

  await scenario("× says what it does, named and as a tooltip; it and Read it are 24 px tall in their own boxes; it hides the line for this draft with an Undo, kept through a reload", async () => {
    const x = line(page).getByTestId("before-send-dismiss");
    await expect(x).toHaveAccessibleName("Don’t show this again for this draft");
    await x.hover();
    await expect(page.locator("[data-slot=tooltip-content]")).toHaveText("Don’t show this again for this draft");
    // (with the tooltip gone, as it sits over the ×'s top)
    await page.mouse.move(0, 0);
    await expect(page.locator("[data-slot=tooltip-content]")).toHaveCount(0);
    for (const [name, target] of [["×", x], ["Read it", line(page).getByTestId("before-send-fix")]] as const) expect(await hits24(target), name).toBe(true);
    expect((await x.boundingBox())!.width).toBeGreaterThanOrEqual(24);
    // what the stored draft says it has put away (the quote's dismissal, or nothing)
    const stored = async () => { const [draft] = await server.backend.store.drafts.list(); return draft?.checks_json ? Object.keys(JSON.parse(draft.checks_json)).sort().join() : ""; };
    // never silent: a snack says so, and its Undo brings the line back (rating round 2)
    await x.click();
    await expect(line(page)).toHaveCount(0);
    await expect(body).toBeFocused();
    const hidden = page.locator("[data-testid=snack]").filter({ hasText: "Hidden for this draft" });
    await expect(hidden).toBeVisible();
    // saved put away, then undone in the stored draft too, not only on screen (Codex's code review, both rounds)
    await expect.poll(stored).toContain("quote");
    await hidden.getByTestId("snack-action").click();
    await expect(line(page)).toHaveAttribute("data-kind", "quote");
    await expect.poll(stored).not.toContain("quote");
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await openConversation(page);
    await expect(line(page)).toHaveAttribute("data-kind", "quote");
    await x.click();
    await expect(line(page)).toHaveCount(0);
    await expect(composer(page).getByTestId("draft-status")).toHaveText("Saved");
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await openConversation(page);
    await expect(composer(page)).toBeVisible();
    await expect(page.getByTestId("compose-cc-field").getByTestId("recipient-chip")).toHaveCount(1);
    await expect(composer(page).getByTestId("compose-quote")).toBeVisible();
    await expect(line(page)).toHaveCount(0);
  });

  await scenario("a file mentioned and none attached: Attach a file opens the composer's picker, and a file ends it", async () => {
    await body.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" I’ve attached the deck.");
    await expect(line(page)).toHaveAttribute("data-kind", "attachment");
    await expect(line(page).locator("[data-kind-icon]")).toHaveAttribute("data-kind-icon", "attachment");
    await expect(line(page).getByTestId("before-send-text")).toHaveText("You mention an attachment, but nothing is attached");
    // a file arrives some other way while the line's × has focus: the line goes and focus goes back to the text
    await line(page).getByTestId("before-send-dismiss").focus();
    await composer(page).getByTestId("attachment-input").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("notes") });
    await expect(line(page)).toHaveCount(0);
    await expect(body).toBeFocused();
    await composer(page).getByTestId("draft-attachment").getByRole("button").click();
    await expect(line(page)).toHaveAttribute("data-kind", "attachment");
    const chooser = page.waitForEvent("filechooser");
    await line(page).getByTestId("before-send-fix").click();
    await (await chooser).setFiles({ name: "deck.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 deck") });
    await expect(composer(page).getByTestId("draft-attachment")).toHaveCount(1);
    await expect(line(page)).toHaveCount(0);
    await expect(body).toBeFocused();
    await expect(body).toContainText("I’ve attached the deck.");
  });
});
