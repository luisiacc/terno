import type { Account } from "@terno/core";
import { describe, expect, it } from "vitest";
import { accountEdits } from "./account-edits";

const account = { id: 1, email: "me@acme.studio", displayName: "Work", senderName: "Me", unified: true, followups: true } as Account;

/** a save that waits until told */
function deferred() {
  const waiting: { resolve: () => void; reject: (e: Error) => void }[] = [];
  const save = () => new Promise<void>((resolve, reject) => waiting.push({ resolve, reject }));
  return { save, waiting };
}

describe("an account's edits (plan 383, Neon's review 6)", () => {
  it("shows an edit at once, then the account as the backend reports it, so a later change from elsewhere shows", async () => {
    const d = deferred();
    const edits = accountEdits(d.save);
    const done = edits.edit(1, { unified: false });
    expect(edits.shown(account).unified).toBe(false);
    d.waiting[0]!.resolve();
    expect(await done).toBeNull();
    // confirmed: no longer laid over the account, so another device's (or an Undo's) value shows
    expect(edits.shown({ ...account, unified: true }).unified).toBe(true);
  });

  it("an older edit's failure never undoes a newer one; the newest's failure puts back the backend's", async () => {
    const d = deferred();
    const edits = accountEdits(d.save);
    const first = edits.edit(1, { followups: false });
    const second = edits.edit(1, { followups: true, displayName: "Job" });
    d.waiting[0]!.reject(new Error("offline"));
    expect((await first)?.message).toBe("offline");
    expect(edits.shown(account)).toMatchObject({ followups: true, displayName: "Job" });
    d.waiting[1]!.reject(new Error("refused"));
    expect((await second)?.message).toBe("refused");
    expect(edits.shown(account)).toMatchObject({ followups: true, displayName: "Work" });
  });

  it("keeps each account's edits to itself and tells its listeners", async () => {
    const d = deferred();
    const edits = accountEdits(d.save);
    let heard = 0;
    const off = edits.subscribe(() => heard++);
    void edits.edit(2, { senderName: "Other" });
    expect(edits.shown(account).senderName).toBe("Me");
    expect(heard).toBe(1);
    off();
  });
});
