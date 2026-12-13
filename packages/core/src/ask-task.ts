/**
 * Plan 446: Ask does things. A sentence typed into Ask is a question (plan 141), a filing (plan 143) or a task: one
 * email written, replied to or forwarded, or a reminder set. This module holds what decides which, with no network, and
 * the shapes a task's plan, its choices and its handoff take on the wire.
 */

/** Where a sentence's planning starts: today's planner (v10), the task engine, or the three-way planner. */
export type AskRoute = "question" | "task" | "threeWay";

/** a quoted phrase or a search operator ("from:ana"); a colon before a space is a sentence's ("reply to Ana: Monday works") */
const QUOTES_OR_OPERATORS = /["“”«»]|[\p{L}\p{N}]:\S|(?:^|[\s(])['‘’]/u;
/** JS's \b is ASCII's: a word ending in "é" needs its own end */
const END = String.raw`(?![\p{L}\p{N}])`;
const POLITE = String.raw`^(?:(?:please|pls|por\s+favor|porfa)[,\s]+|(?:can|could|would)\s+you\s+|(?:puedes|podrías)\s+)?`;

/**
 * Plan 446 §1: the shapes that are plainly one task, in closed English and Spanish lists. Each takes more than one word,
 * so a single verb ("forward") or a search for one ("reply rate") stays with the planner.
 */
const TASK_SHAPES: readonly RegExp[] = [
  // write/draft/compose (a|an) email/message/reply/note…
  new RegExp(`${POLITE}(?:write|draft|compose|prepare)\\s+(?:(?:a|an|the|my)\\s+)?(?:(?:new|quick|short|brief|follow[- ]up)\\s+)?(?:e-?mail|mail|message|reply|response|note|answer|draft)${END}`, "iu"),
  // write/email/reply/respond to…
  new RegExp(`${POLITE}(?:write|e-?mail|reply|respond|answer)\\s+(?:back\\s+)?to\\s+\\S`, "iu"),
  // send Sam an email / a note / a thank-you
  new RegExp(`${POLITE}send\\s+\\S+(?:\\s+\\S+)?\\s+(?:a|an)\\s+(?:(?:quick|short|brief)\\s+)?(?:e-?mail|mail|message|note|reply|thank[- ]?you)${END}`, "iu"),
  // escribe/redacta un correo/mensaje…
  new RegExp(`${POLITE}(?:escribe|escribir|redacta|redactar|prepara|preparar)\\s+(?:un|una|el|la)\\s+(?:(?:nuevo|nueva|breve|corto|corta)\\s+)?(?:correo|mensaje|e-?mail|respuesta|nota|borrador)${END}`, "iu"),
  // escríbele/responde a…
  new RegExp(`${POLITE}(?:escr[ií]bele|escr[ií]beles|resp[oó]ndele|responde|contesta|cont[eé]stale|m[aá]ndale\\s+un\\s+correo)\\s+(?:a\\s+)?\\S`, "iu"),
  // forward…
  new RegExp(`${POLITE}(?:forward|reenv[ií]a|reenviar|reenv[ií]ale)\\s+\\S`, "iu"),
  // a Nikhil reenvíale…, a Ana escríbele…: the person first, then the verb that points back at them
  new RegExp(`${POLITE}[Aa]\\s+[\\p{Lu}][\\p{L}'’-]*(?:\\s+[\\p{Lu}][\\p{L}'’-]*)?\\s+(?:reenv[ií]ale|escr[ií]bele|resp[oó]ndele|cont[eé]stale|m[aá]ndale)\\s+\\S`, "u"),
];

/** remind me…/recuérdame…, but never "remind me what…", "recuérdame qué…": those are questions about mail. */
const REMIND = new RegExp(`${POLITE}(?:remind\\s+me|recu[eé]rdame)${END}(?!\\s+(?:what|who|whom|whose|when|where|why|how|which|if|whether|qu[eé]|qui[eé]n|qui[eé]nes|cu[aá]ndo|d[oó]nde|por\\s*qu[eé]|c[oó]mo|cu[aá]l|cu[aá]les|cu[aá]nto|cu[aá]nta|cu[aá]ntos|cu[aá]ntas|si)${END})\\s+\\S`, "iu");

/** Plan 143's shapes ("send recruiters to Work", "move … to …"): those stay filings, never a task shortcut. */
const FILING = /^(?:send|move|file|manda|mueve)\s.+\s(?:to|into|under|a|al|en)\s+(?:the\s+)?(?:folder|label|category|carpeta|etiqueta|categor[ií]a)?\s*\S+$/iu;

const INTERROGATIVE = /^(?:¿\s*)?(?:what|who|whom|whose|when|where|why|how|which|did|do|does|is|are|was|were|has|have|had|can|could|will|would|should|qu[eé]|qui[eé]n|qui[eé]nes|cu[aá]ndo|d[oó]nde|por\s*qu[eé]|c[oó]mo|cu[aá]l|cu[aá]les|cu[aá]nto|cu[aá]nta|cu[aá]ntos|cu[aá]ntas|hay|tengo|tiene|me\s+(?:escribi[oó]|respondi[oó]|mand[oó]|envi[oó]))(?![\p{L}\p{N}])/iu;
/** A verb that asks for something to be done, anywhere in the sentence: with one, a question shape isn't clearly a question. */
const ACTION_WORD = /(?<![\p{L}\p{N}])(?:write|draft|compose|e-?mail|reply|respond|forward|remind|send|schedule|archive|delete|trash|move|mark|star|label|unsubscribe|escribe|escr[ií]bele|redacta|responde|resp[oó]ndele|contesta|reenv[ií]a|recu[eé]rdame|manda|m[aá]ndale|env[ií]a|programa|archiva|borra|elimina|mueve|marca|etiqueta)(?![\p{L}\p{N}])/iu;

/**
 * Plan 446 §1: where a sentence's planning starts, decided locally and before anything is sent. A client that can't show
 * tasks (the phone) keeps today's planner whatever it typed. A follow-up always goes through the three-way planner with
 * its earlier turns. Only an unambiguous task shape skips the planner; a clear question with no action verb keeps
 * today's prompt byte for byte (a third kind there cost recall on real mail); everything else is the three-way planner's.
 */
export function routeAskInput(text: string, o: { tasks: boolean; followUp: boolean }): AskRoute {
  const s = text.trim().replace(/\s+/g, " ");
  if (!o.tasks) return "question";
  if (o.followUp) return "threeWay";
  if (isTaskShape(s)) return "task";
  if ((INTERROGATIVE.test(s) || /\?\s*$/.test(s)) && !ACTION_WORD.test(s)) return "question";
  return "threeWay";
}

/** Plainly one task: a closed shape, more than one word, no quotes or search operators, and not a filing's shape. */
export function isTaskShape(text: string): boolean {
  const s = text.trim().replace(/\s+/g, " ");
  if (s.split(" ").length < 2 || QUOTES_OR_OPERATORS.test(s) || FILING.test(s)) return false;
  return REMIND.test(s) || TASK_SHAPES.some((re) => re.test(s));
}

// ─── The task's plan (§2) ───────────────────────────────────────────────────────────────────────────────────────────────

export const TASK_MODES = ["new", "reply", "forward", "remind"] as const;
export type TaskMode = (typeof TASK_MODES)[number];
export const TASK_EXITS = ["task", "question", "filing", "unsupported"] as const;
export type TaskExit = (typeof TASK_EXITS)[number];
export type TaskRole = "to" | "sourceSender";

/** The user's own words, where they are in the sentence: everything a plan names is one of these. */
export interface Span {
  text: string;
  start: number;
  end: number;
}

/** What the planning model writes: the user's words, copied. */
export interface TaskPlanWire {
  exit: TaskExit;
  mode: TaskMode | null;
  people: { words: string; role: TaskRole }[];
  indirect: { words: string; role: TaskRole } | null;
  from: string | null;
  source: { topic: string | null; latest: boolean; cited: string | null } | null;
  summarize: boolean;
  say: string | null;
  when: string | null;
  sendLater: boolean;
}

/** A task's plan, checked against the sentence and frozen: nothing read from mail changes it. */
export interface TaskPlan {
  exit: TaskExit;
  mode: TaskMode | null;
  people: { span: Span; role: TaskRole }[];
  indirect: { span: Span; role: TaskRole } | null;
  from: Span | null;
  source: { topic: Span | null; latest: boolean; cited: string | null } | null;
  summarize: boolean;
  say: Span | null;
  when: Span | null;
  sendLater: boolean;
  /**
   * A reminder that hangs on something happening ("if she hasn't answered by then", "si no contesta"): never set as a plain
   * one. The picker opens on the conversation instead, where "if nobody replies" is (plan 87), its time filled in.
   */
  conditional: boolean;
  /** with exit "unsupported": why, when code knows */
  refusal: TaskRefusal | null;
}

/** Why a plan isn't a task we can do, said to the user (the renderer words each). */
export type TaskRefusal = "several" | "mixed" | "unclear" | "notFound" | "sourceGone" | "hasReminder" | "needsTime";

export const TASK_WORDS_MAX = 400;
const fold = (s: string) => s.normalize("NFC").replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Where the model's copy of the user's words is in the sentence, whatever its case or spacing; null: not their words. */
export function spanOf(sentence: string, words: string | null | undefined): Span | null {
  const want = fold(words ?? "").trim().replace(/^["'«“]+|["'»”.,;!?]+$/g, "").trim();
  if (!want || want.length > TASK_WORDS_MAX) return null;
  // whole words, and an address whole (Codex review: "smith@x" copied out of "jo.smith@x" is someone else)
  const word = /^[\p{L}\p{N}]/u;
  // an address starts at a space, a bracket or punctuation around it, never inside another (o'connor@, jane+sales@)
  const before = want.includes("@") ? "(?<![^\\s<>(\\[,;:\"«“])" : word.test(want) ? "(?<![\\p{L}\\p{N}._%+@-])" : "";
  const after = word.test(want.at(-1)!) ? "(?![\\p{L}\\p{N}_%+@-]|\\.[\\p{L}\\p{N}])" : "";
  const re = new RegExp(before + want.split(/\s+/).map(escape).join("\\s+") + after, "iu");
  const m = re.exec(fold(sentence));
  if (m) return { text: sentence.slice(m.index, m.index + m[0].length), start: m.index, end: m.index + m[0].length };
  // an article the model added or split off a contraction ("el menú" out of "del menú"): the words after it are theirs
  const bare = /^(?:the|a|an|el|la|los|las|un|una)\s+(\S.*)$/iu.exec(want);
  return bare ? spanOf(sentence, bare[1]) : null;
}

/** Deleting, or anything like it, in the same sentence as a task: nothing runs (§4's last row). */
/** A condition on a reminder, in English or Spanish ("si" unaccented: "sí" is yes). */
const CONDITION = /(?<![\p{L}\p{N}])(?:if|unless|in case|only when|si|a menos que|salvo que|en caso de que|solo si)(?![\p{L}\p{N}])/iu;
/** The sentence with these spans blanked: what's left is the user's own framing. */
const masked = (sentence: string, spans: readonly (Span | null)[]) => spans.reduce((s, x) => (x ? s.slice(0, x.start) + " ".repeat(x.end - x.start) + s.slice(x.end) : s), sentence);

/** Copying someone in: "cc Marcus", "bcc", "copy in Jo", "con copia a", "en copia", never "cc'd" (that's mail they were on). */
const COPY_TO = /(?<![\p{L}\p{N}])(?:b?cc(?!['’])|copy\s+in|con\s+copia|en\s+copia|cop[ií]a\s+a|p[oó]n(?:le|me)?\s+en\s+copia)(?![\p{L}\p{N}])/iu;

const DESTRUCTIVE = /(?<![\p{L}\p{N}])(?:delete|trash|remove|unsubscribe|borra|borrar|elimina|eliminar|desuscr[ií]beme|darme\s+de\s+baja)(?![\p{L}\p{N}])/iu;

export type FrozenPlan = { ok: true; plan: TaskPlan } | { ok: false; error: string };

/**
 * §2: the model's plan against the sentence. Every value must be the user's own words, the mode's roles must fit, and v1
 * writes to one person. An error goes back to the model once; what passes is frozen. A plan that's a question, a filing
 * or unsupported needs nothing more: its exit is all that's used.
 */
export function freezeTaskPlan(sentence: string, w: TaskPlanWire, cited: ReadonlySet<string> = new Set()): FrozenPlan {
  const base: TaskPlan = { exit: w.exit, mode: null, people: [], indirect: null, from: null, source: null, summarize: false, say: null, when: null, sendLater: false, conditional: false, refusal: w.exit === "unsupported" ? "unclear" : null };
  const refuse = (refusal: TaskRefusal): FrozenPlan => ({ ok: true, plan: { ...base, exit: "unsupported", refusal } });
  if (w.exit !== "task") return { ok: true, plan: base };
  if (DESTRUCTIVE.test(sentence)) return refuse("mixed");
  if (!w.mode) return { ok: false, error: "a task needs a mode" };
  // a copy to someone is a second recipient, however the model left it out ("and cc Marcus"): said, never dropped
  if (w.mode !== "remind" && COPY_TO.test(sentence)) return refuse("several");
  const missing: string[] = [];
  const span = (words: string | null | undefined) => {
    if (words === null || words === undefined || !words.trim()) return null;
    const s = spanOf(sentence, words);
    if (!s) missing.push(JSON.stringify(words));
    return s;
  };
  // a person's words without the possessive a model copies with them ("Lena’s email"): the name is what's looked up
  const name = (s: Span | null): Span | null => (s && /\S['’]s$/iu.test(s.text) ? { text: s.text.slice(0, -2), start: s.start, end: s.end - 2 } : s);
  const people = w.people.map((p) => ({ span: name(span(p.words)), role: p.role }));
  const indirect = w.indirect ? { span: span(w.indirect.words), role: w.indirect.role } : null;
  const plan: TaskPlan = {
    exit: "task",
    mode: w.mode,
    people: people.flatMap((p) => (p.span ? [{ span: p.span, role: p.role }] : [])),
    indirect: indirect?.span ? { span: indirect.span, role: indirect.role } : null,
    from: span(w.from),
    source: w.source ? { topic: span(w.source.topic), latest: w.source.latest === true, cited: w.source.cited?.trim() || null } : null,
    summarize: w.summarize === true,
    say: span(w.say),
    when: span(w.when),
    sendLater: w.sendLater === true,
    conditional: false,
    refusal: null,
  };
  // the release eval: "remind me Monday if Lorraine hasn't sent the scan" was set as a plain reminder. Looked for outside
  // the names and the time (a topic's own "if" only costs a picker)
  if (plan.mode === "remind") plan.conditional = CONDITION.test(masked(sentence, [...plan.people.map((p) => p.span), plan.when]));
  if (missing.length) return { ok: false, error: `these aren't the user's exact words, copy them as typed: ${missing.join(", ")}` };
  if (plan.source?.cited && !cited.has(plan.source.cited)) return { ok: false, error: `"${plan.source.cited}" isn't in <cited>` };
  const to = [...plan.people, ...(plan.indirect ? [plan.indirect] : [])].filter((p) => p.role === "to");
  const senders = [...plan.people, ...(plan.indirect ? [plan.indirect] : [])].filter((p) => p.role === "sourceSender");
  // v1 writes to one person; several is said, never guessed at
  if (to.length > 1 || senders.length > 1) return refuse("several");
  switch (plan.mode) {
    case "new":
      if (to.length !== 1) return { ok: false, error: 'a new email needs exactly one person with role "to"' };
      if (plan.summarize && !plan.source) return { ok: false, error: "a summary needs the email it summarizes in source" };
      break;
    case "reply":
      if (to.length) return { ok: false, error: 'a reply goes to whoever sent the email: use role "sourceSender", never "to"' };
      if (!plan.source && !senders.length) return { ok: false, error: "a reply needs the email it answers, in source or as sourceSender" };
      break;
    case "forward":
      if (to.length !== 1) return { ok: false, error: 'a forward needs exactly one person with role "to"' };
      if (!plan.source) return { ok: false, error: "a forward needs the email it forwards in source" };
      break;
    case "remind":
      if (to.length) return { ok: false, error: 'a reminder writes to nobody: no role "to"' };
      // no time said is a reminder still: the picker opens on that conversation (the release eval)
      if (!plan.source && !senders.length) return { ok: false, error: "a reminder needs the email it's about" };
      if (plan.sendLater || plan.summarize) return { ok: false, error: "a reminder neither sends nor summarizes" };
      break;
  }
  if (plan.sendLater && !plan.when) return { ok: false, error: "sendLater needs when" };
  if (plan.sendLater && plan.mode === "forward") return refuse("unclear");
  return { ok: true, plan };
}

/** §2: only a new email to someone named, about nothing in the mail and summarizing nothing, skips the loop. */
export const fastPath = (plan: TaskPlan): boolean => plan.exit === "task" && plan.mode === "new" && !plan.source && !plan.summarize && !plan.indirect && plan.people.length === 1;

// ─── On the wire (§5) ───────────────────────────────────────────────────────────────────────────────────────────────────

/** What's underway, as each step really starts: the renderer words each, with the user's own words from `labelSpan`. */
export const ASK_TASK_PHASES = ["understanding", "lookingUp", "checkingAccount", "searchingMail", "readingMail", "writing"] as const;
export type AskTaskPhase = (typeof ASK_TASK_PHASES)[number];

/** One option of a choice: who, from where, or which email; `detail` is what tells it apart (an address, a date). */
export interface AskChoiceOption {
  id: string;
  title: string;
  detail: string;
  /** an email's date, for the renderer to word as the app's lists do */
  at?: number;
  /** an account's, for its mark */
  accountId?: number;
  /** an account's: when it last wrote to the person (the likeliest first) */
  wrote?: number;
  /** an email's opening words, as its list row shows them */
  snippet?: string;
}

/**
 * A question back to the user, when code can't decide alone: a typo's suggestion, two people one name fits, two accounts
 * that wrote to them, two emails the words fit. `label` is the user's own words it's about.
 */
export interface AskChoice {
  kind: "person" | "from" | "source";
  label: string | null;
  /** a person suggested from a near spelling, never an exact match: "Did you mean…?" */
  suggested: boolean;
  options: AskChoiceOption[];
  /** another address may be typed */
  allowEmail: boolean;
  /** which account: whom it's for, so the question says it */
  to?: { name: string; email: string };
  /** single-use, bound to the request it answers */
  token: string;
}

/** What opens when a task is ready: the composer, filled, with the user's words as the writer's instruction. */
export interface AskTaskHandoff {
  mode: "new" | "reply" | "forward";
  accountId: number;
  to: { name: string; email: string }[];
  /** a reply's or forward's message, pinned: never the thread's newest by default */
  sourceMessageId: number | null;
  threadId: number | null;
  /** the user's `say` words; null: nothing to write, the composer just opens */
  instruction: string | null;
  /**
   * a send-later time to offer once writing ends; never sent without the user's press. `exact`: the words named one
   * moment, so Send schedules it; a guess (the weekend, "at 10" without a part of the day) is only offered in Send later
   */
  sendAt: { at: number; exact: boolean } | null;
  /** messages the writer reads as reference (a summary's source) */
  referenceMessageIds: number[];
  /** the space the task was asked in (null: every account): the writer keeps to it, whatever the window shows by then */
  accounts: number[] | null;
}

/** A reminder set from a sentence: create-only, with Undo (the row, exactly as set, is what Undo takes back). */
export interface AskTaskReminded {
  reminder: import("./types").Reminder;
  subject: string;
  /** who the email is from, when not the user: subjects repeat, so the snack names both (ask446-r03) */
  from?: string;
}
