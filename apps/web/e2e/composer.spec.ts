/**
 * Plan 16: the rich composer: select text and click (or press the shortcut) applies to exactly
 * the selection, a caret sets what is typed next, the bar shows the state at
 * the caret; links, paste, undo, folding, keyboard and axe; drafts keep their
 * formatting; a stored hostile body runs and loads nothing.
 */
import type { Locator, Page } from "@playwright/test";
import { sqlDb } from "../../backend-dev/src/server";
import { expect, focusList, openRow, test, scenario, freshNoDrafts, stripItem } from "./fixtures";

// the format bar's controls are what this drives (plan 158: closed by default)
test.use({ formatBar: true });

const body = (page: Page) => page.getByTestId("compose-body");
const ctx = { clientId: "setup", origin: "dev" as const };

/** r on the first conversation, then a few words typed (focus in the body). */
async function reply(page: Page, text = "Hola Ana, gracias por la propuesta del viernes.") {
  await openRow(page, 0);
  await focusList(page);
  await page.keyboard.press("r");
  await expect(body(page)).toBeFocused();
  if (text) await page.keyboard.type(text);
}

/** Selects the first occurrence of `text` in the body, the way a drag would (a DOM selection the editor reads). */
async function select(page: Page, text: string) {
  // set it again on each check: a re-render settling (a save's answer, a tooltip) may land on the first one
  await expect
    .poll(() =>
      body(page).evaluate((root, text) => {
        (root as HTMLElement).focus();
        // the text may span several nodes (marks split it): map the match onto them
        const nodes: Text[] = [];
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) nodes.push(walker.currentNode as Text);
        const all = nodes.map((n) => n.data).join("");
        const at = all.indexOf(text);
        if (at < 0) throw new Error(`no "${text}" in the body`);
        const point = (offset: number, end: boolean): [Text, number] => {
          let seen = 0;
          for (const n of nodes) {
            if (offset < seen + n.data.length || (end && offset === seen + n.data.length)) return [n, offset - seen];
            seen += n.data.length;
          }
          const last = nodes[nodes.length - 1]!;
          return [last, last.data.length];
        };
        const sel = getSelection()!;
        if (sel.toString() !== text) {
          const range = document.createRange();
          range.setStart(...point(at, false));
          range.setEnd(...point(at + text.length, true));
          sel.removeAllRanges();
          sel.addRange(range);
          return "";
        }
        return sel.toString();
      }, text),
    )
    .toBe(text);
  // the editor reads the DOM selection on selectionchange
  await page.waitForTimeout(30);
}

/** The body's HTML, without ProseMirror's own attributes. */
const html = (page: Page) => body(page).evaluate((el) => el.innerHTML.replace(/ class="[^"]*"| rel="[^"]*"/g, "").replace(/<br class="ProseMirror-trailingBreak">/g, ""));
const pressed = (l: Locator) => expect(l).toHaveAttribute("aria-pressed", "true");
const notPressed = (l: Locator) => expect(l).toHaveAttribute("aria-pressed", "false");

