// @vitest-environment jsdom
/** Plan 281: People's rows, the search's marks, an item's words, the view's place among the own lists, and an act's page. */
import { type PeopleList, type PersonItem, type PersonOpen, type PersonPage, type ThreadSummary } from "@terno/core";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  (globalThis as Record<string, unknown>).matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
});
const call = vi.fn();
// plan 354: Open's recent order, counted (sorted once per list)
const sorts = vi.hoisted(() => ({ count: 0 }));
vi.mock("@terno/core", async (importOriginal) => {
  const core = await importOriginal<typeof import("@terno/core")>();
  return { ...core, orderPeopleOpen: (...a: Parameters<typeof core.orderPeopleOpen>) => (sorts.count++, core.orderPeopleOpen(...a)) };
});
vi.mock("~/rpc/connection", () => ({ client: { call: (...a: unknown[]) => call(...a), on: () => () => {}, onAttach: () => () => {} } }));

const { matchedParts, openNow, orderedOpen, peopleRows, usePeople } = await import("~/state/people");
const { getApp, navigate, ownList, setApp } = await import("~/state/app");
const { withoutItem, withoutListItem, actOnPersonItem, movePerson, selectPerson, searchPeople, enterSearch, installPeople, openInPeople, returnFromPeople, setPeopleOrder } = await import("~/lib/people");
const { loadPeopleOrder } = await import("~/lib/people-order");
installPeople();
const { closePage } = await import("~/lib/page");
const { useAppearance } = await import("~/lib/appearance");
const { itemParts, itemSaid, waited } = await import("~/components/people/person-item");

const thread = (id: number, subject: string, fromName = "Ana Ruiz", fromEmail = "ana@x.test") => ({ id, accountId: 1, subject, fromName, fromEmail, lastDate: 0 }) as ThreadSummary;
const waiting = (id: number, subject: string): PersonItem => ({ kind: "today", item: { id: `waiting:${id}`, thread: thread(id, subject), why: { kind: "waiting", reply: { since: 1, rev: 0, message: id } } } });
const owed = (id: number, text: string): PersonItem => ({ kind: "awaiting", row: { id, threadId: id, kind: "awaiting", text, personName: "Ana Ruiz", personEmail: "ana@x.test", sentAt: 0, dueAt: 0, revision: 0 } as never, thread: thread(id, "Contract") });
const open = (key: string, name: string, items: PersonItem[], since: number | null = 1): PersonOpen => ({ key, email: key, name, items, since });

afterEach(() => {
  call.mockReset();
  usePeople.setState({ list: null, query: "", hits: null, page: null, reading: null, failed: false, pageFailed: null, held: null, order: "longest" });
  localStorage.clear();
});

describe("the list's rows", () => {
  const list: PeopleList = { open: [open("ana@x.test", "Ana Ruiz", [waiting(1, "Phase 2"), owed(2, "the contract")])], everyone: [{ name: "Marco Bell", email: "Marco@x.test", key: "marco@x.test", last: 5, written: true }], everyoneVersion: 1, index: "ready" };

  it("Open counts who has something open now: one with only what's put off is at its end, not counted", () => {
    const parked = open("bo@x.test", "Bo", [owed(3, "the deck")], null);
    const rows = peopleRows({ ...list, open: [...list.open, parked] }, "", null, null, "longest");
    expect(rows.map((r) => (r.kind === "heading" ? `#${r.id}:${r.count}` : r.key))).toEqual(["#open:1", "ana@x.test", "bo@x.test", "#everyone:1", "marco@x.test"]);
  });

  it("Open, then Everyone, each under its heading with its count", () => {
    const rows = peopleRows(list, "", null, null, "longest");
    expect(rows.map((r) => (r.kind === "heading" ? `#${r.id}:${r.count}` : r.key))).toEqual(["#open:1", "ana@x.test", "#everyone:1", "marco@x.test"]);
    expect(rows[1]).toMatchObject({ openCount: 2 });
  });

  it("a heading only over rows; nothing before the first answer", () => {
    expect(peopleRows(null, "", null, null, "longest")).toEqual([]);
    expect(peopleRows({ ...list, open: [] }, "", null, null, "longest").map((r) => r.id)).toEqual(["everyone", "marco@x.test"]);
  });

  it("while something's typed, the hits alone, each read as its row in the list (what's open with them), none until they answer", () => {
    expect(peopleRows(list, "an", null, null, "longest")).toEqual([]);
    const hits = [
      { name: "Ana Ruiz", email: "ana@x.test", key: "ana@x.test", last: 1, written: true, open: 2, site: true },
      { name: "Marco Bell", email: "Marco@x.test", key: "marco@x.test", last: 5, written: true, open: 0, site: true },
    ];
    const rows = peopleRows(list, "a", { hits, index: "ready" }, null, "longest");
    expect(rows).toEqual([
      { kind: "person", id: "ana@x.test", key: "ana@x.test", email: "ana@x.test", name: "Ana Ruiz", last: 1, open: list.open[0], openCount: 2, site: true },
      { kind: "person", id: "marco@x.test", key: "marco@x.test", email: "Marco@x.test", name: "Marco Bell", last: 5, open: null, openCount: 0, site: true },
    ]);
  });
});

