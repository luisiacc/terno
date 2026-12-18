/**
 * Plan 375 (Neon's review, 11): an Undo is a token run once, on every host: z / ⌘Z and a snack's button on the desktop,
 * the snack's button on the phone. `running` while it works and `done` after; a failure makes it `ready` again (the undos
 * are idempotent), so the snack can offer it again.
 */
export interface Undo {
  readonly run: () => unknown;
  state: "ready" | "running" | "done";
  /** plan 496: told once it has undone, whoever ran it (z, the snack, a row's own tick); never when it failed */
  undone?: () => void;
}

export const createUndo = (run: () => unknown): Undo => ({ run, state: "ready" });

/**
 * Takes it to run (`running`) if it's ready: false when it isn't. A host claims it before it tidies what offered it (the
 * desktop's dock drops the snack, which may show the next one offering the same token: it must already read as taken).
 */
export function claim(undo: Undo): boolean {
  if (undo.state !== "ready") return false;
  undo.state = "running";
  return true;
}

/** Runs one this host claimed: `done` after, `ready` again when it fails (and rethrows). */
export async function runClaimed(undo: Undo): Promise<void> {
  try {
    await undo.run();
    undo.state = "done";
  } catch (error) {
    undo.state = "ready";
    throw error;
  }
  undo.undone?.();
}

/** Runs it if it's ready: false when it isn't (running or done already); a failure makes it ready again and rethrows. */
export async function runOnce(undo: Undo): Promise<boolean> {
  if (!claim(undo)) return false;
  await runClaimed(undo);
  return true;
}
