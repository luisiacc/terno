/**
 * The reader as a conversation: flat messages, native disclosure buttons
 * (Enter and Space, aria-expanded/aria-controls), bodies mounted only while
 * open, and runs of collapsed messages folded into "N more messages".
 */
import { E2E_NOW } from "./constants";
import { axeBothModes, expect, focusList, ingestConversation, openRow, recipientEmails, respond, search, selectThread, test, fresh, scenario } from "./fixtures";
import type { Locator, Page } from "@playwright/test";
import { sqlDb } from "../../backend-dev/src/server";

/** A message's own Reply: first in its ⋯ menu (plan 158: no Reply button on every header). */
async function replyToMessage(page: Page, message: Locator): Promise<void> {
  await message.hover();
  await message.getByTestId("message-more").click();
  await page.getByTestId("message-menu-reply").click();
}

/** Plan 314, in a mail's frame: the amount's lines of text, the link's table and the whole mail broken inside words, the mail inside its room. */
function wrapOf(f: HTMLIFrameElement, rootSelector: string) {
  const d = f.contentDocument!;
  const root = d.querySelector<HTMLElement>(rootSelector)!;
  const amount = d.getElementById("amount");
  const range = d.createRange();
  if (amount) range.selectNodeContents(amount);
  const lines = amount ? new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size : 0;
  // the reader's room is the frame's (a simple mail's table may pass the reading measure); print's, the body's
  const pad = getComputedStyle(d.body);
  const room = rootSelector === "[data-terno-flow]" ? d.documentElement.clientWidth - Number.parseFloat(pad.paddingLeft) - Number.parseFloat(pad.paddingRight) : root.clientWidth;
  return { lines, link: !!d.getElementById("link")?.closest("table")?.hasAttribute("data-terno-wrap-anywhere"), whole: root.hasAttribute("data-terno-wrap-anywhere"), inside: root.scrollWidth <= room + 0.5 };
}

