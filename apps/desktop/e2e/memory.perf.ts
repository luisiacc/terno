/**
 * Plan 338: the mail engine's memory, held to a budget. The packaged app syncs an IMAP account on this test's own
 * imapkit server (newsletters with heavy HTML, plain mail with quotes, PDFs), and the engine's footprint (what Activity
 * Monitor shows) is sampled through the sync and after it rests: its peak, and its rest once SQLite has given its cache
 * back and the incoming worker has ended. Alone on the machine (@alone, playwright.startup.config.ts): a crowded
 * machine changes what V8 keeps.
 *
 * Afterwards the profile's database is read: every attachment was stored, and every one decodes to the bytes the
 * server sent (the shipped runtime's native base64, which unit tests on Node 24 can't reach).
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron, expect, test, type ElectronApplication } from "@playwright/test";
import imapkit from "imapkit";
import { SMTPServer } from "smtp-server";
import { blockExternal, cleanupOwned, closePackaged, copyTree } from "./packaged-fixture";

const here = dirname(fileURLToPath(import.meta.url));
const SOURCE_APP = join(here, "../release/mac-arm64/Terno.app");
const ME = "memory@test.local";
const MESSAGES = 2500;
/** at least this many PDFs stored (the sync takes what its body policy fetches: ~75 of the 145 here) */
const MIN_FILES = 50;
/**
 * Footprint budgets, MB, on this mailbox. Before plan 338 (two runs): highest 348–351, floor at rest 225–247. After (five
 * runs, load 4 to 13): highest 258–310, floor 116–190. At rest the sync's 40 s tick lifts the engine and SQLite's
 * release lets it down again, so the rest is the floor of a tick's cycle. Both budgets reject every run before; their
 * margins are thin (15–20 MB), so this runs alone.
 */
const PEAK_BUDGET = 330;
const REST_BUDGET = 210;

// deterministic content: the same mailbox every run
let seed = 338;
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const pick = <T,>(a: readonly T[]) => a[Math.floor(random() * a.length)]!;
const WORDS = "the quarterly report meeting tomorrow invoice project update please review attached schedule delivery order confirmation team budget design proposal launch weekly newsletter offer account travel booking flight hotel dinner thanks regards".split(" ");
const words = (n: number) => Array.from({ length: n }, () => pick(WORDS)).join(" ");
const PEOPLE = Array.from({ length: 120 }, (_, i) => `Person ${i} <p${i}@corp${i % 30}.example>`);
const LISTS = Array.from({ length: 40 }, (_, i) => `news${i}.example`);
/** what each attachment holds: its message's number, as a byte, `size` times */
const attachments = new Map<string, { size: number; byte: number }>();

