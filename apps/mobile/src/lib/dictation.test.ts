import { describe, expect, it, vi } from "vitest";
import type { SpeechEvents, SpeechPermission, TernoSpeechNative } from "../../modules/terno-speech";
import { DictationSession, FINISH_MS, dictationNames, spaced } from "./dictation";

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
    request: vi.fn(async () => (permission = o.request ?? "granted")),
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
  } satisfies TernoSpeechNative;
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
    expect(s.state).toEqual({ phase: "idle", ghost: "", level: 0, code: null });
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
    expect(s.state).toEqual({ phase: "idle", ghost: "", level: 0, code: null });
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
    expect(phases).toEqual(["asking", "denied"]);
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
    await vi.waitFor(() => expect(s.state.phase).toBe("asking"));
    s.stop();
    expect(s.state.phase).toBe("idle");
    answer("granted");
    await started;
    expect(speech.native.start).not.toHaveBeenCalled();
    expect(s.state.phase).toBe("idle");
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

  it("the level follows the voice, held to 0…1, and goes back to 0 at the end", async () => {
    const speech = fakeSpeech();
    const { s } = session(speech);
    await s.start();
    speech.send("level", { session: speech.session, level: 0.4 });
    expect(s.state.level).toBe(0.4);
    speech.send("level", { session: speech.session, level: 3 });
    expect(s.state.level).toBe(1);
    speech.send("end", { session: speech.session, reason: "silence" });
    expect(s.state).toEqual({ phase: "idle", ghost: "", level: 0, code: null });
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

describe("spaced (plan 462 §3)", () => {
  it("puts a space between the words heard and the words around them, never two", () => {
    expect(spaced("", 0, "hello")).toBe("hello");
    expect(spaced("Hi Marta,", 9, " see you ")).toBe(" see you");
    expect(spaced("Hi Marta, ", 10, "see you")).toBe("see you");
    expect(spaced("Hi there", 2, "Marta")).toBe(" Marta");
    expect(spaced("Hi,there", 3, "Marta")).toBe(" Marta ");
    expect(spaced("Thanks\n", 7, "Ana")).toBe("Ana");
  });
});
