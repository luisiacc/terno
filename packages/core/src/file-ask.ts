import { writtenText } from "./writing/extract";

/**
 * Plan 434: "Can you send me the proposal again?" A reply offers the one file the user already sent the asker. No AI:
 * phrase patterns per language read the ask, and a file's name has to answer it clearly or nothing is offered.
 */

/** One file of a message the user sent (`attachments.sentFiles`). */
export interface SentFilePart {
  /** the attachment row's id: changes when the message's files are captured again */
  id: number;
  filename: string;
  mime: string;
  size: number;
  contentId: string | null;
  /** absent while its bytes aren't on this device */
  assetId?: string;
}

/** A message the user sent the asker, with its files and everyone it went to (To, Cc and Bcc, folded). */
export interface SentFiles {
  messageId: number;
  threadId: number;
  date: number;
  recipients: string[];
  files: SentFilePart[];
}

/** The offer: the file, and the message it went with. */
export interface SentFileChoice {
  message: SentFiles;
  file: SentFilePart;
}

/** What an ask names: words to find in a file's name, and kinds of file ("the PDF") that narrow without naming. */
export interface FileAsk {
  words: string[];
  kinds: FileKind[];
}

export type FileKind = "pdf" | "spreadsheet" | "deck" | "image";

const KIND_EXTENSIONS: Record<FileKind, readonly string[]> = {
  pdf: ["pdf"],
  spreadsheet: ["xlsx", "xls", "csv", "tsv", "numbers", "ods"],
  deck: ["pptx", "ppt", "key", "odp"],
  image: ["jpg", "jpeg", "png", "heic", "heif", "gif", "webp", "tif", "tiff"],
};

const KIND_WORDS = new Map<string, FileKind>(
  Object.entries({
    pdf: "pdf modulo",
    spreadsheet: "spreadsheet spreadsheets excel sheet sheets xls xlsx csv hoja hojas calculo planilla planillas",
    deck: "deck decks slide slides presentation presentations presentacion presentaciones diapositiva diapositivas ppt pptx keynote",
    image: "photo photos picture pictures pic pics image images screenshot screenshots foto fotos imagen imagenes captura capturas",
  }).flatMap(([kind, words]) => words.split(" ").filter((w) => w !== "modulo").map((w) => [w, kind as FileKind] as const)),
);

/** Words an ask is made of that name no file: articles, pronouns, the asking itself, courtesy, time, and "file". */
const STOP = new Set(
  (
    // English
    "a an the this that these those it its them they their me my mine us our you your yours u i we he she him her his " +
    "please pls plz kindly can could would will mind just possibly maybe also again over across back through quick quickly " +
    "asap soon today tomorrow yesterday last week month year earlier before previous previously recent recently latest " +
    "new old other same one ones send sent sending resend resent resending share shared sharing forward forwarded " +
    "forwarding email emailed emailing mail mailed attach attached attachment attachments file files document documents " +
    "doc docs copy copies version thing things stuff hi hey hello hiya dear thanks thank morning afternoon evening there " +
    "here is are was were be been have has had do did does get got lost find found need needed want wanted like love " +
    "able let know wondering wonder if when once so as and or but to for from of on in at with by about " +
    // Spanish (folded: no accents)
    "el la los las lo le les un una unos unas este esta esto estos estas ese esa eso esos esas aquel aquella me te se " +
    "nos mi mis tu tus su sus de del al a en con por para que y o pero si cuando favor porfa porfavor otra otro vez " +
    "nuevo nueva puedes podrias podria puede pudieras podes podeis pueden podrian volver vuelve vuelves archivo " +
    "archivos documento documentos adjunto adjuntos adjunta copia copias hola buenas buenos dias tardes noches gracias " +
    "hoy ayer manana semana pasada pasado mes ano anterior ultimo ultima ya aun todavia cosa enviado enviaste mandaste " +
    "pasaste compartiste"
  ).split(" "),
);

