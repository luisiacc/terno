import type { Account } from "@terno/core";
import { describe, expect, it, vi } from "vitest";

vi.mock("expo-router", () => ({ useRouter: () => ({}) }));
vi.mock("./mailbox-context", () => ({ useSwitchMailbox: () => async () => true }));
vi.mock("./space", () => ({ useSpace: () => ({}) }));
const { noticeAccount, noticeHref, noticeSpace } = await import("./notice-open");

/** Plan 381 §4: where a notification's tap lands in yours */
const account = (id: number, o: Partial<Account> = {}) => ({ id, email: `a${id}@x.com`, displayName: `Account ${id}`, ...o }) as Account;

describe("plan 381 §4: a tap's destination", () => {
  it("a conversation opens in the Mail tab's stack", () => {
    expect(noticeHref({ to: "thread", threadId: 7, accountId: 2 })).toEqual({ pathname: "/mail/[id]", params: { id: "7" } });
  });

  it("a burst opens its account's Inbox (plan 238), or the Inbox the Mail tab opens on when it's gone or none is named", () => {
    // plan 419: the Inbox is the Mail tab's root, scoped to the burst's account while it's here
    expect(noticeHref({ to: "inbox", accountId: 2 })).toBe("/mail");
    expect(noticeAccount({ to: "inbox", accountId: 2 }, [account(1), account(2)])).toBe(2);
    expect(noticeAccount({ to: "inbox", accountId: 9 }, [account(1), account(2)])).toBeNull();
    expect(noticeAccount({ to: "inbox", accountId: null }, [account(1), account(2)])).toBeNull();
    expect(noticeAccount({ to: "thread", threadId: 7, accountId: 2 }, [account(2)])).toBeUndefined();
  });

  it("plan 505: an old notice of What matters tapped once AI is hidden opens Mail, the only tab", () => {
    expect(noticeHref({ to: "whatMatters" })).toBe("/");
    for (const to of ["whatMatters", "followups"] as const) expect(noticeHref({ to }, true)).toBe("/mail");
    expect(noticeHref({ to: "thread", threadId: 7, accountId: 2 }, true)).toEqual({ pathname: "/mail/[id]", params: { id: "7" } });
  });

  it("lands in its account's space: the open one if it holds it, else the first that does, else All accounts (plan 382, Astra's review, 8)", () => {
    const work = { id: "w", name: "Work", accounts: [1, 2] } as never;
    const home = { id: "h", name: "Home", accounts: [3] } as never;
    const inWork = { ids: [1, 2], offered: [work, home] };
    expect(noticeSpace({ to: "thread", threadId: 7, accountId: 2 }, inWork)).toBeUndefined();
    expect(noticeSpace({ to: "thread", threadId: 7, accountId: 3 }, inWork)).toBe("h");
    expect(noticeSpace({ to: "inbox", accountId: 4 }, inWork)).toBeNull();
    expect(noticeSpace({ to: "thread", threadId: 7 }, inWork)).toBeNull();
    // every account's: stays
    expect(noticeSpace({ to: "inbox", accountId: null }, inWork)).toBeUndefined();
    expect(noticeSpace({ to: "whatMatters" }, inWork)).toBeUndefined();
    // no space open: everything is shown already
    expect(noticeSpace({ to: "thread", threadId: 7, accountId: 3 }, { ids: null, offered: [work, home] })).toBeUndefined();
  });

  it("the brief and promises come due open What matters", () => {
    expect(noticeHref({ to: "whatMatters" })).toBe("/");
    expect(noticeHref({ to: "followups" })).toBe("/");
  });

  it("an event's alert opens the Calendar tab on its day while Calendar is on here, else What matters (plan 475)", () => {
    const day = new Date(2027, 2, 4, 15, 30).getTime();
    expect(noticeHref({ to: "calendar", day }, false, true)).toEqual({ pathname: "/calendar", params: { day: String(new Date(2027, 2, 4).getTime()) } });
    expect(noticeHref({ to: "calendar" }, false, true)).toEqual({ pathname: "/calendar", params: {} });
    expect(noticeHref({ to: "calendar", day }, false, false)).toBe("/");
    // What matters isn't there while AI is hidden (plan 505)
    expect(noticeHref({ to: "calendar", day }, true, false)).toBe("/mail");
    expect(noticeSpace({ to: "calendar", day }, { ids: [1], offered: [] })).toBeUndefined();
  });
});