test.describe("formatting the selection", () => {
  test("selection toolbar: a hidden bar, keyboard and pointer formatting, links and dismissal", { tag: "@design" }, async ({ app: page }) => {
    await reply(page);
    const popup = page.getByTestId("selection-toolbar");
    const toggle = page.getByTestId("format-toggle");
    await select(page, "propuesta");
    await expect(popup).toHaveCount(0);
    await toggle.click();
    await expect(popup).toBeInViewport();
    await expect(popup.getByRole("button")).toHaveCount(9);
    await popup.getByTestId("format-bold").click();
    await expect(body(page).locator("b")).toHaveText("propuesta");
    await expect(body(page)).toBeFocused();
    await pressed(popup.getByTestId("format-bold"));
    await page.keyboard.press("Alt+F10");
    await expect(popup.getByTestId("format-bold")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await expect(body(page).locator("i")).toHaveText("propuesta");
    await page.keyboard.press("Escape");
    await expect(popup).toHaveCount(0);
    await expect(body(page)).toBeFocused();
    await select(page, "gracias");
    await popup.getByTestId("selection-link").click();
    await expect(page.getByTestId("link-text")).toHaveValue("gracias");
    await expect(popup).toHaveCount(0);
    await page.getByTestId("link-url").fill("https://example.org/");
    await page.keyboard.press("Enter");
    await select(page, "gracias");
    await expect(page.getByTestId("link-bubble")).toHaveCount(0);
    await expect(popup.getByTestId("selection-link-open")).toHaveAccessibleName(/example.org/);
    await popup.getByTestId("selection-link-remove").click();
    await expect(body(page).locator("a")).toHaveCount(0);
    await page.keyboard.press("ArrowRight");
    await expect(popup).toHaveCount(0);
    await page.keyboard.press("Shift+ArrowLeft");
    await expect(popup).toBeVisible();
    await page.keyboard.press("Alt+F10");
    await expect(popup.getByTestId("format-bold")).toBeFocused();
    await toggle.click();
    await expect(body(page)).toBeFocused();
    await expect(popup).toHaveCount(0);
    await expect(page.getByTestId("format-bar")).toBeVisible();
  });

  test("selection toolbar sizes text and switches lists and quotes without losing the range", { tag: "@design" }, async ({ app: page }) => {
    await page.setViewportSize({ width: 1100, height: 700 });
    await reply(page, "Agenda");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Review");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Next steps");
    await page.getByTestId("format-toggle").click();
    await select(page, "Agenda");
    const popup = page.getByTestId("selection-toolbar");
    const size = popup.getByTestId("format-size");
    await size.click();
    await expect(page.getByTestId("format-size-menu")).toBeInViewport();
    await page.getByTestId("format-size-large").click();
    await expect(body(page).locator("[data-rt-size=large]")).toHaveText("Agenda");
    await expect(body(page)).toBeFocused();
    await expect(page.getByTestId("format-size-menu")).toHaveCount(0);
    await size.press("ArrowDown");
    await expect(page.getByTestId("format-size-large")).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("format-size-menu")).toHaveCount(0);
    await expect(popup).toBeInViewport();
    await expect(body(page)).toBeFocused();
    await select(page, "Review");
    await popup.getByTestId("format-bulleted").click();
    await expect(body(page).locator("ul li")).toHaveText(["Review"]);
    await popup.getByTestId("format-numbered").click();
    await expect(body(page).locator("ol li")).toHaveText(["Review"]);
    await popup.getByTestId("format-numbered").click();
    await popup.getByTestId("format-quote").click();
    await expect(body(page).locator("blockquote")).toHaveText("Review");
    await pressed(popup.getByTestId("format-quote"));
    await popup.getByTestId("format-quote").click();
    await expect(body(page).locator("p")).toHaveText(["Agenda", "Review", "Next steps"]);
    // Give the wrapped toolbar enough height, then leave room for only one row.
    await select(page, "Agenda");
    await popup.evaluate((el) => { el.parentElement!.style.width = "248px"; });
    await expect.poll(() => popup.evaluate((el) => {
      const bounds = el.parentElement!.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return box.left >= bounds.left && box.right <= bounds.right && el.scrollWidth <= el.clientWidth;
    })).toBe(true);
    await expect(popup.getByTestId("selection-link")).toBeInViewport();
    await expect(popup.locator("[data-slot=toolbar-separator]")).toHaveCount(0);
    await select(page, "Review");
    await popup.evaluate((el) => {
      const wrap = el.parentElement!;
      wrap.setAttribute("data-draft-scroll", "");
      wrap.style.height = "120px";
    });
    await expect(popup).toHaveCSS("flex-wrap", "nowrap");
    expect(await popup.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expect(popup).toBeVisible();
    await page.keyboard.press("Alt+F10");
    await expect(popup.getByTestId("format-bold")).toBeFocused();
  });

  test("selection toolbar waits for the drag, follows the selected text and leaves on blur", async ({ app: page }) => {
    await focusList(page);
    await page.keyboard.press("c");
    await page.getByTestId("format-toggle").click();
    const editor = body(page);
    const popup = page.getByTestId("selection-toolbar");
    await editor.focus();
    await page.keyboard.press("ControlOrMeta+a");
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(popup).toHaveCount(0);
    await editor.fill("Can we move the review to Friday?");
    const line = await editor.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el.querySelector("p")!);
      return range.getBoundingClientRect().toJSON();
    });
    const y = line.top + line.height / 2;
    await page.mouse.move(line.left, y);
    await page.mouse.down();
    await page.mouse.move(line.right, y, { steps: 8 });
    await expect(popup).toHaveCount(0);
    await page.mouse.up();
    await expect(popup).toBeInViewport();
    const box = (await popup.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(line.bottom);
    await editor.dispatchEvent("pointerdown", { button: 0 });
    await editor.dispatchEvent("dragstart");
    await editor.dispatchEvent("pointercancel");
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(popup).toHaveCount(0);
    await editor.dispatchEvent("dragend");
    await expect(popup).toBeVisible();
    await page.getByTestId("compose-subject").focus();
    await expect(popup).toHaveCount(0);
    await editor.fill("The first paragraph.\n" + "Another line.\n".repeat(48));
    const scroller = page.getByTestId("composer-card").locator("[data-draft-scroll]");
    await scroller.evaluate((el) => { el.scrollTop = 0; });
    await select(page, "first paragraph");
    await expect(popup).toBeInViewport();
    await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect(popup).toBeHidden();
    await scroller.evaluate((el) => { el.scrollTop = 0; });
    await expect(popup).toBeInViewport();
    await page.getByTestId("compose-pin").click();
    await select(page, "first paragraph");
    await expect(popup).toBeInViewport();
    await popup.getByTestId("format-strike").click();
    await expect(editor.locator("s")).toHaveText("first paragraph");
  });

  test("formatting: on a selection, at a caret, by shortcut, as it's typed", async ({ app: page, server }) => {
    await scenario("bold, italic, underline and strikethrough apply to exactly the selected words, and the bar shows them", async () => {
      await reply(page);
      for (const [id, tag] of [["bold", "b"], ["italic", "i"], ["underline", "u"], ["strike", "s"]] as const) {
        await select(page, "propuesta");
        await page.getByTestId(`format-${id}`).click();
        await expect(body(page).locator(tag)).toHaveText("propuesta");
        await pressed(page.getByTestId(`format-${id}`));
      }
      // nothing else changed
      await expect(body(page)).toHaveText("Hola Ana, gracias por la propuesta del viernes.");
      await select(page, "Hola");
      for (const id of ["bold", "italic", "underline", "strike"]) await notPressed(page.getByTestId(`format-${id}`));
      // all of a partly bold selection becomes bold; then all of it off (Word, Docs, Gmail)
      await select(page, "la propuesta");
      await page.getByTestId("format-bold").click();
      await expect(body(page).locator("b")).toHaveText("la propuesta");
      await page.getByTestId("format-bold").click();
      await expect(body(page).locator("b")).toHaveCount(0);
    });
    await scenario("font, size, text color and highlight from their menus; the bar names the font at the caret", async () => {
      await freshNoDrafts(page, server);
      await reply(page);
      await select(page, "propuesta");
      await page.getByTestId("format-font").click();
      await page.getByTestId("format-font-serif").click();
      await expect(body(page).locator("[data-rt-font=serif]")).toHaveText("propuesta");
      await expect(page.getByTestId("format-font")).toContainText("Serif");
      // focus went back to the text, the selection kept
      await expect(body(page)).toBeFocused();
      await page.getByTestId("format-size").click();
      await page.getByTestId("format-size-huge").click();
      await expect(body(page).locator("[data-rt-size=huge]")).toHaveText("propuesta");
      await page.getByTestId("format-color").click();
      await page.getByTestId("swatch-text-red").click();
      await page.getByTestId("swatch-highlight-yellow").click();
      await page.keyboard.press("Escape");
      await expect(body(page).locator("[data-rt-color=red]")).toHaveText("propuesta");
      await expect(body(page).locator("[data-rt-highlight=yellow]")).toHaveText("propuesta");
      await expect(body(page)).toHaveText("Hola Ana, gracias por la propuesta del viernes.");
      // Default and None take them off again
      await select(page, "propuesta");
      await page.getByTestId("format-color").click();
      await page.getByTestId("swatch-text-none").click();
      await page.getByTestId("swatch-highlight-none").click();
      await page.keyboard.press("Escape");
      await expect(body(page).locator("[data-rt-color], [data-rt-highlight]")).toHaveCount(0);
    });
    await scenario("alignment, lists, indent, quote and remove formatting act on the lines of the selection", async () => {
      await freshNoDrafts(page, server);
      await reply(page, "");
      for (const [i, line] of ["uno", "dos", "tres"].entries()) {
        if (i) await page.keyboard.press("Enter");
        await page.keyboard.type(line);
      }
      await select(page, "dos");
      await page.getByTestId("format-align").click();
      await page.getByTestId("format-align-center").click();
      await expect(body(page).locator("p", { hasText: "dos" })).toHaveCSS("text-align", "center");
      await page.getByTestId("format-indent").click();
      await expect(body(page).locator("p", { hasText: "dos" })).toHaveCSS("margin-left", "40px");
      await page.getByTestId("format-outdent").click();
      await expect(body(page).locator("p", { hasText: "dos" })).toHaveCSS("margin-left", "0px");
      await page.getByTestId("format-clear").click();
      await expect(body(page).locator("p", { hasText: "dos" })).toHaveCSS("text-align", "start");
      await page.getByTestId("format-bulleted").click();
      await expect(body(page).locator("ul li")).toHaveText(["dos"]);
      await pressed(page.getByTestId("format-bulleted"));
      // the other list kind switches the list; the same kind takes it off
      await page.getByTestId("format-numbered").click();
      await expect(body(page).locator("ol li")).toHaveText(["dos"]);
      await page.getByTestId("format-numbered").click();
      await expect(body(page).locator("ol, ul")).toHaveCount(0);
      await page.getByTestId("format-quote").click();
      await expect(body(page).locator("blockquote")).toHaveText("dos");
      await pressed(page.getByTestId("format-quote"));
      await page.getByTestId("format-quote").click();
      await expect(body(page).locator("blockquote")).toHaveCount(0);
      await expect(body(page).locator("p")).toHaveText(["uno", "dos", "tres"]);
    });
    await scenario("with a caret, a style is for what is typed next; the bar shows it before anything is typed", async () => {
      await freshNoDrafts(page, server);
      await reply(page, "Normal ");
      await page.keyboard.press("ControlOrMeta+b");
      await pressed(page.getByTestId("format-bold"));
      await page.keyboard.type("fuerte");
      await page.keyboard.press("ControlOrMeta+b");
      await page.keyboard.type(" y ");
      await page.getByTestId("format-italic").click();
      await page.keyboard.type("cursiva");
      await expect(body(page).locator("b")).toHaveText("fuerte");
      await expect(body(page).locator("i")).toHaveText("cursiva");
      await expect(body(page)).toHaveText("Normal fuerte y cursiva");
    });
    await scenario("every shortcut: ⌘B ⌘I ⌘U ⇧⌘X, ⇧⌘7 ⇧⌘8, ⌘] ⌘[, ⌘\\, ⌘Z ⇧⌘Z", async () => {
      await freshNoDrafts(page, server);
      await reply(page, "palabra");
      await select(page, "palabra");
      for (const [key, tag] of [["b", "b"], ["i", "i"], ["u", "u"], ["Shift+x", "s"]] as const) {
        await page.keyboard.press(`ControlOrMeta+${key}`);
        await expect(body(page).locator(tag)).toHaveText("palabra");
      }
      await page.keyboard.press("ControlOrMeta+\\");
      await expect(body(page).locator("b, i, u, s")).toHaveCount(0);
      await page.keyboard.press("ControlOrMeta+Shift+7");
      await expect(body(page).locator("ol li")).toHaveText(["palabra"]);
      await page.keyboard.press("ControlOrMeta+Shift+8");
      await expect(body(page).locator("ul li")).toHaveText(["palabra"]);
      await page.keyboard.press("ControlOrMeta+Shift+8");
      await expect(body(page).locator("ul")).toHaveCount(0);
      await page.keyboard.press("ControlOrMeta+]");
      await expect(body(page).locator("p")).toHaveCSS("margin-left", "40px");
      await page.keyboard.press("ControlOrMeta+[");
      await expect(body(page).locator("p")).toHaveCSS("margin-left", "0px");
      // undo walks back exactly, redo forward again
      await page.keyboard.press("ControlOrMeta+z");
      await expect(body(page).locator("p")).toHaveCSS("margin-left", "40px");
      await page.keyboard.press("ControlOrMeta+Shift+z");
      await expect(body(page).locator("p")).toHaveCSS("margin-left", "0px");
      // the toolbar's undo is the same history
      await page.getByTestId("format-undo").click();
      await expect(body(page).locator("p")).toHaveCSS("margin-left", "40px");
      await page.getByTestId("format-redo").click();
      await expect(body(page).locator("p")).toHaveCSS("margin-left", "0px");
    });
    await scenario("typing - or 1. starts a list; a typed URL becomes a link; ⌘L is the link, ⌘K the palette", async () => {
      await freshNoDrafts(page, server);
      await reply(page, "- uno");
      await expect(body(page).locator("ul li")).toHaveText(["uno"]);
      await page.keyboard.press("Enter");
      await page.keyboard.press("Enter");
      await page.keyboard.type("1. primero");
      await expect(body(page).locator("ol li")).toHaveText(["primero"]);
      await page.keyboard.press("Enter");
      await page.keyboard.press("Enter");
      await page.keyboard.type("mira https://example.com/a ya");
      await expect(body(page).locator("a")).toHaveAttribute("href", "https://example.com/a");
      await expect(body(page).locator("a")).toHaveText("https://example.com/a");
      await page.keyboard.press("ControlOrMeta+l");
      await expect(page.getByTestId("link-popover")).toBeVisible();
      await expect(page.getByRole("dialog", { name: "Commands" })).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("link-popover")).toHaveCount(0);
      await expect(body(page)).toBeFocused();
      // ⌘K in the text is the palette, Insert snippet… among the draft's commands
      await page.keyboard.press("ControlOrMeta+k");
      await expect(page.getByRole("dialog", { name: "Commands" })).toBeVisible();
      await expect(page.getByTestId("palette-draft-snippet")).toBeVisible();
      await expect(page.getByTestId("palette-draft-link")).toContainText(/⌘L|Ctrl\+L/);
      await expect(page.getByTestId("link-popover")).toHaveCount(0);
    });
  });

});

