/**
 * Plan 587: dictation in a draft and in Ask, with a microphone and a model the test plays (`speechStandIn`, `hear`), and
 * Settings → Speech over the browser's own store of models; no request leaves the page.
 */
import type { Page } from "@playwright/test";
import { SPEECH_PACKS, speechPackFile } from "@terno/core/speech";
import type { RecognizerEvent } from "@terno/core/speech";
import { sqlDb } from "../../backend-dev/src/server";
import { E2E_NOW } from "./constants";
import { addRecipients, axeBothModes, expect, focusList, fresh, ingestConversation, openRow, respond, scenario, test } from "./fixtures";

test.use({ backendOptions: { smtpCapture: true } });

const dev = { clientId: "setup", origin: "dev" as const };
const SHOTS = process.env.DICTATION_SHOTS;
type Hooks = { speechStandIn(o?: object): void; hear(e: RecognizerEvent): void; hearLevel(level: number): void; speechState(): { microphone: boolean; names: string[]; device: string } };
const hook = <K extends keyof Hooks>(page: Page, name: K, ...args: Parameters<Hooks[K]>): Promise<ReturnType<Hooks[K]>> =>
  page.evaluate(([n, a]) => (window as unknown as { __terno: Record<string, (...x: unknown[]) => never> }).__terno[n as string]!(...(a as unknown[])), [name, args] as const);
const partial = (page: Page, text: string) => hook(page, "hear", { type: "partial", text });
const final = (page: Page, text: string) => hook(page, "hear", { type: "final", text });
const listening = async (page: Page) => (await hook(page, "speechState")).microphone;

const body = (page: Page) => page.getByTestId("compose-body");
const mic = (page: Page) => page.getByTestId("compose-dictate");
const bar = (page: Page) => page.getByTestId("compose-dictate-bar");
/** a voice for the wave: loud and soft, as speech is */
const talk = (page: Page) =>
  page.evaluate(() => {
    const { hearLevel } = (window as unknown as { __terno: { hearLevel(level: number): void } }).__terno;
    for (let i = 0; i < 160; i++) hearLevel(i % 41 < 6 ? 0.001 : 0.012 + 0.09 * Math.abs(Math.sin(i * 1.7) * Math.sin(i / 7)));
  });
/** how much of the wave is drawn on */
const inked = (page: Page) =>
  page.getByTestId("dictate-wave").evaluate((el: HTMLCanvasElement) => {
    const { data } = el.getContext("2d")!.getImageData(0, 0, el.width, el.height);
    let n = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i]! > 60) n++;
    return n;
  });
const heard = (page: Page) => page.getByTestId("compose-heard");

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${SHOTS}/${name}-${scheme}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

async function newMessage(page: Page): Promise<void> {
  await focusList(page);
  await page.keyboard.press("c");
  await expect(page.locator("[data-testid=composer][data-mode=new]")).toBeVisible();
}

