import type { IncomingMessage } from "@terno/store";
import type { Page } from "@playwright/test";
import { sqlDb } from "../../backend-dev/src/server";
import { E2E_NOW } from "./constants";
import { expect, fresh, rows, scenario, search, test } from "./fixtures";

/** Plan 317: ⌘F in the open conversation. */

const field = (page: Page) => page.getByTestId("reader-find-field");
const count = (page: Page) => page.getByTestId("reader-find-count");
const scrollTop = (page: Page) => page.locator("[data-reader-scroller]").evaluate((el) => el.scrollTop);
/** The current match's text (its pieces together) and whether it shows in the reader. */
const current = (page: Page) =>
  page.getByTestId("reader").evaluate((reader) => {
    const docs = [document, ...[...reader.querySelectorAll("iframe")].flatMap((f) => f.contentDocument ?? [])];
    const pieces = docs.flatMap((d) => [...d.querySelectorAll<HTMLElement>("mark[data-reader-current]")]);
    const first = pieces[0];
    if (!first) return null;
    const frame = first.ownerDocument.defaultView?.frameElement;
    const top = first.getBoundingClientRect().top + (frame ? frame.getBoundingClientRect().top : 0);
    const box = reader.querySelector("[data-reader-scroller]")!.getBoundingClientRect();
    return { text: pieces.map((p) => p.textContent).join(""), inView: top >= box.top && top <= box.bottom };
  });

