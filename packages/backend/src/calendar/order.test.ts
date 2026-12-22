import { expect, it } from "vitest";
import { PROVIDER_ORDER, reordered, shownOrder } from "./order";

const cal = (id: number, accountId: number | null, position: number, extra: { primary?: boolean; shared?: boolean } = {}) => ({ id, accountId, position, primary: false, ...extra });
const ids = (list: readonly { id: number }[]) => list.map((c) => c.id);
const shown = (list: ReturnType<typeof cal>[], accounts: number[]) => shownOrder(list, accounts, (c) => !!c.shared);

it("accounts in their order, each one's main calendar first until ordered, shared ones last", () => {
  const list = [
    cal(1, null, 0),
    cal(10, 1, PROVIDER_ORDER, { shared: true }), cal(11, 1, PROVIDER_ORDER + 1), cal(12, 1, PROVIDER_ORDER + 2, { primary: true }),
    cal(20, 2, 1, { primary: true }), cal(21, 2, 0),
    cal(30, 99, 5),
  ];
  // (the calendar of no account, and one whose account is gone, stand by their place)
  expect(ids(shown(list, [2, 1]))).toEqual([21, 20, 1, 30, 12, 11, 10]);
  expect(ids(shown(list, [1, 2]))).toEqual([1, 30, 12, 11, 10, 21, 20]);
});

/** what the sidebar shows after `next` is saved */
function after(list: ReturnType<typeof cal>[], accounts: number[], next: number[]) {
  const order = reordered(shown(list, accounts), accounts, next);
  expect([...order.calendars].sort()).toEqual(ids(list).sort());
  return { accounts: order.accounts, shown: ids(shown(list.map((c) => ({ ...c, position: order.calendars.indexOf(c.id) })), order.accounts)) };
}

const three = [cal(11, 1, 1000, { primary: true }), cal(12, 1, 1001), cal(21, 2, 1000, { primary: true }), cal(31, 3, 1000, { primary: true })];

it("an account moves with its calendars, and the main calendar can be moved", () => {
  expect(after(three, [1, 2, 3], [21, 11, 12, 31])).toEqual({ accounts: [2, 1, 3], shown: [21, 11, 12, 31] });
  expect(after(three, [1, 2, 3], [12, 11, 21, 31])).toEqual({ accounts: [1, 2, 3], shown: [12, 11, 21, 31] });
});

it("accounts another space has, and those without calendars, keep their places", () => {
  // a space of accounts 1 and 3; 7 has no calendars
  expect(after(three, [1, 7, 2, 3], [31, 11, 12])).toEqual({ accounts: [3, 7, 2, 1], shown: [31, 21, 11, 12] });
});

it("a calendar of no account goes anywhere among them, and stays when others move", () => {
  const list = [cal(1, null, 0), cal(2, null, 0), ...three];
  const put = after(list, [1, 2, 3], [11, 12, 1, 21, 31, 2]);
  expect(put).toEqual({ accounts: [1, 2, 3], shown: [11, 12, 1, 21, 31, 2] });
});

it("in a space, one of no account keeps its place unless it's the one moved", () => {
  // [11, 12] [1] [21] [31], the space without account 2
  const list = [cal(11, 1, 0), cal(12, 1, 1), cal(1, null, 2), cal(21, 2, 3), cal(31, 3, 4)];
  expect(after(list, [1, 2, 3], [12, 11, 1, 31]).shown).toEqual([12, 11, 1, 21, 31]);
  expect(after(list.slice(0, 4), [1, 2], [12, 11, 1]).shown).toEqual([12, 11, 1, 21]);
  expect(after(list, [1, 2, 3], [1, 11, 12, 31]).shown).toEqual([1, 11, 12, 21, 31]);
  // moved to the end of what the space shows, with another account's after it
  expect(after([cal(1, null, 0), cal(11, 1, 1), cal(21, 2, 2)], [1, 2], [11, 1]).shown).toEqual([11, 1, 21]);
});

it("a calendar removed or made meanwhile doesn't upset the rest", () => {
  expect(after(three, [1, 2, 3], [31, 999, 21, 31, 11])).toEqual({ accounts: [3, 2, 1], shown: [31, 21, 11, 12] });
});
