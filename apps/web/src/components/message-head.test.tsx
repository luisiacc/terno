import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { REVEAL, Recipients, SenderAddress } from "./message-head";

const line = (m: Parameters<typeof Recipients>[0]["m"]) => renderToStaticMarkup(<Recipients m={m} />).replace(/<[^>]+>/g, "");
const ana = { name: "Ana", email: "ana@x.io" };
const hidden = { name: "", email: "hidden@x.io" };

it("plan 392: a held Bcc-only send names its Bcc, never an empty To", () => {
  expect(line({ to: [], cc: [], bcc: [hidden] })).toBe("Bcc: hidden@x.io");
  expect(line({ to: [ana], cc: [], bcc: [hidden] })).toBe("To: Ana · Bcc: hidden@x.io");
  expect(line({ to: [], cc: [ana, hidden] })).toBe("Cc: Ana, hidden@x.io");
  // a received message's line is as before
  expect(line({ to: [ana, hidden], cc: [] })).toBe("To: Ana, hidden@x.io");
  expect(line({ to: [], cc: [] })).toBe("To: ");
});

it("the line says names only; anyone by name, or several, have everyone's address on hover", () => {
  const html = (m: Parameters<typeof Recipients>[0]["m"]) => renderToStaticMarkup(<Recipients m={m} />);
  expect(line({ to: [ana], cc: [] })).toBe("To: Ana");
  expect(html({ to: [ana], cc: [] })).toContain("data-slot=\"tooltip-trigger\"");
  expect(line({ to: [ana], cc: [{ name: "Bo", email: "bo@x.io" }] })).toBe("To: Ana · Cc: Bo");
  // an address alone is said once, on the line
  expect(html({ to: [hidden], cc: [] })).not.toContain("tooltip-trigger");
});

it("plan 539: a named sender's address waits for the header's hover or Tab; one without a name is the name, once", () => {
  const html = (from: { name: string; email: string }, shown?: boolean) => renderToStaticMarkup(<SenderAddress from={from} shown={shown} />);
  // faded, not removed: in place and still read
  expect(html(ana)).toContain("ana@x.io");
  expect(html(ana)).toContain(REVEAL);
  // a send in its Undo window shows the account it goes from
  expect(html(ana, true)).toContain("ana@x.io");
  expect(html(ana, true)).not.toContain("opacity-0");
  // no name, or the address as the name: the name column already says it
  expect(html(hidden)).toBe("");
  expect(html({ name: "ana@x.io", email: "ana@x.io" })).toBe("");
});
