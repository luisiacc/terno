// One round of the UI rating (plan 158): freeze this commit's build, capture every style, and have Claude and Codex rate each
// one in a clean room. A rater starts in an empty, randomly named folder outside the repo, in a new session that keeps nothing:
// no project instructions, no memory, no earlier round, no idea how many rounds there were or what changed.
// `--screens ai` rates plan 161's AI screens with their own brief, on Pro's real models (keys from the owner's .env,
// keys.mjs), or on the local stand-in with `--ai stub`.
//   node scripts/ui-rating/rate.mjs --out <dir> [--screens everyday|ai|whatmatters|putaway|people|council|asktask|signatures|senders|accounts|calendar] [--seed <dir>] [--ai real|stub] [--designs lumen,macos] [--raters claude,codex] [--parallel 6] [--allow-dirty]
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DESIGNS, RATERS, reportProblems } from "./gate.mjs";
import { copyRedacted, envFile, guardOutput, PRO_ROUTING, readKeys, writeRedacted } from "./keys.mjs";
import { aiFlag, briefFor, ratingWorkers, SETS, screensFlag, shotFiles, usesAi } from "./sets.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "../..");
const flag = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : process.argv[i + 1]; };

const out = flag("out");
if (!out) throw new Error("usage: rate.mjs --out <dir> [--screens everyday|ai] [--ai real|stub] [--designs a,b] [--raters claude,codex] [--parallel n] [--allow-dirty]");
const set = screensFlag(process.argv);
const ai = usesAi(set) ? aiFlag(process.argv, set) : null;
/**
 * Real models: the keys are read here only to fail early and to redact. This process never passes them on: each
 * capture's harness reads the same file and hands them to its Electron alone. Every log, report and probe this round
 * writes goes through redaction (keys.mjs), and so does this process's own output.
 */
const keys = ai === "real" ? readKeys(envFile()) : null;
/**
 * Plan 214: What matters' set starts every launch from a seed (harness.mjs `seedProfile`): the demo mailbox's database after
 * `pnpm dev:demo-ai` prepared it, its readers' queues emptied. Frozen with the round and hashed into round.json.
 */
const SEEDS = { accounts: SETS.accounts.seed, senders: SETS.senders.seed, signatures: SETS.signatures.seed, whatmatters: "/tmp/terno-scratch/rating/wm-seed", putaway: "/tmp/terno-scratch/rating/pa-seed", council: "/tmp/terno-scratch/rating/council-seed", calendar: "/tmp/terno-scratch/rating/calendar-seed" };
const seed = SEEDS[set] ? flag("seed", SEEDS[set]) : null;
if (seed && !existsSync(join(seed, "terno.db"))) throw new Error(`--seed ${seed} holds no terno.db: this set rates a prepared mailbox (see docs/ui-rating.md)`);
/** Put away's, the council's and Calendar's launches read the clock at the rating's instant, so their seeded week is always this week */
const clocked = set === "putaway" || set === "council" || set === "calendar";
const secrets = keys?.secrets ?? [];
if (keys) guardOutput(secrets);
const designs = flag("designs", DESIGNS.join(",")).split(",");
const raters = flag("raters", RATERS.join(",")).split(",");
const parallel = ratingWorkers(set, flag("parallel"));
const NAMES = { lumen: "Lumen", atelier: "Atelier", macos: "macOS", graphite: "Graphite", relief: "Relief", prism: "Prism" };
const HOURS = 3_600_000;

// a score belongs to a commit
const dirty = execFileSync("git", ["status", "--porcelain"], { cwd: repo }).toString().trim();
if (dirty && !process.argv.includes("--allow-dirty")) throw new Error("commit first: a round rates one commit");
const sha = execFileSync("git", ["rev-parse", "--short=10", "HEAD"], { cwd: repo }).toString().trim() + (dirty ? "-dirty" : "");
// a round is new, whole and kept: its folder can't hold another round's shots or reports
if (existsSync(out) && readdirSync(out).length) throw new Error(`${out} already holds a round: every round gets its own folder`);
mkdirSync(out, { recursive: true });
/**
 * What this round rates, frozen before anything runs (plan 161, revision 11): the set, its screens, every shot the
 * capture must write, and the hashes of what decides them. gate.mjs checks reports against this, never against a
 * report's own list. The demo mailbox comes from its generator and seed: no AI screen adds mail of its own.
 */
