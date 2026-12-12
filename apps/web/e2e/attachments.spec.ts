import { parseRaw } from "@terno/mail";
import { msg } from "@terno/store/conformance";
import type { IncomingMessage } from "@terno/store";
import { readFileSync } from "node:fs";
import { axeBothModes, expect, openRow, selectThread, stabilize, test, respond, respondByKeys } from "./fixtures";
import { sqlDb } from "../../backend-dev/src/server";

test.use({ backendOptions: { smtpCapture: true } });

test("last attachment removal keeps From locked until acknowledgement, then edits autosave across reload", async ({ app: page, server }) => {
  await openRow(page, 0);
  await page.getByTestId("quick-reply").click();
  await page.getByTestId("attachment-input").setInputFiles({ name: "remove.bin", mimeType: "application/octet-stream", buffer: Buffer.from([0, 255, 128]) });
  await expect.poll(async () => JSON.parse((await server.backend.store.drafts.list())[0]?.attachments_json ?? "[]").length).toBe(1);
  await page.reload();
  // From stays out of the way while a reply goes from its conversation's account (plan 158)
  await page.getByTestId("compose-show-from").click();
  const from = page.getByTestId("compose-from");
  await expect(from).toBeDisabled();
  const saved = (await server.backend.store.drafts.list())[0]!;
  const accounts = await server.backend.store.accounts.list();
  const other = accounts.find((a) => a.id !== saved.account_id)!;
  const original = accounts.find((a) => a.id === saved.account_id)!;
  await expect(from.getByText(original.email, { exact: true })).toBeVisible();
  await expect(from).toContainText(original.displayName);
  expect(await from.getAttribute("title")).toContain(original.email);
  const save = server.backend.store.drafts.save;
  let release!: () => void; let reached!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const waiting = new Promise<void>((r) => { reached = r; });
  server.backend.store.drafts.save = async (...args) => {
    if (args[0].id === saved.id && args[0].attachments?.length === 0) { reached(); await gate; }
    return save(...args);
  };
  try {
    await page.getByRole("button", { name: "Remove remove.bin" }).click();
    await expect(from).toBeDisabled();
    await expect(page.getByTestId("compose-body")).toBeFocused();
    await page.keyboard.type("typed during removal");
    await waiting;
    await expect(from).toBeDisabled();
    release();
    await expect(from).toBeEnabled();
    await from.focus();
    await page.keyboard.press("Space");
    await page.getByRole("option", { name: `${other.displayName} · ${other.email}`, exact: true }).click();
    await expect(from).toContainText(other.email);
    await page.getByTestId("compose-body").fill("later edit survives account change");
    await expect.poll(async () => (await server.backend.store.drafts.list())[0]?.body_text).toBe("later edit survives account change");
    expect((await server.backend.store.drafts.list())[0]!.account_id).toBe(other.id);
    await page.reload();
    await expect(page.getByTestId("compose-body")).toHaveText("later edit survives account change");
    await expect(page.getByTestId("compose-from")).toContainText(other.email);
    await expect(page.getByTestId("draft-attachment")).toHaveCount(0);
    await stabilize(page);
    await axeBothModes(page, "[data-testid=composer]");
  } finally { release(); server.backend.store.drafts.save = save; }
});

test("attachments attach/remove/reload/send/download exact bytes", async ({ app: page, server }) => {
  await openRow(page, 0);
  await page.getByTestId("quick-reply").click();
  const bytes = Buffer.from([0, 255, 128, 1, 2, 13, 10]);
  await page.getByTestId("attachment-input").setInputFiles([{ name: "résumé.bin", mimeType: "application/octet-stream", buffer: bytes }, { name: "empty.txt", mimeType: "text/plain", buffer: Buffer.alloc(0) }]);
  await expect(page.getByTestId("draft-attachment")).toHaveCount(2);
  await expect.poll(() => sqlDb(server.backend.store).get<{ n: number }>("SELECT count(*) AS n FROM drafts WHERE json_array_length(attachments_json) = 2")?.n).toBe(1);
  await page.reload();
  await expect(page.getByTestId("draft-attachment")).toHaveCount(2);
  await page.getByRole("button", { name: "Remove empty.txt" }).click();
  await expect(page.getByTestId("draft-attachment")).toHaveCount(1);
  await stabilize(page);
  await axeBothModes(page, "[data-testid=composer]");
  await page.getByTestId("compose-send").click();
  await expect(page.getByTestId("composer")).toHaveCount(0);
  const tile = page.getByTestId("message").last().getByRole("button", { name: "Download résumé.bin" });
  const download = page.waitForEvent("download");
  await tile.click();
  const result = await download;
  await stabilize(page);
  expect(result.suggestedFilename()).toBe("résumé.bin");
  expect(readFileSync((await result.path())!)).toEqual(bytes);
  await expect.poll(() => server.smtp.length).toBe(1);
  expect((await parseRaw(server.smtp[0]!.raw)).attachments[0]!.bytes).toEqual(new Uint8Array(bytes));
  const sent = (await server.backend.store.debug.snapshot()).ops.find((o) => o.kind === "send")!;
  const op = (await server.backend.store.ops.get(sent.id))!;
  expect(JSON.parse(op.payload_json).attachments).toHaveLength(1);
  expect(op.payload_json).not.toContain("dataBase64");
});


