import type { RpcLike } from "@terno/client/rpc";
import { describe, expect, it, vi } from "vitest";
import { heldSend, sentTo, undoHeldSend } from "./held-send";

const rpcWith = (cancel: () => unknown, drafts: unknown[] = [{ id: 4 }]) =>
  ({ call: vi.fn(async (m: string) => (m === "scheduled.cancel" ? cancel() : drafts)) }) as unknown as RpcLike;

describe("Undo send on the phone (plan 397 §4)", () => {
  it("takes the message back and reopens its draft", async () => {
    const reopen = vi.fn(() => true);
    expect(await undoHeldSend(rpcWith(() => ({ ok: true })), 4, reopen)).toBe("reopened");
    expect(reopen).toHaveBeenCalledWith({ id: 4 });
    // taken back, but not read back now: it's in Drafts
    expect(await undoHeldSend(rpcWith(() => ({ ok: true }), []), 4, reopen)).toBe("kept");
    // Astra's step 4 review, 12: the user has started another message meanwhile: it stays in Drafts
    expect(await undoHeldSend(rpcWith(() => ({ ok: true })), 4, () => false)).toBe("kept");
  });

  it("says when it had already gone, and lets any other failure be retried", async () => {
    const reopen = vi.fn();
    expect(await undoHeldSend(rpcWith(() => Promise.reject(Object.assign(new Error("gone"), { code: "NOT_FOUND" }))), 4, reopen)).toBe("tooLate");
    await expect(undoHeldSend(rpcWith(() => Promise.reject(new Error("offline"))), 4, reopen)).rejects.toThrow("offline");
    expect(reopen).not.toHaveBeenCalled();
  });

  it("one pill at a time: a newer send's stays when an older one ends", () => {
    heldSend.show({ draftId: 1, goesAt: 10, windowMs: 10, to: "A", others: 0 });
    heldSend.show({ draftId: 2, goesAt: 20, windowMs: 10, to: "B", others: 0 });
    heldSend.done(1);
    expect(heldSend.current()?.draftId).toBe(2);
    heldSend.done(2);
    expect(heldSend.current()).toBeNull();
  });
});

describe("who the pill says it went to", () => {
  it("the first one's first name, else the address, and how many more", () => {
    expect(sentTo({ toText: "Marta Ruiz <marta@x.es>", ccText: "", bccText: "" })).toEqual({ to: "Marta", others: 0 });
    expect(sentTo({ toText: "ana@x.es, bo@x.es", ccText: "c@x.es", bccText: "d@x.es" })).toEqual({ to: "ana@x.es", others: 3 });
  });
});
