/**
 * Motion: nothing runs longer than 100 ms, 0 (or the OS asking for reduced
 * motion) turns every animation off, and list navigation never animates.
 * One exception, by id: the docked snackbar's countdown ring (plan 13) is
 * the snack's lifetime, not decoration; with motion off it steps once a second.
 * And new mail sliding in (plan 352, "slide-in"): the owner's exception, 3.5 × the setting up to 300 ms.
 * The config forces reduced motion for every other spec; these opt out.
 */
import type { Page } from "@playwright/test";
import type { DevServer } from "../../backend-dev/src/server";
import { addRecipients, expect, focusList, fresh, ingestConversation, rows, scenario, test, openRules } from "./fixtures";
import { item } from "./helpers/today";
import { E2E_NOW } from "./constants";
import { sqlDb } from "../../backend-dev/src/server";

const ctx = { clientId: "setup", origin: "dev" as const };

type Sample = { max: number; finite: number; loops: number; names: string[] };

/** Samples document.getAnimations() every frame: finite ones (with their length) and loops (spinners, pulses, pings). */
async function startSampler(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __anim: { durations: number[]; finite: number; loops: number; names: string[]; stop: boolean } };
    w.__anim = { durations: [], finite: 0, loops: 0, names: [], stop: false };
    const seen = new WeakSet<Animation>();
    const tick = () => {
      for (const a of document.getAnimations()) {
        // and what tracks a scroller (the learned offer over the list) isn't motion: it moves only as the list does
        if (a.id === "pill-countdown" || a.timeline instanceof ScrollTimeline) continue;
        const t = a.effect?.getTiming();
        if (!t) continue;
        const el = (a.effect as KeyframeEffect | null)?.target as Element | null;
        const name = `${(a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? "?"}@${el?.getAttribute("data-testid") ?? el?.getAttribute("aria-label") ?? el?.getAttribute("class")?.slice(0, 60)}`;
        if (!w.__anim.names.includes(name)) w.__anim.names.push(name);
        if (seen.has(a)) continue;
        seen.add(a);
        if (t.iterations === Infinity) w.__anim.loops++;
        else {
          w.__anim.finite++;
          w.__anim.durations.push(Number(t.duration) + Number(t.delay ?? 0));
        }
      }
      if (!w.__anim.stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
const sampled = (page: Page): Promise<Sample> =>
  page.evaluate(() => {
    const w = window as unknown as { __anim: { durations: number[]; finite: number; loops: number; names: string[]; stop: boolean } };
    w.__anim.stop = true;
    return { max: Math.max(0, ...w.__anim.durations), finite: w.__anim.finite, loops: w.__anim.loops, names: w.__anim.names };
  });

/** Plans 195–198 and 352: every arrival asked for, as it starts (one may be over by the time a locator answers), and whether it fades */
async function recordArrivals(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __arrivals: { id: string | null; testid: string | null; thread: string | null; row: string | null; fades: boolean }[] };
    // installed once per page; a new recording clears what the last one saw (wrapping again would count each twice)
    const installed = (w as unknown as { __arrivalsOn?: boolean }).__arrivalsOn;
    w.__arrivals = [];
    if (installed) return;
    (w as unknown as { __arrivalsOn?: boolean }).__arrivalsOn = true;
    const original = Element.prototype.animate;
    Element.prototype.animate = function (this: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions) {
      if (typeof options === "object" && (options.id === "arrive" || options.id === "slide-in")) w.__arrivals.push({ id: options.id, testid: this.getAttribute("data-testid") ?? (this.hasAttribute("data-keep-scroll") ? "list" : this.getAttribute("data-slot")), thread: this.getAttribute("data-thread-id"), row: this.querySelector("[data-row-id]")?.getAttribute("data-row-id") ?? null, fades: Array.isArray(keyframes) && keyframes.some((k) => "opacity" in k) });
      return original.call(this, keyframes, options);
    };
  });
}
const arrivals = (page: Page) => page.evaluate(() => (window as unknown as { __arrivals: { id: string; testid: string | null; thread: string | null; row: string | null; fades: boolean }[] }).__arrivals);

/** Holds a backend method until released, so its loading state (spinner, skeleton) stays on screen. */
function hold(server: DevServer, method: string) {
  const handlers = (server.backend.server as unknown as { handlers: Record<string, (...a: unknown[]) => unknown> }).handlers;
  const original = handlers[method]!;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  handlers[method] = async (...args: unknown[]) => {
    await gate;
    return original(...args);
  };
  return () => {
    release();
    handlers[method] = original;
  };
}

/** What a change started is running by the frame after it, and the sampler reads every frame. */
const frames = (page: Page) => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));

/** What a frame shows, each painted frame (`probe` runs in the page, a function's source), until `framesSeen` */
async function recordFrames(page: Page, probe: string) {
  await page.evaluate((probe) => {
    const w = window as unknown as { __frames: unknown[]; __framesOn: boolean };
    const read = new Function(`return (${probe})()`) as () => unknown;
    w.__frames = [];
    w.__framesOn = true;
    const tick = () => {
      w.__frames.push(read());
      if (w.__framesOn) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, probe);
}
const framesSeen = <T,>(page: Page): Promise<T[]> =>
  page.evaluate(() => {
    const w = window as unknown as { __frames: unknown[]; __framesOn: boolean };
    w.__framesOn = false;
    return w.__frames;
  }) as Promise<T[]>;
/** plan 271: whether some frame put a row between where it was and where it went (a slide, not a jump) */
const slid = (tops: number[]) => {
  const [from, to] = [tops[0]!, tops.at(-1)!];
  return from !== to && tops.some((t) => t > Math.min(from, to) + 0.5 && t < Math.max(from, to) - 0.5);
};

/**
 * Plan 271: a new message sent with Undo send on, its window ended at once: what each painted frame showed through its
 * handoff to the conversation (the message there, the held one or its copy; the view transition's parts running)
 */
async function sentHandoff(page: Page, server: DevServer): Promise<{ shown: boolean; still: boolean; vt: string[] }[]> {
  await server.backend.server.invoke("settings.update", { undoSend: true }, ctx);
  await page.reload();
  await page.locator("[data-ready]").waitFor();
  await focusList(page);
  await page.keyboard.press("c");
  await addRecipients(page, "compose-to", "ana@example.com");
  await page.getByTestId("compose-subject").fill("Quarterly plan");
  await page.getByTestId("compose-body").click();
  await page.keyboard.type("Here is the plan.");
  await page.keyboard.press("ControlOrMeta+Enter");
  const view = page.getByTestId("held-view");
  await expect(view.getByTestId("held-message")).toBeVisible();
  await startSampler(page);
  await recordFrames(page, `() => ({ shown: !!document.querySelector("[data-reader-scroller] article"), still: document.documentElement.hasAttribute("data-morph-still"), vt: document.getAnimations().map((a) => a.effect?.pseudoElement ?? "").filter((p) => p.includes("view-transition")) })`);
  const { draftId } = (await server.backend.store.scheduled.list())[0]!;
  await server.backend.server.invoke("scheduled.reschedule", { draftId, sendAt: E2E_NOW - 1 }, ctx);
  await expect(view).toHaveCount(0, { timeout: 8000 });
  await expect(page.getByTestId("reader-subject")).toHaveText("Quarterly plan");
  await frames(page);
  await frames(page);
  return framesSeen(page);
}

/**
 * Opens and closes a dialog, a select popup and a menu-like popover, expands a
 * collapsed message, opens an inline reply and collapses it, and shows a toast.
 */
async function exercise(page: Page) {
  await page.getByTestId("open-settings").click();
  await expect(page.getByTestId("settings-dialog")).toBeVisible();
  // a select's popup: plan 203's search field, an input, is the dialog's first combobox now
  await page.getByTestId("settings-dialog").locator('button[role="combobox"]').first().click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await frames(page);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("settings-dialog")).toHaveCount(0);
  // a conversation with earlier (collapsed) messages: one expands, then collapses
  await page.locator("[data-testid=thread-row][data-messages]").first().dispatchEvent("mousedown");
  const collapsed = page.locator("[data-testid=message-toggle][aria-expanded=false]").first();
  if (await collapsed.count()) {
    await collapsed.click();
    await frames(page);
    await page.locator("[data-testid=message-toggle][aria-expanded=true]").first().click();
    await frames(page);
  }
  // the inline reply opens and collapses
  await focusList(page);
  await page.keyboard.press("r");
  await expect(page.getByTestId("compose-body")).toBeFocused();
  await frames(page);
  // (with something in it: an empty one goes on Esc)
  await page.keyboard.type("x");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("draft-collapsed")).toBeVisible();
  await frames(page);
  await focusList(page);
  await rows(page).first().dispatchEvent("mousedown");
  await page.keyboard.press("e");
  await expect(page.locator("[data-testid=snack]").first()).toBeVisible();
  await expect(page.getByTestId("countdown-ring")).toBeVisible();
  await frames(page);
}