test("a draft: what's heard shows where it will go, phrases land and undo one by one, Send waits for the last words, Esc only stops", async ({ app: page, server }) => {
  await hook(page, "speechStandIn");

  await test.step("a new message: heard, then said, then sent with its last words", async () => {
    await newMessage(page);
    await addRecipients(page, "compose-to", "Priya Shah <priya@acme.example>");
    await page.getByTestId("compose-subject").fill("Friday");
    await mic(page).click();
    await expect(bar(page)).toHaveAttribute("data-phase", "listening");
    // the tools gave their place to the wave
    await expect(mic(page)).toBeHidden();
    await expect(page.getByTestId("compose-discard")).toBeHidden();
    await expect(page.getByTestId("compose-send")).toBeVisible();
    await expect(heard(page)).toHaveText("Listening…");
    expect((await hook(page, "speechState")).names).toEqual(["Priya Shah"]);
    const silent = await inked(page);
    expect(silent).toBeGreaterThan(0);
    await talk(page);
    await expect.poll(() => inked(page)).toBeGreaterThan(silent * 2);
    await shot(page, "new-listening");
    await partial(page, "see you on");
    await expect(heard(page)).toHaveText("see you on");
    await shot(page, "new-heard");
    await axeBothModes(page, "[data-testid=composer]");
    await final(page, "See you on Friday.");
    await expect(body(page)).toContainText("See you on Friday.");
    await partial(page, "Bring the plans");
    await page.getByTestId("compose-send").click();
    await expect.poll(() => server.smtp.length, { timeout: 15_000 }).toBe(1);
    expect(server.smtp[0]!.raw.toString()).toContain("See you on Friday. Bring the plans");
    expect(await listening(page)).toBe(false);
  });

  await test.step("a reply: into the middle, typing meanwhile, one undo a phrase; Esc stops and the draft stays", async () => {
    await openRow(page, 1);
    await respond(page, "reply");
    await expect(body(page)).toBeFocused();
    await page.keyboard.type("Hello and thanks");
    await page.keyboard.press("Alt+ArrowLeft");
    await mic(page).click();
    await expect(heard(page)).toBeVisible();
    await expect(body(page)).toBeFocused();
    await partial(page, "many");
    await shot(page, "reply-heard");
    await final(page, "many");
    await expect(body(page)).toContainText("Hello and many thanks");
    await page.keyboard.press("End");
    await page.keyboard.type("!");
    await partial(page, "very");
    await page.keyboard.press("Escape");
    await expect(body(page)).toContainText("Hello and many very thanks!");
    await expect(heard(page)).toHaveCount(0);
    await expect(bar(page)).toHaveCount(0);
    expect(await listening(page)).toBe(false);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(body(page)).toContainText("Hello and many thanks!");
  });

  await test.step("Discard takes out what was said and undo brings it back; a double-click on Done isn't the bin's", async () => {
    await mic(page).click();
    await final(page, "wrong words");
    await expect(body(page)).toContainText("wrong words");
    await partial(page, "and more");
    // from the keyboard: the text has the focus after
    await page.getByTestId("compose-dictate-discard").focus();
    await page.keyboard.press("Enter");
    await expect(body(page)).not.toContainText("wrong words");
    await expect(body(page)).toContainText("Hello and many thanks!");
    await expect(body(page)).toBeFocused();
    expect(await listening(page)).toBe(false);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(body(page)).toContainText("wrong words");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(body(page)).not.toContainText("wrong words");
    await mic(page).click();
    await page.getByTestId("compose-dictate-done").dblclick();
    await expect(bar(page)).toHaveCount(0);
    await expect(page.getByTestId("compose-discard")).toBeVisible();
    await expect(body(page)).toContainText("Hello and many thanks!");
    await expect(body(page)).toBeFocused();
    // Esc from one of its buttons: the text has the focus too
    await mic(page).click();
    await page.getByTestId("compose-dictate-done").focus();
    await page.keyboard.press("Escape");
    await expect(bar(page)).toHaveCount(0);
    await expect(body(page)).toBeFocused();
  });

  await test.step("pinned and unpinned, the words go with the draft", async () => {
    await mic(page).click();
    await partial(page, "pinned");
    await page.getByTestId("reader").getByTestId("compose-pin").dispatchEvent("click");
    const card = page.getByTestId("pinned-draft");
    await expect(card.getByTestId("compose-body")).toContainText("pinned");
    expect(await listening(page)).toBe(false);
    await card.getByTestId("compose-dictate").click();
    await partial(page, "from the card");
    await expect(card.getByTestId("compose-heard")).toContainText("from the card");
    await talk(page);
    await shot(page, "pinned-heard");
    await card.getByTestId("compose-dictate-done").click();
    await expect(card.getByTestId("compose-body")).toContainText("from the card");
  });
});

