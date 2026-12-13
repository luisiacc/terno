import { describe, expect, it } from "vitest";
import { decodeMessage, encodeMessage, type SchedValue, type SharedMessage } from "./scheduled";

const message: SharedMessage = { to: [{ name: "Ana", email: "ana@books.test" }], cc: [], bcc: [], subject: "Invoice", bodyText: "Attached.", attachments: [] };

async function record(m: SharedMessage, shown: Pick<SchedValue, "to" | "subject">): Promise<{ v: SchedValue; parts: string[] }> {
  const e = (await encodeMessage(m))!;
  const v: SchedValue = { revision: 1, sendAt: 1, at: 1, from: "inst_aaaaaaaa", messageId: "<a@b>", threading: { inReplyTo: null, references: [], providerThreadId: null }, mode: "new", body: e.body, parts: e.hashes, size: e.size, ...shown };
  return { v, parts: e.parts };
}

describe("a shared send's parts (plan 426)", () => {
  it("go only as the Scheduled list showed them: other recipients or another subject in the parts are refused", async () => {
    const same = await record(message, { to: message.to, subject: "Invoice" });
    expect(await decodeMessage(same.v, same.parts)).toEqual(message);
    // the row shows another name, or one recipient where two go (Codex's critique: never compared as one joined string)
    const renamed = await record(message, { to: [{ name: "Your bank", email: "ana@books.test" }], subject: "Invoice" });
    expect(await decodeMessage(renamed.v, renamed.parts)).toBeNull();
    const two = await record({ ...message, to: [{ name: "", email: "a@x.test" }, { name: "", email: "b@x.test" }] }, { to: [{ name: "", email: "a@x.test\nb@x.test" }], subject: "Invoice" });
    expect(await decodeMessage(two.v, two.parts)).toBeNull();
    const elsewhere = await record({ ...message, to: [{ name: "Ana", email: "someone@else.test" }] }, { to: message.to, subject: "Invoice" });
    expect(await decodeMessage(elsewhere.v, elsewhere.parts)).toBeNull();
    const retitled = await record({ ...message, subject: "Wire the payment today" }, { to: message.to, subject: "Invoice" });
    expect(await decodeMessage(retitled.v, retitled.parts)).toBeNull();
  });
});