/** Loading states that loop: the AI filter builder's spinner and the snackbar's count skeleton, held on screen. */
async function exerciseLoading(page: Page, server: DevServer) {
  const releaseAi = hold(server, "filters.generate");
  // ⌘K from a focused control: the palette's exit (motion on) doesn't hand the keys back to it, behind Rules (plan 432, the
  // Codex code review; openRules checks where they are)
  await page.getByTestId("open-settings").focus();
  await openRules(page);
  await page.getByTestId("ai-prompt").fill("archiva los correos de uber.com");
  await page.getByTestId("ai-generate").click();
  await expect(page.getByTestId("ai-generate").locator(".animate-spin")).toBeVisible();
  // plan 460: the arc turns in 750 ms (a quicker turn reads as a quicker wait)
  if ((await page.locator("html").getAttribute("data-motion")) === "on") expect(await page.getByTestId("ai-generate").locator(".animate-spin").evaluate((el) => getComputedStyle(el).animationDuration)).toBe("0.75s");
  await frames(page);
  releaseAi();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("ai-generate")).toHaveCount(0);

  const releaseCount = hold(server, "categorize.count");
  const facturas = sqlDb(server.backend.store).get<{ id: number }>("SELECT id FROM categories WHERE name = 'Facturas'")!.id;
  const row = page.locator(`[data-testid=thread-row]:not(:has([data-cat-dot="${facturas}"]))`).first();
  await row.dispatchEvent("mousedown");
  await focusList(page);
  await page.keyboard.press("l");
  await page.getByTestId(`pick-category-${facturas}`).click();
  await page.getByTestId("snackbar-similar").click();
  await expect(page.getByTestId("snackbar-count-loading").first()).toBeVisible();
  await frames(page);
  releaseCount();
}

