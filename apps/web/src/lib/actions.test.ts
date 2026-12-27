// @vitest-environment jsdom
/**
 * What the triage snacks say: one sentence per count (plural rules of the
 * active language), with the undo's accessible name in the same language.
 * With the RPC client mocked.
 */
import { DIGEST_ROW_ID, type ThreadSummary } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  g.requestAnimationFrame = () => 0;
  g.document ??= { activeElement: null, querySelector: () => null };
  return { handlers: {} as Record<string, (params: unknown) => Promise<unknown>> };
});

vi.mock("~/rpc/connection", () => ({
  client: {
    call: (method: string, params: unknown) => fake.handlers[method]?.(params) ?? Promise.resolve({}),
    on: () => () => {},
  },
}));

const { act, said } = await import("./actions");
const { getApp, navigate, noteTravel, setAccounts, setApp, travelOf } = await import("~/state/app");
const { listKey, useList } = await import("~/state/list");
const { resetSnacks, runUndo, undoLast, useSnack } = await import("~/lib/snack");

const row = (id: number): ThreadSummary => ({ id, unread: false, starred: false, categoryIds: [] }) as unknown as ThreadSummary;

beforeEach(() => {
  fake.handlers = {};
  resetSnacks();
  const items = [row(1), row(2), row(3)];
  useList.setState({ items, index: new Map(items.map((t, i) => [t.id, i])) });
  setApp({ view: "inbox", query: "", selectedId: null, checked: new Set(), scope: null });
});
afterEach(() => setLocale("en", en));

describe("action snacks", () => {
  it("one conversation says what happened; several add the count", () => {
    expect(said("archive", 1)).toBe("Archived");
    expect(said("archive", 3)).toBe("Archived · 3 conversations");
    expect(said("notSpam", 1234)).toBe("Moved to Inbox · 1,234 conversations");
    setLocale("es", es);
    expect(said("archive", 1)).toBe("Archivado");
    expect(said("trash", 2)).toBe("Movido a la papelera · 2 conversaciones");
  });

  it("the snack and its undo's accessible name follow the language", async () => {
    setLocale("es", es);
    fake.handlers["threads.act"] = async () => ({ undoId: 9 });
    await act("archive", [1, 2]);
    const s = useSnack.getState().current;
    expect(s?.message).toBe("Archivado · 2 conversaciones");
    expect(s?.action?.label).toBe("Deshacer");
    expect(s?.action?.name).toBe("Deshacer archivar");
  });

  it("plan 158: one star says nothing, unless asked to where nothing else shows it", async () => {
    fake.handlers["threads.act"] = async () => ({ undoId: 9 });
    await act("star", [1]);
    expect(useSnack.getState().current).toBeNull();
    await act("star", [1], { announce: true });
    expect(useSnack.getState().current?.message).toBe("Starred");
  });

  it("a failure says it couldn't complete, with the reason", async () => {
    fake.handlers["threads.act"] = async () => {
      throw new Error("offline");
    };
    await act("archive", [1]);
    expect(useSnack.getState().current?.message).toBe("Couldn’t complete: offline");
  });
});