test("a draft with nothing but what's being heard is kept when it's closed; a denied microphone and a missing one say so", async ({ app: page, server }) => {
  await scenario("the words heard so far are the draft", async () => {
    await hook(page, "speechStandIn");
    await newMessage(page);
    await mic(page).click();
    await expect(heard(page)).toBeVisible();
    await partial(page, "remember the keys");
    await openRow(page, 1);
    await expect(page.locator("[data-testid=composer][data-mode=new]")).toHaveCount(0);
    expect(await listening(page)).toBe(false);
    await expect.poll(() => sqlDb(server.backend.store).get<{ n: number }>("SELECT count(*) AS n FROM drafts WHERE body_text LIKE '%remember the keys%'")!.n).toBe(1);
  });
  await scenario("a draft that can't be saved says so while someone dictates, with its way out", async () => {
    await fresh(page);
    await hook(page, "speechStandIn");
    await newMessage(page);
    await body(page).click();
    await page.keyboard.type("the unsaved one");
    const saved = async () => (await server.backend.store.drafts.list()).find((d) => d.body_text?.includes("the unsaved one"));
    await expect.poll(async () => !!(await saved())).toBe(true);
    await server.backend.store.drafts.delete((await saved())!.id);
    await mic(page).click();
    await expect(page.getByTestId("draft-status-slot")).toBeHidden();
    await final(page, "goes on");
    await expect(page.getByTestId("draft-save-copy")).toBeVisible();
    await expect(bar(page)).toBeVisible();
    await shot(page, "new-unsaved");
    await page.getByTestId("compose-dictate-done").click();
    await page.getByTestId("draft-save-copy").click();
    await expect(page.getByTestId("draft-status")).toHaveAttribute("data-status", "saved");
  });
  await scenario("denied: what to do, and where", async () => {
    await fresh(page);
    await hook(page, "speechStandIn", { denied: true });
    await newMessage(page);
    await mic(page).click();
    const snack = page.getByTestId("snack").filter({ hasText: "can’t use the microphone" });
    await expect(snack).toBeVisible();
    await expect(snack.getByRole("button", { name: "Open settings" })).toBeVisible();
    await expect(mic(page)).toBeVisible();
    await expect(bar(page)).toHaveCount(0);
  });
});

test("waiting for the last words: typing meanwhile sends and asks nothing; cut short, nothing goes; ⌘J and a page going away take what's heard", async ({ app: page, server }) => {
  await server.backend.server.invoke("settings.update", { ai: { provider: "fake", model: "demo" } }, dev);
  await fresh(page);
  await hook(page, "speechStandIn", { hold: true });
  const done = () => hook(page, "hear", { type: "done" });
  await test.step("Send", async () => {
    await newMessage(page);
    await addRecipients(page, "compose-to", "Priya Shah <priya@acme.example>");
    await page.getByTestId("compose-subject").fill("Friday");
    await mic(page).click();
    await final(page, "See you Friday.");
    await partial(page, "or");
    await page.getByTestId("compose-send").click();
    await expect(bar(page)).toHaveAttribute("data-phase", "finishing");
    await shot(page, "new-finishing");
    await body(page).press("End");
    await page.keyboard.type(" Wait");
    await final(page, "or Monday.");
    await done();
    await expect(page.getByTestId("snack").filter({ hasText: "Not sent yet" })).toBeVisible();
    await expect(body(page)).toContainText("or Monday.");
    expect(server.smtp).toHaveLength(0);
  });
  await test.step("× while Send waits: nothing goes, and what was said is out", async () => {
    await mic(page).click();
    await final(page, "Never mind.");
    await page.getByTestId("compose-send").click();
    await expect(bar(page)).toHaveAttribute("data-phase", "finishing");
    await page.getByTestId("compose-dictate-discard").click();
    await expect(bar(page)).toHaveCount(0);
    await final(page, "too late");
    await expect(body(page)).not.toContainText("Never mind.");
    await expect(body(page)).not.toContainText("too late");
    expect(server.smtp).toHaveLength(0);
  });
  await test.step("a page going away", async () => {
    await mic(page).click();
    await expect(heard(page)).toBeVisible();
    await partial(page, "gone with the page");
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
    await expect.poll(() => sqlDb(server.backend.store).get<{ n: number }>("SELECT count(*) AS n FROM drafts WHERE body_text LIKE '%gone with the page%'")!.n).toBe(1);
  });
  await test.step("⌘J: what's being said is the note", async () => {
    await page.getByTestId("compose-discard").click();
    await newMessage(page);
    await mic(page).click();
    await expect(heard(page)).toBeVisible();
    await partial(page, "ask Priya for the plans");
    await page.keyboard.press("ControlOrMeta+j");
    await expect(heard(page)).toHaveCount(0);
    expect(await listening(page)).toBe(false);
    await expect(body(page)).not.toHaveText("");
  });
  await test.step("Ask's Return", async () => {
    await page.getByTestId("compose-discard").click();
    await focusList(page);
    await page.keyboard.press("ControlOrMeta+Shift+k");
    await page.getByTestId("ask-first-dictate").click();
    await partial(page, "why");
    await page.keyboard.press("Enter");
    await page.keyboard.type("x");
    await expect(page.getByTestId("palette-input")).toHaveValue("whyx");
    expect(await listening(page)).toBe(false);
    await expect(page.getByTestId("ask-question")).toHaveCount(0);
  });
});

