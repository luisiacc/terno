/**
 * Plan 317: typing in the find bar marks the open conversation on each keystroke. Three long designed mails, open, dense
 * with what's typed: from a keystroke to its count on screen stays quick. In the perf stage (plan 139): it reads a clock, alone.
 */
import type { IncomingMessage } from "@terno/store";
import { sqlDb } from "../../backend-dev/src/server";
import { E2E_NOW } from "./constants";
import { expect, fresh, rows, search, test } from "./fixtures";

test("a keystroke in the find bar to its count, over three open 120 KB mails dense with matches", async ({ app: page, server }) => {
  const accountId = sqlDb(server.backend.store).get<{ id: number }>("SELECT id FROM accounts ORDER BY id LIMIT 1")!.id;
  const block = `<tr><td style="padding:8px"><p>All live <b>Acupuncture</b> CEU workshops have <span style="color:red">free registration</span>, code <u>BLACK</u>FRIDAY.</p></td></tr>`;
  const body = `<table width="600">${block.repeat(Math.ceil(120_000 / block.length))}</table>`;
  const mail = (i: number): IncomingMessage => ({
    accountId, providerMsgId: `pfp-${i}`, providerThreadId: "pfp", rfcMessageId: `<pfp-${i}@e2e.test>`, inReplyTo: i ? `<pfp-${i - 1}@e2e.test>` : null, references: i ? [`<pfp-${i - 1}@e2e.test>`] : [],
    from: { name: "AcuMicro", email: "info@acu.example" }, to: [{ name: "Luis", email: "luis@else.example" }], cc: [], bcc: [],
    subject: "Zzperf find", date: E2E_NOW - (3 - i) * 3_600_000, snippet: "", bodyText: null, bodyHtml: body, bodyState: "full", listId: null,
    isRead: false, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: body.length,
  });
  await server.backend.store.sync.ingest([mail(0), mail(1), mail(2)], { applyFilters: false, now: E2E_NOW, classifier: null });
  await fresh(page);
  await search(page, "subject:zzperf");
  await rows(page).first().click();
  await expect(page.getByTestId("reader").locator("iframe")).toHaveCount(3);
  await expect.poll(() => page.getByTestId("reader").locator("iframe").evaluateAll((fs) => fs.every((f) => (f as HTMLIFrameElement).contentDocument?.querySelector("[data-terno-flow]")))).toBe(true);
  await page.keyboard.press("ControlOrMeta+f");
  await expect(page.getByTestId("reader-find-field")).toBeFocused();

  // each keystroke as the field gets it (React reads the input event), timed in the page to the frame its count shows in
  const times = await page.evaluate(async () => {
    const input = document.querySelector<HTMLInputElement>("[data-testid=reader-find-field]")!;
    // what's on screen for a phrase: its count and the match in hand (a longer phrase can keep the count)
    const count = () => {
      const marks = [...document.querySelectorAll("iframe")].flatMap((f) => [...(f.contentDocument?.querySelectorAll("mark[data-reader-current]") ?? [])]);
      return `${document.querySelector("[data-testid=reader-find-count]")?.textContent ?? ""}|${marks.map((m) => m.textContent).join("")}`;
    };
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    const out: number[] = [];
    for (const phrase of ["a", "ac", "acu", "acup", "acupuncture", "acupuncture ceu", "code blackfriday", ""]) {
      const before = count();
      const t0 = performance.now();
      setValue.call(input, phrase);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise<void>((done) => {
        const check = () => (count() !== before || performance.now() - t0 > 2000 ? done() : requestAnimationFrame(check));
        requestAnimationFrame(check);
      });
      out.push(performance.now() - t0);
      // (a beat between keys, as typing has)
      await new Promise((r) => setTimeout(r, 50));
    }
    return out;
  });
  await expect(page.getByTestId("reader-find-count")).toHaveText("");
  console.log(`find keystrokes (ms): ${times.map((t) => t.toFixed(1)).join(", ")}`);
  // 900 matches capped to 300 a body, three bodies: within a few frames, never a stall
  for (const ms of times) expect(ms).toBeLessThan(120);
});