test.describe("reader conversation", () => {
  test("messages are disclosure buttons that work with Enter and Space; collapsed bodies aren't mounted", { tag: "@variant" }, async ({ app: page, server }) => {
    const id = await ingestConversation(server, { subject: "Propuesta campaña de Navidad", count: 3, now: E2E_NOW });
    await selectThread(page, id, 'subject:"Propuesta campaña de Navidad"');
    const reader = page.getByTestId("reader");
    const messages = reader.getByTestId("message");
    await expect(messages).toHaveCount(3);
    // read conversation: only the last message is open
    const first = messages.nth(0).getByTestId("message-toggle");
    await expect(first).toHaveAttribute("aria-expanded", "false");
    const region = await first.getAttribute("aria-controls");
    expect(region).toBe(`msg-body-${(await messages.nth(0).locator("[id^=msg-body-]").getAttribute("id"))!.replace("msg-body-", "")}`);
    // nothing of the collapsed body is in the DOM
    await expect(page.locator(`#${region}`)).toBeEmpty();
    await expect(messages.nth(2).getByTestId("message-toggle")).toHaveAttribute("aria-expanded", "true");

    await first.focus();
    await page.keyboard.press("Enter");
    const header = messages.nth(0).getByTestId("message-toggle");
    await expect(header).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator(`#${region}`)).toContainText("Mensaje 1");
    // focus stays on the same control through both transitions: no refocusing
    await expect(header).toBeFocused();
    await page.keyboard.press(" ");
    await expect(header).toBeFocused();
    await expect(messages.nth(0).getByTestId("message-toggle")).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(`#${region}`)).toBeEmpty();
  });

  test("reader: folding, HTML bodies, attachments, the reply bar, selecting text, the message menu", async ({ app: page, server, context }) => {
    await scenario("4 or more collapsed messages in a row fold into «N more messages»", async () => {
      const id = await ingestConversation(server, { subject: "Sprint de diseño", count: 7, now: E2E_NOW });
      await selectThread(page, id, 'subject:"Sprint de diseño"');
      const more = page.getByTestId("more-messages");
      await expect(more).toHaveText("6 more messages");
      await expect(more).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByTestId("message")).toHaveCount(1);
      await more.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("message")).toHaveCount(7);
      await expect(more).toHaveCount(0);
      // focus goes to the first message it revealed, not to the document
      await expect(page.getByTestId("message").first().getByTestId("message-toggle")).toBeFocused();
      await focusList(page);
    });
    await scenario("HTML bodies mount on expand and leave nothing behind when collapsed", async () => {
      await fresh(page);
      const id = await ingestConversation(server, { subject: "Presupuesto anual", count: 3, html: 3, now: E2E_NOW });
      await selectThread(page, id, 'subject:"Presupuesto anual"');
      const frames = page.locator("[data-testid=reader] iframe");
      await expect(frames).toHaveCount(1);
      await page.getByTestId("message").nth(0).getByTestId("message-toggle").click();
      await expect(frames).toHaveCount(2);
      await page.getByTestId("message").nth(0).getByTestId("message-toggle").click();
      await expect(frames).toHaveCount(1);
    });
    await scenario("attachment metadata names its download control and unavailable bytes", async () => {
      await fresh(page);
      await search(page, "in:inbox has:attachment");
      await openRow(page, 0);
      const tile = page.getByTestId("attachment").first();
      await expect(tile).toBeVisible();
      await expect(tile).toContainText("boarding-pass.pdf");
      await expect(tile).toContainText("1.5 MB");
      const download = tile.getByRole("button", { name: "Open boarding-pass.pdf 1.5 MB · Unavailable offline", exact: true });
      await expect(download).toHaveAttribute("aria-description", "application/pdf");
      const reply = page.getByTestId("quick-reply");
      await reply.focus();
      await expect(reply).toBeFocused();
      // plan 212: a file that opens has its own Download after it, shown while it has Tab focus
      await page.keyboard.press("Shift+Tab");
      const own = tile.getByRole("button", { name: "Download boarding-pass.pdf", exact: true });
      await expect(own).toBeFocused();
      await expect(own).toHaveCSS("opacity", "1");
      await expect(own).toHaveCSS("pointer-events", "auto");
      await page.keyboard.press("Shift+Tab");
      await expect(download).toBeFocused();
    });
    await scenario("plan 177: a conversation names who's on it under its subject and gathers every message's files above the first", async () => {
      const cc = [{ name: "Mei Nakamura", email: "mei@acme.studio" }, { name: "Ben Ito", email: "ben@acme.studio" }];
      const files = { 0: [{ filename: "brief.pdf", mime: "application/pdf", size: 1_572_864 }], 2: [{ filename: "mockups.fig", mime: "application/octet-stream", size: 21_000_000 }] };
      const id = await ingestConversation(server, { subject: "Revisión del brief", count: 4, cc, files, now: E2E_NOW });
      await selectThread(page, id, 'subject:"Revisión del brief"');
      const people = page.getByRole("list", { name: "People in this conversation" });
      // who wrote first, then who was only written to; never the user
      await expect(people.getByTestId("thread-person")).toHaveText(["Yuki", "Mei", "Ben"].map((n) => new RegExp(`^\\S*${n}`)));
      const strip = page.getByTestId("thread-attachments");
      const disclosure = strip.getByRole("button", { name: "Attachments 2" });
      await expect(disclosure).toHaveAttribute("aria-expanded", "true");
      // the file in a folded message is right there: the same name as its message's tile
      const fig = page.getByRole("list", { name: "Every file in this conversation" }).getByRole("button", { name: "Download mockups.fig 20.0 MB · Unavailable offline", exact: true });
      await expect(fig).toBeVisible();
      await axeBothModes(page, "[data-testid=thread-people]", "[data-testid=thread-attachments]");
      // plan 212: the strip's files have the tile's menu; one that only downloads offers Download alone
      await fig.click({ button: "right" });
      await expect(page.getByTestId("attachment-menu").getByRole("menuitem")).toHaveText(["Download"]);
      await expect(page.getByTestId("message-menu")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(fig).toBeFocused();
      await disclosure.click();
      await expect(disclosure).toHaveAttribute("aria-expanded", "false");
      await expect(fig).toBeHidden();
    });
    await scenario("plan 194: a one-to-one conversation shows no people line; a message's ⋯ writes to whoever wrote it, finds their mail, copies their address", async () => {
      await fresh(page);
      const id = await ingestConversation(server, { subject: "Solo entre dos", count: 3, now: E2E_NOW });
      await selectThread(page, id, 'subject:"Solo entre dos"');
      await expect(page.getByTestId("reader-subject")).toHaveText("Solo entre dos");
      await expect(page.getByTestId("thread-people")).toHaveCount(0);
      // the subject alone on its line, the account and the count under it
      const [subject, chips] = [(await page.getByTestId("reader-subject").boundingBox())!, (await page.getByTestId("thread-chips").boundingBox())!];
      expect(chips.y).toBeGreaterThanOrEqual(subject.y + subject.height - 1);
      // Yuki's newest message (the last one) by keyboard: its ⋯, then her items
      const last = page.getByTestId("message").last();
      await last.getByTestId("message-more").focus();
      await page.keyboard.press("Enter");
      const menu = page.getByTestId("message-actions-menu");
      await expect(menu.getByTestId("person-new-message")).toHaveText("New message to Yuki");
      await expect(menu.getByTestId("person-conversations")).toBeVisible();
      await expect(menu.getByTestId("person-copy")).toBeVisible();
      await axeBothModes(page, "[data-testid=message-actions-menu]");
      await menu.getByTestId("person-conversations").click();
      await expect(page.getByTestId("search-input")).toHaveValue("yuki.gutierrez@acme.studio");
    });
    await scenario("plan 180: a person's menu replies to them alone on their newest message, writes to them, finds their mail; a right-click opens it, not the conversation's", async () => {
      await fresh(page);
      const mei = { name: "Mei Nakamura", email: "mei@acme.studio" };
      const ben = { name: "Ben Ito", email: "ben@acme.studio" };
      // Mei wrote twice, Yuki last; Ben only in Cc
      const id = await ingestConversation(server, { subject: "Fotos del evento", count: 5, cc: [ben], from: { 0: mei, 2: mei }, now: E2E_NOW });
      const meiNewest = sqlDb(server.backend.store).get<{ id: number }>("SELECT id FROM messages WHERE provider_msg_id = 'fotos-del-evento-2'")!.id;
      await selectThread(page, id, 'subject:"Fotos del evento"');
      const people = page.getByRole("list", { name: "People in this conversation" });
      const chip = (name: string) => people.getByRole("button", { name: new RegExp(`^${name}`) });
      const menu = page.getByTestId("person-menu");
      type Draft = { toText: string; ccText: string; inReplyToMessageId: number | null; mode: string };
      const draft = (threadId?: number) => page.evaluate((threadId) => (window as unknown as { __terno: { draft(threadId?: number): Draft | undefined } }).__terno.draft(threadId) ?? null, threadId);

      // a right-click on a chip is that person's menu, not the conversation's around it
      await chip("Mei Nakamura").click({ button: "right" });
      await expect(menu).toBeVisible();
      await expect(page.getByTestId("message-menu")).toHaveCount(0);
      // (after their face, plan 281)
      await expect(menu.getByTestId("person-menu-who")).toHaveText(new RegExp(`${mei.name}${mei.email}$`));
      await axeBothModes(page, "[data-testid=person-menu]");
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();

      // ⇧F10 on a focused chip: Yuki is who a plain Reply goes to, so there's no "only" for her
      await chip("Yuki").focus();
      await page.keyboard.press("Shift+F10");
      await expect(menu).toBeVisible();
      await expect(menu.getByTestId("person-new-message")).toHaveText("New message to Yuki");
      await expect(menu.getByTestId("person-reply-only")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(chip("Yuki")).toBeFocused();
      // Ben never wrote here: nothing about mail from him
      await chip("Ben").click();
      await expect(menu.getByTestId("person-reply-only")).toHaveText("Reply to Ben only");
      await expect(menu.getByTestId("menu-filter")).toHaveCount(0);
      await page.keyboard.press("Escape");

      // an untouched Reply all becomes a reply to Mei alone, on her newest message
      await respond(page, "reply-all");
      await expect.poll(async () => (await draft(id))?.mode).toBe("replyAll");
      await chip("Mei Nakamura").click();
      await menu.getByTestId("person-reply-only").click();
      await expect.poll(() => draft(id)).toMatchObject({ mode: "reply", inReplyToMessageId: meiNewest, ccText: "" });
      expect(await recipientEmails(page, "compose-to")).toEqual([mei.email]);
      // what they then add is theirs; asked again, the same reply goes back to her alone, and Undo brings Ben back
      await page.getByTestId("compose-to").fill(ben.email);
      await page.getByTestId("compose-to").press("Enter");
      expect(await recipientEmails(page, "compose-to")).toEqual([mei.email, ben.email]);
      await page.getByTestId("compose-body").click();
      await page.keyboard.type("Gracias");
      await chip("Mei Nakamura").click();
      await menu.getByTestId("person-reply-only").click();
      await expect(page.getByTestId("snack-message")).toHaveText("The draft now goes only to Mei Nakamura");
      expect(await recipientEmails(page, "compose-to")).toEqual([mei.email]);
      await page.getByTestId("snack-action").click();
      await expect.poll(() => recipientEmails(page, "compose-to")).toEqual([mei.email, ben.email]);
      // pinned, the draft is answered in its card (plan 115): it keeps Ben, and says so rather than quietly writing to both
      await page.getByTestId("compose-pin").click();
      await chip("Mei Nakamura").click();
      await menu.getByTestId("person-reply-only").click();
      await expect(page.getByTestId("snack-message")).toHaveText("Your pinned draft keeps who it goes to: change them there to write to Mei Nakamura alone");
      expect((await draft(id))!.toText).toContain(ben.email);

      // her conversations: the address, sent or received, everywhere
      await chip("Mei Nakamura").click();
      await menu.getByTestId("person-conversations").click();
      await expect(page.getByTestId("search-input")).toHaveValue(mei.email);
      await expect.poll(() => page.evaluate(() => (window as unknown as { __terno: { loadedIds(): number[] } }).__terno.loadedIds())).toContain(id);

      // a new message to her, from the conversation's account
      await chip("Mei Nakamura").click();
      await menu.getByTestId("person-new-message").click();
      await expect.poll(() => draft()).toMatchObject({ mode: "new", toText: `${mei.name} <${mei.email}>` });
      // the menu went with the reader: shortcuts aren't left waiting on it
      expect(await page.evaluate(() => (window as unknown as { __terno: { getApp(): { menuOpen: boolean } } }).__terno.getApp().menuOpen)).toBe(false);
    });
    await scenario("the reply bar after the last message starts a reply to who wrote last", async () => {
      await fresh(page);
      await openRow(page, 0);
      const subject = (await page.getByTestId("reader-subject").textContent())!;
      // the whole first name, no ellipsis that reads as a cut (plan 158)
      await expect(page.getByTestId("quick-reply")).toContainText(/Reply to \S+/);
      await expect(page.getByTestId("quick-reply")).not.toContainText("…");
      // the account it answers from is words, and only when there's a choice: never initials that read as a person
      await expect(page.getByTestId("quick-reply").getByTestId("sender-avatar")).toHaveCount(0);
      const several = (await server.backend.store.accounts.list()).length > 1;
      await expect(page.getByTestId("quick-reply-from")).toHaveCount(several ? 1 : 0);
      if (several) await expect(page.getByTestId("quick-reply-from")).toHaveText(/^from \S/);
      await page.getByTestId("quick-reply").click();
      await expect(page.getByTestId("reader").getByTestId("composer")).toBeVisible();
      await page.getByTestId("compose-show-subject").click();
      await expect(page.getByTestId("compose-subject")).toHaveValue(`Re: ${subject}`);
    });
    await scenario("a message's text, subject and sender are selectable by dragging", async () => {
      await fresh(page);
      await openRow(page, 0);
      const body = page.getByTestId("message").locator(".type-body").first();
      await expect(body).toBeVisible();
      for (const el of [body, page.getByTestId("reader-subject")]) expect(await el.evaluate((e) => getComputedStyle(e).userSelect)).not.toBe("none");
      const box = (await body.boundingBox())!;
      await page.mouse.move(box.x + 2, box.y + 6);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width - 4, box.y + 30, { steps: 8 });
      await page.mouse.up();
      expect((await page.evaluate(() => document.getSelection()?.toString() ?? "")).length).toBeGreaterThan(10);
    });
    await scenario("on desktop (no native menu), the message menu copies the selected text; with nothing selected it has no Copy", async () => {
      await fresh(page);
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await openRow(page, 0);
      const body = page.getByTestId("message").locator(".type-body").first();
      await expect(body).toBeVisible();
      // only the right-click's wantsNativeMenu reads it
      await page.evaluate(() => ((window as { ternoDesktop?: unknown }).ternoDesktop = {}));
      await body.click({ button: "right" });
      await expect(page.getByTestId("message-menu")).toBeVisible();
      await expect(page.getByTestId("message-menu-copy")).toHaveCount(0);
      await page.keyboard.press("Escape");

      const selected = await body.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el.firstChild!);
        range.setEnd(el.firstChild!, 12);
        document.getSelection()!.removeAllRanges();
        document.getSelection()!.addRange(range);
        return document.getSelection()!.toString();
      });
      await body.click({ button: "right", position: { x: 4, y: 6 } });
      await page.getByTestId("message-menu-copy").click();
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(selected);
      await page.evaluate(() => delete (window as { ternoDesktop?: unknown }).ternoDesktop);
    });
  });

});

