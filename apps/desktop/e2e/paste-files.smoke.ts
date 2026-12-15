/**
 * Plan 468 on the packaged app: a Finder copy pasted into a draft with ⌘V attaches every file it holds (images go in the
 * text), never the name Chromium offers as text for a file it can't read; one Terno may not read is said, with what to
 * do. A text paste is as before. The pasteboard is written as Finder writes it (one item per file: its URL, its name as
 * text, its icon), and the user's clipboard is put back after (unless they copied something meanwhile).
 */
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { copyTree, seededProfile, closePackaged } from "./packaged-fixture";
import { PACKAGED_APP } from "./packaged-app";

let workdir: string;
let app: ElectronApplication;
let page: Page;
let saved = false;

test.describe.configure({ mode: "serial" });

/**
 * JXA on the general pasteboard. `save <file>` writes its items to a file; `restore <file> <count>` puts them back unless
 * the clipboard changed since `count` (the person copied something meanwhile: theirs stays); `text <s> <count>` copies
 * text and prints the change count, only if the clipboard is still at `count` (else prints "changed").
 */
const PASTEBOARD = String.raw`
ObjC.import('AppKit');
ObjC.import('Foundation');
function run(argv) {
  const pb = $.NSPasteboard.generalPasteboard;
  const [what, ...rest] = argv;
  if (what === 'save') {
    const items = ObjC.unwrap(pb.pasteboardItems) || [];
    const json = JSON.stringify(items.map((it) => (ObjC.unwrap(it.types) || []).map((t) => [ObjC.unwrap(t), ObjC.unwrap(it.dataForType(t).base64EncodedStringWithOptions(0))])));
    $(json).writeToFileAtomicallyEncodingError(rest[0], true, $.NSUTF8StringEncoding, null);
    return String(pb.changeCount);
  }
  if (what === 'restore') {
    if (String(pb.changeCount) !== rest[1]) return 'kept';
    const json = ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(rest[0], $.NSUTF8StringEncoding, null));
    pb.clearContents;
    const items = JSON.parse(json).map((types) => {
      const it = $.NSPasteboardItem.alloc.init;
      for (const [t, b64] of types) it.setDataForType($.NSData.alloc.initWithBase64EncodedStringOptions(b64, 0), t);
      return it;
    });
    if (items.length) pb.writeObjects($(items));
    // read back while this process lives: a JXA write's later items are otherwise gone once it exits
    for (const it of ObjC.unwrap(pb.pasteboardItems) || []) for (const t of ObjC.unwrap(it.types) || []) it.dataForType(t);
    return 'restored';
  }
  if (String(pb.changeCount) !== rest[1]) return 'changed';
  pb.clearContents;
  pb.setStringForType(rest[0], 'public.utf8-plain-text');
  return String(pb.changeCount);
}`;
/**
 * Files copied as Finder copies them: one item per file, each its URL, its name as text and its icon; prints the change
 * count, only if the clipboard is still at TERNO_EXPECT (else prints "changed"). Native: a JXA write's later items are
 * gone once it exits.
 */
const FINDER = String.raw`
import AppKit
import Foundation
let pb = NSPasteboard.general
guard String(pb.changeCount) == ProcessInfo.processInfo.environment["TERNO_EXPECT"] else { print("changed"); exit(0) }
pb.clearContents()
pb.writeObjects(CommandLine.arguments.dropFirst().map { path -> NSPasteboardItem in
  let item = NSPasteboardItem()
  item.setString(URL(fileURLWithPath: path).absoluteString, forType: .fileURL)
  item.setString((path as NSString).lastPathComponent, forType: .string)
  if let icon = NSWorkspace.shared.icon(forFile: path).tiffRepresentation { item.setData(icon, forType: .tiff) }
  return item
})
print(pb.changeCount)
`;
/** the clipboard's change count as the test last left it (saved, then each write): a write only from there */
let written = "";
let wrote = false;
const pasteboard = (what: "save" | "restore" | "text" | "finder", ...args: string[]) => {
  const out = what === "finder"
    ? execFileSync(join(workdir, "finder-copy"), args, { encoding: "utf8", env: { ...process.env, TERNO_EXPECT: written } }).trim()
    : execFileSync("osascript", ["-l", "JavaScript", join(workdir, "pasteboard.js"), what, ...args, ...(what === "text" ? [written] : [])], { encoding: "utf8" }).trim();
  // the person copied something meanwhile: theirs stays, and the run stops rather than write over it
  if (out === "changed") throw new Error("the clipboard changed during the run (something was copied): stopped, leaving it as it is");
  if (what === "finder" || what === "text") wrote = true;
  if (what === "finder" || what === "text" || what === "save") written = out;
  return out;
};

/**
 * ⌘V as the Mac delivers it: the key through the window's input (what main sees, unlike Playwright's keys, which go
 * straight to the page), then the paste the Edit menu's Paste runs on the page.
 */
const pressPaste = () => app.evaluate(({ BrowserWindow }) => {
  const contents = BrowserWindow.getAllWindows()[0]!.webContents;
  contents.sendInputEvent({ type: "keyDown", keyCode: "V", modifiers: ["meta"] });
  contents.sendInputEvent({ type: "keyUp", keyCode: "V", modifiers: ["meta"] });
  contents.paste();
});

