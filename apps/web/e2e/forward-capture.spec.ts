/**
 * Plan 60: Forward never waits for the original’s files. It opens at once (what
 * was written stays, autosave goes on); files not on the device yet are asked for
 * again and join the draft when they come; ones that never come are named, with
 * Try again, and the forward still sends without them, once Send has asked (plan 392).
 */
import { msg } from "@terno/store/conformance";
import { parseRaw } from "@terno/mail";
import { axeBothModes, expect, selectThread, test, respond, respondByKeys } from "./fixtures";

test.use({ backendOptions: { smtpCapture: true } });

test("Forward opens while the original downloads; its files join when captured, and what was written survives", async ({ app: page, server }) => {
  const store = server.backend.store, [account] = await store.accounts.list();
  // the account's sync never captures it on its own here: the files come when the test says
  (server.backend as unknown as { syncAccount: () => Promise<void> }).syncAccount = async () => {};
  const { touched } = await store.sync.ingest([msg({ accountId: account!.id, providerMsgId: "pending-forward", subject: "Pending Forward fixture", bodyState: "none", bodyText: null, bodyHtml: null, attachments: undefined, hasAttachments: true })], { applyFilters: false, now: Date.now(), classifier: null });
  await page.reload();
  await selectThread(page, touched[0]!, 'subject:"Pending Forward fixture"');
  await page.getByTestId("quick-reply").click();
  const body = page.getByTestId("compose-body");
  await body.fill("Keep my reply while the original downloads");
  await expect.poll(async () => (await store.drafts.list())[0]?.body_text).toBe("Keep my reply while the original downloads");

  await respondByKeys(page, "forward");
  // at once: a forward, focus in To, the text kept, and the draft says the files are coming
  await expect(page.getByTestId("compose-to")).toBeFocused();
  await expect(body).toHaveText("Keep my reply while the original downloads");
  const status = page.getByTestId("forward-files");
  await expect(status).toHaveText("Getting the original’s files…");
  await expect.poll(async () => (await store.drafts.list())[0]?.mode).toBe("forward");
  await axeBothModes(page, "[data-testid=composer]");

  // the capture lands (as a sync would bring it): the files join the forward, and are saved with it
  const messageId = (await store.threads.get(touched[0]!))!.messages[0]!.id;
  await store.sync.setBody(messageId, "Original captured", null, { now: Date.now(), classifier: null, attachments: [{ filename: "exact.bin", mime: "application/octet-stream", size: 3, bytes: new Uint8Array([0, 255, 128]) }, { filename: "empty.txt", mime: "text/plain", size: 0, bytes: new Uint8Array() }] });
  server.backend.notifyChanged(touched);
  await expect(page.getByTestId("draft-attachment")).toHaveCount(2);
  await expect(status).toHaveCount(0);
  await expect.poll(async () => JSON.parse((await store.drafts.list())[0]?.attachments_json ?? "[]").length).toBe(2);
  await expect(body).toHaveText("Keep my reply while the original downloads");

  // later typing stays saved, and a reload keeps the forward with its files
  await body.fill("Later typing stays saved");
  await expect.poll(async () => (await store.drafts.list())[0]?.body_text).toBe("Later typing stays saved");
  await page.reload();
  await selectThread(page, touched[0]!, 'subject:"Pending Forward fixture"');
  await expect(body).toHaveText("Later typing stays saved");
  await expect(page.getByTestId("draft-attachment")).toHaveCount(2);
  const refs = (await store.threads.get(touched[0]!))!.messages[0]!.attachments;
  expect(await store.attachments.read(account!.id, refs[0]!.assetId!, 0)).toBe("AP+A");
});