describe("Undo puts the selection back (plan 158)", () => {
  const acted = () => {
    fake.handlers["threads.act"] = async () => ({ undoId: 9 });
    fake.handlers["threads.undo"] = async () => ({ restored: 2 });
    fake.handlers["threads.list"] = vi.fn(async () => ({ items: [row(1), row(2), row(3)], nextCursor: null }));
  };
  const undo = () => runUndo(useSnack.getState().undo!);

  it("what was checked, and the row that was open", async () => {
    acted();
    setApp({ selectedId: 1, checked: new Set([1, 2]) });
    await act("archive");
    expect(getApp().checked.size).toBe(0);
    expect(getApp().selectedId).toBe(3);
    await undo();
    await vi.waitFor(() => expect([...getApp().checked]).toEqual([1, 2]));
    expect(getApp().selectedId).toBe(1);
  });

  it("plan 395: and the way the cursor was moving, so the next Archive after Undo goes the same way", async () => {
    acted();
    setApp({ selectedId: 2 });
    noteTravel(2, -1);
    await act("archive");
    expect(getApp().selectedId).toBe(1);
    await undo();
    await vi.waitFor(() => expect(getApp().selectedId).toBe(2));
    expect(travelOf(2)).toBe(-1);
    await act("archive");
    expect(getApp().selectedId).toBe(1);
  });

  it("never over a selection made since, nor when the open row has moved on", async () => {
    acted();
    setApp({ selectedId: 1, checked: new Set([1, 2]) });
    await act("archive");
    setApp({ selectedId: 2, checked: new Set([3]) });
    await undo();
    await vi.waitFor(() => expect(fake.handlers["threads.list"]).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r));
    expect([...getApp().checked]).toEqual([3]);
    expect(getApp().selectedId).toBe(2);
  });

  it("nor after opening another row: the next action would hit the old batch", async () => {
    acted();
    setApp({ selectedId: 1, checked: new Set([1, 2]) });
    await act("archive");
    setApp({ selectedId: 3 });
    fake.handlers["threads.list"] = vi.fn(async () => ({ items: [row(1), row(2), row(3), row(4)], nextCursor: null }));
    setApp({ selectedId: 4 });
    await undo();
    await vi.waitFor(() => expect(fake.handlers["threads.list"]).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r));
    expect(getApp().checked.size).toBe(0);
    expect(getApp().selectedId).toBe(4);
  });

  it("says it worked: a restore by how many came back, a mark by Undone", async () => {
    acted();
    await act("archive", [1, 2]);
    await undo();
    expect(useSnack.getState().current?.message).toBe("Restored 2 conversations");
    await act("star", [1, 2]);
    await undo();
    expect(useSnack.getState().current?.message).toBe("Undone · 2 conversations");
  });

  it("a late Restored never pushes aside a later action's Undo", async () => {
    acted();
    let release!: () => void;
    fake.handlers["threads.undo"] = () => new Promise((r) => (release = () => r({ restored: 1 })));
    await act("archive", [1]);
    const undoing = undo();
    await act("trash", [2]);
    expect(useSnack.getState().current?.message).toBe("Moved to Trash");
    release();
    await undoing;
    expect(useSnack.getState().current?.message).toBe("Moved to Trash");
    expect(useSnack.getState().current?.action).toBeDefined();
  });

  it("nor one asked for before its action had answered", async () => {
    acted();
    let answer!: () => void;
    fake.handlers["threads.act"] = () => new Promise((r) => (answer = () => r({ undoId: 9 })));
    const archiving = act("archive", [1]);
    const undoing = undo();
    fake.handlers["threads.act"] = async () => ({ undoId: 10 });
    await act("trash", [2]);
    expect(useSnack.getState().current?.message).toBe("Moved to Trash");
    answer();
    await archiving;
    await undoing;
    expect(useSnack.getState().current?.message).toBe("Moved to Trash");
  });

  it("nor after opening another row and coming back to the same one while it's on its way (series review)", async () => {
    acted();
    let release: (() => void) | undefined;
    fake.handlers["threads.undo"] = () => new Promise((r) => (release = () => r({ restored: 2 })));
    setApp({ selectedId: 1, checked: new Set([1, 2]) });
    await act("archive");
    expect(getApp().selectedId).toBe(3);
    const undoing = undo();
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    setApp({ selectedId: 4 });
    setApp({ selectedId: 3 });
    release!();
    await undoing;
    await vi.waitFor(() => expect(fake.handlers["threads.list"]).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r));
    expect(getApp().checked.size).toBe(0);
    expect(getApp().selectedId).toBe(3);
  });

  it("nor after a check made and taken off again (series review)", async () => {
    acted();
    setApp({ selectedId: 1, checked: new Set([1, 2]) });
    await act("archive");
    setApp({ checked: new Set([3]) });
    setApp({ checked: new Set() });
    await undo();
    await vi.waitFor(() => expect(fake.handlers["threads.list"]).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r));
    expect(getApp().checked.size).toBe(0);
  });

  it("the keyboard goes back to the list, but never from a recipient chip or anywhere focus went since Undo was asked (series review)", async () => {
    document.body.innerHTML = `<div data-testid="thread-list"><div data-keep-scroll="list" tabindex="0"></div></div><button data-testid="other">x</button><div data-draft-key="k"><div data-recipient-field="compose-to"><span role="option" tabindex="-1" data-testid="chip">ana@example.com</span></div></div>`;
    const list = document.querySelector<HTMLElement>("[data-keep-scroll=list]")!, chip = document.querySelector<HTMLElement>("[data-testid=chip]")!, other = document.querySelector<HTMLElement>("[data-testid=other]")!;
    try {
      const archiveWhile = async (meanwhile: () => void) => {
        acted();
        let release: (() => void) | undefined;
        fake.handlers["threads.undo"] = () => new Promise((r) => (release = () => r({ restored: 2 })));
        setApp({ selectedId: 1, checked: new Set([1, 2]) });
        await act("archive");
        const undoing = undo();
        await vi.waitFor(() => expect(release).toBeTypeOf("function"));
        meanwhile();
        release!();
        await undoing;
        await vi.waitFor(() => expect(fake.handlers["threads.list"]).toHaveBeenCalled());
        await new Promise((r) => setTimeout(r));
      };
      // as it was: from nowhere, back to the list
      (document.activeElement as HTMLElement | null)?.blur();
      await archiveWhile(() => {});
      expect(document.activeElement).toBe(list);
      // a chip focused meanwhile keeps the keyboard (an `e` there would archive mail)
      await archiveWhile(() => chip.focus());
      expect([...getApp().checked]).toEqual([1, 2]);
      expect(document.activeElement).toBe(chip);
      // focus anywhere else since is the user's too
      await archiveWhile(() => other.focus());
      expect(document.activeElement).toBe(other);
      // a refused restore moves nothing
      other.blur();
      await archiveWhile(() => setApp({ selectedId: 2 }));
      expect(document.activeElement).toBe(document.body);
    } finally {
      document.body.innerHTML = "";
    }
  });

  it("not in another list", async () => {
    acted();
    setApp({ selectedId: 1, checked: new Set([1, 2]) });
    await act("archive");
    setApp({ view: "sent" });
    await undo();
    await vi.waitFor(() => expect(fake.handlers["threads.list"]).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r));
    expect(getApp().checked.size).toBe(0);
  });
});

