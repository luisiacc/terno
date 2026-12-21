/** Plan 511: what a conversation arranges is read whenever one shows, and a draft's times at every pause in typing. */
import { expect, it } from "vitest";
import { bookedFor } from "./booked";
import { readConversation } from "./conversation";
import { scheduledWords } from "./forward";
import { readScheduling } from "./intent";
import { unclear } from "./unclear";

const o = { sentAt: Date.UTC(2026, 9, 22, 16), zone: "America/Mexico_City" };
const least = (text: string, runs = 7) => {
  readScheduling(text, o);
  let best = Infinity;
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    readScheduling(text, o);
    best = Math.min(best, performance.now() - t0);
  }
  return best;
};

it("an ordinary email is read in a couple of milliseconds", () => {
  const ask = "Hi Sam,\n\nCould we meet next week, Tuesday, October 27 at 3 PM or Wednesday at 10:30, to go over the designs? It should take 45 minutes. https://meet.google.com/abc-defg-hij\n\nBest,\nAna";
  const news = "The team shipped the new reader last week and we are collecting what people say about it. Thanks to everyone who wrote in.\n".repeat(12);
  expect(least(news)).toBeLessThan(2);
  expect(least(`${ask}\n${news}`)).toBeLessThan(4);
});

// within what's read, the worst a paste holds still takes a bounded time
it.each([
  ["blank lines", "Meet at 3 PM?" + "\n".repeat(7_900)],
  ["spaces", `Tuesday${" ".repeat(7_900)}at 3 PM`],
  ["a table of times", "Tue 9:00 10:00 11:00 12:00 13:00 14:00\n".repeat(200)],
  ["days with no clock", "Monday Tuesday Wednesday Thursday Friday ".repeat(190)],
  ["clocks with no day", "3 or 4 or 5 or 6 or 7 to 8 to 9 ".repeat(250)],
  ["one long word", "monday".repeat(1_300)],
  ["commas", `Friday at 3pm, ${"a, ".repeat(2_600)}`],
  ["refusals and commas", "can't do 3pm, how about 4, ".repeat(290)],
  ["shifts", "push the call back a bit more and move it later by an ".repeat(140)],
  ["questions", "can we do any of the ".repeat(380)],
])("%s stay quick", (_, text) => expect(least(text, 3)).toBeLessThan(40));

it("the same time, said again and again, is looked up once", () => {
  const near = Date.UTC(2026, 9, 23, 15);
  const text = "same time\n".repeat(790);
  let best = Infinity;
  for (let i = 0; i < 4; i++) {
    const t0 = performance.now();
    readScheduling(text, { ...o, near, arranged: true });
    best = Math.min(best, performance.now() - t0);
  }
  expect(best).toBeLessThan(80);
});

// plan 514: whether the AI reads it is asked at every read, over the conversation's own words
it.each([
  ["clocks", "6:30am, 7-9, at 5, 17h, 1230 today, noon, 14-22 ".repeat(150)],
  ["a conversation", "Hey! call time 6:30am sat at the quarry gate, wrap by 5. bring layers\n".repeat(110)],
])("unclear: %s stay quick", (_, text) => {
  const messages = Array.from({ length: 12 }, (_, i) => ({ id: i, from: i % 2 ? "me" : "ana", mine: i % 2 === 1, others: 0, sentAt: o.sentAt + i * 3_600_000, text }));
  const read = readConversation(messages, { zone: o.zone });
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    unclear(messages, read, { zone: o.zone, events: [] });
    best = Math.min(best, performance.now() - t0);
  }
  expect(best).toBeLessThan(40);
});

// plan 520: a forward is split, its header read, and its words read again by its own date, at every read
it.each([
  ["blank lines after its marker", `Can you join this one?\n\n---------- Forwarded message ---------\n${"\n".repeat(7_800)}From: A`],
  ["a long forward", `Can you join this one?\n\n---------- Forwarded message ---------\nFrom: Rob <rob@example.org>\nDate: Wed, Oct 21, 2026 at 6:12 PM\n\nLet's meet Friday, October 23 at 1pm. ${"We will go over the plan and the numbers. ".repeat(180)}`],
])("forward: %s stay quick", (_, text) => {
  const read = () => {
    const { words, forwarded } = scheduledWords(text, o);
    return readConversation([{ id: 1, from: "boss", mine: false, others: 0, sentAt: o.sentAt, text: words, ...(forwarded && { forwarded }) }], { zone: o.zone });
  };
  read();
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    read();
    best = Math.min(best, performance.now() - t0);
  }
  expect(best).toBeLessThan(40);
});

it.each([
  ["spaces after its label", `Name${" ".repeat(7_900)}x`],
  ["labels and names", "Name Aaaa Bbbb Cccc Dddd Eeee\n".repeat(270)],
])("the name a booking is under, among %s, is looked for quickly (plan 523)", (_, text) => {
  let best = Infinity;
  for (let i = 0; i < 7; i++) {
    const t0 = performance.now();
    bookedFor(text, []);
    best = Math.min(best, performance.now() - t0);
  }
  expect(best).toBeLessThan(10);
});