/** Spanish forms of the asking verbs, every clitic on them ("enviarmelo", "mandame", "reenvias") */
const ES_VERB = /^(?:re)?(?:envi|mand|pas|compart)(?:a|ar|as|e|i|ame|anos|ia|ias|arme|arnos|irme|irnos|ime)?(?:l[oa]s?)?$/;
/** words that end what an ask names ("the agenda *for* the offsite", "la factura *de* marzo"): what follows describes it */
const ENDS_NAME = new Set("for from about with on in of to that which when by at since before after so because if as and or but you we i para de del sobre con en que a al desde por cuando porque si y o pero".split(" "));
/** "Don't resend it", "no need to send it again", "no me lo reenvíes": a verb under these is no ask */
const NEGATED = /\b(?:don't|dont|do not|doesn't|does not|never|not|no need to|no)\b/;
/** where the clause holding a verb starts: a stop, a conjunction or a subordinator ("let you know *before* we send it again") */
const CLAUSE_BREAK = /[,;:]|\b(?:and|but|or|before|after|when|once|until|unless|while|because|since|so that|that|y|pero|o|antes|despues|cuando|hasta|mientras|porque|que)\b/;
/** where what an ask names gives way to when it's wanted */
const TIMING = /\b(?:before|after|by|until|till|when|once|asap|antes|despues|hasta|cuando)\b/;
/** Words that pin which copy is meant ("v2", "the final", "March's"): a file must carry each the ask names. */
const MONTHS = new Set("january february march april may june july august september october november december sept enero febrero marzo abril mayo junio julio agosto septiembre setiembre octubre noviembre diciembre".split(" "));
const SUBJECT = /\b(?:(?:i|we|i'll|we'll|i'm|we're|i've|we've|i'd|we'd|let me|let us|let's)|(?:you|u))\b/g;
/** Who the last subject before a verb is: the writer ("me"), the reader ("you"), or nobody named. */
function nearestSubject(clause: string): "me" | "you" | null {
  let last: string | null = null;
  for (const [m] of clause.matchAll(SUBJECT)) last = m;
  return last === null ? null : /^(?:you|u)$/.test(last) ? "you" : "me";
}
const GREETING = /^\s*(?:hi|hey|hello|hiya|dear|good (?:morning|afternoon|evening)|hola|buenas|buenos dias|buenas tardes|buenas noches|estimad[oa]s?|querid[oa]s?)\b[^,]*,/;

const EN_VERB = String.raw`(?:re-?send|send|share|forward|e-?mail)`;
/** A request made of the reader, each with its verb in `v`. `guard`: one that could be the writer's own sending ("I'll resend it"). */
const ASKS: readonly { re: RegExp; guard?: true }[] = [
  // English
  { re: new RegExp(String.raw`\b(?:can|could|would|will)\s+(?:you|u)\b(?:\s+(?:please|pls|kindly|possibly|just|maybe|also|quickly))*\s+(?<v>${EN_VERB})\b`, "d") },
  { re: new RegExp(String.raw`\bif\s+(?:you|u)\s+(?:could|can|would)\s+(?:please\s+)?(?<v>${EN_VERB})\b`, "d") },
  { re: new RegExp(String.raw`\b(?:please|pls|plz|kindly)\s+(?<v>${EN_VERB})\b`, "d") },
  { re: /\bmind\s+(?<v>re-?sending|sending|sharing|forwarding)\b/d },
  { re: /^(?<v>send|forward|share|e-?mail)\s+(?:me|us|over|across|back)\b/d },
  { re: /\b(?<v>re-?send)\b/d, guard: true },
  { re: /\b(?<v>send|e-?mail|forward|share)\b.*\bagain\b/d, guard: true },
  // Spanish (folded)
  { re: /\b(?:me|nos)\s+(?:l[oa]s?\s+)?(?<v>(?:re)?(?:envias|mandas|pasas|compartes))\b/d },
  { re: /\b(?<v>(?:re)?(?:envia|manda|pasa|comparti)(?:me|nos)(?:l[oa]s?)?)\b/d },
  { re: /\b(?:puedes|podrias|podria|puede|pudieras|podes|podeis|pueden|podrian)\s+(?:por\s+favor\s+)?(?:volver\s+a\s+)?(?<v>(?:re)?(?:enviar|mandar|pasar|compartir)(?:me|nos)?(?:l[oa]s?)?)\b/d },
  { re: /\b(?:me|nos)\s+(?:l[oa]s?\s+)?(?:puedes|podrias|podria|puede|pudieras|podes)\s+(?:volver\s+a\s+)?(?<v>(?:re)?(?:enviar|mandar|pasar|compartir))\b/d },
  { re: /\bvuelves?\s+a\s+(?<v>(?:enviar|mandar|pasar)(?:me|nos)?(?:l[oa]s?)?)\b/d },
];

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}+/gu, "").replace(/’/g, "'").toLowerCase();