test("files that never come are named with Try again, and the forward sends without them", async ({ app: page, server }) => {
  const store = server.backend.store, [account] = await store.accounts.list();
  // nothing captures it: every retry (and sync) leaves it where it is
  (server.backend as unknown as { syncAccount: () => Promise<void> }).syncAccount = async () => {};
  let retries = 0;
  const retry = store.attachments.retry.bind(store.attachments);
  store.attachments.retry = async (...args) => { retries++; return retry(...args); };
  const { touched } = await store.sync.ingest([msg({ accountId: account!.id, providerMsgId: "lost-forward", subject: "Lost files fixture", bodyText: "The report is attached.", attachments: [{ filename: "report.pdf", mime: "application/pdf", size: 1200 }], hasAttachments: true })], { applyFilters: false, now: Date.now(), classifier: null });
  await page.reload();
  await selectThread(page, touched[0]!, 'subject:"Lost files fixture"');
  await respond(page, "forward");
  await expect(page.getByTestId("compose-to")).toBeFocused();
  const status = page.getByTestId("forward-files");
  await expect(status).toHaveText("Getting report.pdf from the original…");
  // three tries (now, ~4 s, ~15 s), then it says so and stops: the waits are the page's timers
  await expect.poll(async () => (await page.clock.fastForward(20_000), status.getAttribute("data-status"))).toBe("failed");
  await expect(status).toContainText("Couldn’t get report.pdf, so this forward won’t include it.");
  expect(retries).toBe(3);
  await axeBothModes(page, "[data-testid=composer]");
  // Try again: three more tries
  await page.getByTestId("forward-files-retry").click();
  await expect(status).toHaveAttribute("data-status", "fetching");
  await expect.poll(() => retries).toBe(4);

  await page.getByTestId("compose-to").fill("recipient@test.com");
  await page.getByTestId("compose-send").click();
  // plan 392: Send waits while they're asked for again, then asks before it goes without them
  await expect(page.getByTestId("compose-attaching")).toContainText("Attaching files…");
  const ask = page.getByTestId("compose-empty-ask");
  await expect.poll(async () => (await page.clock.fastForward(20_000), ask.isVisible())).toBe(true);
  await expect(ask).toContainText("Send without the attachments?");
  expect(server.smtp).toHaveLength(0);
  await page.getByTestId("compose-empty-send").click();
  await expect.poll(() => server.smtp.length).toBe(1);
  expect((await parseRaw(server.smtp[0]!.raw)).attachments).toEqual([]);
});

test("plan 545: removing an original forward attachment survives reload, discard+Undo, and Send", async ({ app: page, server }) => {
  const store = server.backend.store, [account] = await store.accounts.list();
  (server.backend as unknown as { syncAccount: () => Promise<void> }).syncAccount = async () => {};
  const { touched } = await store.sync.ingest([msg({
    accountId: account!.id,
    providerMsgId: "fwd-remove-src",
    subject: "Forward remove fixture",
    bodyText: "Two attachments inside.",
    hasAttachments: true,
    attachments: [
      { filename: "secret.pdf", mime: "application/pdf", size: 4, bytes: new Uint8Array([1, 2, 3, 4]) },
      { filename: "public.txt", mime: "text/plain", size: 2, bytes: new Uint8Array([65, 66]) },
    ],
  })], { applyFilters: false, now: Date.now(), classifier: null });
  await page.reload();
  await selectThread(page, touched[0]!, 'subject:"Forward remove fixture"');
  await respond(page, "forward");
  await expect(page.getByTestId("draft-attachment")).toHaveCount(2);

  // Remove secret.pdf and fill recipient
  await page.getByRole("button", { name: "Remove secret.pdf" }).click();
  await expect(page.getByTestId("draft-attachment")).toHaveCount(1);
  await page.getByTestId("compose-to").fill("external@test.com");
  await expect.poll(async () => JSON.parse((await store.drafts.list())[0]?.forward_excluded_json ?? "[]").length).toBe(1);

  // Discard and Undo must keep secret.pdf removed
  await page.getByTestId("compose-discard").click();
  await page.locator("[data-testid=snack]").filter({ hasText: "Draft discarded" }).getByTestId("snack-action").click();
  await expect(page.getByTestId("draft-attachment")).toHaveCount(1);
  await expect(page.getByTestId("draft-attachment").first()).toContainText("public.txt");

  // Full page reload must not re-attach secret.pdf
  await page.reload();
  await selectThread(page, touched[0]!, 'subject:"Forward remove fixture"');
  await expect(page.getByTestId("draft-attachment")).toHaveCount(1);
  await expect(page.getByTestId("draft-attachment").first()).toContainText("public.txt");

  // Send and verify SMTP payload contains only public.txt
  await page.getByTestId("compose-send").click();
  await expect.poll(() => server.smtp.length).toBe(1);
  const sent = await parseRaw(server.smtp[0]!.raw);
  expect(sent.attachments.map((a) => a.filename)).toEqual(["public.txt"]);
});
