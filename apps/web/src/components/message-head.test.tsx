import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Recipients } from "./message-head";

const line = (m: Parameters<typeof Recipients>[0]["m"]) => renderToStaticMarkup(<Recipients m={m} />).replace(/<[^>]+>/g, "");
const ana = { name: "Ana", email: "ana@x.io" };
const hidden = { name: "", email: "hidden@x.io" };

it("plan 392: a held Bcc-only send names its Bcc, never an empty To", () => {
  expect(line({ to: [], cc: [], bcc: [hidden] })).toBe("Bcc: hidden@x.io");
  expect(line({ to: [ana], cc: [], bcc: [hidden] })).toBe("To: Ana · Bcc: hidden@x.io");
  expect(line({ to: [], cc: [ana] })).toBe("Cc: Ana");
  // a received message's line is as before
  expect(line({ to: [ana], cc: [] })).toBe("To: Ana");
  expect(line({ to: [], cc: [] })).toBe("To: ");
});
