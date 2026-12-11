import { BRIEF_NOTICE_THREAD, FOLLOWUPS_NOTICE_THREAD } from "@terno/core";
import { describe, expect, it } from "vitest";
import { noticeTarget } from "./notice-target";

describe("noticeTarget", () => {
  it("a conversation, its account kept; several conversations, the Inbox (its account's when it names one)", () => {
    expect(noticeTarget({ threadId: 12, accountId: 3 })).toEqual({ to: "thread", threadId: 12, accountId: 3 });
    expect(noticeTarget({ threadId: 12 })).toEqual({ to: "thread", threadId: 12 });
    expect(noticeTarget({ threadId: null, accountId: 3 })).toEqual({ to: "inbox", accountId: 3 });
    expect(noticeTarget({ threadId: null })).toEqual({ to: "inbox", accountId: null });
  });

  it("the brief opens What matters, several promises Follow-ups; anything else isn't a conversation", () => {
    expect(noticeTarget({ threadId: BRIEF_NOTICE_THREAD })).toEqual({ to: "whatMatters" });
    expect(noticeTarget({ threadId: FOLLOWUPS_NOTICE_THREAD })).toEqual({ to: "followups" });
    expect(noticeTarget({ threadId: -7 })).toEqual({ to: "inbox", accountId: null });
    expect(noticeTarget({ threadId: 1.5 })).toEqual({ to: "inbox", accountId: null });
  });
});