test("offline CID consent and forwarding retain exact account-owned bytes; plan 220: the picture isn't listed as a file, its message's menu saves it", async ({ app: page, server }) => {
  const [account] = await server.backend.store.accounts.list();
  const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVuoAAAAASUVORK5CYII=", "base64");
  const now = Date.now();
  const incoming: IncomingMessage = {
    accountId: account!.id, providerMsgId: "inline-bytes", providerThreadId: null, rfcMessageId: "inline@test.com", inReplyTo: null, references: [],
    from: { name: "Image", email: "image@test.com" }, to: [{ name: "Me", email: account!.email }], cc: [], bcc: [], subject: "Attachment fixture", date: now, snippet: "Inline image", bodyText: "Inline image", bodyHtml: '<p>Inline image</p><img src="cid:PHOTO%40TEST" alt="Local photo"><img src="https://pixel.invalid/track" alt="Remote pixel">', bodyState: "full", listId: null,
    isRead: true, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: bytes.length,
    attachments: [{ filename: "photo.png", mime: "image/png", size: bytes.length, contentId: "photo@test", bytes }, { filename: "terms.pdf", mime: "application/pdf", size: 4, contentId: null, bytes: Buffer.from("%PDF") }],
  };
  const { touched } = await server.backend.store.sync.ingest([incoming], { applyFilters: false, now, classifier: null });
  await server.backend.server.invoke("settings.update", { localMode: true }, { clientId: "setup", origin: "dev" });
  await page.reload();
  await page.locator("[data-ready]").waitFor();
  const remote: string[] = [];
  await page.route("https://pixel.invalid/**", async (route) => { remote.push(route.request().url()); await route.abort(); });
  await selectThread(page, touched[0]!, 'subject:"Attachment fixture"');
  const image = page.getByTestId("message").locator("iframe").contentFrame().getByAltText("Local photo");
  // plan 351 (the owner): its own picture shows on its own, nothing asked; the remote pixel still never loads
  await expect(image).toHaveAttribute("src", /^data:image\/png;base64,/);
  await expect(page.getByTestId("inline-load")).toHaveCount(0);
  expect(remote).toEqual([]);
  // plan 220: the picture is in the text, the PDF alone is a file; the message's ⋯ saves the picture, from the keyboard
  await expect(page.getByTestId("attachment")).toHaveText([/terms\.pdf/]);
  await page.getByTestId("message-more").focus();
  await page.keyboard.press("Enter");
  await page.getByTestId("message-menu-images").focus();
  await page.keyboard.press("ArrowRight");
  const picture = page.getByTestId("message-menu-image");
  await expect(picture).toHaveText(["photo.png68 B"]);
  await expect(picture).toBeFocused();
  await axeBothModes(page, "[data-testid=message-menu-image-list]");
  const download = page.waitForEvent("download");
  await page.keyboard.press("Enter");
  const saved = await download;
  expect(saved.suggestedFilename()).toBe("photo.png");
  expect(readFileSync((await saved.path())!)).toEqual(bytes);
  // Forward carries every part, the picture too
  await respond(page, "forward");
  await expect(page.getByTestId("draft-attachment")).toHaveCount(2);
  await page.getByTestId("compose-to").fill("recipient@test.com");
  await page.getByTestId("compose-send").click();
  await expect.poll(() => server.smtp.length).toBe(1);
  expect((await parseRaw(server.smtp[0]!.raw)).attachments.find((a) => a.filename === "photo.png")!.bytes).toEqual(new Uint8Array(bytes));

  // plan 351: in Spam its pictures wait for the click (spam triggers nothing)
  const spam = await server.backend.store.sync.ingest([{ ...incoming, providerMsgId: "inline-spam", rfcMessageId: "inline-spam@test.com", subject: "Spam picture fixture", inInbox: false, isSpam: true }], { applyFilters: false, now: Date.now(), classifier: null });
  await selectThread(page, spam.touched[0]!, 'subject:"Spam picture fixture" in:spam');
  const spamImage = page.getByTestId("message").last().locator("iframe").contentFrame().getByAltText("Local photo");
  await expect(page.getByTestId("inline-load")).toBeVisible();
  await expect(spamImage).not.toHaveAttribute("src", /^data:/);
  await page.getByTestId("inline-load").click();
  await expect(spamImage).toHaveAttribute("src", /^data:image\/png;base64,/);
  expect(remote).toEqual([]);
});


