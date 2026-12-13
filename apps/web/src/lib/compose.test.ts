/**
 * Sending a draft: one send per draft at a time, whatever remounts or
 * double-submits in between; nothing can be edited under a send in flight.
 */
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => ({ autoSave: true, calls: [] as { method: string; params: Record<string, unknown>; resolve(v: unknown): void; reject(e: unknown): void }[] }));
vi.mock("~/rpc/connection", () => ({
  client: { call: (method: string, params: Record<string, unknown>) => new Promise((resolve, reject) => {
    rpc.calls.push({ method, params, resolve, reject });
    if (method === "drafts.save" && rpc.autoSave) resolve({ ...params, id: params.id ?? 42, generation: params.generation ?? "identity", revision: Number(params.baseRevision ?? 0) + 1 });
  }) },
}));
vi.mock("~/state/threads", () => ({ invalidateThreads: vi.fn(), loadThread: vi.fn() }));
const sound = vi.hoisted(() => ({ play: vi.fn(), prime: vi.fn() }));
vi.mock("./sounds", () => ({ playSendSound: sound.play, primeSendSound: sound.prime }));

const { bodyParts, sendDraft } = await import("./compose");
const { createDraft, discardDraft, editDraft, markDraftMissing, useDrafts } = await import("./drafts");
const { newFields } = await import("./compose-fields");
const { useSnack } = await import("./snack");
const { getApp, setApp } = await import("~/state/app");

const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(async () => {
  (await import("./send-problem")).useEmptySend.setState({ key: null });
  setApp({ accounts: [{ id: 1, email: "me@example.test" } as import("@terno/core").Account] });
  rpc.calls.length = 0; rpc.autoSave = true;
  sound.play.mockClear(); sound.prime.mockClear();
  useDrafts.setState({ drafts: {} });
});

