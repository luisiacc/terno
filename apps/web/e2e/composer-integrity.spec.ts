/**
 * The body keeps exactly what was written (plan 16), through native history and autosave: a line typed at the midpoint of
 * a 10 MB draft, and a native Chromium IME composition. The document, the text on screen and the saved text and HTML are
 * compared after each step. (From plan 18's ghost text runtime suite, which plan 316 removed with the ghost.)
 */
import { createHash } from "node:crypto";
import type { Page } from "@playwright/test";
import type { Node as PMNode } from "prosemirror-model";
import { fromPlainText, toEmailHtml } from "@terno/richtext";
import { sqlDb, type DevServer } from "../../backend-dev/src/server";
import { expect, focusOn, readerShown, rows, test } from "./fixtures";

test.use({ fixedClock: false, trace: "off" });

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** A reply draft with this body on the newest conversation, opened (r) and focused. */
async function openDraft(page: Page, server: DevServer, bodyText: string) {
  const db = sqlDb(server.backend.store);
  const m = db.get<{ id: number; thread_id: number; account_id: number }>("SELECT m.id, m.thread_id, m.account_id FROM messages m JOIN threads t ON t.id = m.thread_id WHERE t.in_inbox = 1 ORDER BY t.last_date DESC, m.date DESC LIMIT 1")!;
  await server.backend.store.drafts.save({ accountId: m.account_id, threadId: m.thread_id, mode: "reply", to: [{ name: "Ana", email: "ana@example.com" }], cc: [], subject: "Re: x", inReplyToMessageId: m.id, bodyText }, Date.now());
  await page.reload();
  await page.locator(".app-panes-carded[data-ready]").waitFor();
  await rows(page).first().dispatchEvent("mousedown");
  await readerShown(page, 8_000);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("r");
  const editor = page.getByTestId("compose-body");
  await focusOn(page, "compose-body", 60_000);
  return editor;
}

/** What autosave stored, read from the backend. */
async function saved(page: Page, server: DevServer) {
  await expect(page.getByTestId("draft-status")).toHaveAttribute("data-status", "saved", { timeout: 60_000 });
  return (await server.backend.server.invoke("drafts.list", {}, { clientId: "composer-integrity", origin: "dev" }))[0]!;
}

/** Chinese lines: three bytes a character in UTF-8, so a 10 MB draft stays within the 5M-character draft limit (plan 16). */
const CHINESE = "你好，我把会议的笔记发给你，包括我们今天讨论的所有要点和下一步的安排。";
function chineseLines(megabytes: number) {
  const n = Math.ceil((megabytes * 1_000_000) / (new TextEncoder().encode(CHINESE).length + 8));
  return Array.from({ length: n }, (_, i) => `${i} ${CHINESE}`).join("\n");
}

test("a line typed at the midpoint of a 10 MB draft: the document, the screen and the saved draft, through undo and redo", async ({ app: page, server }) => {
  test.setTimeout(180_000);
  const lines = chineseLines(10).split("\n");
  const index = Math.floor(lines.length / 2);
  const body = await openDraft(page, server, lines.join("\n"));
  // the caret at the end of the middle line, set in the editor's state (a DOM selection would race the editor reading it)
  expect(await page.evaluate((i) => (window as unknown as { __terno: { setComposerCaret(i: number): boolean } }).__terno.setComposerCaret(i), index)).toBe(true);
  await page.keyboard.press("Enter");
  await page.keyboard.type("Could you take a look", { delay: 30 });
  lines.splice(index + 1, 0, "Could you take a look");
  const check = async () => {
    // digests: the document itself takes seconds to cross from the page, each time
    const actual = await body.evaluate(async (root) => {
      const doc = (root as unknown as { pmViewDesc: { node: PMNode } }).pmViewDesc.node;
      const digest = async (text: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");
      return { json: await digest(JSON.stringify(doc.toJSON())), text: await digest([...root.querySelectorAll("p")].map((p) => p.textContent).join("\n")) };
    });
    const expected = lines.join("\n");
    expect(actual.json, "the document").toBe(sha256(JSON.stringify(fromPlainText(expected).toJSON())));
    expect(actual.text, "the text on screen").toBe(sha256(expected));
    await expect(body).toBeFocused();
    const draft = await saved(page, server);
    expect(draft.bodyText).toBe(expected);
    expect(draft.bodyHtml).toBe(toEmailHtml(fromPlainText(expected)));
  };
  await check();
  await page.keyboard.press("ControlOrMeta+z");
  lines.splice(index + 1, 1);
  await check();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  lines.splice(index + 1, 0, "Could you take a look");
  await check();
});

test("a native Chromium IME composition is kept exactly, through undo, redo and autosave", async ({ app: page, server }) => {
  const body = await openDraft(page, server, "");
  await page.keyboard.type("Could you take a", { delay: 30 });
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Input.imeSetComposition", { text: "漢字", selectionStart: 2, selectionEnd: 2 });
    await cdp.send("Input.insertText", { text: "漢字" });
  } finally {
    await cdp.detach();
  }
  const expected = "Could you take a漢字";
  await expect(body).toHaveText(expected);
  await expect(body).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(body).not.toHaveText(expected);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(body).toHaveText(expected);
  const actual = await body.evaluate((root) => (root as unknown as { pmViewDesc: { node: PMNode } }).pmViewDesc.node.toJSON());
  expect(actual).toEqual(fromPlainText(expected).toJSON());
  const draft = await saved(page, server);
  expect(draft.bodyText).toBe(expected);
  expect(draft.bodyHtml).toBe(toEmailHtml(fromPlainText(expected)));
});