describe("the person being worked on", () => {
  it("keeps their row where it was in Open; with nothing open any more, it stays there saying so, until another is chosen", () => {
    const base: PeopleList = { open: [open("a@x.test", "A", [waiting(1, "One")]), open("ana@x.test", "Ana Ruiz", [waiting(2, "Two")]), open("c@x.test", "C", [waiting(3, "Three")])], everyone: [{ name: "Ana Ruiz", email: "ana@x.test", key: "ana@x.test", last: 0, written: true }], everyoneVersion: 1, index: "ready" };
    const held = { key: "ana@x.test", index: 1 };
    // the list put her last (an act changed her place): she stays second
    const moved = { ...base, open: [base.open[0]!, base.open[2]!, base.open[1]!] };
    expect(peopleRows(moved, "", null, held, "longest").filter((r) => r.kind === "person").map((r) => r.id)).toEqual(["a@x.test", "ana@x.test", "c@x.test"]);
    // her last item done: still second, nothing open, and not in Everyone twice
    const done = { ...base, open: [base.open[0]!, base.open[2]!] };
    const rows = peopleRows(done, "", null, held, "longest");
    expect(rows.filter((r) => r.kind === "person").map((r) => r.id)).toEqual(["a@x.test", "ana@x.test", "c@x.test"]);
    expect(rows.find((r) => r.id === "ana@x.test")).toMatchObject({ openCount: 0, open: { items: [] } });
    expect(rows.find((r) => r.kind === "heading" && r.id === "open")).toMatchObject({ count: 2 });
    // let go: she goes where the list puts her (Everyone)
    expect(peopleRows(done, "", null, null, "longest").map((r) => r.id)).toEqual(["open", "a@x.test", "c@x.test", "everyone", "ana@x.test"]);
  });
});

