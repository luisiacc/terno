import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Recipients } from "./message-head";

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

it("one person by name has their address beside it; names alone keep theirs for the hover", () => {
  const html = (m: Parameters<typeof Recipients>[0]["m"]) => renderToStaticMarkup(<Recipients m={m} />);
  expect(html({ to: [ana], cc: [] })).toMatch(/data-testid="recipient-address"[^>]*>ana@x.io</);
  expect(line({ to: [ana], cc: [] })).toBe("To: Anaana@x.io");
  // an address alone is said once; several people, by name only on the line (everyone's address on hover)
  expect(html({ to: [hidden], cc: [] })).not.toContain("recipient-address");
  expect(line({ to: [{ name: "A very long name that goes on and on", email: "long@x.io" }], cc: [] })).toBe("To: A very long name that goes on and onlong@x.io");
  expect(html({ to: [ana], cc: [{ name: "Bo", email: "bo@x.io" }] })).not.toContain("recipient-address");
  expect(line({ to: [ana], cc: [{ name: "Bo", email: "bo@x.io" }] })).toBe("To: Ana · Cc: Bo");
});