test("Ask: a question said out loud, typed over, asked with Return; a follow-up; Esc ends the dictation and not the page", async ({ app: page, server }) => {
  await ingestConversation(server, { subject: "Quokka policy", count: 3, now: E2E_NOW });
  await server.backend.server.invoke("settings.update", { ai: { provider: "fake", model: "demo" } }, dev);
  await fresh(page);
  await hook(page, "speechStandIn");
  await focusList(page);
  await page.keyboard.press("ControlOrMeta+Shift+k");
  const field = page.getByTestId("palette-input");
  await expect(field).toBeFocused();
  await shot(page, "ask-idle");
  await page.getByTestId("ask-first-dictate").click();
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute("placeholder", "Listening…");
  await expect(page.getByTestId("ask-close")).toBeHidden();
  await expect(page.getByTestId("ask-hints")).toContainText("Stop dictating");
  await talk(page);
  await shot(page, "ask-listening");
  await partial(page, "what does the quokka");
  await expect(field).toHaveValue("what does the quokka");
  await shot(page, "ask-heard");
  await axeBothModes(page, "[role=dialog]");

  await page.getByTestId("ask-first-dictate-discard").click();
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
  await page.getByTestId("ask-first-dictate").click();
  await partial(page, "what does");
  await page.getByTestId("ask-first-dictate-done").dblclick();
  await expect(page.getByTestId("ask-close")).toBeVisible();
  await expect(field).toHaveValue("what does");
  await page.getByTestId("ask-first-dictate").click();
  await partial(page, "the quokka");

  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(await listening(page)).toBe(false);
  await expect(field).toHaveValue("what does the quokka");

  await page.getByTestId("ask-first-dictate").click();
  await partial(page, "poly");
  await expect(field).toHaveValue("what does the quokka poly");
  // corrected by hand: the words are theirs, and nothing more is heard
  await page.keyboard.press("Backspace");
  await expect(field).toHaveValue("what does the quokka pol");
  expect(await listening(page)).toBe(false);

  await page.getByTestId("ask-first-dictate").click();
  await partial(page, "policy say");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("ask-question").first()).toContainText("what does the quokka pol policy say");
  const follow = page.getByTestId("ask-follow-up");
  await expect(follow).toBeEnabled({ timeout: 15_000 });
  await page.getByTestId("ask-follow-dictate").click();
  await talk(page);
  await partial(page, "and who wrote it");
  await expect(follow).toHaveValue("and who wrote it");
  await shot(page, "ask-follow");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("ask-turn")).toHaveCount(2);
  await expect(page.getByTestId("ask-question").last()).toContainText("and who wrote it");
});

/** the microphones this page sees */
const plug = (page: Page, ids: string[]) =>
  page.evaluate((ids) => {
    const label: Record<string, string> = { mac: "MacBook Pro Microphone (Built-in)", yeti: "Yeti Stereo Microphone (046d:0ab7)", dead: "AirPods" };
    const of = (id: string) => ({ kind: "audioinput", deviceId: id, groupId: id, label: label[id] });
    navigator.mediaDevices.enumerateDevices = async () => [{ ...of("mac"), deviceId: "default", label: "Default" }, ...ids.map(of)] as unknown as MediaDeviceInfo[];
    navigator.mediaDevices.dispatchEvent(new Event("devicechange"));
  }, ids);

