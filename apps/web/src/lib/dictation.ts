import { DictationSession, FINISH_MS, activePhase } from "@terno/client/dictation";
import { t, type TextKey } from "@terno/i18n";
import type { RecognizerEvent } from "@terno/core/speech";
import { create } from "zustand";
import { popupOpen } from "~/components/composer/controller";
import { imeKey } from "~/lib/ime-escape";
import { exposeForTests } from "~/lib/render-probe";
import { openSettings } from "~/lib/settings-place";
import { snack } from "~/lib/snack";
import { speechHost } from "~/speech/host";
import { openMicrophone, type MicrophoneEvents } from "~/speech/microphone";
import { listeningOn, loadMicrophones, openPicked, rememberMicrophone, SYSTEM, useMicrophones } from "~/speech/microphones";
import { APPLE, choiceOf, loadSpeech, modelLanguage, useSpeech, type SpeechChoice } from "~/speech/models";
import { appleRecognizer, tinyRecognizer } from "~/speech/recognizers";
import { ComputerSpeech, type SourceDeps } from "~/speech/source";

/**
 * Plan 587: dictation where one types: a draft, and Ask. One microphone, so one place at a time: starting in another ends
 * the first, its words kept. A place shows what's being heard and takes each finished phrase; how is its own. Esc ends it
 * and keeps the words, before anything else Esc does. Nothing of what's heard is stored or logged here.
 */
export interface DictationPlace {
  id: string;
  /** spellings to expect (a draft's recipients) */
  names?: () => string[];
  /** what's being heard, whole ("" before a word); `hint` says what's going on until then */
  show(words: string, hint: string): void;
  commit(phrase: string): void;
  /** what this dictation wrote goes, and what it replaced is back */
  discard(): void;
  /** over: nothing more is shown */
  end(): void;
  /** the page goes to Settings to add a model: what's typed is kept there */
  leaving?(): void;
  /** said in the place itself (Ask's dialog covers the snacks) */
  inPlace?: boolean;
  /** a one-line field whose Return asks: Return ends dictation first, then is the field's own, with the last words in */
  returns?: () => HTMLElement | null;
}

interface DictationView {
  /** where it's listening */
  place: string | null;
  phase: "starting" | "listening" | "finishing" | null;
  /** the model has loaded */
  ready: boolean;
  problem: { place: string; text: string; settings: boolean } | null;
}

export const useDictation = create<DictationView>(() => ({ place: null, phase: null, ready: false, problem: null }));

const hintOf = (ready: boolean) => t(ready ? "dictation.listening" : "dictation.gettingReady");
/** What an empty field says while it listens, instead of its own placeholder. */
export const useDictationHint = (id: string): string | null => useDictation((s) => (s.place === id && s.phase === "listening" ? hintOf(s.ready) : null));

/** Loading a model for the first time can take this long (macOS sets Apple's up): Stop waits for the words said meanwhile. */
const LOADING_FINISH_MS = 30_000;

interface Current {
  place: DictationPlace;
  session: DictationSession | null;
  source?: ComputerSpeech;
  /** Return is waiting for the last words */
  returning?: boolean;
}
let current: Current | null = null;
/** e2e's stand-in for the microphone and the model (`exposeForTests`) */
const stand: { in: { choice: SpeechChoice; deps: SourceDeps } | null } = { in: null };

function depsFor(choice: SpeechChoice): SourceDeps {
  const host = speechHost();
  return {
    permission: () => host.microphone(),
    microphone: openPicked(openMicrophone),
    recognizer: (o) => (choice.model === APPLE ? appleRecognizer(host, o) : tinyRecognizer(() => host.read(choice.model), { ...o, language: modelLanguage(choice) })),
  };
}

const PROBLEMS: Readonly<Record<string, TextKey>> = { denied: "dictation.denied", audio: "dictation.noMicrophone", model: "dictation.noModel", unavailable: "dictation.noModel" };

function sayProblem(place: DictationPlace, code: string): void {
  const text = t((PROBLEMS[code] ?? "dictation.failed") as "dictation.failed");
  showProblem(place, text, code === "denied");
}

function showProblem(place: DictationPlace, text: string, settings = false): void {
  if (place.inPlace) return useDictation.setState({ problem: { place: place.id, text, settings } });
  snack.error(text, settings ? { action: { label: t("dictation.openSettings"), onClick: openMicrophoneSettings } } : {});
}

export function openMicrophoneSettings(): void {
  void speechHost().openMicrophoneSettings();
}

function over(mine: Current): void {
  if (current !== mine) return;
  current = null;
  window.removeEventListener("keydown", onKey, true);
  mine.session?.end();
  mine.place.end();
  useDictation.setState({ place: null, phase: null, ready: false, problem: null });
}

