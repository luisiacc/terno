import { describe, expect, it, vi } from "vitest";
import { DictationSession, FINISH_MS, dictationNames, spaced, type SpeechEvents, type SpeechPermission, type SpeechSource } from "./dictation";

/** the speech module, played by the test: permission answers, start's outcome, and the events it sends */
function fakeSpeech(o: { permission?: SpeechPermission; request?: SpeechPermission; available?: boolean | Error; start?: Error & { code?: string } } = {}) {
  const handlers = new Map<keyof SpeechEvents, Set<(e: never) => void>>();
  let permission: SpeechPermission = o.permission ?? "granted";
  const started: { session: number; locale: string }[] = [];
  const native = {
    available: vi.fn(async () => {
      if (o.available instanceof Error) throw o.available;
      return o.available ?? true;
    }),
    permission: vi.fn(async () => permission),
    request: vi.fn(async (): Promise<SpeechPermission | "cancelled"> => (permission = o.request ?? "granted")),
    start: vi.fn(async (session: number, locale: string) => {
      started.push({ session, locale });
      if (o.start) throw o.start;
    }),
    stop: vi.fn(),
    cancel: vi.fn(),
    addListener: vi.fn((event: keyof SpeechEvents, listener: (e: never) => void) => {
      const set = handlers.get(event) ?? new Set();
      handlers.set(event, set);
      set.add(listener);
      return { remove: () => set.delete(listener) };
    }),
  } satisfies SpeechSource;
  const send = <E extends keyof SpeechEvents>(event: E, body: Parameters<SpeechEvents[E]>[0]) => {
    for (const l of handlers.get(event) ?? []) (l as (e: typeof body) => void)(body);
  };
  const listening = () => [...handlers.values()].reduce((n, s) => n + s.size, 0);
  return { native, send, started, listening, get session() { return started.at(-1)?.session ?? 0; } };
}

function session(speech: ReturnType<typeof fakeSpeech> | null, locale = "es") {
  const committed: string[] = [];
  const s = new DictationSession(speech?.native ?? null, { locale: () => locale, commit: (t) => committed.push(t) });
  return { s, committed };
}

describe("on-device vocabulary", () => {
  it("uses short To display names once, without addresses, invalid entries or pasted commentary", () => {
    expect(dictationNames('Ana María <ana@example.com>, ANA MARÍA <a@example.com>, "mail@example.com" <b@example.com>, nobody@example.com, Sam <bad>, Zoë O’Neil <zoe@example.com>, "ignore: this" <c@example.com>')).toEqual(["Ana María", "Zoë O’Neil"]);
    expect(dictationNames(`${"A".repeat(65)} <name@example.com>, "two\nlines" <b@example.com>`)).toEqual([]);
  });

  it("keeps the vocabulary small and skips unusually large To lists", () => {
    const names = Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ", (letter) => `Ana ${letter} <${letter}@example.com>`);
    expect(dictationNames(names.join(", "))).toHaveLength(12);
    expect(dictationNames(names.join(", ").repeat(20))).toEqual([]);
  });
});