test.describe("motion", () => {
  test.use({ reducedMotion: "no-preference" });

  test("in a design: nothing runs longer than 100 ms at the default; 0, or the OS asking, turns everything off", { tag: ["@variant", "@variant-relief", "@variant-prism"] }, async ({ app: page, server }) => {
    await scenario("at the default 75 ms nothing runs longer than 100 ms; loading loops run", async () => {
      await expect(page.locator("html")).toHaveAttribute("data-motion", "on");
      await startSampler(page);
      await exercise(page);
      await exerciseLoading(page, server);
      const r = await sampled(page);
      expect(r.finite).toBeGreaterThan(0); // things did animate
      expect(r.loops, r.names.join(",")).toBeGreaterThanOrEqual(2); // the spinner and the skeleton pulse were exercised
      expect(r.max, r.names.join(",")).toBeLessThanOrEqual(100);
      expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--motion-slow").trim())).toBe("100ms");
    });
    await scenario("0 turns every animation, transition and loop off", async () => {
      await fresh(page);
      await page.getByTestId("open-settings").click();
      await page.getByTestId("tab-appearance").click();
      await page.getByTestId("motion-0").click();
      await expect(page.locator("html")).toHaveAttribute("data-motion", "off");
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("settings-dialog")).toHaveCount(0);
      await startSampler(page);
      await exercise(page);
      await exerciseLoading(page, server);
      const r = await sampled(page);
      expect({ finite: r.finite, loops: r.loops }, r.names.join(",")).toEqual({ finite: 0, loops: 0 });
      expect(await page.getByTestId("compose-button").evaluate((b) => getComputedStyle(b).transitionDuration)).toBe("0s");
      expect(await page.evaluate(() => document.getAnimations().filter((a) => a.id !== "pill-countdown" && !(a.timeline instanceof ScrollTimeline)).length)).toBe(0);
      // the snack's lifetime still shows, stepping instead of flowing
      await rows(page).first().dispatchEvent("mousedown");
      await focusList(page);
      await page.keyboard.press("e");
      await expect(page.getByTestId("countdown-ring")).toBeVisible();
      const easing = await page.evaluate(() => document.getAnimations().find((a) => a.id === "pill-countdown")?.effect?.getTiming().easing);
      expect(easing).toMatch(/^steps\(/);
    });
    await scenario("the OS's reduced motion overrides the setting: nothing animates", async () => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await server.backend.server.invoke("settings.update", { motionMs: 100 }, ctx);
      await page.reload();
      await page.locator("[data-ready]").waitFor();
      await expect(page.locator("html")).toHaveAttribute("data-motion", "off");
      await startSampler(page);
      await exercise(page);
      await exerciseLoading(page, server);
      const r = await sampled(page);
      expect({ finite: r.finite, loops: r.loops }, r.names.join(",")).toEqual({ finite: 0, loops: 0 });
      expect(await page.getByTestId("compose-button").evaluate((b) => getComputedStyle(b).transitionDuration)).toBe("0s");
      expect(await page.evaluate(() => document.getAnimations().filter((a) => a.id !== "pill-countdown" && !(a.timeline instanceof ScrollTimeline)).length)).toBe(0);
    });
  });

  test("at 100 ms the slowest is still 100 ms; at 50 everything is quicker", async ({ app: page, server }) => {
    for (const [ms, cap] of [
      [100, 100],
      [50, 67],
    ] as const) {
      await server.backend.server.invoke("settings.update", { motionMs: ms }, ctx);
      await page.reload();
      await page.locator("[data-ready]").waitFor();
      await startSampler(page);
      await exercise(page);
      const r = await sampled(page);
      expect(r.finite).toBeGreaterThan(0);
      expect(r.max, `${ms}: ${r.names.join(",")}`).toBeLessThanOrEqual(cap);
    }
  });

  test("plan 195: new mail at the top of the list arrives as the rows below slide down; scrolled, nothing moves", async ({ app: page, server }) => {
    await scenario("plan 352: at the top, the new row comes down from the top of its place as the row it lands above slides down a row", async () => {
      await rows(page).first().waitFor();
      await recordArrivals(page);
      // every row's place and clip, every frame, until it's settled: a slide passes through places between
      await recordFrames(
        page,
        `() => [...document.querySelectorAll("[data-testid=thread-row][data-thread-id]")].map((r) => ({ id: r.dataset.threadId, top: Math.round(r.getBoundingClientRect().top * 10) / 10, clip: getComputedStyle(r).clipPath, opacity: Number(getComputedStyle(r).opacity) }))`,
      );
      const id = await ingestConversation(server, { subject: "Llegó ahora", count: 1, unread: 1, now: E2E_NOW + 7_200_000 });
      // as a live sync says it: live mail came to it
      server.backend.notifyChanged([id], true, [id]);
      const arrived = page.locator(`[data-testid=thread-row][data-thread-id="${id}"]`);
      await arrived.waitFor();
      // (the slide is 263 ms at the default 75; then a few frames settled)
      await expect.poll(() => page.evaluate(() => document.getAnimations().some((a) => a.id === "slide-in")), { timeout: 2000 }).toBe(false);
      await frames(page);
      type Row = { id: string; top: number; clip: string; opacity: number };
      const seen = await framesSeen<Row[]>(page);
      // the row right under the new one (the Inbox's Pinned and Reminders stay above where mail arrives)
      const last = [...seen.at(-1)!].sort((a, b) => a.top - b.top);
      const below = last[last.findIndex((r) => r.id === String(id)) + 1]!.id;
      const track = (who: string) => seen.map((f) => f.find((r) => r.id === who)).filter((r): r is Row => r !== undefined);
      expect(await arrivals(page)).toContainEqual(expect.objectContaining({ id: "slide-in", thread: String(id), fades: true }));
      expect(await arrivals(page)).not.toContainEqual(expect.objectContaining({ id: "arrive", thread: String(id) }));
      // the row below slid down a row, through places between
      const under = track(below).map((r) => r.top);
      expect(under.at(-1)!).toBeGreaterThan(under[0]!);
      expect(slid(under), under.join(",")).toBe(true);
      // the new row moved down into place (never up), revealed from the top of its place: part of it clipped on the way, none at the end
      const mine = track(String(id));
      const tops = mine.map((r) => r.top);
      expect(slid(tops), tops.join(",")).toBe(true);
      expect(tops.every((t, i) => i === 0 || t >= tops[i - 1]! - 0.5), tops.join(",")).toBe(true);
      expect(mine.some((r) => /inset\((?!0px)[\d.]+px/.test(r.clip)), mine.map((r) => r.clip).join(" | ")).toBe(true);
      expect(mine.at(-1)).toMatchObject({ clip: "none", opacity: 1 });
    });
    await scenario("at the top, a row that's only changed (an undo in another window, a first sync): nothing arrives (Codex code review #1)", async () => {
      await recordArrivals(page);
      const id = await ingestConversation(server, { subject: "Restaurado en otra ventana", count: 1, unread: 1, now: E2E_NOW + 9_000_000 });
      server.backend.notifyChanged([id]);
      await expect(rows(page).first()).toHaveAttribute("data-thread-id", String(id));
      await frames(page);
      expect(await arrivals(page)).toEqual([]);
    });
    await scenario("scrolled down: the anchor keeps the place, nothing arrives", async () => {
      const scroller = page.getByTestId("thread-list").locator("[data-keep-scroll=list]");
      await scroller.evaluate((el) => (el.scrollTop = 400));
      await recordArrivals(page);
      const id = await ingestConversation(server, { subject: "Llegó mientras leías", count: 1, unread: 1, now: E2E_NOW + 10_800_000 });
      server.backend.notifyChanged([id], true, [id]);
      // the refresh came (its row is drawn, above the rows on screen), and nothing arrived
      await page.locator(`[data-testid=thread-row][data-thread-id="${id}"]`).waitFor({ state: "attached" });
      await frames(page);
      expect(await scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
      expect(await arrivals(page)).toEqual([]);
    });
  });

  test("plan 196: a sent reply settles where the composer was (no fade: it replaces the composer), and its copy takes its place without a flash", async ({ app: page, server }) => {
    await server.backend.server.invoke("settings.update", { undoSend: true }, ctx);
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await rows(page).first().dispatchEvent("mousedown");
    await focusList(page);
    await page.keyboard.press("r");
    await expect(page.getByTestId("compose-body")).toBeFocused();
    await page.keyboard.type("Sent without a flash");
    await recordArrivals(page);
    await page.keyboard.press("ControlOrMeta+Enter");
    const held = page.getByTestId("held-message");
    await scenario("on Send: the held message settles into place, once, without fading (never a blank frame where the composer was)", async () => {
      await expect(held).toBeVisible();
      await frames(page);
      const seen = await arrivals(page);
      expect(seen.filter((a) => a.testid === "held-message")).toEqual([expect.objectContaining({ fades: false })]);
    });
    await scenario("recorded again: one animation is counted once (the recorder isn't wrapped twice)", async () => {
      await recordArrivals(page);
      await recordArrivals(page);
      await page.evaluate(() => document.body.animate([{ opacity: 1 }, { opacity: 1 }], { id: "arrive", duration: 1 }));
      expect(await arrivals(page)).toHaveLength(1);
      await recordArrivals(page);
    });
    await scenario("the window ends: \"Sending…\", and nothing moves", async () => {
      await expect(held.getByTestId("held-status")).toHaveText("Sending…", { timeout: 8000 });
      await frames(page);
      expect(await arrivals(page)).toEqual([]);
    });
    await scenario("back in the conversation while it's still sending: nothing plays again", async () => {
      const subject = await page.getByTestId("reader-subject").textContent();
      await rows(page).nth(1).dispatchEvent("mousedown");
      await expect(page.getByTestId("reader-subject")).not.toHaveText(subject!);
      await rows(page).first().dispatchEvent("mousedown");
      await expect(held).toBeVisible();
      await frames(page);
      expect(await arrivals(page)).toEqual([]);
    });
    await scenario("its copy takes its place: nothing animates, and it never shows at another height (the user's report: it flashed)", async () => {
      // its quoted history open on the card (Codex code review): the copy opens folded, at the card's folded height
      const folded = Math.round((await held.boundingBox())!.height);
      await held.getByTestId("quote-toggle").click();
      await expect(held.getByTestId("quote-toggle")).toHaveAttribute("aria-expanded", "true");
      await expect.poll(async () => Math.round((await held.boundingBox())!.height)).toBeGreaterThan(folded);
      // (the toggle's own hover and turn over before watching; the spinner loops while it sends)
      await page.mouse.move(0, 0);
      await expect.poll(() => held.evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a.effect?.getTiming().iterations !== Infinity).length)).toBe(0);
      // the conversation's last message's height after every change to the page (an observer runs after each commit,
      // before the copy's frame can load and measure: a frame-sampler only sometimes catches the jump), and anything
      // running in it each frame
      await page.evaluate(() => {
        const w = window as unknown as { __handoff: { heights: number[]; kinds: string[]; moving: string[]; stop: () => void } };
        const scroller = document.querySelector("[data-reader-scroller]")!;
        const last = () => [...scroller.querySelectorAll("article")].at(-1);
        const note = () => {
          const el = last();
          if (!el) return;
          w.__handoff.heights.push(Math.round(el.getBoundingClientRect().height));
          w.__handoff.kinds.push(el.getAttribute("data-testid") ?? "");
        };
        let on = true;
        const observer = new MutationObserver(note);
        observer.observe(scroller, { subtree: true, childList: true, attributes: true });
        w.__handoff = { heights: [], kinds: [], moving: [], stop: () => { on = false; observer.disconnect(); } };
        note();
        const tick = () => {
          for (const a of last()?.getAnimations({ subtree: true }) ?? []) w.__handoff.moving.push(String(a.id || (a as CSSTransition).transitionProperty || (a as CSSAnimation).animationName));
          if (on) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      const { draftId } = (await server.backend.store.scheduled.list())[0]!;
      await server.backend.server.invoke("scheduled.reschedule", { draftId, sendAt: E2E_NOW - 1 }, ctx);
      await expect(held).toHaveCount(0, { timeout: 8000 });
      await frames(page);
      await frames(page);
      const seen = await page.evaluate(() => {
        const w = window as unknown as { __handoff: { heights: number[]; kinds: string[]; moving: string[]; stop: () => void } };
        w.__handoff.stop();
        return { heights: w.__handoff.heights, kinds: w.__handoff.kinds, moving: w.__handoff.moving };
      });
      expect(seen.kinds).toContain("held-message");
      expect(seen.kinds.at(-1)).toBe("message");
      expect(new Set(seen.heights.filter((_, i) => seen.kinds[i] === "message"))).toEqual(new Set([folded]));
      expect(seen.moving.filter((m) => m !== "spin")).toEqual([]);
      expect(await arrivals(page)).toEqual([]);
    });
  });

  test("plan 196 (Codex code review #3): a reply sent from the pinned card while reading something else is simply there when its conversation opens", async ({ app: page, server }) => {
    await server.backend.server.invoke("settings.update", { undoSend: true }, ctx);
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    const first = await rows(page).first().getAttribute("data-thread-id");
    await rows(page).first().dispatchEvent("mousedown");
    await focusList(page);
    await page.keyboard.press("r");
    await expect(page.getByTestId("compose-body")).toBeFocused();
    await page.keyboard.type("From the pinned card");
    await page.getByTestId("compose-pin").click();
    const pinned = page.getByTestId("pinned-draft");
    await expect(pinned).toBeVisible();
    // reading another conversation, Send from the card
    await rows(page).nth(1).dispatchEvent("mousedown");
    await pinned.getByTestId("compose-body").click();
    await recordArrivals(page);
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(pinned).toHaveCount(0);
    await page.locator(`[data-testid=thread-row][data-thread-id="${first}"]`).dispatchEvent("mousedown");
    await expect(page.getByTestId("held-message")).toBeVisible();
    await frames(page);
    expect((await arrivals(page)).filter((a) => a.testid === "held-message")).toEqual([]);
  });

  test("plan 197: Review going on to another category: its rows settle in once, without fading; answering animates nothing new", async ({ app: page, server }) => {
    const db = sqlDb(server.backend.store);
    const [a, b] = db.all<{ id: number }>("SELECT id FROM categories ORDER BY id LIMIT 2").map((c) => c.id) as [number, number];
    // suggestions for two categories, on threads in none
    const free = db.all<{ id: number }>("SELECT t.id FROM threads t WHERE t.in_inbox = 1 AND NOT EXISTS (SELECT 1 FROM thread_categories WHERE thread_id = t.id) ORDER BY t.last_date DESC LIMIT 4").map((t) => t.id);
    for (const [i, t] of free.entries()) db.run("INSERT INTO cls_decisions (thread_id, category_id, kind, p, explain_json, at) VALUES (?, ?, 'suggest', 0.8, '[]', ?)", t, i < 2 ? a : b, Date.now());
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await page.getByTestId("nav-review").click();
    await expect(rows(page).first()).toBeVisible();
    await scenario("a switch: the rows settle in once, without a fade (they replace the last category's: never a blank frame); the name is simply there", async () => {
      await recordArrivals(page);
      const before = (await page.getByTestId("review-category").textContent())!;
      await page.getByTestId("review-category").click();
      // (the other one by its id: in the sidebar's order, plan 200, the one in view may be either end)
      const other = page.locator(`[data-testid^="review-category-"]:not([data-selected])`).first();
      await other.click();
      await expect(page.getByTestId("review-category")).not.toContainText(before);
      await expect(rows(page).first()).toBeVisible();
      await frames(page);
      const seen = (await arrivals(page)).filter((x) => x.id === "arrive");
      expect(seen).toEqual([expect.objectContaining({ testid: "list", fades: false })]);
    });
    await scenario("answering a suggestion: the row leaves as before, nothing arrives", async () => {
      await recordArrivals(page);
      await rows(page).first().dispatchEvent("mousedown");
      await focusList(page);
      await page.keyboard.press("y");
      await frames(page);
      expect((await arrivals(page)).filter((x) => x.id === "arrive")).toEqual([]);
    });
  });

  test("plan 198: a list emptied by its last row leaving: its empty state settles in; one navigated to is simply there", async ({ app: page, server }) => {
    const db = sqlDb(server.backend.store);
    const thread = db.get<{ id: number }>("SELECT id FROM threads WHERE in_inbox = 1 ORDER BY last_date DESC LIMIT 1")!.id;
    const category = await server.backend.store.categories.create("Una sola", "rose", { showInInbox: true });
    await server.backend.server.invoke("categories.addThreads", { categoryId: category.id, threadIds: [thread], source: "picker" }, ctx);
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await page.getByTestId(`nav-category-${category.id}`).click();
    await expect(rows(page)).toHaveCount(1);
    await scenario("trashing its one row (archived mail stays in its category): the row leaves, the empty state settles in with the spring", async () => {
      await rows(page).first().dispatchEvent("mousedown");
      await recordArrivals(page);
      await focusList(page);
      await page.keyboard.press("#");
      await expect(page.getByTestId("list-empty")).toBeVisible();
      await frames(page);
      // (in the row's place at once, its fading copy gone with the list: no fade, never a blank frame; Codex code review)
      expect((await arrivals(page)).filter((x) => x.id === "arrive")).toEqual([expect.objectContaining({ testid: "list-empty", fades: false })]);
    });
    await scenario("away and back to it, still empty: nothing arrives", async () => {
      await page.getByTestId("nav-inbox").click();
      await expect(rows(page).first()).toBeVisible();
      await recordArrivals(page);
      await page.getByTestId(`nav-category-${category.id}`).click();
      await expect(page.getByTestId("list-empty")).toBeVisible();
      await frames(page);
      expect(await arrivals(page)).toEqual([]);
    });
  });

  test("plan 271: an Inbox Undo brings its row back as it left: it arrives, the row below slides down", async ({ app: page }) => {
    await focusList(page);
    const target = (await rows(page).nth(1).getAttribute("data-thread-id"))!;
    const below = (await rows(page).nth(2).getAttribute("data-thread-id"))!;
    await rows(page).nth(1).dispatchEvent("mousedown");
    await focusList(page);
    await page.keyboard.press("e");
    await expect(page.locator(`[data-testid=thread-row][data-thread-id="${target}"]`)).toHaveCount(0);
    await expect(page.locator("[data-testid=snack]").first()).toBeVisible();
    await page.waitForTimeout(300);
    await recordArrivals(page);
    await recordFrames(page, `() => document.querySelector('[data-testid=thread-row][data-thread-id="${below}"]')?.getBoundingClientRect().top ?? null`);
    await page.keyboard.press("z");
    await expect(page.locator(`[data-testid=thread-row][data-thread-id="${target}"]`)).toBeVisible();
    await frames(page);
    await frames(page);
    const tops = (await framesSeen<number | null>(page)).filter((t): t is number => t !== null);
    expect(await arrivals(page)).toContainEqual(expect.objectContaining({ thread: target, fades: true }));
    expect(tops.at(-1)!).toBeGreaterThan(tops[0]!);
    expect(slid(tops), tops.join(",")).toBe(true);
  });

  test("plan 271: a new message becomes its conversation with no empty frame, its message gliding as the conversation fades in", async ({ app: page, server }) => {
    const seen = await sentHandoff(page, server);
    expect(seen.every((f) => f.shown), "a frame without the message").toBe(true);
    // the message glided as one (its pair matched: never two pictures of it blended, Codex code review #8)
    expect(seen.flatMap((f) => f.vt)).toContain("::view-transition-group(sent-message)");
    expect(seen.some((f) => f.still)).toBe(false);
    const r = await sampled(page);
    expect(r.max, r.names.join(",")).toBeLessThanOrEqual(100);
  });

  test("plan 271: Undo send gives the draft back with no frame of neither the card nor the composer", async ({ app: page, server }) => {
    await server.backend.server.invoke("settings.update", { undoSend: true }, ctx);
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await scenario("a reply: the card stays until the composer opens in its place", async () => {
      await rows(page).first().dispatchEvent("mousedown");
      await focusList(page);
      await page.keyboard.press("r");
      await expect(page.getByTestId("compose-body")).toBeFocused();
      await page.keyboard.type("Undo me");
      await page.keyboard.press("ControlOrMeta+Enter");
      await expect(page.getByTestId("held-message")).toBeVisible();
      await recordFrames(page, `() => !!document.querySelector("[data-testid=held-message]") || !!document.querySelector("[data-testid=draft-slot][data-state=open]")`);
      await page.getByTestId("held-undo").click();
      await expect(page.getByTestId("held-message")).toHaveCount(0);
      // and the keys in the draft: the card's leaving doesn't take them to the conversation (Codex code review #2)
      await expect(page.getByTestId("compose-body")).toBeFocused();
      await frames(page);
      expect((await framesSeen<boolean>(page)).every(Boolean), "a frame of neither").toBe(true);
      await page.keyboard.press("Escape");
    });
    await scenario("a new message: the composer takes the sent view's place", async () => {
      await focusList(page);
      await page.keyboard.press("c");
      await addRecipients(page, "compose-to", "ana@example.com");
      await page.getByTestId("compose-subject").fill("Taken back");
      await page.getByTestId("compose-body").click();
      await page.keyboard.type("Not yet.");
      await page.keyboard.press("ControlOrMeta+Enter");
      await expect(page.getByTestId("held-view")).toBeVisible();
      await recordFrames(page, `() => !!document.querySelector("[data-testid=held-view]") || !!document.querySelector("[data-testid=compose-subject]")`);
      await page.getByTestId("held-undo").click();
      await expect(page.getByTestId("compose-subject")).toHaveValue("Taken back");
      await expect(page.locator("[data-testid=compose-body], [data-testid=compose-subject], [data-testid=compose-to] input").first()).toBeVisible();
      await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest("[data-draft-key]"))).toBe(true);
      await frames(page);
      expect((await framesSeen<boolean>(page)).every(Boolean), "a frame of neither").toBe(true);
    });
  });

  test("holding j never animates", async ({ app: page }) => {
    await focusList(page);
    const first = await rows(page).first().getAttribute("data-thread-id");
    await startSampler(page);
    for (let i = 0; i < 25; i++) await page.keyboard.press("j");
    await expect(page.locator("[data-testid=thread-row][aria-selected=true]")).not.toHaveAttribute("data-thread-id", first!);
    const r = await sampled(page);
    // no transition or enter/exit animation; loading loops (the reader's skeleton) may run with motion on, as §6 says
    expect(r.finite, r.names.join(",")).toBe(0);
  });
});