test("the microphone: picked while talking, remembered, the system's while it's away; one that fails; its menu's Esc is its own", async ({ app: page, server }) => {
  const device = async () => (await hook(page, "speechState")).device;
  const choose = page.getByTestId("compose-dictate-microphone");
  const menu = page.getByTestId("dictate-microphones");
  const start = async (ids: string[]) => {
    await fresh(page);
    await hook(page, "speechStandIn", { broken: "dead" });
    await plug(page, ids);
    await newMessage(page);
    await mic(page).click();
    await expect(bar(page)).toHaveAttribute("data-phase", "listening");
  };
  await test.step("picked in the middle of a sentence", async () => {
    await start(["mac", "yeti", "dead"]);
    expect(await device()).toBe("system");
    await partial(page, "one two");
    await expect(choose).toHaveAccessibleName("Microphone: MacBook Pro Microphone");
    await choose.click();
    await expect(menu.getByRole("menuitemradio")).toHaveText(["System defaultMacBook Pro Microphone", "MacBook Pro Microphone", "Yeti Stereo Microphone", "AirPods"]);
    await expect(menu.getByRole("menuitemradio").first()).toBeChecked();
    await shot(page, "microphones");
    await axeBothModes(page, "[data-testid=dictate-microphones]");
    // its Esc closes it; the dictation goes on
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(body(page)).toBeFocused();
    expect(await listening(page)).toBe(true);
    await choose.click();
    await menu.getByRole("menuitemradio", { name: "Yeti" }).click();
    await expect.poll(device).toBe("yeti");
    await expect(body(page)).toBeFocused();
    await expect(heard(page)).toHaveText("one two");
    expect(await listening(page)).toBe(true);
  });
  await test.step("one that doesn't open: the one before goes on, and stays the choice", async () => {
    await choose.click();
    await menu.getByRole("menuitemradio", { name: "AirPods" }).click();
    await expect(page.getByTestId("snack").filter({ hasText: "That microphone couldn’t be used" })).toBeVisible();
    expect(await device()).toBe("yeti");
    expect(await listening(page)).toBe(true);
    await expect(choose).toHaveAccessibleName("Microphone: Yeti Stereo Microphone");
  });
  await test.step("remembered over a reload; away, the system's; back, itself", async () => {
    await start(["mac", "yeti"]);
    expect(await device()).toBe("yeti");
    await start(["mac"]);
    expect(await device()).toBe("system");
    await start(["mac", "yeti"]);
    expect(await device()).toBe("yeti");
  });
  await test.step("in Ask, from the keyboard", async () => {
    await server.backend.server.invoke("settings.update", { ai: { provider: "fake", model: "demo" } }, dev);
    await fresh(page);
    await hook(page, "speechStandIn", { broken: "dead" });
    await plug(page, ["mac", "yeti"]);
    await focusList(page);
    await page.keyboard.press("ControlOrMeta+Shift+k");
    await page.getByTestId("ask-first-dictate").click();
    await partial(page, "what does");
    await page.getByTestId("ask-first-dictate-microphone").focus();
    await page.keyboard.press("Enter");
    await expect(menu).toBeVisible();
    await shot(page, "ask-microphones");
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(page.getByTestId("palette-input")).toBeFocused();
    expect(await listening(page)).toBe(true);
    await page.getByTestId("ask-first-dictate-microphone").focus();
    await page.keyboard.press("Enter");
    await expect(menu.getByRole("menuitemradio").first()).toBeFocused();
    await page.keyboard.press("Home");
    await page.keyboard.press("Enter");
    await expect.poll(device).toBe("system");
    await expect(page.getByTestId("palette-input")).toHaveValue("what does");
    await expect(page.getByTestId("palette-input")).toBeFocused();
    expect(await listening(page)).toBe(true);
    // one that fails says so under the field, only while it listens
    await plug(page, ["mac", "dead"]);
    await page.getByTestId("ask-first-dictate-microphone").click();
    await menu.getByRole("menuitemradio", { name: "AirPods" }).click();
    await expect(page.getByTestId("dictate-problem")).toContainText("still listening");
    await page.getByTestId("ask-first-dictate-done").click();
    await expect(page.getByTestId("dictate-problem")).toHaveCount(0);
  });
});

