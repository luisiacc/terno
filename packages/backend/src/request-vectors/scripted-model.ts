/**
 * Plan 320's Stage 0 model, moved here by plan 384 so the phone runs it too: it answers every structured task with an
 * answer its check accepts, from what it's asked (one request, one answer). Nothing of Node.
 */
import { promptText, type Completion, type CompletionRequest } from "@terno/ai";

export const SEC = 1000;
export const MIN = 60 * SEC;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

export function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

const block = (text: string, tag: string): string => new RegExp(`<${tag}>\\n?([\\s\\S]*?)\\n?</${tag}>`).exec(text)?.[1] ?? "";
const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const sentences = (text: string): string[] =>
  text
    .split(/(?<=[.!?])\s+|\n+/u)
    .map(flat)
    .filter((s) => s.length >= 16 && s.length <= 220 && !s.startsWith(">"));

const MONTHS: Record<string, number> = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12, enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, octubre: 10, noviembre: 11, diciembre: 12 };
/** the day a request says its mail arrived or was sent, from the words `inWords` writes (en-GB or es) */
function dayOf(text: string): string | null {
  const m = /(\d{1,2})(?: de)? ([a-záéíóú]+)(?: de)? (\d{4})/iu.exec(text);
  const month = m ? MONTHS[m[2]!.toLowerCase()] : undefined;
  return m && month ? `${m[3]}-${String(month).padStart(2, "0")}-${m[1]!.padStart(2, "0")}` : null;
}
const plusDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);

const TIME_CUE = /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|next week|by|before|deadline|due|lunes|martes|miércoles|jueves|viernes|sábado|domingo|mañana|antes del?|para el)\b|\b\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/iu;
const PROMISE_CUE = /\b(?:i['’]ll|i will|we['’]ll|we will|let me|te (?:mando|envío|envio|paso)|le (?:mando|envío)|voy a|lo reviso)\b/iu;

/**
 * Words the model chose: a function of the request it was asked (one request, one answer, as the call cache gives back),
 * so two devices that ask alike get the same row and two that ask differently may word it differently (2 in 3 do here).
 */
function worded(quote: string, digest: string, spanish: boolean): string {
  const lead = (spanish ? ["Responder sobre", "Revisar", "Atender"] : ["Reply about", "Look at", "Deal with"])[fnv(digest) % 3]!;
  return `${lead} ${quote.split(/\s+/).slice(0, 6).join(" ").replace(/[.,;:!?]+$/u, "")}`;
}

const json = (v: unknown): Completion => ({ text: JSON.stringify(v), stop: "end" });

/**
 * Answers every background task with an answer its check accepts. What it notes depends on the mail's content (whether a
 * sentence is picked, its quote, its day: the same on every device), its words on the request (`worded`).
 */
export function scriptedAnswer(req: CompletionRequest, digest: string): Completion {
  const prompt = promptText(req.messages[0]!.content);
  const system = promptText(req.system);
  const spanish = /always in Spanish|siempre en español/u.test(system);
  switch (req.schema?.name) {
    case "dated_mail": {
      const empty = { items: [], settled: [], moved: [], replaced: [] };
      if (prompt.includes("<look_again>")) return json(empty);
      const arrived = dayOf(/It arrived ([^\n]*)/u.exec(system)?.[1] ?? "");
      const pick = sentences(block(prompt, "mail")).find((s) => TIME_CUE.test(s) && fnv(s.toLowerCase()) % 3 === 0);
      if (!pick || !arrived) return json(empty);
      const kind = /\b(?:pay|invoice|bill|factura|pago|pagar)\b/iu.test(pick) ? "pay" : /\b(?:meet|meeting|call|dinner|lunch|drinks|reuni|cena|comida|llamada)\w*/iu.test(pick) ? "event" : "respond";
      return json({ ...empty, items: [{ kind, text: worded(pick, digest, spanish), quote: pick, due: plusDays(arrived, 2 + (fnv(pick) % 8)), time: null }] });
    }
    case "sent_mail": {
      const recipient = /^(r\d+):/mu.exec(block(prompt, "recipients"))?.[1];
      const pick = sentences(block(prompt, "own_text")).find((s) => PROMISE_CUE.test(s) && fnv(s.toLowerCase()) % 2 === 0);
      return json({ promises: pick && recipient ? [{ text: worded(pick, digest, spanish), quote: pick, to: recipient, due: null, partOfDay: null }] : [], expectsReply: fnv(prompt.slice(-200)) % 2 === 0, awaiting: [], kept: [], answers: [], theirs: [], owedKept: [] });
    }
    case "their_mail": {
      const pick = sentences(block(prompt, "mail")).find((s) => PROMISE_CUE.test(s) && fnv(s.toLowerCase()) % 2 === 0);
      return json({ promises: pick ? [{ text: worded(pick, digest, spanish), quote: pick, due: null, partOfDay: null, firm: true }] : [], kept: [], moved: [], withdrawn: [] });
    }
    case "thread_summary":
      return json({ items: [], summary: `${worded(flat(prompt.slice(-400)), digest, spanish)}.`, since: "" });
    case "newsletter_digest": {
      const labels = [...prompt.matchAll(/<mail id="([^"]+)">\nFrom: [^\n]*\nSubject: ([^\n]*)/gu)];
      return json({ items: labels.map(([, label, subject]) => (fnv(subject!) % 2 ? { label, kind: "newsletter", line: `${worded(subject!, digest, spanish)}.` } : { label, kind: "other", line: "" })) });
    }
    case "what_matters_preferences": {
      const said = flat(block(prompt, "words")).split(/(?<=[.!?])\s/u)[0]!;
      // a rule only the model can judge ("about"), so the words' matcher has rows to ask about
      return json({ rules: [{ said, effect: "first", kinds: [], senders: [], names: [], about: "money owed or a payment", unless: null, cues: [], understood: said }], notes: [] });
    }
    case "preference_matches":
      return json({ matches: [] });
    case "wanted_mail":
      return json({ items: [] });
    case "needs_reply":
      return json({ needsReply: false, answers: [] });
    default:
      return json({});
  }
}