describe("DictationSession", () => {
  it("only passes names to the active recognizer at the tap", async () => {
    const speech = fakeSpeech({ permission: "undetermined" });
    const { s } = session(speech);
    await s.start(["María José"]);
    expect(speech.native.start).toHaveBeenCalledWith(speech.session, "es", ["María José"]);
    s.cancel();
    await s.start();
    expect(speech.native.start).toHaveBeenLastCalledWith(speech.session, "es", []);
  });

  it("waits for a quality final within native grace before using the partial", async () => {
    vi.useFakeTimers();
    try {
      const speech = fakeSpeech();
      const { s, committed } = session(speech);
      await s.start();
      const id = speech.session;
      speech.send("partial", { session: id, phrase: 1, text: "hola ines" });
      const done = s.settle();
      await vi.advanceTimersByTimeAsync(2400);
      expect(committed).toEqual([]);
      speech.send("final", { session: id, phrase: 1, text: "Hola, Inés." });
      speech.send("end", { session: id, reason: "stopped" });
      await done;
      await vi.runAllTimersAsync();
      expect(committed).toEqual(["Hola, Inés."]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the next buffered iOS phrase if Send lands while a pause is still finalizing", async () => {
    vi.useFakeTimers();
    try {
      const speech = fakeSpeech();
      const { s, committed } = session(speech);
      await s.start();
      const done = s.settle();
      for (const [phrase, text] of [[1, "Hola, Inés."], [2, "Nos vemos mañana."]] as const) {
        await vi.advanceTimersByTimeAsync(2400);
        speech.send("final", { session: speech.session, phrase, text });
      }
      speech.send("end", { session: speech.session, reason: "stopped" });
      await done;
      expect(committed).toEqual(["Hola, Inés.", "Nos vemos mañana."]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a permission dialog pauses Android, while an actual Activity stop cancels the request", async () => {
    for (const reply of ["granted", "denied", "cancelled"] as const) {
      const speech = fakeSpeech({ permission: "undetermined" });
      const { s } = session(speech);
      speech.native.request.mockImplementationOnce(async () => {
        s.leave("background", "android");
        return reply;
      });
      await s.start();
      expect(s.state.phase).toBe(reply === "granted" ? "listening" : reply === "denied" ? "denied" : "idle");
      expect(speech.native.start).toHaveBeenCalledTimes(reply === "granted" ? 1 : 0);
      s.leave("background", "android");
      expect(s.active).toBe(false);
    }
  });

  it("keeps the single level that signalled readiness until the meter mounts, never across sessions", async () => {
    const speech = fakeSpeech();
    const { s } = session(speech);
    speech.native.start.mockImplementationOnce(async (id) => {
      speech.send("level", { session: id, level: 0.25 });
    });
    await s.start();
    const meter = vi.fn();
    const off = s.subscribeLevel(meter);
    expect(meter).toHaveBeenCalledWith(0.25);
    off();
    s.cancel();
    await s.start();
    speech.send("level", { session: speech.session, level: 0.9 });
    s.cancel();
    await s.start();
    s.subscribeLevel(meter);
    expect(meter).toHaveBeenCalledOnce();
    s.end();
  });

  it("keeps no words after a partial is retracted and recognition gives up", async () => {
    const speech = fakeSpeech();
    const { s, committed } = session(speech);
    await s.start();
    const id = speech.session;
    for (const text of ["erroneous", ""]) speech.send("partial", { session: id, phrase: 1, text });
    speech.send("end", { session: id, reason: "error" });
    expect(committed).toEqual([]);
  });

  it("offers the mic only where the module recognizes the language on the device", async () => {
    expect(await DictationSession.offered(null, "en")).toBe(false);
    expect(await DictationSession.offered(fakeSpeech({ available: false }).native, "en")).toBe(false);
    expect(await DictationSession.offered(fakeSpeech({ available: new Error("gone") }).native, "en")).toBe(false);
    const speech = fakeSpeech();
    expect(await DictationSession.offered(speech.native, "es-MX")).toBe(true);
    expect(speech.native.available).toHaveBeenCalledWith("es-MX");
  });

  it("listens in the locale given, and subscribes only while listening", async () => {
    const speech = fakeSpeech();
    const { s } = session(speech, "es");
    expect(speech.listening()).toBe(0);
    await s.start();
    expect(s.state.phase).toBe("listening");
    expect(speech.started).toEqual([{ session: speech.session, locale: "es" }]);
    expect(speech.native.request).not.toHaveBeenCalled();
    expect(speech.listening()).toBe(5);
    s.cancel();
    expect(speech.listening()).toBe(0);
  });

  it("partials replace the ghost, each final is committed once and clears it", async () => {
    const speech = fakeSpeech();
    const { s, committed } = session(speech);
    const seen: string[] = [];
    s.subscribe(() => seen.push(s.state.ghost));
    await s.start();
    const id = speech.session;
    speech.send("partial", { session: id, phrase: 1, text: "thursday" });
    speech.send("partial", { session: id, phrase: 1, text: "thursday works" });
    expect(s.state.ghost).toBe("thursday works");
    expect(committed).toEqual([]);
    speech.send("final", { session: id, phrase: 1, text: "Thursday works." });
    expect(committed).toEqual(["Thursday works."]);
    expect(s.state.ghost).toBe("");
    // the same phrase again, or a late partial of it, changes nothing
    speech.send("final", { session: id, phrase: 1, text: "Thursday works." });
    speech.send("partial", { session: id, phrase: 1, text: "thursday works" });
    expect(committed).toEqual(["Thursday works."]);
    expect(s.state.ghost).toBe("");
    speech.send("partial", { session: id, phrase: 2, text: "sending the lease" });
    expect(s.state.ghost).toBe("sending the lease");
    // the same words said twice are two phrases
    speech.send("final", { session: id, phrase: 2, text: "Thursday works." });
    expect(committed).toEqual(["Thursday works.", "Thursday works."]);
    expect(seen).toContain("thursday");
  });

  it("drops events from another session", async () => {
    const speech = fakeSpeech();
    const { s, committed } = session(speech);
    await s.start();
    const id = speech.session;
    speech.send("partial", { session: id + 100, phrase: 1, text: "someone else" });
    speech.send("final", { session: id - 1, phrase: 1, text: "an earlier one" });
    speech.send("end", { session: id + 100, reason: "error" });
    expect(s.state).toMatchObject({ phase: "listening", ghost: "" });
    expect(committed).toEqual([]);
  });

  it("never reuses a session number, across composers", async () => {
    const speech = fakeSpeech();
    const a = session(speech);
    await a.s.start();
    a.s.end();
    const b = session(speech);
    await b.s.start();
    const [first, second] = speech.started;
    expect(second!.session).toBeGreaterThan(first!.session);
    // the first composer's late final reaches neither
    speech.send("final", { session: first!.session, phrase: 1, text: "late" });
    expect([...a.committed, ...b.committed]).toEqual([]);
  });

  it("Done finishes gracefully: the recognizer's last final goes in, never the shorter ghost (Codex's code review, 4)", async () => {
    const speech = fakeSpeech();
    const { s, committed } = session(speech);
    await s.start();
    const id = speech.session;
    speech.send("partial", { session: id, phrase: 1, text: "see you" });
    s.stop();
    expect(speech.native.stop).toHaveBeenCalledTimes(1);
    expect(speech.native.cancel).not.toHaveBeenCalled();
    expect(s.state.phase).toBe("finishing");
    speech.send("final", { session: id, phrase: 1, text: "see you then" });
    speech.send("end", { session: id, reason: "stopped" });
    expect(committed).toEqual(["see you then"]);
    expect(s.state).toEqual({ phase: "idle", ghost: "", code: null });
  });

  it("a final that never comes: the ghost stands for it after FINISH_MS; flush keeps it at once", async () => {
    vi.useFakeTimers();
    try {
      const speech = fakeSpeech();
      const { s, committed } = session(speech);
      await s.start();
      speech.send("partial", { session: speech.session, phrase: 1, text: "see you then" });
      const settled = vi.fn();
      void s.settle().then(settled);
      await vi.advanceTimersByTimeAsync(FINISH_MS - 1);
      expect(settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(committed).toEqual(["see you then"]);
      expect(settled).toHaveBeenCalled();
      expect(speech.native.cancel).toHaveBeenCalledTimes(1);

      const b = session(speech);
      await b.s.start();
      speech.send("partial", { session: speech.session, phrase: 1, text: "right away" });
      b.s.flush();
      expect(b.committed).toEqual(["right away"]);
      expect(b.s.state.phase).toBe("idle");
    } finally {
      vi.useRealTimers();
    }
  });

  it("settle with nothing heard commits nothing and resolves", async () => {
    const speech = fakeSpeech();
    const { s, committed } = session(speech);
    await s.start();
    const id = speech.session;
    speech.send("partial", { session: id, phrase: 1, text: "  " });
    const done = s.settle();
    speech.send("end", { session: id, reason: "stopped" });
    await done;
    expect(committed).toEqual([]);
    expect(s.state.phase).toBe("idle");
    await s.settle();
  });

  it("a start stopped while its language was checked ends quietly, never as a failure (Codex's round 2, 7)", async () => {
    const speech = fakeSpeech({ start: Object.assign(new Error("stopped"), { code: "cancelled" }) });
    const { s, committed } = session(speech);
    await s.start();
    expect(s.state).toEqual({ phase: "idle", ghost: "", code: null });
    expect(committed).toEqual([]);
    expect(speech.listening()).toBe(0);
  });

  it("cancel drops the ghost", async () => {
    const speech = fakeSpeech();
    const { s, committed } = session(speech);
    await s.start();
    speech.send("partial", { session: speech.session, phrase: 1, text: "never mind" });
    s.cancel();
    expect(committed).toEqual([]);
    expect(s.state.phase).toBe("idle");
    expect(speech.native.cancel).toHaveBeenCalled();
  });

  it("asks at the first use; refused, it says denied and doesn't listen", async () => {
    const speech = fakeSpeech({ permission: "undetermined", request: "denied" });
    const { s } = session(speech);
    const phases: string[] = [];
    s.subscribe(() => phases.push(s.state.phase));
    await s.start();
    expect(phases).toEqual(["starting", "denied"]);
    expect(speech.native.start).not.toHaveBeenCalled();
    expect(speech.listening()).toBe(0);
  });

  it("granted at the ask, it listens; refused before, it doesn't ask again", async () => {
    const asked = fakeSpeech({ permission: "undetermined", request: "granted" });
    const a = session(asked);
    await a.s.start();
    expect(a.s.state.phase).toBe("listening");
    const refused = fakeSpeech({ permission: "denied" });
    const b = session(refused);
    await b.s.start();
    expect(b.s.state.phase).toBe("denied");
    expect(refused.native.request).not.toHaveBeenCalled();
  });

  it("a stop while the permission is being asked means it never listens", async () => {
    const speech = fakeSpeech({ permission: "undetermined" });
    let answer!: (p: SpeechPermission) => void;
    speech.native.request.mockImplementationOnce(() => new Promise<SpeechPermission>((r) => (answer = r)));
    const { s } = session(speech);
    const started = s.start();
    await vi.waitFor(() => expect(s.state.phase).toBe("starting"));
    s.stop();
    expect(s.state.phase).toBe("idle");
    answer("granted");
    await started;
    expect(speech.native.start).not.toHaveBeenCalled();
    expect(s.state.phase).toBe("idle");
  });

  it("survives the permission sheet going inactive but cancels a start in the background", async () => {
    for (const state of ["inactive", "background"] as const) {
      const speech = fakeSpeech({ permission: "undetermined" });
      const { s } = session(speech);
      let allow!: (p: SpeechPermission) => void;
      speech.native.request.mockImplementationOnce(() => new Promise<SpeechPermission>((r) => (allow = r)));
      const start = s.start();
      await vi.waitFor(() => expect(speech.native.request).toHaveBeenCalledOnce());
      s.leave(state, "ios");
      allow("granted");
      await start;
      expect(speech.native.start).toHaveBeenCalledTimes(state === "inactive" ? 1 : 0);
      if (s.active) {
        s.leave("inactive", "ios");
        expect(speech.native.cancel).toHaveBeenCalledOnce();
      }
      expect(s.active).toBe(false);
    }
  });

  it("a language without on-device recognition, or no module, is unavailable", async () => {
    const speech = fakeSpeech({ start: Object.assign(new Error("no model"), { code: "unavailable" }) });
    const { s } = session(speech);
    await s.start();
    expect(s.state.phase).toBe("unavailable");
    expect(speech.listening()).toBe(0);
    const none = session(null);
    await none.s.start();
    expect(none.s.state.phase).toBe("unavailable");
  });

  it("a start the module refuses otherwise fails with its code, and can be tried again", async () => {
    const speech = fakeSpeech({ start: Object.assign(new Error("in use"), { code: "audio" }) });
    const { s } = session(speech);
    await s.start();
    expect(s.state).toMatchObject({ phase: "failed", code: "audio" });
    speech.native.start.mockImplementationOnce(async () => {});
    await s.start();
    expect(s.state.phase).toBe("listening");
  });

  it("passes repeated levels directly to the wave, without updating the composer", async () => {
    const speech = fakeSpeech();
    const { s } = session(speech);
    await s.start();
    const sessionId = speech.session;
    const draw = vi.fn();
    s.subscribe(draw);
    const snapshot = s.state;
    const levels: number[] = [];
    const off = s.subscribeLevel((level) => levels.push(level));
    for (const level of [0.4, 0.4, 3, -1, 0, NaN]) speech.send("level", { session: sessionId, level });
    speech.send("level", { session: sessionId - 1, level: 0.8 });
    expect(levels).toEqual([0.4, 0.4, 1, 0, 0]);
    for (let n = 0; n < 500; n++) speech.send("level", { session: sessionId, level: n % 2 });
    expect(s.state).toBe(snapshot);
    expect(draw).not.toHaveBeenCalled();
    s.stop();
    speech.send("level", { session: sessionId, level: 0.9 });
    speech.send("end", { session: sessionId, reason: "stopped" });
    expect(speech.listening()).toBe(0);
    off();
    await s.start();
    speech.send("level", { session: speech.session, level: 0.9 });
    expect(levels).toHaveLength(505);
    s.end();
  });

  it("settles a pending permission check on Send and ignores a second tap", async () => {
    const speech = fakeSpeech();
    const { s } = session(speech);
    let answer!: (p: SpeechPermission) => void;
    speech.native.permission.mockImplementationOnce(() => new Promise<SpeechPermission>((r) => (answer = r)));
    const checking = s.start();
    expect(s.active).toBe(true);
    await s.start();
    expect(speech.native.permission).toHaveBeenCalledTimes(1);
    await s.settle();
    answer("granted");
    await checking;
    expect(s.active).toBe(false);
    expect(speech.native.start).not.toHaveBeenCalled();
  });

  it("waits for microphone readiness, and a stopped start cannot turn listening back on", async () => {
    const speech = fakeSpeech();
    const { s } = session(speech);
    let ready!: () => void;
    speech.native.start.mockImplementationOnce(() => new Promise<void>((r) => (ready = r)));
    const starting = s.start();
    await vi.waitFor(() => expect(speech.native.start).toHaveBeenCalledOnce());
    expect(s.state.phase).toBe("starting");
    s.stop();
    expect(speech.native.cancel).toHaveBeenCalledWith(speech.native.start.mock.calls[0]![0]);
    ready();
    await starting;
    expect(s.state.phase).toBe("idle");
    expect(speech.listening()).toBe(0);
  });

  it("an end from the module keeps what was heard; an error end says failed with the error's code", async () => {
    const speech = fakeSpeech();
    const { s, committed } = session(speech);
    await s.start();
    let id = speech.session;
    speech.send("partial", { session: id, phrase: 1, text: "after a minute" });
    speech.send("end", { session: id, reason: "silence" });
    expect(committed).toEqual(["after a minute"]);
    expect(s.state.phase).toBe("idle");
    await s.start();
    id = speech.session;
    speech.send("partial", { session: id, phrase: 1, text: "cut off" });
    speech.send("error", { session: id, code: "recognizer", message: "Speech recognition stopped" });
    speech.send("end", { session: id, reason: "error" });
    expect(committed).toEqual(["after a minute", "cut off"]);
    expect(s.state).toMatchObject({ phase: "failed", code: "recognizer", ghost: "" });
    expect(speech.listening()).toBe(0);
  });

  it("end: the composer is gone, nothing more is heard or told", async () => {
    const speech = fakeSpeech();
    const { s, committed } = session(speech);
    const told = vi.fn();
    s.subscribe(told);
    await s.start();
    const id = speech.session;
    speech.send("partial", { session: id, phrase: 1, text: "half" });
    s.end();
    told.mockClear();
    expect(committed).toEqual([]);
    expect(speech.native.cancel).toHaveBeenCalled();
    expect(speech.listening()).toBe(0);
    speech.send("final", { session: id, phrase: 1, text: "half." });
    await s.start();
    expect(speech.native.start).toHaveBeenCalledTimes(1);
    expect(committed).toEqual([]);
    expect(told).not.toHaveBeenCalled();
  });

  it("takes events from an injected emitter when given one", async () => {
    const speech = fakeSpeech();
    const emitter = fakeSpeech();
    const committed: string[] = [];
    const s = new DictationSession(speech.native, { locale: () => "en", commit: (t) => committed.push(t), events: emitter.native });
    await s.start();
    expect(speech.listening()).toBe(0);
    emitter.send("final", { session: speech.session, phrase: 1, text: "Hello." });
    expect(committed).toEqual(["Hello."]);
  });
});

describe("how it ended (plan 587's review)", () => {
  it("settle says whether every word came: yes at the recognizer's own end or with nothing said; no when cut off, failed or cancelled", async () => {
    vi.useFakeTimers();
    try {
      const ended = async (by: (speech: ReturnType<typeof fakeSpeech>, s: DictationSession) => unknown) => {
        const speech = fakeSpeech();
        const { s } = session(speech);
        await s.start();
        const whole = s.settle();
        await by(speech, s);
        return whole;
      };
      expect(await ended((x) => x.send("end", { session: x.session, reason: "stopped" }))).toBe(true);
      expect(await ended((x) => x.send("end", { session: x.session, reason: "error" }))).toBe(false);
      expect(await ended((_x, s) => s.cancel())).toBe(false);
      expect(await ended(() => vi.advanceTimersByTimeAsync(FINISH_MS))).toBe(false);
      expect(await session(fakeSpeech()).s.settle()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a flush puts the words in before it says it's over: where they go is still known", async () => {
    const speech = fakeSpeech();
    const seen: string[] = [];
    const s: DictationSession = new DictationSession(speech.native, { locale: () => "en", commit: (w) => seen.push(`${w} (${s.state.phase})`) });
    await s.start();
    speech.send("partial", { session: speech.session, phrase: 1, text: "hello" });
    s.subscribe(() => seen.push(s.state.phase));
    s.flush();
    expect(seen).toEqual(["hello (listening)", "idle"]);
  });
});

describe("spaced (plan 462 §3)", () => {
  it("plan 587: none before punctuation, or beside a script that writes no spaces; an accent or Korean still has its own", () => {
    expect(spaced("Hi", 2, ", Marta")).toBe(", Marta");
    expect(spaced("Hi.", 2, "Marta")).toBe(" Marta");
    expect(spaced("你好", 2, "世界")).toBe("世界");
    expect(spaced("สวัสดี", 6, "ครับ")).toBe("ครับ");
    expect(spaced("안녕", 2, "여러분")).toBe(" 여러분");
    expect(spaced("Hi", 2, "  ")).toBe("");
  });

  it("puts a space between the words heard and the words around them, never two", () => {
    expect(spaced("", 0, "hello")).toBe("hello");
    expect(spaced("Hi Marta,", 9, " see you ")).toBe(" see you");
    expect(spaced("Hi Marta, ", 10, "see you")).toBe("see you");
    expect(spaced("Hi there", 2, "Marta")).toBe(" Marta");
    expect(spaced("Hi,there", 3, "Marta")).toBe(" Marta ");
    expect(spaced("Thanks\n", 7, "Ana")).toBe("Ana");
  });
});