/** Plan 460: every element an animation or transition ran on, by its nearest test id or slot, frame by frame. */
async function watchMoves(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __moves: Set<string>; __movesStop: boolean; __movesTake: () => void };
    w.__moves = new Set();
    w.__movesStop = false;
    w.__movesTake = () => {
      for (const a of document.getAnimations()) {
        const el = (a.effect as KeyframeEffect | null)?.target as Element | null;
        const at = el?.closest("[data-testid], [data-slot]");
        const name = (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? a.id;
        w.__moves.add(`${name}@${at?.getAttribute("data-testid") ?? at?.getAttribute("data-slot")}`);
        // and what it wraps (an Expand's rows hold the composer or the reply bar, and have no test id of their own)
        const inner = el?.querySelector("[data-testid]")?.getAttribute("data-testid");
        if (inner) w.__moves.add(`${name}>${inner}`);
      }
    };
    const tick = () => {
      w.__movesTake();
      if (!w.__movesStop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
/** Two more frames, then a last look (a mount seen before its first frame hasn't started its animation yet; Codex review #2). */
const movesSeen = (page: Page): Promise<string[]> =>
  page.evaluate(async () => {
    const w = window as unknown as { __moves: Set<string>; __movesStop: boolean; __movesTake: () => void };
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    w.__movesTake();
    w.__movesStop = true;
    return [...w.__moves];
  });
/** how the keyed snack inside the card enters: fading, rising (tw-animate's slide), both or neither */
const snackEntry = (page: Page) => page.locator("[data-testid=snack] > div").first().evaluate((el) => ({ fades: /\bfade-in-0\b/.test(el.className) && /\banimate-in\b/.test(el.className), rises: /\bslide-in-from-/.test(el.className) }));

test.describe("plan 460: what a key opens is there at once; a click still moves it in", () => {
  test.use({ reducedMotion: "no-preference" });

  test("⌘K's palette, c's new message, and a snack replacing a snack", async ({ app: page }) => {
    await scenario("⌘K: the palette and its scrim open and close with no animation", async () => {
      await focusList(page);
      await watchMoves(page);
      await page.keyboard.press("ControlOrMeta+k");
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      expect((await movesSeen(page)).filter((m) => /dialog-(content|overlay)/.test(m))).toEqual([]);
    });
    await scenario("c: the new message is simply there; a click on New message still brings it up", async () => {
      await focusList(page);
      await watchMoves(page);
      await page.keyboard.press("c");
      await expect(page.getByTestId("composer")).toBeVisible();
      expect((await movesSeen(page)).filter((m) => m.endsWith("@composer"))).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("composer")).toHaveCount(0);
      await watchMoves(page);
      await page.getByTestId("compose-button").locator("visible=true").first().click();
      await expect(page.getByTestId("composer")).toBeVisible();
      expect((await movesSeen(page)).filter((m) => m.endsWith("@composer")).length).toBeGreaterThan(0);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("composer")).toHaveCount(0);
    });
    await scenario("e, e: the first snack rises with its card; the one replacing it only fades in where it stands", async () => {
      await focusList(page);
      await page.keyboard.press("e");
      await expect(page.getByTestId("snack")).toContainText(/archived/i);
      expect(await snackEntry(page)).toEqual({ fades: true, rises: true });
      // the keyed content is a new element once the second archive has landed (Codex review #3)
      await page.locator("[data-testid=snack] > div").first().evaluate((el) => el.setAttribute("data-first", ""));
      await page.keyboard.press("e");
      await expect(page.locator("[data-testid=snack] > div[data-first]")).toHaveCount(0);
      await expect(page.getByTestId("snack")).toContainText(/archived/i);
      expect(await snackEntry(page)).toEqual({ fades: true, rises: false });
    });
    await scenario("a colour swatch grows on hover and gives when pressed: a press at its hovered edge still chooses it (Codex review #1)", async () => {
      await page.getByTestId("open-settings").click();
      await page.getByTestId("tab-accounts").click();
      await page.getByRole("button", { name: /^Personal/ }).click();
      const id = await page.locator("[data-testid^=account-color-][aria-checked=false]").first().getAttribute("data-testid");
      const swatch = page.getByTestId(id!);
      await swatch.scrollIntoViewIfNeeded();
      const b = (await swatch.boundingBox())!;
      const [cx, cy] = [b.x + b.width / 2, b.y + b.height / 2];
      await page.mouse.move(cx, cy);
      await expect.poll(() => swatch.evaluate((el) => getComputedStyle(el).scale)).toBe("1.1");
      // inside it at 110 %, outside it at 95 %
      await page.mouse.move(cx + 12.6, cy);
      await expect.poll(() => swatch.evaluate((el) => getComputedStyle(el).scale)).toBe("1.1");
      await page.mouse.down();
      // held as a click is held: the press has given it to 95 %
      await expect.poll(() => swatch.evaluate((el) => getComputedStyle(el).scale)).toBe("0.95");
      await page.mouse.up();
      await expect(swatch).toHaveAttribute("aria-checked", "true");
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("settings-dialog")).toHaveCount(0);
    });
    await scenario("a snack said in Settings while the window's is up rises with Settings' card: it replaces nothing there (Codex review #5)", async () => {
      await focusList(page);
      await page.keyboard.press("e");
      await expect(page.getByTestId("snack")).toContainText(/archived/i);
      await page.getByTestId("open-settings").click();
      await page.getByTestId("tab-appearance").click();
      await page.getByTestId("forget-icons").click();
      await expect(page.getByTestId("snack-room-dock").getByTestId("snack")).toBeVisible();
      expect(await snackEntry(page)).toEqual({ fades: true, rises: true });
      await page.keyboard.press("Escape");
    });
  });
});