describe("plan 145 (owner's decisions 2): a newsletter the digest opened, taken away", () => {
  const NEWSLETTER = 50;
  const digest = () => ({ day: "d", state: "ready" as const, items: [{ threadId: NEWSLETTER, messageId: NEWSLETTER, lastDate: 0, messageCount: 1, from: "Brew", subject: "Today", line: null }], automated: false, liveIds: [], readIds: [NEWSLETTER] });
  beforeEach(async () => {
    fake.handlers["threads.act"] = async () => ({ undoId: 9 });
    fake.handlers["threads.undo"] = async () => ({ restored: 1 });
    // Today's list holds the digest's row and its conversations; the newsletter isn't one of them
    const waiting = (id: number) => ({ thread: row(id), why: { kind: "waiting" } });
    fake.handlers["today.list"] = async () => ({ sections: [{ kind: "today", items: [waiting(1), waiting(2)] }], digest: digest(), held: [], now: 0 });
    const { useToday } = await import("~/state/today");
    setApp({ view: "all", today: true });
    // plan 204 (after the panel, fix 11): the digest's entry is the list's last option again
    await vi.waitFor(() => expect(useList.getState().items.map((t) => t.id)).toEqual([1, 2, 0]));
    setApp({ selectedId: NEWSLETTER });
    useToday.setState({ fromDigest: NEWSLETTER, pick: { day: "d", toggled: new Set(), scroll: 120, from: null }, digest: digest() });
  });
  afterEach(() => setApp({ today: false }));

  for (const action of ["archive", "trash", "spam"] as const) {
    it(`${action} goes back to the digest, its row gone from the page at once, not on to Today's first conversation`, async () => {
      const { useToday } = await import("~/state/today");
      // in the frame of the key, before the backend answers
      const acting = act(action);
      expect(getApp().selectedId).toBe(DIGEST_ROW_ID);
      expect(useToday.getState().fromDigest).toBe(null);
      expect(useToday.getState().digest?.readIds).toEqual([]);
      // plan 312: off the page, not shown muted
      expect([...useToday.getState().takenAway]).toEqual([NEWSLETTER]);
      await acting;
      // the usual snack, with its Undo
      expect(useSnack.getState().current?.action).toBeTruthy();
    });
  }

  it("the digest's row stays (\"1 archived\"); Automated mail's goes at once with its last message, as the backend draws it (plan 312)", async () => {
    const { useToday } = await import("~/state/today");
    const digestRows = () => useToday.getState().rows.filter((r) => r.threadId === DIGEST_ROW_ID).length;
    expect(digestRows()).toBe(1);
    await act("archive");
    expect(digestRows()).toBe(1);
    setApp({ selectedId: NEWSLETTER });
    useToday.setState({ fromDigest: NEWSLETTER, digest: { ...digest(), automated: true } });
    await act("archive");
    expect(digestRows()).toBe(0);
  });

  it("its Undo is exact: the newsletter open again from the digest, with its way back and the row it came from", async () => {
    const { useToday } = await import("~/state/today");
    await act("archive");
    await runUndo(useSnack.getState().undo!);
    await vi.waitFor(() => expect(getApp().selectedId).toBe(NEWSLETTER));
    expect(useToday.getState().fromDigest).toBe(NEWSLETTER);
    expect(useToday.getState().pick?.from).toBe(NEWSLETTER);
  });

  it("Codex review: an Undo of something else (a star) leaves the newsletter open, not reopened from the digest", async () => {
    await act("star");
    await runUndo(useSnack.getState().undo!);
    await new Promise((r) => setTimeout(r));
    expect(getApp().selectedId).toBe(NEWSLETTER);
  });

  it("Codex review: in List, with the reader closed by Back, an action is the list's: it doesn't go to the digest", async () => {
    const { useToday } = await import("~/state/today");
    const { useAppearance } = await import("~/lib/appearance");
    const layout = useAppearance.getState().layout;
    useAppearance.setState({ layout: "list" });
    try {
      setApp({ readerOpen: false });
      await act("trash");
      expect(getApp().selectedId).not.toBe(DIGEST_ROW_ID);
      expect(useToday.getState().fromDigest).toBe(NEWSLETTER);
    } finally {
      useAppearance.setState({ layout });
    }
  });

  it("anything else, or a conversation not opened from the digest, is as before", async () => {
    const { useToday } = await import("~/state/today");
    await act("markUnread");
    expect(getApp().selectedId).toBe(NEWSLETTER);
    useToday.setState({ fromDigest: null });
    await act("trash");
    // on to a conversation of Today's own, as any action there goes (plan 162: the digest's way in is in Today's header, not
    // the list's first row, so the list's next is counted without it)
    expect([1, 2]).toContain(getApp().selectedId);
  });
});

