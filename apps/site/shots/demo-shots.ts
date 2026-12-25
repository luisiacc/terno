/**
 * `pnpm --filter @terno/site shots:demo` (plans 224, 288): the site's pictures of Follow-ups and People, taken from
 * the AI demo's own window (`./run.sh demoai`, plan 167): its mailbox, prepared on real models, with the feed and the
 * follow-ups those models found. The owner's rule for AI pictures holds: nothing in them is canned or edited by hand.
 *
 * Start the demo with its DevTools port open, on a copy of its profile so the pictures' appearance doesn't stay in yours
 * (copy without Chromium's Singleton* files, or a running demo's lock makes the copy quit at once):
 *
 *   TERNO_USER_DATA=<copy> TERNO_REMOTE_DEBUGGING_PORT=9333 TERNO_VITE_PORT=<free port> pnpm dev:demo-ai --generated
 *
 * (`--generated`: plan 289's generated mailbox. Plan 324 took up plan 292's follow-up: without it, the written mailbox the
 * command seeds by default, whose conversations read as real mail; the pictures are taken on either, each window checked
 * against its own mailbox's accounts, categories and Spanish account.)
 *
 * then run this (`--port=9333` by default; `--only=ai-followups` takes just the picture named). It sets the pictures' appearance in that window (Atelier in its own palettes, plan 341,
 * no motion, as shots/lib.ts's `pictureSettings`, but sender icons on) and takes each picture light, then dark, at 2×, into .shots-raw-ai/,
 * then encodes them as the other scripts do. The window's own zoom (the app's 120 %) is undone in the capture, so a
 * picture is exactly its CSS size at 2×.
 *
 * (`ai-what-matters` and `ai-people` are shots:ai's since plan 341: the showcase mailbox's short lists.)
 * - `ai-followups`: the reading pane's head (subject and the unanswered question's card) of the first unanswered question whose head
 *   holds nothing else, at 1180×900: never a sender's line (a one-message conversation shows it between the two) or the
 *   messages under the card, where the demo account's own name and address are; no address at all in the picture.
 *
 * Nothing is changed or taken until the window shows the demo's mailbox: every account in it is one of the mock
 * mailbox's (`@terno/mock-data`), so a window on real mail is refused. On the written mailbox the window's profile must also
 * be seeded from these sources' revision (plan 329, revision 7: its real brands came after), as its backend says.
 *
 * Plan 329: sender icons are on, so the real app brands show their own (the icon service fetches them, revision 8). A
 * picture is taken only once every avatar in its frame has its image loaded, up to 15 s, and never while a real brand's
 * avatar still shows initials (revisions 9 and 10). Each run writes its captures to a folder of its
 * own and encodes only those, so a run that fails halfway never pairs its frame with an older run's.
 *
 * Plan 289: the pictures are English throughout. The demo mailbox is English but for one account (Freelance, in Spanish,
 * for trying replies in another language): before anything is taken, that account's Show in What matters and Follow-ups
 * are turned off in the copy (the app's own switches), so What matters and People leave it out. The window must be in
 * English, and every frame is refused that paints a Spanish letter or anything only that account says (its people, its
 * subjects, its folders, its "since" conversations) or a word only Spanish writes: a Follow-up or a person of that
 * account is passed over. The window's language is set to English in the copy, and its categories must be the demo
 * edition's (a profile seeded before plan 289 has the same addresses but Spanish throughout).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type CDPSession, type Page } from "@playwright/test";
import { corpusRevisionProblem, DEMO_SINCE } from "@terno/backend";
import { CONTACTS_ACCOUNT, DEMO_CATEGORIES, DEMO_SPANISH_ACCOUNT, demoCorpusDataset, demoSpanishWords, generateDataset, REAL_BRANDS, type MockDataset } from "@terno/mock-data";
import { DEMO_CORPUS_DIR, readCorpusSources } from "@terno/mock-data/corpus-node";
import { checkedFollowupHead, checkLook, encode, openFollowup, pictureLook, site } from "./lib";

const raw = join(site, ".shots-raw-ai", `run-${Date.now()}`);
const port = Number(process.argv.find((a) => a.startsWith("--port="))?.slice(7) ?? 9333);
// “What matters” and “People” are shots:ai's since plan 341: the showcase mailbox's short lists
const PICTURES = ["ai-followups"] as const;
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7).split(",") ?? ["ai-followups"];
if (only.includes("ai-people")) throw new Error("ai-people is taken by shots:ai (the showcase mailbox) since plan 341's eleventh round");
const unknown = only.filter((n) => !(PICTURES as readonly string[]).includes(n));
if (unknown.length) throw new Error(`no such picture: ${unknown.join(", ")} (these are ${PICTURES.join(", ")})`);
const wanted = (name: (typeof PICTURES)[number]) => only.includes(name);
/** a real brand's avatar must show its icon, never initials (plan 329) */
const REAL_DOMAINS = Object.values(REAL_BRANDS).map((b) => b.domain);
type Mode = "light" | "dark";
type Box = { x: number; y: number; width: number; height: number };
/**
 * The two demo mailboxes a window may hold, each by its own addresses (plan 324): plan 289's generated one (the mock
 * mailbox's addresses) and plan 292's written one (its world's). Each knows its categories, its Spanish account and what
 * only that account says (with the generated one's "since" conversations; the written one's are its own mail).
 */