test("Settings → Speech: a model to get, one that fails, one here to choose, its language, and removing it; no model leads there", async ({ app: page }) => {
  const pack = SPEECH_PACKS.find((p) => p.id === "en-es-it-pt")!;
  let answer: "hold" | "offline" | "damaged" = "hold";
  await page.route(/huggingface\.co|hf\.co/, (route) => {
    if (answer === "offline") return route.abort();
    if (answer === "damaged") return route.fulfill({ body: Buffer.alloc(pack.bytes) });
    // held: never answered
  });
  const tab = page.getByTestId("speech-tab");
  const offer = page.getByTestId("speech-tiny");

  await scenario("nothing to listen with: the microphone opens Settings → Speech, the person's languages first", async () => {
    await newMessage(page);
    await mic(page).click();
    await expect(tab).toBeVisible();
    await expect(page.getByTestId("speech-none")).toBeVisible();
    // TinyASR is an option before any of it is here, in their languages
    await expect(page.getByTestId("speech-installed").getByRole("radio", { name: "TinyASR" })).not.toBeChecked();
    await expect(offer).toHaveAttribute("data-pack", pack.id);
    await expect(page.locator(`[data-testid=speech-offer][data-pack="${pack.id}"]`)).toHaveCount(0);
    await shot(page, "settings-none");
    await axeBothModes(page, "[role=dialog]");
  });
  await scenario("getting one, cancelled; offline; damaged", async () => {
    await offer.getByRole("radio").click();
    await expect(offer.getByRole("progressbar")).toBeVisible();
    await shot(page, "settings-getting");
    await offer.getByTestId("speech-cancel").click();
    await expect(offer.getByTestId("speech-get")).toBeVisible();
    await expect(offer.getByTestId("speech-failed")).toHaveCount(0);
    answer = "offline";
    await offer.getByTestId("speech-get").click();
    await expect(offer.getByTestId("speech-failed")).toContainText("Check your connection");
    answer = "damaged";
    await offer.getByTestId("speech-get").click();
    await expect(offer.getByTestId("speech-failed")).toContainText("damaged");
  });
  await scenario("the ones here: chosen, its language, kept over a reload, removed", async () => {
    const ja = SPEECH_PACKS.find((p) => p.id === "ja")!;
    await page.evaluate(async (files) => {
      const cache = await caches.open("speech-models");
      for (const f of files) await cache.put(`/speech-models/${f}`, new Response("model"));
    }, [speechPackFile(pack), speechPackFile(ja)]);
    await fresh(page);
    await newMessage(page);
    await page.keyboard.press("ControlOrMeta+,");
    await page.getByRole("tab", { name: "Speech" }).click();
    await expect(page.getByTestId("speech-model")).toHaveCount(2);
    await expect(tab.getByRole("radio").first()).toBeChecked();
    await page.getByTestId("speech-language").click();
    await page.getByRole("option", { name: "Spanish" }).click();
    await expect(page.getByTestId("speech-language")).toContainText("Spanish");
    await shot(page, "settings-models");
    await page.getByTestId("speech-all").click();
    await expect(page.getByTestId("speech-offer")).toHaveCount(SPEECH_PACKS.length - 2);
    await shot(page, "settings-all");
    await axeBothModes(page, "[role=dialog]");
    await tab.getByRole("radio").nth(1).click();
    await expect(page.getByTestId("speech-language")).toContainText("Japanese");
    await page.locator("[data-model=ja]").getByTestId("speech-more").click();
    await page.getByTestId("speech-remove").click();
    await expect(page.getByTestId("speech-model")).toHaveCount(1);
    await expect(page.getByTestId("speech-language")).toContainText("English");
  });
});