/**
 * A file Finder could copy but Terno may not read (a Desktop, Documents or Downloads folder not allowed for Terno): made
 * unreadable after the copy. Unreadable before it, macOS leaves its URL off the clipboard, as no Finder copy does.
 */
const denyAfterCopy = (path: string) => chmodSync(path, 0);

/** a 1×1 PNG */
const DOT = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

test.beforeAll(async () => {
  test.skip(process.platform !== "darwin" || !existsSync(PACKAGED_APP), "run `pnpm dist:mac` first (macOS)");
  workdir = mkdtempSync(join("/tmp", "terno-paste-smoke-"));
  writeFileSync(join(workdir, "pasteboard.js"), PASTEBOARD);
  writeFileSync(join(workdir, "finder-copy.swift"), FINDER);
  execFileSync("swiftc", ["-O", "-o", join(workdir, "finder-copy"), join(workdir, "finder-copy.swift")]);
  pasteboard("save", join(workdir, "clipboard.json"));
  saved = true;
  const profile = join(workdir, "profile");
  seededProfile(profile);
  const env = { ...process.env, TERNO_DEMO: "1", TERNO_TEST_LANGUAGES: "en-US", TERNO_USER_DATA: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.TERNO_DEV_URL;
  const appPath = join(workdir, "Terno.app");
  copyTree(PACKAGED_APP, appPath);
  app = await electron.launch({ executablePath: join(appPath, "Contents/MacOS/Terno"), env });
  page = await app.firstWindow();
  await page.locator("[data-testid=thread-row]").first().waitFor({ timeout: 60_000 });
});

test.afterAll(async () => {
  try {
    await closePackaged(app);
  } finally {
    // the person's clipboard as it was (unless they copied since); said when it can't be
    if (saved && wrote) {
      const how = pasteboard("restore", join(workdir, "clipboard.json"), written);
      if (how !== "restored" && how !== "kept") console.warn(`paste-files.smoke: the clipboard couldn't be put back (${how})`);
    }
  }
  if (workdir) {
    try { chmodSync(join(workdir, "files", "secret.txt"), 0o600); } catch { /* not made */ }
    rmSync(workdir, { recursive: true, force: true });
  }
});

test("a Finder copy pasted with ⌘V attaches its files, puts its picture in the text, and types no name", async () => {
  const dir = join(workdir, "files");
  execFileSync("mkdir", ["-p", dir]);
  writeFileSync(join(dir, "report.pdf"), "%PDF-1.4\n%smoke\n");
  writeFileSync(join(dir, "notes.txt"), "notes");
  writeFileSync(join(dir, "dot.png"), DOT);
  writeFileSync(join(dir, "secret.txt"), "s");

  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("c");
  const body = page.getByTestId("compose-body");
  await body.click();
  await page.keyboard.type("Hello ");
  pasteboard("finder", ...["report.pdf", "notes.txt", "dot.png", "secret.txt"].map((f) => join(dir, f)));
  denyAfterCopy(join(dir, "secret.txt"));
  await pressPaste();

  const chips = page.getByTestId("draft-attachment");
  await expect(chips).toHaveCount(2, { timeout: 15_000 });
  await expect(chips.nth(0)).toContainText("report.pdf");
  await expect(chips.nth(1)).toContainText("notes.txt");
  // (ProseMirror's own separator after an inline node at a line's end is an img too)
  const pictures = body.locator("img:not(.ProseMirror-separator)");
  await expect(pictures).toHaveCount(1);
  await expect(pictures).toHaveAttribute("alt", "dot.png");
  await expect(page.getByTestId("snack-message")).toContainText("isn’t allowed to read secret.txt");
  // nothing typed: not a name, not the icon
  expect((await body.innerText()).trim()).toBe("Hello");
});

test("one file Terno may not read pastes nothing of it (no name, no icon, no empty stand-in) and says what to do", async () => {
  const body = page.getByTestId("compose-body");
  await body.click();
  await page.keyboard.press("End");
  // the last paste's message gone first: this one must say it again
  await page.getByTestId("snack-close").click();
  await expect(page.getByTestId("snack-message")).toHaveCount(0);
  const secret = join(workdir, "files", "secret.txt");
  chmodSync(secret, 0o600);
  pasteboard("finder", secret);
  denyAfterCopy(secret);
  await pressPaste();
  await expect(page.getByTestId("snack-message")).toContainText("isn’t allowed to read secret.txt");
  await expect(page.getByTestId("snack-message")).toContainText("Privacy & Security → Files and Folders");
  expect((await body.innerText()).trim()).toBe("Hello");
  await expect(body.locator("img:not(.ProseMirror-separator)")).toHaveCount(1);
  await expect(page.getByTestId("draft-attachment")).toHaveCount(2);
});

test("a text paste is the text's, as before", async () => {
  const body = page.getByTestId("compose-body");
  await body.click();
  await page.keyboard.press("End");
  pasteboard("text", " and some words");
  await pressPaste();
  await expect(body).toContainText("Hello and some words");
  await expect(page.getByTestId("draft-attachment")).toHaveCount(2);
});