function message(i: number, now: number): string {
  const kind = random();
  // all inside the first sync's 180-day window: one pass, no backfill
  const date = new Date(now - Math.floor(random() * 150 * 86_400_000)).toUTCString();
  const head = (from: string) => [`From: ${from}`, `To: ${ME}`, `Subject: ${words(5)}`, `Message-ID: <memory-${i}@test.local>`, `Date: ${date}`, "MIME-Version: 1.0"];
  if (kind < 0.45) {
    const list = pick(LISTS);
    const html = `<html><head><style>${".c{color:#333;padding:8px}".repeat(150)}</style></head><body>${Array.from({ length: 50 }, () => `<table><tr><td class="c"><a href="https://${list}/x">${words(20)}</a><img src="https://${list}/i.png" width=600></td></tr></table>`).join("")}</body></html>`;
    return [...head(`Newsletter <hello@${list}>`), `List-Id: <${list}>`, `List-Unsubscribe: <mailto:off@${list}>`, `Content-Type: multipart/alternative; boundary="b${i}"`, "", `--b${i}`, "Content-Type: text/plain; charset=utf-8", "", words(300), `--b${i}`, "Content-Type: text/html; charset=utf-8", "", html, `--b${i}--`, ""].join("\r\n");
  }
  const body = Array.from({ length: 3 + Math.floor(random() * 10) }, () => words(40)).join("\r\n\r\n") + (random() < 0.5 ? "\r\n\r\nOn Monday someone wrote:\r\n" + Array.from({ length: 30 }, () => "> " + words(12)).join("\r\n") : "");
  if (kind < 0.57) {
    // 12% carry a PDF of 150–400 KB: ~80 MB in all, well inside the account's attachment budget
    const name = `doc${i}.pdf`, size = 150_000 + Math.floor(random() * 250_000), byte = i % 251;
    attachments.set(name, { size, byte });
    const data = Buffer.alloc(size, byte).toString("base64").replace(/.{76}/g, "$&\r\n");
    return [...head(pick(PEOPLE)), `Content-Type: multipart/mixed; boundary="m${i}"`, "", `--m${i}`, "Content-Type: text/plain; charset=utf-8", "", body, `--m${i}`, `Content-Type: application/pdf; name="${name}"`, "Content-Transfer-Encoding: base64", `Content-Disposition: attachment; filename="${name}"`, "", data, `--m${i}--`, ""].join("\r\n");
  }
  return [...head(pick(PEOPLE)), "Content-Type: text/plain; charset=utf-8", "", body].join("\r\n");
}

