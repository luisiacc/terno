/**
 * `pnpm --filter @terno/site shots:ai` (plan 97): the site's AI pictures, on real models. The owner's rule: every AI
 * picture comes from Pro's real routing, never the stub or canned text, and nothing in them is edited by hand.
 *
 * The real backend on a temp profile seeded with the showcase mailbox and its AI conversations (`showcaseDataset({ ai:
 * true })`), Dev mode's Pro AI on the keys in the owner's .env: read through scripts/ui-rating/keys.mjs, held in this
 * process's memory and handed to the backend in memory (plan 146's `devAi`), never printed, written or committed (this
 * process's output is redacted besides, and the profile is checked for them before it's deleted). The page reaches
 * nothing but the two local servers; the backend reaches only the providers. AI is turned on in Settings as a person
 * does, and every state comes from the app's own jobs, clicked through. Each state is shot light, then dark, on the same
 * page, so both show the same words.
 *
 * The clock starts at SHOWCASE_NOW and runs (a job's waits and retries need it to); the window's clock agrees. Writes
 * WebP (1× and 2×) into public/shots/ and their sizes into src/shots.json; prints what the app's usage book counted.
 * `--only=<name,…>` keeps the pictures of a few (every state still runs: they build on each other). `--debug=<dir>`
 * also writes each state's whole window there, to frame the crops.
 *
 * Where the words decide whether a picture is good, each state checks them (its "bar") and asks again as a person would,
 * a few times at most; a state that can't be asked again in place and falls short keeps the previous run's picture
 * (.shots-raw-ai/ is kept between runs; `--fresh` starts it empty, and so does a change of the window it was taken in).
 */
process.env.TZ = "America/Los_Angeles";

import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chromium, type Locator, type Page } from "@playwright/test";
import { startDevServer } from "@terno/backend-dev/src/server";
import { devAiKeys, personKey } from "@terno/core";
import { filesHoldingKeys, guardOutput, readKeys, redact } from "../../../scripts/ui-rating/keys.mjs";
import { around, type Box, cardHead, clearTop, type HeadCard, checkedCardHead, checkedFollowupHead, checkLook, ctx, dispose, encode, fencedPage, openApp, openFollowup, out, pictureSettings, PROMISE_CARD, safeCardHead, seedProfile, serveWeb, site, VIEWPORT } from "./lib";
import { SHOWCASE_NOW } from "./showcase";
import { STAGES } from "../src/parts/stage-geometry";

const raw = join(site, ".shots-raw-ai");
/** People's stage (plan 482): its two layers at 3×, kept apart from the 2× captures (encoded at their own scale) */
const raw3 = join(raw, "x3");
const PEOPLE_STAGE = ["people-list", "people-page"];
/** the person on People's stage (the showcase's Isabella) */
const PEOPLE_PERSON = { name: "Isabella Grant", email: "isabella@larchandpine.com" };
let peopleTaken = false;
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7).split(",");
const debug = process.argv.find((a) => a.startsWith("--debug="))?.slice(8);
const fresh = process.argv.includes("--fresh");

/** A model's answer can take a while; a background job (the digest, the sent-mail scan) longer. */
const MODEL_MS = 180_000;
const JOB_MS = 300_000;
// a promise of yours waits for What matters' reader to have read the conversation before it (plan 210), and on the showcase
// mailbox that reader works through some 300 messages first: about 20 minutes on real models
const PROMISE_MS = 30 * 60_000;
/** “What matters”' window: larger than the others', so its picture reads zoomed out (the owner's follow-up) */
const WM_WINDOW = { width: 1440, height: 900 };

/** What the pictures ask, in the user's words. */
export const AI_INPUTS = {
  draft: "thank him, say I’ll add my comments in the doc by Thursday, and ask whether onboarding includes the new setup step",
  ask: "What did Isabella say about the payment?",
  action: "Archive shipping notices older than a month",
  rule: "Archive ride receipts from Hopper",
};

type Mode = "light" | "dark";
async function main() {
  // read before anything starts: a missing key fails here, and from now on this process's output can't carry one
  const keys = readKeys();
  guardOutput(keys.secrets);
  // kept between runs unless --fresh: a state whose words fall below the bar keeps an earlier run's picture (`both`)
  // and never from another window or look: a kept picture of another size would go out under crops made for this one
  // (Codex review), and one in another design beside this run's (plan 341: Atelier, Lumen before)
  const windowFile = join(raw, "window.json");
  const identity = JSON.stringify({ ...VIEWPORT, look: pictureSettings("light") });
  const otherWindow = existsSync(raw) && (!existsSync(windowFile) || readFileSync(windowFile, "utf8") !== identity);
  if (fresh || otherWindow) rmSync(raw, { recursive: true, force: true });
  mkdirSync(raw3, { recursive: true });
  writeFileSync(windowFile, identity);
  mkdirSync(out, { recursive: true });
  if (debug) mkdirSync(debug, { recursive: true });

  const cleanup: (() => unknown)[] = [];
  const blocked = new Set<string>();
  const profile = mkdtempSync(join(tmpdir(), "terno-shots-ai-"));
  // the proof, before the profile goes, that nothing the app wrote holds a key (its database, its logs)
  cleanup.push(() => {
    let leaked = 0;
    try {
      leaked = filesHoldingKeys(profile, keys.secrets).length;
    } finally {
      // the profile goes whatever the scan met (Codex review, plan 341)
      rmSync(profile, { recursive: true, force: true });
    }
    if (leaked) throw new Error(`${leaked} file(s) the app wrote in its throwaway profile held a key (deleted)`);
  });
  try {
    await seedProfile(profile, { ai: true });
    const webPort = await serveWeb(cleanup);
    const started = Date.now();
    const now = () => SHOWCASE_NOW + (Date.now() - started);
    const server = await startDevServer({ port: 0, dataDir: profile, token: "shots", autoSync: false, now, devAi: devAiKeys(keys.env) });
    cleanup.push(() => server.close());
    // the system's appearance, which the page's emulated color scheme flips: a setting changed behind the page isn't pushed to it
    await server.backend.server.invoke("settings.update", { ...pictureSettings("light"), theme: "system" } as never, ctx);
    const browser = await chromium.launch();
    cleanup.push(() => browser.close());
    const page = await fencedPage(browser, { webPort, backendUrl: server.url, mode: "light", blocked });
    await page.clock.install({ time: now() });
    await openApp(page, webPort, server.url, "shots");
    await page.addStyleTag({ content: "*{caret-color:transparent!important}" });
    // a second window on the same app at 3× (plan 482): People's stage shows its layers larger than the app's size
    const sharp = async () => {
      const p = await fencedPage(browser, { webPort, backendUrl: server.url, mode: "light", blocked, scale: 3 });
      await p.clock.install({ time: now() });
      await openApp(p, webPort, server.url, "shots");
      await p.addStyleTag({ content: "*{caret-color:transparent!important}" });
      return p;
    };
    try {
      await shoot(page, server.backend, sharp).catch(async (error: unknown) => {
        // what the window showed when a state wasn't reached, for whoever reads the failure
        if (debug) await page.screenshot({ path: join(debug, "FAILED.png") }).catch(() => {});
        throw error;
      });
    } finally {
      // what the run spent, by the app's usage book, a failed run's too (plan 341): the profile goes with the run
      const spent = usage(profile);
      const total = Object.values(spent).reduce((a, t) => ({ requests: a.requests + t.requests, usd: a.usd + t.usd }), { requests: 0, usd: 0 });
      console.log(`AI spend (the app's usage book): ${total.requests} requests, US$${total.usd.toFixed(4)}`);
      for (const [task, t] of Object.entries(spent)) console.log(`  ${task}: ${t.requests} requests, US$${t.usd.toFixed(4)}`);
    }
  } finally {
    await dispose(cleanup);
  }
  if (blocked.size) console.log(`(aborted requests to: ${[...blocked].join(", ")})`);
  // --only encodes only the pictures named (plan 341): a kept capture of another never overwrites a newer published one
  encode(raw, only ? { only } : {});
  // People's stage only when this run took it, and both layers together (Codex review: never an older capture, never a
  // new page beside an older list)
  if (peopleTaken) encode(raw3, { only: PEOPLE_STAGE, scale: 3 });
  else if (only?.some((n) => PEOPLE_STAGE.includes(n))) throw new Error("People's stage was asked for and not taken (see above)");
}

