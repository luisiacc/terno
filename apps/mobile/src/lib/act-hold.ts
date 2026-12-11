/**
 * Plan 400 (Astra's review, 14): the reader's toolbar does one act at a time. While an act's work runs (Archive, Delete,
 * Move …, until its answer, and the way back when it left the list), the toolbar is held: its buttons are disabled, and
 * a tap that came before they were is refused, so nothing is done twice. `onChange` hears when it's held and let go.
 */
export interface ActHold {
  held(): boolean;
  /** an act began: held until its work settles (however it ends) */
  run(work: Promise<unknown>): void;
}

export function actHold(onChange: (held: boolean) => void): ActHold {
  let running = 0;
  const settle = () => {
    running -= 1;
    if (running === 0) onChange(false);
  };
  return {
    held: () => running > 0,
    run(work) {
      running += 1;
      if (running === 1) onChange(true);
      void work.then(settle, settle);
    },
  };
}