test("sending during attachment staging refuses a partial revision", async ({ app: page, server }) => {
  await openRow(page, 0);
  await page.getByTestId("quick-reply").click();
  const store = server.backend.store;
  const seal = store.attachments.seal;
  let release!: () => void; let reached!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const sealing = new Promise<void>((r) => { reached = r; });
  store.attachments.seal = async (...args) => { reached(); await gate; return seal(...args); };
  try {
    await page.getByTestId("attachment-input").setInputFiles({ name: "racing.bin", mimeType: "application/octet-stream", buffer: Buffer.from([0,255,128]) });
    await sealing;
    await page.getByTestId("compose-body").focus();
    await page.keyboard.press("Meta+Enter");
    await expect(page.getByTestId("composer")).toBeVisible();
    expect((await store.debug.snapshot()).ops.filter((o) => o.kind === "send")).toHaveLength(0);
    release();
    await expect(page.getByTestId("draft-attachment")).toHaveCount(1);
    await page.getByTestId("compose-send").click();
    await expect.poll(() => server.smtp.length).toBe(1);
    expect((await parseRaw(server.smtp[0]!.raw)).attachments[0]!.bytes).toEqual(new Uint8Array([0,255,128]));
  } finally { release(); store.attachments.seal = seal; }
});


test("attachment-only reply survives reload and mode conversion with exact Undo", async ({ app: page, server }) => {
  await openRow(page, 0);
  await page.getByTestId("quick-reply").click();
  const bytes = Buffer.from([0, 255, 128, 13, 10]);
  await page.getByTestId("attachment-input").setInputFiles({ name: "authored.bin", mimeType: "application/octet-stream", buffer: bytes });
  const saved = () => sqlDb(server.backend.store).get<{ id: string; attachments_json: string; mode: string }>("SELECT id, attachments_json, mode FROM drafts WHERE json_array_length(attachments_json) = 1");
  await expect.poll(() => saved()?.mode).toBe("reply");
  const refs = JSON.parse(saved()!.attachments_json);
  await page.reload();
  await expect(page.getByTestId("draft-attachment")).toHaveCount(1);
  // one other person, so the toolbar has no Reply all: a still converts
  const replyAll = async () => { await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); await page.keyboard.press("a"); };
  await replyAll();
  await expect(page.getByTestId("draft-attachment")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Undo convert to reply all" })).toBeVisible();
  await page.getByRole("button", { name: "Undo convert to reply all" }).click();
  await expect(page.getByTestId("composer")).toHaveAttribute("data-mode", "reply");
  await replyAll();
  await expect.poll(() => saved()?.mode).toBe("replyAll");
  expect(JSON.parse(saved()!.attachments_json)).toEqual(refs);
  await page.reload();
  await expect(page.getByTestId("composer")).toHaveAttribute("data-mode", "replyAll");
  await expect(page.getByTestId("draft-attachment")).toHaveCount(1);
  expect(JSON.parse(saved()!.attachments_json)).toEqual(refs);
  await stabilize(page);
  await page.getByTestId("compose-send").click();
  await expect.poll(() => server.smtp.length).toBe(1);
  expect((await parseRaw(server.smtp[0]!.raw)).attachments[0]!.bytes).toEqual(new Uint8Array(bytes));
});

