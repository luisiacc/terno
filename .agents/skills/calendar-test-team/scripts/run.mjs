// Run one trusted Playwright test body against the current checkout, outside normal test discovery.
// --mail opens Mail, with `receive` and `later`. STUDY_BUILD reuses one web build for a whole round.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const mail = args[0] === "--mail" && !!args.shift();
if (args.length !== 1) throw new Error("Expected the path to one scratch probe.ts");
const web = fileURLToPath(new URL("../../../../apps/web/", import.meta.url));
if (!existsSync(join(web, "../../packages/backend/dist/incoming.worker.cjs"))) {
  throw new Error("Run node packages/backend/scripts/build-incoming-worker.mjs from the checkout root first");
}
const probe = resolve(args[0]);
const body = readFileSync(probe, "utf8");
const out = mkdtempSync(join(dirname(probe), "attempt-"));
copyFileSync(probe, join(out, "probe.ts"));
const log = join(out, "run.log");
console.log(out);

const CALENDAR = `await page.keyboard.press("Meta+2");
  await expect(page.getByTestId("calendar-sidebar").getByText("Projects", { exact: true })).toBeVisible();
  await expect(page.getByTestId("calendar-time-grid").getByRole("button", { name: /Prototype testing/ })).toBeVisible();`;

// Mail that arrives is parsed from its raw source and handed to the sync pass, as a server's is. Nothing goes out: a send ends in the demo.
const MAIL = `const accounts = (await server.backend.store.accounts.list()).map((a) => ({ id: a.id, email: a.email, name: a.displayName }));
  let clock = server.backend.now(), received = 0;
  const ids: string[] = [];
  server.backend.options.now = () => clock;
  const later = async (minutes: number) => {
    clock += minutes * 60_000;
    await page.clock.setFixedTime(new Date(clock));
  };
  const receive = async (m: { from: string; subject: string; text?: string; html?: string; to?: string; cc?: string; account?: string; replyTo?: number; headers?: string }) => {
    await later(1);
    const account = accounts.find((a) => a.email === m.account) ?? accounts[0]!;
    const n = received++, earlier = m.replyTo === undefined ? [] : ids.slice(m.replyTo, m.replyTo + 1);
    ids.push("team-" + n + "@example.org");
    const raw = ["From: " + m.from, "To: " + (m.to ?? account.name + " <" + account.email + ">"), ...(m.cc ? ["Cc: " + m.cc] : []), "Subject: " + m.subject,
      "Date: " + new Date(clock).toUTCString(), "Message-ID: <" + ids[n] + ">", ...earlier.flatMap((id) => ["In-Reply-To: <" + id + ">", "References: <" + id + ">"]), ...(m.headers ? [m.headers] : []),
      "MIME-Version: 1.0", "Content-Type: " + (m.html ? "text/html" : "text/plain") + "; charset=utf-8", "", m.html ?? m.text ?? ""].join("\\r\\n");
    const { text, html, attachments, date, ...head } = await parseRaw(new TextEncoder().encode(raw));
    server.net.incoming.push(msg({ ...head, accountId: account.id, providerMsgId: "team-" + n, date: date ?? clock, bodyText: text ?? "", bodyHtml: html, snippet: (text ?? "").slice(0, 120), attachments, hasAttachments: attachments.length > 0 } as never));
    await server.backend.syncAccount(account.id);
    await expect(page.getByTestId("thread-row").filter({ hasText: m.subject.replace(/^Re: /, "") }).first()).toBeVisible();
    return n;
  };
  const openMail = async (subject: string) => {
    await page.getByTestId("thread-row").filter({ hasText: subject }).first().click();
    await expect(page.getByTestId("reader-subject")).toContainText(subject);
  };`;