const hash = (...files) => createHash("sha256").update(files.map((f) => readFileSync(join(repo, f))).join("\0")).digest("hex").slice(0, 16);
/**
 * Who answers (plan 161): the stub, or Pro's providers and the model each task runs on. Real rounds aren't byte-comparable
 * with stub rounds, or with each other at other models; each capture adds what it reached, saw and spent (`runs`).
 */
const round = {
  sha,
  at: new Date().toISOString(),
  designs,
  raters,
  set,
  screens: SETS[set].screens,
  shots: shotFiles(set),
  hashes: {
    brief: hash(`scripts/ui-rating/${SETS[set].brief}`),
    capture: hash("scripts/ui-rating/capture.mjs", "scripts/ui-rating/harness.mjs", "scripts/ui-rating/sets.mjs", "scripts/ui-rating/keys.mjs"),
    ...(ai === "stub" ? { stub: hash("scripts/ui-rating/model-stub.mjs") } : {}),
    demo: hash("packages/mock-data/src/generate.ts", "packages/mock-data/src/banks.ts", "packages/backend/src/demo.ts"),
    ...(seed ? { seed: createHash("sha256").update(readFileSync(join(seed, "terno.db"))).digest("hex").slice(0, 16) } : {}),
  },
  ...(ai === "real" ? { ai: { models: "real", providers: keys.providers, hosts: keys.hosts, routing: PRO_ROUTING, runs: {} } } : ai === "stub" ? { ai: { models: "stub" } } : {}),
};
const writeRound = () => writeRedacted(join(out, "round.json"), JSON.stringify(round, null, 2), secrets);
writeRound();

/**
 * What the whole round runs, frozen now and apart from the checkout and the round's folder: the build, Electron, Playwright,
 * the harness and the brief. Electron takes the app's root from the package.json above main.cjs.
 */
function freeze() {
  const runtime = mkdtempSync("/tmp/rt-");
  const app = join(runtime, "app");
  execFileSync("pnpm", ["--filter", "@terno/web", "build"], { cwd: repo, stdio: "ignore" });
  execFileSync(process.execPath, ["apps/desktop/scripts/build.mjs"], { cwd: repo, stdio: "ignore" });
  mkdirSync(app, { recursive: true });
  cpSync(join(repo, "apps/desktop/dist"), join(app, "dist"), { recursive: true });
  cpSync(join(repo, "apps/desktop/package.json"), join(app, "package.json"));
  cpSync(join(repo, "apps/desktop/resources"), join(app, "resources"), { recursive: true });
  execFileSync("cp", ["-cR", join(repo, "apps/desktop/node_modules/electron/dist/Electron.app"), join(runtime, "Electron.app")]);
  const pnpmDir = join(repo, "node_modules/.pnpm");
  const core = readdirSync(pnpmDir).find((d) => d.startsWith("playwright-core@"));
  cpSync(join(pnpmDir, core, "node_modules/playwright-core"), join(app, "node_modules/playwright-core"), { recursive: true, dereference: true });
  for (const f of ["harness.mjs", "capture.mjs", "sets.mjs", "model-stub.mjs", "keys.mjs", SETS[set].brief]) cpSync(join(here, f), join(runtime, f));
  if (seed) cpSync(seed, join(runtime, "seed"), { recursive: true, filter: (f) => !/-(wal|shm)$/.test(f) });
  return runtime;
}

function run(cmd, args, { cwd, env, stdin, log, timeout }) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env, stdio: [stdin === undefined ? "ignore" : "pipe", "pipe", "pipe"] });
    const chunks = [];
    child.stdout.on("data", (d) => chunks.push(d));
    child.stderr.on("data", (d) => chunks.push(d));
    if (stdin !== undefined) child.stdin.end(stdin);
    const timer = setTimeout(() => child.kill("SIGTERM"), timeout);
    child.on("close", (code) => {
      clearTimeout(timer);
      // a child's output can't carry a key into the round (keys.mjs)
      if (log) writeRedacted(log, Buffer.concat(chunks), secrets);
      resolve(code);
    });
  });
}

/**
 * The rater's world: only what a shell needs, so nothing of the session that started it comes along. No key: a rater's
 * harness reads the owner's .env itself (keys.mjs), at its default path or the one TERNO_RATING_ENV names.
 */
