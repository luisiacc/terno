/**
 * Plan 375 (Neon's review, 11): an Undo is a token run once, on every host: z / ⌘Z and a snack's button on the desktop,
 * the snack's button on the phone. `running` while it works and `done` after; a failure makes it `ready` again (the undos
 * are idempotent), so the snack can offer it again.
 */
export interface Undo {
  readonly run: () => unknown;
  state: "ready" | "running" | "done";
}

export const createUndo = (run: () => unknown): Undo => ({ run, state: "ready" });

/** Runs it if it's ready: false when it isn't (running or done already); a failure makes it ready again and rethrows. */
export async function runOnce(undo: Undo): Promise<boolean> {
  if (undo.state !== "ready") return false;
  undo.state = "running";
  try {
    await undo.run();
    undo.state = "done";
    return true;
  } catch (error) {
    undo.state = "ready";
    throw error;
  }
}
