/**
 * A code to the Terno account asked before an act on Devices (Remove, a join refused for an older sign-in): the act
 * waits here while the code page is open, and runs once the code checks out. A mailbox switch drops it.
 */
let afterCode: (() => Promise<unknown>) | null = null;

export const codeHandoff = {
  wait(then: () => Promise<unknown>): void {
    afterCode = then;
  },
  /** the code checked out: what waited runs */
  confirmed(): void {
    const then = afterCode;
    afterCode = null;
    void then?.();
  },
  clear(): void {
    afterCode = null;
  },
};