describe("plan 456: people pinned to the top", () => {
  const ana = open("ana@x.test", "Ana Ruiz", [waiting(1, "Phase 2")]);
  const bo = open("bo@x.test", "Bo", [waiting(2, "Deck")]);
  const marco = { name: "Marco Bell", email: "Marco@x.test", key: "marco@x.test", last: 5, written: true };
  const list: PeopleList = { open: [ana, bo], everyone: [marco, { name: "Ana Ruiz", email: "ana@x.test", key: "ana@x.test", last: 3, written: true }], everyoneVersion: 1, index: "ready" };
  const ids = (rows: ReturnType<typeof peopleRows>) => rows.map((r) => (r.kind === "heading" ? `#${r.id}` : r.key));

  it("Pinned first, in the pins' order, under its heading; each once (out of Open and Everyone)", () => {
    const pins = [{ email: "Marco@x.test", name: "Marco" }, { email: "ana@x.test", name: "Ana" }];
    const read = { ...list, pinned: [{ key: "marco@x.test", email: "Marco@x.test", name: "Marco Bell", open: null }, { key: "ana@x.test", email: "ana@x.test", name: "Ana Ruiz", open: ana }] };
    const rows = peopleRows(read, "", null, null, "longest", pins);
    expect(ids(rows)).toEqual(["#pinned", "marco@x.test", "ana@x.test", "#open", "bo@x.test"]);
    // an open pinned person's row has what's open with them, as in Open
    expect(rows[2]).toMatchObject({ open: ana, openCount: 1 });
    // Open's count is of who it draws
    expect(rows[3]).toMatchObject({ count: 1 });
  });

  it("a date filter doesn't empty a pinned row: what's open with them comes with the pin (the list's Open hasn't them)", () => {
    const read: PeopleList = { ...list, open: [bo], pinned: [{ key: "ana@x.test", email: "ana@x.test", name: "Ana Ruiz", open: ana }] };
    const rows = peopleRows(read, "", null, null, "longest", [{ email: "ana@x.test", name: "" }]);
    expect(rows[1]).toMatchObject({ key: "ana@x.test", open: ana });
  });

  it("pinned since the list was read: drawn from their row in Open or Everyone; one the list doesn't show waits for its next read (Codex code review)", () => {
    const pins = [{ email: "bo+x@x.test", name: "" }, { email: "Marco@x.test", name: "" }, { email: "zoe@x.test", name: "Zoe" }];
    const rows = peopleRows(list, "", null, null, "longest", pins);
    expect(ids(rows)).toEqual(["#pinned", "bo@x.test", "marco@x.test", "#open", "ana@x.test"]);
    // the address pinned, as it was spelled (a +tag is another address to the page's search)
    expect(rows[1]).toMatchObject({ open: bo, email: "bo+x@x.test" });
    // (Everyone's own row, the same object)
    expect(rows[2]).toBe(peopleRows(list, "", null, null, "longest").find((r) => r.id === "marco@x.test"));
  });

  it("one the list leaves out (your own address) isn't drawn; none while searching", () => {
    const read = { ...list, pinned: [], pinnedOut: ["me@x.test"] };
    expect(ids(peopleRows(read, "", null, null, "longest", [{ email: "me@x.test", name: "Me" }]))).toEqual(["#open", "ana@x.test", "bo@x.test", "#everyone", "marco@x.test"]);
    const hits = { hits: [{ ...marco, open: 0 }], index: "ready" as const };
    expect(ids(peopleRows(list, "mar", hits, null, "longest", [{ email: "Marco@x.test", name: "" }]))).toEqual(["marco@x.test"]);
  });

  it("whose domain's icon may be asked for (the owner, 2026-12-18): Open and Everyone; a pin and a hit as the backend says", () => {
    const pin = (email: string, site?: boolean) => ({ key: email, email, name: email, open: null, ...(site && { site }) });
    const pins = ["zoe@x.test", "vic@x.test"].map((email) => ({ email, name: "" }));
    const sites = (rows: ReturnType<typeof peopleRows>) => rows.flatMap((r) => (r.kind === "person" && r.site ? [r.key] : []));
    expect(sites(peopleRows({ ...list, pinned: [pin("zoe@x.test", true), pin("vic@x.test")] }, "", null, null, "longest", pins))).toEqual(["zoe@x.test", "ana@x.test", "bo@x.test", "marco@x.test"]);
    const hits = { hits: [{ ...pin("wrote@x.test", true), last: 1, written: true, open: 0 }, { ...pin("copied@x.test"), last: 1, written: false, open: 0 }], index: "ready" as const };
    expect(sites(peopleRows(list, "x", hits, null, "longest"))).toEqual(["wrote@x.test"]);
  });

  it("a hold on a pinned person is no place in Open; a hold elsewhere counts Open as drawn", () => {
    const pins = [{ email: "ana@x.test", name: "" }];
    expect(ids(peopleRows(list, "", null, { key: "ana@x.test", index: 1 }, "longest", pins))).toEqual(["#pinned", "ana@x.test", "#open", "bo@x.test", "#everyone", "marco@x.test"]);
    // Bo held at 0 of Open as drawn (Ana pinned out of it): still first after his item goes
    const done = { ...list, open: [ana], everyone: [...list.everyone!, { name: "Bo", email: "bo@x.test", key: "bo@x.test", last: 1, written: true }] };
    expect(ids(peopleRows(done, "", null, { key: "bo@x.test", index: 0 }, "longest", pins)).slice(0, 4)).toEqual(["#pinned", "ana@x.test", "#open", "bo@x.test"]);
  });
});

describe("plan 456 (Codex code review): Done on a pinned person's item", () => {
  it("leaves their pinned row too: their next one, or nothing open", () => {
    const two = open("ana@x.test", "Ana Ruiz", [waiting(1, "One"), waiting(2, "Two")]);
    const list: PeopleList = { open: [two], everyone: [], everyoneVersion: 1, index: "ready", pinned: [{ key: "ana@x.test", email: "ana@x.test", name: "Ana Ruiz", open: two }] };
    const one = withoutListItem(list, "waiting:1");
    expect(one.pinned![0]!.open!.items.map((i) => i.kind === "today" && i.item.id)).toEqual(["waiting:2"]);
    expect(withoutListItem(one, "waiting:2").pinned![0]!.open).toBeNull();
  });
});

