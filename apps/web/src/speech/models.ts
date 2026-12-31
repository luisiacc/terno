import { getLocale, localeTag } from "@terno/i18n";
import { SPEECH_PACKS, speechPack, type AppleSpeechLanguage, type SpeechPack, type SpeechPackResult } from "@terno/core/speech";
import { create } from "zustand";
import { readStorage, writeStorage } from "~/lib/storage";
import { speechHost } from "./host";

/**
 * Plan 587: which model listens, and in which language. This device's own choice, as the models are. What's on the
 * computer is read when dictation or Settings → Speech first needs it, never before.
 */
export const APPLE = "apple";

export interface SpeechChoice {
  /** `apple`, or a pack's id */
  model: string;
  /** a language of that model's, BCP 47 */
  language: string;
}

interface SpeechModels {
  /** null: not read yet */
  installed: readonly string[] | null;
  apple: readonly AppleSpeechLanguage[];
  /** what was picked; what listens is `choiceOf` (a removed model's choice is kept for nothing) */
  picked: SpeechChoice | null;
  /** bytes so far, by pack */
  downloading: Readonly<Record<string, number>>;
  /** how the last download of a pack went wrong */
  failed: Readonly<Record<string, Exclude<SpeechPackResult, "done" | "cancelled">>>;
}

const KEY = "terno:speech";

function readPicked(): SpeechChoice | null {
  try {
    const v = JSON.parse(readStorage(KEY) ?? "null") as Partial<SpeechChoice> | null;
    return typeof v?.model === "string" && typeof v.language === "string" ? { model: v.model, language: v.language } : null;
  } catch {
    return null;
  }
}

export const useSpeech = create<SpeechModels>(() => ({ installed: null, apple: [], picked: readPicked(), downloading: {}, failed: {} }));

const base = (tag: string) => tag.split("-")[0]!.toLowerCase();

/** The person's languages, best first: the app's own (in their region, when the system names one), then the system's. */
export function wantedLanguages(): string[] {
  const system = typeof navigator === "undefined" ? [] : [...(navigator.languages ?? [])];
  const app = localeTag(getLocale());
  return [...new Set([...system.filter((l) => base(l) === base(app)), app, ...system])];
}

/** The language of `offered` that fits best, or null when none of the person's is there. */
export function bestLanguage(offered: readonly string[], wanted: readonly string[]): string | null {
  for (const w of wanted) {
    const same = offered.filter((o) => base(o) === base(w));
    if (same.length) return same.find((o) => o.toLowerCase() === w.toLowerCase()) ?? same[0]!;
  }
  return null;
}

export const languagesOf = (model: string, apple: readonly AppleSpeechLanguage[]): readonly string[] => (model === APPLE ? apple.map((l) => l.tag) : (speechPack(model)?.languages.map((l) => l.tag) ?? []));

/** The language in the pack's own words for it (`nb` is `no-Bokmål` there). */
export const modelLanguage = ({ model, language }: SpeechChoice): string => speechPack(model)?.languages.find((l) => l.tag === language)?.code ?? language;

/** What listens now: what was picked while it's here, else Apple's, else the first model here that has the person's language. */
export function choiceOf({ installed, apple, picked }: Pick<SpeechModels, "installed" | "apple" | "picked">, wanted: readonly string[] = wantedLanguages()): SpeechChoice | null {
  const here = [...(apple.length ? [APPLE] : []), ...(installed ?? [])];
  if (picked && here.includes(picked.model)) {
    const languages = languagesOf(picked.model, apple);
    return { model: picked.model, language: languages.includes(picked.language) ? picked.language : (bestLanguage(languages, wanted) ?? languages[0]!) };
  }
  for (const model of here) {
    const language = bestLanguage(languagesOf(model, apple), wanted);
    if (language) return { model, language };
  }
  return here[0] ? { model: here[0], language: languagesOf(here[0], apple)[0]! } : null;
}