/** The microphone's button: starts here, or stops. */
export async function toggleDictation(place: DictationPlace): Promise<void> {
  if (current?.place.id === place.id) return stopDictation();
  flushDictation();
  const mine: Current = { place, session: null };
  current = mine;
  window.addEventListener("keydown", onKey, true);
  useDictation.setState({ place: place.id, phase: "starting", ready: false, problem: null });
  if (!stand.in) await loadSpeech();
  if (current !== mine) return;
  const choice = stand.in?.choice ?? choiceOf(useSpeech.getState());
  if (!choice) {
    over(mine);
    place.leaving?.();
    return openSettings("speech");
  }
  const deps = stand.in?.deps ?? depsFor(choice);
  const source = new ComputerSpeech({
    ...deps,
    recognizer: (o) =>
      deps.recognizer({
        ...o,
        on: (event) => {
          o.on(event);
          if (event.type === "ready" && current === mine) {
            useDictation.setState({ ready: true });
            show();
          }
        },
      }),
  });
  const session = new DictationSession(source, {
    locale: () => choice.language,
    commit: (phrase) => place.commit(phrase),
    finishMs: () => (source.ready ? FINISH_MS : LOADING_FINISH_MS),
  });
  mine.session = session;
  mine.source = source;
  const show = () => place.show(session.state.ghost, hintOf(source.ready));
  session.subscribe(() => {
    if (current !== mine) return;
    const phase = activePhase(session.state.phase);
    if (phase) {
      useDictation.setState({ phase });
      return phase === "starting" ? undefined : show();
    }
    const { phase: ended, code } = session.state;
    over(mine);
    if (ended !== "idle") sayProblem(place, ended === "failed" ? (code ?? "failed") : ended);
  });
  await session.start(place.names?.());
}

/** Done: the last words come in, then it ends. */
export function stopDictation(): void {
  const mine = current;
  if (!mine) return;
  if (mine.session?.active) mine.session.stop();
  else over(mine);
}

export const dictatingIn = (id: string): boolean => current?.place.id === id;

/** Send, Return: resolved once every word said is in; false when it was cut off, failed or was typed over instead. */
export async function settleDictation(id: string): Promise<boolean> {
  if (!dictatingIn(id)) return true;
  const session = current?.session;
  if (session) return session.settle();
  stopDictation();
  return true;
}

/** Something that can't wait (the draft closes, the app quits): what's been heard goes in now, unfinished as it is. */
export function flushDictation(id?: string): void {
  const mine = current;
  if (!mine || (id !== undefined && mine.place.id !== id)) return;
  mine.session?.flush();
  over(mine);
}

/** The words are already where they belong (typing went on in them): ends without adding any. */
export function dropDictation(id: string): void {
  if (dictatingIn(id)) over(current!);
}

/** Discard (plan 588): what was said goes, landed or not. */
export function discardDictation(id: string): void {
  const mine = current;
  if (!mine || mine.place.id !== id) return;
  mine.place.discard();
  over(mine);
}

/** Another microphone, now and from now on (plan 589): what's being said goes on. */
export async function pickMicrophone(id: string): Promise<void> {
  const mine = current;
  const { devices, picked: before } = useMicrophones.getState();
  const device = devices.find((d) => d.id === id) ?? null;
  // at once: of two picked quickly, the last one stays
  rememberMicrophone(device);
  if (mine) useDictation.setState({ problem: null });
  const moved = await mine?.source?.move(id);
  if (moved === "moved") listeningOn(device?.id ?? SYSTEM);
  if (moved !== "failed") return;
  if (useMicrophones.getState().picked === device) rememberMicrophone(before);
  if (mine && current === mine) showProblem(mine.place, t("dictation.microphone.failed"));
  void loadMicrophones();
}

const quiet = () => () => {};
/** The voice's loudness, for the wave: drawn as it comes, never through React. */
export const subscribeLevel = (listener: (level: number) => void): (() => void) => current?.session?.subscribeLevel(listener) ?? quiet();

function onKey(e: KeyboardEvent): void {
  const mine = current;
  // an open menu's Esc closes it
  if (!mine || imeKey(e) || popupOpen()) return;
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopImmediatePropagation();
    return stopDictation();
  }
  const field = mine.place.returns?.();
  if (e.key !== "Enter" || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || !field || e.target !== field) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (mine.returning) return;
  mine.returning = true;
  void settleDictation(mine.place.id).then((whole) => {
    // every word in, still there and still theirs: Return as if pressed now
    if (whole && document.activeElement === field && (field as HTMLInputElement).value.trim()) field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true, cancelable: true }));
  });
}

/** Test builds: a microphone and a model the test plays (`hear`), so a run needs neither. */
const heard: { on: ((e: RecognizerEvent) => void) | null; mic: MicrophoneEvents | null; last: string; names: string[] } = { on: null, mic: null, last: "", names: [] };
exposeForTests({
  speechStandIn: (o: { denied?: boolean; slow?: boolean; /** Stop waits until the test says `done` */ hold?: boolean; /** a microphone that doesn't open */ broken?: string } = {}) =>
    void (stand.in = {
      choice: { model: APPLE, language: "en-US" },
      deps: {
        permission: async () => (o.denied ? "denied" : "granted"),
        microphone: openPicked(async (events, _signal, device) => {
          if (device !== undefined && device === o.broken) throw new Error("broken");
          heard.mic = events;
          return { finish: async () => true, close: () => void (heard.mic === events && (heard.mic = null)) };
        }),
        recognizer: ({ on, names }) => {
          Object.assign(heard, { on, names, last: "" });
          if (!o.slow) queueMicrotask(() => on({ type: "ready" }));
          return {
            push: () => {},
            finish: () => {
              if (o.hold) return;
              if (heard.last) on({ type: "final", text: heard.last });
              on({ type: "done" });
            },
            cancel: () => void (heard.on = null),
          };
        },
      },
    }),
  hear: (e: RecognizerEvent) => {
    if (e.type === "partial") heard.last = e.text;
    if (e.type === "final") heard.last = "";
    heard.on?.(e);
  },
  hearLevel: (level: number) => heard.mic?.samples(new Float32Array(1024).fill(level)),
  speechState: () => ({ microphone: heard.mic !== null, names: heard.names, device: useMicrophones.getState().active }),
});