describe("plan 457: Archive, Trash and Spam on a newsletter the digest opened move on to the next one", () => {
  const view = (ids: number[], inbox = ids) => ({ ids, inbox: new Set(inbox) });
  beforeEach(async () => {
    fake.handlers["threads.act"] = async () => ({ undoId: 9 });
    fake.handlers["threads.undo"] = async () => ({ restored: 1 });
    const waiting = (id: number) => ({ thread: row(id), why: { kind: "waiting" } });
    fake.handlers["today.list"] = async () => ({ sections: [{ kind: "today", items: [waiting(1), waiting(2)] }], digest: null, held: [], now: 0 });
    setApp({ view: "all", today: true });
    await vi.waitFor(() => expect(useList.getState().items.map((t) => t.id)).toEqual([1, 2]));
    const { useToday } = await import("~/state/today");
    setApp({ selectedId: 61 });
    useToday.setState({ fromDigest: 61, takenAway: new Set(), pick: { day: "d|automated", toggled: new Set(), scroll: 0, from: 61, opened: new Set([61]) }, digestView: view([60, 61, 62, 63], [60, 61, 63]) });
  });
  afterEach(() => setApp({ today: false }));

  for (const action of ["archive", "trash", "spam"] as const)
    it(`${action}: the next one still in the Inbox opens from the digest, read at once, in the key's frame`, async () => {
      const { useToday } = await import("~/state/today");
      const sent: { action: string; threadIds: number[] }[] = [];
      fake.handlers["threads.act"] = async (p) => (sent.push(p as (typeof sent)[number]), { undoId: 9 });
      const acting = act(action);
      // 62 is out of the Inbox (archived elsewhere): passed over
      expect(getApp().selectedId).toBe(63);
      expect(useToday.getState().fromDigest).toBe(63);
      expect(useToday.getState().pick?.opened?.has(63)).toBe(true);
      expect(useToday.getState().takenAway.has(61)).toBe(true);
      expect(useToday.getState().digestView!.inbox.has(61)).toBe(false);
      await acting;
      await vi.waitFor(() => expect(sent).toContainEqual({ threadIds: [63], action: "markRead" }));
    });

  it("at the end, the one above; with none left, back to the page", async () => {
    const { useToday } = await import("~/state/today");
    useToday.setState({ digestView: view([60, 61], [60, 61]) });
    await act("archive");
    expect(getApp().selectedId).toBe(60);
    await act("archive");
    expect(getApp().selectedId).toBe(DIGEST_ROW_ID);
    expect(useToday.getState().fromDigest).toBe(null);
  });

  it("its Undo opens the archived one again from the digest, back among the ones to move on through", async () => {
    const { useToday } = await import("~/state/today");
    await act("archive");
    expect(getApp().selectedId).toBe(63);
    await runUndo(useSnack.getState().undo!);
    await vi.waitFor(() => expect(getApp().selectedId).toBe(61));
    expect(useToday.getState().fromDigest).toBe(61);
    expect(useToday.getState().digestView!.inbox.has(61)).toBe(true);
    // and archived again, it moves on again (Codex critique: taken away once isn't out for good)
    await act("archive");
    expect(getApp().selectedId).toBe(63);
  });

  it("Codex critique: an Undo of a star on the newsletter it moved on to leaves it open, not the one before", async () => {
    await act("archive");
    await act("star");
    await runUndo(useSnack.getState().undo!);
    await new Promise((r) => setTimeout(r));
    expect(getApp().selectedId).toBe(63);
  });
});