interface Mailbox {
  name: string;
  /** what's wrong with the window's profile for this mailbox's pictures (`seeded`: the revision its backend says), or null */
  problem: (seeded: string | null) => string | null;
  accounts: Set<string>;
  categories: string[];
  spanish: { email: string; label: string; words: () => string[] };
}
function generatedMailbox(): Mailbox {
  const { email, displayName } = generateDataset({ threads: 0, edition: "demo" }).accounts[DEMO_SPANISH_ACCOUNT]!;
  return {
    name: "the generated demo mailbox",
    problem: () => null,
    accounts: new Set([...generateDataset({ threads: 0, accounts: Number.MAX_SAFE_INTEGER }).accounts, CONTACTS_ACCOUNT].map((a) => a.email.toLowerCase())),
    categories: DEMO_CATEGORIES.map((c) => c.name),
    spanish: { email, label: displayName, words: () => [...demoSpanishWords(), ...DEMO_SINCE.filter((c) => c.account === email).flatMap((c) => [c.subject, ...c.with.map((p) => p.name)])] },
  };
}
function writtenMailbox(): Mailbox | null {
  const { sources, manifest, revision } = readCorpusSources(DEMO_CORPUS_DIR);
  if (!manifest) return null;
  const index = sources.world.accounts.findIndex((a) => a.lang === "es");
  const account = sources.world.accounts[index]!;
  let data: MockDataset | null = null;
  return {
    name: "the written demo mailbox",
    problem: (seeded) => corpusRevisionProblem(seeded, revision),
    accounts: new Set(sources.world.accounts.map((a) => a.email.toLowerCase())),
    categories: sources.world.categories.map((c) => c.name),
    spanish: { email: account.email.toLowerCase(), label: account.displayName, words: () => demoSpanishWords((data ??= demoCorpusDataset(sources)), index) },
  };
}
/** each as a whole word (so "Ana" never matches "Analytics"), matched in the page */
const whole = (w: string) => String.raw`(^|[^\p{L}\p{N}])` + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + String.raw`($|[^\p{L}\p{N}])`;
/** and words only Spanish writes, for what the list can't know: AI text written in Spanish, an unaccented label */
const SPANISH_ONLY = ["el", "los", "las", "del", "que", "para", "por", "con", "una", "hola", "gracias", "pago", "pendiente", "semana", "factura", "facturas", "clientes", "lecturas", "desarrollo", "viajes"];
/** what the frame checks refuse, once the window's mailbox is known */
let SPANISH_ACCOUNT = "";
let SPANISH_LABEL = "";
let SPANISH_PATTERNS: string[] = [];