describe("sending a draft", () => {
  it("plan 446 (ask446-r01): a time the sentence asked for is what Send schedules; after Send now forgot it, or once it's gone by, Send sends", async () => {
    const { askSendAt, forgetSendAt, useSendAtAsked } = await import("./send-at-asked");
    const at = Date.now() + 3_600_000;
    const asked = createDraft({ ...newFields(1), toText: "ana@example.com", bodyText: "Thanks for the tour." });
    askSendAt(asked, { at, exact: true });
    const first = sendDraft(asked); await tick();
    expect(rpc.calls.filter((c) => c.method === "compose.send")).toHaveLength(0);
    const scheduled = rpc.calls.find((c) => c.method === "compose.schedule")!;
    expect(scheduled.params).toMatchObject({ sendAt: at });
    scheduled.resolve({ id: 7, sendAt: at });
    expect(await first).toBe(true);
    // scheduled: the time asked is spent
    expect(useSendAtAsked.getState().byKey[asked]).toBeUndefined();
    // Send now forgot it; gone by; only a guess (the weekend's Saturday: offered in Send later, never Send's, Codex review)
    for (const [key, when] of [["now", at], ["past", Date.now() - 1000], ["guess", at]] as const) {
      rpc.calls.length = 0;
      const draft = createDraft({ ...newFields(1), toText: "ana@example.com", bodyText: "Thanks for the tour." });
      askSendAt(draft, { at: when, exact: key !== "guess" });
      if (key === "now") forgetSendAt(draft);
      const sent = sendDraft(draft); await tick();
      expect(rpc.calls.filter((c) => c.method === "compose.schedule")).toHaveLength(0);
      rpc.calls.find((c) => c.method === "compose.send")!.resolve({ opId: "o", threadId: 1 });
      expect(await sent).toBe(true);
    }
  });

  it("plan 446 (Codex review): a reply's asked time keeps Don't send if they reply, as the picker's row would", async () => {
    const { askSendAt } = await import("./send-at-asked");
    const { useUnlessReply } = await import("./send-later");
    const at = Date.now() + 3_600_000;
    useUnlessReply.setState({ on: true });
    try {
      for (const [threadId, held] of [[3, true], [null, false]] as const) {
        rpc.calls.length = 0;
        const reply = createDraft({ ...newFields(1), mode: "reply", inReplyToMessageId: 9, threadId, toText: "ana@example.com", bodyText: "Yes, Friday." });
        askSendAt(reply, { at, exact: true });
        const sent = sendDraft(reply); await tick();
        const scheduled = rpc.calls.find((c) => c.method === "compose.schedule")!;
        expect(scheduled.params).toMatchObject({ sendAt: at });
        // out of its conversation it can't wait for an answer (plan 435): the switch doesn't reach it
        if (held) expect(scheduled.params).toMatchObject({ unlessReply: true });
        else expect(scheduled.params).not.toHaveProperty("unlessReply");
        scheduled.resolve({ id: 7, sendAt: at });
        expect(await sent).toBe(true);
      }
    } finally {
      useUnlessReply.setState({ on: false });
    }
  });

  it("no message (nothing written, nothing attached): asks once before it goes; Send again sends (plan 158)", async () => {
    const { useEmptySend } = await import("./send-problem");
    const key = createDraft({ ...newFields(1), toText: "ana@example.com", bodyText: "  " });
    expect(await sendDraft(key, { at: 123 })).toBe(false);
    expect(useEmptySend.getState()).toMatchObject({ key, later: { at: 123 } });
    expect(rpc.calls.filter((c) => c.method !== "drafts.save")).toHaveLength(0);
    expect(useDrafts.getState().drafts[key]!.sending).toBe(false);
    // ⌘↵ answers with no time of its own: the one Send later asked for stands
    const second = sendDraft(key); await tick();
    expect(useEmptySend.getState().key).toBeNull();
    expect(rpc.calls.filter((c) => c.method === "compose.send")).toHaveLength(0);
    const scheduled = rpc.calls.find((c) => c.method === "compose.schedule")!;
    scheduled.resolve({ id: 7, sendAt: 123 });
    expect(await second).toBe(true);
    // asked from Send itself, Send again sends now
    rpc.calls.length = 0;
    const now = createDraft({ ...newFields(1), toText: "ana@example.com" });
    expect(await sendDraft(now)).toBe(false);
    const again = sendDraft(now); await tick();
    rpc.calls.find((c) => c.method === "compose.send")!.resolve({ opId: "o", threadId: 1 });
    expect(await again).toBe(true);
  });

  it("Don't send if they reply goes with a reply's time, kept through the question Send asks, and is never dropped on the way (plan 435)", async () => {
    const reply = createDraft({ ...newFields(1), mode: "reply", inReplyToMessageId: 9, threadId: 3, toText: "ana@example.com", bodyText: "  " });
    expect(await sendDraft(reply, { at: 123, unlessReply: true })).toBe(false);
    // ⌘↵ answers the empty-message question: the condition picked with the time stands
    const answered = sendDraft(reply); await tick();
    const scheduled = rpc.calls.find((c) => c.method === "compose.schedule")!;
    expect(scheduled.params).toMatchObject({ sendAt: 123, unlessReply: true, inReplyToMessageId: 9 });
    scheduled.resolve({ id: 7, sendAt: 123 });
    expect(await answered).toBe(true);
    rpc.calls.length = 0;
    // without it, nothing of it goes
    const fresh = sendDraft(createDraft({ ...newFields(1), toText: "ana@example.com", bodyText: "Hola" }), { at: 456 }); await tick();
    const plain = rpc.calls.find((c) => c.method === "compose.schedule")!;
    expect(plain.params).toMatchObject({ sendAt: 456 });
    expect(plain.params).not.toHaveProperty("unlessReply");
    plain.resolve({ id: 8, sendAt: 456 });
    expect(await fresh).toBe(true);
    rpc.calls.length = 0;
    // picked on a reply that has since lost its conversation (another From): never dropped on the way; the backend
    // says why, and the draft stays (Codex code review round 2 #1)
    const moved = createDraft({ ...newFields(1), mode: "reply", inReplyToMessageId: 9, threadId: null, toText: "ana@example.com", bodyText: "Hola" });
    const refused = sendDraft(moved, { at: 789, unlessReply: true }); await tick();
    const asked = rpc.calls.find((c) => c.method === "compose.schedule")!;
    expect(asked.params).toMatchObject({ sendAt: 789, unlessReply: true });
    asked.reject(Object.assign(new Error("Only a reply from the account its conversation is in can wait for an answer."), { code: "BAD_REQUEST" }));
    expect(await refused).toBe(false);
    expect(useDrafts.getState().drafts[moved]).toBeDefined();
  });

  it("a forward, a file or a picture is a message: no question", async () => {
    const { useEmptySend } = await import("./send-problem");
    const { emptyMessage } = await import("./drafts");
    const draft = (fields: Partial<import("./drafts").LocalDraft>) => ({ ...newFields(1), ...fields }) as import("./drafts").LocalDraft;
    expect(emptyMessage(draft({}))).toBe(true);
    expect(emptyMessage(draft({ mode: "reply" }))).toBe(true);
    expect(emptyMessage(draft({ mode: "forward" }))).toBe(false);
    expect(emptyMessage(draft({ bodyHtml: '<p><img src="cid:x"></p>' }))).toBe(false);
    expect(emptyMessage(draft({ attachments: [{ id: 1 } as never] }))).toBe(false);
    const key = createDraft({ ...newFields(1), toText: "ana@example.com", bodyText: "Hola" });
    const sending = sendDraft(key); await tick();
    expect(useEmptySend.getState().key).toBeNull();
    rpc.calls.find((c) => c.method === "compose.send")!.resolve({ opId: "o", threadId: 1 });
    expect(await sending).toBe(true);
  });

  it("unresolved recovery refuses Send before locking and preserves editable work", async () => {
    const key = createDraft({ ...newFields(1), toText: "ana@example.com", bodyText: "keep" });
    markDraftMissing(key);
    const sending = sendDraft(key);
    expect(useDrafts.getState().drafts[key]!.sending).toBe(false);
    editDraft(key, { bodyText: "still editable" });
    expect(await sending).toBe(false);
    expect(rpc.calls).toHaveLength(0);
    expect(useDrafts.getState().drafts[key]!.bodyText).toBe("still editable");
  });

  it("a pending save returning null stops the Send waiting for it", async () => {
    rpc.autoSave = false;
    vi.useFakeTimers();
    try {
      const key = createDraft({ ...newFields(1), toText: "ana@example.com", bodyText: "keep" });
      editDraft(key, {}); await vi.advanceTimersByTimeAsync(800);
      const sending = sendDraft(key);
      rpc.calls.find((c) => c.method === "drafts.save")!.resolve(null);
      expect(await sending).toBe(false);
      expect(rpc.calls.filter((c) => c.method === "compose.send")).toHaveLength(0);
      expect(useDrafts.getState().drafts[key]).toMatchObject({ recovery: { state: "missing" }, sending: false, bodyText: "keep" });
    } finally { vi.useRealTimers(); }
  });

  it.each(["draftMissing", "draftRevision"])("clean externally changed target reports typed %s without submission retry", async (reason) => {
    const key = createDraft({ ...newFields(1), toText: "ana@example.com", bodyText: "keep" });
    useDrafts.setState((s) => ({ drafts: { ...s.drafts, [key]: { ...s.drafts[key]!, id: 42, generation: "identity", revision: 1, status: "saved" } } }));
    const sending = sendDraft(key); await tick();
    rpc.calls.find((c) => c.method === "compose.send")!.reject({ code: "STALE", details: { reason } });
    expect(await sending).toBe(false);
    expect(useDrafts.getState().drafts[key]!.recovery?.state).toBe(reason === "draftMissing" ? "missing" : undefined);
    expect(useDrafts.getState().drafts[key]!.sending).toBe(false);
    expect(rpc.calls.filter((c) => c.method === "compose.send")).toHaveLength(1);
  });

  it("a second send while the first is in flight gets the same outcome; one compose.send goes out", async () => {
    const key = createDraft({ ...newFields(1), toText: "Ana <ana@example.com>", bodyText: "Hola" });
    const first = sendDraft(key);
    await tick();
    const second = sendDraft(key);
    await tick();
    expect(rpc.calls.filter((c) => c.method === "compose.send")).toHaveLength(1);
    // meanwhile: no edit lands, and the draft can't be discarded
    editDraft(key, { bodyText: "cambiado" });
    expect(useDrafts.getState().drafts[key]!.bodyText).toBe("Hola");
    expect(await discardDraft(key)).toBeUndefined();
    rpc.calls.find((c) => c.method === "compose.send")!.resolve({ opId: "o", threadId: 1 });
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(useDrafts.getState().drafts[key]).toBeUndefined();
  });

  it("a failed send releases the draft for editing and another try", async () => {
    const key = createDraft({ ...newFields(1), toText: "ana@example.com", bodyText: "Hola" });
    const p = sendDraft(key);
    await tick();
    rpc.calls.find((c) => c.method === "compose.send")!.reject(new Error("sin conexión"));
    expect(await p).toBe(false);
    editDraft(key, { bodyText: "Hola otra vez" });
    expect(useDrafts.getState().drafts[key]!).toMatchObject({ bodyText: "Hola otra vez", sending: false });
  });

  it("a send that fails (validation or the backend) leaves autosave running: what was written still gets saved", async () => {
    vi.useFakeTimers();
    try {
      // nobody to send to: refused, but the text typed just before must still be saved
      const key = createDraft({ ...newFields(1), bodyText: "" });
      editDraft(key, { bodyText: "Texto sin destinatario" });
      expect(await sendDraft(key)).toBe(false);
      await vi.advanceTimersByTimeAsync(1000);
      expect(rpc.calls.filter((c) => c.method === "drafts.save")).toHaveLength(1);
      rpc.calls.length = 0;
      // the backend refuses: same
      const k2 = createDraft({ ...newFields(1), toText: "ana@example.com" });
      editDraft(k2, { bodyText: "Otro" });
      const p = sendDraft(k2);
      await vi.advanceTimersByTimeAsync(0);
      rpc.calls.find((c) => c.method === "compose.send")!.reject(new Error("sin conexión"));
      expect(await p).toBe(false);
      await vi.advanceTimersByTimeAsync(1000);
      expect(rpc.calls.filter((c) => c.method === "drafts.save")).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("what sending says", () => {
  afterEach(() => setLocale("en", en));

  it("refused, failed and sent, in the active language", async () => {
    const refused = createDraft({ ...newFields(1), toText: "ana@" });
    expect(await sendDraft(refused)).toBe(false);
    // it says which entry isn't an address (plan 34), and when nobody is there at all
    expect(useSnack.getState().current?.message).toBe("“ana@” isn’t an email address. Fix or remove it, then send.");
    expect(await sendDraft(createDraft({ ...newFields(1), toText: "" }))).toBe(false);
    expect(useSnack.getState().current?.message).toBe("Add a recipient to send");

    const failing = createDraft({ ...newFields(1), toText: "ana@example.com", bodyText: "Hola" });
    const p = sendDraft(failing);
    await tick();
    rpc.calls.find((c) => c.method === "compose.send")!.reject(new Error("offline"));
    await p;
    expect(useSnack.getState().current?.message).toBe("Couldn’t send: offline");

    rpc.calls.length = 0;
    setLocale("es", es);
    const sent = createDraft({ ...newFields(1), toText: "ana@example.com", bodyText: "Hola" });
    const q = sendDraft(sent);
    await tick();
    rpc.calls.find((c) => c.method === "compose.send")!.resolve({ opId: "o", threadId: 1 });
    await q;
    expect(useSnack.getState().current?.message).toBe("Enviando…");
  });
});

describe("the send sound (plan 170)", () => {
  afterEach(() => setApp({ settings: null }));
  const settle = (method: string, value: unknown) => rpc.calls.find((c) => c.method === method)!.resolve(value);

  it("plays once a message goes now, not before the backend has it; primed in the gesture itself", async () => {
    const p = sendDraft(createDraft({ ...newFields(1), toText: "ana@example.com", bodyText: "Hola" }));
    // (nothing awaited yet: still the click or the key)
    expect(sound.prime).toHaveBeenCalledOnce();
    await tick();
    expect(sound.play).not.toHaveBeenCalled();
    settle("compose.send", { opId: "o", threadId: 1 });
    expect(await p).toBe(true);
    expect(sound.play).toHaveBeenCalledOnce();
  });

  it("plays when Undo send holds it, and when the backend sends it at once instead", async () => {
    setApp({ settings: { undoSend: true } as import("@terno/core/rpc").AppSettings });
    for (const held of [true, false]) {
      sound.play.mockClear(); rpc.calls.length = 0;
      const p = sendDraft(createDraft({ ...newFields(1), toText: "ana@example.com", bodyText: "Hola" }));
      await tick();
      settle("compose.hold", { held, opId: "o", threadId: 1 });
      expect(await p).toBe(true);
      expect(sound.play).toHaveBeenCalledOnce();
    }
  });

  it("plan 182: a held send shows as sent at once: a new message in its own pane (the pane's only if it was writing it)", async () => {
    const { resetHeldSends, useHeldSends } = await import("./held-sends");
    setApp({ settings: { undoSend: true } as import("@terno/core/rpc").AppSettings });
    resetHeldSends();
    try {
      const key = createDraft({ ...newFields(1), toText: "ana@example.com", subject: "Lunch", bodyText: "Hola" });
      setApp({ compose: { key, seq: 1 } });
      const p = sendDraft(key);
      await tick();
      settle("compose.hold", { held: true });
      expect(await p).toBe(true);
      const [held] = useHeldSends.getState().holds;
      expect(held).toMatchObject({ threadId: null, mode: "new", subject: "Lunch", phase: "holding", to: [{ email: "ana@example.com" }] });
      expect(held!.bodyText).toContain("Hola");
      expect(getApp()).toMatchObject({ compose: null, heldView: held!.draftId });
      // written elsewhere meanwhile: the pane stays theirs, and the hold shows in the dock instead
      resetHeldSends();
      rpc.calls.length = 0;
      const other = createDraft({ ...newFields(1), toText: "ana@example.com", bodyText: "Hola" });
      setApp({ compose: { key: other, seq: 2 } });
      const q = sendDraft(other);
      setApp({ compose: { key: "someone-else", seq: 3 } });
      await tick();
      settle("compose.hold", { held: true });
      expect(await q).toBe(true);
      expect(getApp()).toMatchObject({ compose: { key: "someone-else" }, heldView: null });
      expect(useHeldSends.getState().holds).toHaveLength(1);

      // Codex review #1: it went before compose.hold's answer came: its conversation opens from the pane, which isn't left empty
      resetHeldSends();
      rpc.calls.length = 0;
      setApp({ compose: null, heldView: null });
      const { heldWent, setHeldThreadOpener } = await import("./held-sends");
      const open = vi.fn();
      setHeldThreadOpener({ open });
      const late = createDraft({ ...newFields(1), toText: "ana@example.com", bodyText: "Hola" });
      setApp({ compose: { key: late, seq: 4 } });
      const r = sendDraft(late);
      await tick();
      const id = useDrafts.getState().drafts[late]!.id!;
      heldWent({ draftId: id, threadId: 70, messageId: 700 });
      settle("compose.hold", { held: true });
      expect(await r).toBe(true);
      expect(open).toHaveBeenCalledWith(70);
      expect(getApp().heldView).toBeNull();
      expect(useHeldSends.getState().holds).toHaveLength(0);
    } finally {
      resetHeldSends();
      setApp({ compose: null, heldView: null });
    }
  });

  it("stays quiet for Send later, a failed send and a refused recipient", async () => {
    const later = sendDraft(createDraft({ ...newFields(1), toText: "ana@example.com", bodyText: "Hola" }), { at: Date.now() + 60_000 });
    await tick();
    settle("compose.schedule", { id: 7, sendAt: 1 });
    expect(await later).toBe(true);
    const failing = sendDraft(createDraft({ ...newFields(1), toText: "ana@example.com", bodyText: "Hola" }));
    await tick();
    rpc.calls.find((c) => c.method === "compose.send")!.reject(new Error("offline"));
    expect(await failing).toBe(false);
    expect(await sendDraft(createDraft({ ...newFields(1), toText: "ana@" }))).toBe(false);
    expect(sound.play).not.toHaveBeenCalled();
  });
});

describe("Codex review 2: the draft is read-only from the moment Send is pressed", () => {
  it("an edit right after Send (while its save settles) is refused, so nothing typed falls between them", () => {
    const key = createDraft({ ...newFields(1), toText: "Ana <ana@example.com>", bodyText: "Hola" });
    void sendDraft(key);
    expect(useDrafts.getState().drafts[key]!.sending).toBe(true);
    editDraft(key, { bodyText: "Hola, otra cosa" });
    expect(useDrafts.getState().drafts[key]!.bodyText).toBe("Hola");
  });
});

describe("the body sent (plan 16)", () => {
  it("a plain draft sends text only; a stored rich body is re-read through the schema, so only schema HTML goes out and the text matches it", async () => {
    const { JSDOM } = await import("jsdom");
    const g = globalThis as { document?: Document };
    const before = g.document;
    g.document = new JSDOM("").window.document;
    try {
      expect(await bodyParts({ bodyText: "hola", bodyHtml: "", canonical: false })).toEqual({ text: "hola", html: null });
      // what the editor serialized this session is trusted as is
      expect(await bodyParts({ bodyText: "t", bodyHtml: "<div><b>t</b></div>", canonical: true })).toEqual({ text: "t", html: "<div><b>t</b></div>" });
      // an imported or agent-era stored body: scripts, handlers, remote images and unsafe links don't survive; the text follows the HTML
      const stored = '<div>Hola <b>Ana</b><img src="https://t.example/p.gif" onerror="x()"><script>x()</script> <a href="javascript:x()">mal</a> <a href="https://ok.example">bien</a></div><ul><li>uno</li></ul>';
      const parts = await bodyParts({ bodyText: "algo distinto", bodyHtml: stored, canonical: false });
      expect(parts.html).toBe('<div>Hola <b>Ana</b> mal <a href="https://ok.example">bien</a></div><ul style="margin:0 0 0 24px;padding:0"><li>uno</li></ul>');
      expect(parts.text).toBe("Hola Ana mal bien (https://ok.example)\n• uno");
    } finally {
      g.document = before;
    }
  });
});