function cleanEnv(runtime) {
  const env = { UI_RATING_RUNTIME: runtime, ...(seed ? { UI_RATING_SEED: join(runtime, "seed") } : {}), ...(clocked ? { UI_RATING_CLOCK: "1" } : {}) };
  for (const k of ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "LC_ALL", "TERM", "TERNO_RATING_ENV"]) if (process.env[k]) env[k] = process.env[k];
  return env;
}

const PROMPT = "Read brief.md in this folder and do exactly what it says. Work alone, don't ask questions.";

const COMMANDS = {
  claude: (room) => ({ cmd: "claude", args: ["-p", PROMPT, "--model", "claude-opus-5-5", "--effort", "high", "--no-session-persistence", "--setting-sources", "project", "--strict-mcp-config", "--disable-slash-commands", "--permission-mode", "bypassPermissions"], cwd: room }),
  codex: (room) => ({ cmd: "codex", args: ["exec", "--ephemeral", "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check", "-C", room, "-m", "gpt-6.1-sol", "-c", "model_reasoning_effort=high", "-c", "project_doc_max_bytes=0", "--dangerously-bypass-approvals-and-sandbox", "-"], cwd: room, stdin: PROMPT }),
};

/** What a rater tries by hand: the whole set in Lumen, the default; in the other styles, what the style draws differently. */
const HANDS_ON = {
  accounts: () => "Open Settings with ⌘, and choose Accounts. Find the sync window for one mailbox and the one shared by all mailboxes. Visit different accounts with pointer and keyboard. Try Settings search and resizing. Never remove or sign in to an account, enter credentials or send mail.",
  senders: () => "Open Settings with ⌘, and choose Accounts. Try adding an alias for the first account, changing providers and using the keyboard at both window sizes. Stop before submission. Use only fictional addresses under .test and leave all passwords and tokens blank. Never send a test code or any mail.",
  signatures: () => "Open Settings with ⌘, and choose Signatures. Try picking the Studio address, each of the two Support addresses and the longest address by mouse and keyboard. Check Escape and reopening. The demo has no Gmail connection. Judge the picker up to choosing a source, excluding the demo provider response.",
  everyday: (full) => full
    ? "Try at least: moving through the list by keyboard, opening and leaving a conversation, replying and putting the draft away, a new message, search and getting out of it, the palette, selecting and archiving with undo, the right-click menu, a smaller window (about 1100x700)."
    : "Try at least the things this style changes: where new message lives, the list header, search, the quick filters, the list row, category suggestions in the sidebar, the reader's header and the reply controls in its toolbar, in light and dark, plus any other flow you need to score a cell honestly. Judge contrast with particular care, in both modes.",
  ai: (full) => full
    ? "Try at least, with `ai: true`: summarize a conversation from its toolbar; in a reply, press ⌘J, give an instruction, then try the strip's actions and Undo; press ⇧⌘K, ask about your mail, open a source and come back; describe an action in the same place, check its preview, Apply, then Undo; open Today and its digest; send someone a question and open it in Follow-ups to see the follow-up, then Nudge (nothing sends); open a conversation waiting for your reply and Use the reply prepared for it; create a filter with AI in Rules; look at Settings → AI → Writing style; and a smaller window (about 1100x700)."
    : "Try at least, with `ai: true`, the AI surfaces as this style draws them: the summary card, the ⌘J row and its strip, the Ask panel, an action's preview and its undo, Today and the digest, the follow-up line and the prepared reply, in light and dark, plus any other flow you need to score a cell honestly. Judge contrast with particular care, in both modes.",
  whatmatters: (full) => full
    ? "Try at least, with `ai: true`: open What matters from the sidebar and give it a few minutes to fill as the app reads the mail; move through it with j and k, open an item and put it away with Esc, hover an item and use Done, then Undo; use Later; open Coming up and scroll to the end (the automated mail and Earlier); right-click an item; and a smaller window (about 1100x700)."
    : "Try at least, with `ai: true`, What matters as this style draws it: the feed at rest, hovered, with an item open beside the reader, Coming up and Earlier, in light and dark, plus any other flow you need to score the screen honestly. Judge contrast with particular care, in both modes.",
  putaway: (full) => full
    ? "Try at least: the Inbox's line about mail put away and its Review; Put away from the sidebar (under More) and its help; open each kind of item and read why it's there; Back to Inbox and its Undo (z); Not Recibos, Don't file … automatically and their Undo; a rule that's off (turn one off in Rules) and Bring back all it put away; several selected and back at once; the right-click menu; search from Put away and Esc back; and a smaller window (about 1100x700)."
    : "Try at least, Put away as this style draws it: the Inbox's line, the list with its sections and each row's reason, the reason box in the reader with its actions, in light and dark, plus any other flow you need to score the screen honestly. Judge contrast with particular care, in both modes.",
  council: (full) => full
    ? "Try at least: in Moving the launch review, mark it unread (⌘⇧U), reply to Ana's message from its own menu and use Read it on the line that appears; in Venue for the offsite, reply, add someone new in Cc, then Remove quoted text and Add it back, and the line's ×; in a reply, write that you've attached something, then Attach a file (cancel the picker) and the ×; in Q1 retainer proposal, reply, then open the offered file, Attach it, remove it again and use the offer's ×; in Signed contract for the Lisbon project, reply, open Send later (the clock beside Send), reach Don't send if they reply by keyboard, turn it on and schedule for tomorrow, then read the reader's line and the drafts strip's row and open it; and a smaller window (about 1100x700)."
    : "Try at least, as this style draws them: the line above Send (someone replied, quoted history reaching someone new, a missing file) with its action and ×, the offered file on the quote's line beside Add … to Cc, the Send later menu with Don't send if they reply, and the scheduled reply in the reader and the drafts strip, in light and dark, plus any other flow you need to score a cell honestly. Judge contrast with particular care, in both modes.",
  calendar: (full) => full
    ? "Try at least: from Mail, switch to Calendar from the sidebar's switch and back (⌘2, ⌘1); move between weeks (j, k, t) and views (d, w, m, l); open an event and change its time, its calendar and its alert, then ⌘Z; make an event by pressing c and by dragging a span on the grid, name it and keep it with Return; move one and resize one by dragging; change one occurrence of the repeating stand-up; add a guest to an event and look at Send invitations; delete an event, then ⌘Z; hide a calendar from the sidebar and show it again; Month's \"N more\"; List; Settings → Calendar (rename a calendar, hide one); all of it by keyboard where you can; and a smaller window (about 1100x700)."
    : "Try at least, Calendar as this style draws it: Week, Day, Month and List, an event open in the inspector with its fields and menus, a new event being named, the sidebar's month and calendars, Settings → Calendar, in light and dark, plus any other flow you need to score a cell honestly. Judge contrast with particular care, in both modes.",
  people: (full) => full
    ? "Try at least, with `ai: \"stub\"`: open People from the sidebar; move through the people with j and k; type in its search (a name's start, a company's domain) and leave it with Esc; open a person, hover an item and use Done, then Undo; use Later; open an item's conversation and come back with Esc; scroll to Everyone; in a conversation with several people, hover a person's chip under the subject and open it (its card), then Open in People; switch Settings → Appearance → Layout to List and open a person there, then come back; and a smaller window (about 1100x700)."
    : "Try at least, with `ai: \"stub\"`, People as this style draws it: the list and a person's page, an item hovered, the search, Everyone, a person's card in a conversation's chip, in light and dark, plus any other flow you need to score a cell honestly. Judge contrast with particular care, in both modes.",
  asktask: (full) => full
    ? "Try at least, with `ai: \"stub\"`: press ⇧⌘K and give Ask a task in a sentence: write to someone (\"write to Ricardo Flroes saying the proposal is ready\", typo and all), pick one of the people it offers or type an address instead, then pick the account it asks for; reply to someone's email about something (\"reply to Isla's email about sprint planning saying I'll be there\") and pick the email; send someone a note at a time (\"send a note to Henry Haddad saying thanks for the tour tomorrow at 10\") and look at Send in the composer that opens; set a reminder (\"remind me tomorrow at 9 about the game tickets\") and Undo it; ask for something it declines (\"write to Henry and Isla saying the flat is booked\"); Stop a task, and Esc out of a choice; close Ask while a task runs and come back to it; do it all by keyboard; and a smaller window (about 1100x700)."
    : "Try at least, with `ai: \"stub\"`, Ask's tasks as this style draws them: a task's step while it runs, a choice of person, account and email, the composer a task opens with its Send later time, the reminder's snack and Undo, a task Ask declines, in light and dark, plus any other flow you need to score a cell honestly. Judge contrast with particular care, in both modes.",
};