test.describe("links", () => {
  test("links: ⌘L, the button, a URL typed or pasted", async ({ app: page, server }) => {
    await scenario("⌘L links the selection; the bubble opens, edits and removes it; Enter and Esc in the popover never send or collapse", async () => {
      await reply(page);
      await select(page, "propuesta");
      await page.keyboard.press("ControlOrMeta+l");
      const popover = page.getByTestId("link-popover");
      await expect(popover).toBeVisible();
      await expect(page.getByTestId("link-text")).toHaveValue("propuesta");
      await expect(page.getByTestId("link-url")).toBeFocused();
      // Esc closes the popover only: the draft stays open, focus back in the text
      await page.keyboard.press("Escape");
      await expect(popover).toHaveCount(0);
      await expect(page.getByTestId("composer")).toBeVisible();
      await expect(body(page)).toBeFocused();
      await page.keyboard.press("ControlOrMeta+l");
      await page.getByTestId("link-url").fill("javascript:alert(1)");
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("link-error")).toBeVisible();
      await expect(body(page).locator("a")).toHaveCount(0);
      await page.getByTestId("link-url").fill("acme.example/propuesta");
      await page.keyboard.press("Enter");
      await expect(popover).toHaveCount(0);
      await expect(page.getByTestId("composer")).toBeVisible();
      await expect(body(page).locator("a")).toHaveAttribute("href", "https://acme.example/propuesta");
      await expect(body(page).locator("a")).toHaveText("propuesta");
      // the caret inside it shows the bubble
      await body(page).locator("a").click();
      const bubble = page.getByTestId("link-bubble");
      await expect(bubble).toContainText("https://acme.example/propuesta");
      await page.getByTestId("link-bubble-edit").click();
      await page.getByTestId("link-text").fill("la propuesta");
      await page.getByTestId("link-url").fill("ana@example.com");
      await page.getByTestId("link-apply").click();
      await expect(body(page).locator("a")).toHaveAttribute("href", "mailto:ana@example.com");
      await expect(body(page).locator("a")).toHaveText("la propuesta");
      await body(page).locator("a").click();
      await page.getByTestId("link-bubble-remove").click();
      await expect(body(page).locator("a")).toHaveCount(0);
      await expect(body(page)).toContainText("la propuesta");
    });
    await scenario("the Link button with nothing selected inserts the text as a link; a URL pasted over a selection links it", async () => {
      await freshNoDrafts(page, server);
      await reply(page, "Ver ");
      await page.getByTestId("compose-link").click();
      await page.getByTestId("link-text").fill("el plan");
      await page.getByTestId("link-url").fill("https://plan.example");
      await page.getByTestId("link-apply").click();
      await expect(body(page).locator("a")).toHaveText("el plan");
      await page.keyboard.type(" hoy");
      await expect(body(page).locator("a")).toHaveText("el plan");
      await select(page, "hoy");
      await paste(page, { "text/plain": "https://hoy.example/x" });
      await expect(body(page).locator("a", { hasText: "hoy" })).toHaveAttribute("href", "https://hoy.example/x");
    });
    await scenario("Enter right after a typed URL links it and starts the next line (no error thrown)", async () => {
      await freshNoDrafts(page, server);
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await reply(page, "https://example.com/x");
      await page.keyboard.press("Enter");
      await page.keyboard.type("siguiente");
      await expect(body(page).locator("a")).toHaveAttribute("href", "https://example.com/x");
      await expect(body(page).locator("p")).toHaveText(["https://example.com/x", "siguiente"]);
      expect(errors).toEqual([]);
    });
    await scenario("a link with only its address, at a caret, goes in as the address", async () => {
      await freshNoDrafts(page, server);
      await reply(page, "Ver ");
      await page.keyboard.press("ControlOrMeta+l");
      await page.getByTestId("link-url").fill("plan.example");
      await page.keyboard.press("Enter");
      await expect(body(page).locator("a")).toHaveAttribute("href", "https://plan.example");
      await expect(body(page).locator("a")).toHaveText("https://plan.example");
    });
    await scenario("⇧⌘V of a URL over a selection replaces it with the plain URL (no link)", async () => {
      await freshNoDrafts(page, server);
      await reply(page, "uno dos tres");
      await select(page, "dos");
      await page.keyboard.down("Shift");
      await paste(page, { "text/plain": "https://plain.example" });
      await page.keyboard.up("Shift");
      await expect(body(page)).toHaveText("uno https://plain.example tres");
      await expect(body(page).locator("a")).toHaveCount(0);
    });
  });

});