mkdirSync(raw, { recursive: true });
const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
try {
  const page = browser.contexts().flatMap((c) => c.pages()).find((p) => !p.url().startsWith("devtools:"));
  if (!page) throw new Error(`no app window on port ${port}: start the demo with TERNO_REMOTE_DEBUGGING_PORT=${port}`);
  const accounts = await page.evaluate(async () => {
    const module = "/src/state/app.ts";
    const { useApp } = (await import(/* @vite-ignore */ module)) as { useApp: { getState: () => { accounts: { email: string }[] } } };
    return useApp.getState().accounts.map((a) => a.email.toLowerCase());
  });
  const mailbox = [generatedMailbox(), writtenMailbox()].find((m) => m && accounts.length && accounts.every((a) => m.accounts.has(a)));
  if (!mailbox) throw new Error(`the window on port ${port} isn't a demo mailbox (an account isn't one of @terno/mock-data's): nothing changed or taken`);
  // the window's own backend says what seeded it: never a folder named beside it, which could be another copy
  const seeded = await page.evaluate(async () => {
    const module = "/src/rpc/connection.ts";
    const { client } = (await import(/* @vite-ignore */ module)) as { client: { call: (method: string, params: unknown) => Promise<{ demoCorpus?: string | null }> } };
    return (await client.call("app.bootstrap", {})).demoCorpus ?? null;
  });
  const problem = mailbox.problem(seeded);
  if (problem) throw new Error(`${problem}: nothing changed or taken`);
  console.log(`  on ${mailbox.name}`);
  ({ email: SPANISH_ACCOUNT, label: SPANISH_LABEL } = mailbox.spanish);
  SPANISH_PATTERNS = [...[...new Set(mailbox.spanish.words())].map(whole), ...SPANISH_ONLY.map((w) => `(?i)${whole(w)}`)];
  // the English demo, not a profile seeded before plan 289 (the same addresses): its categories are its mailbox's
  const categories = await page.evaluate(async () => {
    const module = "/src/state/app.ts";
    const { useApp } = (await import(/* @vite-ignore */ module)) as { useApp: { getState: () => { categories: { name: string }[] } } };
    return useApp.getState().categories.map((c) => c.name);
  });
  if (!mailbox.categories.every((c) => categories.includes(c))) throw new Error(`the window on port ${port} holds the earlier demo mailbox (Spanish throughout): prepare a new one with pnpm dev:demo-ai --fresh: nothing changed or taken`);
  // English whatever the Mac's language, as Settings → General sets it (the copy's own setting)
  await page.evaluate(async () => {
    const module = "/src/rpc/connection.ts";
    const { client } = (await import(/* @vite-ignore */ module)) as { client: { call: (method: string, params: unknown) => Promise<unknown> } };
    await client.call("settings.update", { language: "en" });
  });
  await page.waitForFunction(() => document.documentElement.lang.startsWith("en"), undefined, { timeout: 10_000 }).catch(() => {
    throw new Error("the window didn't switch to English: nothing taken");
  });
  // the Spanish account out of What matters, Follow-ups and so People, as Settings → Accounts turns them off
  await page.evaluate(async (email) => {
    const [app, rpc] = ["/src/state/app.ts", "/src/rpc/connection.ts"];
    const { useApp } = (await import(/* @vite-ignore */ app)) as { useApp: { getState: () => { accounts: { id: number; email: string }[] } } };
    const { client } = (await import(/* @vite-ignore */ rpc)) as { client: { call: (method: string, params: unknown) => Promise<unknown> } };
    const account = useApp.getState().accounts.find((a) => a.email.toLowerCase() === email);
    if (account) await client.call("accounts.update", { id: account.id, feed: false, followups: false });
  }, SPANISH_ACCOUNT);
  await page.waitForTimeout(1500);
  const cdp = await page.context().newCDPSession(page);
  // the window's zoom: CSS pixels to the window's own (the capture's clip is in those), read at a device scale of 2
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 860, deviceScaleFactor: 2, mobile: false });
  const zoom = (await page.evaluate(() => devicePixelRatio)) / 2;
  /**
   * The window at `width`×`height` in the picture's pixels (at 2×), the app `magnify` times its size inside them (plan
   * 324, the owner: "zoom in the app … so the letters look more crisp"): fewer CSS pixels, drawn at 2 × magnify, so the
   * words are larger and still painted at full resolution, never scaled up.
   */
  const size = async (width: number, height: number, magnify = 1) => {
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: Math.round((width / magnify) * zoom), height: Math.round((height / magnify) * zoom), deviceScaleFactor: 2 * magnify, mobile: false });
    await page.waitForTimeout(400);
  };
  const appearance = (patch: Record<string, unknown>) =>
    page.evaluate(async (patch) => {
      // the app's own module (the dev build serves it): the same call Settings → Appearance makes
      const module = "/src/lib/appearance.ts";
      const { updateAppearance } = (await import(/* @vite-ignore */ module)) as { updateAppearance: (patch: Record<string, unknown>) => Promise<unknown> };
      await updateAppearance(patch);
    }, patch);
  /** light, then dark: nothing pointed at or focused, then `frame` (CSS pixels) at 2× */
  const both = async (name: string, frame: () => Promise<Box>) => {
    for (const mode of ["light", "dark"] as Mode[]) {
      await appearance({ theme: mode });
      await page.waitForFunction((dark) => document.documentElement.classList.contains("dark") === dark, mode === "dark");
      // the design and palette the appearance call set, as the app painted them (plan 341): a failed call stops the run
      await checkLook(page, mode);
      await still(page);
      const b = await frame();
      const spanish = await spanishIn(page, b);
      if (spanish) throw new Error(`${name} (${mode}): ${spanish}: nothing taken`);
      await iconsLoaded(page, b, `${name} (${mode})`);
      writeFileSync(join(raw, `${name}-${mode}.png`), await capture(cdp, b, zoom));
    }
    console.log(`✓ ${name}`);
  };

  // plan 329: sender icons on, explicitly, so the real brands show their own whatever the copy had
  await appearance({ design: pictureLook("light").design, senderIcons: true, motionMs: 0, previewLines: 0, lightTheme: pictureLook("light").palette, darkTheme: pictureLook("dark").palette });
  // plan 328: the written demo's faces, through Photos from Contacts. A demo window's only source is the demo's faces
  // (never the Mac's address book: backend-entry), so enabling asks macOS nothing; the generated mailbox has none
  const photos = mailbox.name === "the written demo mailbox" && (await contactPhotos(page));
  if (mailbox.name === "the written demo mailbox" && !photos) throw new Error("the written demo's faces aren't available in this window (Photos from Contacts has no source): nothing taken");

  // --- Follow-ups: the first one open, its card under the subject ---
  if (wanted("ai-followups")) {
    await size(1180, 900);
    // one on the Spanish account is passed over: its head names the account, and its words may carry no accent
    const found = await openFollowup(page, async (box) => !(await spanishIn(page, box)) && !(await page.getByTestId("reader").innerText()).includes(SPANISH_LABEL));
    if (!found) throw new Error("no follow-up whose head holds only its subject and card: nothing taken");
    console.log(`  follow-up: ${(await page.getByTestId("followup-line").first().innerText()).replace(/\s+/g, " ")}`);
    await both("ai-followups", () => checkedFollowupHead(page));
  }

  await cdp.send("Emulation.clearDeviceMetricsOverride");
} finally {
  await browser.close().catch(() => {});
}
encode(raw, { only });