describe("what a search matched", () => {
  it("each word at a word's start, accents and case aside", () => {
    expect(matchedParts("Andrés López", "lop")).toEqual([{ text: "Andrés ", hit: false }, { text: "Lóp", hit: true }, { text: "ez", hit: false }]);
    expect(matchedParts("ana@greenway.studio", "greenway")).toEqual([{ text: "ana@", hit: false }, { text: "greenway", hit: true }, { text: ".studio", hit: false }]);
    expect(matchedParts("Ana Ruiz", "an ru")?.filter((p) => p.hit).map((p) => p.text)).toEqual(["An", "Ru"]);
  });

  it("nothing marked inside a word, or for nothing typed", () => {
    expect(matchedParts("Diana", "an")).toBeNull();
    expect(matchedParts("Ana", "  ")).toBeNull();
  });
});

describe("an item in a few words", () => {
  it("its kind and what, never naming the person again", () => {
    expect(itemParts(waiting(1, "Phase 2"))).toEqual({ label: "Waiting on you", text: "Phase 2", task: false });
    expect(itemParts(owed(2, "the signed contract"))).toEqual({ label: "Owes you a reply", text: "The signed contract", task: true });
    const promise: PersonItem = { kind: "today", item: { id: "promise:3", thread: thread(3, "SOW"), why: { kind: "promise", text: "send the revised SOW", personEmail: "ana@x.test" } } };
    expect(itemParts(promise)).toEqual({ label: "You promised", text: "Send the revised SOW", task: true });
  });

  it("plan 388: the AI's task words lose the person's name (under it already); a subject never does", () => {
    const promise: PersonItem = { kind: "today", item: { id: "promise:3", thread: thread(3, "SOW"), why: { kind: "promise", text: "send Ana the revised SOW", personEmail: "ana@x.test" } } };
    expect(itemSaid(promise, "Ana Ruiz")).toEqual({ label: "You promised", text: "Send them the revised SOW" });
    expect(itemSaid(waiting(4, "Lunch with Ana"), "Ana Ruiz").text).toBe("Lunch with Ana");
  });

  it("how long it's waited: today, days, then weeks, then months", () => {
    const now = new Date(2026, 10, 25, 12).getTime();
    const ago = (days: number) => waited(now - days * 86_400_000, now).text;
    expect([ago(0.5), ago(1), ago(13), ago(14), ago(59), ago(61)]).toEqual(["Today", "1 day", "13 days", "2 weeks", "8 weeks", "2 months"]);
    expect(waited(now - 3 * 86_400_000, now).said).toBe("Open for 3 days");
    // by the calendar (Codex review): yesterday at 4 PM, at noon, is a day; earlier this morning is today
    expect(waited(new Date(2026, 10, 24, 16).getTime(), now).text).toBe("1 day");
    expect(waited(new Date(2026, 10, 25, 1).getTime(), now).text).toBe("Today");
  });
});

describe("People among the own lists", () => {
  it("navigate turns the others off, and another list (a search, a mailbox) leaves People and its person", () => {
    navigate({ today: true });
    navigate({ people: true });
    expect(getApp()).toMatchObject({ people: true, today: false, view: "all", accountId: null });
    expect(ownList(getApp())).toBe(true);
    setApp({ person: "ana@x.test" });
    setApp({ query: "invoice" });
    // the person chosen is kept for when People is back
    expect(getApp()).toMatchObject({ people: false, person: "ana@x.test" });
    navigate({ people: true });
    expect(getApp()).toMatchObject({ people: true, person: "ana@x.test" });
    navigate({ view: "inbox" });
    expect(getApp()).toMatchObject({ people: false, view: "inbox" });
  });
});