test.describe("plan 158: the reader's masthead, measure and reply controls", () => {
  const ctx = { clientId: "setup", origin: "dev" as const };
  /** Where the conversation's column has its content, and the toolbar's first glyph and last control. */
  const geometry = (page: Page) => page.evaluate(() => {
    const column = document.querySelector<HTMLElement>("[data-reader-column]")!;
    const box = column.getBoundingClientRect(), style = getComputedStyle(column);
    // everything on the column, List's Back and steps too
    const bar = [...document.querySelectorAll("[data-reader-toolbar] button")].filter((b) => (b as HTMLElement).offsetParent !== null);
    const body = [...document.querySelectorAll("[data-testid=message][data-expanded] .type-body")].at(-1) as HTMLElement;
    const type = getComputedStyle(body);
    const ctx2d = document.createElement("canvas").getContext("2d")!;
    ctx2d.font = `${type.fontWeight} ${type.fontSize} ${type.fontFamily}`;
    const sample = "the quick brown fox jumps over the lazy dog and keeps on running through the field ";
    return {
      left: box.left + parseFloat(style.paddingLeft),
      right: box.right - parseFloat(style.paddingRight),
      glyph: bar[0]!.querySelector("svg")!.getBoundingClientRect().left,
      end: Math.max(...bar.map((b) => (b.closest("[data-slot=button-group]") ?? b.querySelector("svg")!).getBoundingClientRect().right)),
      overflow: bar.some((b) => b.getBoundingClientRect().right > document.querySelector("[data-testid=reader]")!.getBoundingClientRect().right),
      chars: body.getBoundingClientRect().width / (ctx2d.measureText(sample).width / sample.length),
    };
  });

  test("in every design and layout, the toolbar is on the column, and lines are readable", { tag: "@design" }, async ({ app: page, server }) => {
    const id = await ingestConversation(server, { subject: "Una conversación con un asunto de longitud bastante normal", count: 3, now: E2E_NOW });
    const check = async (where: string) => {
      await page.locator("[data-testid=message][data-expanded] .type-body").last().waitFor();
      // the toolbar fits its words when its ResizeObserver runs, a frame after the column took its new width
      await expect.poll(async () => { const g = await geometry(page); return Math.abs(g.end - g.right) <= 1.5; }, `${where}: the toolbar settles on the column`).toBe(true);
      const g = await geometry(page);
      expect(Math.abs(g.glyph - g.left), `${where}: first glyph on the column`).toBeLessThanOrEqual(1);
      expect(Math.abs(g.end - g.right), `${where}: last control on the column`).toBeLessThanOrEqual(1.5);
      expect(g.overflow, where).toBe(false);
      expect(g.chars, `${where}: measure`).toBeLessThanOrEqual(84);
      return g;
    };
    await page.setViewportSize({ width: 1440, height: 900 });
    await selectThread(page, id, 'subject:"Una conversación con un asunto"');
    const wide = await check("split, 1440");
    expect(wide.chars).toBeGreaterThanOrEqual(65);
    await page.setViewportSize({ width: 1100, height: 700 });
    await expect.poll(async () => (await geometry(page)).right - (await geometry(page)).left).toBeLessThan(600);
    await check("split, 1100");

    await server.backend.server.invoke("settings.update", { layout: "list" }, ctx);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await search(page, 'subject:"Una conversación con un asunto"');
    await page.getByTestId("thread-row").first().click();
    await page.getByTestId("reader-close").waitFor();
    await check("list, 1440");
    // (plan 590: beside the list; the steps and × end the column, the checks above)
    await page.setViewportSize({ width: 1100, height: 700 });
    await check("list, 1100");
    // the narrowest the user can make it
    await page.getByTestId("pane-handle-list").focus();
    await page.keyboard.press("End");
    await expect.poll(async () => (await page.getByTestId("list-reading").boundingBox())!.width).toBeLessThan(420);
    await check("list, 1100, its narrowest");
    await page.keyboard.press("Home");
    await page.setViewportSize({ width: 1440, height: 900 });
    // New message is reachable from the reader, wherever this design keeps it
    await page.getByTestId("compose-button").locator("visible=true").first().click();
    await expect(page.getByTestId("compose-title")).toBeVisible();
  });

  test("one way to reply: Reply and Forward in the toolbar in every conversation, Reply all in the bar and Reply's menu where it applies, words as they fit, and Forward never moves", async ({ app: page, server }) => {
    const store = server.backend.store;
    const id = await ingestConversation(server, { subject: "Solo con Yuki", count: 1, now: E2E_NOW });
    const replyAt = async () => (await page.getByTestId("action-reply").boundingBox())!.x;
    const forwardAt = async () => (await page.getByTestId("action-forward").boundingBox())!.x;
    let solo = 0;
    let soloForward = 0;
    const order = () => page.getByTestId("action-reply").locator("xpath=..").locator("button").evaluateAll((items) => items.map((i) => i.getAttribute("data-testid")));
    /** plan 209: the group's look: a raised control, or the ghost look (no fill, sheen, shadow, border or dividers) */
    const groupLook = () => page.getByTestId("action-reply").locator("xpath=..").evaluate((group) => {
      const s = getComputedStyle(group), clear = "rgba(0, 0, 0, 0)";
      // (no shadow: none, or only clear ones)
      const shadowless = s.boxShadow.replaceAll(`${clear} 0px 0px 0px 0px`, "").replace(/[ ,]/g, "") === "" || s.boxShadow === "none";
      return s.backgroundColor === clear && s.backgroundImage === "none" && shadowless && s.borderTopColor === clear && getComputedStyle(group.firstElementChild!).borderRightColor === clear ? "ghost" : "raised";
    });
    await scenario("one other person: no Reply all anywhere, never a dimmed one; no Reply menu; a still works", async () => {
      await selectThread(page, id, 'subject:"Solo con Yuki"');
      await expect(page.getByTestId("action-reply")).toContainText("Reply");
      await expect(page.getByTestId("action-forward")).toHaveAccessibleName("Forward");
      await expect(page.getByTestId("quick-reply-all")).toHaveCount(0);
      // plan 173: Reply opens a menu only where Reply all reaches someone Reply doesn't; here it replies at once
      await expect(page.getByTestId("action-reply")).not.toHaveAttribute("aria-haspopup");
      expect(await order()).toEqual(["action-reply", "action-forward"]);
      solo = await replyAt();
      soloForward = await forwardAt();
      // the only message never folds: nothing would be left to read, so its header is no button, has no chevron and opens nothing
      await expect(page.getByTestId("message").getByTestId("message-toggle")).toHaveCount(0);
      const only = page.getByTestId("message").getByTestId("message-header");
      await expect(only.getByTestId("message-disclosure")).toHaveCount(0);
      await expect(only.locator("button")).toHaveCount(0);
      await only.click();
      await expect(page.getByTestId("message")).toHaveAttribute("data-expanded", "true");
      expect(await groupLook()).toBe("raised");
      await expect(page.getByTestId("action-reply-chevron")).toHaveCount(0);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.keyboard.press("a");
      await expect(page.getByTestId("compose-body")).toBeFocused();
      // plan 209: one active reply surface: while the reply is open in the conversation, the toolbar's group steps back
      await expect.poll(groupLook).toBe("ghost");
      expect(Math.abs((await replyAt()) - solo)).toBeLessThanOrEqual(0.5);
      // put away into its line the draft is still there, but no editor is: the group comes back
      await page.keyboard.type("Hola.");
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("draft-collapsed")).toBeVisible();
      expect(await groupLook()).toBe("raised");
      await page.getByTestId("draft-collapsed").click();
      await expect(page.getByTestId("compose-body")).toBeFocused();
      await expect.poll(groupLook).toBe("ghost");
      await page.getByTestId("compose-discard").click();
      await expect.poll(groupLook).toBe("raised");
      // the menu put away with Esc and Reply clicked while it's still closing: the closing menu doesn't take focus back
      // from the draft, so every letter typed lands in it (plan 158: "Probe" lost its "Pr" to the trigger and to r)
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.getByTestId("action-more").click();
      await expect.poll(() => page.evaluate(() => document.activeElement?.closest("[role=menu]") != null)).toBe(true);
      await page.keyboard.press("Escape");
      await page.getByTestId("action-reply").click();
      await page.emulateMedia({ reducedMotion: "reduce" });
      await expect(page.getByTestId("compose-body")).toBeFocused();
      await page.keyboard.type("Probe text.");
      await expect(page.getByTestId("compose-body")).toContainText("Probe text.");
      await expect(page.getByTestId("compose-body")).toBeFocused();
      await page.getByTestId("compose-discard").click();
    });
    await scenario("someone else on it: Reply all in the bar and in Reply's menu, words on a full column, Forward where it was", async () => {
      const account = (await store.accounts.list())[0]!;
      const yuki = { name: "Yuki", email: "yuki@acme.studio" };
      const { touched } = await store.sync.ingest([{ accountId: account.id, providerMsgId: "three-people", providerThreadId: "three-people", rfcMessageId: "<three-people@e2e.test>", inReplyTo: null, references: [], from: yuki, replyTo: [], to: [{ name: "", email: account.email }], cc: [{ name: "Ana", email: "ana@x.test" }], bcc: [], subject: "Con Ana también", date: E2E_NOW, snippet: "Hola a los dos", bodyText: "Hola a los dos", bodyHtml: null, bodyState: "full", listId: null, isRead: true, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 100 }], { applyFilters: false, now: E2E_NOW, classifier: null });
      await selectThread(page, touched[0]!, 'subject:"Con Ana también"');
      await expect(page.getByTestId("quick-reply-all")).toBeVisible();
      expect(await order()).toEqual(["action-reply", "action-forward"]);
      const words = (id: string) => page.getByTestId(id).locator("span").first().evaluate((el) => el.getBoundingClientRect().width);
      // a full column: Reply and Forward in words; triage is icons at every width, named for screen readers and in tooltips
      for (const id of ["action-reply", "action-forward"]) expect(await words(id), id).toBeGreaterThan(20);
      for (const [id, name] of [["action-archive", "Archive"], ["action-trash", "Delete"]] as const) {
        await expect(page.getByTestId(id)).toHaveAccessibleName(name);
        await expect(page.getByTestId(id)).not.toContainText(name);
      }
      // plan 173 (revised): no extra button; Reply and Forward stand exactly where they do on a one-to-one
      const reply = page.getByTestId("action-reply");
      expect(Math.abs((await forwardAt()) - soloForward)).toBeLessThanOrEqual(0.5);
      expect(Math.abs((await replyAt()) - solo)).toBeLessThanOrEqual(0.5);
      await expect(reply).toHaveAttribute("aria-haspopup", "menu");
      // plan 209: and says so, with a chevron inside it (its room kept on a one-to-one, so the place above holds)
      const chevron = page.getByTestId("action-reply-chevron");
      await expect(chevron).toBeVisible();
      const inside = async () => {
        const [c, r] = [(await chevron.boundingBox())!, (await reply.boundingBox())!];
        const glyph = (await reply.locator("svg").first().boundingBox())!;
        return c.x > glyph.x + glyph.width && c.x + c.width <= r.x + r.width;
      };
      expect(await inside()).toBe(true);
      // Reply itself opens the menu: Reply to the sender, then Reply all saying who it reaches; Esc gives Reply its focus back
      await reply.click();
      const menu = page.getByTestId("reply-options-menu");
      await expect(menu.getByRole("menuitem")).toHaveCount(2);
      await expect(page.getByTestId("reply-options-reply")).toContainText("Reply to Yuki");
      await expect(page.getByTestId("reply-options-all")).toContainText("Reply all");
      await expect(page.getByTestId("reply-options-all-who")).toHaveText("To Yuki, cc Ana");
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
      await expect(reply).toBeFocused();
      // by the keyboard: Reply all opens a draft to everyone, and the draft has the keys
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("reply-options-all")).toBeVisible();
      await page.getByTestId("reply-options-all").click();
      await expect(page.getByTestId("compose-body")).toBeFocused();
      expect(await recipientEmails(page, "compose-to")).toEqual(["yuki@acme.studio"]);
      expect(await recipientEmails(page, "compose-cc")).toEqual(["ana@x.test"]);
      await page.keyboard.type("Probe.");
      await expect(page.getByTestId("compose-body")).toContainText("Probe.");
      await page.getByTestId("compose-discard").click();
      // a narrower reader lets words go by priority (Forward's first, Reply's last), never a control off the column;
      // a word that goes keeps its name for screen readers
      await page.setViewportSize({ width: 1100, height: 700 });
      // a wider list leaves the reader too little for both words
      await page.getByTestId("pane-handle-list").focus();
      for (let i = 0; i < 40 && (await words("action-forward")) > 1; i++) await page.keyboard.press("ArrowRight");
      await expect.poll(() => words("action-forward")).toBeLessThanOrEqual(1);
      await expect(page.getByTestId("action-forward")).toHaveAccessibleName("Forward");
      expect(await words("action-reply")).toBeGreaterThan(20);
      const g = await geometry(page);
      expect(Math.abs(g.end - g.right), "the last control on the column's edge").toBeLessThanOrEqual(1.5);
      expect(g.overflow).toBe(false);
      // plan 209: narrower still, until no word fits: Reply is the plain square, its chevron gone (its room pushed Reply ·
      // Forward past the column at a 421 px reader: Codex review), and the row still ends on the column's edge
      const toolbar = page.locator("[data-reader-toolbar]");
      for (let i = 0; i < 80 && (await toolbar.getAttribute("data-words")) !== "0"; i++) await page.keyboard.press("ArrowRight");
      await expect(toolbar).toHaveAttribute("data-words", "0");
      await expect(chevron).toBeHidden();
      await expect(page.getByTestId("action-reply")).toHaveCSS("width", "32px");
      const tight = await geometry(page);
      expect(Math.abs(tight.end - tight.right), "the last control on the column's edge, words gone").toBeLessThanOrEqual(1.5);
      expect(tight.overflow).toBe(false);
      await page.setViewportSize({ width: 1440, height: 900 });
      await respond(page, "reply-all");
      await expect(page.getByTestId("compose-body")).toBeFocused();
    });
  });

  test("replying in a short window: once the header scrolls away, a line under the toolbar keeps the subject and who it's to", async ({ app: page, server }) => {
    const id = await ingestConversation(server, { subject: "Contexto al responder", count: 4, now: E2E_NOW });
    await page.setViewportSize({ width: 1100, height: 700 });
    await selectThread(page, id, 'subject:"Contexto al responder"');
    const line = page.getByTestId("reader-context");
    await page.getByTestId("expand-all").click();
    // the header in view: no line, and the toolbar keeps its own hairline
    await expect(line).not.toHaveAttribute("data-shown");
    // the subject only just cut by the toolbar's edge: the line covers it, never half a subject (plan 158); a subject taller
    // than the view too (its top is what's watched)
    const subject = page.getByTestId("reader-subject");
    await subject.evaluate((el) => { (el as HTMLElement).style.height = "2000px"; });
    await page.locator("[data-reader-scroller]").evaluate((el) => (el.scrollTop = 12));
    await expect(line).toHaveAttribute("data-shown");
    await page.locator("[data-reader-scroller]").evaluate((el) => (el.scrollTop = 0));
    await expect(line).not.toHaveAttribute("data-shown");
    await subject.evaluate((el) => { (el as HTMLElement).style.height = ""; });
    await page.locator("[data-reader-scroller]").evaluate((el) => (el.scrollTop = 12));
    await expect(line).toHaveAttribute("data-shown");
    await page.locator("[data-reader-scroller]").evaluate((el) => (el.scrollTop = 0));
    await expect(line).not.toHaveAttribute("data-shown");
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("r");
    await expect(page.getByTestId("compose-body")).toBeFocused();
    await page.locator("[data-reader-scroller]").evaluate((el) => (el.scrollTop = el.scrollHeight));
    await expect(line).toHaveAttribute("data-shown");
    await expect(line).toContainText("Contexto al responder");
    await expect(line.getByTestId("reader-context-draft")).toHaveText(/^Reply to /);
    await expect(page.locator("[data-reader-toolbar]").locator("..")).toHaveAttribute("data-context", "");
    await page.locator("[data-reader-scroller]").evaluate((el) => (el.scrollTop = 0));
    await expect(line).not.toHaveAttribute("data-shown");
    // a subject partly gone is gone: the line covers what's left of it (a sliver read as a glitch, plan 158)
    const subjectTop = await page.locator("#reader-subject").evaluate((el) => el.getBoundingClientRect().top - el.closest("[data-reader-scroller]")!.getBoundingClientRect().top);
    await page.locator("[data-reader-scroller]").evaluate((el, by) => (el.scrollTop = by), subjectTop + 6);
    await expect(line).toHaveAttribute("data-shown");
    await page.locator("[data-reader-scroller]").evaluate((el) => (el.scrollTop = 0));
    await expect(line).not.toHaveAttribute("data-shown");
    await page.locator("[data-reader-scroller]").evaluate((el) => (el.scrollTop = el.scrollHeight));
    await expect(line).toHaveAttribute("data-shown");
    // a long reply: an undo far above the view brings its caret below the line, not under it (the editor's own scroll)
    await page.keyboard.type("Una línea\n".repeat(40));
    await page.waitForTimeout(600);
    await page.keyboard.press("Meta+ArrowUp");
    await page.keyboard.type("X");
    await page.waitForTimeout(600);
    await page.keyboard.press("Meta+ArrowDown");
    await page.keyboard.press("Meta+z");
    await expect(page.getByTestId("compose-body")).not.toContainText("XUna");
    const caretBelowLine = () => page.evaluate(() => {
      const range = getSelection()!.getRangeAt(0);
      const caret = range.getClientRects()[0] ?? (range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement!).getBoundingClientRect();
      return Math.round(caret.top - document.querySelector("[data-reader-scroller]")!.getBoundingClientRect().top);
    });
    await expect.poll(caretBelowLine).toBeGreaterThanOrEqual(32);
    // another style's header is another heading: the line follows it, off at the top and back once it's gone
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("Meta+,");
    await page.getByRole("tab", { name: /appearance/i }).click();
    await page.getByTestId("design-card-atelier").click();
    await expect(page.locator("html")).toHaveAttribute("data-design", "atelier");
    await page.keyboard.press("Escape");
    await page.getByTestId("settings-dialog").waitFor({ state: "detached" });
    await page.locator("[data-reader-scroller]").evaluate((el) => (el.scrollTop = 0));
    await expect(line).not.toHaveAttribute("data-shown");
    await page.locator("[data-reader-scroller]").evaluate((el) => (el.scrollTop = el.scrollHeight));
    await expect(line).toHaveAttribute("data-shown");
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test("a message's own actions: answer the one you chose, from its header or a right-click, and what's written comes along", async ({ app: page, server }) => {
    const id = await ingestConversation(server, { subject: "Elegir a cuál responder", count: 3, now: E2E_NOW });
    await selectThread(page, id, 'subject:"Elegir a cuál responder"');
    const messages = page.getByTestId("message");
    // its name is who and when, and a preview cut short: not the whole mail
    await expect(messages.nth(0).getByTestId("message-toggle")).toHaveAccessibleName(/^.{1,160}$/);
    await scenario("they show when you point at a message or Tab to it, the newest's too (the reply bar is below it), in a place kept for them", async () => {
      const opacity = (i: number) => messages.nth(i).getByTestId("message-actions").evaluate((el) => getComputedStyle(el).opacity);
      await page.mouse.move(0, 0);
      await expect.poll(() => opacity(2)).toBe("0");
      // the ⋯ menu alone: the toolbar and the bar are the two ways to reply (plan 158)
      await expect(messages.nth(2).getByTestId("message-reply")).toHaveCount(0);
      expect((await messages.nth(2).getByTestId("message-more").boundingBox())!.height).toBeGreaterThanOrEqual(28);
      await messages.nth(0).getByTestId("message-toggle").click();
      await page.mouse.move(0, 0);
      await expect.poll(() => opacity(0)).toBe("0");
      await messages.nth(0).getByTestId("message-toggle").hover();
      await expect.poll(() => opacity(0)).toBe("1");
      await page.mouse.move(0, 0);
      await messages.nth(0).getByTestId("message-toggle").focus();
      await page.keyboard.press("Tab");
      await expect(messages.nth(0).getByTestId("message-more")).toBeFocused();
      await expect.poll(() => opacity(0)).toBe("1");
    });
    await scenario("Reply to this message, first in an older message's menu, answers that one, with its words quoted", async () => {
      const older = (await messages.nth(0).locator("[id^=msg-body-]").innerText()).trim().split("\n")[0]!;
      await messages.nth(0).getByTestId("message-more").click();
      await expect(page.getByTestId("message-actions-menu").getByRole("menuitem").first()).toHaveText("Reply to this message");
      await page.getByTestId("message-menu-reply").click();
      await expect(page.getByTestId("compose-body")).toBeFocused();
      await page.getByTestId("compose-quote").click();
      await expect(page.getByTestId("composer")).toContainText(older);
    });
    await scenario("a Reply from the menu leaves nothing behind: the menu, opened and closed after, gives focus back", async () => {
      await messages.nth(2).getByTestId("message-more").click();
      await expect.poll(() => page.evaluate(() => document.activeElement?.closest("[role=menu]") != null)).toBe(true);
      await page.keyboard.press("Escape");
      await expect(messages.nth(2).getByTestId("message-more")).toBeFocused();
    });
    await scenario("the ⋯ menu and a right-click offer the same; choosing another message turns the draft to it, keeping the words", async () => {
      await page.getByTestId("compose-body").click();
      await page.keyboard.type("Lo que escribí");
      // the same kind of draft, on another message: the words stay, and the snack says what changed
      await replyToMessage(page, messages.nth(2));
      await expect(page.getByTestId("snack-message")).toHaveText("The draft is now on that message");
      await expect(page.getByTestId("compose-body")).toContainText("Lo que escribí");
      await messages.nth(2).getByTestId("message-more").click();
      await expect(page.getByTestId("message-actions-menu")).toBeVisible();
      await expect(page.getByTestId("message-menu-print")).toBeVisible();
      await page.getByTestId("message-menu-forward").click();
      await expect(page.getByTestId("composer")).toHaveAttribute("data-mode", "forward");
      await expect(page.getByTestId("compose-body")).toContainText("Lo que escribí");
      await messages.nth(1).getByTestId("message-toggle").click({ button: "right" });
      await page.getByTestId("message-menu-reply").click();
      await expect(page.getByTestId("composer")).toHaveAttribute("data-mode", "reply");
      await expect(page.getByTestId("compose-body")).toContainText("Lo que escribí");
    });
  });

  test("a chosen message that's gone: nothing answers another in its place; a draft on one that's gone can still turn to one that's there", async ({ app: page, server }) => {
    const store = server.backend.store;
    const db = sqlDb(store);
    const id = await ingestConversation(server, { subject: "Mensajes que se van", count: 3, now: E2E_NOW });
    await selectThread(page, id, 'subject:"Mensajes que se van"');
    const messages = page.getByTestId("message");
    const idOf = async (i: number) => Number(await messages.nth(i).getAttribute("data-message-id"));
    const [first, last] = [await idOf(0), await idOf(2)];
    const drafted = async () => (await store.drafts.list())[0];
    await scenario("the draft answers the newest; that message goes; Reply on the first still turns the draft, with its words", async () => {
      await page.keyboard.press("r");
      await page.getByTestId("compose-body").click();
      await page.keyboard.type("Lo escrito");
      await expect.poll(async () => (await drafted())?.body_text).toContain("Lo escrito");
      db.run("DELETE FROM messages WHERE id = ?", last);
      await messages.nth(0).getByTestId("message-toggle").click();
      await replyToMessage(page, messages.nth(0));
      await expect(page.getByTestId("snack-message")).toHaveText("The draft is now on that message");
      await expect(page.getByTestId("compose-body")).toContainText("Lo escrito");
      await expect.poll(async () => (await drafted())?.in_reply_to_message_id).toBe(first);
    });
    await scenario("the one chosen is gone: the draft stays as it was, and the person is told", async () => {
      const second = await idOf(1);
      db.run("DELETE FROM messages WHERE id = ?", second);
      await messages.nth(1).getByTestId("message-toggle").click();
      await replyToMessage(page, messages.nth(1));
      await expect(page.getByTestId("snack-message")).toContainText("no longer in this conversation");
      await expect.poll(async () => (await drafted())?.in_reply_to_message_id).toBe(first);
      await expect(page.getByTestId("compose-body")).toContainText("Lo escrito");
    });
  });

  test("a search's steps take a line of their own: the narrowest reader's toolbar is the same with them, every reply control on the column", async ({ app: page, server }) => {
    const id = await ingestConversation(server, { subject: "Ancho mínimo", count: 2, now: E2E_NOW });
    await page.setViewportSize({ width: 1100, height: 700 });
    await page.getByTestId("pane-handle-list").focus();
    for (let i = 0; i < 40; i++) await page.keyboard.press("ArrowRight");
    const toolbar = () => page.locator("[data-reader-toolbar]").evaluate((row) => ({ words: row.getAttribute("data-words"), tight: row.hasAttribute("data-tight"), buttons: [...row.querySelectorAll("button")].map((b) => `${b.dataset.testid}:${Math.round(b.getBoundingClientRect().left)}`) }));
    await selectThread(page, id, 'subject:"Ancho mínimo"');
    const plain = await toolbar();
    await expect(page.getByTestId("reader-matches")).toHaveCount(0);
    await selectThread(page, id, 'subject:"Ancho mínimo" Mensaje');
    await expect(page.getByTestId("reader-matches")).toBeVisible();
    // under the toolbar, out of it: the toolbar keeps its words and every button its place
    await expect(page.locator("[data-reader-toolbar] [data-testid=reader-matches]")).toHaveCount(0);
    const [bar, steps] = [await page.locator("[data-reader-toolbar]").boundingBox(), await page.getByTestId("reader-matches").boundingBox()];
    expect(steps!.y).toBeGreaterThanOrEqual(bar!.y + bar!.height - 0.5);
    expect(await toolbar()).toEqual(plain);
    const g = await geometry(page);
    expect(g.overflow).toBe(false);
    expect(Math.abs(g.end - g.right), "Forward on the column's edge").toBeLessThanOrEqual(1.5);
    await expect(page.getByTestId("action-forward")).toBeInViewport();
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test("a conversation left with one message shows it open, even one folded before the others went", async ({ app: page, server }) => {
    const id = await ingestConversation(server, { subject: "Se queda uno", count: 2, now: E2E_NOW });
    await selectThread(page, id, 'subject:"Se queda uno"');
    const messages = page.getByTestId("message");
    // the newest folded, then the older one goes (deleted on the server, the reader told by a change to the thread)
    await messages.nth(1).getByTestId("message-toggle").click();
    await expect(messages.nth(1).getByTestId("message-toggle")).toHaveAttribute("aria-expanded", "false");
    sqlDb(server.backend.store).run("DELETE FROM messages WHERE id = ?", Number(await messages.nth(0).getAttribute("data-message-id")));
    await server.backend.server.invoke("threads.act", { threadIds: [id], action: "star" }, { clientId: "setup", origin: "dev" as const });
    await expect(messages).toHaveCount(1);
    await expect(messages.first()).toHaveAttribute("data-expanded", "true");
    await expect(messages.first().getByTestId("message-header")).toBeVisible();
    await expect(messages.first().getByTestId("message-disclosure")).toHaveCount(0);
  });

  test("the full-message view covers the conversation: its keys wait, and nothing folds under it", async ({ app: page, server }) => {
    const store = server.backend.store;
    const account = (await store.accounts.list())[0]!;
    const yuki = { name: "Yuki", email: "yuki@acme.studio" };
    const one = (n: number, bodyHtml: string) => ({ accountId: account.id, providerMsgId: `tall-${n}`, providerThreadId: "tall-thread", rfcMessageId: `<tall-${n}@e2e.test>`, inReplyTo: null, references: [], from: yuki, replyTo: [], to: [{ name: "", email: account.email }], cc: [], bcc: [], subject: "Una larga de verdad", date: E2E_NOW - 1000 + n, snippet: "Hola", bodyText: null, bodyHtml, bodyState: "full" as const, listId: null, isRead: true, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 100 });
    // a simple mail's own dark ink (plan 158): themed in the reader, so themed in the full view too, never black left on the page
    // plan 315 (Codex review): a sender's own !important scroller, which the full view's reflow must still open up
    const tall = `<style>.boxed{max-height:40px!important;overflow:auto!important}</style><div class="boxed" id="boxed">${"Boxed line<br>".repeat(8)}</div><div>${Array.from({ length: 1400 }, (_, i) => `<p style="margin:0;height:20px;color:#111">Line ${i}</p>`).join("")}</div>`;
    const { touched } = await store.sync.ingest([one(1, "<p>Corta</p>"), one(2, tall)], { applyFilters: false, now: E2E_NOW, classifier: null });
    await selectThread(page, touched[0]!, 'subject:"Una larga de verdad"');
    await page.getByRole("button", { name: "Show full message", exact: true }).click();
    const scroller = page.locator("[data-full-message-scroller]");
    await expect(scroller.locator("iframe")).toBeVisible();
    const ink = await scroller.locator("iframe").first().evaluate((f) => {
      const d = (f as HTMLIFrameElement).contentDocument!;
      return { p: getComputedStyle(d.querySelector("p")!).color, body: getComputedStyle(d.body).color };
    });
    expect(ink.p).toBe(ink.body);
    const boxed = await scroller.locator("iframe").first().evaluate((f) => {
      const el = (f as HTMLIFrameElement).contentDocument!.getElementById("boxed")!;
      return { maxHeight: getComputedStyle(el).maxHeight, overflow: getComputedStyle(el).overflowY };
    });
    expect(boxed).toEqual({ maxHeight: "none", overflow: "visible" });
    await page.keyboard.press("Shift+E");
    await page.keyboard.press("Shift+P");
    await expect(scroller.locator("iframe")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(scroller).toHaveCount(0);
    await expect(page.getByTestId("message-toggle").first()).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByTestId("expand-all")).toHaveText("Expand all");
  });

  test("plan 295: a darkened mail's full view is themed whole: no theme ink left on a picture or gradient behind it", async ({ app: page, server }) => {
    await server.backend.server.invoke("settings.update", { theme: "dark", darkTheme: "dracula", htmlMailAppearance: "auto" }, { clientId: "setup", origin: "dev" });
    const store = server.backend.store;
    const account = (await store.accounts.list())[0]!;
    // a tall light newsletter (clipped, so it offers the full view) with a white-to-red band the converter leaves as written
    const tall = `<table id="card" style="background-color:#ffffff;width:560px"><tr><td><h1 style="color:#1d5bb0">Boletín</h1><div id="band" style="background-image:linear-gradient(#ffffff, #ee0000);color:#111111">Sobre el degradado</div>${Array.from({ length: 1400 }, (_, i) => `<p style="margin:0;height:20px;color:#222">Line ${i}</p>`).join("")}</td></tr></table>`;
    const { touched } = await store.sync.ingest([{ accountId: account.id, providerMsgId: "dark-tall", providerThreadId: null, rfcMessageId: "<dark-tall@e2e.test>", inReplyTo: null, references: [], from: { name: "Boletín", email: "news@acme.studio" }, replyTo: [], to: [{ name: "", email: account.email }], cc: [], bcc: [], subject: "Un boletín largo", date: E2E_NOW, snippet: "Boletín", bodyText: null, bodyHtml: tall, bodyState: "full", listId: null, isRead: true, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: tall.length }], { applyFilters: false, now: E2E_NOW, classifier: null });
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await selectThread(page, touched[0]!, 'subject:"Un boletín largo"');
    await expect(page.locator("iframe[data-mail]").first()).toHaveAttribute("data-mail", "dark");
    await page.getByRole("button", { name: "Show full message", exact: true }).click();
    const scroller = page.locator("[data-full-message-scroller]");
    await expect(scroller.locator("iframe").first()).toBeVisible();
    const band = async () => {
      for (const frame of await scroller.locator("iframe").all()) {
        const found = await frame.evaluate((f) => {
          const d = (f as HTMLIFrameElement).contentDocument!;
          const el = d.getElementById("band");
          return el && { image: getComputedStyle(el).backgroundImage, color: getComputedStyle(el).color, body: getComputedStyle(d.body).color };
        });
        if (found) return found;
      }
      return null;
    };
    await expect.poll(async () => (await band())?.image).toBe("none");
    const found = (await band())!;
    expect(found.color).toBe(found.body);
    // the theme turns light with the view open: its sections are prepared again from the mail's own colors, never left
    // with the dark ones on paper
    await page.evaluate(() => (window as unknown as { __terno: { updateAppearance(p: object): Promise<unknown> } }).__terno.updateAppearance({ theme: "light" }));
    const card = async () => {
      for (const frame of await scroller.locator("iframe").all()) {
        const bg = await frame.evaluate((f) => {
          const el = (f as HTMLIFrameElement).contentDocument!.getElementById("card");
          return el && getComputedStyle(el).backgroundColor;
        });
        if (bg) return bg;
      }
      return null;
    };
    await expect.poll(card).toBe("rgb(255, 255, 255)");
    await page.keyboard.press("Escape");
  });

  test("plan 314: mail wraps at its words, as Apple Mail: a receipt's amount stays on one line, in the reader and in print; only a table that runs past the frame breaks inside words", async ({ app: page, server }) => {
    const store = server.backend.store;
    const account = (await store.accounts.list())[0]!;
    const one = (key: string, subject: string, bodyHtml: string) => ({ accountId: account.id, providerMsgId: key, providerThreadId: null, rfcMessageId: `<${key}@e2e.test>`, inReplyTo: null, references: [], from: { name: "Grok xAI", email: "receipts@stripe.test" }, replyTo: [], to: [{ name: "", email: account.email }], cc: [], bcc: [], subject, date: E2E_NOW, snippet: subject, bodyText: null, bodyHtml, bodyState: "full" as const, listId: null, isRead: true, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: bodyHtml.length });
    // Stripe's summary row (the description takes width:100%, the amount's cell has no nowrap), and a link too long for any line in another table
    const receipt = `<table width="600" style="width:600px;color:#525f7f"><tr><td style="width:100%;font-size:15px;line-height:24px">Payment to Grok xAI</td><td width="8"> </td><td id="amount" align="right" style="font-size:15px;line-height:24px">$80.00</td></tr></table>`;
    const link = `<table><tr><td>Enlace:</td><td id="link">https://drive.example.test/${"a1b2c3".repeat(80)}</td></tr></table>`;
    const wide = `<table style="min-width:3000px"><tr><td>Hola</td><td>Una tabla más ancha que cualquier ventana</td></tr></table>`;
    const { touched } = await store.sync.ingest([one("wrap-receipt", "Recibo con enlace", receipt + link), one("wrap-wide", "Una tabla ancha", wide)], { applyFilters: false, now: E2E_NOW, classifier: null });
    const frame = page.locator("[data-testid=reader] iframe").first();
    const preview = page.getByTestId("print-preview");
    const reader = () => frame.evaluate(wrapOf, "[data-terno-flow]");
    const printed = () => preview.evaluate(wrapOf, ".body-html");

    await scenario("a receipt's amount beside a width:100% cell keeps its line, while a long link in the same mail breaks; in a narrower frame, and in print", async () => {
      await selectThread(page, touched[0]!, 'subject:"Recibo con enlace"');
      await expect.poll(async () => (await reader()).lines).toBeGreaterThan(0);
      expect(await reader()).toEqual({ lines: 1, link: true, whole: false, inside: true });
      // a frame narrower than the receipt (its table shrinks to it), and back: the amount never stacks
      const size = page.viewportSize()!;
      await page.setViewportSize({ width: 900, height: size.height });
      await expect.poll(() => frame.evaluate((f) => f.getBoundingClientRect().width)).toBeLessThan(600);
      await expect.poll(reader).toEqual({ lines: 1, link: true, whole: false, inside: true });
      await page.setViewportSize(size);
      await expect.poll(reader).toEqual({ lines: 1, link: true, whole: false, inside: true });
      await page.keyboard.press("ControlOrMeta+p");
      await expect(preview).toHaveAttribute("data-ready", "true");
      expect(await printed()).toEqual({ lines: 1, link: true, whole: false, inside: true });
      await page.keyboard.press("Escape");
    });
    await scenario("a table wider than any frame: breaking inside words brings nothing in, so it keeps its words", async () => {
      await selectThread(page, touched[1]!, 'subject:"Una tabla ancha"');
      await expect.poll(async () => (await reader()).inside).toBe(false);
      expect(await reader()).toEqual({ lines: 0, link: false, whole: false, inside: false });
      expect(await frame.evaluate((f) => (f as HTMLIFrameElement).contentDocument!.querySelectorAll("[data-terno-wrap-anywhere]").length)).toBe(0);
    });
  });

  test("plan 315: a mail renders as its sender wrote it: its stylesheet and <body>, a phone layout's width query, Apple Mail's deep quotes, <pre>, and a layout wider than the frame scaled to fit", async ({ app: page, server }) => {
    const store = server.backend.store;
    const account = (await store.accounts.list())[0]!;
    const one = (key: string, subject: string, bodyHtml: string) => ({ accountId: account.id, providerMsgId: key, providerThreadId: null, rfcMessageId: `<${key}@e2e.test>`, inReplyTo: null, references: [], from: { name: "Upstash", email: "news@upstash.test" }, replyTo: [], to: [{ name: "", email: account.email }], cc: [], bcc: [], subject, date: E2E_NOW, snippet: subject, bodyText: null, bodyHtml, bodyState: "full" as const, listId: null, isRead: true, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: bodyHtml.length });
    // a template's sheet in <head>: a code block's box, a hidden preview line, a column a width query stacks; <body>'s own page and font
    const styled = `<html><head><style>.code{background:#fff4e5;padding:8px;font-family:monospace} .preview{display:none} .col{display:inline-block;width:45%} @media (max-width:4000px){.col{display:block!important;width:auto!important}} .scroll{max-height:40px;overflow:auto}</style></head><body bgcolor="#eef4ff" style="font-family:Georgia"><div class="preview">Hidden preview text</div><pre class="code">npm install @upstash/redis@latest</pre><div class="col">Left</div><div class="col">Right</div><div class="scroll">One<br>two<br>three<br>four<br>five</div><pre id="long">${"log-line-without-any-break ".repeat(2)}${"x".repeat(400)}</pre></body></html>`;
    let quote = "<p id='deepest'>The oldest message, long enough to need its own line or two in any column: thanks for the invitation to the call.</p>";
    for (let i = 0; i < 6; i++) quote = `<div>On Nov ${17 - i}, Ana wrote:</div><blockquote type="cite">${quote}</blockquote>`;
    const thread = `<div>Confirmed.</div><div>${quote}</div><div>Sent from my phone</div>`;
    const wide = `<table width="900" style="min-width:900px;background:#ffffff;color:#333333">${Array.from({ length: 30 }, (_, i) => `<tr><td>Line ${i}</td><td></td></tr>`).join("")}<tr><td>Order</td><td id="edge" align="right">Total $80.00</td></tr></table>`;
    const { touched } = await store.sync.ingest([one("css-styled", "Una hoja de estilo", styled), one("css-thread", "Citas de Apple Mail", thread), one("css-wide", "Más ancho que el marco", wide)], { applyFilters: false, now: E2E_NOW, classifier: null });
    const frame = page.locator("[data-testid=reader] iframe").first();

    await scenario("its stylesheet and <body>: the code block's box, the hidden line, the width query's stacked columns, the page and font; <pre> wraps", async () => {
      await selectThread(page, touched[0]!, 'subject:"Una hoja de estilo"');
      await expect.poll(() => frame.evaluate((f) => { const d = (f as HTMLIFrameElement).contentDocument!; return !!d.querySelector(".code"); })).toBe(true);
      expect(await frame.evaluate((f) => {
        const d = (f as HTMLIFrameElement).contentDocument!;
        const css = (sel: string) => getComputedStyle(d.querySelector(sel)!);
        const flow = d.querySelector<HTMLElement>("[data-terno-flow]")!;
        const pad = getComputedStyle(d.body);
        const room = d.documentElement.clientWidth - Number.parseFloat(pad.paddingLeft) - Number.parseFloat(pad.paddingRight);
        return { code: css(".code").backgroundColor, preview: d.querySelector<HTMLElement>(".preview")!.checkVisibility(), col: css(".col").display, page: css("[data-terno-body]").backgroundColor, font: css(".col").fontFamily, inside: flow.scrollWidth <= room + 0.5, sheets: d.querySelectorAll("[data-terno-flow] style").length, inHead: d.head.querySelectorAll("style").length, scroller: css(".scroll").overflowY };
      })).toEqual({ code: "rgb(255, 244, 229)", preview: false, col: "block", page: "rgb(238, 244, 255)", font: "Georgia", inside: true, sheets: 0, inHead: 2, scroller: "clip" });
    });
    await scenario("Apple Mail's quotes, six deep, keep a column to read: the oldest message never narrows to a few letters", async () => {
      await selectThread(page, touched[1]!, 'subject:"Citas de Apple Mail"');
      await expect.poll(() => frame.evaluate((f) => { const d = (f as HTMLIFrameElement).contentDocument!; return !!d.getElementById("deepest"); })).toBe(true);
      const widths = await frame.evaluate((f) => { const d = (f as HTMLIFrameElement).contentDocument!; return ({ deepest: d.getElementById("deepest")!.getBoundingClientRect().width, flow: d.querySelector("[data-terno-flow]")!.getBoundingClientRect().width }); });
      expect(widths.deepest).toBeGreaterThan(widths.flow * 0.75);
    });
    await scenario("a layout wider than the frame is scaled to fit, its right edge on screen, never cut off", async () => {
      await selectThread(page, touched[2]!, 'subject:"Más ancho que el marco"');
      await expect.poll(() => frame.evaluate((f) => { const d = (f as HTMLIFrameElement).contentDocument!; return d.querySelector<HTMLElement>("[data-terno-flow]")!.style.zoom; })).not.toBe("");
      const fit = await frame.evaluate((f) => { const d = (f as HTMLIFrameElement).contentDocument!; return ({ zoom: Number(d.querySelector<HTMLElement>("[data-terno-flow]")!.style.zoom), right: d.getElementById("edge")!.getBoundingClientRect().right, width: d.documentElement.clientWidth }); });
      expect(fit.zoom).toBeLessThan(1);
      expect(fit.zoom).toBeGreaterThanOrEqual(0.5);
      expect(fit.right).toBeLessThanOrEqual(fit.width);
      // its height is the scaled mail's, in the frame's pixels (Codex review: its unscaled extent left a gap below it)
      const height = await frame.evaluate((f) => ({ frame: f.getBoundingClientRect().height, mail: (f as HTMLIFrameElement).contentDocument!.querySelector("[data-terno-flow]")!.getBoundingClientRect().height }));
      expect(height.frame).toBeLessThan(height.mail + 60);
    });
  });

  test("the keyboard through a conversation: N and P go message by message, o and Enter open, ⇧E opens or folds them all", async ({ app: page, server }) => {
    const id = await ingestConversation(server, { subject: "Un hilo largo", count: 7, now: E2E_NOW });
    await selectThread(page, id, 'subject:"Un hilo largo"');
    const toggles = page.getByTestId("message-toggle");
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await scenario("P from the newest steps back, into a folded run if it must, with a tint and no ring; N steps on", async () => {
      await expect(page.getByTestId("more-messages")).toBeVisible();
      await page.keyboard.press("Shift+P");
      await expect(page.getByTestId("more-messages")).toHaveCount(0);
      const target = page.locator("[data-testid=message-toggle]:focus");
      await expect(target).toHaveCount(1);
      await expect(target).toHaveAttribute("data-current", "true");
      expect(await target.evaluate((el) => getComputedStyle(el).boxShadow)).not.toContain("rgb");
      await page.keyboard.press("Shift+N");
      await expect(toggles.last()).toBeFocused();
      // each step keeps its mark: the header it left clears only its own
      await expect(toggles.last()).toHaveAttribute("data-current", "true");
      await page.keyboard.press("Shift+P");
      await expect(toggles.nth(5)).toBeFocused();
      await expect(toggles.nth(5)).toHaveAttribute("aria-expanded", "false");
      await page.keyboard.press("o");
      await expect(toggles.nth(5)).toHaveAttribute("aria-expanded", "true");
      await page.keyboard.press("Enter");
      await expect(toggles.nth(5)).toHaveAttribute("aria-expanded", "false");
    });
    await scenario("⇧E and the header's button open everything, then fold back to the newest", async () => {
      await page.keyboard.press("Shift+E");
      for (const i of [0, 3, 6]) await expect(toggles.nth(i)).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByTestId("expand-all")).toHaveText("Collapse all");
      // folding away the header that held focus: focus goes to the newest, never to nothing
      await toggles.nth(2).focus();
      await page.keyboard.press("Shift+E");
      await expect(page.getByTestId("more-messages")).toBeVisible();
      await expect(toggles.last()).toBeFocused();
      await page.keyboard.press("Shift+E");
      await expect(page.getByTestId("expand-all")).toHaveText("Collapse all");
      // the same from inside a body that closes
      await page.getByTestId("message").nth(1).locator(".type-body").evaluate((el: HTMLElement) => { el.tabIndex = -1; el.focus(); });
      await page.keyboard.press("Shift+E");
      await expect(toggles.last()).toBeFocused();
      await page.keyboard.press("Shift+E");
      await expect(page.getByTestId("expand-all")).toHaveText("Collapse all");
      await page.getByTestId("expand-all").click();
      await expect(page.getByTestId("more-messages")).toBeVisible();
      await expect(toggles.last()).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByTestId("expand-all")).toHaveText("Expand all");
    });
  });

  test("older messages say they open, a Tab reaches them, and history folds the same in plain text and HTML", async ({ app: page, server }) => {
    const store = server.backend.store;
    const id = await ingestConversation(server, { subject: "Con mensajes viejos", count: 3, now: E2E_NOW });
    await scenario("Expand all says they open, and Tab reaches a collapsed header with a ring", async () => {
      await selectThread(page, id, 'subject:"Con mensajes viejos"');
      const closed = page.getByTestId("message-toggle").first();
      await expect(closed).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByTestId("message-count")).toContainText("3 messages");
      await expect(page.getByTestId("expand-all")).toHaveText("Expand all");
      // a collapsed header shows it opens, as an open one shows it closes
      await expect(closed.getByTestId("message-disclosure")).toBeVisible();
      await expect(page.getByTestId("message-toggle").last().getByTestId("message-disclosure")).toHaveClass(/rotate-90/);
      await page.getByTestId("action-forward").focus();
      for (let i = 0; i < 8 && !(await closed.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
      await expect(closed).toBeFocused();
      expect(await closed.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe("none");
      await page.keyboard.press("Enter");
      await expect(closed).toHaveAttribute("aria-expanded", "true");
    });
    await scenario("plan 539: at rest the header says names; an address, the count and an open message's chevron come where the pointer or Tab is, and nothing moves", async () => {
      const opacity = (l: Locator) => l.evaluate((el) => getComputedStyle(el).opacity);
      const open = page.getByTestId("message").last();
      const address = open.getByTestId("sender-address");
      const count = page.getByTestId("message-count");
      const folded = page.locator("[data-testid=message-toggle][aria-expanded=false]").first();
      await page.mouse.move(1, 1);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await expect.poll(() => opacity(address)).toBe("0");
      await expect.poll(() => opacity(count)).toBe("0");
      await expect.poll(() => opacity(open.getByTestId("message-disclosure"))).toBe("0");
      // a folded one keeps its chevron: without it, it didn't read as one that opens (plan 158)
      await expect.poll(() => opacity(folded.getByTestId("message-disclosure"))).toBe("1");
      // and screen readers still hear the address: it's in the header's name
      const email = (await address.textContent())!;
      expect(email).toContain("@");
      await expect(open.getByTestId("message-toggle")).toHaveAccessibleName(new RegExp(email.replace(/[.+]/g, "\\$&")));
      const subject = await page.getByTestId("reader-subject").boundingBox();
      await open.locator("[data-reader-head]").first().hover();
      await expect.poll(() => opacity(address)).toBe("1");
      await expect.poll(() => opacity(open.getByTestId("message-disclosure"))).toBe("1");
      await page.getByTestId("reader-subject").hover();
      await expect.poll(() => opacity(count)).toBe("1");
      expect(await page.getByTestId("reader-subject").boundingBox()).toEqual(subject);
      // Tab reaches Expand all, and it shows
      await page.mouse.move(1, 1);
      await page.getByTestId("action-forward").focus();
      for (let i = 0; i < 8 && !(await page.getByTestId("expand-all").evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
      await expect(page.getByTestId("expand-all")).toBeFocused();
      await expect.poll(() => opacity(count)).toBe("1");
      // an account known only by its address: its diamond alone, the address in its tooltip, on hover or Tab
      const ctx = { clientId: "setup", origin: "dev" as const };
      const account = (await store.accounts.list())[0]!;
      await server.backend.server.invoke("accounts.update", { id: account.id, displayName: account.email.toUpperCase() }, ctx);
      const mark = page.getByTestId("reader-account");
      await expect(mark).toHaveAccessibleName(`In ${account.email}`);
      await expect(mark).toHaveText("");
      await page.getByTestId("action-forward").focus();
      for (let i = 0; i < 4 && !(await mark.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
      await expect(mark).toBeFocused();
      await expect(page.locator("[data-slot=tooltip-content][data-open]")).toHaveText(account.email);
      await server.backend.server.invoke("accounts.update", { id: account.id, displayName: account.displayName }, ctx);
      await expect(mark).toContainText(account.displayName);
    });
    await scenario("my own sent mail, as Terno writes it: the quote is behind the same toggle as plain text's", async () => {
      const account = (await store.accounts.list())[0]!;
      const me = { name: "Luis", email: account.email };
      const yuki = { name: "Yuki", email: "yuki@acme.studio" };
      const base = { accountId: account.id, providerThreadId: "own-quote", replyTo: [], cc: [], bcc: [], subject: "Mi cita", snippet: "Mi respuesta", bodyState: "full" as const, listId: null, isRead: true, isStarred: false, inInbox: true, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 100 };
      const { touched } = await store.sync.ingest([
        { ...base, providerMsgId: "own-quote-1", rfcMessageId: "<own-quote-1@e2e.test>", inReplyTo: null, references: [], from: yuki, to: [me], date: E2E_NOW - 7_200_000, bodyText: "¿Va?", bodyHtml: null, isSent: false },
        { ...base, providerMsgId: "own-quote-2", rfcMessageId: "<own-quote-2@e2e.test>", inReplyTo: "<own-quote-1@e2e.test>", references: ["<own-quote-1@e2e.test>"], from: me, to: [yuki], date: E2E_NOW, bodyText: "Mi respuesta\n\nOn Monday, Yuki wrote:\n> ¿Va?", bodyHtml: '<div>Mi respuesta</div><div><br></div><div>On Monday, Yuki wrote:</div><blockquote style="margin:0 0 0 0.8ex;border-left:2px solid #ccc;padding-left:1ex"><div>¿Va?</div></blockquote>', isSent: true },
      ], { applyFilters: false, now: E2E_NOW, classifier: null });
      await selectThread(page, touched[0]!, 'subject:"Mi cita"');
      const frame = page.getByTestId("message").last().frameLocator("iframe");
      await expect(frame.getByText("Mi respuesta")).toBeVisible();
      await expect(frame.getByText("wrote:")).toHaveCount(0);
      const toggle = page.getByTestId("message").last().getByRole("button", { name: "Show quoted text" });
      await toggle.click();
      await expect(frame.getByText("wrote:")).toBeVisible();
      await expect(page.getByTestId("message").last().getByRole("button", { name: "Hide quoted text" })).toHaveAttribute("aria-expanded", "true");
    });
  });
});

test.describe("plan 37: “Load content” for every remote image the frame would block", () => {
  type Probe = { __terno: { hasRemoteContent(h: string, protocolRelative?: boolean): boolean } };
  test("“Load content”: detection reads the markup as the browser does; an SVG image's encoded scheme", async ({ app: page, server }) => {
    await scenario("detection reads the markup as the browser does, and stays linear on hostile input", async () => {
      const cases: [string, boolean, boolean?][] = [
        ['<img src="https://t.test/p.gif">', true],
        ['<div style="background:url(https://x.test/a.png)">x</div>', true],
        ['<table background="http://t.test/bg.png"><tr><td>x</td></tr></table>', true],
        ['<img src="cid:logo">', false],
        ['<svg><image href="https://t.test/i.png"/></svg>', true],
        ['<svg><image width="1" xlink:href="https://t.test/i.png"/></svg>', true],
        // Codex code review: an entity-encoded scheme, and a quoted ">" before the source
        ['<svg><image href="&#104;ttps://t.test/i.png"/></svg>', true],
        ['<img alt="a > b" src="https://t.test/p.gif">', true],
        ['<a href="https://acme.test/">Acme</a>', false],
        ['<p>see https://acme.test/ or //acme.test</p>', false],
        ['<img src="//t.test/p.gif">', false],
        ['<img src="//t.test/p.gif">', true, true],
        ['<div style="background:url(//t.test/a.png)">x</div>', true, true],
        ['<a href="//acme.test/">Acme</a>', false, true],
        // plan 315 (Codex review): a quoted address with parentheses, a hex escape, and image-set()'s plain strings
        ['<div style="background:url(&quot;https://x.test/a(1).png&quot;)">x</div>', true],
        ['<div style="background:url(&quot;\\68ttps://x.test/a.png&quot;)">x</div>', true],
        ['<div style="background-image:image-set(&quot;https://x.test/a.png&quot; 1x)">x</div>', true],
        ['<div style="background-image:image-set(&quot;data:image/png;base64,AA&quot; 1x)">x</div>', false],
      ];
      const results = await page.evaluate((list) => list.map(([html, , rel]) => (window as unknown as Probe).__terno.hasRemoteContent(html, rel)), cases);
      expect(results).toEqual(cases.map(([, expected]) => expected));
      // (that it stays linear on hostile input is timed alone: reader-input.perf.spec.ts)
    });
    await scenario("an SVG image with an encoded scheme gets the row and its button; the button loads it", async () => {
      await fresh(page);
      const thread = Number(await page.locator("[data-testid=thread-row]").first().getAttribute("data-thread-id"));
      sqlDb(server.backend.store).run("UPDATE message_bodies SET body_html = ? WHERE message_id IN (SELECT id FROM messages WHERE thread_id = ?)", '<p>Logo</p><svg width="10" height="10"><image href="&#104;ttps://svg.test/logo.png" width="10" height="10"/></svg>', thread);
      const hits: string[] = [];
      await page.route(/svg\.test/, (route) => (hits.push(route.request().url()), route.abort()));
      await page.reload();
      await page.locator("[data-ready]").waitFor();
      await openRow(page, 0);
      const row = page.getByTestId("remote-blocked").first();
      await expect(row).toBeVisible();
      expect(hits).toEqual([]);
      await row.getByRole("button", { name: "Load content" }).click();
      await expect.poll(() => hits).toContain("https://svg.test/logo.png");
    });
  });

});
