/**
 * A code to the Terno account asked before an act on Devices (Remove, Sign out all other devices): the act waits here
 * while its own code page is open, and runs once that page's code checks out. Each wait has its own id, which the page
 * carries: a page opened for another act, or one left without the code, never runs this one (Astra's plan 380 review, 1).
 * A mailbox switch drops it.
 */
let waiting: { id: string; act: () => Promise<unknown> } | null = null;
let next = 1;

export const codeHandoff = {
  /** holds `then` for the page about to open; gives back the id that page carries */
  wait(then: () => Promise<unknown>): string {
    const id = String(next++);
    waiting = { id, act: then };
    return id;
  },
  /** that page's code checked out: its act runs, once */
  confirmed(id: string): void {
    if (waiting?.id !== id) return;
    const act = waiting.act;
    waiting = null;
    void act();
  },
  /** that page went without the code */
  cancel(id: string): void {
    if (waiting?.id === id) waiting = null;
  },
  clear(): void {
    waiting = null;
  },
};