describe("acting on a person's page", () => {
  const page: PersonPage = { key: "ana@x.test", email: "ana@x.test", name: "Ana Ruiz", items: [waiting(1, "Phase 2"), owed(2, "the contract")], conversations: [], more: false };

  it("Done takes the item off the page and the person's row at once; then the list and the page as they now are, together", async () => {
    navigate({ people: true });
    setApp({ person: "ana@x.test" });
    const list: PeopleList = { open: [open("ana@x.test", "Ana Ruiz", page.items)], everyone: [], everyoneVersion: 1, index: "ready" };
    // (read in this scope, no filter: its Everyone is the one `known` names, plan 287)
    usePeople.setState({ page, list, listScope: "{}" });
    let answer!: (r: unknown) => void;
    call.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    const acting = actOnPersonItem(page.items[0]!, "done");
    expect(call).toHaveBeenCalledWith("today.waitingAct", expect.objectContaining({ threadId: 1, action: "done" }));
    expect(usePeople.getState().page?.items).toHaveLength(1);
    expect(usePeople.getState().list?.open[0]?.items).toHaveLength(1);
    // a read that was already on its way (the page with the item still in it) doesn't bring it back
    usePeople.setState({ page: withoutItem(page, "nothing") });
    expect(usePeople.getState().page?.items).toHaveLength(2);
    const settled = { ...list, open: [open("ana@x.test", "Ana Ruiz", [page.items[1]!])] };
    call.mockImplementation((method: string) => Promise.resolve(method === "people.list" ? settled : method === "people.person" ? { ...page, items: [page.items[1]!] } : null));
    answer({ undoId: "u1" });
    await acting;
    // the settled read: the list (Everyone not sent again) and the page, landing together
    expect(call).toHaveBeenCalledWith("people.list", { known: 1, filter: {} });
    expect(call).toHaveBeenCalledWith("people.person", { email: "ana@x.test", filter: {} });
    expect(usePeople.getState().page?.items.map((i) => (i.kind === "awaiting" ? i.row.id : 0))).toEqual([2]);
    expect(usePeople.getState().list?.open[0]?.items).toHaveLength(1);
  });

  it("their last item done: the row leaves Open and falls into its place in Everyone", () => {
    const list: PeopleList = { open: [open("ana@x.test", "Ana Ruiz", [waiting(1, "Phase 2")])], everyone: [{ name: "Bea", email: "bea@x.test", key: "bea@x.test", last: 0, written: true }, { name: "Ana Ruiz", email: "ana@x.test", key: "ana@x.test", last: 0, written: true }], everyoneVersion: 1, index: "ready" };
    expect(peopleRows(list, "", null, null, "longest").map((r) => r.id)).toEqual(["open", "ana@x.test", "everyone", "bea@x.test"]);
    expect(peopleRows(withoutListItem(list, "waiting:1"), "", null, null, "longest").map((r) => r.id)).toEqual(["everyone", "bea@x.test", "ana@x.test"]);
  });

  it("their last open item done, only what isn't open yet left: Open counts them no more (Codex code review, plan 281's 2026-11-26 fix)", () => {
    const renewal: PersonItem = { kind: "today", item: { id: "dated:9", thread: thread(9, "Renew"), why: { kind: "dated", came: 1, ahead: Date.now() + 86_400_000 } } };
    const list: PeopleList = { open: [open("ana@x.test", "Ana Ruiz", [waiting(1, "Phase 2"), renewal])], everyone: [], everyoneVersion: 1, index: "ready" };
    expect(openNow(list)).toBe(1);
    const after = withoutListItem(list, "waiting:1");
    expect([after.open[0]?.items.length, openNow(after)]).toEqual([1, 0]);
  });

  it("a page read for someone no longer selected never lands, even late in a morph", async () => {
    navigate({ people: true });
    let answerA!: (p: PersonPage) => void;
    call.mockImplementationOnce(() => new Promise((r) => (answerA = r)));
    selectPerson("a@x.test", "a@x.test");
    call.mockResolvedValueOnce({ ...page, key: "b@x.test", email: "b@x.test", name: "B" });
    selectPerson("b@x.test", "b@x.test");
    await vi.waitFor(() => expect(usePeople.getState().page?.key).toBe("b@x.test"));
    answerA({ ...page, key: "a@x.test", email: "a@x.test" });
    await Promise.resolve();
    expect(usePeople.getState().page?.key).toBe("b@x.test");
  });

  it("List: Back from a conversation opened on a person's page leaves none selected behind it", () => {
    useAppearance.setState({ layout: "list" });
    try {
      navigate({ people: true });
      setApp({ person: "ana@x.test", selectedId: 7, readerOpen: true });
      closePage();
      expect(getApp()).toMatchObject({ person: "ana@x.test", selectedId: null, readerOpen: false });
    } finally {
      useAppearance.setState({ layout: "split" });
    }
  });

  it("Later keeps the item where it is (it's still open): the answer moves it", async () => {
    navigate({ people: true });
    setApp({ person: "ana@x.test" });
    usePeople.setState({ page });
    const moved = { ...page, items: [page.items[1]!, page.items[0]!] };
    let acted = false;
    call.mockImplementation((method: string) => {
      if (method === "followups.act") {
        // nothing taken out while the act is on its way
        expect(usePeople.getState().page?.items).toHaveLength(2);
        acted = true;
        return Promise.resolve({ undoId: "u1" });
      }
      return Promise.resolve(method === "people.person" ? moved : { open: [], everyone: [], everyoneVersion: 1, index: "ready" });
    });
    await actOnPersonItem(page.items[1]!, "later", Date.now() + 86_400_000);
    expect(acted).toBe(true);
    expect(call).toHaveBeenCalledWith("followups.act", expect.objectContaining({ id: 2, action: "later" }));
    // the answer moves it (its new place, as read)
    expect(usePeople.getState().page?.items.map((i) => (i.kind === "awaiting" ? "owed" : "waiting"))).toEqual(["owed", "waiting"]);
  });
});