/** A paste event as the browser sends one (the editor reads its clipboardData). */
async function paste(page: Page, data: Record<string, string>) {
  await body(page).evaluate((el, data) => {
    const dt = new DataTransfer();
    for (const [type, value] of Object.entries(data)) dt.setData(type, value);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, data);
}

test.describe("Codex review (plan 16)", () => {
  test("while a send is in flight nothing edits the text: the bar is disabled, its shortcuts and undo do nothing", async ({ app: page }) => {
    await reply(page, "texto que se envía");
    await select(page, "texto");
    await page.evaluate(() => (window as unknown as { __terno: { holdSending(v: boolean): void } }).__terno.holdSending(true));
    await expect(page.getByTestId("format-bar")).toHaveAttribute("data-disabled", "");
    await page.getByTestId("format-bold").click({ force: true });
    await page.getByTestId("format-undo").click({ force: true });
    await page.keyboard.press("ControlOrMeta+b");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(body(page).locator("b")).toHaveCount(0);
    await expect(body(page)).toHaveText("texto que se envía");
    await page.evaluate(() => (window as unknown as { __terno: { holdSending(v: boolean): void } }).__terno.holdSending(false));
    await expect(page.getByTestId("format-bar")).not.toHaveAttribute("data-disabled", "");
  });
});

test.describe("paste", () => {
  test("the format bar and a rich paste", async ({ app: page, server }) => {
    await scenario("rich paste keeps bold, italic, lists and links and drops styles, classes, scripts and images; ⇧⌘V pastes plain text", async () => {
      const requests: string[] = [];
      page.on("request", (r) => {
        if (r.url().includes("tracker.example")) requests.push(r.url());
      });
      await reply(page, "");
      await paste(page, {
        "text/html": '<meta charset="utf-8"><style>p{color:red}</style><p class="x" style="color:#123456;font-size:30px"><b>Negrita</b> y <i>cursiva</i> <span style="font-family:Comic Sans MS">rara</span><img src="https://tracker.example/p.gif" onerror="window.__pwned=1"></p><ul><li>uno</li></ul><a href="https://ok.example">ok</a> <a href="javascript:window.__pwned=1">mal</a><script>window.__pwned=1</script>',
        "text/plain": "Negrita y cursiva rara\nuno\nok mal",
      });
      await expect(body(page).locator("b")).toHaveText("Negrita");
      await expect(body(page).locator("i")).toHaveText("cursiva");
      await expect(body(page).locator("ul li")).toHaveText(["uno"]);
      await expect(body(page).locator("a")).toHaveCount(1);
      await expect(body(page).locator("a")).toHaveAttribute("href", "https://ok.example");
      expect(await html(page)).not.toMatch(/style="[^"]*(30px|#123456|Comic)|<img|class="x"|script/);
      expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
      expect(requests).toEqual([]);
      // plain: the same clipboard, as text (the shift held, as ⇧⌘V does)
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.press("Backspace");
      await page.keyboard.down("Shift");
      await paste(page, { "text/html": "<b>Negrita</b>", "text/plain": "Negrita\n\nsegunda" });
      await page.keyboard.up("Shift");
      await expect(body(page).locator("b")).toHaveCount(0);
      await expect(body(page).locator("p")).toHaveText(["Negrita", "", "segunda"]);
    });
    await scenario("Aa hides and shows it, remembered after a reload; shortcuts work either way", async () => {
      await freshNoDrafts(page, server);
      await reply(page, "texto");
      await expect(page.getByTestId("format-bar")).toBeVisible();
      const toggle = page.getByTestId("format-toggle");
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await toggle.click();
      await expect(page.getByTestId("format-bar")).toHaveCount(0);
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await select(page, "texto");
      await page.keyboard.press("ControlOrMeta+b");
      await expect(body(page).locator("b")).toHaveText("texto");
      await page.reload();
      await page.locator("[data-ready]").waitFor();
      await openRow(page, 0);
      await focusList(page);
      await page.keyboard.press("r");
      await expect(body(page).locator("b")).toHaveText("texto");
      await expect(page.getByTestId("format-bar")).toHaveCount(0);
      await page.getByTestId("format-toggle").click();
      await expect(page.getByTestId("format-bar")).toBeVisible();
    });
    await scenario("one tab stop with arrows between controls; every control has a name; Enter toggles", async () => {
      await freshNoDrafts(page, server);
      await reply(page, "texto");
      await select(page, "texto");
      const bar = page.getByTestId("format-bar");
      await expect(bar).toHaveAttribute("role", "toolbar");
      await expect(bar).toHaveAttribute("aria-label", "Formatting");
      // every control is named
      for (const b of await bar.locator("button").all()) expect(await b.getAttribute("aria-label")).toBeTruthy();
      await page.getByTestId("format-undo").focus();
      await page.keyboard.press("ArrowRight");
      await expect(page.getByTestId("format-redo")).toBeFocused();
      await page.keyboard.press("ArrowRight");
      await expect(page.getByTestId("format-font")).toBeFocused();
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowRight");
      await expect(page.getByTestId("format-bold")).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(body(page).locator("b")).toHaveText("texto");
      // Tab leaves the bar at once (one stop)
      await page.keyboard.press("Tab");
      await expect(bar.locator(":focus")).toHaveCount(0);
    });
  });
});

test.describe("the format bar", () => {
  test("at the narrowest window the bar fits: the least used groups fold under More, bold and lists stay", { tag: "@design" }, async ({ app: page }) => {
    await page.setViewportSize({ width: 980, height: 700 });
    await reply(page, "texto");
    const bar = page.getByTestId("format-bar");
    await expect(page.getByTestId("format-more")).toBeVisible();
    for (const id of ["format-bold", "format-italic", "format-underline", "format-bulleted"]) await expect(page.getByTestId(id)).toBeVisible();
    expect(await bar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await select(page, "texto");
    await page.getByTestId("format-more").click();
    await page.getByTestId("format-more-popover").getByTestId("format-strike").click();
    await expect(body(page).locator("s")).toHaveText("texto");
  });

  test("a highlighted word reads in a dark theme: its ink follows the theme's wash, not the mail's dark ink", async ({ app: page, server }) => {
    await server.backend.server.invoke("settings.update", { theme: "dark" }, ctx);
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await reply(page);
    await select(page, "propuesta");
    await page.getByTestId("format-color").click();
    await page.getByTestId("swatch-highlight-yellow").click();
    await page.keyboard.press("Escape");
    const mark = body(page).locator("[data-rt-highlight=yellow]");
    await expect(mark).toHaveCSS("color", "rgb(241, 243, 244)");
    await expect(mark).toHaveCSS("background-color", "rgb(79, 69, 16)");
  });
});

test.describe("drafts keep their formatting", () => {
  test("drafts keep their formatting", async ({ app: page, server }) => {
    await scenario("autosaved as HTML beside its text, restored after a reload exactly; collapsing keeps undo", async () => {
      await reply(page);
      await select(page, "propuesta");
      await page.keyboard.press("ControlOrMeta+b");
      await expect(page.getByTestId("draft-status")).toHaveAttribute("data-status", "saved");
      const row = sqlDb(server.backend.store).get<{ body_text: string; body_html: string }>("SELECT body_text, body_html FROM drafts ORDER BY id DESC LIMIT 1")!;
      expect(row.body_text).toBe("Hola Ana, gracias por la propuesta del viernes.");
      expect(row.body_html).toBe("<div>Hola Ana, gracias por la <b>propuesta</b> del viernes.</div>");
      // collapse and reopen: the same document, undo still there
      await page.keyboard.press("Escape");
      await page.getByTestId("draft-collapsed").click();
      await expect(body(page).locator("b")).toHaveText("propuesta");
      await page.getByTestId("format-undo").click();
      await expect(body(page).locator("b")).toHaveCount(0);
      await page.getByTestId("format-redo").click();
      await page.reload();
      await page.locator("[data-ready]").waitFor();
      await openRow(page, 0);
      await focusList(page);
      await page.keyboard.press("r");
      await expect(body(page).locator("b")).toHaveText("propuesta");
      await expect(body(page)).toHaveText("Hola Ana, gracias por la propuesta del viernes.");
    });
    await scenario("a plain draft from before opens as its text, untouched until edited", async () => {
      await freshNoDrafts(page, server);
      const db = sqlDb(server.backend.store);
      const m = db.get<{ id: number; thread_id: number; account_id: number }>("SELECT m.id, m.thread_id, m.account_id FROM messages m JOIN threads t ON t.id = m.thread_id WHERE t.in_inbox = 1 ORDER BY t.last_date DESC, m.date DESC LIMIT 1")!;
      const text = "Línea uno\n\n> no es una cita\n  sangría y\ttab";
      await server.backend.store.drafts.save({ accountId: m.account_id, threadId: m.thread_id, mode: "reply", to: [{ name: "", email: "ana@example.com" }], cc: [], subject: "Re: x", bodyText: text, inReplyToMessageId: m.id }, Date.now());
      await page.reload();
      await page.locator("[data-ready]").waitFor();
      await openRow(page, 0);
      await focusList(page);
      await page.keyboard.press("r");
      await expect(body(page).locator("p")).toHaveText(["Línea uno", "", "> no es una cita", "  sangría y\ttab"]);
      await page.waitForTimeout(1200);
      expect(db.get<{ body_text: string; body_html: string }>("SELECT body_text, body_html FROM drafts ORDER BY id DESC LIMIT 1")).toEqual({ body_text: text, body_html: "" });
    });
    await scenario("a stored body with hostile HTML (an import, an agent): nothing runs, nothing loads, its text shows", async () => {
      await freshNoDrafts(page, server);
      const requests: string[] = [];
      page.on("request", (r) => {
        if (r.url().includes("evil.example")) requests.push(r.url());
      });
      const db = sqlDb(server.backend.store);
      const m = db.get<{ id: number; thread_id: number; account_id: number }>("SELECT m.id, m.thread_id, m.account_id FROM messages m JOIN threads t ON t.id = m.thread_id WHERE t.in_inbox = 1 ORDER BY t.last_date DESC, m.date DESC LIMIT 1")!;
      await server.backend.store.drafts.save(
        { accountId: m.account_id, threadId: m.thread_id, mode: "reply", to: [], cc: [], subject: "Re: x", bodyText: "x", bodyHtml: '<div>Hola<img src="https://evil.example/p.gif" onerror="window.__pwned=1"><script>window.__pwned=1</script><a href="javascript:window.__pwned=1">mal</a><iframe src="https://evil.example/f"></iframe><svg onload="window.__pwned=1"></svg></div>', inReplyToMessageId: m.id },
        Date.now(),
      );
      await page.reload();
      await page.locator("[data-ready]").waitFor();
      await openRow(page, 0);
      await focusList(page);
      await page.keyboard.press("r");
      await expect(body(page)).toHaveText("Holamal");
      await expect(body(page).locator("a, img, iframe, svg, script")).toHaveCount(0);
      await page.waitForTimeout(300);
      expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
      expect(requests).toEqual([]);
    });
    await scenario("a key pressed while focus is still moving to the draft goes to the draft (r then Esc, r then typing at once)", async () => {
      await freshNoDrafts(page, server);
      await openRow(page, 0);
      await focusList(page);
      await page.keyboard.press("r");
      await page.keyboard.type("Rápido");
      await expect(body(page)).toHaveText("Rápido");
      await page.keyboard.press("Escape");
      await page.keyboard.press("r");
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("draft-collapsed")).toBeVisible();
      await expect(page.getByTestId("draft-collapsed")).toContainText("Rápido");
    });
  });

});

test.describe("the new message", () => {
  /** c from the list; the To field takes focus. */
  async function compose(page: Page) {
    await focusList(page);
    await page.keyboard.press("c");
    await expect(page.getByTestId("compose-to")).toBeFocused();
  }
  const card = (page: Page) => page.getByTestId("composer-card");
  const box = async (l: Locator) => (await l.boundingBox())!;

  test("the new message's card", async ({ app: page, server }) => {
    await scenario("its foot carries the bar and Aa; formatting there works the same", async () => {
      await compose(page);
      await page.getByTestId("compose-to").fill("ana@example.com");
      await body(page).click();
      await page.keyboard.type("Nuevo ");
      await page.getByTestId("format-underline").click();
      await page.keyboard.type("subrayado");
      await expect(body(page).locator("u")).toHaveText("subrayado");
      await expect(page.getByTestId("format-toggle")).toBeVisible();
      await expect(page.getByTestId("compose-link")).toBeVisible();
    });
    await scenario("the owner: an empty message's card is as tall as it holds, not the pane; it grows as the message does", async () => {
      await freshNoDrafts(page, server);
      await compose(page);
      const pane = await box(page.getByTestId("composer")), empty = await box(card(page));
      expect(pane.y + pane.height - (empty.y + empty.height)).toBeGreaterThan(150);
      expect((await box(body(page))).height).toBeGreaterThanOrEqual(180);
      await body(page).click();
      for (let i = 0; i < 14; i++) { await page.keyboard.type(`línea ${i}`); await page.keyboard.press("Enter"); }
      expect((await box(card(page))).height).toBeGreaterThan(empty.height);
    });
    await scenario("plan 130: a message longer than the pane scrolls inside the card; the bar and Send stay, the line being typed stays between them", async () => {
      await freshNoDrafts(page, server);
      await compose(page);
      await body(page).click();
      for (let i = 0; i < 50; i++) { await page.keyboard.type(`línea ${i}`); await page.keyboard.press("Enter"); }
      await page.keyboard.type("la última");
      const c = await box(card(page)), pane = await box(page.getByTestId("composer")), bar = await box(page.getByTestId("format-bar")), send = await box(page.getByTestId("compose-send"));
      expect(c.y + c.height).toBeLessThanOrEqual(pane.y + pane.height);
      expect(send.y + send.height).toBeLessThanOrEqual(c.y + c.height);
      const scroller = card(page).locator("[data-draft-scroll]");
      expect(await scroller.evaluate((el) => el.scrollHeight > el.clientHeight && el.scrollTop > 0)).toBe(true);
      const caret = await page.evaluate(() => window.getSelection()!.getRangeAt(0).getBoundingClientRect().bottom);
      expect(caret).toBeGreaterThan(bar.y + bar.height);
      expect(bar.y).toBeGreaterThanOrEqual(c.y);
      expect(caret).toBeLessThanOrEqual(send.y);
      // the area around the card has nothing to scroll: one scrollbar, the card's
      expect(await scroller.evaluate((el) => { const outer = el.closest("[data-testid=composer-card]")!.parentElement!.parentElement!; return outer.scrollHeight - outer.clientHeight; })).toBeLessThanOrEqual(0);
    });
    await scenario("plan 130: a link on the last visible line opens its bubble whole, above the link", async () => {
      await freshNoDrafts(page, server);
      await compose(page);
      await body(page).click();
      for (let i = 0; i < 50; i++) { await page.keyboard.type(`línea ${i}`); await page.keyboard.press("Enter"); }
      await page.keyboard.type("el enlace");
      await select(page, "enlace");
      await page.keyboard.press("ControlOrMeta+l");
      await page.getByTestId("link-url").fill("acme.example/propuesta");
      await page.keyboard.press("Enter");
      await expect(body(page).locator("a")).toHaveText("enlace");
      await body(page).locator("a").click();
      const bubble = page.getByTestId("link-bubble");
      await expect(bubble).toBeVisible();
      const b = await box(bubble), scroller = await box(card(page).locator("[data-draft-scroll]"));
      expect(b.y).toBeGreaterThanOrEqual(scroller.y);
      expect(b.y + b.height).toBeLessThanOrEqual(scroller.y + scroller.height);
      const link = await box(body(page).locator("a"));
      expect(b.y + b.height).toBeLessThanOrEqual(link.y);
      // and it works from there
      await page.getByTestId("link-bubble-remove").click();
      await expect(body(page).locator("a")).toHaveCount(0);
    });
    await scenario("plan 130: an open link bubble changes sides as the card's text scrolls, and is never cut off", async () => {
      await freshNoDrafts(page, server);
      await compose(page);
      await body(page).click();
      for (let i = 0; i < 40; i++) { await page.keyboard.type(`línea ${i}`); await page.keyboard.press("Enter"); }
      await page.keyboard.type("el enlace");
      await select(page, "enlace");
      await page.keyboard.press("ControlOrMeta+l");
      await page.getByTestId("link-url").fill("acme.example/propuesta");
      await page.keyboard.press("Enter");
      await page.keyboard.press("ControlOrMeta+End");
      for (let i = 0; i < 40; i++) { await page.keyboard.press("Enter"); await page.keyboard.type(`más ${i}`); }
      const link = body(page).locator("a"), bubble = page.getByTestId("link-bubble"), scroller = card(page).locator("[data-draft-scroll]");
      /** Scrolls so the link's edge meets the scroller's. */
      const scrollLinkTo = (edge: "top" | "bottom") => scroller.evaluate((el, edge) => {
        const a = el.querySelector("[data-testid=compose-body] a")!.getBoundingClientRect(), s = el.getBoundingClientRect();
        el.scrollTop += edge === "bottom" ? a.bottom - s.bottom + 4 : a.top - s.top - 4;
      }, edge);
      const inside = async () => {
        const b = await box(bubble), s = await box(scroller);
        return b.y >= s.y && b.y + b.height <= s.y + s.height;
      };
      await scrollLinkTo("bottom");
      await link.click();
      await expect(bubble).toBeVisible();
      await expect.poll(async () => (await box(bubble)).y + (await box(bubble)).height <= (await box(link)).y).toBe(true);
      expect(await inside()).toBe(true);
      await scrollLinkTo("top");
      await expect.poll(async () => (await box(bubble)).y >= (await box(link)).y + (await box(link)).height).toBe(true);
      expect(await inside()).toBe(true);
      await scrollLinkTo("bottom");
      await expect.poll(async () => (await box(bubble)).y + (await box(bubble)).height <= (await box(link)).y).toBe(true);
      expect(await inside()).toBe(true);
    });
    await scenario("plan 130: Collapse steps away: what's written is kept in the strip, with focus; an untouched one goes, and the list reads on", async () => {
      await freshNoDrafts(page, server);
      await compose(page);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("composer")).toHaveCount(0);
      await expect(page.getByTestId("strip-item")).toHaveCount(0);
      await page.keyboard.press("j");
      await expect(page.locator("[data-testid=thread-row][data-cursor]")).toHaveCount(1);
      await compose(page);
      await page.getByTestId("compose-to").fill("ana@example.com");
      await body(page).click();
      await page.keyboard.type("Lo sigo luego");
      const key = await page.getByTestId("composer").getAttribute("data-draft-key");
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("composer")).toHaveCount(0);
      await expect(page.locator(`[data-testid=strip-item][data-key="${key}"]`)).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(body(page)).toContainText("Lo sigo luego");
    });
    await scenario("plan 130: a very long subject stays in its field; the card keeps its foot in view", async () => {
      await freshNoDrafts(page, server);
      await page.setViewportSize({ width: 980, height: 600 });
      await compose(page);
      await page.getByTestId("compose-subject").fill("Una propuesta larguísima de colaboración ".repeat(12).trim());
      await expect(page.getByTestId("compose-title")).toHaveText("New message");
      await expect(page.getByTestId("compose-send")).toBeInViewport({ ratio: 1 });
      await expect(page.getByTestId("compose-discard")).toBeInViewport({ ratio: 1 });
    });
  });

  test("the new message's card holds its text, Send at its foot; a click below the words writes at their end", { tag: "@variant" }, async ({ app: page }) => {
    await compose(page);
    await body(page).click();
    const toolbar = page.getByTestId("format-bar");
    await expect.poll(() => toolbar.evaluate((bar) => bar.scrollWidth - bar.clientWidth)).toBe(0);
    await toolbar.evaluate((bar) => { bar.parentElement!.style.width = "574px"; });
    await expect(page.getByTestId("format-more")).toBeVisible();
    await expect(page.getByTestId("format-font")).toBeVisible();
    expect(await toolbar.evaluate((bar) => bar.scrollWidth - bar.clientWidth)).toBe(0);
    await toolbar.evaluate((bar) => { bar.parentElement!.style.removeProperty("width"); });
    await page.keyboard.type("Hola");
    const bar = await box(page.getByTestId("format-bar")), c = await box(card(page)), pane = await box(page.getByTestId("composer")), text = await box(body(page));
    // room to write; the owner (after plan 160): the card is as tall as it holds, not the pane's foot ("too tall")
    expect(text.height).toBeGreaterThanOrEqual(180);
    expect(pane.y + pane.height - (c.y + c.height), "the card ends above the pane's foot").toBeGreaterThan(150);
    expect(bar.y + bar.height).toBeLessThanOrEqual(text.y);
    expect(bar.x).toBe((await box(page.getByTestId("compose-send-group"))).x);
    const subject = await box(page.getByTestId("compose-subject"));
    expect(bar.y - (subject.y + subject.height)).toBeGreaterThanOrEqual(12);
    // a click in the empty text below the words goes on writing where they end
    await page.getByTestId("compose-to").click();
    await body(page).click({ position: { x: 40, y: text.height - 12 } });
    await expect(body(page)).toBeFocused();
    await page.keyboard.type(" mundo");
    await expect(body(page)).toHaveText("Hola mundo");
    // the card has no room of its own under the text now (it holds its text): the body's own space is where a click lands
    expect((await box(page.getByTestId("compose-send"))).y - (text.y + text.height)).toBeLessThan(24);
    for (const id of ["compose-send", "compose-send-later", "compose-pin", "compose-discard", "format-toggle", "compose-link"]) await expect(card(page).getByTestId(id)).toBeVisible();
    // nothing left in the strip above it: the only controls are the card's
    expect(await page.getByTestId("composer").locator("button").count()).toBe(await card(page).locator("button").count());
    // the title once: no label repeating it
    await expect(page.getByTestId("composer").getByText("New message", { exact: true })).toHaveCount(1);
  });

  test("plan 158: opened again from the strip, a new message resumes in its text, where the caret was; To while a recipient is missing", async ({ app: page }) => {
    await compose(page);
    await page.keyboard.type("marta@example.com");
    await page.keyboard.press("Enter");
    await body(page).click();
    await page.keyboard.type("Hola Marta, nos vemos");
    await page.keyboard.press("ArrowLeft");
    // (the editor reads a moved caret on the browser's selectionchange: wait for the editor to have had it)
    const read = page.evaluate(() => new Promise((done) => document.addEventListener("selectionchange", () => setTimeout(done, 0), { once: true })));
    await page.keyboard.press("ArrowLeft");
    await read;
    await page.keyboard.press("Escape");
    // where a key would land the moment the body has focus, not once ProseMirror's own focus handler catches up
    await page.evaluate(() => document.addEventListener("focusin", (e) => {
      const w = window as unknown as { __caret?: string };
      if ((e.target as HTMLElement).dataset.testid !== "compose-body" || w.__caret !== undefined) return;
      w.__caret = "";
      queueMicrotask(() => { const s = getSelection()!; w.__caret = `${s.anchorNode?.textContent}@${s.anchorOffset}`; });
    }, true));
    await page.getByTestId("strip-item").click();
    await expect(body(page)).toBeFocused();
    expect(await page.evaluate(() => (window as unknown as { __caret?: string }).__caret)).toBe("Hola Marta, nos vemos@19");
    await page.keyboard.type("_");
    await expect(body(page)).toHaveText("Hola Marta, nos vem_os");
    // nobody to send to yet: that's what needs attention
    await page.keyboard.press("Escape");
    await compose(page);
    await body(page).click();
    await page.keyboard.type("Sin destinatario");
    await page.keyboard.press("Escape");
    // two drafts now: the one with nobody to send to, from the drafts row's dropdown (plan 175)
    await (await stripItem(page, "No recipients yet")).click();
    await expect(page.getByTestId("compose-to")).toBeFocused();
  });

});