test("Forward refuses foreign account refs before changing authored work, with keyboard recovery", async ({ app: page, server }) => {
  const accounts = await server.backend.store.accounts.list();
  const source = accounts[0]!, other = accounts[1]!;
  const { touched } = await server.backend.store.sync.ingest([msg({ accountId: source.id, providerMsgId: "from-convert", subject: "From conversion fixture", attachments: [
    { filename: "binary.bin", mime: "application/octet-stream", size: 3, bytes: new Uint8Array([0, 255, 128]) },
    { filename: "empty.txt", mime: "text/plain", size: 0, bytes: new Uint8Array() },
  ] })], { applyFilters: false, now: Date.now(), classifier: null });
  await page.reload();
  await selectThread(page, touched[0]!, 'subject:"From conversion fixture"');
  await page.getByTestId("quick-reply").click();
  await page.getByTestId("compose-show-from").click();
  const from = page.getByTestId("compose-from");
  await from.focus(); await page.keyboard.press("Space");
  await page.getByRole("option", { name: `${other.displayName} · ${other.email}`, exact: true }).focus();
  await page.keyboard.press("Enter");
  const body = page.getByTestId("compose-body");
  await body.fill("work from the selected account");
  await expect.poll(async () => (await server.backend.store.drafts.list())[0]?.body_text).toBe("work from the selected account");
  const before = (await server.backend.store.drafts.list())[0]!;
  await respondByKeys(page, "forward");
  await expect(page.getByTestId("draft-attachment")).toHaveCount(0);
  await expect(body).toHaveText("work from the selected account");
  await expect(from).toContainText(other.email);
  await expect(page.getByTestId("snack-message").getByText(`To forward these attachments, choose ${source.email} in From.`, { exact: true })).toBeVisible();
  expect(await server.backend.store.drafts.list()).toEqual([before]);
  await page.getByTestId("snack-dock").hover();
  await axeBothModes(page, "[data-testid=composer]", '[aria-label="Notifications"]');
  await body.fill("later text remains savable");
  await expect.poll(async () => (await server.backend.store.drafts.list())[0]?.body_text).toBe("later text remains savable");
  await page.reload();
  await selectThread(page, touched[0]!, 'subject:"From conversion fixture"');
  await expect(body).toHaveText("later text remains savable");
  await expect(from).toContainText(other.email);
  // Follow the explanation using only keyboard controls.
  await from.focus(); await page.keyboard.press("Space");
  await page.getByRole("option", { name: `${source.displayName} · ${source.email}`, exact: true }).focus();
  await page.keyboard.press("Enter");
  await respondByKeys(page, "forward");
  await expect(page.getByTestId("draft-attachment")).toHaveCount(2);
  await expect(body).toHaveText("later text remains savable");
  await expect.poll(async () => (await server.backend.store.drafts.list())[0]?.mode).toBe("forward");
  await page.reload();
  await selectThread(page, touched[0]!, 'subject:"From conversion fixture"');
  const saved = (await server.backend.store.drafts.list())[0]!;
  const refs = JSON.parse(saved.attachments_json);
  expect(refs.map((p: { filename: string }) => p.filename)).toEqual(["binary.bin", "empty.txt"]);
  expect(await server.backend.store.attachments.read(source.id, refs[0].assetId, 0)).toBe("AP+A");
  expect(await server.backend.store.attachments.read(source.id, refs[1].assetId, 0)).toBe(null);
  await expect(body).toHaveText("later text remains savable");
});

test("plan 293 (CASA 5.2.1): a Gmail message leaves out a file Gmail won't send, says why in plain words, and attaches the rest", async ({ app: page, server }) => {
  const gmail = (await server.backend.store.accounts.list()).find((a) => a.kind === "gmail")!;
  await page.getByTestId("thread-list").locator("[data-keep-scroll=list]").focus();
  await page.keyboard.press("c");
  await expect(page.getByTestId("compose-to")).toBeFocused();
  const showFrom = page.getByTestId("compose-show-from");
  if (await showFrom.isVisible()) await showFrom.click();
  const from = page.getByTestId("compose-from");
  if (!(await from.textContent())?.includes(gmail.email)) {
    await from.focus();
    await page.keyboard.press("Space");
    await page.getByRole("option", { name: `${gmail.displayName} · ${gmail.email}`, exact: true }).click();
  }
  await expect(from).toContainText(gmail.email);
  await page.getByTestId("attachment-input").setInputFiles([
    { name: "setup.exe", mimeType: "application/octet-stream", buffer: Buffer.from([0x4d, 0x5a, 0x90, 0]) },
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") },
  ]);
  await expect(page.getByText("Gmail won’t send setup.exe: it doesn’t allow .exe files.").first()).toBeVisible();
  await expect(page.getByTestId("draft-attachment")).toHaveCount(1);
  await expect(page.getByTestId("draft-attachment")).toContainText("notes.txt");
});