describe("j and k", () => {
  it("walk the people (headings skipped), each one's page with them, from the selected one", () => {
    navigate({ people: true });
    call.mockResolvedValue(null);
    usePeople.setState({ list: { open: [open("a@x.test", "A", [waiting(1, "One")])], everyone: [{ name: "B", email: "b@x.test", key: "b@x.test", last: 0, written: true }, { name: "C", email: "c@x.test", key: "c@x.test", last: 0, written: true }], everyoneVersion: 1, index: "ready" } });
    movePerson(1);
    expect(getApp().person).toBe("a@x.test");
    movePerson(1);
    expect(getApp().person).toBe("b@x.test");
    movePerson(5);
    expect(getApp().person).toBe("c@x.test");
    movePerson(-1);
    expect(getApp().person).toBe("b@x.test");
    expect(call).toHaveBeenLastCalledWith("people.person", { email: "b@x.test", filter: {} });
    selectPerson("b@x.test", "b@x.test");
    expect(getApp().person).toBe("b@x.test");
  });
});

describe("Enter in the search (Codex review of the QA fixes)", () => {
  const ana = { name: "Ana Ruiz", email: "ana@x.test", key: "ana@x.test", last: 1, written: true, open: 0 };
  const list: PeopleList = { open: [], everyone: [ana], everyoneVersion: 1, index: "ready" };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const answers = () => {
    const pending: ((v: unknown) => void)[] = [];
    call.mockImplementation((method: string) => (method === "people.search" ? new Promise((r) => pending.push(r)) : Promise.resolve(null)));
    return pending;
  };

  it("opens what's typed once its answer is in, also when the same words were searched and cleared before", async () => {
    navigate({ people: true });
    setApp({ person: null });
    usePeople.setState({ list });
    const pending = answers();
    searchPeople("ana");
    pending.shift()!({ hits: [ana], index: "ready" });
    await tick();
    searchPeople("");
    searchPeople("ana");
    enterSearch();
    // (the cleared search's answer is no answer to this one: it waits)
    expect(getApp().person).toBe(null);
    pending.shift()!({ hits: [ana], index: "ready" });
    await tick();
    expect(getApp().person).toBe("ana@x.test");
  });

  it("waits through an answer while the contacts warm up, then opens the ready one's first", async () => {
    navigate({ people: true });
    setApp({ person: null });
    usePeople.setState({ list });
    const pending = answers();
    searchPeople("an");
    enterSearch();
    pending.shift()!({ hits: [], index: "warming" });
    await tick();
    expect(getApp().person).toBe(null);
    // (the index ready: the same words asked again)
    searchPeople("an");
    pending.at(-1)!({ hits: [ana], index: "ready" });
    await tick();
    expect(getApp().person).toBe("ana@x.test");
  });

  it("a press elsewhere before the answer: nothing opens", async () => {
    navigate({ people: true });
    setApp({ person: null });
    usePeople.setState({ list });
    const pending = answers();
    searchPeople("ana r");
    enterSearch();
    window.dispatchEvent(new Event("pointerdown"));
    pending.shift()!({ hits: [ana], index: "ready" });
    await tick();
    expect(getApp().person).toBe(null);
  });
});

describe("Done by a click (Codex review of the QA fixes)", () => {
  it("guards the items against the double click's second, though the click focused the button first", async () => {
    navigate({ people: true });
    setApp({ person: "ana@x.test" });
    const page: PersonPage = { key: "ana@x.test", email: "ana@x.test", name: "Ana Ruiz", items: [waiting(1, "Phase 2"), waiting(3, "Budget")], conversations: [], more: false };
    usePeople.setState({ page, list: { open: [open("ana@x.test", "Ana Ruiz", page.items)], everyone: [], everyoneVersion: 1, index: "ready" } });
    document.body.innerHTML = `<section data-testid="person-page"><ul><li data-testid="person-item" data-item="waiting:1"><button id="done">Done</button></li></ul></section>`;
    document.getElementById("done")!.focus();
    call.mockImplementation(() => Promise.resolve(null));
    const acting = actOnPersonItem(page.items[0]!, "done", undefined, "pointer");
    expect(document.querySelector<HTMLElement>("[data-testid=person-page]")!.dataset.shield).toBe("");
    await acting;
    document.body.innerHTML = "";
  });
});