describe("a search's selection spanning places (plan 64)", () => {
  const placed = (id: number, inInbox: boolean, inSpam = false, inTrash = false) => ({ ...row(id), inInbox, inSpam, inTrash }) as ThreadSummary;
  const sent: { action: string; threadIds: number[] }[] = [];
  beforeEach(() => {
    sent.length = 0;
    fake.handlers["threads.act"] = async (p) => {
      sent.push(p as { action: string; threadIds: number[] });
      return { undoId: 1 };
    };
    const items = [placed(1, true), placed(2, false, false, true), placed(3, false, true), placed(4, true)];
    // the Inbox's rows on screen: a search in it keeps them until its answer (another mailbox's go at once: 41038a213)
    useList.setState({ items, index: new Map(items.map((t, i) => [t.id, i])), itemsKey: listKey() });
  });

  it("a key on the selection acts on the rows it fits, as the buttons do (! never spams the trashed one)", async () => {
    setApp({ query: "factura", checked: new Set([1, 2]) });
    await act("spam");
    // acting clears the selection: the same two again
    setApp({ checked: new Set([1, 2]) });
    await act("moveToInbox");
    expect(sent).toEqual([
      { action: "spam", threadIds: [1] },
      { action: "moveToInbox", threadIds: [2] },
    ]);
  });

  it("it reads the selection when it runs: a same-size selection made since is the one acted on", async () => {
    setApp({ query: "factura", checked: new Set([1, 2]) });
    setApp({ checked: new Set([3, 4]) });
    await act("trash");
    expect(sent).toEqual([{ action: "trash", threadIds: [3, 4] }]);
  });

  it("outside a search, the view's rule: every selected row", async () => {
    setApp({ query: "", checked: new Set([1, 2]) });
    await act("spam");
    expect(sent).toEqual([{ action: "spam", threadIds: [1, 2] }]);
  });
});

