import { describe, expect, it } from "vitest";
import { fastPath, freezeTaskPlan, isTaskShape, routeAskInput, spanOf, type TaskPlanWire } from "./ask-task";

const desk = { tasks: true, followUp: false };

describe("plan 446 §1: the local gate", () => {
  it("the owner's sentence, and the other clear task shapes, go straight to the task engine", () => {
    for (const s of [
      "write a draft for an email for sam estrein saying we will give him an update this week",
      "Write an email to Sam saying we'll update him this week",
      "draft a quick reply to Ana: Monday works",
      "write to Sam that the deck is ready",
      "reply to Ana's last email about Atlas: Monday works".replace(":", " that"),
      "email to jo about the invoice",
      "send Sam a thank-you tomorrow at 10",
      "forward the Atlas contract to Jo",
      "remind me Friday at 9 about Jo's email",
      "please remind me tomorrow about the lease",
      "escribe un correo a Sam diciendo que le daremos una actualización esta semana",
      "escríbele a Ana que el lunes me va bien",
      "respóndele a Marta que sí",
      "reenvía el contrato de Atlas a Jo",
      "recuérdame el viernes a las 9 el correo de Jo",
      "can you write an email to Sam",
    ])
      expect(routeAskInput(s, desk), s).toBe("task");
  });

  it("clear questions keep today's planner, byte for byte", () => {
    for (const s of ["How much did I pay Acme this year?", "what's the door code for the airbnb", "When does my lease renew?", "¿Cuándo llega mi pedido?", "cuánto pagué a Acme este año", "Who is Sam Estrein"])
      expect(routeAskInput(s, desk), s).toBe("question");
  });

  it("false starts and everything unclear go to the three-way planner, never the shortcut", () => {
    for (const s of [
      "remind me when my lease renews",
      "remind me what Ana said about Atlas",
      "recuérdame qué dijo Ana",
      "reply from Sam about Atlas",
      "did Sam reply?",
      "archive shipping mail older than a month",
      "send recruiters to Work",
      "send an email to Sam",
      "invoices from Acme",
      "forward",
      'write "hello" to Sam',
      "reply to from:ana",
    ])
      expect(routeAskInput(s, desk), s).not.toBe("task");
    expect(routeAskInput("remind me when my lease renews", desk)).toBe("threeWay");
    expect(routeAskInput("archive shipping mail older than a month", desk)).toBe("threeWay");
  });

  it("a follow-up never takes the shortcut, and a client without tasks (the phone) keeps today's planner for everything", () => {
    expect(routeAskInput("write to Sam that the deck is ready", { tasks: true, followUp: true })).toBe("threeWay");
    expect(routeAskInput("How much did I pay?", { tasks: true, followUp: true })).toBe("threeWay");
    for (const s of ["write to Sam that the deck is ready", "archive shipping mail", "How much did I pay?"]) expect(routeAskInput(s, { tasks: false, followUp: false }), s).toBe("question");
  });

  it("a single verb, or a filing shape, is no task shape", () => {
    expect(isTaskShape("forward")).toBe(false);
    expect(isTaskShape("move receipts to Finance")).toBe(false);
    expect(isTaskShape("mueve los recibos a Finanzas")).toBe(false);
  });
});

const wire = (over: Partial<TaskPlanWire> = {}): TaskPlanWire => ({ exit: "task", mode: "new", people: [], indirect: null, from: null, source: null, summarize: false, say: null, when: null, sendLater: false, ...over });
const SAM = "write a draft for an email for sam estrein saying we will give him an update this week";

