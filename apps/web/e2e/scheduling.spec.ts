/**
 * Plan 511: an email that names a time, above its own words: free or what's in the way, added without leaving Mail, the
 * reply that says yes, another time suggested, then its change and its cancellation. What each kind of email means is the
 * corpus's (`packages/core/src/scheduling`), and what a line says in each state is `packages/client/src/scheduling.test.ts`'s.
 */
import { msg } from "@terno/store/conformance";
import { E2E_NOW } from "./constants";
import { axeBothModes, expect, scenario, selectThread, test } from "./fixtures";

const ZONE = "America/Mexico_City";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const dev = { clientId: "setup", origin: "dev" } as const;
const ana = { name: "Ana Ruiz", email: "ana.ruiz@example.org" };
/** a day from now, at an hour in the page's zone (six hours behind UTC all year) */
const at = (days: number, hour: number) => Math.floor((E2E_NOW - 6 * HOUR) / DAY) * DAY + days * DAY + (hour + 6) * HOUR;
const say = (ms: number, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: ZONE, ...options }).format(ms);
const day = (ms: number) => say(ms, { month: "long", day: "numeric" });

test("a time in an email: added, answered, moved and cancelled without leaving Mail", async ({ app: page, server }) => {
  const store = server.backend.store, rpc = server.backend.server;
  const account = (await store.accounts.list()).find((a) => a.email.endsWith("@icloud.com"))!;
  const me = { name: "Luis", email: account.email };
  await rpc.invoke("settings.update", { calendarEnabled: true }, dev);
  const roots = new Map<string, string>();
  let n = 0;
  const deliver = async (subject: string, bodyText: string, over: Partial<Parameters<typeof msg>[0]> = {}) => {
    const id = `sched-${++n}`, root = roots.get(subject);
    const { touched } = await store.sync.ingest([msg({ accountId: account.id, providerMsgId: id, rfcMessageId: `<${id}@example.org>`, subject: root ? `Re: ${subject}` : subject, from: ana, to: [me], date: E2E_NOW - HOUR + n * 60_000, bodyText, ...(root && { inReplyTo: root, references: [root] }), ...over })], { applyFilters: false, now: E2E_NOW, classifier: null });
    if (!root) roots.set(subject, `<${id}@example.org>`);
    // as live mail does: the conversation on screen refetches
    rpc.emit("changed", { threadIds: touched });
    return touched[0]!;
  };
  const calendars = async () => (await rpc.invoke("calendar.state", {}, dev)).calendars;
  const mine = (await calendars()).find((c) => c.accountId === account.id && c.writable)!;
  const local = (ms: number) => new Date(ms - 6 * HOUR).toISOString().slice(0, 16);
  const events = async () => (await rpc.invoke("calendar.range", { fromMs: at(0, 0), toMs: at(30, 0) }, dev)).filter((e) => e.title === "Design review");

  const review = await deliver("Design review", `Hi Luis,\n\nCan we meet on ${day(at(7, 15))} at 3 PM to go over the new designs? https://meet.google.com/abc-defg-hij\n\nAna`);
  const busyAt = at(8, 11);
  await rpc.invoke("calendar.save", { draft: { calendarId: mine.id, title: "Dentist", start: { kind: "zoned", local: local(busyAt - HOUR / 2), zone: ZONE }, end: { kind: "zoned", local: local(busyAt + HOUR / 2), zone: ZONE }, allDay: false } }, dev);
  const busy = await deliver("Quarterly numbers", `Could you do ${day(busyAt)} at 11 AM for 45 minutes?`);
  const options = await deliver("Coffee next week", `Any of these work for you?\n\n- ${day(at(7, 9))} at 9 AM\n- ${day(busyAt)} at 11 AM\n- ${day(at(9, 16))} at 4 PM`);
  const quiet = await deliver("Release notes", `We shipped it on Tuesday at 3 PM. The report is due ${day(at(7, 15))} at 5 PM.`);
  await page.reload();
  const line = page.getByTestId("scheduling-line");
  const surface = page.getByTestId("calendar-surface");
  const shot = async (name: string) => {
    if (!process.env.CALENDAR_SHOTS) return;
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.screenshot({ path: `${process.env.CALENDAR_SHOTS}/${name}-${scheme}.png` });
    }
    await page.emulateMedia({ colorScheme: "light" });
  };

  await scenario("free: added in one press, with Undo, and the conversation stays", async () => {
    await selectThread(page, review, "subject:Design");
    await expect(line).toHaveText(new RegExp(`${say(at(7, 15), { weekday: "short", month: "short", day: "numeric" })}, 3:00\\sPM · You’re free`));
    // the time can be put right first (plan 514): the pencil, named "Change the time"
    await expect(line.getByRole("button")).toHaveText(["Add to calendar", "Suggest another time", ""]);
    await expect(line.getByTestId("scheduling-change")).toHaveAccessibleName("Change the time");
    // on a card: bare, it read as the message's own first words (the owner)
    await expect(line).toHaveClass(/\bai-card\b/);
    await axeBothModes(page, "[data-testid=scheduling-line]");
    await shot("free");
    await line.getByTestId("scheduling-add").click();
    await expect(line).toHaveAttribute("data-kind", "saved");
    await expect(line).toContainText(/In your calendar · .*3:00\s–\s3:30\sPM/);
    // the keyboard goes on to what's next, and Calendar is one shortcut away
    await expect(line.getByTestId("scheduling-reply")).toBeFocused();
    await page.keyboard.press("Meta+2");
    await expect(surface).toBeVisible();
    await page.keyboard.press("Meta+1");
    await expect(page.getByTestId("snack")).toContainText("Added “Design review”");
    await expect(surface).toHaveCount(0);
    expect(await events()).toMatchObject([{ startMs: at(7, 15), endMs: at(7, 15) + HOUR / 2 }]);
    await page.getByTestId("snack").getByRole("button", { name: /Undo/ }).click();
    await expect(line).toHaveAttribute("data-kind", "proposed");
    expect(await events()).toEqual([]);
    // by a key it's there at once, its tick too; pressed, the line gives way to it (plan 538)
    await expect(line.locator(".drawn-tick")).toHaveCount(0);
    const words = line.getByTestId("scheduling-row").locator("p > span").first();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await line.getByTestId("scheduling-add").press("Enter");
    await expect(line).toHaveAttribute("data-kind", "saved");
    await expect(line.locator(".drawn-tick")).toHaveCSS("transition-property", "none");
    await expect(line.locator(".drawn-tick path")).toHaveCSS("transition-property", "none");
    await expect(words).not.toHaveClass(/starting:opacity-0/);
    await page.getByTestId("snack").getByRole("button", { name: /Undo/ }).click();
    await expect(line).toHaveAttribute("data-kind", "proposed");
    // put right first: another time is another row, and the keyboard is still on what's next, never on the copy that fades
    await line.getByTestId("scheduling-change").click();
    const check = page.getByTestId("scheduling-check");
    await check.getByTestId("scheduling-check-start-time").getByRole("spinbutton").first().press("ArrowUp");
    await page.keyboard.press("Enter");
    await check.getByTestId("scheduling-check-done").click();
    await expect(line).toContainText(/In your calendar · .*4:00\s–\s4:30\sPM/);
    await expect(line.locator("button:not([inert] button)").first()).toBeFocused();
    await page.getByTestId("snack").getByRole("button", { name: /Undo/ }).click();
    await expect(line).toHaveAttribute("data-kind", "proposed");
    await line.getByTestId("scheduling-add").click();
    await expect(line).toHaveAttribute("data-kind", "saved");
    await expect(words).toHaveClass(/starting:opacity-0/);
    await expect(line.locator(".drawn-tick")).toBeVisible();
    await expect(line.getByTestId("scheduling-reply")).toBeFocused();
    // (what it said is gone, copy and all)
    await expect(line.locator("[aria-hidden][inert]")).toHaveCount(0);
    await expect(words).toHaveCSS("opacity", "1");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await shot("saved");
  });

  await scenario("Reply says yes in words to edit; Open shows the event on its day", async () => {
    await line.getByTestId("scheduling-reply").click();
    const body = page.getByTestId("compose-body");
    await expect(body).toContainText(`${say(at(7, 15), { weekday: "long", month: "long", day: "numeric" })} at 3:00 PM works for me.`);
    await expect(body).toBeFocused();
    await shot("reply");
    await line.getByTestId("scheduling-open").click();
    await expect(surface).toBeVisible();
    await expect(page.getByTestId("calendar-inspector")).toContainText("Design review");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Meta+1");
    await expect(surface).toHaveCount(0);
  });

  await scenario("a change updates the event, and a cancellation takes it away, each with Undo", async () => {
    await deliver("Design review", `Sorry, can we move our call to ${day(at(9, 10))} at 10 AM?`);
    await page.reload();
    await selectThread(page, review, "subject:Design");
    await expect(line).toHaveAttribute("data-kind", "moved");
    await expect(line).toContainText("was Thu, 3:00");
    await shot("moved");
    await line.getByTestId("scheduling-update").click();
    await expect(line).toHaveAttribute("data-kind", "saved");
    expect(await events()).toMatchObject([{ startMs: at(9, 10), endMs: at(9, 10) + HOUR / 2 }]);
    // it changes it and doesn't say how: never only "In your calendar"
    await deliver("Design review", "We shall have to postpone; I'll come back to you with new dates.");
    await page.reload();
    await selectThread(page, review, "subject:Design");
    await expect(line).toContainText(/This may have changed · .* · still in your calendar/);
    await expect(line.getByRole("button")).toHaveText(["Open"]);
    await axeBothModes(page, "[data-testid=scheduling-line]");
    await shot("unsure");
    await deliver("Design review", "Something came up and I have to cancel our call. Sorry!");
    await page.reload();
    await selectThread(page, review, "subject:Design");
    await expect(line).toHaveAttribute("data-kind", "cancelled");
    await shot("cancelled");
    await line.getByTestId("scheduling-remove").click();
    await expect(line).toHaveCount(0);
    expect(await events()).toEqual([]);
    // the keyboard's place isn't lost with the line: it's on the conversation, and Undo brings the line back to it
    await expect(page.getByTestId("reader")).toBeFocused();
    await page.keyboard.press("z");
    await expect(line).toHaveAttribute("data-kind", "cancelled");
    await expect(line.getByTestId("scheduling-remove")).toBeFocused();
    await line.getByTestId("scheduling-remove").click();
    await expect(line).toHaveCount(0);
  });

  await scenario("busy: another time is suggested from the reply, on the day they asked", async () => {
    await selectThread(page, busy, "subject:Quarterly");
    await expect(line).toContainText("Overlaps Dentist");
    await expect(line.getByRole("button")).toHaveText(["Suggest another time", "Add to calendar", ""]);
    await shot("busy");
    await line.getByTestId("scheduling-suggest").click();
    const finder = page.getByTestId("time-options");
    await expect(finder).toBeVisible();
    await expect(finder).toContainText("45 min");
    await expect(finder.getByTestId("time-option").first()).toBeVisible();
    await shot("suggest");
    await finder.getByTestId("time-option").first().click();
    await finder.getByRole("button", { name: /Insert/ }).click();
    const body = page.getByTestId("compose-body");
    await expect(body).toContainText("Could we do one of these instead?");
    await expect(body).toContainText("(Mexico City time)");
    await shot("suggested");
  });

  await scenario("writing a time that's taken says so above Send, and another is one press away", async () => {
    const note = page.getByTestId("before-send"), body = page.getByTestId("compose-body");
    // plan 523: the day is the one the line shows, when the words name none
    await body.press("ControlOrMeta+a");
    await body.pressSequentially("Could we do 4pm, or 11am?");
    await expect(note).toHaveAttribute("data-kind", "clash");
    await expect(note).toContainText(/11:00\sAM overlaps Dentist/);
    await body.press("ControlOrMeta+a");
    await body.pressSequentially("I land at 11am.");
    await expect(note).toHaveCount(0);
    await body.press("ControlOrMeta+a");
    await body.pressSequentially(`${day(busyAt)} at 11 AM works for me.`);
    await expect(note).toHaveAttribute("data-kind", "clash");
    await expect(note).toContainText(/11:00\sAM overlaps Dentist/);
    await axeBothModes(page, "[data-testid=before-send]");
    await shot("clash");
    await note.getByTestId("before-send-fix").click();
    await expect(page.getByTestId("time-options")).toBeVisible();
    await page.keyboard.press("Escape");
    await note.getByTestId("before-send-dismiss").click();
    await expect(note).toHaveCount(0);
    // a free one says nothing
    await body.press("ControlOrMeta+a");
    await body.pressSequentially(`${day(at(9, 16))} at 4 PM works for me.`);
    await page.waitForTimeout(1_200);
    await expect(note).toHaveCount(0);
    // plan 517: a window with something in it is said as the window, and Find a time looks inside it
    await body.press("ControlOrMeta+a");
    await body.pressSequentially(`I'm free ${day(busyAt)} between 10 AM and 1 PM.`);
    await expect(note).toContainText(/between 10:00\sAM and 1:00\sPM overlaps Dentist/);
    await shot("clash-window");
    await note.getByTestId("before-send-fix").click();
    await expect(page.getByTestId("time-options")).toBeVisible();
    await page.keyboard.press("Escape");
  });

  await scenario("a pinned forward to someone else never gets the answer", async () => {
    await selectThread(page, options, "subject:Coffee");
    await page.keyboard.press("f");
    const body = page.getByTestId("compose-body");
    await expect(body).toBeVisible();
    await page.getByTestId("composer").getByRole("button", { name: /Pin/ }).first().click();
    const was = await body.innerText();
    await line.getByTestId("scheduling-suggest").click();
    await expect(page.getByTestId("snack")).toContainText("goes to someone else");
    await expect(page.getByTestId("time-options")).toHaveCount(0);
    expect(await body.innerText()).toBe(was);
    await page.getByTestId("composer").getByRole("button", { name: /Discard|Delete/ }).first().click();
    await expect(body).toHaveCount(0);
  });

  await scenario("mail sent as HTML alone: what it quotes isn't offered, a day-long event isn't in the way, and the place comes along", async () => {
    await rpc.invoke("calendar.save", { draft: { calendarId: mine.id, title: "Off-site week", start: { kind: "date", date: local(at(10, 0)).slice(0, 10) }, end: { kind: "date", date: local(at(11, 0)).slice(0, 10) }, allDay: true, busy: true } }, dev);
    const html = `<div>Hi Luis,</div><div>Could we do ${day(at(10, 13))} at 1 PM at Cafe Nube?</div><blockquote>Can we meet on ${day(at(9, 9))} at 9 AM?</blockquote>`;
    const lunch = await deliver("Lunch", html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(), { bodyHtml: html });
    await page.reload();
    await selectThread(page, lunch, "subject:Lunch");
    await expect(line.getByTestId("scheduling-row")).toHaveCount(1);
    await expect(line).toContainText(/1:00\sPM · Off-site week, all day/);
    await expect(line.getByRole("button")).toHaveText(["Add to calendar", "Suggest another time", ""]);
    await shot("all-day");
    await line.getByTestId("scheduling-add").click();
    await expect(line).toHaveAttribute("data-kind", "saved");
    const [saved] = (await rpc.invoke("calendar.range", { fromMs: at(0, 0), toMs: at(30, 0) }, dev)).filter((e) => e.title === "Lunch");
    expect(saved).toMatchObject({ location: "Cafe Nube", startMs: at(10, 13) });
  });

  await scenario("several times say which fit, and one is picked; mail that arranges nothing has no line", async () => {
    await selectThread(page, options, "subject:Coffee");
    await expect(line.getByTestId("scheduling-row")).toHaveCount(3);
    await expect(line.getByTestId("scheduling-status")).toHaveText([/You’re free/, /Overlaps Dentist/, /You’re free/]);
    await axeBothModes(page, "[data-testid=scheduling-line]");
    await shot("several");
    await line.getByTestId("scheduling-add").nth(2).click();
    await expect(line).toHaveAttribute("data-kind", "saved");
    await expect(line).toContainText(/4:00\s–\s4:30\sPM/);
    await selectThread(page, quiet, "subject:Release");
    await expect(page.getByTestId("message")).toContainText("We shipped it");
    await expect(line).toHaveCount(0);
  });

  await scenario("plan 514: an email the rules can't settle is read by the AI; one that reads two ways is checked first", async () => {
    await rpc.invoke("settings.update", { ai: { provider: "fake", model: "demo" } }, dev);
    const shoot = await deliver("Quarry shoot", "Hey! call time 6:30am sat at the quarry gate, wrap by 5. bring layers");
    await page.reload();
    await selectThread(page, shoot, "subject:Quarry");
    await expect(line).toContainText(/Sat, .*6:30\sAM\s–\s5:00\sPM/);
    await expect(line).not.toContainText("Check the time");
    await shot("ai");
    // the pencil opens the time to put right; as it is, it goes in as said
    await line.getByTestId("scheduling-change").click();
    const check = page.getByTestId("scheduling-check");
    await expect(check).toBeVisible();
    await axeBothModes(page, "[data-testid=scheduling-check]");
    await shot("change");
    await check.getByTestId("scheduling-check-done").click();
    await expect(line).toHaveAttribute("data-kind", "saved");
    const [made] = (await rpc.invoke("calendar.range", { fromMs: at(0, 0), toMs: at(30, 0) }, dev)).filter((e) => e.title === "Quarry shoot");
    expect(made!.endMs - made!.startMs).toBe(10.5 * HOUR);

    const recce = await deliver("Recce", "maybe call time 7:30am sun, wrap by 4? tbc");
    await page.reload();
    await selectThread(page, recce, "subject:Recce");
    await expect(line).toContainText(/Check the time · Sun, .*7:30\sAM\s–\s4:00\sPM/);
    await expect(line.getByTestId("scheduling-quote")).toHaveText("“call time 7:30am sun”");
    await axeBothModes(page, "[data-testid=scheduling-line]");
    await shot("check");
    // its Add asks first, and adds nothing until it's done
    await line.getByTestId("scheduling-add").click();
    await expect(check).toBeVisible();
    await expect(check).toContainText("“call time 7:30am sun”");
    await page.keyboard.press("Escape");
    await expect(line).toHaveAttribute("data-kind", "agreed");
    expect((await rpc.invoke("calendar.range", { fromMs: at(0, 0), toMs: at(30, 0) }, dev)).filter((e) => e.title === "Recce")).toEqual([]);
    await line.getByTestId("scheduling-add").click();
    await check.getByTestId("scheduling-check-done").click();
    await expect(line).toHaveAttribute("data-kind", "saved");

    // on a clock that shows its time twice that night, it can't be told which: it says so, and saves nothing (Astra's review)
    const night = await deliver("Night shoot", "Can we do the night shoot on Sunday, November 1 at 1:30 AM?");
    await page.reload();
    await selectThread(page, night, "subject:Night");
    await line.getByTestId("scheduling-change").click();
    await check.getByLabel("Time zone").fill("New York");
    await page.getByRole("option", { name: "America/New York" }).click();
    await expect(check.getByRole("alert")).toHaveText("The clocks change at that time that day. Pick another time.");
    await expect(check.getByTestId("scheduling-check-done")).toBeDisabled();
    await page.keyboard.press("Escape");
  });

  await scenario("plan 516: a dinner already in the calendar is said so, not offered as its own clash", async () => {
    const save = (title: string, from: number, to: number, location: string | null = null) => rpc.invoke("calendar.save", { draft: { calendarId: mine.id, title, location, start: { kind: "zoned", local: local(from), zone: ZONE }, end: { kind: "zoned", local: local(to), zone: ZONE }, allDay: false } }, dev);
    await save("Climbing gym", at(14, 18), at(14, 20));
    await save("Dinner with Ana", at(14, 19), at(14, 21), "Oliva");
    const tonight = await deliver("Tonight at Oliva!", `Hey! Just confirming we're still on for dinner on ${day(at(14, 19))} at 7:00 PM at Oliva?`);
    await page.reload();
    await selectThread(page, tonight, "subject:Oliva");
    await expect(line.getByTestId("scheduling-status")).toHaveText(/Already in your calendar as Dinner with Ana/);
    // opened, and nothing beside it that makes a second one by mistake (plan 523)
    await expect(line.getByRole("button")).toHaveText(["Open", ""]);
    await expect(line.getByTestId("scheduling-suggest")).toHaveCount(0);
    await shot("already");
  });

  await scenario("plan 523: a booking under a guest's name is the lunch already there: opened, and added again only on purpose", async () => {
    const save = (title: string, from: number) => rpc.invoke("calendar.save", { draft: { calendarId: mine.id, title, location: null, start: { kind: "zoned", local: local(from), zone: ZONE }, end: { kind: "zoned", local: local(from + HOUR), zone: ZONE }, allDay: false } }, dev);
    await save("Lunch: Mr. Hale / Dr. Brandt", at(15, 13));
    const table = `<h2>Reservation confirmed</h2><p>Your table for ${day(at(15, 13))} at 1:00 PM is confirmed.</p><table><tr><td><b>Name</b></td><td>Brandt</td></tr><tr><td><b>Party</b></td><td>2 guests</td></tr></table>`;
    const booking = await deliver("Your reservation at Contramar is confirmed", table.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(), { from: { name: "Renata Soto", email: "renata@example.org" }, bodyHtml: table });
    await page.reload();
    await selectThread(page, booking, "subject:Contramar");
    await expect(line.getByTestId("scheduling-status")).toHaveText(/Already in your calendar as Lunch: Mr\. Hale \/ Dr\. Brandt/);
    await expect(line.getByRole("button")).toHaveText(["Open", ""]);
    await axeBothModes(page, "[data-testid=scheduling-line]");
    await shot("booking");
    const plus = line.getByRole("button", { name: "Add as a new event" });
    await plus.click();
    const check = page.getByTestId("scheduling-check");
    await expect(check).toBeVisible();
    await shot("booking-again");
    await page.keyboard.press("Escape");
    await expect(check).toHaveCount(0);
    await expect(line.getByTestId("scheduling-open")).toBeVisible();
    await plus.click();
    await check.getByRole("button", { name: "Add to calendar" }).click();
    await expect(line).toHaveAttribute("data-kind", "saved");
    // of several, the one that's there opens and the other is added
    const either = await deliver("Lunch with Hale?", `Could we do ${day(at(15, 13))} at 1 PM or ${day(at(16, 13))} at 1 PM?`);
    await page.reload();
    await selectThread(page, either, "subject:Hale");
    await expect(line.getByTestId("scheduling-row")).toHaveCount(2);
    await expect(line.getByRole("button", { name: /^Open event: .*1:00/ })).toBeVisible();
    await expect(line.getByRole("button", { name: /^Add as a new event: .*1:00/ })).toBeVisible();
    await expect(line.getByTestId("scheduling-add")).toHaveCount(1);
    await axeBothModes(page, "[data-testid=scheduling-line]");
    await shot("booking-either");
    await line.getByRole("button", { name: /^Open event/ }).click();
    await expect(surface).toBeVisible();
    await expect(surface.getByText("Lunch: Mr. Hale / Dr. Brandt").first()).toBeVisible();
  });

  await scenario("plan 515: a reply that comes while the conversation is open replaces its line, and an old Add saves nothing", async () => {
    // the account's AI off first: nothing reads what the rules can't
    await rpc.invoke("accounts.update", { id: account.id, ai: false }, dev);
    const rehearsal = await deliver("Rehearsal", `Could you do ${day(at(12, 20))} at 8 PM or ${day(at(13, 20))} at 8 PM?`);
    await page.reload();
    await selectThread(page, rehearsal, "subject:Rehearsal");
    await expect(line.getByTestId("scheduling-row")).toHaveCount(2);
    // an answer the rules take nothing from: their words, to check the time by
    await deliver("Rehearsal", "go with the second one but make it half eight, traffic");
    await expect(line.getByTestId("scheduling-quote")).toHaveText("“go with the second one but make it half eight, traffic”");
    await expect(line).toContainText("Check the time");
    await line.getByTestId("scheduling-add").first().click();
    const check = page.getByTestId("scheduling-check");
    await expect(check).toBeVisible();
    // with the AI on, one it reads, held on its way: while it reads, nothing on the line or in its open check takes a press
    await rpc.invoke("accounts.update", { id: account.id, ai: true }, dev);
    let answer!: () => void;
    const answered = new Promise<void>((r) => (answer = r));
    const ai = server.backend.aiService, forTask = ai.forTask.bind(ai);
    ai.forTask = (async (job, o) => {
      const tasks = await forTask(job, o);
      return job === "scheduling" ? { ...tasks, readScheduling: async (...a: Parameters<typeof tasks.readScheduling>) => (await answered, tasks.readScheduling(...a)) } : tasks;
    }) as typeof ai.forTask;
    await deliver("Rehearsal", "scratch that, call time 6:30am sat at the hall, wrap by 5");
    await expect(line.getByTestId("scheduling-reading")).toHaveText("Reading the newest reply…");
    await expect(page.getByRole("status").filter({ hasText: "Reading the newest reply…" })).toHaveCount(1);
    await expect(check.getByTestId("scheduling-check-done")).toBeDisabled();
    await expect(line.getByTestId("scheduling-add").first()).toBeDisabled();
    await axeBothModes(page, "[data-testid=scheduling-line]");
    await shot("reading");
    answer();
    // the line becomes what it read, in place, and the check on the older one closes
    await expect(line).toContainText(/Sat, .*6:30\sAM\s–\s5:00\sPM/);
    await expect(check).toHaveCount(0);
    await expect(line).not.toContainText("Check the time");
    await expect(line.getByTestId("scheduling-row")).toHaveCount(1);
    expect((await rpc.invoke("calendar.range", { fromMs: at(0, 0), toMs: at(30, 0) }, dev)).filter((e) => e.title === "Rehearsal")).toEqual([]);
    // AI hidden while its reading shows (plan 505): the line is the rules' again
    await rpc.invoke("settings.update", { hideAi: true }, dev);
    await expect(page.getByText(/6:30\sAM\s–\s5:00\sPM/)).toHaveCount(0);
    await rpc.invoke("settings.update", { hideAi: false }, dev);
    // shown again: opened anew it's the AI's line, and the page knows it before more mail comes
    await page.reload();
    await selectThread(page, rehearsal, "subject:Rehearsal");
    await expect(line).toContainText(/6:30\sAM\s–\s5:00\sPM/);
    ai.forTask = forTask;
  });

  await scenario("plan 519: unclear mail that comes to a conversation not open is read as it comes, and opens with its line", async () => {
    const ai = server.backend.aiService, forTask = ai.forTask.bind(ai), modelFor = ai.modelFor.bind(ai);
    // the fake model is a local one, which nothing reads early on: as a cloud model here
    ai.modelFor = (async (job) => ({ ...(await modelFor(job)), local: false })) as typeof ai.modelFor;
    let reads = 0;
    let read = 0;
    let answering = true;
    ai.forTask = (async (job, o) => {
      const tasks = await forTask(job, o);
      // once it has read it, nothing more: a second reading would never come
      return job === "scheduling" ? { ...tasks, readScheduling: async (...a: Parameters<typeof tasks.readScheduling>) => (reads++, answering ? await tasks.readScheduling(...a).finally(() => read++) : new Promise<never>(() => {})) } : tasks;
    }) as typeof ai.forTask;
    const id = `sched-${++n}`;
    const { touched } = await store.sync.ingest([msg({ accountId: account.id, providerMsgId: id, rfcMessageId: `<${id}@example.org>`, subject: "Load-in", from: ana, to: [me], date: E2E_NOW - HOUR + n * 60_000, bodyText: "call time 7:30am sun at the dock, wrap by 4" })], { applyFilters: false, now: E2E_NOW, classifier: null });
    // as live mail does: the backend says it arrived
    rpc.emit("changed", { threadIds: touched, views: true, arrived: touched });
    // read to its end before it's opened: opening joins nothing (Astra's review)
    await expect.poll(() => read).toBe(1);
    answering = false;
    await selectThread(page, touched[0]!, "subject:Load-in");
    await expect(line).toContainText(/Sun, .*7:30\sAM\s–\s4:00\sPM/);
    await expect(line.getByTestId("scheduling-reading")).toHaveCount(0);
    await expect(line.getByTestId("scheduling-add").first()).toBeEnabled();
    expect(reads).toBe(1);
    ai.forTask = forTask;
    ai.modelFor = modelFor;
  });

  await scenario("plan 523: a first email still being read says so in its header, and moves nothing as it comes and goes", async () => {
    const ai = server.backend.aiService, forTask = ai.forTask.bind(ai);
    let answer!: () => void;
    let answered = Promise.resolve();
    const hold = () => (answered = new Promise<void>((r) => (answer = r)));
    ai.forTask = (async (job, o) => {
      const tasks = await forTask(job, o);
      return job === "scheduling" ? { ...tasks, readScheduling: async (...a: Parameters<typeof tasks.readScheduling>) => (await answered, /opening hours/.test(a[0].messages.at(-1)!.text) ? null : tasks.readScheduling(...a)) } : tasks;
    }) as typeof ai.forTask;
    const wait = page.getByTestId("scheduling-wait"), said = page.getByTestId("scheduling-said"), words = wait.getByText("Checking for a time…");
    // one that has no time for the user: what's under the header, the sender's name and the date, before it's over and after
    const reader = page.getByTestId("reader"), head = reader.getByTestId("message-header").or(reader.getByTestId("sender-card"));
    // (a name too long for the row ends a spinner's width earlier: where it starts, and the row, stay)
    const boxes = async () => (await Promise.all([head, head.locator(".type-sender-name"), head.getByText(/[AP]M$/).first(), reader.getByText("Here are our opening hours").last()].map((l) => l.boundingBox()))).map((b, i) => (i === 1 ? { ...b, width: 0 } : b));
    let hours = 0;
    const quietly = async (name: string, long: boolean, narrow = false) => {
      hold();
      const shop = await deliver(`Hours ${++hours}`, "Here are our opening hours, 7:15 to 19:45 every day but Sunday.", { from: { name: long ? "The Northern Quarter Bouldering and Climbing Collective of Manchester" : "Ana Ruiz", email: "a.rather.long.address.for.a.shop@hours.example.org" } });
      await selectThread(page, shop, `subject:"Hours ${hours}"`);
      await expect(wait).toBeVisible();
      await expect(said).toHaveText("Checking for a time…");
      await expect(line).toHaveCount(0);
      if (!long && !narrow) await expect(words).toBeInViewport({ ratio: 1 });
      const during = await boxes();
      await axeBothModes(page, "[data-testid=reader]");
      await shot(name);
      answer();
      await expect(wait).toHaveCount(0);
      await expect(said).toHaveText("");
      await expect(line).toHaveCount(0);
      expect(during).toEqual(await boxes());
    };
    await quietly("checking", false);
    await quietly("checking-long", true);
    // one with a time: the line takes over
    hold();
    const load = await deliver("Load-out", "call time 9:30am sun at the dock, wrap by 6");
    await selectThread(page, load, "subject:Load-out");
    await expect(wait).toBeVisible();
    answer();
    await expect(line).toContainText(/Sun, .*9:30\sAM\s–\s6:00\sPM/);
    await expect(wait).toHaveCount(0);
    await page.setViewportSize({ width: 900, height: 800 });
    await quietly("checking-narrow", false, true);
    await page.setViewportSize({ width: 1440, height: 900 });
    // the sender card is one message's header in Lumen
    await page.evaluate(() => (window as unknown as { __terno: { setDesign(d: string): void } }).__terno.setDesign("lumen"));
    await quietly("checking-lumen", false);
    await page.evaluate(() => (window as unknown as { __terno: { setDesign(d: string): void } }).__terno.setDesign("macos"));
    ai.forTask = forTask;
  });

  await scenario("plan 520: “Can you join this one?” above a forward offers its time, and Add adds it", async () => {
    const sent = say(E2E_NOW - DAY, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
    const panel = await deliver("Fwd: Panel", `Can you join this one?\n\n---------- Forwarded message ---------\nFrom: Rob <rob@example.org>\nDate: ${sent} at 9:00 AM\nSubject: Panel\n\nLet's meet ${day(at(6, 14))} at 2 PM for an hour.\n\nRob`);
    await selectThread(page, panel, "subject:Panel");
    await expect(line).toContainText(new RegExp(`${say(at(6, 14), { weekday: "short", month: "short", day: "numeric" })}, 2:00\\s–\\s3:00\\sPM`));
    await shot("forward");
    await line.getByTestId("scheduling-add").first().click();
    await expect(line).toHaveAttribute("data-kind", "saved");
    expect((await rpc.invoke("calendar.range", { fromMs: at(0, 0), toMs: at(30, 0) }, dev)).filter((e) => e.startMs === at(6, 14))).toMatchObject([{ endMs: at(6, 15) }]);
  });

  await scenario("plan 522: a weekday alone offers either week it may be; confirmed, it's the event's one Update", async () => {
    const recce = await deliver("Quarry recce", `Can we do the recce on ${day(at(7, 14))} at 2 PM?`);
    const saved = async () => (await rpc.invoke("calendar.range", { fromMs: at(0, 0), toMs: at(30, 0) }, dev)).filter((e) => e.title === "Quarry recce");
    await selectThread(page, recce, "subject:Quarry");
    await line.getByTestId("scheduling-add").first().click();
    await expect(line).toHaveAttribute("data-kind", "saved");
    await deliver("Quarry recce", "Can we move the recce to Friday at 9 AM?");
    await expect(line.getByTestId("scheduling-row")).toHaveCount(2);
    const short = (ms: number) => say(ms, { weekday: "short", month: "short", day: "numeric" });
    await expect(line.getByTestId("scheduling-row").nth(0)).toContainText(short(at(1, 9)));
    await expect(line.getByTestId("scheduling-row").nth(1)).toContainText(short(at(8, 9)));
    await expect(line.getByTestId("scheduling-update")).toHaveCount(2);
    await axeBothModes(page, "[data-testid=scheduling-line]");
    await shot("either-week");
    await deliver("Quarry recce", `Confirmed for ${say(at(8, 9), { weekday: "long", month: "long", day: "numeric" })} at 9 AM. See you there!`);
    await expect(line.getByTestId("scheduling-row")).toHaveCount(1);
    await expect(line.getByTestId("scheduling-add")).toHaveCount(0);
    await shot("confirmed-move");
    await line.getByTestId("scheduling-update").click();
    await expect(line).toHaveAttribute("data-kind", "saved");
    await expect(line.getByTestId("scheduling-reading")).toHaveCount(0);
    // the keyboard is the window's again
    await page.keyboard.press("Meta+2");
    await expect(surface).toBeVisible();
    await page.keyboard.press("Meta+1");
    await expect(surface).toHaveCount(0);
    expect(await saved()).toMatchObject([{ startMs: at(8, 9), endMs: at(8, 9) + HOUR / 2 }]);
  });
});