test.describe("plan 460, second pass: what a key or typing opens is there at once", () => {
  test.use({ reducedMotion: "no-preference" });

  test("the category picker, the row's menu, the reminder picker, the reply, what follows typing, the sidebar's marks", async ({ app: page, server }) => {
    const moved = (seen: string[], re: RegExp) => seen.filter((m) => re.test(m));
    await scenario("l: the category picker and its scrim open and close with no animation", async () => {
      await focusList(page);
      await watchMoves(page);
      await page.keyboard.press("l");
      await expect(page.getByTestId("category-picker")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("category-picker")).toHaveCount(0);
      expect(moved(await movesSeen(page), /@(category-picker|dialog-overlay)$/)).toEqual([]);
    });
    await scenario("⇧F10: the row's menu is there at once and gone at once; a right-click still pops it", async () => {
      await focusList(page);
      await watchMoves(page);
      await page.keyboard.press("Shift+F10");
      await expect(page.getByTestId("thread-menu")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("thread-menu")).toHaveCount(0);
      expect(moved(await movesSeen(page), /@thread-menu$/)).toEqual([]);
      await watchMoves(page);
      await rows(page).nth(1).click({ button: "right" });
      await expect(page.getByTestId("thread-menu")).toBeVisible();
      expect(moved(await movesSeen(page), /@thread-menu$/).length).toBeGreaterThan(0);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("thread-menu")).toHaveCount(0);
    });
    await scenario("h: the reader's reminder picker is there at once; the bell clicked still pops it; h on several checked opens its dialog at once", async () => {
      await rows(page).first().click();
      await focusList(page);
      await watchMoves(page);
      await page.keyboard.press("h");
      await expect(page.getByTestId("remind-popover")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("remind-popover")).toHaveCount(0);
      expect(moved(await movesSeen(page), /@remind-popover$/)).toEqual([]);
      // a key opened it, the pointer opens it next: it moves (the latch is per opening)
      await watchMoves(page);
      await page.getByTestId("action-remind").click();
      await expect(page.getByTestId("remind-popover")).toBeVisible();
      expect(moved(await movesSeen(page), /@remind-popover$/).length).toBeGreaterThan(0);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("remind-popover")).toHaveCount(0);
      await focusList(page);
      await page.keyboard.press("x");
      await page.keyboard.press("j");
      await page.keyboard.press("x");
      await watchMoves(page);
      await page.keyboard.press("h");
      await expect(page.getByTestId("remind-dialog")).toBeVisible();
      expect(moved(await movesSeen(page), /@(remind-dialog|dialog-overlay)$/)).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("remind-dialog")).toHaveCount(0);
      await page.keyboard.press("Escape");
    });
    await scenario("r: the reply takes its bar's place in one frame, both ways; a click on the bar still opens it moving", async () => {
      await rows(page).first().click();
      await focusList(page);
      await watchMoves(page);
      await page.keyboard.press("r");
      await expect(page.getByTestId("compose-body")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("composer")).toHaveCount(0);
      await expect(page.getByTestId("reply-bar")).toBeVisible();
      expect(moved(await movesSeen(page), />(composer|reply-bar)$/)).toEqual([]);
      await watchMoves(page);
      await page.getByTestId("quick-reply").click();
      await expect(page.getByTestId("composer")).toBeVisible();
      expect(moved(await movesSeen(page), />composer$/).length).toBeGreaterThan(0);
    });
    await scenario("in the reply: the link bubble, ⌘L's popover and ⌘⇧Enter's Send later are there at once; their buttons still pop them", async () => {
      await expect(page.getByTestId("compose-body")).toBeFocused();
      await page.keyboard.type("Mira https://santo.com y");
      await watchMoves(page);
      for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
      await expect(page.getByTestId("link-bubble")).toBeVisible();
      await page.keyboard.press("ControlOrMeta+l");
      await expect(page.getByTestId("link-popover")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("link-popover")).toHaveCount(0);
      await page.keyboard.press("ControlOrMeta+Shift+Enter");
      await expect(page.getByTestId("send-later-popover")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("send-later-popover")).toHaveCount(0);
      expect(moved(await movesSeen(page), /@(link-bubble|link-popover|send-later-popover)$/)).toEqual([]);
      await watchMoves(page);
      await page.getByTestId("compose-link").click();
      await expect(page.getByTestId("link-popover")).toBeVisible();
      expect(moved(await movesSeen(page), /@link-popover$/).length).toBeGreaterThan(0);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("link-popover")).toHaveCount(0);
      await watchMoves(page);
      await page.getByTestId("compose-send-later").click();
      await expect(page.getByTestId("send-later-popover")).toBeVisible();
      expect(moved(await movesSeen(page), /@send-later-popover$/).length).toBeGreaterThan(0);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("send-later-popover")).toHaveCount(0);
    });
    await scenario("Escape folds a written reply in one frame: no frame holds both the composer and its folded line (Codex review #5)", async () => {
      await page.getByTestId("compose-body").focus();
      await page.evaluate(() => {
        const w = window as unknown as { __both: number; __bothStop: boolean };
        w.__both = 0;
        w.__bothStop = false;
        const tick = () => {
          if (document.querySelector("[data-testid=composer]") && document.querySelector("[data-testid=draft-collapsed]")) w.__both++;
          if (!w.__bothStop) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("draft-collapsed")).toBeVisible();
      await expect(page.getByTestId("composer")).toHaveCount(0);
      expect(await page.evaluate(async () => {
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        const w = window as unknown as { __both: number; __bothStop: boolean };
        w.__bothStop = true;
        return w.__both;
      })).toBe(0);
    });
    await scenario("typing a recipient: the suggestions and the chip are there at once", async () => {
      // someone who wrote: the start of a sender's name finds them
      const from = (await rows(page).first().getByTestId("row-from").innerText()).trim().slice(0, 3);
      await focusList(page);
      await page.keyboard.press("c");
      await expect(page.getByTestId("compose-to")).toBeFocused();
      await watchMoves(page);
      await page.keyboard.type(from);
      await expect(page.locator("[data-testid=recipient-suggestions]:not([hidden])")).toBeVisible();
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("recipient-chip")).toHaveCount(1);
      expect(moved(await movesSeen(page), /@recipient-(suggestions|suggestion|chip)$/)).toEqual([]);
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
    });
    await scenario("Settings' search: its results follow typing with no animation", async () => {
      await page.getByTestId("open-settings").click();
      await page.getByTestId("settings-find").click();
      await watchMoves(page);
      await page.keyboard.type("dark");
      await expect(page.getByTestId("settings-find-popup")).toBeVisible();
      expect(moved(await movesSeen(page), /@settings-find-(popup|result)$/)).toEqual([]);
      // Escape closes the results, then clears the query, then closes Settings
      await expect(async () => {
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("settings-dialog")).toHaveCount(0, { timeout: 500 });
      }).toPass();
    });
    await scenario("an account taken out of the Inbox: its row's mark appears with the row, not on its own", async () => {
      const [account] = await server.backend.store.accounts.list();
      await watchMoves(page);
      await server.backend.server.invoke("accounts.update", { id: account!.id, unified: false }, ctx);
      await expect(page.getByTestId(`nav-account-hidden-${account!.id}`)).toBeVisible();
      expect(moved(await movesSeen(page), /@nav-account-hidden-/)).toEqual([]);
    });
  });
});