/** What the asker wrote in this message, without what they quote or their signature: where an ask is looked for. */
export const askedFileText = (body: string): string => writtenText(body);

/** "W-9", "Q 3": a short letter group and the number after it are one name (`w9`, `q3`). */
function joinCodes(parts: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const next = parts[i + 1];
    if (/^\p{L}{1,2}$/u.test(parts[i]!) && next !== undefined && /^\d+$/.test(next)) { out.push(parts[i]! + next); i++; }
    else out.push(parts[i]!);
  }
  return out;
}

/** Content words in order, folded; "W-9" is `w9`, a contraction or a lone number or letter names nothing. */
function tokens(text: string): string[] {
  const raw: string[] = [];
  for (const [word] of text.matchAll(/[\p{L}\p{N}]+(?:['\-_.][\p{L}\p{N}]+)*/gu)) {
    if (word.includes("'")) continue;
    raw.push(...joinCodes(word.split(/[-_.]/)));
  }
  return joinCodes(raw).filter((w) => !/^\d+$/.test(w) && (w.length >= 2 || /\d/.test(w)));
}

/** "version 2" is `v2`; "Q 3" is `q3` (a short letter group and its number, read as one word) */
const joinSpaced = (text: string) =>
  text.replace(/\b(?:version|versio|ver)\s+(\d+)\b/g, "v$1").replace(/\b(\p{L}{1,2})\s+(\d+)\b/gu, (all, letters: string, n: string) => (STOP.has(letters) ? all : letters + n));

function naming(text: string, stopAtName: boolean): FileAsk {
  const words: string[] = [];
  const kinds: FileKind[] = [];
  for (const w of joinSpaced(text).match(/[\p{L}\p{N}'\-_.]+|[,;:]/gu) ?? []) {
    if (/^[,;:]$/.test(w)) { if (stopAtName) break; continue; }
    if (stopAtName && ENDS_NAME.has(w) && (words.length || kinds.length)) break;
    for (const t of tokens(w)) {
      const kind = KIND_WORDS.get(t);
      if (kind) { if (!kinds.includes(kind)) kinds.push(kind); continue; }
      if (STOP.has(t) || ES_VERB.test(t)) continue;
      if (!words.includes(t)) words.push(t);
    }
  }
  return { words, kinds };
}

/** One sentence's ask, or null. */
function sentenceAsk(raw: string): FileAsk | null {
  const sentence = fold(raw).trim();
  if (!sentence) return null;
  const lead = sentence.replace(GREETING, "").trimStart();
  let best: { start: number; end: number; text: string } | null = null;
  for (const { re, guard } of ASKS) {
    const text = re.source.startsWith("^") ? lead : sentence;
    const m = re.exec(text);
    const at = m?.indices?.groups?.v;
    if (!m || !at) continue;
    // a negation up to the last stop is a refusal ("I don't think that you need to resend it"); with `guard`, the subject
    // nearest the verb in its own clause decides whose sending it is ("I told you I would resend it": mine)
    const before = text.slice(0, at[0]);
    if (NEGATED.test(before.split(/[,;:]|\bbut\b|\bpero\b/).pop() ?? "")) continue;
    if (guard && nearestSubject(before.split(CLAUSE_BREAK).pop() ?? "") === "me") continue;
    if (!best || m.index < best.start || (text === sentence && best.text !== sentence && m.index <= best.start)) best = { start: text === sentence ? m.index : m.index + (sentence.length - lead.length), end: at[1] + (text === sentence ? 0 : sentence.length - lead.length), text };
  }
  if (!best) return null;
  const after = naming(sentence.slice(best.end), true);
  if (after.words.length || after.kinds.length) {
    // "the invoice for March", "the PDF for March": what describes it past the name still pins the copy, up to when
    // it's wanted ("before the final deadline" pins nothing)
    const describing = sentence.slice(best.end).split(TIMING)[0]!;
    for (const t of tokens(describing)) if ((VERSION.test(t) || MONTHS.has(t)) && !STOP.has(t) && !after.words.includes(t)) after.words.push(t);
    return after;
  }
  // "The W-9 you sent, could you resend it?": the name comes first; a greeting's name is nobody's file
  return naming(sentence.slice(0, best.start).replace(GREETING, ""), false);
}

/**
 * Plan 434: whether a message asks the reader to send (or send again) a file, and what it names. Pass it what the asker
 * wrote (`askedFileText`). The first ask that names something wins; else the first that names nothing.
 */
export function readFileAsk(text: string): FileAsk | null {
  let unnamed: FileAsk | null = null;
  for (const sentence of text.slice(0, 64 * 1024).split(/(?<=[.!?])\s+|\n+|[¿¡]/)) {
    const ask = sentenceAsk(sentence);
    if (!ask) continue;
    if (ask.words.length) return ask;
    unnamed ??= ask;
  }
  return unnamed;
}

const VERSION = /^(?:v\d+|rev\d*|r\d+|final|draft|borrador|copy|copia|definitivo|def|new|nuevo|old)$/;
/** a word of the ask every offered file must carry: a version, a month, a code with a number ("v2", "march", "q3") */
function pins(w: string): boolean {
  return VERSION.test(w) || MONTHS.has(w) || /\d/.test(w);
}

interface Named { words: string[]; compact: string; identity: string }

const extensionOf = (filename: string) => /\.([a-z0-9]{1,5})$/i.exec(filename)?.[1]?.toLowerCase() ?? "";

/** A file's name as words. `versions`: the ask names one ("v2", "the final one"), so they tell files apart. */
function named(filename: string, versions: boolean): Named {
  const ext = extensionOf(filename);
  const stem = ext ? filename.slice(0, -(ext.length + 1)) : filename;
  const all = joinCodes(fold(stem.replace(/(?<=[\p{Ll}\p{N}])(?=\p{Lu})/gu, " ")).split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  const words = all.filter((w) => (versions || !VERSION.test(w)) && !/^\d+$/.test(w) && (w.length >= 2 || /\d/.test(w)));
  const compact = all.join("");
  return { words, compact, identity: `${words.length ? words.join(" ") : compact}.${ext}` };
}

/** "invoices", "invoice", "addresses": a word and its plural are one */
const forms = (w: string) => [w, ...(w.length > 3 && w.endsWith("s") ? [w.slice(0, -1)] : []), ...(w.length > 4 && w.endsWith("es") ? [w.slice(0, -2)] : [])];
const same = (a: string, b: string) => forms(a).some((x) => forms(b).includes(x));
const meansSomething = (w: string) => w.length >= 4 || /\d/.test(w);

const picture = (f: SentFilePart) => !!f.contentId && f.mime.toLowerCase().startsWith("image/");
const ofKinds = (f: SentFilePart, kinds: readonly FileKind[]) => !kinds.length || kinds.some((k) => KIND_EXTENSIONS[k].includes(extensionOf(f.filename)));

/**
 * Plan 434: the one file to offer for an ask, or null when none answers it clearly. `sent`: newest first, as
 * `attachments.sentFiles` returns them. `threadId`: the conversation replied in (an ask that names nothing is about what
 * was sent there). `has`: a file the draft already carries (the ask is answered: nothing is offered).
 */
export function pickSentFile(ask: FileAsk, sent: readonly SentFiles[], threadId: number, o: { has?: (f: SentFilePart) => boolean } = {}): SentFileChoice | null {
  const held = (group: readonly SentFileChoice[]) => !!o.has && group.some((c) => o.has!(c.file));
  if (!ask.words.length) {
    // what was sent here, newest first; a picture with a Content-ID (a signature's logo) only when pictures are asked for
    for (const message of sent) {
      if (message.threadId !== threadId) continue;
      const files = message.files.filter((f) => ofKinds(f, ask.kinds) && (ask.kinds.includes("image") || !picture(f)));
      if (!files.length) continue;
      const only = files.length === 1 ? [{ message, file: files[0]! }] : null;
      return only && !held(only) ? only[0]! : null;
    }
    return null;
  }
  const versions = ask.words.some((w) => VERSION.test(w));
  // one file sent more than once, or in versions ("Proposal_v2", "Proposal_v3"): its newest copy stands for it
  const groups = new Map<string, { names: Named; all: SentFileChoice[] }>();
  for (const message of sent) {
    for (const file of message.files) {
      if (!ofKinds(file, ask.kinds)) continue;
      const names = named(file.filename, versions);
      const group = groups.get(names.identity);
      if (group) group.all.push({ message, file });
      else groups.set(names.identity, { names, all: [{ message, file }] });
    }
  }
  const needed = Math.max(1, Math.ceil(ask.words.length / 2));
  const pinned = ask.words.filter(pins);
  const carries = (g: Named, w: string) => g.words.some((fw) => same(w, fw)) || (meansSomething(w) && g.compact.includes(w));
  // a pin is a whole word of the name: "v2" is never "v20", "march" never "marching"
  const carriesPin = (g: Named, w: string) => g.words.some((fw) => fw === w);
  const scored = [...groups.values()]
    .map((g) => {
      const score = ask.words.filter((w) => carries(g.names, w)).length;
      const coverage = g.names.words.length ? g.names.words.filter((fw) => ask.words.some((w) => same(w, fw))).length / g.names.words.length : 1;
      return { g, score, coverage };
    })
    // "Proposal v2" never offers Proposal_v3, "the invoice for March" never April's
    .filter((s) => s.score >= needed && pinned.every((w) => carriesPin(s.g.names, w)))
    .sort((a, b) => b.score - a.score || b.coverage - a.coverage);
  const [top, next] = scored;
  if (!top || (next && next.score === top.score && next.coverage === top.coverage)) return null;
  return held(top.g.all) ? null : top.g.all[0]!;
}

/** Plan 434 (revision): how many files the model reads for one ask. */
export const FILE_ASK_CANDIDATES = 20;

/**
 * Plan 434 (revision): the files a model is asked to choose among, in order: this conversation's first (newest first),
 * then the newest from elsewhere, at most `limit`. A file sent twice is one only when its name, size and recipients all
 * match (Codex critique 6): the newest copy stands for it. `before`: when the asker wrote; what was sent after can't be
 * what they ask for.
 */
export function fileAskCandidates(sent: readonly SentFiles[], threadId: number, o: { before?: number; limit?: number } = {}): SentFileChoice[] {
  const limit = o.limit ?? FILE_ASK_CANDIDATES;
  const seen = new Set<string>();
  const out: SentFileChoice[] = [];
  const add = (message: SentFiles) => {
    if (o.before !== undefined && message.date > o.before) return;
    for (const file of message.files) {
      if (out.length >= limit) return;
      const same = JSON.stringify([file.filename, file.size, [...message.recipients].sort()]);
      if (seen.has(same)) continue;
      seen.add(same);
      out.push({ message, file });
    }
  };
  for (const message of sent) if (message.threadId === threadId) add(message);
  for (const message of sent) if (message.threadId !== threadId) add(message);
  return out;
}