describe("plan 388 (Codex review): the keyboard after an item goes", () => {
  it("Remove from its ⋯ menu (drawn apart from the row) lands on the next drawn item, across Open and Later", async () => {
    navigate({ people: true });
    setApp({ person: "ana@x.test" });
    const page: PersonPage = { key: "ana@x.test", email: "ana@x.test", name: "Ana Ruiz", items: [waiting(1, "Phase 2"), waiting(3, "Budget")], conversations: [], more: false };
    usePeople.setState({ page, list: { open: [open("ana@x.test", "Ana Ruiz", page.items)], everyone: [], everyoneVersion: 1, index: "ready" } });
    const item = (id: string) => `<li data-testid="person-item" data-item="${id}"><button data-testid="person-item-open">${id}</button></li>`;
    document.body.innerHTML = `<section data-testid="person-page"><ul>${item("waiting:1")}</ul><ul>${item("waiting:3")}</ul></section><div data-testid="person-item-menu"><button id="remove">Remove</button></div>`;
    document.getElementById("remove")!.focus();
    call.mockImplementation(() => Promise.resolve(null));
    const acting = actOnPersonItem(page.items[0]!, "dismiss");
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("waiting:3"));
    await acting;
    document.body.innerHTML = "";
  });
});

describe("Esc after Open in People (owner, after the QA panel; Codex review)", () => {
  const page = (key: string): PersonPage => ({ key, email: key, name: key, items: [], conversations: [], more: false });
  const answer = () =>
    call.mockImplementation(async (method: string, p: { email?: string }) => {
      if (method === "people.person") return page(p.email!);
      if (method === "people.list") return { open: [], everyone: [], everyoneVersion: 1, index: "ready" };
      if (method === "people.search") return { hits: [], index: "ready" };
      return null;
    });

  it("back to the mailbox, its search and the account it was focused on", () => {
    answer();
    navigate({ view: "inbox", accountId: 2 });
    setApp({ soloAccountId: 2, query: "budget", selectedId: 5 });
    openInPeople("ana@x.test");
    // plan 287: a focused account's People (the focus stays, as its other places keep it)
    expect(getApp()).toMatchObject({ people: true, person: "ana@x.test", accountId: 2, soloAccountId: 2 });
    expect(returnFromPeople()).toBe(true);
    expect(getApp()).toMatchObject({ people: false, accountId: 2, soloAccountId: 2, query: "budget" });
    // once: Esc is People's own again
    expect(returnFromPeople()).toBe(false);
  });

  it("no way back to a rule's preview (leaving it ended it)", () => {
    answer();
    navigate({ view: "inbox" });
    setApp({ actionPreview: "p-1", selectedId: 5 } as never);
    openInPeople("ana@x.test");
    expect(returnFromPeople()).toBe(false);
  });

  it("from a conversation opened on another person's page: that person again, People's search kept", async () => {
    answer();
    navigate({ people: true });
    selectPerson("bo@x.test", "bo@x.test");
    await vi.waitFor(() => expect(usePeople.getState().page?.key).toBe("bo@x.test"));
    setApp({ selectedId: 7 });
    openInPeople("marco@x.test");
    expect(getApp().person).toBe("marco@x.test");
    expect(returnFromPeople()).toBe(true);
    expect(getApp()).toMatchObject({ people: true, person: "bo@x.test" });
  });
});