test.describe("plan 460, third pass: what a key brings back or opens is there at once", () => {
  test.use({ reducedMotion: "no-preference" });

  test("a pinned draft ⌘Z brings back, the print sheet ⌘P opens", async ({ app: page }) => {
    const moved = (seen: string[], re: RegExp) => seen.filter((m) => re.test(m));
    await scenario("a draft pinned by its button slides up; z bringing it back after a discard puts it there at once", async () => {
      await rows(page).first().click();
      await focusList(page);
      await page.keyboard.press("r");
      await expect(page.getByTestId("compose-body")).toBeFocused();
      await page.keyboard.type("Hola, lo reviso mañana.");
      await watchMoves(page);
      await page.getByTestId("composer").getByRole("button", { name: /^Pin/ }).click();
      const card = page.getByTestId("pinned-draft");
      await expect(card).toBeVisible();
      expect(moved(await movesSeen(page), /@pinned-draft$/).length).toBeGreaterThan(0);
      await card.getByRole("button", { name: /^(Discard|Delete)/ }).click();
      await expect(card).toHaveCount(0);
      await focusList(page);
      await watchMoves(page);
      await page.keyboard.press("z");
      await expect(card).toBeVisible();
      expect(moved(await movesSeen(page), /@pinned-draft$/)).toEqual([]);
      await card.getByRole("button", { name: /^(Discard|Delete)/ }).click();
      await expect(card).toHaveCount(0);
    });
    await scenario("⌘P: the print sheet is there at once; Print chosen with the pointer from More still moves it in", async () => {
      await rows(page).nth(1).click();
      await focusList(page);
      await watchMoves(page);
      await page.keyboard.press("ControlOrMeta+p");
      await expect(page.getByTestId("print-sheet")).toBeVisible();
      expect(moved(await movesSeen(page), /@print-sheet$/)).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("print-sheet")).toHaveCount(0);
      await page.getByTestId("action-more").click();
      await watchMoves(page);
      await page.getByTestId("action-print").click();
      await expect(page.getByTestId("print-sheet")).toBeVisible();
      expect(moved(await movesSeen(page), /@print-sheet$/).length).toBeGreaterThan(0);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("print-sheet")).toHaveCount(0);
    });
  });

  for (const design of ["atelier", "lumen"] as const)
    test.describe(design, () => {
      test.use({ design });
      test("the compose button gives under the press, and a press at its very edge still opens a message", async ({ app: page }) => {
        const button = page.getByTestId("compose-button").locator("visible=true").first();
        const box = (await button.boundingBox())!;
        await page.mouse.move(box.x + 1, box.y + 1);
        await page.mouse.down();
        await expect.poll(() => button.evaluate((el) => getComputedStyle(el).scale)).toBe("0.98");
        await page.mouse.up();
        await expect(page.getByRole("form", { name: "New message" })).toBeVisible();
      });
    });
});

/** the page sliding in with its column, among what moved since `watchMoves` */
const slides = async (page: Page) => (await movesSeen(page)).some((m) => m.startsWith("slide-open"));