describe("plans 218, 277: the Follow-ups list", () => {
  beforeEach(() => {
    fake.handlers["threads.act"] = async () => ({ undoId: 1 });
    navigate({ followups: true });
    const items = [row(1), row(2), row(3)];
    useList.setState({ items, index: new Map(items.map((t, i) => [t.id, i])) });
  });
  afterEach(() => navigate({ view: "inbox" }));

  it("Delete and Spam take a row out at once (its follow-up goes with it); Archive and a star keep it (plan 277)", async () => {
    expect(getApp()).toMatchObject({ followups: true, view: "all" });
    await act("star", [1]);
    await act("archive", [1]);
    expect(useList.getState().items.map((t) => t.id)).toEqual([1, 2, 3]);
    await act("trash", [2]);
    await act("spam", [3]);
    expect(useList.getState().items.map((t) => t.id)).toEqual([1]);
  });
});

describe("Gmail's Promotions and Social (plan 86)", () => {
  const account = (id: number, kind: "gmail" | "imap", separateTabs = true) => ({ id, kind, email: `${id}@x.test`, displayName: `A${id}`, color: "brown", senderName: "", signatureNew: null, signatureReply: null, syncWindowDays: null, separateTabs, syncState: { status: "idle", syncedSince: null, bodiesPending: 0, lastError: null, lastSyncAt: null } }) as never;
  const tabbed = (id: number, accountId: number, tab: number) => ({ ...row(id), accountId, inInbox: true, inSpam: false, inTrash: false, tab }) as ThreadSummary;
  const sent: { action: string; threadIds: number[] }[] = [];
  beforeEach(() => {
    sent.length = 0;
    fake.handlers["threads.act"] = async (p) => {
      sent.push(p as { action: string; threadIds: number[] });
      return { undoId: 1 };
    };
    setApp({ accounts: [account(1, "gmail"), account(2, "imap")], gmailTab: null, accountId: null, folder: null, categoryId: null, reviewCategoryId: null });
    const items = [tabbed(1, 1, 1), tabbed(2, 1, 0), tabbed(3, 2, 0)];
    useList.setState({ items, index: new Map(items.map((t, i) => [t.id, i])) });
  });

  it("Move to Inbox on a mix of rows in a tab and others is one action, one snack and one Undo (the backend takes them out of the tab)", async () => {
    const undone: number[] = [];
    fake.handlers["threads.undo"] = async (p) => (undone.push((p as { undoId: number }).undoId), { restored: 3 });
    // (a category's list: the Inbox's pills take only the rows in a tab, `inbox-pills.test.ts`)
    setApp({ categoryId: 7 });
    await act("moveToInbox", [1, 2, 3]);
    expect(sent).toEqual([{ action: "moveToInbox", threadIds: [1, 2, 3] }]);
    expect(useSnack.getState().current?.message).toBe("Moved to Inbox · 3 conversations");
    await undoLast();
    await vi.waitFor(() => expect(undone).toEqual([1]));
  });

  it("in Promotions, Move to Promotions keeps the row and Move to Inbox takes it away; in the Inbox, Move to Promotions does", async () => {
    navigate({ accountId: 1, gmailTab: "promotions" });
    expect(getApp()).toMatchObject({ view: "inbox", accountId: 1, gmailTab: "promotions", folder: null, categoryId: null });
    const items = [tabbed(1, 1, 1), tabbed(4, 1, 1)];
    useList.setState({ items, index: new Map(items.map((t, i) => [t.id, i])) });
    await act("toPromotions", [1]);
    expect(useList.getState().items.map((t) => t.id)).toEqual([1, 4]);
    await act("moveToInbox", [1]);
    expect(useList.getState().items.map((t) => t.id)).toEqual([4]);
    navigate({ view: "inbox", accountId: 1 });
    const inbox = [tabbed(5, 1, 0)];
    useList.setState({ items: inbox, index: new Map(inbox.map((t, i) => [t.id, i])) });
    await act("toSocial", [5]);
    expect(useList.getState().items).toEqual([]);
    expect(sent.map((s) => s.action)).toEqual(["toPromotions", "moveToInbox", "toSocial"]);
  });

  it("plan 275: in Outlook's Other, Move to Inbox takes the row away; in the Inbox, Move to Other does, with its own snack and Undo", async () => {
    navigate({ accountId: 1, gmailTab: "other" });
    const items = [tabbed(1, 1, 3), tabbed(4, 1, 3)];
    useList.setState({ items, index: new Map(items.map((t, i) => [t.id, i])) });
    await act("moveToInbox", [1]);
    expect(useList.getState().items.map((t) => t.id)).toEqual([4]);
    navigate({ view: "inbox", accountId: 1 });
    const inbox = [tabbed(5, 1, 0)];
    useList.setState({ items: inbox, index: new Map(inbox.map((t, i) => [t.id, i])) });
    await act("toOther", [5]);
    expect(useList.getState().items).toEqual([]);
    expect(useSnack.getState().current?.message).toBe("Moved to Other");
    expect(sent.map((s) => s.action)).toEqual(["moveToInbox", "toOther"]);
  });

  it("a tab is its account's Inbox, alone: anywhere else leaves it; an account that stops separating sends you to its Inbox", () => {
    navigate({ accountId: 1, gmailTab: "social" });
    setApp({ categoryId: 7 });
    expect(getApp().gmailTab).toBeNull();
    navigate({ accountId: 1, gmailTab: "social" });
    setApp({ scope: { key: "k", scope: { kind: "view", view: "inbox", accountId: 1, tab: "social" }, label: "Social", count: 3 } });
    setAccounts([account(1, "gmail", false), account(2, "imap")]);
    expect(getApp()).toMatchObject({ view: "inbox", accountId: 1, gmailTab: null, scope: null });
  });
});

