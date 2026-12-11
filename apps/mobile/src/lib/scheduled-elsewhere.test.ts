import type { RpcLike } from "@terno/client/rpc";
import { describe, expect, it, vi } from "vitest";
import { dontSendElsewhere, elsewhereLabel, elsewhereSoonest } from "./scheduled-elsewhere";

const SEND = "AAAAAAAAAAAAAAAAAAAAAA";
const rpcAnswering = (answer: () => Promise<unknown>) => ({ call: vi.fn(answer) }) as unknown as RpcLike & { call: ReturnType<typeof vi.fn> };

describe("another device's scheduled send on the phone (plan 371)", () => {
  it("lists them soonest first, and none when the snapshot has none", () => {
    const at = (sendId: string, sendAt: number) => ({ sendId, sendAt, accountId: 1, to: [], subject: "" });
    expect(elsewhereSoonest([at("b", 20), at("a", 10)]).map((e) => e.sendId)).toEqual(["a", "b"]);
    expect(elsewhereSoonest(undefined)).toEqual([]);
  });

  it("Don't send cancels it by its id and says nothing; says when it had already gone; says why it couldn't", async () => {
    const done = rpcAnswering(async () => ({ ok: true }));
    expect(await dontSendElsewhere(done, SEND)).toBeNull();
    expect(done.call).toHaveBeenCalledWith("scheduled.cancelElsewhere", { sendId: SEND });
    expect(await dontSendElsewhere(rpcAnswering(async () => ({ ok: false })), SEND)).toEqual({ text: "It was already sent or cancelled." });
    expect(await dontSendElsewhere(rpcAnswering(async () => Promise.reject(new Error("No connection"))), SEND)).toEqual({ text: "Couldn’t cancel it: No connection", error: true });
  });

  it("VoiceOver reads to whom, when and the subject; and that it may not have been sent once its claimer went quiet (Astra's review 15)", () => {
    const send = { sendId: SEND, sendAt: 1, accountId: 1, to: [{ name: "Bob", email: "bob@people.test" }], subject: "Lunch" };
    expect(elsewhereLabel(send, "Today 9:00")).not.toContain("may not have been sent");
    expect(elsewhereLabel({ ...send, unsure: true }, "Today 9:00")).toMatch(/Lunch, This message may not have been sent\. Check Sent before sending it again\.$/);
  });
});