/** What the app counted (its usage book, plan 131): requests and US dollars by task. Read-only. */
function usage(profile: string) {
  const db = new DatabaseSync(join(profile, "terno.db"), { readOnly: true });
  try {
    const row = db.prepare("SELECT value_json FROM settings WHERE key = 'ai:usage'").get() as { value_json: string } | undefined;
    const byTask: Record<string, { requests: number; usd: number }> = {};
    for (const day of Object.values(row ? (JSON.parse(row.value_json) as Record<string, Record<string, { requests?: number; usd?: number }>>) : {}))
      for (const [task, t] of Object.entries(day)) {
        const sum = (byTask[task] ??= { requests: 0, usd: 0 });
        sum.requests += t.requests ?? 0;
        sum.usd += t.usd ?? 0;
      }
    return byTask;
  } finally {
    db.close();
  }
}

async function shoot(page: Page, backend: Awaited<ReturnType<typeof startDevServer>>["backend"], sharp: () => Promise<Page>) {
  const rows = page.getByTestId("thread-row");
  const blur = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const visible = (testId: string, timeout = MODEL_MS) => page.getByTestId(testId).first().waitFor({ timeout });
  const open = async (subject: string) => {
    await rows.filter({ has: page.getByTestId("row-subject").filter({ hasText: subject }) }).first().click();
    await page.getByTestId("reader-subject").filter({ hasText: subject }).waitFor();
  };
  const go = async (view: string) => {
    // plan 207's question, asked once What matters can be shown: answered as most people would, keeping the Inbox
    const ask = page.getByTestId("first-screen-keep-inbox");
    if (await ask.isVisible()) {
      await ask.click();
      await page.getByTestId("first-screen-question").waitFor({ state: "detached" });
    }
    await page.getByTestId(`nav-${view}`).click();
    await page.waitForTimeout(300);
  };
  const setMode = async (mode: Mode) => {
    await page.emulateMedia({ colorScheme: mode });
    await page.waitForFunction((dark) => document.documentElement.classList.contains("dark") === dark, mode === "dark");
  };
  /** nothing moving, no pointer over anything: what's on screen is the state */
  const still = async () => {
    const size = page.viewportSize() ?? VIEWPORT;
    await page.mouse.move(size.width - 1, size.height - 1);
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || !(Number(a.effect?.getComputedTiming().endTime) <= 1000)));
    await page.waitForTimeout(250);
  };
  /** the state, light then dark on the same page (the same words in both), framed by `frame` (the window when none) */
  const both = async (name: string, frame?: () => Promise<Box>, good = true) => {
    // a model's words below the bar (see each state's check): an earlier run's picture of it stays, if there is one
    const keep = !good && existsSync(join(raw, `${name}-light.png`)) && existsSync(join(raw, `${name}-dark.png`));
    if (!good) console.log(`  ${name}: below the bar${keep ? ", keeping the earlier picture" : ", the only picture so far"}`);
    // the two modes are taken aside and kept together, or not at all: a run that fails between them never leaves this
    // run's light beside an earlier run's dark (Codex review, plan 341)
    const taken: string[] = [];
    for (const mode of ["light", "dark"] as const) {
      await setMode(mode);
      await still();
      if (debug) await page.screenshot({ path: join(debug, `${name}-${mode}.png`) });
      if ((only && !only.includes(name)) || keep) continue;
      // the picture's design and palette, as the app painted them (plan 341): never a picture in another look
      await checkLook(page, mode);
      const clip = frame ? await frame() : undefined;
      const file = join(raw, `${name}-${mode}.png`);
      await page.screenshot({ path: `${file}.pending`, type: "png", ...(clip && { clip }) });
      taken.push(file);
    }
    for (const file of taken) renameSync(`${file}.pending`, file);
    await setMode("light");
    console.log(`✓ ${name}`);
  };
  const closeSnacks = async () => {
    for (const close of await page.getByTestId("snack-close").all()) if (await close.isVisible()) await close.click({ timeout: 2000 }).catch(() => {});
    await page.getByTestId("snack").first().waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  };
  const say = async (what: string, locator: Locator) => console.log(`  ${what}: ${redact((await locator.innerText().catch(() => "")).replace(/\s+/g, " ").trim())}`);

  // --- AI on, as a person turns it on: Settings → Dev mode → Pro AI, then Settings → AI ---
  const switchOn = async (testId: string) => {
    const control = page.getByTestId(testId);
    await control.waitFor();
    if ((await control.getAttribute("aria-checked")) !== "true") await control.click();
    await page.waitForFunction((id) => document.querySelector(`[data-testid="${id}"]`)?.getAttribute("aria-checked") === "true", testId);
  };
  await blur();
  await page.keyboard.press("Meta+,");
  await page.getByTestId("tab-dev").click();
  await switchOn("dev-ai-switch");
  await page.getByTestId("tab-ai").click();
  await switchOn("ai-summaries-switch");
  await switchOn("ai-ask-switch");
  // Follow-ups aren't switched on here: their pictures come from the AI demo (shots/demo-shots.ts, plan 224)
  await switchOn("replies-switch");
  // plan 247: the digest is What matters' (Once a day)
  await page.getByTestId("tab-whatMatters").click();
  await switchOn("ai-digest-switch");
  await page.keyboard.press("Escape");
  await page.getByTestId("settings-dialog").waitFor({ state: "detached" });

  // --- Reply ready: Isabella moves the walkthrough and asks for the address; the drafted reply under her message ---
  // (from the Inbox: `go` answers the first screen's question, which the summary, first until the eleventh round, did)
  await go("inbox");
  await open("Thursday’s walkthrough");
  await page.locator("[data-testid=reply-ready][data-phase=ready]").waitFor({ timeout: MODEL_MS });
  // plan 339: when only Sam can decide (move the date or not), the card offers answers to choose from instead of a draft;
  // the picture shows whichever the app gives
  const choosing = (await page.locator("[data-testid=reply-ready][data-choosing]").count()) > 0;
  if (!choosing) await visible("reply-ready-use");
  await say("reply ready", page.getByTestId("reply-ready"));
  // the bar: answers, two or three short ones; or a draft with one gap that reads as a blank to fill (a few words), not
  // a question to the user
  const answers = await page.getByTestId("reply-ready-answers").locator("button").allInnerTexts();
  const gaps = await page.getByTestId("reply-ready-gap").allInnerTexts();
  const replyGood = choosing ? answers.length >= 2 && answers.length <= 4 && answers.every((a) => a.length <= 40) : gaps.length === 1 && gaps[0]!.length <= 26 && !gaps[0]!.includes("?");
  // the whole draft, sign-off included: there's room for it under her message
  if (await page.getByTestId("reply-ready-all").isVisible().catch(() => false)) await page.getByTestId("reply-ready-all").click();
  // the card's foot (Use as draft, Dismiss, Written with AI) in the picture: the window grows to it when the draft is long
  const foot = (await page.getByTestId("reply-ready").boundingBox())!;
  const tall = { width: VIEWPORT.width, height: Math.max(VIEWPORT.height, Math.min(1000, Math.ceil(foot.y + foot.height + 28))) };
  await page.setViewportSize(tall);
  // the owner (2026-11-30): the reading pane alone, title to the card's foot, so the draft isn't hunted for in the window
  await both(
    "ai-reply",
    async () => {
      const box = await around([page.getByTestId("reader-subject"), page.getByTestId("reply-ready")], { pad: 28, window: tall });
      // its top never through a line (plan 341, the eleventh round: it cut the conversation's line over the title in half)
      const subject = (await page.getByTestId("reader-subject").boundingBox())!;
      const reader = (await page.getByTestId("reader").boundingBox())!;
      const { y } = await clearTop(page, { x: box.x, width: box.width, edge: subject.y - 12, top: reader.y });
      return { ...box, y, height: box.y + box.height - y };
    },
    replyGood,
  );
  await page.setViewportSize(VIEWPORT);

  // --- ⌘J: the reply opened for AI with a rough instruction, then the draft written in its place ---
  // a work email (plan 341, the thirteenth round): Theo's Q4 roadmap draft, answered in a few words
  await open("Q4 roadmap draft, comments by Friday");
  await blur();
  await page.keyboard.press("Meta+j");
  await page.locator("[data-testid=compose-body]:focus").waitFor();
  await page.keyboard.type(AI_INPUTS.draft);
  await page.locator("[data-testid=compose-ai][data-ready]").waitFor();
  await both("ai-generate");
  await page.keyboard.press("Meta+j");
  await visible("ai-strip");
  await page.waitForFunction(() => (document.querySelector("[data-testid=compose-body]")?.textContent ?? "").trim().length > 40, null, { timeout: MODEL_MS });
  await page.locator("[data-testid=ai-writing], [data-testid=ai-rewriting]").first().waitFor({ state: "detached", timeout: MODEL_MS }).catch(() => {});
  await say("draft", page.getByTestId("compose-body"));
  await blur();
  await both("ai-generated");
  // the draft as the site shows it (plan 341, the twelfth round): the conversation's title, her message and the composer
  // with the draft written in it, its top never through a line
  await both("ai-draft", async () => {
    const box = await around([page.getByTestId("reader-subject"), page.getByTestId("composer")], { pad: 28 });
    const subject = (await page.getByTestId("reader-subject").boundingBox())!;
    const reader = (await page.getByTestId("reader").boundingBox())!;
    const { y } = await clearTop(page, { x: box.x, width: box.width, edge: subject.y - 12, top: reader.y });
    return { ...box, y, height: box.y + box.height - y };
  });
  await page.getByTestId("compose-discard").click();
  await page.getByTestId("composer").waitFor({ state: "detached" });
  await page.getByTestId("snack").first().waitFor({ timeout: 5000 }).catch(() => {});
  await closeSnacks();

  // --- Ask your mail: the answer with its numbered sources and the follow-up field ---
  await blur();
  await page.keyboard.press("Meta+Shift+k");
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  // the bar: an answer, every sentence cited, from both of her messages, and short; asked anew (New question) up to three times
  let askGood = false;
  for (let n = 0; n < 3 && !askGood; n++) {
    if (n) await page.getByTestId("ask-new").click();
    await page.keyboard.type(AI_INPUTS.ask);
    await page.keyboard.press("Enter");
    await page.locator("[data-testid=ask-turn]:not([data-status=running])").last().waitFor({ timeout: MODEL_MS });
    const status = await page.locator("[data-testid=ask-turn]").last().getAttribute("data-status");
    if (!["answered", "partial"].includes(status ?? "") || !(await page.getByTestId("ask-source").count())) throw new Error(`Ask: ${status}, no sources`);
    await say(`ask (${n + 1})`, page.getByTestId("ask-answer").first());
    const answer = (await page.getByTestId("ask-answer").first().innerText()).length;
    askGood = status === "answered" && !(await page.getByTestId("ask-unlinked-mark").count()) && (await page.getByTestId("ask-source").count()) >= 2 && answer <= 360;
  }
  await blur();
  // the panel on the app's plain background, a margin of it around: never slivers of the dimmed list behind it (plan
  // 341, the eleventh round; shots.ts frames its dialogs so)
  const plain = await page.addStyleTag({ content: "[data-slot=dialog-overlay]{background:var(--background)!important;backdrop-filter:none!important}" });
  await both("ai-ask", () => around([dialog], { pad: 20 }), askGood);
  await plain.evaluate((e) => (e as Element).remove());

  // --- an action in plain English: its preview, before anything is done ---
  await page.getByTestId("ask-new").click();
  await page.keyboard.type(AI_INPUTS.action);
  await page.keyboard.press("Enter");
  await page.locator("[data-testid=action-preview], [data-testid=ask-command-notice]").first().waitFor({ timeout: MODEL_MS });
  if (!(await page.getByTestId("action-preview").isVisible())) throw new Error(`the action found nothing: ${await page.getByTestId("ask-command-notice").innerText()}`);
  await page.waitForFunction(() => !document.querySelector("[data-testid=action-finding], [data-testid=action-checking]") && (document.querySelector("[data-testid=action-apply]") as HTMLButtonElement | null)?.disabled === false, null, { timeout: MODEL_MS });
  await say("action", page.getByTestId("action-preview"));
  await blur();
  // the preview is a page of its own: the matches in the list and how Terno read it beside them, down to its buttons
  await both("ai-action", async () => {
    const list = (await page.getByTestId("thread-list").boundingBox())!;
    const ends = await Promise.all([rows.last(), page.getByTestId("action-apply")].map(async (l) => ((b) => b.y + b.height)((await l.boundingBox())!)));
    return { x: Math.round(list.x), y: 0, width: Math.round(VIEWPORT.width - list.x), height: Math.round(Math.min(VIEWPORT.height, Math.max(...ends) + 32)) };
  });
  await page.getByTestId("action-cancel").click();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" }).catch(() => {});

  // --- a rule made with AI from a sentence, with its match count, before saving ---
  const closeRules = async () => {
    // an unsaved rule stays in Rules' list when it closes (it'd open on it again, with no request field): discarded first
    const discard = page.getByTestId("filter-unsaved-discard");
    while (await discard.first().isVisible()) await discard.first().click();
    await page.keyboard.press("Escape");
    await page.getByTestId("filters-dialog").waitFor({ state: "detached" });
  };
  await go("inbox");
  // the bar: the rule matches mail (a model that guessed a word the subjects don't have matches none). Asked again
  // afresh, as a person would: Rules closed without saving and opened again, up to three times
  let ruleGood = false;
  for (let n = 0; n < 3 && !ruleGood; n++) {
    if (n) await closeRules();
    // plan 432: Rules is in ⌘K (Ask took its place in the sidebar)
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByTestId("palette-input").fill("Rules");
    await page.getByTestId("palette-rules").click();
    await page.getByTestId("ai-prompt").fill(AI_INPUTS.rule);
    await page.getByTestId("ai-generate").click();
    // written: the request folds into its card, and the rule's matches are counted
    await page.getByTestId("ai-prompt").waitFor({ state: "detached", timeout: MODEL_MS });
    await visible("ai-explanation");
    await page.locator("[data-testid=filter-preview][data-ready]").first().waitFor({ timeout: MODEL_MS });
    const preview = await page.getByTestId("filter-preview").first().innerText();
    console.log(`  rule (${n + 1}): ${redact((await page.getByTestId("ai-explanation").first().innerText()).replace(/\s+/g, " "))} · ${preview.split("\n")[0]}`);
    ruleGood = /Matches [1-9]/.test(preview);
  }
  await blur();
  await both("ai-rule", () => around([page.getByTestId("filters-dialog")], { pad: 20 }), ruleGood);
  await closeRules();

  // --- What matters, then the digest's row at its foot ---
  await go("today");
  // plan 324's calm list has no headings: its lines are the view's
  await page.getByTestId("wm-item").first().waitFor({ timeout: JOB_MS });
  // the bar: the digest's row, once prepared, counts its newsletters. A model that put every issue under "other" leaves
  // none: the digest is turned off and on in Settings, as a person would (which prepares today's again), up to four
  // times (plan 341: What matters' picture needs it). Short of it, the digest keeps the previous run's picture, and what
  // the digest's page says is printed.
  const ATTEMPTS = 5;
  const digestRow = page.locator("[data-testid=wm-item][data-digest]").first();
  let digestGood = false;
  // (Codex review) only a run that keeps What matters' picture or the digest's waits for the digest
  const digestWanted = !only || only.includes("ai-what-matters") || only.includes("ai-digest");
  for (let n = 0; digestWanted && n < ATTEMPTS && !digestGood; n++) {
    await page.waitForFunction(() => !/Preparing/.test(document.querySelector("[data-testid=wm-item][data-digest]")?.textContent ?? "Preparing"), null, { timeout: JOB_MS });
    digestGood = /\d+ newsletters? · today/.test((await digestRow.innerText()).replace(/\s+/g, " "));
    if (digestGood) break;
    await say("digest row", digestRow);
    await digestRow.click();
    await say("digest page", page.getByTestId("digest-page"));
    await go("today");
    if (n === ATTEMPTS - 1) break;
    await blur();
    await page.keyboard.press("Meta+,");
    await page.getByTestId("tab-whatMatters").click();
    await page.getByTestId("ai-digest-switch").click();
    await page.waitForFunction(() => document.querySelector("[data-testid=ai-digest-switch]")?.getAttribute("aria-checked") === "false");
    await switchOn("ai-digest-switch");
    await page.keyboard.press("Escape");
    await page.getByTestId("settings-dialog").waitFor({ state: "detached" });
    await go("today");
  }

  // --- a summary with its To do, on a scope decision that waits for Sam --- (after What matters and People, plan 341's
  // eleventh round: What matters' line for a summarized conversation is its summary's, and Elena's read as settled)
  await go("inbox");
  await open("Phase two: scope and timeline");
  await page.getByTestId("action-summarize").click();
  await page.locator("[data-testid=summary-block][data-state=ready]").waitFor({ timeout: MODEL_MS });
  await visible("summary-item");
  await say("summary", page.getByTestId("summary-block"));
  // the card under its conversation's title, and the first lines of the message it summarizes
  // the bar: two lines or so, and a To do
  const summaryGood = (await page.getByTestId("summary-text").first().innerText()).length <= 200 && (await page.getByTestId("summary-item-reply").count()) > 0;
  await both(
    "ai-summary",
    async () => {
      const box = await around([page.getByTestId("reader-subject"), page.getByTestId("summary-block")], { pad: 28, below: 200 });
      // closer above the title: the toolbar's buttons end just over it
      return { ...box, y: box.y + 12, height: box.height - 12 };
    },
    summaryGood,
  );

  // --- Follow-ups (plan 341): the showcase's unanswered request, its card under the subject, in the window the demo's
  // picture had (1180×900); shots:demo takes it instead when this mailbox has none ---
  await page.setViewportSize({ width: 1180, height: 900 });
  // the reader's check of what you sent and what you got (plan 211) is read in the order mail came, a model's read at a
  // time: Follow-ups is looked at once it has found an unanswered question or caught up (a mark held for a body or for
  // What matters' reading may stay), as a person who turned AI on and came back later (plan 342)
  // caught up: every account's two checks queued (their records, plan 211), and nothing left in either queue (Codex review)
  const checked = async (key: string) => {
    const record = await backend.store.settings.get<Record<string, unknown>>(key, {});
    return (await backend.store.accounts.list()).every((a) => String(a.id) in record);
  };
  const caughtUp = async () => (await checked("followups:checked")) && (await checked("followups:owedChecked")) && (await backend.store.followups.marks.count()) + (await backend.store.followups.owed.marks.count()) === 0;
  const found = async () => (await backend.store.followups.active()).some((r) => r.kind === "awaiting");
  const started = Date.now();
  while (!(await found()) && !(await caughtUp()) && Date.now() - started < JOB_MS) await page.waitForTimeout(2000);
  console.log(`  follow-ups: ${(await found()) ? "an unanswered question found" : (await caughtUp()) ? "caught up" : "still reading"} after ${Math.round((Date.now() - started) / 1000)} s more`);
  if (await openFollowup(page)) {
    await say("follow-up", page.getByTestId("followup-line").first());
    await both("ai-followups", () => checkedFollowupHead(page));
  } else {
    console.log("  ai-followups: no unanswered question here whose head can be pictured: shots:demo takes it");
    if (debug) await page.screenshot({ path: join(debug, "followups-none.png") });
  }
  await page.setViewportSize(VIEWPORT);
  await go("today");

  // --- a promise of yours (plan 341): what “What matters” found in your sent mail ("I'll call you tomorrow to go over the
  // details", to Daniel at Brooks Press), as the conversation shows it: the subject and What matters' card with the promise,
  // its day and what you can do with it, in the follow-up's window. The reader reads sent mail in the order it came, so
  // Follow-ups' older question may be found first: the promise is waited for on its own, after What matters' reader has read
  // the conversation before it (PROMISE_MS). Opened from its line in What matters (under Earlier once its day has passed),
  // or from Sent when the list keeps it elsewhere ---
  const target: HeadCard = { ...PROMISE_CARD, subject: "Quote: letterpress cards" };
  // (Codex review) a run that keeps other pictures doesn't wait for this one
  if (!only || only.includes("ai-promise")) {
    // Daniel's, by name: the picture's alt says it's his (Codex review: never the first promise that comes)
    const promised = async () => (await backend.store.followups.active()).some((r) => r.kind === "promise" && r.personName?.startsWith("Daniel"));
    const waitedFrom = Date.now();
    let told = 0;
    while (!(await promised()) && !(await caughtUp()) && Date.now() - waitedFrom < PROMISE_MS) {
      if (debug && Date.now() - told > 60_000) {
        told = Date.now();
        console.log(`  promise (debug): follow-ups marks ${await backend.store.followups.marks.count()}, What matters' marks ${await backend.store.dated.marks.count()}`);
      }
      await page.waitForTimeout(2000);
    }
    console.log(`  promise: ${(await promised()) ? "Daniel's found" : (await caughtUp()) ? "caught up, not found" : "still reading"} after ${Math.round((Date.now() - waitedFrom) / 1000)} s more`);
    // --debug: what the reader holds (the showcase's fictional mail), to see why a promise isn't there
    if (debug) {
      const rows = await backend.store.followups.active();
      console.log(`  promise (debug): ${await backend.store.followups.marks.count()} marks left; active: ${rows.map((r) => `${r.kind} “${r.text}”`).join("; ") || "none"}`);
    }
    await page.setViewportSize({ width: 1180, height: 900 });
    // no card (the reader found no promise here): nothing to frame
    const pictured = async () => (await page.getByTestId(target.card).count()) > 0 && (await safeCardHead(page, await cardHead(page, target), target));
    const settle = () => page.locator(`[data-testid=${target.item}][data-kind=promise]`).first().waitFor({ timeout: 10_000 }).catch(() => {});
    // from its line in What matters (under Earlier once its day has passed), else from Sent
    await go("today");
    const line = () => page.locator("[data-testid=wm-item]").filter({ hasText: /You said/ }).filter({ hasText: /Daniel/ }).first();
    let from = "what matters";
    if (!(await line().isVisible().catch(() => false))) {
      const earlier = page.getByTestId("wm-earlier");
      if ((await earlier.isVisible().catch(() => false)) && (await earlier.getAttribute("aria-expanded")) !== "true") await earlier.click();
      await page.waitForTimeout(300);
      from = "what matters, earlier";
    }
    let ok = false;
    if (await line().isVisible().catch(() => false)) {
      await say("promise line", line());
      await line().getByTestId("wm-item-open").click();
      await settle();
      ok = await pictured();
    }
    if (!ok) {
      from = "sent";
      await go("sent");
      await open(target.subject!);
      await settle();
      ok = await pictured();
    }
    console.log(`  ai-promise: opened from ${from}`);
    if (ok) {
      await say("promise", page.getByTestId(target.card).first());
      // the bar (plan 341): the promise in its own words, never a relative day beside the card's day ("Was due yesterday ·
      // You said you'd call Daniel tomorrow" reads as a contradiction); below it, an earlier picture stays, or none is taken
      const words = (await page.getByTestId("thread-dated-text").first().textContent()) ?? "";
      // (the card's own day leads the line, "Was due yesterday · …": every other part is the promise's, Codex review)
      const parts = words.split("·");
      const good = !/\b(?:today|tonight|tomorrow|yesterday)\b/i.test((parts.length > 1 ? parts.slice(1) : parts).join(" "));
      if (good || (existsSync(join(raw, "ai-promise-light.png")) && existsSync(join(raw, "ai-promise-dark.png")))) await both("ai-promise", () => checkedCardHead(page, target), good);
      else console.log(`  ai-promise: below the bar (“${words}”) and no earlier picture: nothing taken`);
    } else {
      console.log("  ai-promise: no open promise to Daniel alone on its card, under its subject, with no address: nothing taken");
      if (debug) await page.screenshot({ path: join(debug, "promise-none.png") });
    }
    await page.setViewportSize(VIEWPORT);
    await go("today");
  }

  // --- What matters and People once What matters' reader has read the mailbox (plan 341, the twelfth round): its list
  // as a person sees it after turning AI on and coming back, its kinds mixed (someone waiting, a promise, a request with
  // its day, the digest's row); the line opened is one of its own (a request or a promise with its card), not a reply ---
  const peopleWanted = !only || only.some((n) => n === "ai-people" || PEOPLE_STAGE.includes(n));
  const lateWanted = !only || only.includes("ai-what-matters") || peopleWanted;
  if (lateWanted) {
    const readFrom = Date.now();
    while ((await backend.store.dated.marks.count()) > 0 && Date.now() - readFrom < PROMISE_MS) await page.waitForTimeout(5000);
    console.log(`  what matters: its reader ${(await backend.store.dated.marks.count()) ? "still reading" : "caught up"} after ${Math.round((Date.now() - readFrom) / 1000)} s more`);
  }
  if (!only || only.includes("ai-what-matters")) {
    await go("today");
    // a larger window, so the app reads smaller and roomier in a picture the page shows at the same size (the owner's
    // follow-up to the thirteenth round: "a bit more zoom out … more white space")
    await page.setViewportSize(WM_WINDOW);
    await page.getByTestId("wm-item").first().waitFor({ timeout: JOB_MS });
    // the digest's row only as today's digest ("3 newsletters · today's digest"); a row left "0 archived" by an earlier
    // step turns the digest off, as it is by default (the thirteenth round)
    const live = (t: string) => /\d+ newsletters? · today|\d+ automated messages?/.test(t.replace(/\s+/g, " "));
    // the digest's row as it settles (never switched off here: coming back, What matters can reopen its page, Codex review)
    await page.waitForFunction(() => !/Preparing/.test(document.querySelector("[data-testid=wm-item][data-digest]")?.textContent ?? ""), null, { timeout: JOB_MS }).catch(() => {});
    // nothing open beside the list: a digest page left open by an earlier step is closed with its own control
    if (await page.getByTestId("digest-close").count()) {
      await page.getByTestId("digest-close").first().click();
      await page.getByTestId("digest-page").first().waitFor({ state: "detached", timeout: 10_000 }).catch(() => {});
    }
    await page.waitForTimeout(600);
    const items = page.locator("[data-testid=wm-item]:not([data-digest])");
    const lines = await items.count();
    const texts = await items.allInnerTexts();
    const digestInView = await digestRow.isVisible();
    // the bar (the twelfth round): the list as the read mailbox has it, of more than one kind: what others ask of you
    // beside an invite, a promise or a day (its length the showcase's own: a shorter list would be a staged one); nothing
    // is opened (the owner's follow-up: the list alone)
    const promise = texts.findIndex((t) => /^You said|^You promised/.test(t.trim()));
    // kinds (the thirteenth round): someone waiting ("since …") beside a line with its day or time (a request due
    // tomorrow, your promise, a bill), or beside today's digest
    const waitingLine = (t: string) => /\nsince /.test(t);
    const digestLive = (await digestRow.count()) > 0 && /\d+ newsletters? · today/.test((await digestRow.innerText()).replace(/\s+/g, " "));
    const mixed = texts.some(waitingLine) && (texts.some((t) => !waitingLine(t)) || digestLive);
    let wmGood = lines >= 3 && mixed;
    console.log(`  what matters: ${lines} lines, ${mixed ? "mixed" : "one kind"}, digest ${digestGood && digestInView ? "in view" : "not in view"}`);
    await say("what matters", page.getByTestId("wm-feed"));
    // the thirteenth round: each item once, and the rows what the lead counts (missed, to do today, waiting); the line
    // opened, someone waiting on you (a request arrives, you open it, you mark it Done)
    const firsts = texts.map((t) => t.trim().split("\n")[0]!.trim());
    const once = new Set(firsts).size === firsts.length;
    const lead = await page.getByTestId("today-line").innerText().catch(() => "");
    const counted = (lead.match(/\d+(?= (missed|to do today|waiting))/g) ?? []).map(Number).reduce((a, b) => a + b, 0);
    console.log(`  what matters: lead "${lead}" counts ${counted} of ${lines} lines; ${once ? "each line once" : "a line twice"}`);
    wmGood = wmGood && once && counted === lines;
    // the list alone, nothing open (the owner's follow-up: "cleaner to just show the list without clicking an item"): the
    // view as it opens, never a key that could close something else (Codex review)
    void promise;
    await page.waitForTimeout(600);
    // again as the picture is taken: a late promise may have joined the list
    if (lines > 0) {
      const now = await items.allInnerTexts();
      const nowFirsts = now.map((t) => t.trim().split("\n")[0]!.trim());
      const nowLead = await page.getByTestId("today-line").innerText().catch(() => "");
      const nowCounted = (nowLead.match(/\d+(?= (missed|to do today|waiting))/g) ?? []).map(Number).reduce((a, b) => a + b, 0);
      const digestLeft = (await digestRow.count()) && !live(await digestRow.innerText());
      console.log(`  what matters, as taken: "${nowLead}" counts ${nowCounted} of ${now.length} lines${digestLeft ? ", a stale digest row" : ""}`);
      // (Codex review) the whole bar again on the rows as taken, nothing open, and a promise of yours never quoting a
      // relative day its own line contradicts ("…call Daniel tomorrow…" beside "Was due yesterday")
      // nothing open: no conversation, no digest page, no line marked open
      const open = (await page.getByTestId("reader-subject").count()) + (await page.getByTestId("digest-page").count()) + (await page.locator("[data-testid=wm-item][data-open]").count());
      const nowMixed = now.some(waitingLine) && (now.some((t) => !waitingLine(t)) || digestLive);
      const relative = now.some((t) => /^You (said|promised)/.test(t.trim()) && /\b(today|tonight|tomorrow|yesterday)\b/i.test(t.trim().split("\n")[0]!));
      console.log(`  what matters, as taken: ${open ? "a conversation open" : "nothing open"}${relative ? ", a promise saying a relative day" : ""}`);
      wmGood = wmGood && now.length >= 3 && nowMixed && !open && !relative && nowCounted === now.length && new Set(nowFirsts).size === nowFirsts.length && !digestLeft;
    }
    if (wmGood || (existsSync(join(raw, "ai-what-matters-light.png")) && existsSync(join(raw, "ai-what-matters-dark.png")))) await both("ai-what-matters", undefined, wmGood);
    else console.log(`  ai-what-matters: below the bar (${lines} lines, ${mixed ? "mixed" : "one kind"}, digest ${digestGood && digestInView ? "ready" : "not ready"}) and no earlier picture: nothing taken`);
    if (debug) console.log(`  what matters (debug): list pane ${JSON.stringify(await page.getByTestId("wm-feed").boundingBox())}`);
  }
  // People: the person whose page holds the most open between you, more than one thing, each a different one (the
  // twelfth round: seven near-identical "Answer Jonah…" lines read as noise)
  if (peopleWanted) {
    await go("people");
    await page.setViewportSize(VIEWPORT);
    await page.getByTestId("person-row").first().waitFor({ timeout: JOB_MS }).catch(() => {});
    const rows = await page.getByTestId("person-row").count();
    // each person by their key, never their place: the list re-sorts while the AI still reads (a run's pick by place opened
    // someone else, plan 388)
    const keys = (await page.getByTestId("person-row").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.key ?? ""))).slice(0, 8);
    const row = (key: string) => page.locator(`[data-testid=person-row][data-key="${key.replace(/["\\]/g, "\\$&")}"]`);
    // each a different ask: its words' first few after the kind's label (plan 388: "Asked you · …" leads every line, so
    // the label never counts; several asks from one conversation are still different ones)
    const asks = async () => {
      const said = await page.getByTestId("person-item-open").allInnerTexts();
      return { items: said.length, distinct: new Set(said.map((t) => t.trim().replace(/^[^·]*·\s*/, "").split(/\s+/).slice(0, 4).join(" "))).size };
    };
    let pick = { key: "", i: -1, items: 0, distinct: 0 };
    for (const [i, key] of keys.entries()) {
      if (!key || !(await row(key).count())) continue;
      await row(key).click();
      await page.getByTestId("person-items").waitFor({ timeout: 10_000 }).catch(() => {});
      await page.waitForTimeout(400);
      const { items, distinct } = await asks();
      if (distinct === items && distinct > pick.distinct) pick = { key, i, items, distinct };
    }
    console.log(`  people: ${rows} rows; person #${pick.i + 1}, ${pick.items} items, all different`);
    if (pick.i >= 0) {
      await row(pick.key).click();
      await page.getByTestId("person-items").waitFor();
      await page.waitForTimeout(500);
      // again as the picture is taken: the page shown is the one picked, its asks still as many and all different
      const now = await asks();
      console.log(`  people, as taken: ${now.items} items, ${now.distinct} different`);
      const good = rows >= 2 && rows <= 10 && now.items >= 2 && now.distinct === now.items;
      await both("ai-people", undefined, good);
      // the stage's layers only from a page at the bar: there's no earlier pair to keep (plan 482)
    } else console.log("  ai-people: nobody with something open: nothing taken");
    // People's stage, Isabella's whatever ai-people picked (plan 482): both layers or neither
    if (!only || only.some((n) => PEOPLE_STAGE.includes(n))) peopleTaken = await peopleStage(sharp);
  }
  await page.setViewportSize(VIEWPORT);

  // --- the digest page --- (Codex review: a run that keeps other pictures doesn't open it)
  if (digestGood && (!only || only.includes("ai-digest"))) {
    await go("today");
    await digestRow.click();
    await visible("digest-page");
    await page.getByTestId("digest-item").first().waitFor({ timeout: JOB_MS });
    await page.getByTestId("digest-preparing").waitFor({ state: "detached", timeout: JOB_MS }).catch(() => {});
    await say("digest", page.getByTestId("digest-page"));
    // a shorter window, so the page's foot (Untick all, Archive) sits under its lines rather than a screen below them
    const lines = (await page.getByTestId("digest-item").last().boundingBox())!;
    await page.setViewportSize({ width: VIEWPORT.width, height: Math.min(VIEWPORT.height, Math.round(lines.y + lines.height + 140)) });
    await both("ai-digest", () => around([page.getByTestId("digest-page")], { pad: 0 }));
    await page.setViewportSize(VIEWPORT);
  } else console.log("  ai-digest: below the bar, keeping the earlier picture");

  // --- who can read your mail (plan 341, the twelfth round): the first account's AI part with "Use AI with this
  // account" switched off, as a person keeps one account from the AI. Last: it changes what the AI reads ---
  if (!only || only.includes("ai-account")) {
    await blur();
    await page.keyboard.press("Meta+,");
    await page.getByTestId("tab-accounts").click();
    await page.getByTestId("account-toggle").first().click();
    await page.getByTestId("account-part-ai").first().waitFor();
    const ai = page.getByTestId("account-ai").first();
    if ((await ai.getAttribute("aria-checked")) !== "false") await ai.click();
    await page.waitForFunction(() => document.querySelector("[data-testid=account-ai]")?.getAttribute("aria-checked") === "false");
    // and its “What matters” off too (the thirteenth round: an account kept from the AI shows nothing there either)
    const feed = page.getByTestId("account-feed").first();
    if ((await feed.getAttribute("aria-checked")) !== "false") await feed.click();
    await page.waitForFunction(() => document.querySelector("[data-testid=account-feed]")?.getAttribute("aria-checked") === "false");
    // the opened account's AI part sits below Settings' fold: scrolled to, whole, before it's framed
    await page.getByTestId("account-part-ai").first().evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(400);
    await both("ai-account", async () => {
      const part = page.getByTestId("account-part-ai").first();
      const [box, end, pane] = await part.evaluate((el) => {
        const rows = [...el.querySelector(".hairline-divide")!.children];
        const last = rows.find((r) => r.querySelector("[data-testid=account-followups]")) ?? rows.find((r) => r.querySelector("[data-testid=account-feed]")) ?? rows.find((r) => r.querySelector("[data-testid=account-ai]"))!;
        return [el.getBoundingClientRect().toJSON(), last.getBoundingClientRect().bottom, document.querySelector("[data-testid=settings-scroller]")!.getBoundingClientRect().toJSON()] as [Box, number, Box];
      });
      // below the hairline over the part, 16 px either side inside Settings' pane, to its last switch's row's end
      const x = Math.ceil(Math.max(pane.x, box.x - 16));
      const y = Math.ceil(box.y + 1);
      return { x, y, width: Math.floor(Math.min(pane.x + pane.width, box.x + box.width + 16) - x), height: Math.floor(end - y) };
    });
    await page.keyboard.press("Escape");
    await page.getByTestId("settings-dialog").waitFor({ state: "detached" });
  }
}