describe("an account's Mark all as read (plan 106)", () => {
  const unread = (id: number, accountId: number, tab = 0) => ({ ...row(id), unread: true, accountId, tab, inInbox: true }) as ThreadSummary;
  const gmail = { id: 1, kind: "gmail", email: "a@gmail.com", displayName: "A", color: "brown", syncState: { status: "idle" } };
  const imap = { id: 2, kind: "imap", email: "b@example.com", displayName: "B", color: "rose", syncState: { status: "idle" } };
  let answer: (v: unknown) => void = () => {};
  beforeEach(() => {
    setAccounts([gmail, imap] as never);
    fake.handlers["threads.actScope"] = () => new Promise((r) => (answer = r));
  });
  afterEach(() => {
    answer({ undoId: null, affected: 0, total: 0 });
    setApp({ listFilters: new Map() });
  });
  const shown = () => useList.getState().items.map((t) => [t.id, t.unread]);
  /** the rows on screen are the current list's (published after the move: another mailbox's rows go the moment it's left) */
  const loaded = () => {
    // 12: a promotion of the Gmail account, on top of the Inbox for its reminder; it isn't in the account's Inbox
    const items = [unread(10, 1), unread(11, 1), unread(12, 1, 1), unread(20, 2)];
    useList.setState({ items, index: new Map(items.map((t, i) => [t.id, i])), itemsKey: listKey() });
  };

  it("under the Unread filter, the account's rows go but the checked one stays checked and is read in place (Codex code review #2)", async () => {
    setApp({ view: "inbox", accountId: null, categoryId: null, folder: null, gmailTab: null, reminders: false, listFilters: new Map([["inbox||", "unread"]]), checked: new Set([10, 20]), selectedId: null });
    loaded();
    const { markAccountRead } = await import("./actions");
    void markAccountRead(1, 2);
    expect(shown()).toEqual([[10, false], [12, true], [20, true]]);
    expect([...getApp().checked]).toEqual([10, 20]);
  });

  it("a row in a Gmail tab the account keeps apart is left as it is (Codex code review #4)", async () => {
    setApp({ view: "inbox", accountId: null, categoryId: null, folder: null, gmailTab: null, reminders: false, listFilters: new Map(), checked: new Set(), selectedId: null });
    loaded();
    const { markAccountRead } = await import("./actions");
    void markAccountRead(1, 2);
    expect(shown()).toEqual([[10, false], [11, false], [12, true], [20, true]]);
  });

  it("the Inbox still loading over its Unread filter's rows: those rows aren't touched (Codex code review round 2 #3)", async () => {
    // (the same mailbox filtered keeps its rows until the answer; another mailbox's go at once, so never stand in)
    setApp({ view: "inbox", accountId: null, categoryId: null, folder: null, gmailTab: null, reminders: false, listFilters: new Map([["inbox||", "unread"]]), checked: new Set(), selectedId: null });
    loaded();
    setApp({ listFilters: new Map() });
    const { markAccountRead } = await import("./actions");
    void markAccountRead(1, 2);
    expect(shown()).toEqual([[10, true], [11, true], [12, true], [20, true]]);
  });

  it("outside an Inbox listing, nothing shown changes until the reload", async () => {
    setApp({ view: "archive", accountId: null, categoryId: null, folder: null, gmailTab: null, reminders: false, listFilters: new Map(), checked: new Set(), selectedId: null });
    loaded();
    const { markAccountRead } = await import("./actions");
    void markAccountRead(1, 2);
    expect(shown()).toEqual([[10, true], [11, true], [12, true], [20, true]]);
  });
});