describe("plan 446 §2: a plan is the user's words, checked and frozen", () => {
  it("spans are found whatever their case and spacing, and must be the user's words", () => {
    expect(spanOf(SAM, "Sam  Estrein")).toEqual({ text: "sam estrein", start: SAM.indexOf("sam"), end: SAM.indexOf("sam") + 11 });
    expect(spanOf(SAM, "Sam Esterin")).toBeNull();
    expect(spanOf("Reply to Ana’s email", "Ana's email")).toMatchObject({ text: "Ana’s email" });
  });

  it("the owner's sentence: one person, a span for what to say, the fast path", () => {
    const r = freezeTaskPlan(SAM, wire({ people: [{ words: "sam estrein", role: "to" }], say: "we will give him an update this week" }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.people).toEqual([{ span: { text: "sam estrein", start: SAM.indexOf("sam"), end: SAM.indexOf("sam") + 11 }, role: "to" }]);
    expect(r.plan.say?.text).toBe("we will give him an update this week");
    expect(fastPath(r.plan)).toBe(true);
  });

  it("a corrected or translated name goes back to the model; so does a missing recipient", () => {
    expect(freezeTaskPlan(SAM, wire({ people: [{ words: "Sam Esterin", role: "to" }] }))).toMatchObject({ ok: false, error: expect.stringContaining("exact words") });
    expect(freezeTaskPlan(SAM, wire({ people: [] }))).toMatchObject({ ok: false });
  });

  it("several recipients, or deleting with anything, is said, not guessed", () => {
    const two = "write to Sam and Jo that we're late";
    expect(freezeTaskPlan(two, wire({ people: [{ words: "Sam", role: "to" }, { words: "Jo", role: "to" }] }))).toMatchObject({ ok: true, plan: { exit: "unsupported", refusal: "several" } });
    const mixed = "Delete Ana's mail and email her I'm done";
    expect(freezeTaskPlan(mixed, wire({ people: [{ words: "her", role: "to" }] }))).toMatchObject({ ok: true, plan: { exit: "unsupported", refusal: "mixed" } });
  });

  it("each mode's roles: a reply has no 'to', a forward needs a source, a reminder may have no time (the picker asks)", () => {
    const reply = "reply to Ana's last email about Atlas that Monday works";
    expect(freezeTaskPlan(reply, wire({ mode: "reply", people: [{ words: "Ana", role: "to" }] }))).toMatchObject({ ok: false });
    const ok = freezeTaskPlan(reply, wire({ mode: "reply", people: [{ words: "Ana", role: "sourceSender" }], source: { topic: "Atlas", latest: true, cited: null }, say: "Monday works" }));
    expect(ok).toMatchObject({ ok: true, plan: { mode: "reply" } });
    if (ok.ok) expect(fastPath(ok.plan)).toBe(false);
    const fwd = "forward the Atlas contract to Jo";
    expect(freezeTaskPlan(fwd, wire({ mode: "forward", people: [{ words: "Jo", role: "to" }] }))).toMatchObject({ ok: false });
    const remind = "remind me Friday at 9 about Jo's email";
    expect(freezeTaskPlan(remind, wire({ mode: "remind", people: [{ words: "Jo", role: "sourceSender" }], source: { topic: null, latest: true, cited: null } }))).toMatchObject({ ok: true, plan: { when: null } });
    expect(freezeTaskPlan(remind, wire({ mode: "remind", people: [{ words: "Jo", role: "sourceSender" }], source: { topic: null, latest: true, cited: null }, when: "Friday at 9" }))).toMatchObject({ ok: true });
  });

  it("a cited message must be one the conversation offered", () => {
    const s = "reply to her that Monday works";
    const w = wire({ mode: "reply", source: { topic: null, latest: false, cited: "c2" }, say: "Monday works" });
    expect(freezeTaskPlan(s, w, new Set(["c1"]))).toMatchObject({ ok: false });
    expect(freezeTaskPlan(s, w, new Set(["c1", "c2"]))).toMatchObject({ ok: true, plan: { source: { cited: "c2" } } });
  });

  it("a question, a filing or unsupported keeps only its exit", () => {
    expect(freezeTaskPlan("archive old mail", wire({ exit: "filing", people: [{ words: "x", role: "to" }] }))).toEqual({ ok: true, plan: expect.objectContaining({ exit: "filing", mode: null, people: [] }) });
  });

  it("Codex review: a span is whole words, and an address whole: never a shorter address or name inside the user's", () => {
    const sentence = "write to jo.smith@example.com and Samantha saying hi";
    expect(spanOf(sentence, "smith@example.com")).toBeNull();
    expect(spanOf(sentence, "jo.smith@example")).toBeNull();
    expect(spanOf(sentence, "jo.smith@example.com")?.text).toBe("jo.smith@example.com");
    expect(spanOf(sentence, "Sam")).toBeNull();
    expect(spanOf("reply to Ana's email.", "Ana")?.text).toBe("Ana");
    expect(spanOf("write to Ana.", "Ana")?.text).toBe("Ana");
    // round 2: an address that starts with punctuation, or the end of another's
    expect(spanOf("write to o'connor@x.example", "connor@x.example")).toBeNull();
    expect(spanOf("write to jane+sales@x.example", "+sales@x.example")).toBeNull();
    expect(spanOf("write to jane+sales@x.example", "sales@x.example")).toBeNull();
    expect(spanOf("write to <jane@x.example>", "jane@x.example")?.text).toBe("jane@x.example");
    expect(spanOf("write to jane@x.example, saying hi", "jane@x.example")?.text).toBe("jane@x.example");
  });
});

describe("plan 446, the release eval's findings", () => {
  it("a person's words lose the possessive a model copies with them: the name is what's looked up", () => {
    const sentence = "forward Lena’s brand guidelines email to Jae Cho";
    const r = freezeTaskPlan(sentence, wire({ mode: "forward", people: [{ words: "Lena’s", role: "sourceSender" }, { words: "Jae Cho", role: "to" }], source: { topic: "brand guidelines email", latest: false, cited: null } }));
    expect(r.ok && r.plan.people.map((p) => p.span.text)).toEqual(["Lena", "Jae Cho"]);
    const ascii = freezeTaskPlan("reply to Ana's email saying yes", wire({ mode: "reply", people: [{ words: "Ana's", role: "sourceSender" }], source: { topic: null, latest: false, cited: null }, say: "yes" }));
    expect(ascii.ok && ascii.plan.people[0]!.span).toEqual({ text: "Ana", start: 9, end: 12 });
  });

  it("a reminder that hangs on something is conditional, in English and Spanish; a plain one isn't", () => {
    const plan = (sentence: string, who: string, when: string) => {
      const r = freezeTaskPlan(sentence, wire({ mode: "remind", people: [{ words: who, role: "sourceSender" }], source: { topic: null, latest: false, cited: null }, when }));
      if (!r.ok) throw new Error(r.error);
      return r.plan.conditional;
    };
    expect(plan("remind me on Monday if Lorraine hasn't sent the scan by then", "Lorraine", "on Monday")).toBe(true);
    expect(plan("si Emilio no contesta antes del viernes recuérdame lo de la orden de compra", "Emilio", "antes del viernes")).toBe(true);
    expect(plan("remind me tomorrow at 10 about Ana's email on the contract", "Ana", "tomorrow at 10")).toBe(false);
    expect(plan("recuérdame mañana a las 9 el correo de Sira", "Sira", "mañana a las 9")).toBe(false);
  });

  it("a Spanish sentence that names the person first is a task shape; a question about someone isn't", () => {
    for (const t of ["a Nikhil reenvíale lo de Clara y el bar del teatro", "A Ana escríbele que el lunes me va bien", "a María José contéstale que sí"]) expect(routeAskInput(t, desk), t).toBe("task");
    for (const t of ["a Nikhil le escribí el lunes", "a qué hora reenvíale", "a nikhil reenvíale"]) expect(isTaskShape(t), t).toBe(false);
  });

  it("an article the model adds, or splits off a contraction, is dropped: the words after it are the user's", () => {
    const sentence = "recuérdame mañana a las 10 el correo de Mariana del menú junto a la caja";
    expect(spanOf(sentence, "el menú junto a la caja")).toEqual({ text: "menú junto a la caja", start: sentence.indexOf("menú"), end: sentence.length });
    expect(spanOf("reply to Jo about invoice 12", "the invoice 12")?.text).toBe("invoice 12");
    // the words after the article must still be theirs
    expect(spanOf(sentence, "el menú del día")).toBeNull();
  });

  it("copying someone in is a second recipient, said, never dropped; mail they were cc'd on is no copy", () => {
    const one = (sentence: string, mode: "new" | "remind" = "new") => freezeTaskPlan(sentence, wire({ mode, people: [{ words: "Priya", role: mode === "new" ? "to" : "sourceSender" }], source: mode === "remind" ? { topic: null, latest: false, cited: null } : null, say: mode === "new" ? "the interview date" : null }));
    for (const s of ["email Priya the interview date and cc Marcus", "escribe a Priya the interview date con copia a Marcus", "email Priya the interview date, bcc me"]) expect(one(s), s).toMatchObject({ ok: true, plan: { exit: "unsupported", refusal: "several" } });
    expect(one("email Priya the interview date")).toMatchObject({ ok: true, plan: { exit: "task" } });
    expect(one("remind me tomorrow about the email Priya cc'd me on", "remind")).toMatchObject({ ok: true, plan: { exit: "task" } });
  });
});
