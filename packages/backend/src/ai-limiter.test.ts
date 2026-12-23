import { describe, expect, it, vi } from "vitest";
import { AiError, newPriority, type CompletionRequest, type ModelTransport } from "@terno/ai";
import { AiLimiter, DAILY_GUARD, DailyLimitError, MonthlyLimitError } from "./ai-limiter";
import { FrontGate } from "./front-gate";
import { WAKE_CALLS, WakeReading } from "./wake-reading";

const dayKey = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function host(limit = 10, clock = { now: new Date(2026, 10, 4, 12).getTime() }) {
  const values = new Map<string, unknown>();
  return {
    clock,
    limit,
    // as on disk: a write is a copy, so what a crash would leave is only what was written
    store: {
      settings: {
        get: async <T,>(key: string, fallback: T) => (values.has(key) ? (JSON.parse(values.get(key) as string) as T) : fallback),
        set: async (key: string, value: unknown) => void values.set(key, JSON.stringify(value)),
        update: async <R,>(): Promise<R> => { throw new Error("the limiter doesn't use this"); },
      },
    },
    now() { return clock.now; },
    async monthlyLimitUsd() { return this.limit; },
  };
}

const req = (signal = new AbortController().signal): CompletionRequest => ({ system: "s", messages: [], output: "text", maxTokens: 10, signal });
const free: ModelTransport = { complete: async () => ({ text: "", stop: "end", usage: { inputTokens: 1, outputTokens: 1 } }) };