async function reserveBuild() {
  for (let attempt = 0; attempt < 5; attempt++) {
    const socket = createServer().listen(0, "127.0.0.1");
    await once(socket, "listening");
    const port = socket.address().port;
    const build = join(web, "dist-e2e-" + port);
    try {
      mkdirSync(build);
      return { port, build };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    } finally {
      socket.close();
    }
  }
  throw new Error("Could not reserve a new build directory");
}

const scratch = mkdtempSync(join(tmpdir(), "terno-team-"));
const owned = [scratch];
try {
  const work = mkdtempSync(join(web, "dist-e2e-team-"));
  owned.push(work);
  const config = join(work, "playwright.config.ts");
  writeFileSync(config, `
import base from "../playwright.config";
export default {
  ...base, testDir: ".", testMatch: "study.spec.ts", globalSetup: undefined,
  webServer: { ...base.webServer, cwd: process.cwd(), reuseExistingServer: false },
};
`);
  writeFileSync(join(work, "study.spec.ts"), `
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { seedDemo, seedDemoCalendar } from "@terno/backend";
import { parseRaw } from "@terno/mail";
import { msg } from "@terno/store/conformance";
import { expect, fresh, test } from "../e2e/fixtures";

test.use({ backendOptions: { empty: true, network: true, noGoogle: true } });
test("Calendar session", async ({ app: page, server }) => {
  const out = process.env.STUDY_OUTPUT!;
  const feedUrl = "https://calendar.example.test/roster.ics";
  const feed = ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:crew@example.test",
    "DTSTART:20261023T140000Z", "DTEND:20261023T150000Z", "SUMMARY:Crew change",
    "END:VEVENT", "END:VCALENDAR", ""].join("\\r\\n");
  server.backend.net.fetchFor = (purpose) => async (url) => {
    if (purpose === "calendar-feed" && String(url) === feedUrl) return new Response(feed);
    throw new Error("External requests disabled for the study");
  };
  await page.context().route(/^https?:/, (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort());
  await seedDemo(server.backend.store, { threads: 40, accounts: 4, edition: "demo" });
  await seedDemoCalendar(server.backend);
  await fresh(page);
  ${mail ? MAIL : CALENDAR}
  const used = new Set<string>();
  const capture = async (name: string) => {
    if (!/^[a-z0-9-]+$/.test(name) || used.has(name)) throw new Error("Choose a unique capture name using lowercase letters, digits or hyphens");
    used.add(name);
    await page.screenshot({ path: join(out, name + ".png") });
    writeFileSync(join(out, name + ".txt"), await page.locator("body").ariaSnapshot());
  };
  await capture("start");
  page.setDefaultTimeout(4000);
  ${body}
});
`);
  const { port, build } = await reserveBuild();
  owned.push(build);
  const env = { ...process.env, E2E_PORT: String(port), TMPDIR: scratch, STUDY_OUTPUT: out,
    TZ: "America/Mexico_City", VITE_TARGET: "desktop" };
  delete env.E2E_PREBUILT;
  const { STUDY_BUILD } = process.env;
  if (STUDY_BUILD) {
    cpSync(STUDY_BUILD, build, { recursive: true });
    env.E2E_PREBUILT = "1";
  }
  delete env.ELECTRON_RUN_AS_NODE;
  // Signal Playwright directly so it can take its preview server down before cleanup.
  const child = spawn(process.execPath, [join(web, "node_modules/@playwright/test/cli.js"), "test", "--config", config,
    "--project=e2e", "--workers=1", "--timeout=120000", "--output", join(out, "results")],
    { cwd: web, env, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => {
    appendFileSync(log, chunk);
    process.stdout.write(chunk);
  });
  let interrupted = false;
  const cancel = () => {
    if (!interrupted) child.kill("SIGINT");
    interrupted = true;
  };
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, cancel);
  const [code] = await once(child, "close");
  process.exitCode = interrupted ? 130 : code ?? 1;
} finally {
  for (const dir of owned.reverse()) rmSync(dir, { recursive: true, force: true });
}