/** The packs not here yet, the person's languages first; how many of them are those. */
export function offeredPacks(installed: readonly string[], wanted: readonly string[] = wantedLanguages()): { packs: SpeechPack[]; suggested: number } {
  const bases = [...new Set(wanted.map(base))];
  const rank = (p: SpeechPack) => {
    const at = bases.findIndex((b) => p.languages.some((l) => base(l.tag) === b));
    // of two packs with a language, the one with more of theirs, then the one with more languages
    return at < 0 ? Infinity : at * 100 - bases.filter((b) => p.languages.some((l) => base(l.tag) === b)).length * 10 - p.languages.length;
  };
  const packs = SPEECH_PACKS.filter((p) => !installed.includes(p.id));
  const ranked = packs.map((p) => ({ p, r: rank(p) }));
  ranked.sort((a, b) => (a.r === b.r ? 0 : a.r - b.r));
  return { packs: ranked.map((x) => x.p), suggested: ranked.filter((x) => x.r !== Infinity).length };
}

let reading: Promise<void> | null = null;

/** Reads what's on this computer; `again`: Settings opened, so what changed since shows. */
export function loadSpeech(again = false): Promise<void> {
  if (!again && useSpeech.getState().installed) return Promise.resolve();
  return (reading ??= Promise.all([speechHost().packs().catch(() => []), speechHost().appleLanguages().catch(() => [])])
    .then(([installed, apple]) => useSpeech.setState({ installed, apple }))
    .finally(() => (reading = null)));
}

export function pickSpeech(choice: SpeechChoice): void {
  writeStorage(KEY, JSON.stringify(choice));
  useSpeech.setState({ picked: choice });
}

/** Another model: in the language spoken now when it has it. */
export function pickModel(model: string): void {
  const s = useSpeech.getState();
  const languages = languagesOf(model, s.apple);
  const now = choiceOf(s);
  const language = bestLanguage(languages, [...(now ? [now.language] : []), ...wantedLanguages()]) ?? languages[0];
  if (language) pickSpeech({ model, language });
}

const without = <V>(of: Readonly<Record<string, V>>, id: string): Record<string, V> => Object.fromEntries(Object.entries(of).filter(([k]) => k !== id));

export async function getPack(id: string): Promise<SpeechPackResult> {
  const host = speechHost();
  if (id in useSpeech.getState().downloading) return "cancelled";
  useSpeech.setState((s) => ({ downloading: { ...s.downloading, [id]: 0 }, failed: without(s.failed, id) }));
  const off = host.onProgress((of, received) => of === id && useSpeech.setState((s) => (id in s.downloading ? { downloading: { ...s.downloading, [id]: received } } : s)));
  const result = await host.get(id).catch((): SpeechPackResult => "failed");
  off();
  // the first model to come is the one that listens
  const alone = result === "done" && choiceOf(useSpeech.getState()) === null;
  useSpeech.setState((s) => ({
    downloading: without(s.downloading, id),
    ...(result === "done" ? { installed: [...(s.installed ?? []).filter((i) => i !== id), id] } : {}),
    ...(result !== "done" && result !== "cancelled" ? { failed: { ...s.failed, [id]: result } } : {}),
  }));
  if (alone) pickModel(id);
  return result;
}

/** Chosen before it was here: it listens once it comes, unless something else was chosen meanwhile. */
export async function getAndPick(id: string): Promise<void> {
  const { picked } = useSpeech.getState();
  if ((await getPack(id)) === "done" && useSpeech.getState().picked === picked) pickModel(id);
}

export const cancelPack = (id: string): void => speechHost().cancel(id);

export async function removePack(id: string): Promise<boolean> {
  if (!(await speechHost().remove(id).catch(() => false))) return false;
  useSpeech.setState((s) => ({ installed: (s.installed ?? []).filter((i) => i !== id) }));
  return true;
}