describe("AiLimiter", () => {
  it("plan 381: while the phone is away a background task's call waits for the front; a person's goes; an abort ends the wait", async () => {
    const gate = new FrontGate();
    let calls = 0;
    const counting: ModelTransport = { complete: async () => (calls++, { text: "", stop: "end", usage: { inputTokens: 1, outputTokens: 1 } }) };
    const limiter = new AiLimiter({ ...host(), front: gate });
    const background = limiter.wrap(counting, { task: "summary", model: "gpt-6-luna", local: false, foreground: false });
    const person = limiter.wrap(counting, { task: "writing", model: "gpt-6-luna", local: false, foreground: true });
    gate.set(true);
    let done = false;
    const held = background.complete(req()).then(() => (done = true));
    const stop = new AbortController();
    const abandoned = background.complete(req(stop.signal));
    await person.complete(req());
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(calls).toBe(1);
    expect(done).toBe(false);
    stop.abort();
    await expect(abandoned).rejects.toMatchObject({ kind: "cancelled" });
    gate.set(false);
    await held;
    expect(calls).toBe(2);
    // in front, nothing waits
    await background.complete(req());
    expect(calls).toBe(3);
  });

  it("plan 540 (2c): behind, only a request with a wake's pass goes, counted as it leaves; past its calls the pass ends rather than wait", async () => {
    const gate = new FrontGate();
    gate.set(true);
    let sent = 0;
    const limiter = new AiLimiter({ ...host(), front: gate });
    const transport = limiter.wrap({ complete: async () => (sent++, { text: "", stop: "end" as const }) }, { task: "dated", model: "m", local: false, foreground: false });
    const reading = new WakeReading();
    // another worker's request of the same task, with no pass: it waits
    const other = new AbortController();
    const waiting = transport.complete(req(other.signal));
    waiting.catch(() => {});
    for (let i = 0; i < WAKE_CALLS; i++) await transport.complete({ ...req(reading.signal), priority: reading.priority });
    expect(sent).toBe(WAKE_CALLS);
    await expect(transport.complete({ ...req(reading.signal), priority: reading.priority })).rejects.toMatchObject({ kind: "cancelled" });
    expect(reading.ended).toBe(true);
    expect(sent).toBe(WAKE_CALLS);
    gate.set(false);
    await waiting;
    expect(sent).toBe(WAKE_CALLS + 1);
  });

  it("plan 381 (Astra's review, 7): a background call admitted in front waits again if the phone goes behind before it leaves, uncounted meanwhile", async () => {
    const gate = new FrontGate();
    let calls = 0;
    const counting: ModelTransport = { complete: async () => (calls++, { text: "", stop: "end", usage: { inputTokens: 1, outputTokens: 1 } }) };
    const h = host();
    // its last look (after the minute's slot and the local model) is where the phone leaves the screen
    let looks = 0;
    const limiter = new AiLimiter({ ...h, front: gate, beforeAhead: async () => void (looks++ === 0 && gate.set(true)) });
    const background = limiter.wrap(counting, { task: "digest", model: "gpt-6-luna", local: false, foreground: false });
    let done = false;
    const call = background.complete(req()).then(() => (done = true));
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(calls).toBe(0);
    expect(done).toBe(false);
    const book = await h.store.settings.get<Record<string, Record<string, { requests: number }>>>("ai:usage", {});
    expect(book[dayKey(h.clock.now)]?.digest?.requests ?? 0).toBe(0);
    gate.set(false);
    await call;
    expect(calls).toBe(1);
  });

  it("plan 239: no daily budget: background tasks go on past the old ceilings (300 summaries, 600k tokens of What matters' reading)", async () => {
    const h = host();
    const limiter = new AiLimiter(h);
    const summary = limiter.wrap(free, { task: "summary", model: "gpt-6-luna", local: false, foreground: false });
    for (let i = 0; i < 301; i++) {
      await summary.complete(req());
      // the pace (20 a minute) isn't under test
      if (i % 19 === 18) h.clock.now += 61_000;
    }
    // the day that stopped What matters at 01:11: 72 reads, 590k tokens of 600k
    const other = host();
    await other.store.settings.set("ai:usage", { [dayKey(other.clock.now)]: { dated: { requests: 72, inputTokens: 700_000, outputTokens: 0, usd: 0 } } });
    await expect(new AiLimiter(other).wrap(free, { task: "dated", model: "gpt-6-luna", local: false, foreground: false }).complete(req())).resolves.toBeTruthy();
  });

  it("plan 239: the guard stops a runaway task, by requests or by tokens, and it starts again the next day", async () => {
    const h = host();
    await h.store.settings.set("ai:usage", { [dayKey(h.clock.now)]: { summary: { requests: DAILY_GUARD.requests, inputTokens: 0, outputTokens: 0, usd: 0 }, dated: { requests: 1, inputTokens: DAILY_GUARD.inputTokens, outputTokens: 0, usd: 0 } } });
    const limiter = new AiLimiter(h);
    await expect(limiter.wrap(free, { task: "summary", model: "gpt-6-luna", local: false, foreground: false }).complete(req())).rejects.toBeInstanceOf(DailyLimitError);
    await expect(limiter.wrap(free, { task: "dated", model: "gpt-6-luna", local: false, foreground: false }).complete(req())).rejects.toBeInstanceOf(DailyLimitError);
    // one task's guard is its own
    await expect(limiter.wrap(free, { task: "categorize", model: "gpt-6-luna", local: false, foreground: false }).complete(req())).resolves.toBeTruthy();
    h.clock.now += 86_400_000;
    await expect(limiter.wrap(free, { task: "summary", model: "gpt-6-luna", local: false, foreground: false }).complete(req())).resolves.toBeTruthy();
  });

  it("stops background work at the monthly ceiling but never a person's own request", async () => {
    const h = host(0.0001);
    const limiter = new AiLimiter(h);
    const big: ModelTransport = { complete: async () => ({ text: "", stop: "end", usage: { inputTokens: 1_000_000, outputTokens: 0 } }) };
    await limiter.wrap(big, { task: "summary", model: "gpt-6-luna", local: false, foreground: false }).complete(req());
    await expect(limiter.wrap(free, { task: "categorize", model: "gpt-6-luna", local: false, foreground: false }).complete(req())).rejects.toBeInstanceOf(MonthlyLimitError);
    await expect(limiter.wrap(free, { task: "writing", model: "claude-sonnet-5-5", local: false, foreground: true }).complete(req())).resolves.toBeTruthy();
  });

  it("plan 132: a summary asked for by hand counts as spent, never toward the day's or the month's ceilings", async () => {
    const h = host(0.0001);
    const limiter = new AiLimiter(h);
    const big: ModelTransport = { complete: async () => ({ text: "", stop: "end", usage: { inputTokens: 1_000_000, outputTokens: 0 } }) };
    const byHand = limiter.wrap(big, { task: "summary", model: "gpt-6-luna", local: false, foreground: true });
    for (let i = 0; i < 301; i++) await byHand.complete(req());
    const report = await limiter.report();
    expect(report.today.requests).toBe(301);
    expect(report.month.usd).toBeGreaterThan(0);
    expect(report.monthBackgroundUsd).toBe(0);
    await expect(limiter.wrap(free, { task: "summary", model: "gpt-6-luna", local: false, foreground: false }).complete(req())).resolves.toBeTruthy();
  });

  it("plan 519: scheduling read early counts toward the monthly ceiling; read on opening, by hand (Astra's critique)", async () => {
    const h = host(0.0001);
    const limiter = new AiLimiter(h);
    const big: ModelTransport = { complete: async () => ({ text: "", stop: "end", usage: { inputTokens: 1_000_000, outputTokens: 0 } }) };
    await limiter.wrap(big, { task: "scheduling", model: "gpt-6-luna", local: false, foreground: true }).complete(req());
    expect((await limiter.report()).monthBackgroundUsd).toBe(0);
    await limiter.wrap(big, { task: "scheduling", model: "gpt-6-luna", local: false, foreground: false }).complete(req());
    expect((await limiter.report()).monthBackgroundUsd).toBeGreaterThan(0);
    await expect(limiter.wrap(free, { task: "scheduling", model: "gpt-6-luna", local: false, foreground: false }).complete(req())).rejects.toBeInstanceOf(MonthlyLimitError);
  });

  it("counts a failed request, so a failing provider can't be retried past the ceiling", async () => {
    const h = host();
    const limiter = new AiLimiter(h);
    const failing: ModelTransport = { complete: async () => { throw new AiError("x", "unavailable"); } };
    await expect(limiter.wrap(failing, { task: "summary", model: "gpt-6-luna", local: false, foreground: false }).complete(req())).rejects.toThrow();
    await new Promise((r) => setTimeout(r));
    expect((await limiter.report()).today.requests).toBe(1);
  });

  it("gives a local model one request at a time, foreground first", async () => {
    const limiter = new AiLimiter(host());
    const order: string[] = [];
    let finishFirst!: () => void;
    const first = new Promise<void>((r) => (finishFirst = r));
    const slow: ModelTransport = { complete: async () => (await first, order.push("first"), { text: "", stop: "end" }) };
    const quick = (name: string): ModelTransport => ({ complete: async () => (order.push(name), { text: "", stop: "end" }) });
    const running = limiter.wrap(slow, { task: "summary", model: "m", local: true, foreground: false }).complete(req());
    await new Promise((r) => setTimeout(r));
    const background = limiter.wrap(quick("background"), { task: "categorize", model: "m", local: true, foreground: false }).complete(req());
    await new Promise((r) => setTimeout(r));
    const foreground = limiter.wrap(quick("foreground"), { task: "writing", model: "m", local: true, foreground: true }).complete(req());
    await new Promise((r) => setTimeout(r));
    finishFirst();
    await Promise.all([running, background, foreground]);
    expect(order).toEqual(["first", "foreground", "background"]);
  });

  describe("plan 300: a person's request doesn't wait for background work on a local model", () => {
    /** a local model that stops when told: each call waits for `go` (or its signal) */
    function held() {
      let go!: () => void;
      const gate = new Promise<void>((r) => (go = r));
      let calls = 0;
      const transport: ModelTransport = {
        complete: async (r) => {
          calls++;
          await new Promise<void>((resolve, reject) => {
            if (r.signal.aborted) return reject(new AiError("stopped", "cancelled"));
            r.signal.addEventListener("abort", () => reject(new AiError("stopped", "cancelled")), { once: true });
            void gate.then(resolve);
          });
          return { text: "background", stop: "end", usage: { inputTokens: 1, outputTokens: 1 } };
        },
      };
      return { transport, go: () => go(), calls: () => calls };
    }
    const tick = () => new Promise((r) => setTimeout(r));
    const quick = (name: string, order: string[]): ModelTransport => ({ complete: async () => (order.push(name), { text: name, stop: "end" }) });

    it("stops the background request holding the model, runs the person's at once, then the background one again (each send counted)", async () => {
      const h = host();
      const limiter = new AiLimiter(h);
      const order: string[] = [];
      const bg = held();
      const background = limiter.wrap(bg.transport, { task: "summary", model: "m", local: true, foreground: false }).complete(req());
      await tick();
      // a summary asked for, ⌘J, Ask: no waiting for the background one to finish
      await expect(limiter.wrap(quick("person", order), { task: "writing", model: "m", local: true, foreground: true }).complete(req())).resolves.toMatchObject({ text: "person" });
      bg.go();
      // whoever asked for the background one sees one answer, as if nothing happened
      await expect(background).resolves.toMatchObject({ text: "background" });
      expect(bg.calls()).toBe(2);
      const book = await h.store.settings.get<Record<string, Record<string, { requests: number }>>>("ai:usage", {});
      // the daily fault guard counts what reached the model: both sends (a local model costs nothing either way)
      expect(book[dayKey(h.clock.now)]?.summary?.requests).toBe(2);
    });

    it("Reply ready's preparation on opening (ahead) stops it too; a person's request never stops another person's", async () => {
      const limiter = new AiLimiter(host());
      const order: string[] = [];
      const bg = held();
      const background = limiter.wrap(bg.transport, { task: "categorize", model: "m", local: true, foreground: false }).complete(req());
      await tick();
      await limiter.wrap(quick("reply", order), { task: "reply", model: "m", local: true, foreground: false, ahead: true }).complete(req());
      expect(order).toEqual(["reply"]);
      bg.go();
      await background;

      const mine = held();
      const first = limiter.wrap(mine.transport, { task: "writing", model: "m", local: true, foreground: true }).complete(req());
      await tick();
      const second = limiter.wrap(quick("second", order), { task: "ask", model: "m", local: true, foreground: true }).complete(req());
      await tick();
      expect(order).toEqual(["reply"]);
      mine.go();
      await Promise.all([first, second]);
      expect(mine.calls()).toBe(1);
      expect(order).toEqual(["reply", "second"]);
    });

    it("a background stream that has handed on text runs to its end; one stopped before it did goes again", async () => {
      const limiter = new AiLimiter(host());
      const order: string[] = [];
      let release!: () => void;
      const hold = new Promise<void>((r) => (release = r));
      let streams = 0;
      const streaming: ModelTransport = {
        complete: async () => ({ text: "", stop: "end" }),
        async *stream(r) {
          streams++;
          yield { type: "text", text: "a" } as never;
          await new Promise<void>((resolve, reject) => {
            r.signal.addEventListener("abort", () => reject(new AiError("stopped", "cancelled")), { once: true });
            void hold.then(resolve);
          });
          yield { type: "done", stop: "end" } as never;
        },
      };
      const events: unknown[] = [];
      const reading = (async () => {
        for await (const e of limiter.wrap(streaming, { task: "digest", model: "m", local: true, foreground: false }).stream!(req())) events.push(e);
      })();
      await tick();
      const person = limiter.wrap(quick("person", order), { task: "writing", model: "m", local: true, foreground: true }).complete(req());
      await tick();
      // it handed "a" on already: not stopped, the person waits for it
      expect(order).toEqual([]);
      release();
      await Promise.all([reading, person]);
      expect(streams).toBe(1);
      expect(order).toEqual(["person"]);
      expect(events).toHaveLength(2);
    });

    it("a background request raised by a person while it waits for the model moves up and stops the background one holding it", async () => {
      const limiter = new AiLimiter(host());
      const order: string[] = [];
      const holding = held();
      const holder = limiter.wrap(holding.transport, { task: "categorize", model: "m", local: true, foreground: false }).complete(req());
      await tick();
      const other = limiter.wrap(quick("other background", order), { task: "dated", model: "m", local: true, foreground: false }).complete(req());
      await tick();
      const priority = newPriority();
      const raised = limiter.wrap(quick("raised summary", order), { task: "summary", model: "m", local: true, foreground: false }).complete({ ...req(), priority });
      await tick();
      expect(order).toEqual([]);
      priority.promote();
      await raised;
      expect(order).toEqual(["raised summary"]);
      holding.go();
      await Promise.all([holder, other]);
      expect(holding.calls()).toBe(2);
    });

    it("raised while it runs, it can't be stopped any more", async () => {
      const limiter = new AiLimiter(host());
      const order: string[] = [];
      const running = held();
      const priority = newPriority();
      const raised = limiter.wrap(running.transport, { task: "summary", model: "m", local: true, foreground: false }).complete({ ...req(), priority });
      await tick();
      priority.promote();
      const person = limiter.wrap(quick("person", order), { task: "writing", model: "m", local: true, foreground: true }).complete(req());
      await tick();
      expect(order).toEqual([]);
      running.go();
      await Promise.all([raised, person]);
      expect(running.calls()).toBe(1);
      expect(order).toEqual(["person"]);
    });

    it("review #1: stopped while its use was being written down, it never reached the model and is counted once", async () => {
      const h = host();
      let opened!: () => void;
      const writing = new Promise<void>((r) => (opened = r));
      const set = h.store.settings.set;
      let first = true;
      h.store.settings.set = async (key: string, value: unknown) => {
        if (first) {
          first = false;
          await writing;
        }
        return set(key, value);
      };
      const limiter = new AiLimiter(h);
      const order: string[] = [];
      let sends = 0;
      // as an SDK does: a request already stopped is refused before it's sent
      const counting: ModelTransport = {
        complete: async (r) => {
          if (r.signal.aborted) throw new AiError("stopped", "cancelled");
          sends++;
          return { text: "bg", stop: "end", usage: { inputTokens: 1, outputTokens: 1 } };
        },
      };
      const background = limiter.wrap(counting, { task: "summary", model: "m", local: true, foreground: false }).complete(req());
      await tick();
      const person = limiter.wrap(quick("person", order), { task: "writing", model: "m", local: true, foreground: true }).complete(req());
      await tick();
      opened();
      await Promise.all([background, person]);
      expect(sends).toBe(1);
      const book = await h.store.settings.get<Record<string, Record<string, { requests: number }>>>("ai:usage", {});
      expect(book[dayKey(h.clock.now)]?.summary?.requests).toBe(1);
    });

    it("review #2: a stream the stop ends quietly before any event goes again, never as an empty answer", async () => {
      const limiter = new AiLimiter(host());
      const order: string[] = [];
      let go!: () => void;
      const gate = new Promise<void>((r) => (go = r));
      let streams = 0;
      const quietly: ModelTransport = {
        complete: async () => ({ text: "", stop: "end" }),
        async *stream(r) {
          const n = ++streams;
          // the first one ends without a word when stopped (as an SDK may); the second answers
          if (n === 1) {
            await new Promise<void>((resolve) => r.signal.addEventListener("abort", () => resolve(), { once: true }));
            yield { type: "done", stop: "end" } as never;
            return;
          }
          await gate;
          yield { type: "text", text: "real" } as never;
          yield { type: "done", stop: "end" } as never;
        },
      };
      const events: { type: string; text?: string }[] = [];
      const reading = (async () => {
        for await (const e of limiter.wrap(quietly, { task: "digest", model: "m", local: true, foreground: false }).stream!(req())) events.push(e as never);
      })();
      await tick();
      await limiter.wrap(quick("person", order), { task: "writing", model: "m", local: true, foreground: true }).complete(req());
      go();
      await reading;
      expect(streams).toBe(2);
      expect(events.map((e) => e.type)).toEqual(["text", "done"]);
    });

    it("review #4: a wait stopped by its signal (a key revoked) ends as a cancellation, not a provider failure", async () => {
      const limiter = new AiLimiter(host());
      const bg = held();
      const holder = limiter.wrap(bg.transport, { task: "writing", model: "m", local: true, foreground: true }).complete(req());
      await tick();
      const revoked = new AbortController();
      const waiting = limiter.wrap(free, { task: "summary", model: "m", local: true, foreground: false }).complete(req(revoked.signal));
      await tick();
      revoked.abort();
      await expect(waiting).rejects.toMatchObject({ kind: "cancelled" });
      bg.go();
      await holder;
    });

    it("review #6: a storage failure while it was being stopped is said, not swallowed by a retry", async () => {
      const h = host();
      let opened!: () => void;
      const writing = new Promise<void>((r) => (opened = r));
      // the disk fails once: a silent retry would then succeed and hide it
      const set = h.store.settings.set;
      let failed = false;
      h.store.settings.set = async (key: string, value: unknown) => {
        if (failed) return set(key, value);
        failed = true;
        await writing;
        throw new Error("disk full");
      };
      const limiter = new AiLimiter(h);
      const order: string[] = [];
      const background = limiter.wrap(free, { task: "summary", model: "m", local: true, foreground: false }).complete(req());
      await tick();
      const person = limiter.wrap(quick("person", order), { task: "writing", model: "m", local: true, foreground: true }).complete(req());
      await tick();
      opened();
      await expect(background).rejects.toMatchObject({ kind: "unavailable" });
      await person;
    });

    it("review #7: a stream closed by its reader after done is settled with what it really used", async () => {
      const h = host();
      const limiter = new AiLimiter(h);
      const streaming: ModelTransport = {
        complete: async () => ({ text: "", stop: "end" }),
        async *stream() {
          yield { type: "done", stop: "end", usage: { inputTokens: 3, outputTokens: 2 } } as never;
          yield { type: "text", text: "never read" } as never;
        },
      };
      for await (const e of limiter.wrap(streaming, { task: "writing", model: "m", local: true, foreground: true }).stream!(req())) {
        if ((e as { type: string }).type === "done") break;
      }
      await tick();
      const book = await h.store.settings.get<Record<string, Record<string, { inputTokens: number; outputTokens: number }>>>("ai:usage", {});
      expect(book[dayKey(h.clock.now)]?.writing).toMatchObject({ inputTokens: 3, outputTokens: 2 });
    });

    it("a background request stopped and waiting again can still be cancelled by whoever asked for it", async () => {
      const limiter = new AiLimiter(host());
      const order: string[] = [];
      const bg = held();
      const blocker = held();
      const controller = new AbortController();
      const background = limiter.wrap(bg.transport, { task: "summary", model: "m", local: true, foreground: false }).complete(req(controller.signal));
      await tick();
      // a person's long request takes the model; the background one waits again behind it
      const person = limiter.wrap(blocker.transport, { task: "writing", model: "m", local: true, foreground: true }).complete(req());
      await tick();
      controller.abort();
      await expect(background).rejects.toBeTruthy();
      blocker.go();
      await person;
      expect(bg.calls()).toBe(1);
      void order;
    });
  });

  it("plan 300: background work waiting for its share of the minute goes at once when a person raises it", async () => {
    const h = host();
    const limiter = new AiLimiter(h);
    const summary = limiter.wrap(free, { task: "summary", model: "gpt-6-luna", local: false, foreground: false });
    for (let i = 0; i < 20; i++) await summary.complete(req());
    const priority = newPriority();
    let done = false;
    const waiting = summary.complete({ ...req(), priority }).then(() => (done = true));
    await new Promise((r) => setTimeout(r, 30));
    expect(done).toBe(false);
    // the clock hasn't moved: only the person's ask lets it go
    priority.promote();
    await waiting;
    expect(done).toBe(true);
  });

  it("drops a waiter whose request was cancelled, and the queue moves on", async () => {
    const limiter = new AiLimiter(host());
    let finishFirst!: () => void;
    const first = new Promise<void>((r) => (finishFirst = r));
    const slow: ModelTransport = { complete: async () => (await first, { text: "", stop: "end" }) };
    const running = limiter.wrap(slow, { task: "writing", model: "m", local: true, foreground: true }).complete(req());
    await new Promise((r) => setTimeout(r));
    const controller = new AbortController();
    const cancelled = limiter.wrap(free, { task: "writing", model: "m", local: true, foreground: true }).complete(req(controller.signal));
    await new Promise((r) => setTimeout(r));
    controller.abort();
    await expect(cancelled).rejects.toBeTruthy();
    finishFirst();
    await running;
    await expect(limiter.wrap(free, { task: "writing", model: "m", local: true, foreground: true }).complete(req())).resolves.toBeTruthy();
  });

  it("counts every request of a stream and reports the month's cost", async () => {
    const limiter = new AiLimiter(host());
    const streaming: ModelTransport = {
      complete: free.complete,
      async *stream() {
        yield { type: "delta", text: "a" };
        yield { type: "done", stop: "end", usage: { inputTokens: 1_000_000, outputTokens: 0 } };
      },
    };
    const wrapped = limiter.wrap(streaming, { task: "writing", model: "claude-sonnet-5-5", local: false, foreground: true });
    for await (const _ of wrapped.stream!(req())) { /* drained */ }
    await new Promise((r) => setTimeout(r));
    const report = await limiter.report();
    expect(report.month.requests).toBe(1);
    expect(report.month.usd).toBeCloseTo(2, 5);
    expect(report.monthBackgroundUsd).toBe(0);
  });

  describe("an unknown price (plan 131 review)", () => {
    const chars = "x".repeat(2_500); // 1,000 estimated input tokens
    const sized = (maxTokens = 1_000): CompletionRequest => ({ system: chars, messages: [], output: "text", maxTokens, signal: new AbortController().signal });

    it("a cloud model nobody priced counts at the fallback, so the ceiling bites and the report says it's an estimate", async () => {
      const h = host(0.5);
      const limiter = new AiLimiter(h);
      const used: ModelTransport = { complete: async () => ({ text: "", stop: "end", usage: { inputTokens: 10_000, outputTokens: 10_000 } }) };
      const unpriced = limiter.wrap(used, { task: "summary", model: "mystery-1", local: false, foreground: false });
      await unpriced.complete(sized());
      const report = await limiter.report();
      expect(report.month.usd).toBeCloseTo((10_000 * 10 + 10_000 * 50) / 1e6, 8);
      expect(report.estimated).toBe(true);
      await expect(unpriced.complete(sized())).rejects.toBeInstanceOf(MonthlyLimitError);
    });

    it("admission uses the fallback before anything is sent", async () => {
      const limiter = new AiLimiter(host(0.05));
      let sent = 0;
      const counting: ModelTransport = { complete: async () => (sent++, { text: "", stop: "end" }) };
      // $0.01 of input and $0.05 of output at the fallback: past a $0.05 ceiling on its own
      await expect(limiter.wrap(counting, { task: "summary", model: "mystery-1", local: false, foreground: false }).complete(sized())).rejects.toBeInstanceOf(MonthlyLimitError);
      expect(sent).toBe(0);
    });

    it("a local model costs nothing, whatever it's called, and isn't an estimate", async () => {
      const limiter = new AiLimiter(host());
      const silent: ModelTransport = { complete: async () => ({ text: "", stop: "end" }) };
      await limiter.wrap(silent, { task: "summary", model: "claude-opus-5-5", local: true, foreground: false }).complete(sized());
      const report = await limiter.report();
      expect(report.month.usd).toBe(0);
      expect(report.estimated).toBe(false);
    });

    it("a known price with usage reported isn't an estimate", async () => {
      const limiter = new AiLimiter(host());
      await limiter.wrap(free, { task: "summary", model: "gpt-6-luna", local: false, foreground: false }).complete(sized());
      expect((await limiter.report()).estimated).toBe(false);
    });

    it("a person's request on an unknown price is counted too, never refused", async () => {
      const limiter = new AiLimiter(host(0.0001));
      await limiter.wrap(free, { task: "writing", model: "mystery-1", local: false, foreground: true }).complete(sized());
      const report = await limiter.report();
      expect(report.month.usd).toBeGreaterThan(0);
      expect(report.estimated).toBe(true);
    });
  });

  it("plan 291: a cache read settles cheaper than input and a write dearer, on each provider, Sol's drafting included", async () => {
    // 4,000 read, 1,000 written, 500 plain in, 100 out: each at its own price, never also as input
    const usage = { inputTokens: 500, outputTokens: 100, cacheReadTokens: 4_000, cacheWriteTokens: 1_000 };
    const cases = [
      { model: "gpt-6-luna", usd: (500 * 0.1 + 100 * 0.5 + 4_000 * 0.01 + 1_000 * 0.125) / 1e6 },
      { model: "gpt-6-sol", usd: (500 * 2 + 100 * 10 + 4_000 * 0.2 + 1_000 * 2.5) / 1e6 },
      { model: "claude-sonnet-5-5", usd: (500 * 2 + 100 * 10 + 4_000 * 0.1 + 1_000 * 2.5) / 1e6 },
      { model: "claude-opus-5-5", usd: (500 * 4 + 100 * 20 + 4_000 * 0.2 + 1_000 * 5) / 1e6 },
    ];
    for (const c of cases) {
      const limiter = new AiLimiter(host());
      const cached: ModelTransport = { complete: async () => ({ text: "", stop: "end", usage }) };
      await limiter.wrap(cached, { task: "summary", model: c.model, local: false, foreground: false }).complete(req());
      const report = await limiter.report();
      expect(report.month.usd, c.model).toBeCloseTo(c.usd, 12);
      // a known price: Sol's is no longer an estimate (it was counted at the unknown model's $10 / $50)
      expect(report.estimated, c.model).toBe(false);
    }
  });

  describe("the worst case stands when nothing says otherwise (plan 131 review)", () => {
    const chars = "x".repeat(2_500);
    const sized = (): CompletionRequest => ({ system: chars, messages: [], output: "text", maxTokens: 1_000, signal: new AbortController().signal });
    const worst = (1_000 * 2.5 + 1_000 * 10) / 1e6; // sonnet: input at the cache-write price, plus every output token

    it("a response with no usage keeps its reservation", async () => {
      const limiter = new AiLimiter(host());
      const silent: ModelTransport = { complete: async () => ({ text: "", stop: "end" }) };
      await limiter.wrap(silent, { task: "summary", model: "claude-sonnet-5-5", local: false, foreground: false }).complete(sized());
      const report = await limiter.report();
      expect(report.monthBackgroundUsd).toBeCloseTo(worst, 10);
      expect(report.estimated).toBe(true);
    });

    it("a server reporting zero tokens has told us nothing", async () => {
      const limiter = new AiLimiter(host());
      const zero: ModelTransport = { complete: async () => ({ text: "", stop: "end", usage: { inputTokens: 0, outputTokens: 0 } }) };
      await limiter.wrap(zero, { task: "summary", model: "claude-sonnet-5-5", local: false, foreground: false }).complete(sized());
      expect((await limiter.report()).monthBackgroundUsd).toBeCloseTo(worst, 10);
    });

    it("a failed request keeps its reservation", async () => {
      const limiter = new AiLimiter(host());
      const failing: ModelTransport = { complete: async () => { throw new AiError("x", "unavailable"); } };
      await expect(limiter.wrap(failing, { task: "summary", model: "claude-sonnet-5-5", local: false, foreground: false }).complete(sized())).rejects.toThrow();
      expect((await limiter.report()).monthBackgroundUsd).toBeCloseTo(worst, 10);
    });

    it("a stream stopped early keeps its reservation, and one that finished settles", async () => {
      const limiter = new AiLimiter(host());
      const streaming: ModelTransport = {
        complete: free.complete,
        async *stream() {
          yield { type: "delta", text: "a" };
          yield { type: "done", stop: "end", usage: { inputTokens: 1_000, outputTokens: 1 } };
        },
      };
      const wrapped = limiter.wrap(streaming, { task: "writing", model: "claude-sonnet-5-5", local: false, foreground: true });
      for await (const event of wrapped.stream!(sized())) { expect(event.type).toBe("delta"); break; }
      expect((await limiter.report()).month.usd).toBeCloseTo(worst, 10);
      for await (const _ of wrapped.stream!(sized())) { /* drained */ }
      expect((await limiter.report()).month.usd).toBeCloseTo(worst + (1_000 * 2 + 1 * 10) / 1e6, 10);
    });

    it("a request settled on a later day corrects the day it was charged to", async () => {
      const h = host();
      const limiter = new AiLimiter(h);
      let finish!: () => void;
      const slow: ModelTransport = { complete: async () => (await new Promise<void>((r) => (finish = r)), { text: "", stop: "end", usage: { inputTokens: 1, outputTokens: 1 } }) };
      const running = limiter.wrap(slow, { task: "summary", model: "gpt-6-luna", local: false, foreground: false }).complete(sized());
      await vi.waitFor(() => expect(finish).toBeTruthy());
      h.clock.now += 86_400_000;
      finish();
      await running;
      const usage = await h.store.settings.get<Record<string, Record<string, { requests: number; usd: number }>>>("ai:usage", {});
      expect(Object.keys(usage)).toHaveLength(1);
      expect(Object.values(usage)[0]!.summary!.usd).toBeCloseTo((0.1 + 0.5) / 1e6, 12);
    });
  });

  describe("admission (plan 131 review)", () => {
    const usage = { complete: async () => ({ text: "", stop: "end" as const, usage: { inputTokens: 1, outputTokens: 1 } }) };

    it("concurrent callers can't pass one remaining request: the one that reproduced 301 at a ceiling of 300 (now the guard's)", async () => {
      const h = host();
      await h.store.settings.set("ai:usage", { [dayKey(h.clock.now)]: { summary: { requests: DAILY_GUARD.requests - 1, inputTokens: 0, outputTokens: 0, usd: 0 } } });
      const limiter = new AiLimiter(h);
      let sent = 0;
      const counting: ModelTransport = { complete: async () => (sent++, await usage.complete()) };
      const t = limiter.wrap(counting, { task: "summary", model: "gpt-6-luna", local: false, foreground: false });
      const results = await Promise.allSettled(Array.from({ length: 5 }, () => t.complete(req())));
      expect(sent).toBe(1);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect((await limiter.report()).today.requests).toBe(DAILY_GUARD.requests);
    });

    it("concurrent callers can't pass one remaining dollar: the incoming worst case counts, in flight", async () => {
      const limiter = new AiLimiter(host(0.015));
      let sent = 0;
      let finish!: () => void;
      const stalled: ModelTransport = { complete: async () => (sent++, await new Promise<void>((r) => (finish = r)), { text: "", stop: "end", usage: { inputTokens: 1, outputTokens: 1 } }) };
      const big = (): CompletionRequest => ({ system: "s", messages: [], output: "text", maxTokens: 1_000, signal: new AbortController().signal }); // $0.01 on sonnet
      const t = limiter.wrap(stalled, { task: "summary", model: "claude-sonnet-5-5", local: false, foreground: false });
      const first = t.complete(big());
      await vi.waitFor(() => expect(sent).toBe(1));
      await expect(t.complete(big())).rejects.toBeInstanceOf(MonthlyLimitError);
      finish();
      await first;
      // settled to what it really cost, there's room again
      await expect(limiter.wrap(free, { task: "summary", model: "claude-sonnet-5-5", local: false, foreground: false }).complete(big())).resolves.toBeTruthy();
    });

    it("two first callers share one book: the second can't overwrite what the first charged", async () => {
      const h = host();
      const limiter = new AiLimiter(h);
      const t = limiter.wrap(free, { task: "summary", model: "gpt-6-luna", local: false, foreground: false });
      await Promise.all([t.complete(req()), t.complete(req()), t.complete(req())]);
      expect((await limiter.report()).today.requests).toBe(3);
    });

    it("a crash mid-request leaves it counted, durably, before the request left", async () => {
      const h = host();
      let dispatched!: () => void;
      const reached = new Promise<void>((r) => (dispatched = r));
      const hanging: ModelTransport = { complete: () => (dispatched(), new Promise(() => {})) };
      void new AiLimiter(h).wrap(hanging, { task: "summary", model: "claude-sonnet-5-5", local: false, foreground: false }).complete({ ...req(), maxTokens: 1_000 });
      await reached;
      // what a new process reads back from disk
      const report = await new AiLimiter(h).report();
      expect(report.today.requests).toBe(1);
      expect(report.monthBackgroundUsd).toBeGreaterThanOrEqual(0.01);
      expect(report.estimated).toBe(true);
    });

    it("refuses background work when the reservation can't be written, and sends nothing", async () => {
      const h = host();
      const limiter = new AiLimiter(h);
      let sent = 0;
      const counting: ModelTransport = { complete: async () => (sent++, await usage.complete()) };
      const set = h.store.settings.set;
      h.store.settings.set = async () => { throw new Error("disk full"); };
      const t = limiter.wrap(counting, { task: "summary", model: "gpt-6-luna", local: false, foreground: false });
      await expect(t.complete(req())).rejects.toMatchObject({ kind: "unavailable" });
      expect(sent).toBe(0);
      expect((await limiter.report()).today.requests).toBe(0);
      // the disk came back: it runs, and the chain of writes isn't stuck
      h.store.settings.set = set;
      await expect(t.complete(req())).resolves.toBeTruthy();
      expect(sent).toBe(1);
    });

    it("a person's own request goes even when nothing can be written or read, and is still counted", async () => {
      const h = host();
      const limiter = new AiLimiter(h);
      h.store.settings.set = async () => { throw new Error("disk full"); };
      await expect(limiter.wrap(free, { task: "writing", model: "gpt-6-luna", local: false, foreground: true }).complete(req())).resolves.toBeTruthy();
      expect((await limiter.report()).today.requests).toBe(1);
      const unreadable = new AiLimiter(h);
      h.store.settings.get = async () => { throw new Error("disk gone"); };
      await expect(unreadable.wrap(free, { task: "writing", model: "gpt-6-luna", local: false, foreground: true }).complete(req())).resolves.toBeTruthy();
      await expect(unreadable.wrap(free, { task: "summary", model: "gpt-6-luna", local: false, foreground: false }).complete(req())).rejects.toMatchObject({ kind: "unavailable" });
    });

    it("rechecks after waiting for a local slot: what got ahead of it used the last request", async () => {
      const h = host();
      await h.store.settings.set("ai:usage", { [dayKey(h.clock.now)]: { summary: { requests: DAILY_GUARD.requests - 2, inputTokens: 0, outputTokens: 0, usd: 0 } } });
      const limiter = new AiLimiter(h);
      let release!: () => void;
      const hold = new Promise<void>((r) => (release = r));
      const slow: ModelTransport = { complete: async () => (await hold, { text: "", stop: "end" }) };
      // holds the local model, and takes 299 of 300
      const holding = limiter.wrap(slow, { task: "summary", model: "m", local: true, foreground: false }).complete(req());
      await vi.waitFor(async () => expect((await limiter.report()).today.requests).toBe(DAILY_GUARD.requests - 1));
      let sent = 0;
      const waiting = limiter.wrap({ complete: async () => (sent++, await usage.complete()) }, { task: "summary", model: "m", local: true, foreground: false }).complete(req());
      await new Promise((r) => setTimeout(r));
      // a cloud request takes the last one while the other waits
      await limiter.wrap(free, { task: "summary", model: "gpt-6-luna", local: false, foreground: false }).complete(req());
      release();
      await holding;
      await expect(waiting).rejects.toBeInstanceOf(DailyLimitError);
      expect(sent).toBe(0);
    });

    it("rechecks after waiting for a slot in the minute: the ceiling can move meanwhile", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        const h = host(10);
        const limiter = new AiLimiter(h);
        let sent = 0;
        const t = limiter.wrap({ complete: async () => (sent++, await usage.complete()) }, { task: "summary", model: "gpt-6-luna", local: false, foreground: false });
        for (let i = 0; i < 20; i++) await t.complete(req());
        const waiting = t.complete(req());
        const caught = waiting.catch((e: unknown) => e);
        await vi.advanceTimersByTimeAsync(10);
        expect(sent).toBe(20);
        h.limit = 0.0000001;
        h.clock.now += 61_000;
        await vi.advanceTimersByTimeAsync(61_000);
        await expect(caught).resolves.toBeInstanceOf(MonthlyLimitError);
        expect(sent).toBe(20);
      } finally {
        vi.useRealTimers();
      }
    });

    it("a request cancelled while it waited isn't charged", async () => {
      const limiter = new AiLimiter(host());
      let finish!: () => void;
      const holding = limiter.wrap({ complete: async () => (await new Promise<void>((r) => (finish = r)), { text: "", stop: "end" }) }, { task: "summary", model: "m", local: true, foreground: false }).complete(req());
      await vi.waitFor(() => expect(finish).toBeTruthy());
      const before = (await limiter.report()).today.requests;
      const controller = new AbortController();
      const cancelled = limiter.wrap(free, { task: "summary", model: "m", local: true, foreground: false }).complete(req(controller.signal));
      await new Promise((r) => setTimeout(r));
      controller.abort();
      await expect(cancelled).rejects.toBeTruthy();
      expect((await limiter.report()).today.requests).toBe(before);
      finish();
      await holding;
    });
  });
});