test.describe("plan 590: List's page slides in when nothing was open", () => {
  test.use({ reducedMotion: "no-preference", layout: "list" });

  test("a key or a click with nothing open slides its page in; the next one and Close are at once; a new message as a mail", async ({ app: page }) => {
    await focusList(page);
    await watchMoves(page);
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("list-page")).toBeVisible();
    expect(await slides(page)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("list-page")).toHaveCount(0);

    await watchMoves(page);
    await rows(page).nth(1).click();
    await expect(page.getByTestId("list-page")).toBeVisible();
    expect(await slides(page)).toBe(true);
    // landed: where it is without the slide, its edge's handle back
    await expect(page.locator("[data-sliding]")).toHaveCount(0);
    await expect(page.getByTestId("pane-handle-list")).toBeVisible();
    const [list, opened] = [(await page.locator("#app-list").boundingBox())!, (await page.getByTestId("list-page").boundingBox())!];
    expect(Math.abs(list.width - opened.width)).toBeLessThanOrEqual(2);

    await watchMoves(page);
    await rows(page).nth(3).click();
    await expect(rows(page).nth(3)).toHaveAttribute("aria-selected", "true");
    await page.getByTestId("reader-close").locator("visible=true").first().click();
    await expect(page.getByTestId("list-page")).toHaveCount(0);
    expect(await slides(page)).toBe(false);

    await watchMoves(page);
    await page.getByTestId("compose-button").locator("visible=true").first().click();
    await expect(page.getByTestId("list-page")).toHaveAttribute("data-page", "compose");
    expect(await slides(page)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("list-page")).toHaveCount(0);

    // on its way in, slowed twenty times: another one, or the window resized, and it's in its place at once
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Animation.enable");
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 0.05 });
    const sliding = page.locator("[data-sliding]");
    await rows(page).nth(1).click();
    await expect(sliding).toHaveCount(1);
    await page.keyboard.press("j");
    await expect(sliding).toHaveCount(0, { timeout: 1500 });
    expect((await page.getByTestId("list-page").boundingBox())!.x).toBeLessThan(900);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("list-page")).toHaveCount(0);
    await rows(page).nth(2).click();
    await expect(sliding).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("list-page")).toHaveCount(0);
    // (typing in the new message just opened lands it too)
    await focusList(page);
    await page.keyboard.press("c");
    await expect(sliding).toHaveCount(1);
    await page.keyboard.type("a");
    await expect(sliding).toHaveCount(0, { timeout: 1500 });
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("list-page")).toHaveCount(0);
    await rows(page).nth(2).click();
    await expect(sliding).toHaveCount(1);
    await page.setViewportSize({ width: 1000, height: 800 });
    await expect(sliding).toHaveCount(0, { timeout: 1500 });
    const page2 = (await page.getByTestId("list-page").boundingBox())!;
    expect(page2.x + page2.width).toBeLessThanOrEqual(1000);
  });
});

test.describe("plan 590: Split's reader slides in beside What matters' feed", () => {
  test.use({ reducedMotion: "no-preference", backendOptions: { network: true }, today: true });

  test("a click or Enter with nothing open slides it in, the open row in view; another item, Close and leaving for the Inbox are at once", async ({ app: page, server }) => {
    await server.backend.server.invoke("settings.update", { ai: { provider: "fake", model: "demo" }, dated: { enabled: true } }, ctx);
    await item(server, "m590", "Pay rent", null);
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await page.getByTestId("nav-today").click();
    const open = page.getByTestId("wm-feed").locator("[data-testid=wm-item]:not([data-history])");
    await expect(open.nth(5)).toBeVisible({ timeout: 15_000 });
    const reader = page.getByTestId("reader");
    await expect(reader).toHaveCount(0);

    // the last one whole on screen: those above it grow as the feed narrows, and it is still seen once the pane has landed
    const at = await open.evaluateAll((els) => els.reduce((last, el, i) => (el.getBoundingClientRect().bottom <= innerHeight - 8 ? i : last), 0));
    await watchMoves(page);
    await open.nth(at).click();
    await expect(reader).toBeVisible();
    expect(await slides(page)).toBe(true);
    await expect(page.locator("[data-sliding]")).toHaveCount(0);
    await expect(page.getByTestId("pane-handle-list")).toBeVisible();
    await expect(page.locator("[data-testid=wm-item][data-open=true]")).toBeInViewport({ ratio: 0.9 });

    await watchMoves(page);
    await page.locator("[data-testid=wm-item]:not([data-open=true]):not([data-history])").locator("visible=true").nth(3).click();
    await page.keyboard.press("Escape");
    await expect(reader).toHaveCount(0);
    expect(await slides(page)).toBe(false);

    await watchMoves(page);
    await page.keyboard.press("Enter");
    await expect(reader).toBeVisible();
    expect(await slides(page)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(reader).toHaveCount(0);

    await watchMoves(page);
    await page.getByTestId("nav-inbox").click();
    await expect(rows(page).first()).toBeVisible();
    expect(await slides(page)).toBe(false);
  });
});

test.describe("plan 590: What matters in List, by the keys", () => {
  test.use({ reducedMotion: "no-preference", layout: "list", viewport: { width: 1000, height: 900 }, backendOptions: { network: true }, today: true });

  test("the row j stopped on is still in view once Enter's page has landed", async ({ app: page, server }) => {
    await server.backend.server.invoke("settings.update", { ai: { provider: "fake", model: "demo" }, dated: { enabled: true } }, ctx);
    await item(server, "m590-keys", "Pay rent", null);
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await page.getByTestId("nav-today").click();
    const open = page.getByTestId("wm-feed").locator("[data-testid=wm-item]:not([data-history])");
    await expect(open.nth(5)).toBeVisible({ timeout: 15_000 });
    await focusList(page);
    const last = await open.evaluateAll((els) => els.filter((el) => el.getBoundingClientRect().bottom <= innerHeight - 60).length);
    for (let i = 1; i < last; i++) await page.keyboard.press("j");
    await watchMoves(page);
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("list-page")).toBeVisible();
    expect(await slides(page)).toBe(true);
    await expect(page.locator("[data-sliding]")).toHaveCount(0);
    await expect(page.locator("[data-testid=wm-item][data-open=true]")).toBeInViewport({ ratio: 0.9 });
  });
});

