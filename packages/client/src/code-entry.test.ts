import { describe, expect, it, vi } from "vitest";
import { createCodeEntry, type CodeEntryState, type CodeVia } from "./code-entry";

const settle = () => new Promise((r) => setTimeout(r, 0));

function entry(via: Partial<CodeVia> = {}) {
  const seen: CodeEntryState[] = [];
  let onCode: ((code: string) => void) | null = null;
  const stop = vi.fn();
  const full: CodeVia = {
    send: async (email) => ({ email }),
    verify: async (code) => (code === "123456" ? null : "That code isn’t right."),
    watch: (c, w) => {
      onCode = c;
      w(true);
      return stop;
    },
    ...via,
  };
  const e = createCodeEntry(full, "ana@example.com", (s) => seen.push(s));
  return { e, seen, stop, mailbox: (code: string) => onCode!(code), last: () => e.state() };
}

describe("createCodeEntry (plan 380 §3)", () => {
  it("sends to the account's address, watches the mailbox, and confirms a whole code as it's typed", async () => {
    const verify = vi.fn(async (code: string) => (code === "123456" ? null : "no"));
    const { e, last, stop } = entry({ verify });
    await e.send();
    expect(last()).toMatchObject({ sentTo: "ana@example.com", watching: true, busy: null });
    e.type("12 345");
    expect(verify).not.toHaveBeenCalled();
    e.type("123456");
    await settle();
    expect(verify).toHaveBeenCalledWith("123456", "ana@example.com");
    expect(last()).toMatchObject({ done: true, watching: false });
    expect(stop).toHaveBeenCalled();
  });

  it("says a wrong code in the backend's words and keeps the field", async () => {
    const { e, last } = entry();
    await e.send();
    e.type("000000");
    await settle();
    expect(last()).toMatchObject({ error: "That code isn’t right.", code: "000000", done: false });
  });

  it("a code found in the mailbox is confirmed once; one that comes during a try is tried after it", async () => {
    let answer: ((why: string | null) => void) | null = null;
    const verify = vi.fn((code: string) => new Promise<string | null>((r) => (answer = code === "123456" ? () => r(null) : r)));
    const { e, mailbox, last } = entry({ verify });
    await e.send();
    e.type("000000");
    mailbox("123456");
    expect(verify).toHaveBeenCalledTimes(1);
    answer!("no");
    await settle();
    answer!(null);
    await settle();
    expect(verify.mock.calls.map((c) => c[0])).toEqual(["000000", "123456"]);
    expect(last().done).toBe(true);
    mailbox("123456");
    expect(verify).toHaveBeenCalledTimes(2);
  });

  it("takes another device's 8 digits only when the send asked a join, and waits at 6 then", async () => {
    const device = vi.fn(async () => null);
    const verify = vi.fn(async () => "no");
    const { e, last } = entry({ send: async (email) => ({ email, device: true }), device, verify });
    e.other("bo@example.com");
    await e.send();
    expect(last()).toMatchObject({ sentTo: "bo@example.com", sentOther: true });
    e.type("123456");
    await settle();
    expect(verify).not.toHaveBeenCalled();
    e.type("12345678");
    await settle();
    expect(device).toHaveBeenCalledWith("12345678");
    expect(last().done).toBe(true);
  });

  it("never sends to an address that isn't one, and says a refused send", async () => {
    const send = vi.fn(async () => ({ error: "Too many codes. Try again in a minute." }));
    const { e, last } = entry({ send });
    e.other("not an address");
    await e.send();
    expect(send).not.toHaveBeenCalled();
    e.other(null);
    await e.send();
    expect(last()).toMatchObject({ error: "Too many codes. Try again in a minute.", sentTo: null });
  });

  it("gone, it ends its watch and publishes nothing more", async () => {
    const { e, seen, stop } = entry();
    await e.send();
    const count = seen.length;
    e.dispose();
    e.type("123456");
    await settle();
    expect(stop).toHaveBeenCalled();
    expect(seen).toHaveLength(count);
  });

  it("a code the mailbox brought during a refused resend is tried for the code still standing (Astra's plan 380 review, 7)", async () => {
    let refuse: ((v: { error: string }) => void) | null = null;
    let sends = 0;
    const verify = vi.fn(async () => null);
    const { e, mailbox, last } = entry({
      send: (email) => (sends++ ? new Promise((r) => (refuse = r)) : Promise.resolve({ email })),
      verify,
    });
    await e.send();
    const again = e.send();
    mailbox("123456");
    expect(verify).not.toHaveBeenCalled();
    refuse!({ error: "Too many codes." });
    await again;
    expect(verify).toHaveBeenCalledWith("123456", "ana@example.com");
    expect(last().done).toBe(true);
  });
});