/**
 * Plan 289: what in `box` isn't English, or null: a Spanish letter, or a word only the demo's Spanish account says (whole
 * words, so "Ana" never matches "Analytics"), in painted text. Says why, never the words.
 */
async function spanishIn(page: Page, box: Box): Promise<string | null> {
  return page.evaluate(
    ({ box, words }) => {
      const patterns = words.map((w) => (w.startsWith("(?i)") ? new RegExp(w.slice(4), "iu") : new RegExp(w, "u")));
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const text = n.textContent ?? "";
        if (!text.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        const r = range.getBoundingClientRect();
        const inside = r.width > 0 && r.right > box.x && r.x < box.x + box.width && r.bottom > box.y && r.y < box.y + box.height;
        // painted text only: a screen reader's line (sr-only, a clipped 1 px box) never shows in a picture
        const own = n.parentElement?.getBoundingClientRect();
        if (!inside || !own || own.width <= 1 || own.height <= 1) continue;
        if (/[áéíóúñÁÉÍÓÚÑ¿¡]/.test(text)) return "Spanish is painted (a Spanish letter)";
        if (patterns.some((p) => p.test(text))) return "the Spanish account's mail is painted";
      }
      return null;
    },
    { box, words: SPANISH_PATTERNS },
  );
}

/**
 * Plan 329 (revisions 9, 10): every avatar image in `box` loaded, and no real brand's avatar left on its initials,
 * within 15 s; otherwise nothing is taken. Says how many, never whose.
 */