function brief(design, runtime) {
  const hands = HANDS_ON[set](design === "lumen") + (design === "macos" ? " This style's sidebar is translucent on the real window; the screenshots flatten it onto the window's background." : "");
  // a stub round's raters hear of the stand-in and try it, never a provider (sets.mjs)
  return briefFor(readFileSync(join(runtime, SETS[set].brief), "utf8").replaceAll("{{DESIGN}}", NAMES[design]).replaceAll("{{DESIGN_ID}}", design).replace("{{HANDS_ON}}", hands), ai);
}

async function rate(design, rater, shots, runtime) {
  const dest = join(out, design);
  const room = mkdtempSync("/tmp/rate-");
  try {
    cpSync(shots, join(room, "shots"), { recursive: true });
    mkdirSync(join(room, "probes"));
    writeRedacted(join(room, "brief.md"), brief(design, runtime), secrets);
    // the harness and what it and the example import
    for (const f of ["harness.mjs", "model-stub.mjs", "sets.mjs", "keys.mjs"]) cpSync(join(runtime, f), join(room, f));
    cpSync(join(runtime, "capture.mjs"), join(room, "capture-example.mjs"));
    const { cmd, args, cwd, stdin } = COMMANDS[rater](room);
    const started = Date.now();
    const code = await run(cmd, args, { cwd, stdin, env: cleanEnv(runtime), log: join(dest, `${rater}.log`), timeout: 1.5 * HOURS });
    const file = join(room, "report.json");
    let problems = [`no report.json (exit ${code})`];
    if (existsSync(file)) {
      try { problems = reportProblems(JSON.parse(readFileSync(file, "utf8")), SETS[set].screens); } catch (e) { problems = [`bad JSON: ${e.message}`]; }
    }
    console.log(`${design}/${rater}: ${problems.length ? `${problems.length} problems: ${problems.slice(0, 3).join("; ")}` : "ok"} (${Math.round((Date.now() - started) / 60_000)} min)`);
    // what leaves the room is redacted on the way: a rater can read the owner's .env, and the brief can't make sure it doesn't
    if (existsSync(file)) copyRedacted(file, join(dest, `${rater}.json`), secrets);
    if (existsSync(join(room, "report.md"))) copyRedacted(join(room, "report.md"), join(dest, `${rater}.md`), secrets);
    copyRedacted(join(room, "probes"), join(dest, `${rater}-probes`), secrets);
  } finally { rmSync(room, { recursive: true, force: true }); }
}