describe("plan 213: the list's keys on What matters' rows, and their Undo", () => {
  /** what the backend's What matters holds: these waiting conversations */
  let holds = [1, 2, 3];
  beforeEach(async () => {
    holds = [1, 2, 3];
    fake.handlers["threads.act"] = async () => ({ undoId: 9 });
    fake.handlers["threads.undo"] = async () => ({ restored: 1 });
    fake.handlers["today.list"] = async () => ({ sections: [{ kind: "today", items: holds.map((id) => ({ id: `waiting:${id}`, thread: row(id), why: { kind: "waiting" } })) }], digest: null, held: [], now: 0 });
    const { useFeedRow } = await import("~/state/today");
    useFeedRow.setState({ opened: null, cursor: null, carried: null });
    setApp({ view: "all", today: true });
    await vi.waitFor(() => expect(useList.getState().items.map((t) => t.id)).toEqual([1, 2, 3]));
    // (nothing open, as What matters opens)
    setApp({ selectedId: null });
  });
  afterEach(() => setApp({ today: false }));

  it("a row the keys were put on after the action is a newer choice: Undo brings the row back, the keys stay", async () => {
    const { useFeedRow, useToday } = await import("~/state/today");
    const { placeFeedKeys } = await import("./feed-focus");
    placeFeedKeys("waiting:1");
    holds = [2, 3];
    await act("archive");
    expect(useFeedRow.getState().cursor).toBe("waiting:2");
    placeFeedKeys("waiting:3");
    holds = [1, 2, 3];
    await runUndo(useSnack.getState().undo!);
    await vi.waitFor(() => expect(useToday.getState().rows.map((r) => r.id)).toContain("waiting:1"));
    expect(useFeedRow.getState().cursor).toBe("waiting:3");
  });

  it("Undo while the backend hasn't the conversation back yet: the open row and the checks come back with it, never pruned on the way", async () => {
    const { reloadList } = await import("~/state/list");
    const { useFeedRow } = await import("~/state/today");
    setApp({ selectedId: 1, checked: new Set([1]) });
    useFeedRow.setState({ opened: "waiting:1" });
    holds = [2, 3];
    await act("archive");
    expect(getApp().selectedId).toBe(2);
    expect(getApp().checked.size).toBe(0);
    // the answers after the Undo don't hold it yet, twice; the third does
    await runUndo(useSnack.getState().undo!);
    await reloadList({ keepSelection: true });
    holds = [1, 2, 3];
    await reloadList({ keepSelection: true });
    await vi.waitFor(() => expect(useFeedRow.getState().opened).toBe("waiting:1"));
    expect(getApp().selectedId).toBe(1);
    expect([...getApp().checked]).toEqual([1]);
  });
});