/** the process's footprint in MB (`footprint`, as Activity Monitor counts it) */
function footprintMb(pid: number): number {
  const out = execFileSync("footprint", ["-p", String(pid)], { encoding: "utf8" });
  const [, value, unit] = out.match(/Footprint: ([\d.]+) ([KMG]B)/)!;
  return Number(value) * ({ KB: 1 / 1024, MB: 1, GB: 1024 } as Record<string, number>)[unit!]!;
}
const cpu = (pid: number) => Number(execFileSync("ps", ["-o", "%cpu=", "-p", String(pid)], { encoding: "utf8" }).trim() || 0);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("the mail engine's memory through an IMAP sync and at rest, and every attachment stored exactly @alone", async () => {
  test.skip(!existsSync(SOURCE_APP), "run `pnpm dist:mac` first");
  test.setTimeout(10 * 60_000);
  const imap = imapkit({
    plugins: ["IDLE", "MOVE", "UIDPLUS", "SPECIAL-USE", "ENABLE", "CONDSTORE"],
    users: { [ME]: { password: "memory-password" } },
    storage: { INBOX: {}, "": { separator: "/", folders: { Sent: { "special-use": "\\Sent" }, Archive: { "special-use": "\\Archive" }, Junk: { "special-use": "\\Junk" }, Trash: { "special-use": "\\Trash" }, Drafts: { "special-use": "\\Drafts" } } } },
  });
  const imapPort = await imap.start(0, "127.0.0.1");
  const now = Date.now();
  for (let i = 0; i < MESSAGES; i++) imap.control.addMessage(i % 8 === 0 ? "Sent" : "INBOX", { raw: message(i, now), flags: random() < 0.7 ? ["\\Seen"] : [] });
  const smtp = new SMTPServer({ authOptional: true, disabledCommands: ["STARTTLS"], logger: false, onAuth: (_a, _s, cb) => cb(null, { user: "memory" }), onData: (s, _x, cb) => (s.resume(), s.on("end", () => cb())) });
  await new Promise<void>((r) => smtp.listen(0, "127.0.0.1", r));
  const smtpPort = (smtp.server.address() as { port: number }).port;
  const workdir = mkdtempSync(join("/tmp", "terno-memory-"));
  let app: ElectronApplication | undefined;
  try {
    const appPath = join(workdir, "Terno.app");
    copyTree(SOURCE_APP, appPath);
    const profile = join(workdir, "profile");
    const env: Record<string, string> = { ...Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined)), TERNO_DEMO: "1", TERNO_TEST_LANGUAGES: "en-US", TERNO_USER_DATA: profile, TERNO_TEST_IMAP_INSECURE: "1" };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.TERNO_DEV_URL;
    app = await electron.launch({ executablePath: join(appPath, "Contents/MacOS/Terno"), env });
    await blockExternal(app);
    // only synthetic passwords in this temporary profile; never the native Keychain
    await app.evaluate(({ safeStorage }) => {
      safeStorage.isAsyncEncryptionAvailable = async () => true;
      safeStorage.encryptStringAsync = async (value) => Buffer.from(value, "utf8");
      safeStorage.decryptStringAsync = async (value) => ({ result: value.toString("utf8"), shouldReEncrypt: false });
    });
    const page = await app.firstWindow();
    await page.locator("[data-testid=thread-row]").first().waitFor({ timeout: 60_000 });
    const engine = await app.evaluate(({ app: a }) => a.getAppMetrics().find((m) => m.type === "Utility" && (m.serviceName === "Terno Mail Engine" || m.name === "Terno Mail Engine"))?.pid ?? null);
    expect(engine, "the mail engine's process").not.toBeNull();

    // the shipped runtime's native base64 (main and the engine run one V8), called as plan 338's codec calls it,
    // answers as the old helpers did (computed here, on the portable path) on the texts that decide (Codex review #7)
    const texts = ["", "QQ==", "QR==", "QUI=", "QUJ=", "QUJD", "QUJDRA==", "QUJDRB==", Buffer.alloc(48 * 1024, 165).toString("base64")];
    const native = await app.evaluate((_, list) => {
      const codec = Uint8Array as unknown as { fromBase64(text: string, o: { lastChunkHandling: "strict" }): Uint8Array };
      return list.map((text) => { try { const bytes = codec.fromBase64(text, { lastChunkHandling: "strict" }); return { bytes: [...bytes], again: (bytes as Uint8Array & { toBase64(): string }).toBase64() }; } catch { return "refused"; } });
    }, texts);
    expect(native).toEqual(texts.map((text) => {
      const bytes = Buffer.from(text, "base64");
      return bytes.toString("base64") === text ? { bytes: [...bytes], again: text } : "refused";
    }));

    // sampled from before the account is added, every 2 s, to the end (Codex review #6)
    const samples: { at: number; mb: number }[] = [];
    const sample = () => samples.push({ at: Date.now(), mb: footprintMb(engine!) });
    const sampler = setInterval(sample, 2000);
    let peak = 0, rest = 0;
    try {
      await page.getByTestId("sidebar").getByText("Add account").click();
      await page.getByTestId("connect-imap").click();
      await page.getByTestId("imap-email").fill(ME);
      await page.getByTestId("imap-password").fill("memory-password");
      await page.getByTestId("imap-host").fill("127.0.0.1");
      await page.getByLabel("IMAP port").fill(String(imapPort));
      await page.getByTestId("smtp-host").fill("127.0.0.1");
      await page.getByLabel("SMTP port").fill(String(smtpPort));
      await page.getByTestId("imap-submit").click();
      await expect(page.getByTestId("add-account-dialog")).toHaveCount(0, { timeout: 60_000 });
      // synced: every message in, the stored files no longer growing, and the engine quiet (read beside the app, WAL)
      const live = new DatabaseSync(join(profile, "terno.db"), { readOnly: true });
      const started = Date.now();
      let last = -1, steady = 0;
      try {
        const counts = live.prepare(`SELECT (SELECT count(*) FROM messages m JOIN accounts a ON a.id = m.account_id WHERE a.email = ?) AS messages,
          (SELECT count(*) FROM attachment_assets WHERE complete = 1 AND filename LIKE 'doc%.pdf') AS files`);
        while (steady < 10) {
          expect(Date.now() - started, "the sync finished").toBeLessThan(6 * 60_000);
          await sleep(2000);
          const now = counts.get(ME) as { messages: number; files: number };
          steady = now.messages >= MESSAGES && now.files === last && cpu(engine!) < 3 ? steady + 1 : 0;
          last = now.files;
        }
      } finally {
        live.close();
      }
      const synced = Date.now();
      // at rest: past the worker's retirement (90 s after its last job) and SQLite's release (30 s after a use; the
      // sync's tick still reads every 40 s), then a tick's cycle of samples
      await sleep(100_000);
      const from = Date.now();
      await sleep(40_000);
      clearInterval(sampler);
      const rested = samples.filter((s) => s.at >= from).map((s) => s.mb).sort((a, b) => a - b);
      // the highest at any moment, the sync's and the rest's (the old build's ticks peaked after the sync)
      peak = Math.max(...samples.map((s) => s.mb));
      // the floor of a tick's cycle: what the engine comes back to between the sync's ticks
      rest = rested[0]!;
      // the whole run, a sample per 2 s (s after the account was added: MB), for reading a failure
      console.log(`plan 338 memory trace: ${samples.map((x) => `${Math.round((x.at - started) / 1000)}:${Math.round(x.mb)}`).join(" ")}`);
      console.log(`plan 338 memory: engine highest ${peak.toFixed(0)} MB, rest ${rest.toFixed(0)} MB (to ${rested.at(-1)!.toFixed(0)} in the cycle), sync ${Math.round((synced - started) / 1000)} s`);
    } finally {
      clearInterval(sampler);
    }
    await closePackaged(app);
    app = undefined;

    // what was stored (second review #4, #5): every message whose files the sync captured has its PDF, once, sealed;
    // none was given up; enough of them to have exercised the path; every chunk the one canonical text of its bytes
    const db = new DatabaseSync(join(profile, "terno.db"), { readOnly: true });
    try {
      const sealed = db.prepare("SELECT id, filename, size FROM attachment_assets WHERE complete = 1 AND filename LIKE 'doc%.pdf'").all() as { id: string; filename: string; size: number }[];
      const captured = db.prepare("SELECT rfc_message_id AS id, attachments_captured AS state FROM messages WHERE rfc_message_id LIKE '%memory-%@test.local%' AND attachments_captured <> 0").all() as { id: string; state: number }[];
      const files = captured.map((m) => `doc${/memory-(\d+)@/.exec(m.id)![1]}.pdf`).filter((name) => attachments.has(name));
      expect(captured.filter((m) => m.state === 2).map((m) => m.id), "files given up").toEqual([]);
      expect(sealed.map((a) => a.filename).sort(), "a sealed file per captured message, once").toEqual([...files].sort());
      expect(sealed.length, "files stored").toBeGreaterThanOrEqual(MIN_FILES);
      const chunks = db.prepare("SELECT b.data_base64 AS data FROM attachment_chunks c JOIN attachment_bytes b ON b.chunk_id = c.id WHERE c.asset_id = ? ORDER BY c.position");
      for (const asset of sealed) {
        const expected = attachments.get(asset.filename)!;
        expect(asset.size, asset.filename).toBe(expected.size);
        const stored = (chunks.all(asset.id) as { data: string }[]).map((c) => c.data);
        expect(stored.length, asset.filename).toBe(Math.ceil(expected.size / (48 * 1024)));
        stored.forEach((data, i) => {
          const canonical = Buffer.alloc(Math.min(48 * 1024, expected.size - i * 48 * 1024), expected.byte).toString("base64");
          expect(data === canonical, `${asset.filename} chunk ${i}: the canonical text of its bytes`).toBe(true);
        });
      }
    } finally {
      db.close();
    }
    expect(peak, "the engine's highest footprint, MB").toBeLessThan(PEAK_BUDGET);
    expect(rest, "the engine's footprint at rest (a tick's floor), MB").toBeLessThan(REST_BUDGET);
  } finally {
    await cleanupOwned([
      () => closePackaged(app),
      () => imap.stop(),
      () => new Promise<void>((r) => smtp.close(() => r())),
      () => rmSync(workdir, { recursive: true, force: true }),
    ]);
  }
});