const runtime = freeze();
console.log(`round ${sha}: frozen`);
try {
  for (const design of designs) {
    // real models take minutes a state, and a step the model decides may be tried again
    const code = await run(process.execPath, [join(runtime, "capture.mjs"), design, join(out, design, "shots"), "--screens", set, ...(ai ? ["--ai", ai] : [])], { env: cleanEnv(runtime), log: join(out, `capture-${design}.log`), timeout: (ai === "real" ? 1.5 : 0.2) * HOURS });
    const captured = readFileSync(join(out, `capture-${design}.log`), "utf8");
    if (code !== 0) throw new Error(`capture ${design} failed: ${captured.slice(-800)}`);
    if (ai === "real") {
      round.ai.runs[design] = captured.split("\n").filter((l) => l.startsWith("AI_RUN ")).map((l) => JSON.parse(l.slice(7)));
      writeRound();
    }
    const missing = shotFiles(set).filter((f) => !existsSync(join(out, design, "shots", f)));
    if (missing.length) throw new Error(`capture ${design} is missing ${missing.join(", ")}`);
    console.log(`${design}: captured`);
  }
  const jobs = designs.flatMap((design) => raters.map((rater) => () => rate(design, rater, join(out, design, "shots"), runtime)));
  await Promise.all(Array.from({ length: parallel }, async () => { for (let job = jobs.shift(); job; job = jobs.shift()) await job(); }));
} finally { rmSync(runtime, { recursive: true, force: true }); }
console.log("round finished");