async function iconsLoaded(page: Page, box: Box, what: string) {
  const until = Date.now() + 15_000;
  for (;;) {
    const left = await page.evaluate(
      ({ box, domains }) => {
        let loading = 0;
        let initials = 0;
        for (const avatar of document.querySelectorAll("[data-testid=sender-avatar]")) {
          const r = avatar.getBoundingClientRect();
          if (!(r.width > 0 && r.right > box.x && r.x < box.x + box.width && r.bottom > box.y && r.y < box.y + box.height)) continue;
          const img = avatar.querySelector<HTMLImageElement>("[data-testid=sender-icon] img");
          if (img) loading += img.complete && img.naturalWidth > 0 ? 0 : 1;
          // the domain is on every avatar, with or without an icon layer (a person's, or one drawn without icons)
          else if (domains.includes((avatar as HTMLElement).dataset.domain ?? "")) initials++;
        }
        return { loading, initials };
      },
      { box, domains: REAL_DOMAINS },
    );
    if (!left.loading && !left.initials) return;
    if (Date.now() > until) throw new Error(`${what}: after 15 s, ${left.loading} avatar image(s) still loading and ${left.initials} real brand(s) still on initials: nothing taken`);
    await page.waitForTimeout(250);
  }
}

/**
 * Plan 328: Photos from Contacts on, when this window has a source (the host's capability); false when it has none.
 * Refused unless macOS (here, the demo's source) answers that access is granted.
 */
async function contactPhotos(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const [app, rpc] = ["/src/state/app.ts", "/src/rpc/connection.ts"];
    const { useApp } = (await import(/* @vite-ignore */ app)) as { useApp: { getState: () => { host?: { capabilities: { contactPhotos?: boolean } } } } };
    if (useApp.getState().host?.capabilities.contactPhotos !== true) return false;
    const { client } = (await import(/* @vite-ignore */ rpc)) as { client: { call: (method: string, params: unknown) => Promise<{ access: string }> } };
    const { access } = await client.call("contactPhotos.enable", {});
    if (access !== "authorized") throw new Error(`Photos from Contacts answered ${access}`);
    return true;
  });
}

/** The mouse to a corner, focus dropped, a moment for anything still settling. */
async function still(page: Page) {
  const { width, height } = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  await page.mouse.move(width - 1, height - 1).catch(() => {});
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.waitForTimeout(600);
}

/** `box` in CSS pixels at 2×: the window's clip is in its own pixels, and its device scale already holds the zoom. */
async function capture(cdp: CDPSession, box: Box, zoom: number): Promise<Buffer> {
  const { data } = await cdp.send("Page.captureScreenshot", {
    format: "png",
    clip: { x: box.x * zoom, y: box.y * zoom, width: box.width * zoom, height: box.height * zoom, scale: 1 / zoom },
  });
  return Buffer.from(data, "base64");
}