test("⌘F finds in the open conversation: marks, counts, steps, closes where it was (plan 317)", async ({ app: page, server }) => {
  const accountId = sqlDb(server.backend.store).get<{ id: number }>("SELECT id FROM accounts ORDER BY id LIMIT 1")!.id;
  const filler = "<p>Una línea cualquiera para llenar la pantalla.</p>".repeat(80);
  const mail = (i: number, thread: string, over: Partial<IncomingMessage>): IncomingMessage => ({
    accountId, providerMsgId: `pf-${thread}-${i}`, providerThreadId: `pf-${thread}`, rfcMessageId: `<pf-${thread}-${i}@e2e.test>`, inReplyTo: i ? `<pf-${thread}-${i - 1}@e2e.test>` : null, references: i ? [`<pf-${thread}-${i - 1}@e2e.test>`] : [],
    from: { name: "AcuMicro", email: "info@acu.example" }, to: [{ name: "Luis", email: "luis@else.example" }], cc: [], bcc: [],
    subject: `Zzpf ${thread}`, date: E2E_NOW - (9 - i) * 3_600_000, snippet: "", bodyText: "Sin nada.", bodyHtml: null, bodyState: "full", listId: null,
    isRead: true, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 1000, ...over,
  });
  await server.backend.store.sync.ingest([
    mail(0, "designed", {
      bodyText: null,
      bodyHtml: `<div style="display:none;max-height:0;overflow:hidden">Acupuncture preheader</div><h1>Black Friday + Cyber Monday</h1><p>All live Acupuncture CEU workshops have free registration.</p>${filler}<p>All products are 50% off with the promotional code <u>BLACK</u><b>FRIDAY</b>.</p>${filler}<p>MDERM 201: Microneedling for acne, 2 CA and 2 NCBAHM CEUs. A $425 value.</p>`,
    }),
    mail(0, "plain", { bodyText: "Hola, el zzviejo está en el primero." }),
    mail(1, "plain", { bodyText: "Segundo, sin nada." }),
    mail(2, "plain", { bodyText: "Tercero, sin nada." }),
    mail(3, "plain", { bodyText: "Cuarto: el zzpedido llega el lunes. Zzpedido 4471, el zzpedido sale hoy.\nZzcat zzcat." }),
  ], { applyFilters: false, now: E2E_NOW, classifier: null });
  await fresh(page);
  // (a subject's word: nothing in the body is marked by the search itself)
  await search(page, "subject:zzpf designed");
  await rows(page).first().click();
  const frame = page.getByTestId("reader").locator("iframe");
  await expect(frame).toBeVisible();
  const opened = (text: string) => page.locator("[data-testid=message][data-expanded]").filter({ hasText: text });

  await scenario("⌘F opens the bar with focus in its field; what's typed is marked, counted, the first from the top shown", async () => {
    await expect(page.getByTestId("reader-find")).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+f");
    await expect(field(page)).toBeFocused();
    await expect(count(page)).toHaveText("");
    await page.keyboard.type("acupuncture");
    // the hidden preheader isn't counted: it can't be shown
    await expect(count(page)).toHaveText("1 of 1");
    await field(page).fill("ceu");
    // anywhere in a word: CEU, CEUs
    await expect(count(page)).toHaveText("1 of 2");
    expect(await current(page)).toMatchObject({ text: "CEU", inView: true });
  });

  await scenario("Enter, ⇧Enter, the buttons and ⌘G step and wrap; the reader (never the frame) scrolls to each", async () => {
    await page.keyboard.press("Enter");
    await expect(count(page)).toHaveText("2 of 2");
    await expect.poll(async () => (await current(page))?.inView).toBe(true);
    expect(await scrollTop(page)).toBeGreaterThan(0);
    expect(await frame.evaluate((f: HTMLIFrameElement) => f.contentDocument!.scrollingElement!.scrollTop)).toBe(0);
    await page.keyboard.press("Enter");
    await expect(count(page)).toHaveText("1 of 2");
    await page.keyboard.press("Shift+Enter");
    await expect(count(page)).toHaveText("2 of 2");
    await page.getByTestId("reader-match-next").click();
    await expect(count(page)).toHaveText("1 of 2");
    await page.keyboard.press("ControlOrMeta+g");
    await expect(count(page)).toHaveText("2 of 2");
    await page.keyboard.press("ControlOrMeta+Shift+g");
    await expect(count(page)).toHaveText("1 of 2");
  });

  await scenario("a phrase split by the mail's styling is found, one match; punctuation as written; nothing found says so", async () => {
    await field(page).fill("code blackfriday");
    await expect(count(page)).toHaveText("1 of 1");
    expect(await current(page)).toMatchObject({ text: "code BLACKFRIDAY", inView: true });
    await field(page).fill("$425");
    await expect(count(page)).toHaveText("1 of 1");
    await field(page).fill("zzqxjv");
    await expect(count(page)).toHaveText("No matches");
    await expect(page.getByTestId("reader-match-next")).toBeDisabled();
    await field(page).fill("");
    await expect(count(page)).toHaveText("");
    await expect(frame.contentFrame().locator("mark")).toHaveCount(0);
  });

  await scenario("from inside the mail: ⌘F puts focus back in the field, its text selected; Esc closes, the marks go, focus goes back, nothing scrolls", async () => {
    await field(page).fill("workshops");
    await expect(count(page)).toHaveText("1 of 1");
    await frame.evaluate((f: HTMLIFrameElement) => f.contentDocument!.body.setAttribute("tabindex", "-1"));
    await frame.evaluate((f: HTMLIFrameElement) => f.contentDocument!.body.focus());
    await page.keyboard.press("ControlOrMeta+f");
    await expect(field(page)).toBeFocused();
    expect(await field(page).evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([0, "workshops".length]);
    await field(page).fill("promotional");
    await expect.poll(async () => (await current(page))?.inView).toBe(true);
    const at = await scrollTop(page);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("reader-find")).toHaveCount(0);
    await expect(frame.contentFrame().locator("mark")).toHaveCount(0);
    // (focus was on the mail's body: the frame has it again)
    await expect(frame).toBeFocused();
    expect(await scrollTop(page)).toBe(at);
  });

  await scenario("reopened in the same conversation, the field keeps its phrase, selected; Done closes too", async () => {
    await page.keyboard.press("ControlOrMeta+f");
    await expect(field(page)).toHaveValue("promotional");
    await expect(count(page)).toHaveText("1 of 1");
    await page.getByTestId("reader-find-done").click();
    await expect(page.getByTestId("reader-find")).toHaveCount(0);
  });

  await scenario("another conversation closes the bar and forgets the phrase; a folded message holding it opens only when no open one does", async () => {
    await page.keyboard.press("ControlOrMeta+f");
    await search(page, "subject:zzpf plain");
    await rows(page).first().click();
    await expect(page.getByTestId("reader-find")).toHaveCount(0);
    await expect(opened("zzpedido")).toHaveCount(1);
    await page.keyboard.press("ControlOrMeta+f");
    await expect(field(page)).toHaveValue("");
    // the newest holds it: nothing unfolds
    await page.keyboard.type("zzpedido");
    await expect(count(page)).toHaveText("1 of 3");
    await expect(opened("zzviejo")).toHaveCount(0);
    await field(page).fill("zzviejo");
    await expect(count(page)).toHaveText("1 of 1");
    await expect(page.getByTestId("reader-match")).toHaveText("zzviejo");
    await expect(opened("zzviejo")).toHaveCount(1);
    await page.keyboard.press("Escape");
  });

  await scenario("refining the phrase keeps the match in hand, a later one on the same line too (Codex code review)", async () => {
    await page.keyboard.press("ControlOrMeta+f");
    await field(page).fill("zzc");
    await expect(count(page)).toHaveText("1 of 2");
    await page.keyboard.press("Enter");
    await expect(count(page)).toHaveText("2 of 2");
    await page.keyboard.type("a");
    await expect(count(page)).toHaveText("2 of 2");
  });

  await scenario("an input method's candidates find nothing until it commits (Codex code review)", async () => {
    await field(page).fill("");
    await expect(count(page)).toHaveText("");
    await field(page).evaluate((el: HTMLInputElement) => {
      el.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, "zzcat");
      el.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
    });
    await page.waitForTimeout(150);
    await expect(count(page)).toHaveText("");
    await expect(field(page)).toHaveValue("zzcat");
    await field(page).evaluate((el: HTMLInputElement) => el.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "zzcat" })));
    // (from the match last in hand)
    await expect(count(page)).toHaveText("2 of 2");
  });

  await scenario("Esc from the bar's buttons closes the bar, nothing more; with nothing found ⌘G is still the bar's (Codex code review)", async () => {
    await field(page).fill("zzqxjv");
    await expect(count(page)).toHaveText("No matches");
    expect(await page.evaluate(() => {
      const e = new KeyboardEvent("keydown", { key: "g", metaKey: /Mac/.test(navigator.platform), ctrlKey: !/Mac/.test(navigator.platform), bubbles: true, cancelable: true });
      document.querySelector("[data-testid=reader-find-field]")!.dispatchEvent(e);
      return e.defaultPrevented;
    })).toBe(true);
    await page.getByTestId("reader-find-done").focus();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("reader-find")).toHaveCount(0);
    await expect(opened("zzpedido")).toHaveCount(1);
    // what a search unfolded and the user folded again stays folded when its marks come back
    await search(page, "zzviejo");
    await rows(page).first().click();
    await expect(opened("zzviejo")).toHaveCount(1);
    await page.getByTestId("message").filter({ hasText: "zzviejo" }).getByTestId("message-toggle").click();
    await expect(opened("zzviejo")).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+f");
    await field(page).fill("lunes");
    await page.keyboard.press("Escape");
    await expect(opened("zzviejo")).toHaveCount(0);
  });

  await scenario("a search's marks step aside while the bar is open and come back when it closes, without a scroll", async () => {
    await search(page, "zzpedido");
    await rows(page).first().click();
    await expect(page.getByTestId("reader-matches-count")).toHaveText("1 of 3 in this conversation");
    // (the same conversation: the bar keeps its last phrase, selected, and only its marks show)
    await page.keyboard.press("ControlOrMeta+f");
    await expect(field(page)).toHaveValue("lunes");
    await expect(page.getByTestId("reader-match").filter({ hasText: "zzpedido" })).toHaveCount(0);
    await page.keyboard.type("lunes");
    await expect(count(page)).toHaveText("1 of 1");
    const at = await scrollTop(page);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("reader-matches-count")).toHaveText(/ of 3 in this conversation/);
    await expect(page.getByTestId("reader-match")).toHaveCount(3);
    expect(await scrollTop(page)).toBe(at);
  });
});

test.describe("in List (plan 317, Codex code review)", () => {
  test.use({ layout: "list" });
  test("Close puts the bar away: the conversation opened again shows none until ⌘F, which keeps its phrase", async ({ app: page }) => {
    await rows(page).first().click();
    await expect(page.getByTestId("reader-close")).toBeVisible();
    await page.keyboard.press("ControlOrMeta+f");
    await field(page).fill("e");
    await page.getByTestId("reader-close").click();
    await expect(page.getByTestId("reader-close")).toHaveCount(0);
    await rows(page).first().click();
    await expect(page.getByTestId("reader-close")).toBeVisible();
    await expect(page.getByTestId("reader-find")).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+f");
    await expect(field(page)).toHaveValue("e");
    // Esc from Done closes the bar, never the conversation
    await page.getByTestId("reader-find-done").focus();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("reader-find")).toHaveCount(0);
    await expect(page.getByTestId("reader-close")).toBeVisible();
  });
});
