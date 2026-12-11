/**
 * The worker's side of body preparation, apart from the host's (body-preparation.ts) so a worker bundle carries it alone
 * (plan 376 step 5: the phone's bundle was 1.1 MB with the host's errors and their catalog). It imports nothing, and
 * `browserBodyPreparationFactory` and the desktop's driver send it as source (`toString()`).
 */
export type PreparationScope = { onmessage: ((event: { data: { type: string; value?: Uint16Array } }) => void) | null; postMessage(value: unknown, transfer?: ArrayBuffer[]): void };

/** Runs in an isolated worker (its global scope), or on a `scope` in the caller's thread; one input/output part is acknowledged at a time. */
export function bodyPreparationWorkerMain(scope?: PreparationScope): void {
  const host = scope ?? (globalThis as unknown as PreparationScope);
  const levels: (string | undefined)[] = [];
  let resume: (() => void) | undefined;
  host.onmessage = (event) => {
    const message = event.data;
    if (message.type === "ack") { const next = resume; resume = undefined; next?.(); return; }
    if (message.type === "part") {
      let text = String.fromCharCode(...message.value!), level = 0;
      while (levels[level] !== undefined) { text = levels[level]! + text; levels[level] = undefined; level++; }
      levels[level] = text;
      host.postMessage({ type: "ack" });
      return;
    }
    if (message.type !== "end") return;
    void (async () => {
      let text = "";
      for (let i = levels.length - 1; i >= 0; i--) if (levels[i] !== undefined) text += levels[i];
      levels.length = 0;
      const folded = text.normalize("NFD").replace(/(\p{Script=Latin})[\u0300-\u036f]+/gu, "$1").normalize("NFC").toLowerCase();
      text = "";
      const words = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu;
      let part = new Uint16Array(32768), at = 1;
      const flush = async () => {
        const output = at === part.length ? part : part.slice(0, at);
        const acknowledged = new Promise<void>((resolve) => { resume = resolve; });
        host.postMessage({ type: "tokens", value: output }, [output.buffer]);
        await acknowledged;
        part = new Uint16Array(32768); at = 0;
      };
      for (let match; (match = words.exec(folded));) {
        const token = match[0];
        for (let i = 0; i <= token.length; i++) {
          part[at++] = i === token.length ? 0 : token.charCodeAt(i);
          if (at === part.length) await flush();
        }
      }
      if (at) await flush();
      host.postMessage({ type: "done" });
    })().catch(() => host.postMessage({ type: "fault" }));
  };
}