test.describe("plan 271: What matters' rows move as the Inbox's do", () => {
  test.use({ reducedMotion: "no-preference", backendOptions: { network: true }, today: true });

  test("plan 460 (Codex review #2): b's Later menu is there at once; its button clicked still pops it", async ({ app: page, server }) => {
    await server.backend.server.invoke("settings.update", { ai: { provider: "fake", model: "demo" }, dated: { enabled: true } }, ctx);
    await item(server, "m457-later", "Pay rent", null);
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await page.getByTestId("nav-today").click();
    const row = page.getByTestId("wm-feed").locator("[data-testid=wm-item]:not([data-history])").filter({ hasText: "Pay rent" });
    await expect(row).toHaveCount(1, { timeout: 15_000 });
    await row.click();
    await expect(row).toHaveAttribute("data-open", "true");
    await focusList(page);
    await watchMoves(page);
    await page.keyboard.press("b");
    const menu = page.getByTestId("wm-later-menu");
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    expect((await movesSeen(page)).filter((m) => m.endsWith("@wm-later-menu"))).toEqual([]);
    await row.hover();
    await watchMoves(page);
    await row.getByTestId("wm-later").click();
    await expect(menu).toBeVisible();
    expect((await movesSeen(page)).filter((m) => m.endsWith("@wm-later-menu")).length).toBeGreaterThan(0);
  });

  test("Done: the row leaves (its fading copy where it was) while the rows below slide up; Undo brings it back as it left", async ({ app: page, server }) => {
    await server.backend.server.invoke("settings.update", { ai: { provider: "fake", model: "demo" }, dated: { enabled: true } }, ctx);
    for (const [i, text] of ["Pay rent", "Pay water", "Pay power"].entries()) await item(server, `m271-${i}`, text, null);
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await page.getByTestId("nav-today").click();
    const feed = page.getByTestId("wm-feed");
    const open = feed.locator('[data-testid=wm-item]:not([data-history])').filter({ hasText: /Pay (rent|water|power)/ });
    await expect(open).toHaveCount(3, { timeout: 15_000 });
    // the first of them leaves; the one under it is watched
    const order = await open.evaluateAll((els) => els.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).map((e) => e.getAttribute("data-row-id")!));
    const [leaving, below] = [order[0]!, order[1]!];
    const probe = `() => ({ top: document.querySelector('[data-feed-rows] [data-row-id="${below}"]')?.getBoundingClientRect().top ?? null, copies: document.querySelectorAll("[data-feed-rows] > [aria-hidden=true]").length })`;
    await scenario("Done", async () => {
      await recordFrames(page, probe);
      const row = feed.locator(`[data-row-id="${leaving}"]`);
      await row.hover();
      await row.getByTestId("wm-done").click();
      await expect(feed.locator(`[data-testid=wm-item]:not([data-history])[data-row-id="${leaving}"]`)).toHaveCount(0);
      await frames(page);
      await frames(page);
      const seen = await framesSeen<{ top: number | null; copies: number }>(page);
      const tops = seen.map((f) => f.top).filter((t): t is number => t !== null);
      expect(tops.at(-1)!).toBeLessThan(tops[0]!);
      expect(slid(tops), tops.join(",")).toBe(true);
      expect(seen.some((f) => f.copies > 0)).toBe(true);
      // and gone once faded
      await expect(feed.locator("[data-feed-rows] > [aria-hidden=true]")).toHaveCount(0);
    });
    await scenario("Undo: it arrives where it was, the row below sliding down", async () => {
      await page.mouse.move(0, 0);
      await page.waitForTimeout(300);
      await recordArrivals(page);
      await recordFrames(page, probe);
      await page.keyboard.press("z");
      await expect(feed.locator(`[data-testid=wm-item]:not([data-history])[data-row-id="${leaving}"]`)).toBeVisible();
      await frames(page);
      await frames(page);
      const tops = (await framesSeen<{ top: number | null }>(page)).map((f) => f.top).filter((t): t is number => t !== null);
      expect(tops.at(-1)!).toBeGreaterThan(tops[0]!);
      expect(slid(tops), tops.join(",")).toBe(true);
      // the row itself fades in (drawn anew: Earlier is closed, plan 324), not just its neighbours (Codex code review #8)
      expect(await arrivals(page)).toContainEqual(expect.objectContaining({ row: leaving, fades: true }));
    });
    await scenario("plan 324 (Codex's critique, 9): with Earlier open, Done puts the row under the pills, checked; Undo brings it back above them", async () => {
      await page.mouse.move(0, 0);
      const scroller = feed.locator('[data-keep-scroll="list"]');
      const pill = feed.getByTestId("wm-earlier");
      // (the feed draws only what's near its view, and redraws as it scrolls: down, and round again, until it's in view)
      const drawn = async (l: typeof pill) => {
        await expect
          .poll(async () => {
            if (await l.count()) return l.evaluate((el) => (el.scrollIntoView({ block: "center" }), true)).catch(() => false);
            await scroller.evaluate((el) => (el.scrollTop = el.scrollTop + el.clientHeight >= el.scrollHeight - 1 ? 0 : el.scrollTop + el.clientHeight * 0.6));
            return false;
          }, { timeout: 15_000 })
          .toBe(true);
        await expect(l).toBeInViewport();
      };
      await drawn(pill);
      await pill.click();
      await expect(pill).toHaveAttribute("aria-expanded", "true");
      const row = feed.locator(`[data-testid=wm-item]:not([data-history])[data-row-id="${leaving}"]`);
      const line = feed.locator(`[data-testid=wm-item][data-history][data-row-id="${leaving}"]`);
      await drawn(row);
      await row.hover();
      await row.getByTestId("wm-done").click();
      await expect(row).toHaveCount(0);
      await drawn(line);
      await expect(line.getByTestId("wm-done-mark")).toBeVisible();
      await drawn(pill);
      expect((await pill.boundingBox())!.y).toBeLessThan((await line.boundingBox())!.y);
      await page.mouse.move(0, 0);
      await page.keyboard.press("z");
      await drawn(row);
      await expect(row).toBeVisible();
      await expect(line).toHaveCount(0);
      await drawn(pill);
      await expect(feed.locator("[data-feed-rows] > [aria-hidden=true]")).toHaveCount(0);
    });
  });
});

test.describe("plan 281: People's Done morphs the page and the list together", () => {
  test.use({ reducedMotion: "no-preference", backendOptions: { network: true } });

  test("Done on a person's page: one view transition, the items gliding, nothing over 100 ms; motion off, none", async ({ app: page, server }) => {
    await server.backend.server.invoke("settings.update", { ai: { provider: "fake", model: "demo" } }, ctx);
    const db = sqlDb(server.backend.store);
    const ana = { name: "Ana Ruiz", email: "ana.ruiz@greenway.studio" };
    // waiting a little longer than anyone else in the demo mailbox, inside Needs you's 30 days: Open is longest waiting
    // first (8e694bf55, plan 281), so her row leads it, in view without a scroll
    const cutoff = E2E_NOW - 30 * 86_400_000;
    const oldest = db.get<{ at: number }>("SELECT MIN(waiting_since) AS at FROM threads WHERE waiting_since >= ?", cutoff)!.at;
    const since = Math.max(oldest - 60_000, cutoff + 60_000);
    for (const subject of ["Phase 2 scope", "Homepage copy", "Invoice 1042"]) {
      // (her last message an hour before `now`: her wait is since then)
      const id = await ingestConversation(server, { subject, count: 3, from: { 0: ana, 2: ana }, now: since + 3_600_000 });
      db.run("UPDATE threads SET waiting_since = ?, has_sent = 1, person = 1 WHERE id = ?", since, id);
    }
    server.backend.today.changed();
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await page.getByTestId("nav-people").click();
    await page.getByTestId("people-search").fill("Ana Ruiz");
    await page.getByTestId("person-row").filter({ hasText: "Ana Ruiz" }).click();
    const items = page.getByTestId("person-page").getByTestId("person-item");
    await expect(items).toHaveCount(3);
    // her row in Open, in view: the page's change and the row's are one transition
    await page.getByTestId("people-search").fill("");
    const anaRow = page.getByTestId("person-row").filter({ hasText: "Ana Ruiz" }).first();
    await anaRow.scrollIntoViewIfNeeded();
    await expect(anaRow).toBeInViewport({ ratio: 1 });
    const anaName = await anaRow.getAttribute("data-morph");
    const vt = `() => ({ vt: document.getAnimations().map((a) => a.effect?.pseudoElement ?? "").filter((p) => p.includes("view-transition")) })`;
    await scenario("Done: the page's items glide, in one transition of at most 100 ms", async () => {
      await startSampler(page);
      await recordFrames(page, vt);
      const doneName = await items.first().getAttribute("data-morph");
      await items.first().hover();
      await items.first().getByTestId("person-item-done").click();
      await expect(items).toHaveCount(2);
      await frames(page);
      await frames(page);
      const seen = (await framesSeen<{ vt: string[] }>(page)).flatMap((f) => f.vt);
      // the item finished and Ana's own row, by name (another's row gliding isn't hers)
      expect(seen.some((p) => p.includes(`(${doneName})`)), seen.join(",")).toBe(true);
      expect(seen.some((p) => p.includes(`(${anaName})`)), seen.join(",")).toBe(true);
      const r = await sampled(page);
      expect(r.max, r.names.join(",")).toBeLessThanOrEqual(100);
    });
    await scenario("motion off (the OS's reduced motion): the item simply goes", async () => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await expect(page.locator("html")).toHaveAttribute("data-motion", "off");
      // (the first Done's own answers, owed motion for a moment after it, have come and gone)
      await page.waitForTimeout(2200);
      await recordFrames(page, vt);
      await items.first().hover();
      await items.first().getByTestId("person-item-done").click();
      await expect(items).toHaveCount(1);
      await frames(page);
      expect((await framesSeen<{ vt: string[] }>(page)).flatMap((f) => f.vt)).toEqual([]);
    });
  });
});

test.describe("plan 271 in Lumen, whose one-message header is a card above the message", () => {
  test.use({ reducedMotion: "no-preference", design: "lumen" });

  test("a new message becomes its conversation still: the message can't glide as one thing, and two pictures of it would double its words", async ({ app: page, server }) => {
    const seen = await sentHandoff(page, server);
    expect(seen.every((f) => f.shown), "a frame without the message").toBe(true);
    expect(seen.flatMap((f) => f.vt)).toEqual([]);
  });
});

test.describe("motion under the OS reduced-motion preference", () => {
  test.use({ reducedMotion: "reduce" });

  test("turning reduced motion off at runtime brings animations back", async ({ app: page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect(page.locator("html")).toHaveAttribute("data-motion", "on");
  });
});
