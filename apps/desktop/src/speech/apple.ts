/**
 * Plan 587: Apple's recognizer, native/terno-speech.swift, run by main for one page at a time. The page's samples go to
 * its stdin and its lines come back as events. The names to expect are its first line of input, never an argument.
 */
import type { AppleSpeechLanguage, RecognizerEvent } from "@terno/core/speech";
import { LineSplitter } from "../contacts";

export interface SpeechChild {
  stdin: { write(data: string | Uint8Array): boolean; end(): unknown; on(e: "error", l: () => void): unknown; writableLength: number } | null;
  stdout: { setEncoding(e: "utf8"): unknown; on(e: "data", l: (chunk: string) => void): unknown } | null;
  on(e: "close", l: (code: number | null) => void): unknown;
  on(e: "error", l: (error: Error) => void): unknown;
  kill(signal?: NodeJS.Signals): unknown;
}

export interface AppleSpeechDeps {
  /** null: this build or this system has none */
  path: string | null;
  spawn(command: string, args: string[], options: { stdio: ["pipe", "pipe", "ignore"] }): SpeechChild;
}

/** samples waiting for a recognizer that takes none: about two minutes, then it isn't coming */
const MAX_WAITING = 4 * 1024 * 1024;
/** how long asking for the languages may take */
const LANGUAGES_MS = 20_000;
const TAG = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/;

/** One line of the helper's, or null when it isn't one. */
export function recognizerEvent(line: string): RecognizerEvent | null {
  let v: { type?: unknown; text?: unknown; code?: unknown };
  try {
    v = JSON.parse(line) as typeof v;
  } catch {
    return null;
  }
  if (v?.type === "ready" || v?.type === "done") return { type: v.type };
  if ((v?.type === "partial" || v?.type === "final") && typeof v.text === "string") return { type: v.type, text: v.text };
  if (v?.type === "error") return { type: "error", code: typeof v.code === "string" ? v.code : "recognizer" };
  return null;
}

interface Run<O> {
  owner: O;
  id: number;
  child: SpeechChild;
  tell: (event: RecognizerEvent) => void;
}

export class AppleSpeech<O extends object> {
  private run: Run<O> | null = null;
  private asked: Promise<AppleSpeechLanguage[]> | null = null;

  constructor(private readonly deps: AppleSpeechDeps) {}

  /** Asked again each time Settings wants them: a model macOS fetched since is ready now. */
  languages(): Promise<AppleSpeechLanguage[]> {
    const { path } = this.deps;
    if (!path) return Promise.resolve([]);
    return (this.asked ??= new Promise<AppleSpeechLanguage[]>((resolve) => {
      const child = this.deps.spawn(path, ["languages"], { stdio: ["pipe", "pipe", "ignore"] });
      let text = "";
      const timer = setTimeout(() => child.kill("SIGKILL"), LANGUAGES_MS);
      child.stdin?.on("error", () => {});
      child.stdout?.setEncoding("utf8");
      child.stdout?.on("data", (chunk) => {
        if (text.length < 64 * 1024) text += chunk;
      });
      const end = () => {
        clearTimeout(timer);
        resolve(parseLanguages(text));
      };
      child.on("error", end);
      child.on("close", end);
    }).finally(() => (this.asked = null)));
  }

  start(owner: O, id: number, tag: string, names: readonly string[], tell: (event: RecognizerEvent) => void): boolean {
    const { path } = this.deps;
    if (!path || !TAG.test(tag)) return false;
    this.drop();
    const child = this.deps.spawn(path, ["listen", tag], { stdio: ["pipe", "pipe", "ignore"] });
    const run: Run<O> = { owner, id, child, tell };
    this.run = run;
    const lines = new LineSplitter();
    let over = false;
    const say = (event: RecognizerEvent) => {
      if (over || this.run !== run) return;
      if (event.type === "done" || event.type === "error") {
        over = true;
        this.run = null;
      }
      tell(event);
    };
    child.stdin?.on("error", () => {});
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk) => {
      for (const line of lines.push(chunk)) {
        const event = recognizerEvent(line);
        if (event) say(event);
      }
    });
    // gone without a last word (a crash): what was heard stays, and the page is told
    child.on("error", () => say({ type: "error", code: "recognizer" }));
    child.on("close", () => say({ type: "error", code: "recognizer" }));
    child.stdin?.write(`${JSON.stringify({ names })}\n`);
    return true;
  }

  audio(owner: O, id: number, samples: Uint8Array): void {
    const run = this.mine(owner, id);
    if (!run?.child.stdin) return;
    if (run.child.stdin.writableLength > MAX_WAITING) {
      this.drop();
      run.tell({ type: "error", code: "recognizer" });
      return;
    }
    run.child.stdin.write(samples);
  }

  finish(owner: O, id: number): void {
    this.mine(owner, id)?.child.stdin?.end();
  }

  cancel(owner: O, id: number): void {
    if (this.mine(owner, id)) this.drop();
  }

  /** the page went (closed, reloaded, crashed), or the app is quitting */
  leave(owner?: O): void {
    if (!owner || this.run?.owner === owner) this.drop();
  }

  private mine(owner: O, id: number): Run<O> | null {
    return this.run && this.run.owner === owner && this.run.id === id ? this.run : null;
  }

  private drop(): void {
    const run = this.run;
    this.run = null;
    run?.child.kill("SIGKILL");
  }
}

function parseLanguages(text: string): AppleSpeechLanguage[] {
  try {
    const list = JSON.parse(text) as unknown;
    if (!Array.isArray(list)) return [];
    return list.flatMap((l: { tag?: unknown; ready?: unknown }) => (typeof l?.tag === "string" && TAG.test(l.tag) ? [{ tag: l.tag, ready: l.ready === true }] : []));
  } catch {
    return [];
  }
}
