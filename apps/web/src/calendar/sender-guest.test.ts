import type { Account, ThreadDetail } from "@terno/core";
import { expect, it } from "vitest";
import { guestAddresses, senderGuest } from "./sender-guest";

it("only offers the linked sender in scope, omitting a display name that cannot be saved", () => {
  const thread = { messages: [
    { id: 1, accountId: 1, from: { email: "alias@example.org", name: "Me" }, isSent: true },
    { id: 2, accountId: 1, from: { email: "Alias@example.org", name: "" } },
    { id: 3, accountId: 2, from: { email: "crew@example.org", name: "a".repeat(201) } },
  ] } as ThreadDetail;
  expect(senderGuest(thread, 1, [])).toBeNull();
  expect(senderGuest(thread, 2, [])).toBeNull();
  expect(senderGuest(thread, 3, ["crew@example.org"])).toBeNull();
  expect(senderGuest(thread, 3, [], [1])).toBeNull();
  expect(senderGuest(thread, 4, [])).toBeNull();
  expect(senderGuest(thread, 3, [], [2])).toEqual({ email: "crew@example.org", name: null });
});

it("mails each guest once, and never the user: an address an account sends as is theirs too", () => {
  const accounts = [{ email: "me@example.org", sendAs: [{ email: "Studio@example.org" }] }] as unknown as Account[];
  const guests = ["me@example.org", "studio@example.org", "ana@example.org", "Ana@example.org", "not an address"].map((email) => ({ email, name: null }));
  expect(guestAddresses(guests, accounts)).toEqual([{ email: "ana@example.org", name: "" }]);
});