/**
 * People's stage (plan 482): Isabella (the showcase's person with the most open between you: two asks, three
 * conversations; the stage's alt names her), on a 3× window of its own, then two layers of her, light and dark:
 * `people-list`, the list's painted pane to the window's foot, and `people-page`, her page from its header to "All
 * conversations", 40 px around, its pane's width. Checked on this window (her asks two or more and all different, the
 * same in both modes; her row where STAGES.people shows it, its name clear of the page in front); taken aside and put in
 * place together, like `both`. False when she falls short: nothing is taken.
 */
async function peopleStage(sharp: () => Promise<Page>): Promise<boolean> {
  const key = personKey(PEOPLE_PERSON.email);
  const p = await sharp();
  try {
    await p.getByTestId("nav-people").click();
    const row = p.locator(`[data-testid=person-row][data-key="${key}"]`);
    await row.waitFor({ timeout: JOB_MS });
    await row.click();
    await p.getByTestId("person-name").filter({ hasText: PEOPLE_PERSON.name }).waitFor();
    await p.getByTestId("person-all").waitFor();
    await p.waitForTimeout(500);
    // "All conversations" and 40 px under it inside the window: a longer page gets a taller one
    const end = await p.getByTestId("person-all").evaluate((el) => el.getBoundingClientRect().bottom);
    if (end + 48 > VIEWPORT.height) {
      await p.setViewportSize({ width: VIEWPORT.width, height: Math.ceil(end + 48) });
      await p.waitForTimeout(500);
    }
    const g = STAGES.people;
    const taken: string[] = [];
    let said: string | undefined;
    for (const mode of ["light", "dark"] as const) {
      await p.emulateMedia({ colorScheme: mode });
      await p.waitForFunction((dark) => document.documentElement.classList.contains("dark") === dark, mode === "dark");
      const size = p.viewportSize() ?? VIEWPORT;
      await p.mouse.move(size.width - 1, size.height - 1);
      await p.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || !(Number(a.effect?.getComputedTiming().endTime) <= 1000)));
      await p.waitForTimeout(400);
      await checkLook(p, mode);
      // her asks, as the bar for ai-people counts them, and the same words in both modes
      const items = await p.getByTestId("person-item-open").allInnerTexts();
      const distinct = new Set(items.map((t) => t.trim().replace(/^[^·]*·\s*/, "").split(/\s+/).slice(0, 4).join(" "))).size;
      if (items.length < 2 || distinct !== items.length || (said !== undefined && said !== items.join("\n"))) {
        console.log(`  people-list, people-page: ${PEOPLE_PERSON.name} has ${items.length} asks, ${distinct} different${said !== undefined ? ", or other words in dark" : ""}: nothing taken`);
        for (const file of taken) rmSync(`${file}.pending`, { force: true });
        return false;
      }
      said = items.join("\n");
      // measured with plain loops (a named helper in the page's code would need tsx's __name there, Codex review)
      const m = await p.evaluate((key) => {
        const painted: DOMRect[] = [];
        for (const selector of ["[data-testid=people-rows]", "[data-testid=person-page]"]) {
          let e = document.querySelector(selector);
          while (e && /^(?:transparent|rgba\(.*,\s*0\))$/.test(getComputedStyle(e).backgroundColor)) e = e.parentElement;
          painted.push((e ?? document.body).getBoundingClientRect().toJSON() as DOMRect);
        }
        const row = document.querySelector(`[data-testid=person-row][data-key="${key}"]`)!;
        // the name's own text (its box runs to the date), not the avatar's initials
        const name = document.createRange();
        name.selectNodeContents(row.querySelector(".type-row-from")!);
        return {
          list: painted[0]!,
          pane: painted[1]!,
          row: row.getBoundingClientRect().toJSON() as DOMRect,
          name: name.getBoundingClientRect().toJSON() as DOMRect,
          top: document.querySelector("[data-testid=person-page] header")!.getBoundingClientRect().top,
          end: document.querySelector("[data-testid=person-all]")!.getBoundingClientRect().bottom,
          selected: row.getAttribute("aria-current") === "true",
          conversations: document.querySelectorAll("[data-testid=person-conversation]").length,
          height: innerHeight,
        };
      }, key);
      const list = { x: Math.round(m.list.x), y: Math.round(m.list.y), width: Math.round(m.list.width), height: m.height - Math.round(m.list.y) };
      const page = { x: Math.round(m.pane.x), y: Math.round(m.top - 40), width: Math.round(m.pane.width), height: Math.round(m.end - m.top + 80) };
      if (page.y < m.pane.y - 0.5 || page.y + page.height > m.height) throw new Error(`${PEOPLE_PERSON.name}'s page ${JSON.stringify(page)} isn't inside its pane and the window`);
      // and on the stage: her page, at the front's width, ends above its foot (Codex review: a longer page was published cut)
      const pageEnd = g.front.top + (page.height * g.front.width) / page.width;
      if (pageEnd > g.height - 24) throw new Error(`${PEOPLE_PERSON.name}'s page would end ${pageEnd.toFixed(0)} px down a ${g.height} px stage`);
      // what the alts say whatever the model wrote: her three conversations (the showcase's)
      if (m.conversations !== 3) throw new Error(`${PEOPLE_PERSON.name}'s page lists ${m.conversations} conversations, not her 3`);
      // her row shows on the stage: above its foot at the back's scale, its name clear of the page in front
      const rowEnd = g.back.top + (m.row.y + m.row.height - list.y) * g.back.scale;
      const nameEnd = g.back.left + (m.name.x + m.name.width - list.x) * g.back.scale;
      if (rowEnd > g.height - 24 || nameEnd > g.width - g.front.right - g.front.width - 8)
        throw new Error(`${PEOPLE_PERSON.name}'s row ends ${rowEnd.toFixed(0)} px down and her name ${nameEnd.toFixed(0)} px across a ${g.width} × ${g.height} stage whose page starts at ${g.width - g.front.right - g.front.width}`);
      if (!m.selected) throw new Error(`${PEOPLE_PERSON.name}'s row isn't the selected one`);
      for (const [name, clip] of [["people-list", list], ["people-page", page]] as const) {
        const file = join(raw3, `${name}-${mode}.png`);
        await p.screenshot({ path: `${file}.pending`, type: "png", clip });
        taken.push(file);
      }
      writeFileSync(join(raw3, `people-${mode}.json`), JSON.stringify({ list, page, row: { y: m.row.y - list.y, height: m.row.height }, nameEnd: m.name.x + m.name.width - list.x }));
    }
    for (const file of taken) renameSync(`${file}.pending`, file);
    console.log("✓ people-list, people-page");
    return true;
  } finally {
    await p.close();
  }
}

await main().catch((error: unknown) => {
  console.error(redact((error as Error)?.stack ?? error));
  process.exit(1);
});
