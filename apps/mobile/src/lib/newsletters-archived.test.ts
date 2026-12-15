import { newsletterShown } from "@terno/client/today-actions";
import { describe, expect, it } from "vitest";
import { newslettersArchived } from "./newsletters-archived";

describe("plan 466: newsletters archived from their page, this session", () => {
  it("one archived stays off while out of the Inbox, after Back and in again; Undo or a failure forgets it; another mailbox clears all", () => {
    let told = 0;
    const stop = newslettersArchived.subscribe(() => told++);
    newslettersArchived.add(5);
    newslettersArchived.add(5);
    expect(told).toBe(1);
    // the page opened again reads the same set: off while the digest says it's out of the Inbox
    expect(newsletterShown(5, new Set(), newslettersArchived.get())).toBe(false);
    const before = newslettersArchived.get();
    newslettersArchived.forget(5);
    // a new snapshot, so the page draws again
    expect(newslettersArchived.get()).not.toBe(before);
    expect(newsletterShown(5, new Set(), newslettersArchived.get())).toBe(true);
    newslettersArchived.add(6);
    newslettersArchived.clear();
    expect(newslettersArchived.get().size).toBe(0);
    stop();
  });
});
