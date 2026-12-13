import { describe, expect, it } from "vitest";
import { decodeMessage, encodeMessage, readSched, SCHED_IF_KIND, SCHED_KIND, schedKindOf, type SchedValue, type SharedMessage } from "./scheduled";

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

describe("a conditional send's record (plan 435)", () => {
  it("travels as its own kind, its line and the message it answers checked; anything else in them refuses the record", async () => {
    const { v: base } = await record(message, { to: message.to, subject: "Invoice" });
    const v = { ...base, messageId: "a@b.test" };
    expect(readSched(v)).toEqual(v);
    expect(schedKindOf(v)).toBe(SCHED_KIND);
    const conditional = { ...v, unless: 1_700_000_000_000, unlessRef: "<q@people.test>" };
    expect(schedKindOf(conditional)).toBe(SCHED_IF_KIND);
    expect(readSched(conditional)).toEqual(conditional);
    expect(readSched({ ...conditional, unless: 1.5 })).toBeNull();
    expect(readSched({ ...conditional, unlessRef: "" })).toBeNull();
    expect(readSched({ ...conditional, unlessRef: 7 })).toBeNull();
    expect(readSched({ ...conditional, unlessRef: "x".repeat(999) })).toBeNull();
  });
});