test("plan 130: at the narrowest window, in Spanish, with a long status, every control in a new message's foot stays reachable", async ({ app: page, server }) => {
  await server.backend.server.invoke("settings.update", { language: "es" }, ctx);
  await page.addInitScript(() => localStorage.setItem("terno:language", "es"));
  await page.reload();
  await page.locator("[data-ready]").waitFor();
  await expect(page.locator("html")).toHaveAttribute("lang", /^es/);
  await page.setViewportSize({ width: 980, height: 700 });
  await focusList(page);
  await page.keyboard.press("c");
  await page.getByTestId("compose-to").fill("ana@example.com");
  // the longest that row gets: a failed save and its actions
  await page.getByTestId("draft-status").evaluate((el) => { const long = document.createElement("span"); long.textContent = "No se pudo guardar el borrador. Reintentar o guardar una copia aparte"; el.append(long); });
  const c = (await page.getByTestId("composer-card").boundingBox())!;
  // nothing runs off the side (a long From address truncates, the Pin beside it stays)
  expect(await page.getByTestId("composer-card").locator("[data-draft-scroll]").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  for (const id of ["compose-pin", "compose-send", "format-toggle", "compose-link", "compose-discard"]) {
    const b = (await page.getByTestId(id).boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(c.x);
    expect(b.x + b.width).toBeLessThanOrEqual(c.x + c.width);
    expect(b.y + b.height).toBeLessThanOrEqual(c.y + c.height);
  }
});

test("a huge draft skips its lines off screen from the start: nothing reads style or layout while all of them would be styled", async ({ app: page, server }) => {
  // a read then styled every line before content-visibility applied, and every keystroke after cost twice as much
  // (a 2 MB draft: 21 ms to the transaction instead of 12, the frame at 60 ms; plan 16, "Huge drafts")
  await page.addInitScript(() => {
    const w = window as unknown as { __unskipped: string[] };
    w.__unskipped = [];
    const check = (what: string) => {
      const body = document.querySelector<HTMLElement>(".rt-body:not(.rt-huge)");
      if (body && body.childElementCount > 2000) w.__unskipped.push(`${what}\n${new Error().stack}`);
    };
    const style = window.getComputedStyle;
    window.getComputedStyle = function (...args: Parameters<typeof style>) {
      check("getComputedStyle");
      return style.apply(this, args);
    };
    for (const name of ["getBoundingClientRect", "getClientRects"] as const) {
      const read = Element.prototype[name] as (this: Element) => unknown;
      (Element.prototype as unknown as Record<string, unknown>)[name] = function (this: Element) {
        check(name);
        return read.call(this);
      };
    }
    for (const name of ["offsetWidth", "offsetHeight", "offsetTop", "offsetLeft"] as const) {
      const d = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)!;
      Object.defineProperty(HTMLElement.prototype, name, {
        ...d,
        get(this: HTMLElement) {
          check(name);
          return d.get!.call(this);
        },
      });
    }
  });
  const db = sqlDb(server.backend.store);
  const m = db.get<{ id: number; thread_id: number; account_id: number }>("SELECT m.id, m.thread_id, m.account_id FROM messages m JOIN threads t ON t.id = m.thread_id WHERE t.in_inbox = 1 ORDER BY t.last_date DESC, m.date DESC LIMIT 1")!;
  const lines = Array.from({ length: 2500 }, (_, i) => `${i} Hola, te paso las notas de la reunión.`);
  await server.backend.store.drafts.save({ accountId: m.account_id, threadId: m.thread_id, mode: "reply", to: [{ name: "", email: "ana@example.com" }], cc: [], subject: "Re: x", bodyText: lines.join("\n"), inReplyToMessageId: m.id }, Date.now());
  await page.reload();
  await page.locator(".app-panes-carded[data-ready]").waitFor();
  await openRow(page, 0);
  await focusList(page);
  await page.keyboard.press("r");
  await expect(body(page)).toBeFocused();
  await expect(body(page)).toHaveClass(/rt-huge/);
  await page.keyboard.type("Gracias.");
  await expect(body(page).locator("p").last()).toHaveText(`${lines.at(-1)}Gracias.`);
  expect(await page.evaluate(() => (window as unknown as { __unskipped: string[] }).__unskipped)).toEqual([]);
});