describe("Open's order (plan 354)", () => {
  // the backend's order: Ana has waited longest (since 1), Bea since 5; Cy has only what's not yet
  const ana = open("ana@x.test", "Ana Ruiz", [waiting(1, "Phase 2"), owed(2, "the contract")], 1);
  const bea = open("bea@x.test", "Bea", [waiting(3, "Three")], 5);
  const cy = open("cy@x.test", "Cy", [owed(4, "the deck")], null);
  const list: PeopleList = { open: [ana, bea, cy], everyone: [], everyoneVersion: 1, index: "ready" };
  const keys = (rows: ReturnType<typeof peopleRows>) => rows.filter((r) => r.kind === "person").map((r) => r.id);

  it("most recent first flips who's waiting now; not yet stays last; sorted once per list", () => {
    expect(keys(peopleRows(list, "", null, null, "longest"))).toEqual(["ana@x.test", "bea@x.test", "cy@x.test"]);
    const rows = peopleRows(list, "", null, null, "recent");
    expect(keys(rows)).toEqual(["bea@x.test", "ana@x.test", "cy@x.test"]);
    expect(rows[1]!.kind === "person" && rows[1]!.open).toBe(bea);
    // (sorted once for the list: a hold taken or let go doesn't sort again)
    sorts.count = 0;
    const fresh = { ...list, open: [...list.open] };
    peopleRows(fresh, "", null, null, "recent");
    peopleRows(fresh, "", null, { key: "ana@x.test", index: 0 }, "recent");
    peopleRows(fresh, "", null, null, "recent");
    expect(orderedOpen(fresh.open, "recent")).toBe(orderedOpen(fresh.open, "recent"));
    expect(sorts.count).toBe(1);
  });

  it("remembered on this device; a choice of the same order keeps the hold; a new one moves the held person with the list", () => {
    // (held second, though Open in this order would put her first)
    usePeople.setState({ list, held: { key: "ana@x.test", index: 1 } });
    setPeopleOrder("longest");
    expect(usePeople.getState().held).toEqual({ key: "ana@x.test", index: 1 });
    setPeopleOrder("recent");
    expect(usePeople.getState()).toMatchObject({ order: "recent", held: { key: "ana@x.test", index: 1 } });
    expect(loadPeopleOrder()).toBe("recent");
    // one held with nothing open now (only the hold keeps them in Open) stays where they were
    usePeople.setState({ held: { key: "dee@x.test", index: 2 } });
    setPeopleOrder("longest");
    expect(usePeople.getState().held).toEqual({ key: "dee@x.test", index: 2 });
    expect(localStorage.getItem("terno:people-order")).toBeNull();
    localStorage.setItem("terno:people-order", "oldest");
    expect(loadPeopleOrder()).toBe("longest");
  });

  it("an act holds the person where they're drawn in the order chosen", async () => {
    navigate({ people: true });
    setApp({ person: "ana@x.test" });
    usePeople.setState({ list, order: "recent", listScope: "{}", page: { key: "ana@x.test", email: "ana@x.test", name: "Ana Ruiz", items: ana.items, conversations: [], more: false } });
    let answer!: (r: unknown) => void;
    call.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    const acting = actOnPersonItem(ana.items[0]!, "done");
    expect(usePeople.getState().held).toEqual({ key: "ana@x.test", index: 1 });
    expect(keys(peopleRows(usePeople.getState().list, "", null, usePeople.getState().held, "recent"))[1]).toBe("ana@x.test");
    // (settled, so nothing is left in flight for the tests after)
    const settled = { ...list, open: [open("ana@x.test", "Ana Ruiz", [ana.items[1]!], 1), bea, cy] };
    call.mockImplementation((method: string) => Promise.resolve(method === "people.list" ? settled : method === "people.person" ? { key: "ana@x.test", email: "ana@x.test", name: "Ana Ruiz", items: [ana.items[1]!], conversations: [], more: false } : null));
    answer({ undoId: "u1" });
    await acting;
  });

  it("an item taken off puts its person back in Open's order (their place may change)", () => {
    // Bea's one open item done leaves her a reply owed back in 6 days, after Cy's (back tomorrow): she goes after Cy
    const back = (id: number, days: number): PersonItem => {
      const i = owed(id, "the deck");
      return i.kind === "awaiting" ? { ...i, row: { ...i.row, deferredUntil: Date.now() + days * 86_400_000 } } : i;
    };
    const two = { ...list, open: [ana, open("bea@x.test", "Bea", [waiting(3, "Three"), back(5, 6)], 5), open("cy@x.test", "Cy", [back(4, 1)], null)] };
    expect(withoutListItem(two, "waiting:3").open.map((p) => [p.key, p.since])).toEqual([
      ["ana@x.test", 1],
      ["cy@x.test", null],
      ["bea@x.test", null],
    ]);
  });

  it("j and k walk Open as drawn", () => {
    navigate({ people: true });
    call.mockResolvedValue(null);
    usePeople.setState({ list, order: "recent" });
    setApp({ person: null });
    movePerson(1);
    expect(getApp().person).toBe("bea@x.test");
    movePerson(1);
    expect(getApp().person).toBe("ana@x.test");
  });
});
